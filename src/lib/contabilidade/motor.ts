/**
 * Motor de contabilidade: validação, lançamentos imutáveis, reversões,
 * fecho de períodos, balancete e auditoria.
 *
 * Regras de integridade (requisitos c), d), e), f) e i) da Portaria 293/2017):
 * - Só contas de movimento (GM) recebem lançamentos;
 * - Cada lançamento tem de estar equilibrado (débito = crédito) e ter pelo
 *   menos uma linha a débito e uma a crédito;
 * - Movimentos publicados nunca são editados nem apagados: uma correção é
 *   feita por um novo movimento de reversão, que fica ligado ao original;
 * - Períodos fechados recusam novos movimentos;
 * - Todas as operações relevantes ficam registadas na trilha de auditoria.
 */
import {
  CONTAS_BASE,
  DIARIOS_BASE,
} from './planoContas';
import type {
  CategoriaConta,
  ConfigSaft,
  ContaContabil,
  ContabilidadeEmpresa,
  ContextoUtilizador,
  DadosExercicio,
  DadosNovoLancamento,
  EventoAuditoriaContabil,
  LancamentoContabil,
  LinhaLancamento,
  TaxonomiaSaft,
  TipoLancamento,
} from './tipos';
import { VERSAO_CONTABILIDADE } from './tipos';

export interface ResultadoLancamento {
  ok: boolean;
  contab?: ContabilidadeEmpresa;
  lancamento?: LancamentoContabil;
  erros?: string[];
}

export interface ResultadoContab {
  ok: boolean;
  contab?: ContabilidadeEmpresa;
  erros?: string[];
}

export interface LinhaBalancete {
  contaId: string;
  descricao: string;
  categoria: CategoriaConta;
  aberturaDebito: number;
  aberturaCredito: number;
  movimentoDebito: number;
  movimentoCredito: number;
  fechoDebito: number;
  fechoCredito: number;
}

export interface Balancete {
  linhas: LinhaBalancete[];
  totais: {
    aberturaDebito: number;
    aberturaCredito: number;
    movimentoDebito: number;
    movimentoCredito: number;
    fechoDebito: number;
    fechoCredito: number;
  };
}

const dois = (n: number) => String(n).padStart(2, '0');

export function novoId(prefixo = ''): string {
  return `${prefixo}${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

/** Data local no formato AAAA-MM-DD. */
export function dataIsoLocal(d: Date = new Date()): string {
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
}

/** Data e hora local no formato AAAA-MM-DDThh:mm:ss (sem fuso, como o SAF-T exige). */
export function dataHoraIsoLocal(d: Date = new Date()): string {
  return `${dataIsoLocal(d)}T${dois(d.getHours())}:${dois(d.getMinutes())}:${dois(d.getSeconds())}`;
}

export function dataValida(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const [a, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function dataHoraValida(iso: string): boolean {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(iso);
  if (!m || !dataValida(m[1])) return false;
  const h = Number(m[2]);
  const mi = Number(m[3]);
  const s = Number(m[4]);
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59 && s >= 0 && s <= 59;
}

/** Converte texto em euros (ex.: "1.234,56" ou "1234.56") para cêntimos. */
export function parseEurCentavos(texto: string): number | null {
  let s = String(texto ?? '').trim().replace(/\s/g, '').replace(/€/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const v = Number(s);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 100);
}

export function formatarEur(centavos: number): string {
  const v = (Number.isFinite(centavos) ? centavos : 0) / 100;
  return v.toLocaleString('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

export function formatarEurSaft(centavos: number): string {
  return ((Number.isFinite(centavos) ? centavos : 0) / 100).toFixed(2);
}

export function chavePeriodo(ano: number, periodo: number): string {
  return `${ano}-${dois(periodo)}`;
}

export function periodoEstaFechado(contab: ContabilidadeEmpresa, ano: number, periodo: number): boolean {
  return !!contab.periodosFechados[chavePeriodo(ano, periodo)];
}

export interface DadosIniciaisEmpresa {
  nome?: string;
  nif?: string;
  ano?: number;
}

export function criarContabilidadeInicial(
  empresaId: string,
  dados: DadosIniciaisEmpresa = {},
): ContabilidadeEmpresa {
  const ano = dados.ano ?? new Date().getFullYear();
  return {
    versao: VERSAO_CONTABILIDADE,
    empresaId,
    exercicio: {
      ano,
      inicio: `${ano}-01-01`,
      fim: `${ano}-12-31`,
      companyId: (dados.nif ?? '').replace(/\D/g, ''),
      nif: (dados.nif ?? '').replace(/\D/g, ''),
      nome: dados.nome ?? '',
      enderecoDetalhe: '',
      localidade: '',
      codigoPostal: '',
    },
    taxonomia: 'S',
    contas: CONTAS_BASE.map((c) => ({ ...c })),
    diarios: DIARIOS_BASE.map((d) => ({ ...d })),
    saldosAbertura: {},
    lancamentos: [],
    periodosFechados: {},
    auditoria: [],
    configSaft: {
      // Dados do produtor do software (cabeçalho SAF-T): defaults da versão
      // candidata ao SVAT. Continuam editáveis na configuração da contabilidade.
      productCompanyTaxID: '255035284',
      productID: 'Estudo 360/Lucca Rodrigues Gontijo',
      productVersion: '1.0.0',
      softwareCertificateNumber: 0,
    },
    atualizadoEm: Date.now(),
  };
}

function erroEvento(
  contab: ContabilidadeEmpresa,
  utilizador: string,
  acao: string,
  detalhe: string,
  agoraMs: number,
  extra: Partial<EventoAuditoriaContabil> = {},
): EventoAuditoriaContabil {
  return {
    id: novoId('ev_'),
    em: agoraMs,
    utilizador: utilizador || 'utilizador',
    acao,
    detalhe: detalhe.slice(0, 400),
    ...extra,
  };
}

function normalizarUtilizador(ctx: ContextoUtilizador): { utilizador: string; agoraMs: number } {
  const utilizador = (ctx.utilizador || 'utilizador').trim().slice(0, 120) || 'utilizador';
  const agoraMs = Number.isFinite(ctx.agora) ? Number(ctx.agora) : Date.now();
  return { utilizador, agoraMs };
}

export function validarDiarios(diarios: ContabilidadeEmpresa['diarios']): string[] {
  const erros: string[] = [];
  const vistos = new Set<string>();
  for (const d of diarios) {
    const id = (d.id ?? '').trim();
    if (!id || id.length > 30 || /\s/.test(id)) erros.push(`Diário inválido: "${id || '(vazio)'}" (1 a 30 caracteres, sem espaços).`);
    if (vistos.has(id)) erros.push(`Diário duplicado: "${id}".`);
    vistos.add(id);
    const desc = (d.descricao ?? '').trim();
    if (!desc || desc.length > 60) erros.push(`Descrição do diário "${id}" tem de ter 1 a 60 caracteres.`);
  }
  return erros;
}

export function validarPlano(contas: ContaContabil[], taxonomia: TaxonomiaSaft): string[] {
  const erros: string[] = [];
  const porId = new Map<string, ContaContabil>();
  for (const c of contas) {
    const id = (c.id ?? '').trim();
    if (!id || id.length < 2 || id.length > 30 || /\s/.test(id)) {
      erros.push(`Conta inválida: "${id || '(vazio)'}" (2 a 30 caracteres, sem espaços).`);
      continue;
    }
    if (!/^[0-9]+$/.test(id)) erros.push(`Conta ${id}: o código só pode ter algarismos.`);
    if (porId.has(id)) erros.push(`Conta duplicada: ${id}.`);
    porId.set(id, c);
  }
  const categorias: CategoriaConta[] = ['GR', 'GA', 'GM'];
  for (const c of contas) {
    const id = (c.id ?? '').trim();
    if (!porId.has(id)) continue;
    if (!categorias.includes(c.categoria)) erros.push(`Conta ${id}: categoria inválida.`);
    const desc = (c.descricao ?? '').trim();
    if (!desc || desc.length > 100) erros.push(`Conta ${id}: descrição obrigatória (1 a 100 caracteres).`);
    const parent = c.agrupadora?.trim();
    const tax = c.taxonomia?.trim();
    if (c.categoria === 'GR') {
      if (parent) erros.push(`Conta ${id}: uma conta de 1.º grau (GR) não tem agrupadora.`);
      if (tax) erros.push(`Conta ${id}: uma conta GR não leva código de taxonomia.`);
    } else {
      if (!parent) erros.push(`Conta ${id}: falta a conta agrupadora.`);
      else {
        const p = porId.get(parent);
        if (!p) erros.push(`Conta ${id}: a agrupadora ${parent} não existe.`);
        else {
          if (!id.startsWith(parent)) erros.push(`Conta ${id}: a agrupadora ${parent} tem de ser um prefixo do código.`);
          if (p.categoria === 'GM') erros.push(`Conta ${id}: a agrupadora ${parent} é uma conta de movimento; tem de ser GR ou GA.`);
        }
      }
    }
    if (c.categoria === 'GM') {
      if (!tax) {
        erros.push(taxonomia === 'O'
          ? `Conta ${id}: código de taxonomia obrigatório (com referencial O tem de ser 1).`
          : `Conta ${id}: falta o código de taxonomia SNC (Taxonomia ${taxonomia}).`);
      } else if (taxonomia === 'O') {
        if (tax !== '1') erros.push(`Conta ${id}: com referencial O o código de taxonomia tem de ser 1.`);
      } else {
        const n = Number(tax);
        if (!/^\d+$/.test(tax) || !Number.isInteger(n) || n < 1 || n > 999) {
          erros.push(`Conta ${id}: código de taxonomia inválido "${tax}" (1 a 999).`);
        }
      }
    } else if (tax) {
      erros.push(`Conta ${id}: só contas de movimento (GM) levam código de taxonomia.`);
    }
  }
  // Uma conta GM não pode ter filhas; um GM que seja pai devia ser GA.
  for (const c of contas) {
    if (c.categoria === 'GM' && c.agrupadora === undefined) continue;
    for (const filha of contas) {
      if (filha.agrupadora === c.id && c.categoria === 'GM') {
        erros.push(`Conta ${c.id}: é de movimento (GM) mas tem a subconta ${filha.id}; passa-a a GA.`);
      }
    }
  }
  // Ciclos e ligação obrigatória a uma conta GR.
  for (const c of contas) {
    let atual: ContaContabil | undefined = c;
    const vistos = new Set<string>();
    while (atual && atual.categoria !== 'GR') {
      if (vistos.has(atual.id)) {
        erros.push(`Conta ${c.id}: hierarquia circular.`);
        break;
      }
      vistos.add(atual.id);
      const paiId = atual.agrupadora;
      if (!paiId) break;
      atual = porId.get(paiId);
      if (!atual) break;
    }
  }
  return [...new Set(erros)];
}

export function validarAbertura(contab: ContabilidadeEmpresa): string[] {
  const erros: string[] = [];
  const contas = new Map(contab.contas.map((c) => [c.id, c]));
  let totalD = 0;
  let totalC = 0;
  for (const [id, saldo] of Object.entries(contab.saldosAbertura ?? {})) {
    const conta = contas.get(id);
    if (!conta) { erros.push(`Saldo de abertura em conta inexistente: ${id}.`); continue; }
    if (conta.categoria !== 'GM') { erros.push(`Saldo de abertura só em contas de movimento (${id} é ${conta.categoria}).`); continue; }
    const d = saldo?.debito;
    const c = saldo?.credito;
    if (!Number.isInteger(d) || d < 0 || !Number.isInteger(c) || c < 0) {
      erros.push(`Saldo de abertura da conta ${id}: valores inválidos.`);
      continue;
    }
    if (d > 0 && c > 0) erros.push(`Saldo de abertura da conta ${id}: indique débito ou crédito, não os dois.`);
    totalD += d;
    totalC += c;
  }
  if (totalD !== totalC) {
    erros.push(`Saldos de abertura desequilibrados: débito ${formatarEur(totalD)} ≠ crédito ${formatarEur(totalC)} (diferença ${formatarEur(Math.abs(totalD - totalC))}).`);
  }
  return erros;
}

function validarLinhasLancamento(contab: ContabilidadeEmpresa, linhas: LinhaLancamento[]): string[] {
  const erros: string[] = [];
  const contas = new Map(contab.contas.map((c) => [c.id, c]));
  if (!Array.isArray(linhas) || linhas.length < 2) {
    erros.push('O lançamento tem de ter pelo menos duas linhas (uma a débito e uma a crédito).');
    return erros;
  }
  let totalD = 0;
  let totalC = 0;
  let temDebito = false;
  let temCredito = false;
  const ids = new Set<string>();
  for (const l of linhas) {
    const rid = (l.id ?? '').trim();
    if (!rid || rid.length > 30) erros.push('Linha sem RecordID válido (1 a 30 caracteres).');
    if (ids.has(rid)) erros.push(`RecordID repetido no mesmo lançamento: ${rid}.`);
    ids.add(rid);
    const conta = contas.get(l.contaId);
    if (!conta) erros.push(`Linha ${rid}: conta "${l.contaId}" não existe no plano de contas.`);
    else if (conta.categoria !== 'GM') erros.push(`Linha ${rid}: a conta ${l.contaId} é ${conta.categoria}; só contas de movimento (GM) recebem lançamentos.`);
    const d = l.debito;
    const c = l.credito;
    if (!Number.isInteger(d) || d < 0 || !Number.isInteger(c) || c < 0) {
      erros.push(`Linha ${rid}: valores têm de ser cêntimos inteiros não negativos.`);
      continue;
    }
    if (d === 0 && c === 0) erros.push(`Linha ${rid}: indique um valor a débito ou a crédito.`);
    if (d > 0 && c > 0) erros.push(`Linha ${rid}: não pode ter débito e crédito ao mesmo tempo.`);
    if (d > 0) temDebito = true;
    if (c > 0) temCredito = true;
    const desc = (l.descricao ?? '').trim();
    if (!desc || desc.length > 200) erros.push(`Linha ${rid}: descrição obrigatória (1 a 200 caracteres).`);
    totalD += d;
    totalC += c;
  }
  if (!temDebito || !temCredito) erros.push('O lançamento tem de ter pelo menos uma linha a débito e uma a crédito.');
  if (totalD !== totalC) erros.push(`Lançamento desequilibrado: débito ${formatarEur(totalD)} ≠ crédito ${formatarEur(totalC)}.`);
  if (totalD === 0 && totalC === 0) erros.push('O lançamento não pode ter valor zero.');
  return erros;
}

export function validarLancamento(
  contab: ContabilidadeEmpresa,
  l: LancamentoContabil,
  ignorarIdInterno?: string,
  opcoes: { permitirPeriodoFechado?: boolean } = {},
): string[] {
  const erros: string[] = [];
  const rotulo = l.transactionId || l.id || '(sem identificação)';
  const eq = contab.exercicio;
  if (!dataValida(l.dataDocumento)) erros.push(`Movimento ${rotulo}: data do documento inválida.`);
  else if (l.dataDocumento < eq.inicio || l.dataDocumento > eq.fim) erros.push(`Movimento ${rotulo}: a data do documento tem de estar dentro do exercício (${eq.inicio} a ${eq.fim}).`);
  if (!dataValida(l.dataMovimento)) erros.push(`Movimento ${rotulo}: data do movimento inválida.`);
  else if (l.dataMovimento < eq.inicio || l.dataMovimento > eq.fim) erros.push(`Movimento ${rotulo}: a data do movimento tem de estar dentro do exercício (${eq.inicio} a ${eq.fim}).`);
  if (!Number.isInteger(l.periodo) || l.periodo < 1 || l.periodo > 16) erros.push(`Movimento ${rotulo}: período inválido (1 a 12; 13 a 16 só em apuramento/ajustamento).`);
  else if (l.periodo > 12 && l.tipo !== 'A' && l.tipo !== 'J') erros.push(`Movimento ${rotulo}: períodos 13 a 16 só para movimentos de apuramento (A) ou ajustamento (J).`);
  if (!contab.diarios.some((d) => d.id === l.diarioId)) erros.push(`Movimento ${rotulo}: diário "${l.diarioId}" não existe.`);
  if (!l.diarioId || /\s/.test(l.diarioId) || l.diarioId.length > 30) erros.push(`Movimento ${rotulo}: identificador de diário inválido.`);
  if (!l.docArquivo || l.docArquivo.length > 20 || /\s/.test(l.docArquivo)) erros.push(`Movimento ${rotulo}: número de arquivo do documento tem de ter 1 a 20 caracteres sem espaços.`);
  const transactionEsperado = `${l.dataDocumento} ${l.diarioId} ${l.docArquivo}`;
  if (l.transactionId !== transactionEsperado) erros.push(`Movimento ${rotulo}: TransactionID tem de ser "${transactionEsperado}".`);
  if (!/^[1-9][0-9]{3}-[01][0-9]-[0-3][0-9] [^ ]{1,30} [^ ]{1,20}$/.test(l.transactionId || '')) erros.push(`Movimento ${rotulo}: TransactionID fora do formato do SAF-T.`);
  if (l.transactionId.length > 70) erros.push(`Movimento ${rotulo}: TransactionID excede 70 caracteres.`);
  if (!l.descricao || !l.descricao.trim() || l.descricao.length > 200) erros.push(`Movimento ${rotulo}: descrição obrigatória (1 a 200 caracteres).`);
  if (!l.sourceId || !l.sourceId.trim() || l.sourceId.length > 30) erros.push(`Movimento ${rotulo}: código do utilizador (SourceID) obrigatório (1 a 30 caracteres).`);
  if (!['N', 'R', 'A', 'J'].includes(l.tipo)) erros.push(`Movimento ${rotulo}: tipificação inválida (N, R, A ou J).`);
  if (!dataHoraValida(l.sistemaEm)) erros.push(`Movimento ${rotulo}: data/hora de registo inválida (AAAA-MM-DDThh:mm:ss).`);
  if (l.reversaoDe) {
    const original = contab.lancamentos.find((x) => x.id === l.reversaoDe);
    if (!original) erros.push(`Movimento ${rotulo}: reversão de um movimento inexistente.`);
    if (original && original.id === l.id) erros.push(`Movimento ${rotulo}: não pode reverter-se a si próprio.`);
  }
  erros.push(...validarLinhasLancamento(contab, l.linhas));
  if (!opcoes.permitirPeriodoFechado && periodoEstaFechado(contab, eq.ano, l.periodo)) {
    erros.push(`Movimento ${rotulo}: o período ${l.periodo} de ${eq.ano} está fechado.`);
  }
  for (const outro of contab.lancamentos) {
    if (outro.id === l.id || outro.id === ignorarIdInterno) continue;
    if (outro.transactionId === l.transactionId) erros.push(`Movimento ${rotulo}: já existe um movimento com este TransactionID.`);
  }
  return [...new Set(erros)];
}

function inserirLancamento(
  contab: ContabilidadeEmpresa,
  dados: DadosNovoLancamento,
  ctx: ContextoUtilizador,
  extra: { reversaoDe?: string; descricao?: string; docArquivo?: string; tipo?: TipoLancamento; idFixo?: string } = {},
): ResultadoLancamento {
  const { utilizador, agoraMs } = normalizarUtilizador(ctx);
  const dataDocumento = (dados.dataDocumento ?? '').trim();
  const dataMovimento = (dados.dataMovimento ?? dataDocumento).trim();
  const tipo: TipoLancamento = extra.tipo ?? dados.tipo ?? 'N';
  const diarioId = (dados.diarioId ?? '').trim();
  const docArquivo = (extra.docArquivo ?? dados.docArquivo ?? '').trim();
  const descricao = (extra.descricao ?? dados.descricao ?? '').trim();
  const periodo = dados.periodo ?? Number(dataDocumento.slice(5, 7));
  const linhas: LinhaLancamento[] = (dados.linhas ?? []).map((l, i) => ({
    id: String(i + 1),
    contaId: (l.contaId ?? '').trim(),
    debito: l.debito,
    credito: l.credito,
    descricao: (l.descricao ?? '').trim(),
  }));
  const transactionId = `${dataDocumento} ${diarioId} ${docArquivo}`;
  const lancamento: LancamentoContabil = {
    // A reversão usa um id determinístico: o servidor recusa uma segunda
    // reversão do mesmo movimento e a ligação ao original fica verificável.
    id: extra.idFixo ?? novoId('lan_'),
    transactionId,
    diarioId,
    periodo: Number.isInteger(periodo) ? periodo : 0,
    dataDocumento,
    dataMovimento,
    descricao,
    docArquivo,
    tipo,
    sourceId: utilizador.slice(0, 30),
    sistemaEm: dataHoraIsoLocal(new Date(agoraMs)),
    linhas,
    ...(extra.reversaoDe ? { reversaoDe: extra.reversaoDe } : {}),
    criadoEm: agoraMs,
    criadoPor: utilizador,
  };
  const erros = validarLancamento(contab, lancamento, undefined, { permitirPeriodoFechado: false });
  if (erros.length) return { ok: false, erros };
  const evento = erroEvento(
    contab,
    utilizador,
    extra.reversaoDe ? 'reverter_lancamento' : 'publicar_lancamento',
    extra.reversaoDe
      ? `Reversão de ${contab.lancamentos.find((x) => x.id === extra.reversaoDe)?.transactionId ?? extra.reversaoDe} (${transactionId})`
      : `Publicado ${transactionId} — ${descricao}`,
    agoraMs,
    { transactionId, periodo: lancamento.periodo },
  );
  const next: ContabilidadeEmpresa = {
    ...contab,
    lancamentos: [...contab.lancamentos, lancamento],
    auditoria: [...contab.auditoria, evento],
    atualizadoEm: agoraMs,
  };
  return { ok: true, contab: next, lancamento };
}

export function publicarLancamento(
  contab: ContabilidadeEmpresa,
  dados: DadosNovoLancamento,
  ctx: ContextoUtilizador,
): ResultadoLancamento {
  return inserirLancamento(contab, dados, ctx);
}

export function reverterLancamento(
  contab: ContabilidadeEmpresa,
  lancamentoId: string,
  ctx: ContextoUtilizador,
): ResultadoLancamento {
  const original = contab.lancamentos.find((l) => l.id === lancamentoId);
  if (!original) return { ok: false, erros: ['Movimento original não encontrado.'] };
  if (contab.lancamentos.some((l) => l.reversaoDe === lancamentoId)) {
    return { ok: false, erros: ['Este movimento já foi revertido; não pode ser revertido outra vez.'] };
  }
  const base = original.docArquivo;
  let docArquivo = `${base}R`;
  if (docArquivo.length > 20) docArquivo = `R${base}`.slice(0, 20);
  // Se por acaso já existir um doc com esse nome no mesmo diário/dia, acrescenta sequência.
  let sufixo = 1;
  while (contab.lancamentos.some((l) => l.dataDocumento === original.dataDocumento && l.diarioId === original.diarioId && l.docArquivo === docArquivo)) {
    docArquivo = `${base.slice(0, 17)}R${sufixo}`.slice(0, 20);
    sufixo += 1;
  }
  const descricao = `Reversão de ${original.transactionId}`.slice(0, 200);
  const linhas = original.linhas.map((l) => ({
    contaId: l.contaId,
    debito: l.credito,
    credito: l.debito,
    descricao: `Reversão — ${l.descricao}`.slice(0, 200),
  }));
  return inserirLancamento(
    contab,
    {
      diarioId: original.diarioId,
      dataDocumento: original.dataDocumento,
      dataMovimento: original.dataMovimento,
      periodo: original.periodo,
      descricao,
      docArquivo,
      tipo: 'R',
      linhas,
    },
    ctx,
    { reversaoDe: original.id, descricao, docArquivo, tipo: 'R', idFixo: `rev_${original.id}` },
  );
}

/** Configuração do exercício e do cabeçalho SAF-T (operação auditada). */
export function atualizarConfiguracao(
  contab: ContabilidadeEmpresa,
  exercicio: DadosExercicio,
  taxonomia: TaxonomiaSaft,
  configSaft: ConfigSaft,
  utilizador: string,
  agoraMs: number = Date.now(),
): ContabilidadeEmpresa {
  const evento = erroEvento(
    contab,
    utilizador,
    'alterar_configuracao',
    'Atualizados os dados do exercício, do cabeçalho SAF-T ou do referencial de taxonomia.',
    agoraMs,
  );
  return {
    ...contab,
    exercicio: { ...exercicio },
    taxonomia,
    configSaft: { ...configSaft },
    auditoria: [...contab.auditoria, evento],
    atualizadoEm: agoraMs,
  };
}

/** Registo de exportação do SAF-T (operação auditada). */
export function registarExportacaoSaft(
  contab: ContabilidadeEmpresa,
  utilizador: string,
  detalhe: string,
  agoraMs: number = Date.now(),
): ContabilidadeEmpresa {
  const evento = erroEvento(contab, utilizador, 'exportar_saft', detalhe.slice(0, 400), agoraMs);
  return { ...contab, auditoria: [...contab.auditoria, evento], atualizadoEm: agoraMs };
}

export function fecharPeriodo(
  contab: ContabilidadeEmpresa,
  ano: number,
  periodo: number,
  utilizador: string,
  agoraMs: number = Date.now(),
): ResultadoContab {
  if (!Number.isInteger(periodo) || periodo < 1 || periodo > 12) return { ok: false, erros: ['Período inválido (1 a 12).'] };
  if (ano !== contab.exercicio.ano) return { ok: false, erros: ['O período não pertence ao exercício desta contabilidade.'] };
  if (periodoEstaFechado(contab, ano, periodo)) return { ok: false, erros: [`O período ${periodo} de ${ano} já está fechado.`] };
  const evento = erroEvento(contab, utilizador, 'fechar_periodo', `Fechado o período ${periodo}/${ano}.`, agoraMs, { periodo });
  return {
    ok: true,
    contab: {
      ...contab,
      periodosFechados: { ...contab.periodosFechados, [chavePeriodo(ano, periodo)]: { fechadoEm: agoraMs, fechadoPor: utilizador || 'utilizador' } },
      auditoria: [...contab.auditoria, evento],
      atualizadoEm: agoraMs,
    },
  };
}

export function adicionarConta(
  contab: ContabilidadeEmpresa,
  conta: { id: string; descricao: string; agrupadora: string; taxonomia: string },
  utilizador: string,
  agoraMs: number = Date.now(),
): ResultadoContab {
  const nova: ContaContabil = {
    id: conta.id.trim(),
    descricao: conta.descricao.trim(),
    categoria: 'GM',
    agrupadora: conta.agrupadora.trim(),
    taxonomia: conta.taxonomia.trim(),
  };
  const contas = [...contab.contas, nova];
  const erros = validarPlano(contas, contab.taxonomia);
  if (erros.length) return { ok: false, erros };
  const evento = erroEvento(contab, utilizador, 'criar_conta', `Conta ${nova.id} — ${nova.descricao}`, agoraMs);
  return {
    ok: true,
    contab: { ...contab, contas, auditoria: [...contab.auditoria, evento], atualizadoEm: agoraMs },
  };
}

/** Cópia da contabilidade com os saldos de abertura validados. */
export function definirSaldosAbertura(
  contab: ContabilidadeEmpresa,
  saldos: ContabilidadeEmpresa['saldosAbertura'],
  utilizador: string,
  agoraMs: number = Date.now(),
): ResultadoContab {
  const next: ContabilidadeEmpresa = { ...contab, saldosAbertura: saldos };
  const erros = validarAbertura(next);
  if (erros.length) return { ok: false, erros };
  const evento = erroEvento(contab, utilizador, 'definir_abertura', `Atualizados os saldos de abertura (${Object.keys(saldos).length} contas).`, agoraMs);
  return { ok: true, contab: { ...next, auditoria: [...next.auditoria, evento], atualizadoEm: agoraMs } };
}

export function calcularBalancete(contab: ContabilidadeEmpresa): Balancete {
  const ordem = [...contab.contas].sort((a, b) => a.id.localeCompare(b.id, 'pt', { numeric: true }));
  const mapa = new Map<string, LinhaBalancete>();
  for (const c of ordem) {
    mapa.set(c.id, {
      contaId: c.id,
      descricao: c.descricao,
      categoria: c.categoria,
      aberturaDebito: 0,
      aberturaCredito: 0,
      movimentoDebito: 0,
      movimentoCredito: 0,
      fechoDebito: 0,
      fechoCredito: 0,
    });
  }
  for (const [id, s] of Object.entries(contab.saldosAbertura ?? {})) {
    const linha = mapa.get(id);
    if (!linha) continue;
    linha.aberturaDebito = s.debito;
    linha.aberturaCredito = s.credito;
  }
  for (const l of contab.lancamentos) {
    for (const linha of l.linhas) {
      const alvo = mapa.get(linha.contaId);
      if (!alvo) continue;
      alvo.movimentoDebito += linha.debito;
      alvo.movimentoCredito += linha.credito;
    }
  }
  // Saldo de fecho das contas de movimento.
  for (const c of contab.contas) {
    if (c.categoria !== 'GM') continue;
    const linha = mapa.get(c.id);
    if (!linha) continue;
    const liquido = linha.aberturaDebito + linha.movimentoDebito - linha.aberturaCredito - linha.movimentoCredito;
    linha.fechoDebito = Math.max(liquido, 0);
    linha.fechoCredito = Math.max(-liquido, 0);
  }
  // Agregação para as contas integradoras e de 1.º grau (saldos devedores e
  // credores evidenciados separadamente, como a Portaria 302/2016 exige).
  for (const c of [...contab.contas].sort((a, b) => b.id.length - a.id.length)) {
    if (c.categoria === 'GM') continue;
    const linha = mapa.get(c.id);
    if (!linha) continue;
    for (const filha of contab.contas) {
      if ((filha.agrupadora ?? '') !== c.id) continue;
      const f = mapa.get(filha.id);
      if (!f) continue;
      linha.aberturaDebito += f.aberturaDebito;
      linha.aberturaCredito += f.aberturaCredito;
      linha.movimentoDebito += f.movimentoDebito;
      linha.movimentoCredito += f.movimentoCredito;
      linha.fechoDebito += f.fechoDebito;
      linha.fechoCredito += f.fechoCredito;
    }
  }
  const linhas = [...mapa.values()].sort((a, b) => a.contaId.localeCompare(b.contaId, 'pt', { numeric: true }));
  const gm = linhas.filter((l) => l.categoria === 'GM');
  const totais = {
    aberturaDebito: gm.reduce((s, l) => s + l.aberturaDebito, 0),
    aberturaCredito: gm.reduce((s, l) => s + l.aberturaCredito, 0),
    movimentoDebito: gm.reduce((s, l) => s + l.movimentoDebito, 0),
    movimentoCredito: gm.reduce((s, l) => s + l.movimentoCredito, 0),
    fechoDebito: linhas.filter((l) => l.categoria === 'GR').reduce((s, l) => s + l.fechoDebito, 0),
    fechoCredito: linhas.filter((l) => l.categoria === 'GR').reduce((s, l) => s + l.fechoCredito, 0),
  };
  return { linhas, totais };
}
