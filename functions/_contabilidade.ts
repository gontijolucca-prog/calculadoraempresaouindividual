/**
 * Contabilidade — regras de acesso e operações do lado do servidor.
 *
 * O browser lê o estado através de `GET /api/contabilidade` e todas as
 * escritas passam por `POST /api/contabilidade` (esta camada). O servidor:
 *  - valida o token e o cargo no gabinete (`_acessoD1`: admin/contabilista ou
 *    permissão personalizada `ver-contabilidade` / `editar-contabilidade`);
 *  - reconstrói o estado a partir da D1 (`_contabD1`: config + lançamentos +
 *    auditoria + fechos);
 *  - executa o motor contabilístico (o mesmo código da aplicação);
 *  - grava config + movimento + auditoria + fecho na mesma operação atómica
 *    com guarda de `rev` (conflito → `ConflitoRevD1`, a API relê e repete).
 */
import { dbDados } from './_d1';
import {
  ConflitoRevD1,
  carregarEstadoRemotoD1,
  gravarAcaoD1,
  type EstadoRemotoD1,
} from './_contabD1';
import {
  loadGabinete,
  type AuthContext,
} from './_equipaAccess';
import {
  resolverAcessoContabilidade as resolverAcessoContabilidadeD1,
  type AcessoContabilidade,
  type GabineteMeta,
} from './_acessoD1';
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
  TaxonomiaSaft,
  TipoLancamento,
} from '../src/lib/contabilidade/tipos';
import { VERSAO_CONTABILIDADE } from '../src/lib/contabilidade/tipos';

type Env = Record<string, unknown>;

export { ConflitoRevD1 };
export type EstadoRemoto = EstadoRemotoD1;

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

// ─── Acessos (fonte única: _acessoD1, espelho das regras Firestore) ──────────

export type { AcessoContabilidade };

export function resolverAcessoContabilidade(meta: GabineteMeta, uid: string): AcessoContabilidade {
  return resolverAcessoContabilidadeD1(meta, uid);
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
): Promise<ContabilidadeEmpresa> {
  const gabineteId = String(body.gabineteId || '').trim();
  const empresaId = String(body.empresaId || '').trim();
  const action = String(body.action || '').trim();
  if (!ID_RE.test(gabineteId) || !ID_RE.test(empresaId) || gabineteId === 'shared') {
    throw new ContabError('identificador_invalido', 400);
  }
  const db = dbDados(env);
  if (!db) throw new ContabError('servico_contabilidade_indisponivel', 503);
  const meta = await loadGabinete(env, gabineteId);
  const acesso = resolverAcessoContabilidade(meta, auth.uid);
  if (!acesso.ver) throw new ContabError('sem_permissao_contabilidade', 403);

  const agora = Date.now();
  const utilizador = auth.email || auth.uid || 'utilizador';
  const estado = await carregarEstadoRemotoD1(db, gabineteId, empresaId);
  const antes = estado.contab;
  // Concorrência otimista: qualquer operação escreve a config com guarda do
  // `rev` lido; se outro utilizador a alterou entretanto, `gravarAcaoD1`
  // lança `ConflitoRevD1` e a API relê o estado e repete a operação.
  let depois: ContabilidadeEmpresa;
  let restauro = false;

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
    restauro = true;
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
  }

  await gravarAcaoD1(db, {
    gabineteId,
    empresaId,
    estado,
    depois,
    uid: auth.uid,
    agoraMs: agora,
    restauro,
  });
  return depois;
}
