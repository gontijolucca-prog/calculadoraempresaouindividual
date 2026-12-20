/**
 * Contabilidade — regras de acesso e operações do lado do servidor.
 *
 * O browser só LÊ a contabilidade no Firestore (onSnapshot). Todas as
 * escritas passam por esta camada, chamada pela Pages Function
 * `/api/contabilidade` com o ID token do utilizador. O servidor:
 *  - valida o token e o cargo no gabinete (admin/contabilista ou permissão
 *    personalizada `ver-contabilidade` / `editar-contabilidade`);
 *  - reconstrói o estado a partir dos movimentos publicados no Firestore;
 *  - executa o motor contabilístico (o mesmo código da aplicação);
 *  - grava config + movimento + auditoria + fecho na mesma operação.
 *
 * O cliente nunca escreve diretamente nas coleções de contabilidade; as
 * regras do Firestore recusam escritas de clientes nestes caminhos.
 */
import {
  commitFirestoreBatch,
  firestoreList,
  getFirestoreDoc,
  type FirestoreBatchWrite,
} from './_firebaseAdmin';
import {
  loadGabinete,
  type AuthContext,
  type GabineteMetaLite,
} from './_equipaAccess';
import {
  adicionarConta,
  atualizarConfiguracao,
  criarContabilidadeInicial,
  dataValida,
  definirSaldosAbertura,
  fecharPeriodo,
  publicarLancamento,
  registarExportacaoSaft,
  reverterLancamento,
  validarLancamento,
  validarPlano,
  type DadosIniciaisEmpresa,
} from '../src/lib/contabilidade/motor';
import { validarBackupJson } from '../src/lib/contabilidade/backup';
import { validarParaSaft } from '../src/lib/contabilidade/saft';
import type {
  ConfigSaft,
  ContabilidadeEmpresa,
  DadosExercicio,
  DadosNovoLancamento,
  EventoAuditoriaContabil,
  LancamentoContabil,
  LinhaLancamento,
  PeriodoFechado,
  TaxonomiaSaft,
  TipoLancamento,
} from '../src/lib/contabilidade/tipos';
import { VERSAO_CONTABILIDADE } from '../src/lib/contabilidade/tipos';

type Env = Record<string, unknown>;
type FetchLike = typeof fetch;

export class ContabError extends Error {
  constructor(
    public readonly codigo: string,
    public readonly status = 400,
    public readonly erros?: string[],
  ) {
    super(codigo);
    this.name = 'ContabError';
  }
}

// ─── Acessos (espelho do cliente e das regras Firestore) ─────────────────────

export interface AcessoContabilidade {
  membro: boolean;
  role: string;
  ver: boolean;
  editar: boolean;
  restaurar: boolean;
}

const PERMISSOES_ADMIN = [
  'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
  'ver-cofre', 'editar-cofre', 'apagar', 'restaurar', 'purgar',
  'gerir-equipa', 'gerir-acessos', 'gerir-gabinete',
  'ver-contabilidade', 'editar-contabilidade',
];
const PERMISSOES_CONTABILISTA = [
  'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
  'ver-cofre', 'editar-cofre', 'apagar', 'restaurar',
  'ver-contabilidade', 'editar-contabilidade',
];
const PERMISSOES_ESTAGIARIA = ['editar-operacional'];

function cargoDoMembro(meta: GabineteMetaLite, uid: string): string {
  if (!uid) return '';
  if (meta.ownerUid === uid || meta.id === uid) return 'admin';
  const direto = String(meta.members?.[uid]?.role || '').trim();
  if (direto) return direto;
  if (Array.isArray(meta.memberUids) && meta.memberUids.includes(uid)) return 'contabilista';
  return '';
}

function permissoesDoCargo(meta: GabineteMetaLite, role: string): string[] {
  if (role === 'admin') return PERMISSOES_ADMIN;
  if (role === 'contabilista') return PERMISSOES_CONTABILISTA;
  if (role === 'estagiaria') return PERMISSOES_ESTAGIARIA;
  if (role.startsWith('custom:')) {
    return meta.customRoles?.[role]?.permissoes
      || meta.customRoles?.[role.slice('custom:'.length)]?.permissoes
      || [];
  }
  return [];
}

export function resolverAcessoContabilidade(meta: GabineteMetaLite, uid: string): AcessoContabilidade {
  const role = cargoDoMembro(meta, uid);
  const permissoes = role ? permissoesDoCargo(meta, role) : [];
  const editar = permissoes.includes('editar-contabilidade');
  const ver = permissoes.includes('ver-contabilidade') || editar;
  const restaurar = role === 'admin' || permissoes.includes('gerir-gabinete');
  return { membro: !!role, role, ver, editar, restaurar };
}

// ─── Validação de payloads ───────────────────────────────────────────────────

const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const TAXONOMIAS: TaxonomiaSaft[] = ['S', 'M', 'N', 'O'];
const TIPOS: TipoLancamento[] = ['N', 'R', 'A', 'J'];

function objeto(valor: unknown, campo: string): Record<string, unknown> {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    throw new ContabError('payload_invalido', 400, [`${campo}: objeto obrigatório.`]);
  }
  return valor as Record<string, unknown>;
}

function texto(
  valor: unknown,
  campo: string,
  max: number,
  erros: string[],
  obrigatorio = false,
): string {
  if (valor == null) valor = '';
  if (typeof valor !== 'string') {
    erros.push(`${campo}: texto obrigatório.`);
    return '';
  }
  const t = valor.trim();
  if (obrigatorio && !t) erros.push(`${campo}: obrigatório.`);
  if (t.length > max) erros.push(`${campo}: máximo ${max} caracteres.`);
  return t;
}

export interface ConfigInput {
  exercicio: DadosExercicio;
  taxonomia: TaxonomiaSaft;
  configSaft: ConfigSaft;
}

export function validarConfigInput(payload: unknown): ConfigInput {
  const p = objeto(payload, 'configuração');
  const ex = objeto(p.exercicio, 'exercício');
  const cs = objeto(p.configSaft, 'configSaft');
  const erros: string[] = [];

  const ano = ex.ano;
  if (typeof ano !== 'number' || !Number.isInteger(ano) || ano < 2000 || ano > 2100) {
    erros.push('Ano fiscal: inteiro entre 2000 e 2100.');
  }
  const inicio = texto(ex.inicio, 'Início do exercício', 10, erros, true);
  const fim = texto(ex.fim, 'Fim do exercício', 10, erros, true);
  if (!dataValida(inicio)) erros.push('Início do exercício: data inválida.');
  if (!dataValida(fim)) erros.push('Fim do exercício: data inválida.');
  if (dataValida(inicio) && dataValida(fim) && inicio > fim) {
    erros.push('O início do exercício tem de ser anterior ao fim.');
  }

  const taxonomia = String(p.taxonomia || '') as TaxonomiaSaft;
  if (!TAXONOMIAS.includes(taxonomia)) erros.push('Referencial de taxonomia inválido.');

  const exercicio: DadosExercicio = {
    ano: typeof ano === 'number' && Number.isInteger(ano) ? ano : 0,
    inicio,
    fim,
    companyId: texto(ex.companyId, 'CompanyID', 50, erros, true),
    nif: texto(ex.nif, 'NIF da empresa', 9, erros, true),
    nome: texto(ex.nome, 'Denominação social', 255, erros, true),
    enderecoDetalhe: texto(ex.enderecoDetalhe, 'Morada detalhada', 210, erros),
    localidade: texto(ex.localidade, 'Localidade', 50, erros),
    codigoPostal: texto(ex.codigoPostal, 'Código postal', 8, erros),
  };
  const regiao = texto(ex.regiao, 'Distrito/região', 50, erros);
  if (regiao) exercicio.regiao = regiao;

  const cert = cs.softwareCertificateNumber;
  if (typeof cert !== 'number' || !Number.isInteger(cert) || cert < 0 || cert > 999999999) {
    erros.push('N.º de certificado: inteiro não negativo.');
  }
  const configSaft: ConfigSaft = {
    productCompanyTaxID: texto(cs.productCompanyTaxID, 'NIF da entidade produtora', 9, erros),
    productID: texto(cs.productID, 'ProductID', 255, erros, true),
    productVersion: texto(cs.productVersion, 'Versão da aplicação', 30, erros, true),
    softwareCertificateNumber: typeof cert === 'number' && Number.isInteger(cert) ? cert : 0,
  };

  if (erros.length) throw new ContabError('configuracao_invalida', 400, erros);
  return { exercicio, taxonomia, configSaft };
}

export function validarSaldosAberturaInput(payload: unknown): ContabilidadeEmpresa['saldosAbertura'] {
  const p = objeto(payload, 'saldos de abertura');
  const entradas = Object.entries(p);
  if (entradas.length > 1000) throw new ContabError('abertura_invalida', 400, ['Demasiadas contas na abertura.']);
  const saldos: ContabilidadeEmpresa['saldosAbertura'] = {};
  for (const [id, valor] of entradas) {
    if (!/^[0-9]{2,30}$/.test(id)) throw new ContabError('abertura_invalida', 400, [`Conta inválida: ${id}.`]);
    const par = objeto(valor, `conta ${id}`);
    const d = par.debito;
    const c = par.credito;
    if (typeof d !== 'number' || !Number.isInteger(d) || d < 0 || d > 9e13
      || typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c > 9e13) {
      throw new ContabError('abertura_invalida', 400, [`Conta ${id}: valores inválidos.`]);
    }
    if (d || c) saldos[id] = { debito: d, credito: c };
  }
  return saldos;
}

export function validarContaInput(payload: unknown): { id: string; descricao: string; agrupadora: string; taxonomia: string } {
  const p = objeto(payload, 'conta');
  const erros: string[] = [];
  const conta = {
    id: texto(p.id, 'Código da conta', 30, erros, true).replace(/\D/g, ''),
    descricao: texto(p.descricao, 'Descrição', 200, erros, true).toUpperCase(),
    agrupadora: texto(p.agrupadora, 'Conta agrupadora', 30, erros, true).replace(/\D/g, ''),
    taxonomia: texto(p.taxonomia, 'Código de taxonomia', 10, erros, true).replace(/\D/g, ''),
  };
  if (erros.length) throw new ContabError('conta_invalida', 400, erros);
  return conta;
}

export function validarLancamentoInput(payload: unknown): DadosNovoLancamento {
  const p = objeto(payload, 'lançamento');
  const linhasRaw = p.linhas;
  if (!Array.isArray(linhasRaw) || linhasRaw.length === 0 || linhasRaw.length > 200) {
    throw new ContabError('lancamento_invalido', 400, ['Linhas do movimento inválidas.']);
  }
  const linhas = linhasRaw.map((linha) => {
    const l = objeto(linha, 'linha');
    return {
      contaId: typeof l.contaId === 'string' ? l.contaId.trim() : '',
      debito: typeof l.debito === 'number' && Number.isInteger(l.debito) ? l.debito : 0,
      credito: typeof l.credito === 'number' && Number.isInteger(l.credito) ? l.credito : 0,
      descricao: typeof l.descricao === 'string' ? l.descricao.trim().slice(0, 200) : '',
    };
  });
  const tipo = typeof p.tipo === 'string' && TIPOS.includes(p.tipo as TipoLancamento) ? p.tipo as TipoLancamento : 'N';
  const periodo = typeof p.periodo === 'number' && Number.isInteger(p.periodo) ? p.periodo : undefined;
  return {
    diarioId: typeof p.diarioId === 'string' ? p.diarioId.trim() : '',
    dataDocumento: typeof p.dataDocumento === 'string' ? p.dataDocumento.trim() : '',
    dataMovimento: typeof p.dataMovimento === 'string' ? p.dataMovimento.trim() : '',
    descricao: typeof p.descricao === 'string' ? p.descricao.trim().slice(0, 200) : '',
    docArquivo: typeof p.docArquivo === 'string' ? p.docArquivo.trim() : '',
    tipo,
    ...(periodo !== undefined ? { periodo } : {}),
    linhas,
  };
}

// ─── Firestore: leitura e reconstrução do estado ─────────────────────────────

interface DocListado { path: string; data: Record<string, unknown> }

export interface EstadoRemoto {
  base: string;
  contab: ContabilidadeEmpresa | null;
  /** `updateTime` do documento de configuração; usado como pré-condição de concorrência. */
  configUpdateTime?: string;
  docs: { lancamentos: DocListado[]; auditoria: DocListado[]; fechos: DocListado[] };
}

function idDoDoc(doc: { path: string }): string {
  return doc.path.split('/').pop() || '';
}

function normalizarContab(
  config: Record<string, unknown>,
  empresaId: string,
  lancDocs: DocListado[],
  auditDocs: DocListado[],
  fechoDocs: DocListado[],
): ContabilidadeEmpresa {
  const lancamentos = lancDocs.map((d) => {
    const l = d.data as unknown as LancamentoContabil;
    return { ...l, id: idDoDoc(d) };
  }).sort((a, b) => (a.criadoEm - b.criadoEm) || a.id.localeCompare(b.id));

  const auditoria = auditDocs.map((d) => {
    const ev = d.data as unknown as EventoAuditoriaContabil;
    return { ...ev, id: idDoDoc(d) };
  }).sort((a, b) => (a.em - b.em) || a.id.localeCompare(b.id));

  const periodosFechados: Record<string, PeriodoFechado> = {};
  for (const d of fechoDocs) {
    const chave = idDoDoc(d);
    const f = d.data as unknown as Partial<PeriodoFechado>;
    periodosFechados[chave] = {
      fechadoEm: typeof f.fechadoEm === 'number' ? f.fechadoEm : 0,
      fechadoPor: typeof f.fechadoPor === 'string' ? f.fechadoPor : '',
    };
  }

  return {
    versao: VERSAO_CONTABILIDADE,
    empresaId,
    exercicio: config.exercicio as DadosExercicio,
    taxonomia: config.taxonomia as TaxonomiaSaft,
    contas: (config.contas as ContabilidadeEmpresa['contas']) || [],
    diarios: (config.diarios as ContabilidadeEmpresa['diarios']) || [],
    saldosAbertura: (config.saldosAbertura as ContabilidadeEmpresa['saldosAbertura']) || {},
    lancamentos,
    periodosFechados,
    auditoria,
    configSaft: config.configSaft as ConfigSaft,
    atualizadoEm: typeof config.atualizadoEm === 'number' ? config.atualizadoEm : 0,
  };
}

export async function carregarEstadoRemoto(
  env: Env,
  gabineteId: string,
  empresaId: string,
  fetchImpl: FetchLike = fetch,
): Promise<EstadoRemoto> {
  const base = `gabinete/${gabineteId}/contabilidade/${empresaId}`;
  const [configDoc, lancDocs, auditDocs, fechoDocs] = await Promise.all([
    getFirestoreDoc<Record<string, unknown>>(env, base, fetchImpl),
    firestoreList(env, `${base}/lancamentos`, fetchImpl),
    firestoreList(env, `${base}/auditoria`, fetchImpl),
    firestoreList(env, `${base}/fechos`, fetchImpl),
  ]);
  const docs = { lancamentos: lancDocs, auditoria: auditDocs, fechos: fechoDocs };
  if (!configDoc) return { base, contab: null, docs };
  return {
    base,
    contab: normalizarContab(configDoc.data, empresaId, lancDocs, auditDocs, fechoDocs),
    configUpdateTime: configDoc.updateTime,
    docs,
  };
}

/** Constrói os documentos a escrever para uma ação normal (append-only). */
export function calcularEscritas(
  base: string,
  antes: ContabilidadeEmpresa | null,
  depois: ContabilidadeEmpresa,
  uid: string,
  agoraMs: number,
  configPrecondition?: FirestoreBatchWrite['precondition'],
): FirestoreBatchWrite[] {
  const escritas: FirestoreBatchWrite[] = [];
  const meta = { _uid: uid, _atualizadoEm: agoraMs };
  escritas.push({
    path: base,
    ...(configPrecondition ? { precondition: configPrecondition } : {}),
    data: {
      versao: depois.versao,
      empresaId: depois.empresaId,
      exercicio: depois.exercicio,
      taxonomia: depois.taxonomia,
      contas: depois.contas,
      diarios: depois.diarios,
      saldosAbertura: depois.saldosAbertura,
      configSaft: depois.configSaft,
      atualizadoEm: depois.atualizadoEm,
      ...meta,
    },
  });
  const idsLancAntes = new Set((antes?.lancamentos ?? []).map((l) => l.id));
  for (const l of depois.lancamentos) {
    if (idsLancAntes.has(l.id)) continue;
    escritas.push({ path: `${base}/lancamentos/${l.id}`, data: { ...l, _uid: uid } });
  }
  const idsEvAntes = new Set((antes?.auditoria ?? []).map((e) => e.id));
  for (const ev of depois.auditoria) {
    if (idsEvAntes.has(ev.id)) continue;
    escritas.push({ path: `${base}/auditoria/${ev.id}`, data: { ...ev, _uid: uid } });
  }
  const fechosAntes = new Set(Object.keys(antes?.periodosFechados ?? {}));
  for (const [chave, f] of Object.entries(depois.periodosFechados)) {
    if (fechosAntes.has(chave)) continue;
    escritas.push({ path: `${base}/fechos/${chave}`, data: { chave, fechadoEm: f.fechadoEm, fechadoPor: f.fechadoPor, _uid: uid } });
  }
  return escritas;
}

/** Escritas de restauro: substitui o conteúdo e apaga o que sobra do estado antigo. */
export function calcularEscritasRestauro(
  base: string,
  estadoAtual: EstadoRemoto,
  depois: ContabilidadeEmpresa,
  uid: string,
  agoraMs: number,
  configPrecondition?: FirestoreBatchWrite['precondition'],
): FirestoreBatchWrite[] {
  const escritas: FirestoreBatchWrite[] = [];
  const meta = { _uid: uid, _atualizadoEm: agoraMs };
  escritas.push({
    path: base,
    ...(configPrecondition ? { precondition: configPrecondition } : {}),
    data: {
      versao: depois.versao,
      empresaId: depois.empresaId,
      exercicio: depois.exercicio,
      taxonomia: depois.taxonomia,
      contas: depois.contas,
      diarios: depois.diarios,
      saldosAbertura: depois.saldosAbertura,
      configSaft: depois.configSaft,
      atualizadoEm: depois.atualizadoEm,
      ...meta,
    },
  });
  const manterLanc = new Set(depois.lancamentos.map((l) => l.id));
  for (const l of depois.lancamentos) {
    escritas.push({ path: `${base}/lancamentos/${l.id}`, data: { ...l, _uid: uid } });
  }
  for (const d of estadoAtual.docs.lancamentos) {
    if (!manterLanc.has(idDoDoc(d))) escritas.push({ path: d.path, data: null });
  }
  const manterAud = new Set(depois.auditoria.map((e) => e.id));
  for (const ev of depois.auditoria) {
    escritas.push({ path: `${base}/auditoria/${ev.id}`, data: { ...ev, _uid: uid } });
  }
  for (const d of estadoAtual.docs.auditoria) {
    if (!manterAud.has(idDoDoc(d))) escritas.push({ path: d.path, data: null });
  }
  const manterFecho = new Set(Object.keys(depois.periodosFechados));
  for (const [chave, f] of Object.entries(depois.periodosFechados)) {
    escritas.push({ path: `${base}/fechos/${chave}`, data: { chave, fechadoEm: f.fechadoEm, fechadoPor: f.fechadoPor, _uid: uid } });
  }
  for (const d of estadoAtual.docs.fechos) {
    if (!manterFecho.has(idDoDoc(d))) escritas.push({ path: d.path, data: null });
  }
  return escritas;
}

// ─── Execução das ações ──────────────────────────────────────────────────────

function erroResultado(r: { erros?: string[] }, fallback: string, codigo = 'regra_negocio'): never {
  throw new ContabError(codigo, 422, r.erros?.length ? r.erros : [fallback]);
}

function eventoRestauro(contab: ContabilidadeEmpresa, utilizador: string, agora: number, detalhe: string): EventoAuditoriaContabil {
  return {
    id: `ev_restore_${agora.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    em: agora,
    utilizador,
    acao: 'restaurar_backup',
    detalhe: detalhe.slice(0, 400),
  };
}

export async function executarAcaoContabilidade(
  env: Env,
  auth: AuthContext,
  body: Record<string, unknown>,
  fetchImpl: FetchLike = fetch,
): Promise<ContabilidadeEmpresa> {
  const gabineteId = String(body.gabineteId || '').trim();
  const empresaId = String(body.empresaId || '').trim();
  const action = String(body.action || '').trim();
  if (!ID_RE.test(gabineteId) || !ID_RE.test(empresaId)) {
    throw new ContabError('identificador_invalido', 400);
  }
  const meta = await loadGabinete(env, gabineteId, fetchImpl);
  const acesso = resolverAcessoContabilidade(meta, auth.uid);
  if (!acesso.ver) throw new ContabError('sem_permissao_contabilidade', 403);

  const agora = Date.now();
  const utilizador = auth.email || auth.uid || 'utilizador';
  const estado = await carregarEstadoRemoto(env, gabineteId, empresaId, fetchImpl);
  const antes = estado.contab;
  // Concorrência otimista: qualquer operação escreve a config; se outro
  // utilizador a alterou entretanto, o commit falha e a API recarrega e repete.
  const configPrecondition: FirestoreBatchWrite['precondition'] = antes
    ? (estado.configUpdateTime ? { updateTime: estado.configUpdateTime } : { exists: true })
    : { exists: false };

  let depois: ContabilidadeEmpresa;
  let escritas: FirestoreBatchWrite[] | null = null;

  if (action === 'restaurar') {
    if (!acesso.restaurar) throw new ContabError('sem_permissao_restauro', 403);
    const backupRaw = body.backup;
    let textoBackup: string;
    if (typeof backupRaw === 'string') textoBackup = backupRaw;
    else if (backupRaw && typeof backupRaw === 'object') textoBackup = JSON.stringify(backupRaw);
    else throw new ContabError('backup_invalido', 400, ['Cópia de segurança em falta.']);
    if (textoBackup.length > 5_000_000) throw new ContabError('backup_invalido', 400, ['Cópia de segurança demasiado grande.']);
    const validado = validarBackupJson(textoBackup);
    if (!validado.ok || !validado.contab) {
      throw new ContabError('backup_invalido', 400, validado.erros?.length ? validado.erros : ['Cópia inválida.']);
    }
    const backup = validado.contab;
    const historicoAtual = antes?.auditoria ?? [];
    const historicoBackup = backup.auditoria ?? [];
    const vistos = new Set<string>();
    const auditoria: EventoAuditoriaContabil[] = [];
    for (const ev of [...historicoAtual, ...historicoBackup]) {
      if (!ev || typeof ev.id !== 'string' || vistos.has(ev.id)) continue;
      vistos.add(ev.id);
      auditoria.push(ev);
    }
    auditoria.sort((a, b) => (a.em - b.em) || a.id.localeCompare(b.id));
    depois = {
      ...backup,
      versao: VERSAO_CONTABILIDADE,
      empresaId,
      periodosFechados: backup.periodosFechados ?? {},
      saldosAbertura: backup.saldosAbertura ?? {},
      auditoria,
      atualizadoEm: agora,
    };
    depois.auditoria = [
      ...depois.auditoria,
      eventoRestauro(depois, utilizador, agora, `Cópia de segurança restaurada (${depois.lancamentos.length} movimentos, exercício ${depois.exercicio?.ano ?? '?'}).`),
    ];
    escritas = calcularEscritasRestauro(estado.base, estado, depois, auth.uid, agora, configPrecondition);
  } else {
    if (!acesso.editar) throw new ContabError('sem_permissao_edicao_contabilidade', 403);

    if (action === 'configurar') {
      const input = validarConfigInput(body.payload);
      if (!antes) {
        const dadosIniciais: DadosIniciaisEmpresa = { ano: input.exercicio.ano, nome: input.exercicio.nome, nif: input.exercicio.nif };
        const baseInicial = { ...criarContabilidadeInicial(empresaId, dadosIniciais), atualizadoEm: 0 };
        depois = atualizarConfiguracao(baseInicial, input.exercicio, input.taxonomia, input.configSaft, utilizador, agora);
        const errosPlano = validarPlano(depois.contas, depois.taxonomia);
        if (errosPlano.length) erroResultado({ erros: errosPlano }, 'Plano de contas incompatível com a taxonomia escolhida.');
      } else {
        const candidato = atualizarConfiguracao(antes, input.exercicio, input.taxonomia, input.configSaft, utilizador, agora);
        // Alterar o exercício ou a taxonomia não pode invalidar o plano nem
        // deixar movimentos já publicados fora do novo exercício.
        const errosConfig = [
          ...validarPlano(candidato.contas, candidato.taxonomia),
          ...candidato.lancamentos.flatMap((l) =>
            validarLancamento(candidato, l, undefined, { permitirPeriodoFechado: true }),
          ),
        ];
        if (errosConfig.length) {
          erroResultado({ erros: [...new Set(errosConfig)].slice(0, 10) }, 'Configuração incompatível com os movimentos existentes.');
        }
        depois = candidato;
      }
    } else {
      if (!antes) throw new ContabError('contabilidade_nao_inicializada', 409, ['Guarde primeiro os dados do exercício.']);
      switch (action) {
        case 'abertura': {
          const saldos = validarSaldosAberturaInput(body.payload);
          const r = definirSaldosAbertura(antes, saldos, utilizador, agora);
          if (!r.ok || !r.contab) erroResultado(r, 'Saldos de abertura inválidos.');
          depois = r.contab;
          break;
        }
        case 'adicionar_conta': {
          const conta = validarContaInput(body.payload);
          const r = adicionarConta(antes, conta, utilizador, agora);
          if (!r.ok || !r.contab) erroResultado(r, 'Conta inválida.');
          depois = r.contab;
          break;
        }
        case 'publicar': {
          const dados = validarLancamentoInput(body.payload);
          const r = publicarLancamento(antes, dados, { utilizador, agora });
          if (!r.ok || !r.contab) erroResultado(r, 'Lançamento inválido.');
          depois = r.contab;
          break;
        }
        case 'reverter': {
          const payload = objeto(body.payload, 'reversão');
          const lancamentoId = String(payload.lancamentoId || '').trim();
          if (!ID_RE.test(lancamentoId)) throw new ContabError('lancamento_invalido', 400, ['Movimento inválido.']);
          const r = reverterLancamento(antes, lancamentoId, { utilizador, agora });
          if (!r.ok || !r.contab) erroResultado(r, 'Não foi possível reverter.');
          depois = r.contab;
          break;
        }
        case 'fechar': {
          const payload = objeto(body.payload, 'fecho');
          const ano = payload.ano;
          const periodo = payload.periodo;
          if (typeof ano !== 'number' || typeof periodo !== 'number') {
            throw new ContabError('fecho_invalido', 400, ['Ano e período obrigatórios.']);
          }
          const r = fecharPeriodo(antes, ano, periodo, utilizador, agora);
          if (!r.ok || !r.contab) erroResultado(r, 'Não foi possível fechar o período.');
          depois = r.contab;
          break;
        }
        case 'registar_exportacao': {
          const errosSaft = validarParaSaft(antes);
          if (errosSaft.length) throw new ContabError('saft_invalido', 422, errosSaft);
          depois = registarExportacaoSaft(
            antes,
            utilizador,
            `Exportado SAF-T (PT) 1.04_01 com ${antes.lancamentos.length} movimentos.`,
            agora,
          );
          break;
        }
        default:
          throw new ContabError('acao_invalida', 400);
      }
    }
    escritas = calcularEscritas(estado.base, antes, depois, auth.uid, agora, configPrecondition);
  }

  await commitFirestoreBatch(env, escritas, fetchImpl);
  return depois;
}
