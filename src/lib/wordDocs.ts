/**
 * Geração de documentos em Word (.doc) — HTML estilizado que o Word/Pages/
 * LibreOffice abrem como documento editável. Sem bibliotecas externas: cada
 * documento é um HTML A4 que reproduz os modelos enviados pela contabilista
 * (Demonstrações Financeiras do TOConline, Declaração de Responsabilidade e
 * Ata de AG), preenchido com os dados que a app já tem.
 *
 * Regra: NUNCA inventar números. O que a app não sabe (balanço, tesouraria,
 * imposto oficial) fica como traço para a contabilista completar.
 */
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';
import type { ContabilidadeData, DrRubricas, DrContabil, DrAnoAnterior } from '../ClientProfile';
import type { PreviSaState } from '../previSaState';
import { defaultPreviSaState } from '../previSaState';
import { impostoEstimado, totalGastosClasse6, totalRendimentosClasse7 } from './previsaCalc';
import { PDF_COLORS as BASE, paletaPdf, type PaletaPdf } from './pdfTheme';
import { nomeMarcaDocumento } from './marcaDocumento';

// ─── Helpers de formatação ──────────────────────────────────────────────────

// Formato pt-PT clássico (igual ao TOConline): milhares com ponto, decimais com
// vírgula, sempre 2 casas. Determinístico — não depende do ICU do browser, que
// usa espaço como separador de milhares e não agrupa números de 4 dígitos.
function fmt(n: number): string {
  const [int, dec] = Math.abs(n).toFixed(2).split('.');
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-' : '') + grouped + ',' + dec;
}

/** Percentagem sem casas decimais desnecessárias: 60 → "60", 12.5 → "12,5". */
function fmtPct(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return fmt(n).replace(/0+$/, '').replace(/,$/, '');
}

/**
 * Valor com sinal contabilístico: negativo entre parêntesis; zero REAL → 0,00.
 * Ausente/indefinido → vazio (cada documento desenha o traço DASH na célula).
 */
function val(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
}

/** Traço para campo por preencher (mantém a linha visível no documento). */
const DASH = '<span class="dash">&#8212;&#8212;&#8212;&#8212;&#8212;&#8212;&#8212;</span>';

/** Traço único para "sem dados" nos Fluxos de Caixa (zero ≠ sem dados). */
const TRAZO = '<span class="dash">&#8212;</span>';

/** Valor dos Fluxos de Caixa: 0 explícito → 0,00; negativo entre parêntesis;
 *  ausente → traço único (nunca célula em branco). */
function valFluxo(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return TRAZO;
  if (n === 0) return '0,00';
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
}

/** Sublinhado pontilhado curto para placeholders inline (….…). */
const FILL = '<span class="fill">&#8230;&#8230;&#8230;&#8230;&#8230;&#8230;&#8230;</span>';

const esc = (s: string) =>
  (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function slug(s: string): string {
  return (s || 'documento')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '_').slice(0, 60) || 'documento';
}

// ─── Dados derivados da empresa ───────────────────────────────────────────────

interface Ctx {
  emp: EmpresaRecord;
  office: OfficeSettings;
  prev: PreviSaState;
  cont: Partial<ContabilidadeData>;
  /** Saldos de abertura (= fecho do ano anterior), quando o SAF-T os trouxe. */
  contAb: Partial<ContabilidadeData>;
  nome: string;
  nif: string;
  ano: number;
  anoAnt: number;
  contabilista: string;
  cedula: string;
  localEscritorio: string;
}

function ctx(emp: EmpresaRecord, office: OfficeSettings): Ctx {
  const prev = { ...defaultPreviSaState(), ...(emp.previsa ?? {}) } as PreviSaState;
  const cont = (emp.profile?.contabilidade ?? {}) as Partial<ContabilidadeData>;
  const contAb = (emp.profile?.contabilidadeAbertura ?? {}) as Partial<ContabilidadeData>;
  const nome = (emp.nome || emp.profile?.nomeCliente || 'Empresa').trim();
  const nif = (emp.nif || emp.profile?.nif || '').trim();
  const ano = prev.periodo || new Date().getFullYear() - 1;
  const cor = String(office.corPrimaria || '').trim();
  C = paletaPdf(cor);
  COR_ATUAL = C.blue;
  const sociedade = office.tipo === 'sociedade';
  const contabilista = (sociedade ? (office.contabilistaResponsavel || office.nome) : office.nome) || '';
  return {
    emp, office, prev, cont, contAb, nome, nif, ano, anoAnt: ano - 1,
    contabilista,
    cedula: office.cedulaProfissional || '',
    localEscritorio: office.localidade || '',
  };
}

/**
 * Valor de contabilidade: número finito (INCLUINDO 0 explícito) → esse número;
 * ausente/NaN → null (traço). Um zero real nunca é confundido com ausência.
 */
function cv(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): number | null {
  const v = cont[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Presença para badges/estado: só conta valor explícito E diferente de zero. */
function cvPreenchido(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): boolean {
  const v = cv(cont, key);
  return v != null && v !== 0;
}

/** Número finito (incluindo 0) ou null. Usado na Ata, onde 0 é um valor real. */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Formata um valor do Balanço: 0 real → «0,00»; negativo → «(…)»; ausente → ''. */
function valNum(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
}

/**
 * A contabilidade tem dados reais? O bloco `defaultProfile.contabilidade` é
 * tudo a zeros com `saftImportado:false` (cliente novo por preencher) — nesse
 * caso um 0 não é um zero real, é ausência de dados. Com SAF-T importado ou
 * pelo menos um campo numérico ≠ 0, um 0 escrito é um ZERO REAL (conta 812/818
 * saldadas a zero) e não pode ser trocado por estimativa nem por traço.
 */
function temDadosContab(cont: Partial<ContabilidadeData>): boolean {
  if (cont.saftImportado === true) return true;
  return Object.values(cont).some((v) => typeof v === 'number' && Number.isFinite(v) && v !== 0);
}

/** Valor real de contabilidade: distingue zero real (existe:true, valor:0) de ausente. */
export function valorContab(
  cont: Partial<ContabilidadeData>,
  key: keyof ContabilidadeData,
): { valor: number | null; existe: boolean } {
  const v = cont[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return { valor: null, existe: false };
  if (!temDadosContab(cont)) return { valor: null, existe: false };
  return { valor: v, existe: true };
}

function numOuNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

const MESES_PT = ['janeiro', 'fevereiro', 'mar&ccedil;o', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const MESES_EXTENSO = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** ISO AAAA-MM-DD → "28 de março de 2025". Vazio/inválido → null (nunca inventa data). */
function dataIsoPorExtenso(iso: unknown): string | null {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return null;
  const ano = Number(m[1]), mes = Number(m[2]), dia = Number(m[3]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return null;
  return `${dia} de ${MESES_EXTENSO[mes - 1]} de ${ano}`;
}

/** HH:MM → "18h30". Vazio/inválido → null. */
function horaPorExtenso(hora: unknown): string | null {
  if (typeof hora !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(hora.trim());
  if (!m) return null;
  const hh = Number(m[1]), mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${hh}h${String(mm).padStart(2, '0')}`;
}

/** Data por extenso em pt-PT ("5 de junho de 2026"). */
export function dataPorExtenso(d: Date): string {
  return `${d.getDate()} de ${MESES_PT[d.getMonth()]} de ${d.getFullYear()}`;
}

/** Data de hoje por extenso ("5 de junho de 2026") — data de emissão dos documentos. */
function hojePorExtenso(): string {
  const d = new Date();
  return `${d.getDate()} de ${MESES_PT[d.getMonth()]} de ${d.getFullYear()}`;
}

/** Converte uma data de <input type="date"> (AAAA-MM-DD) em Date local. */
export function dataIsoParaDate(iso: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return undefined;
  return d;
}

// ─── Demonstração de Resultados por Naturezas — modelo de valores ──────────────
//
// Quatro estados possíveis de um valor (nunca confundir):
//   real      — contabilidade / SAF-T (inclui 0,00 real: conta 812/818 a zero)
//   estimado  — motor Previsão ou derivado (RAI − imposto)
//   ausente   — não há dado → «—» (nunca célula vazia nem 0,00 inventado)
// O zero real NUNCA é substituído por estimativa nem por derivado.

export type EstadoDR = 'real' | 'estimado' | 'ausente';
export interface ValorDR { valor: number | null; estado: EstadoDR }

const ausenteDR = (): ValorDR => ({ valor: null, estado: 'ausente' });
const conhecidoDR = (v: number | null | undefined, estado: Exclude<EstadoDR, 'ausente'>): ValorDR =>
  typeof v === 'number' && Number.isFinite(v) ? { valor: v, estado } : ausenteDR();
const negDR = (v: ValorDR): ValorDR =>
  v.valor == null ? v : { valor: -v.valor, estado: v.estado };

/** Formato contabilístico: 2 casas, milhares com ponto, negativos entre parênteses. */
function fmtContab(n: number): string {
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
}

/** Texto de uma célula/valor: número conhecido (inclui 0,00 real) ou «—»; marca (est.) se estimado. */
function textoValor(v: ValorDR): string {
  if (v.valor == null) return '<span class="dash">&mdash;</span>';
  const marca = v.estado === 'estimado' ? ' <span class="est">(est.)</span>' : '';
  return `${fmtContab(v.valor)}${marca}`;
}

/** Previsão tem dados? Inclui o RAI manual (c701_rai) sem rai_*. */
export function temDadosPrevisao(prev: PreviSaState): boolean {
  const s = (prev ?? {}) as unknown as Record<string, unknown>;
  return Object.entries(s).some(([k, v]) =>
    (k.startsWith('rai_') || k === 'volumeNegocios' || k === 'c701_rai')
    && typeof v === 'number' && Number.isFinite(v) && v !== 0,
  );
}

/** Rubricas de rendimentos/gastos preenchidas no Previsão (exclui imposto diferido 8122). */
function temRubricasPrevisao(prev: PreviSaState): boolean {
  const s = (prev ?? {}) as unknown as Record<string, unknown>;
  return Object.entries(s).some(([k, v]) =>
    k.startsWith('rai_') && !k.startsWith('rai_8122') && typeof v === 'number' && Number.isFinite(v) && v !== 0,
  );
}

/**
 * Imposto sobre o rendimento do período: valor REAL da contabilidade (conta
 * 812 — inclui 0,00 real) quando existe; senão a ESTIMATIVA do motor Previsão
 * (IRC liquidado + tributações autónomas), que pode ser 0,00 (prejuízo); só
 * fica ausente quando não há dados nenhuns.
 */
function impostoPeriodo(c: Ctx): { valor: number | null; estimado: boolean } {
  const real = valorContab(c.cont, 'impostoRendimento');
  if (real.existe) return { valor: real.valor, estimado: false };
  const dc = c.cont.drContabil as DrContabil | undefined;
  if (dc && numOuNull(dc.impostoRendimento) != null) {
    return { valor: dc.impostoRendimento as number, estimado: false };
  }
  if (!temDadosPrevisao(c.prev)) return { valor: null, estimado: false };
  // Previsão: se há rendimentos/gastos mas o utilizador não ligou «calcular
  // RAI» nem indicou um RAI manual (c701), o motor tem de usar o RAI calculado
  // (o mesmo que a DR mostra) — senão assumia RAI = 0 e imposto = 0.
  const raiManual = !c.prev.useRaiCalc && Number.isFinite(c.prev.c701_rai) && c.prev.c701_rai !== 0;
  const prevEfetivo = raiManual || c.prev.useRaiCalc ? c.prev : { ...c.prev, useRaiCalc: true };
  return { valor: impostoEstimado(prevEfetivo) ?? 0, estimado: true };
}

/** Resultado líquido do período: contabilidade (818, inclui 0,00 real) ou RAI − imposto (derivado). */
function resultadoLiquido(c: Ctx): { valor: number | null; estimado: boolean } {
  const real = valorContab(c.cont, 'resultadoLiquido');
  if (real.existe) return { valor: real.valor, estimado: false };
  const dc = c.cont.drContabil as DrContabil | undefined;
  if (dc && numOuNull(dc.resultadoLiquido) != null) {
    return { valor: dc.resultadoLiquido as number, estimado: false };
  }
  const { valor: imposto } = impostoPeriodo(c);
  const rai = raiEfetivo(c);
  if (imposto != null && rai != null) return { valor: rai - imposto, estimado: true };
  return { valor: null, estimado: false };
}

// ——— Componentes e totais da DR ————————————————————————————————————————————

type FonteRubricas = 'drContabil' | 'saft' | 'previsao' | 'anterior' | 'nenhuma';

interface ComponentesDR {
  vendas: ValorDR; subsidios: ValorDR; variacao: ValorDR; trabProprios: ValorDR;
  cmvCmc: ValorDR; fse: ValorDR; pessoal: ValorDR; imparidade: ValorDR; provisoes: ValorDR;
  outrosRend: ValorDR; outrosGastos: ValorDR; deprec: ValorDR; jurosObtidos: ValorDR; jurosSuportados: ValorDR;
}

interface AnoDR {
  fonte: FonteRubricas;
  /** Estado das rubricas de rendimentos/gastos ('real' | 'estimado') ou null se ausentes. */
  estado: 'real' | 'estimado' | null;
  comp: ComponentesDR;
  ebitda: ValorDR;
  operacional: ValorDR;
  raiCalc: ValorDR;
  rai: ValorDR;
  raiManual: boolean;
  raiManualValor: number | null;
  /** Há pelo menos uma rubrica de rendimentos/gastos conhecida. */
  temRubricas: boolean;
  /** A rubrica 73 (Variação nos inventários) foi recolhida? */
  variacaoRecolhida: boolean;
}

const vazioDR = (): ComponentesDR => ({
  vendas: ausenteDR(), subsidios: ausenteDR(), variacao: ausenteDR(), trabProprios: ausenteDR(),
  cmvCmc: ausenteDR(), fse: ausenteDR(), pessoal: ausenteDR(), imparidade: ausenteDR(), provisoes: ausenteDR(),
  outrosRend: ausenteDR(), outrosGastos: ausenteDR(), deprec: ausenteDR(), jurosObtidos: ausenteDR(), jurosSuportados: ausenteDR(),
});

/** Soma contabilística: exige todas as parcelas obrigatórias; opcionais só entram se conhecidas. */
function somaDR(
  partes: { v: ValorDR; sinal: 1 | -1 }[],
  opcionais: { v: ValorDR; sinal: 1 | -1 }[] = [],
): ValorDR {
  if (partes.some((p) => p.v.valor == null)) return ausenteDR();
  let total = 0;
  let estimado = false;
  for (const p of [...partes, ...opcionais]) {
    if (p.v.valor == null) continue;
    total += p.sinal * p.v.valor;
    if (p.v.estado === 'estimado') estimado = true;
  }
  return { valor: Math.round(total * 100) / 100, estado: estimado ? 'estimado' : 'real' };
}

function somaSeAlgum(vals: (number | undefined)[]): number | null {
  const nums = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return nums.length ? nums.reduce((a, b) => a + b, 0) : null;
}

/**
 * Componentes a partir das rubricas do Previsão / snapshot N-1 (chaves rai_*).
 * Aceita também, como alternativa, as chaves planas do snapshot contabilístico
 * (vendas, fse, …) para snapshots N-1 guardados nesse formato.
 */
function componentesDeRubricas(r: DrRubricas, estado: 'real' | 'estimado'): ComponentesDR {
  const f = r as DrRubricas & Record<string, number | undefined>;
  const k = (v: number | undefined | null) => conhecidoDR(v, estado);
  return {
    vendas: k(somaSeAlgum([f.rai_711, f.rai_712, f.rai_72]) ?? numOuNull(f.vendas)),
    subsidios: k(numOuNull(f.rai_75) ?? numOuNull(f.subsidios)),
    variacao: k(numOuNull(f.rai_73) ?? numOuNull(f.variacaoInventarios)),
    trabProprios: k(numOuNull(f.rai_74) ?? numOuNull(f.trabalhosProprios)),
    cmvCmc: k(somaSeAlgum([f.rai_cmv, f.rai_cmc]) ?? somaSeAlgum([f.cmv, f.cmc])),
    fse: k(numOuNull(f.rai_62) ?? numOuNull(f.fse)),
    pessoal: k(numOuNull(f.rai_63) ?? numOuNull(f.pessoal)),
    imparidade: k(numOuNull(f.rai_65) ?? numOuNull(f.imparidade)),
    provisoes: k(numOuNull(f.rai_67) ?? numOuNull(f.provisoes)),
    outrosRend: k(somaSeAlgum([f.rai_76, f.rai_77, f.rai_78]) ?? numOuNull(f.outrosRendimentos)),
    outrosGastos: k(somaSeAlgum([f.rai_66, f.rai_68]) ?? numOuNull(f.outrosGastos)),
    deprec: k(numOuNull(f.rai_64) ?? numOuNull(f.depreciacoes)),
    jurosObtidos: k(numOuNull(f.rai_79) ?? numOuNull(f.jurosObtidos)),
    jurosSuportados: k(numOuNull(f.rai_69) ?? numOuNull(f.jurosSuportados)),
  };
}

/** Componentes a partir do snapshot contabilístico real (drContabil). */
function componentesDeContabil(dc: DrContabil): ComponentesDR {
  const k = (v: number | undefined) => conhecidoDR(v, 'real');
  const cmvCmc = somaSeAlgum([dc.cmv, dc.cmc]);
  return {
    vendas: k(dc.vendas),
    subsidios: k(dc.subsidios),
    variacao: k(dc.variacaoInventarios),
    trabProprios: k(dc.trabalhosProprios),
    cmvCmc: k(cmvCmc),
    fse: k(dc.fse),
    pessoal: k(dc.pessoal),
    imparidade: k(dc.imparidade),
    provisoes: k(dc.provisoes),
    outrosRend: k(dc.outrosRendimentos),
    outrosGastos: k(dc.outrosGastos),
    deprec: k(dc.depreciacoes),
    jurosObtidos: k(dc.jurosObtidos),
    jurosSuportados: k(dc.jurosSuportados),
  };
}

function temAlgumComponente(comp: ComponentesDR): boolean {
  return [
    comp.vendas, comp.subsidios, comp.trabProprios, comp.cmvCmc, comp.fse, comp.pessoal,
    comp.imparidade, comp.provisoes, comp.outrosRend, comp.outrosGastos, comp.deprec,
    comp.jurosObtidos, comp.jurosSuportados,
  ].some((v) => v.valor != null);
}

function montarAnoDR(
  fonte: FonteRubricas,
  comp: ComponentesDR,
  prevManual?: { useRaiCalc?: boolean; c701_rai?: number } | null,
): AnoDR {
  const ebitda = somaDR(
    [
      { v: comp.vendas, sinal: 1 }, { v: comp.subsidios, sinal: 1 },
      { v: comp.trabProprios, sinal: 1 }, { v: comp.outrosRend, sinal: 1 },
      { v: comp.cmvCmc, sinal: -1 }, { v: comp.fse, sinal: -1 }, { v: comp.pessoal, sinal: -1 },
      { v: comp.imparidade, sinal: -1 }, { v: comp.provisoes, sinal: -1 }, { v: comp.outrosGastos, sinal: -1 },
    ],
    [{ v: comp.variacao, sinal: 1 }],
  );
  const operacional = somaDR([{ v: ebitda, sinal: 1 }, { v: comp.deprec, sinal: -1 }]);
  const raiCalc = somaDR([
    { v: operacional, sinal: 1 }, { v: comp.jurosObtidos, sinal: 1 }, { v: comp.jurosSuportados, sinal: -1 },
  ]);
  const temRubricas = temAlgumComponente(comp);
  const estados = Object.values(comp).map((v) => v.estado).filter((e) => e !== 'ausente');
  const estado: 'real' | 'estimado' | null = estados.length
    ? (estados.includes('estimado') ? 'estimado' : 'real')
    : null;
  // RAI manual do Modelo 22 (c701) só quando existe valor manual ≠ 0 e o
  // utilizador não pediu cálculo automático. c701_rai=0 com rubricas
  // preenchidas é o valor por omissão do estado — não é um RAI manual 0.
  const manualValor = prevManual && !prevManual.useRaiCalc ? numOuNull(prevManual.c701_rai) : null;
  const raiManual = manualValor != null && manualValor !== 0;
  let rai = raiCalc;
  if (raiManual) {
    rai = { valor: manualValor as number, estado: raiCalc.estado === 'ausente' ? (estado ?? 'estimado') : raiCalc.estado };
  }
  return {
    fonte, estado, comp, ebitda, operacional, raiCalc, rai,
    raiManual, raiManualValor: raiManual ? (manualValor as number) : null,
    temRubricas, variacaoRecolhida: comp.variacao.valor != null,
  };
}

function anoAtualDR(c: Ctx): AnoDR {
  const dc = c.cont.drContabil as DrContabil | undefined;
  if (dc && typeof dc === 'object') {
    const comp = componentesDeContabil(dc);
    if (temAlgumComponente(comp)) return montarAnoDR('drContabil', comp, null);
  }
  if (temRubricasPrevisao(c.prev)) {
    const carimbado = c.cont.saftImportado === true && c.prev.useRaiCalc === true;
    const comp = componentesDeRubricas(c.prev as unknown as DrRubricas, carimbado ? 'real' : 'estimado');
    return montarAnoDR(carimbado ? 'saft' : 'previsao', comp, c.prev);
  }
  // Sem rubricas: pode existir só o RAI manual do Modelo 22 (c701).
  if (c.prev && !c.prev.useRaiCalc && numOuNull(c.prev.c701_rai) != null && c.prev.c701_rai !== 0) {
    return montarAnoDR('previsao', vazioDR(), c.prev);
  }
  return montarAnoDR('nenhuma', vazioDR(), null);
}

/** RAI efetivo do ano corrente (manual ou calculado), ou null sem dados. */
function raiEfetivo(c: Ctx): number | null {
  const rai = anoAtualDR(c).rai.valor;
  if (rai != null) return rai;
  if (c.prev && !c.prev.useRaiCalc && numOuNull(c.prev.c701_rai) != null && c.prev.c701_rai !== 0) {
    return c.prev.c701_rai;
  }
  return null;
}

interface AnoAnteriorDR {
  ano: number;
  rubricas: AnoDR;
  imposto: ValorDR;
  liquido: ValorDR;
}

/** Coluna N-1: fonte única é `profile.drAnoAnterior` (nunca contabilidadeAbertura). */
function anoAnteriorDR(c: Ctx): AnoAnteriorDR | null {
  const a = c.emp.profile?.drAnoAnterior as DrAnoAnterior | undefined;
  if (!a || typeof a !== 'object' || !a.rubricas || typeof a.rubricas !== 'object') return null;
  const comp = componentesDeRubricas(a.rubricas, 'real');
  const rubricas = montarAnoDR('anterior', comp, null);
  const imposto = conhecidoDR(numOuNull(a.impostoRendimento), 'real');
  const liquido = conhecidoDR(numOuNull(a.resultadoLiquido), 'real');
  return { ano: numOuNull(a.ano) ?? c.anoAnt, rubricas, imposto, liquido };
}

// ─── Demonstração de Resultados por Naturezas (a partir do Previsão) ───────────

function drLinhas(p: PreviSaState) {
  const vendas = p.rai_711 + p.rai_712 + p.rai_72;
  const subsidios = p.rai_75;
  const trabProprios = p.rai_74;
  const variacao = ((p as unknown as { rai_73?: number }).rai_73 ?? 0);
  const cmvCmc = p.rai_cmv + p.rai_cmc;
  const fse = p.rai_62;
  const pessoal = p.rai_63;
  const imparidade = p.rai_65;
  const provisoes = p.rai_67;
  const outrosRend = p.rai_76 + p.rai_77 + p.rai_78;
  const outrosGastos = p.rai_66 + p.rai_68;
  const ebitda = vendas + subsidios + variacao + trabProprios + outrosRend
    - cmvCmc - fse - pessoal - imparidade - provisoes - outrosGastos;
  const deprec = p.rai_64;
  const operacional = ebitda - deprec;
  const jurosObtidos = p.rai_79;
  const jurosSuportados = p.rai_69;
  const raiCalc = operacional + jurosObtidos - jurosSuportados;
  // Sem "calcular RAI", vale o RAI manual do Modelo 22 (c701) — igual ao Previsão.
  const raiManual = !p.useRaiCalc && Number.isFinite(p.c701_rai) && (p.c701_rai as number) !== 0;
  const rai = raiManual ? (p.c701_rai as number) : raiCalc;
  return { vendas, subsidios, trabProprios, cmvCmc, fse, pessoal, imparidade, provisoes,
    outrosRend, outrosGastos, ebitda, deprec, operacional, jurosObtidos, jurosSuportados, rai, raiManual };
}

// ─── Embrulho Word-HTML ───────────────────────────────────────────────────────

const construirEstilo = (pageMargins = '1.8cm 1.4cm') => `
  /* A4 retrato com margens de relatório (18/14 mm no ficheiro Word; a
     declaração usa o P1 jurídico: 25/30 mm).
     Esta regra de página serve o .doc e o ecrã; na impressão HTML o Paged.js
     assume a página (margens + rodapé + «Página X de Y» em todas as folhas). */
  @page { size: 21cm 29.7cm; margin: ${pageMargins}; mso-page-orientation: portrait; }
  * { box-sizing: border-box; }
  html { background: ${C.white}; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 10pt; line-height: 1.32; color: ${C.dark}; margin: 0; background: ${C.white}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .hdr { display: table; width: 100%; margin-bottom: 3pt; }
  .hdr .l { display: table-cell; text-align: left; font-weight: bold; color: ${C.dark}; font-size: 11pt; letter-spacing: .2pt; }
  .hdr .r { display: table-cell; text-align: right; font-weight: normal; color: ${C.medium}; font-size: 8.6pt; letter-spacing: .5pt; white-space: nowrap; }
  .office-meta { color: ${C.medium}; font-size: 8.5pt; margin: 0 0 4pt; }
  table.doc-control { width: 100%; border-collapse: collapse; margin: 0 0 6pt; background: ${C.light}; border: 0.5pt solid ${C.line}; color: ${C.medium}; font-size: 8.2pt; }
  table.doc-control td { padding: 2.5pt 6pt; border: 0; vertical-align: middle; }
  table.doc-control td.ctrl-ult { text-align: right; }
  table.doc-control b { color: ${C.dark}; }
  h1.title { font-family: Georgia, 'Times New Roman', serif; font-weight: 700; color: ${C.dark}; font-size: 15.5pt; line-height: 1.12; margin: 3pt 0 2pt; padding-bottom: 3pt; border-bottom: 0.9pt solid ${C.blue}; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
  .dr-doc h1.title { font-size: 15.5pt; border-bottom: 0; padding-bottom: 0; margin-bottom: 0; }
  table.dr-sub { width: 100%; border-collapse: collapse; border-bottom: 0.9pt solid ${C.blue}; margin: 0 0 5pt; font-size: 8.6pt; line-height: 1.25; color: ${C.medium}; }
  table.dr-sub td { padding: 0 0 2pt; border: 0; }
  table.dr-sub td:last-child { text-align: right; }
  .em-euros { text-align: right; color: ${C.blue}; font-size: 9pt; font-weight: bold; margin: 2pt 0 6pt; }
  table.kpis { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0 0 6pt; break-inside: avoid; page-break-inside: avoid; }
  table.kpis td.kpi { width: 25%; border-top: 1pt solid ${C.blue}; border-bottom: 0; padding: 3pt 4pt 2pt; vertical-align: top; }
  .kpi-label { color: ${C.medium}; font-size: 8.5pt; text-transform: uppercase; letter-spacing: .3pt; line-height: 1.2; }
  .kpi-val { font-family: Georgia, 'Times New Roman', serif; color: ${C.dark}; font-size: 12pt; font-weight: 700; margin-top: 1pt; line-height: 1.15; }
  .kpi-orig { color: ${C.medium}; font-size: 8.2pt; margin-top: 1pt; line-height: 1.2; }
  .aviso { background: #FDF6E7; border-left: 2pt solid #D97706; padding: 4pt 7pt; margin: 0 0 5pt; color: #5C3B05; font-size: 8.6pt; line-height: 1.3; break-inside: avoid; page-break-inside: avoid; }
  .origem { border: 0.5pt solid ${C.line}; padding: 4pt 7pt; margin: 0 0 6pt; color: ${C.dark}; font-size: 8.2pt; line-height: 1.32; break-inside: avoid; page-break-inside: avoid; }
  .origem .origem-t { font-weight: 700; text-transform: uppercase; letter-spacing: .4pt; font-size: 8.2pt; margin-bottom: 1pt; }
  .origem div { margin: 0; }
  .aviso b { color: #5A4300; }
  /* Barra de controlo dos documentos genéricos (sem flex/grid — Word-safe). */
  .doc-control { margin: 0 0 6pt; padding: 3.5pt 6pt; background: ${C.light}; border: 0.5pt solid ${C.line}; color: ${C.medium}; font-size: 8.5pt; break-inside: avoid; page-break-inside: avoid; }
  .doc-control span { display: inline-block; margin-right: 10pt; }
  .doc-control b { color: ${C.dark}; }
  /* Balanço: 28 linhas + aviso + notas + assinaturas têm de caber numa folha A4.
     Compacção cirúrgica só neste documento. */
  .doc-balanco .em-euros { margin-bottom: 5pt; }
  .doc-balanco .doc-control { margin-bottom: 6pt; }
  .doc-balanco .aviso { margin-bottom: 6pt; padding: 4pt 8pt; }
  .doc-balanco table.dr td, .doc-balanco table.dr th { padding: 1.2pt 4pt; }
  .doc-balanco .meta { margin: 5pt 0 0; font-size: 8.5pt; line-height: 1.35; }
  .doc-balanco .sigs { margin-top: 8pt; }
  .doc-balanco .sigs .c { padding-top: 12pt; }
  /* Fluxos: o título oficial completo cabe numa linha a 14 pt (a 15,5 pt o
     «2025» ficava sozinho na 2.ª linha) e as linhas da tabela são ligeiramente
     mais compactas para as assinaturas (≥18 mm) caberem na mesma folha. */
  .doc-fluxos h1.title { font-size: 14pt; }
  .doc-fluxos table.dr td, .doc-fluxos table.dr th { padding-top: 1.6pt; padding-bottom: 1.6pt; }
  table { border-collapse: collapse; width: 100%; max-width: 100%; break-inside: auto; page-break-inside: auto; }
  table.dr { table-layout: fixed; }
  table.dr td, table.dr th { padding: 2.2pt 4pt; font-size: 9.2pt; line-height: 1.2; border-bottom: 0.5pt solid ${C.line}; overflow-wrap: break-word; word-break: normal; }
  table.dr th { color: ${C.dark}; background: ${C.white}; border-bottom: 0.8pt solid ${C.dark}; font-size: 8.5pt; text-transform: uppercase; letter-spacing: .4pt; }
  table.dr td.notas { color: ${C.medium}; text-align: center; font-size: 8.2pt; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  .tot { break-before: avoid; page-break-before: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tot td { font-weight: bold; border-top: 0.8pt solid ${C.dark}; }
  .sec { font-weight: bold; text-align: left; color: ${C.dark}; background: ${C.white}; border-top: 0.6pt solid ${C.line}; text-transform: uppercase; font-size: 9pt; letter-spacing: .5pt; }
  .ind { padding-left: 9pt !important; }
  .dash { color: ${C.medium}; letter-spacing: 0; }
  .fill { color: ${C.medium}; letter-spacing: 1px; }
  .est { color: ${C.medium}; font-size: 8.5pt; white-space: nowrap; }
  table.dr .est { font-size: 9pt; }
  p { line-height: 1.4; margin: 6pt 0; text-align: justify; orphans: 3; widows: 3; }
  ul { margin: 4pt 0; break-inside: avoid; page-break-inside: avoid; }
  li { margin: 3pt 0; line-height: 1.4; break-inside: avoid; page-break-inside: avoid; }
  .sigs { display: table; width: 100%; margin-top: 4pt; break-inside: avoid; page-break-inside: avoid; }
  .sigs .c { display: table-cell; width: 50%; text-align: center; font-size: 9.5pt; line-height: 1.25; padding-top: 24pt; vertical-align: bottom; }
  .sigs .line { border-top: 0.75pt solid ${C.medium}; margin: 0 18pt; padding-top: 3pt; }
  .local-data { font-size: 9.5pt; line-height: 1.25; margin: 8pt 0 0; text-align: left; }
  .margem { font-size: 8.5pt; line-height: 1.3; color: ${C.dark}; margin: 0 0 5pt; }
  .nota-grafico { font-size: 8.5pt; line-height: 1.3; color: ${C.medium}; margin: 0 0 4pt; text-align: left; }
  .fecho { break-inside: avoid; page-break-inside: avoid; }
  .notas-pos { margin-top: 4pt; break-inside: avoid; page-break-inside: avoid; }
  .notas-pos .nota { font-size: 8.2pt; line-height: 1.3; color: ${C.medium}; margin: 1.5pt 0; text-align: left; }
  .notas-pos .nota b { color: ${C.dark}; }
  .ftr { margin-top: 10pt; padding-top: 4pt; border-top: 0.5pt solid ${C.line}; color: ${C.blue}; font-size: 8.5pt; text-align: right; }
  .meta { color: ${C.medium}; font-size: 9pt; line-height: 1.35; }
  table.charttbl { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0 0 4pt; break-inside: avoid; page-break-inside: avoid; }
  table.charttbl td { padding: 1.2pt 3pt; font-size: 8.6pt; color: ${C.medium}; vertical-align: middle; border: 0; line-height: 1.25; }
  table.charttbl td.cl { width: 34%; }
  table.charttbl td.cv { width: 18%; text-align: right; font-variant-numeric: tabular-nums; color: ${C.dark}; font-weight: 700; white-space: nowrap; }
  .bar { width: 100%; height: 6pt; background: ${C.light}; }
  .fillbar { height: 6pt; background: ${C.blue}; }
  .fillbar.neg { background: ${C.medium}; opacity: .55; }
  .pgbreak { break-before: page; page-break-before: always; }
  /* Mini-gráfico dos Fluxos de Caixa (Word-safe: table/table-cell, sem grid/flex).
     A barra vive numa caixa própria (.barc) com altura fixa de 4,2 pt: quando o
     .bar era ele próprio o table-cell, a célula esticava à altura da linha e a
     barra virava um bloco grosso. O rótulo tem 150 pt e não quebra («Atividades
     de investimento» a 10,5 pt cabe numa linha). */
  .chart { margin: 0 0 5pt; break-inside: avoid; page-break-inside: avoid; }
  .chart .row { display: table; width: 100%; table-layout: fixed; grid-template-columns: 150pt 1fr 68pt; align-items: center; font-size: 10.5pt; line-height: 1.25; color: ${C.medium}; }
  .chart .row > span { display: table-cell; vertical-align: middle; }
  .chart .row > span:first-child { width: 150pt; white-space: nowrap; }
  .chart .row > span:last-child { width: 68pt; }
  .chart .barc { padding: 0 8pt; }
  .chart .bar { display: block; width: 100%; height: 4.2pt; background: ${C.light}; }
  .chart .bar i { display: block; height: 4.2pt; background: ${C.blue}; }
  .chart .bar i.neg { background: ${C.medium}; opacity: .55; }
  .chart .val { text-align: right; font-variant-numeric: tabular-nums; color: ${C.dark}; font-weight: 700; white-space: nowrap; }
  /* O traço de valor vazio (7 travessões a 9pt = 63pt) não cabe nos 62pt da
     coluna com o letter-spacing global de 1px: a coluna tem 68pt e o traço
     sai sem espaçamento extra (63pt < 68pt), sempre dentro da mancha. */
  .chart .val .dash { letter-spacing: 0; }
  /* ── Demonstrações Financeiras — Síntese (df): layout editorial A4, sem
     coluna "Peça" repetida e sem micro-tipografia (.compact NÃO se aplica). ── */
  .df-scope { font-size: 9pt; line-height: 1.35; color: ${C.medium}; margin: 0 0 4pt; text-align: left; }
  .df-h { font-family: Georgia, 'Times New Roman', serif; font-weight: 700; font-size: 13pt; line-height: 1.2; color: ${C.dark}; margin: 8pt 0 4pt; padding-bottom: 2.5pt; border-bottom: 0.8pt solid ${C.blue}; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
  .df-h .df-num { color: ${C.blue}; margin-right: 4pt; }
  .df-sec { break-inside: avoid; page-break-inside: avoid; }
  .df-tab { margin: 0 0 6pt; }
  /* Células 9,2 pt e cabeçalhos 8,2 pt (mínimo legível do manual), mais
     compactos que o .dr genérico para o Balanço caber inteiro na 1.ª página. */
  table.dr.df-tab td, table.dr.df-tab th { padding: 1.7pt 5pt; font-size: 9.2pt; line-height: 1.28; }
  table.dr.df-tab th { font-size: 8.2pt; }
  table.dr thead th { background: ${C.white}; }
  .df-nota { font-size: 8.5pt; line-height: 1.4; color: ${C.medium}; margin: 0 0 6pt; text-align: left; }
  .df-aviso { font-size: 9pt; line-height: 1.4; color: ${C.dark}; background: ${C.light}; border-left: 2.5pt solid ${C.blue}; padding: 4pt 7pt; margin: 3pt 0 8pt; break-inside: avoid; page-break-inside: avoid; }
  .df-extra { margin: 6pt 0 0; }
  .df-extra p { font-size: 9pt; line-height: 1.4; margin: 3pt 0; text-align: left; }
  .df-fecho { break-inside: avoid; page-break-inside: avoid; margin-top: 4pt; }
  .df-fecho .sigs { margin-top: 18pt; }
  .est { color: ${C.medium}; font-size: 8.5pt; font-weight: normal; margin-left: 3pt; white-space: nowrap; }
  /* Rodapé Word real (mso-element:footer) — escondido no ecrã; na impressão
     paginada o Paged.js desenha o rodapé/marcações em todas as páginas. */
  @media screen { .word-foot { display: none !important; } }
  /* Tabela larga (Alterações no Capital Próprio, 12 colunas): corpo a 8 pt (mínimo efectivo). */
  table.compact td, table.compact th { padding: 2.5pt 2.4pt; font-size: 8pt; line-height: 1.25; }
  table.compact .num { white-space: normal; word-break: normal; overflow-wrap: anywhere; }
  table.compact .dash { letter-spacing: 0; }
  table.compact th { font-size: 8pt; letter-spacing: 0; word-break: normal; overflow-wrap: normal; }
  /* Ecrã: pré-visualização fluida à largura do painel (nunca corta na horizontal).
     A paginação/medidas A4 reais vêm da regra de página na impressão e no Word. */
  @media screen {
    body.editing { padding: 1.4cm 1.2cm; max-width: 21cm; margin: 0 auto; }
    body.editing [contenteditable]:focus { outline: 2px solid rgba(6,119,255,0.35); outline-offset: 2px; border-radius: 2px; }
  }
`;

/**
 * Preset P1 Jurídico — exclusivo da Ata de Assembleia Geral (não toca nos
 * restantes documentos, que mantêm o estilo genérico). Margens 25/30 mm,
 * corpo serifado 11,5 pt/1,45, justificado com hifenização, títulos sans.
 */
const construirEstiloActa = () => `
  @page { size: A4; margin: 25mm 30mm 25mm 30mm; mso-page-orientation: portrait; }
  * { box-sizing: border-box; }
  html { background: ${C.white}; }
  body { font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif; font-size: 11.5pt; line-height: 1.45; color: #1c1c1c; margin: 0; background: ${C.white}; text-align: justify; hyphens: auto; -webkit-hyphens: auto; }
  p { margin: 6pt 0; line-height: 1.45; text-align: justify; hyphens: auto; -webkit-hyphens: auto; orphans: 3; widows: 3; text-wrap: pretty; }
  .ata-topo { margin: 0 0 6mm; padding-bottom: 3mm; border-bottom: 0.6pt solid ${C.blue}; }
  .ata-topo img { display: block; max-width: 30mm; max-height: 12mm; object-fit: contain; margin-bottom: 2mm; }
  .ata-topo-nome { font-family: 'Source Sans 3', Calibri, sans-serif; font-weight: 600; font-size: 9pt; line-height: 1.3; color: #1c1c1c; text-align: left; }
  .ata-topo-meta { font-family: 'Source Sans 3', Calibri, sans-serif; font-weight: 400; font-size: 8pt; line-height: 1.35; color: ${C.medium}; text-align: left; margin-top: 1pt; }
  h1.title { font-family: 'Source Sans 3', Calibri, sans-serif; font-weight: 700; font-size: 15.5pt; line-height: 1.2; color: #1c1c1c; margin: 0 0 2mm; padding: 0; border: 0; text-align: left; hyphens: manual; break-after: avoid; page-break-after: avoid; }
  .ata-sub { font-family: 'Source Serif 4', Georgia, 'Times New Roman', serif; font-size: 11.5pt; color: #1c1c1c; margin: 0 0 6mm; text-align: left; }
  .nota { font-size: 9.5pt; line-height: 1.4; color: ${C.medium}; margin: 4pt 0; text-align: left; hyphens: manual; }
  .meta { font-size: 9pt; color: ${C.medium}; }
  ul.socios, ol.ordem, ol.delib { margin: 4pt 0 8pt 0; padding-left: 6mm; }
  ul.socios li, ol.ordem li, ol.delib li { margin: 3pt 0; line-height: 1.45; break-inside: avoid; page-break-inside: avoid; }
  .ata-bloco { break-inside: avoid; page-break-inside: avoid; }
  .ata-fecho { break-inside: avoid; page-break-inside: avoid; margin-top: 10pt; }
  .ata-fecho p { break-inside: avoid; page-break-inside: avoid; }
  .ata-sigs-title { margin: 14pt 0 0; break-after: avoid; page-break-after: avoid; }
  table.sigs { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 0; break-inside: avoid; page-break-inside: avoid; }
  table.sigs tr { break-inside: avoid; page-break-inside: avoid; }
  table.sigs td.sig-c { width: 50%; vertical-align: top; padding: 20mm 7mm 0 0; text-align: left; break-inside: avoid; page-break-inside: avoid; }
  table.sigs td.sig-c + td.sig-c { padding: 20mm 0 0 7mm; }
  .sig-line { border-top: 0.5pt solid #1c1c1c; height: 0; line-height: 0; font-size: 0; margin: 0 0 3pt; }
  .sig-nome { font-family: 'Source Sans 3', Calibri, sans-serif; font-weight: 600; font-size: 10.5pt; line-height: 1.3; color: #1c1c1c; text-align: left; }
  .sig-qual { font-family: 'Source Sans 3', Calibri, sans-serif; font-weight: 400; font-size: 9.5pt; line-height: 1.3; color: #333; text-align: left; }
  .ata-sem-assinaturas { margin-top: 12pt; }
  .ftr { margin-top: 14pt; padding-top: 4pt; border-top: 0.4pt solid rgba(0,0,0,0.15); color: ${C.medium}; font-family: 'Source Sans 3', Calibri, sans-serif; font-size: 8pt; text-align: left; }
  /* Pré-visualização editável (iframe, body.editing): sem esta regra a Ata
     ficava encostada aos bordos do painel (o estilo próprio não herda o
     @media screen de construirEstilo). A impressão retira @media screen. */
  @media screen {
    body.editing { padding: 1.4cm 1.2cm; max-width: 21cm; margin: 0 auto; }
    body.editing [contenteditable]:focus { outline: 2px solid rgba(6,119,255,0.35); outline-offset: 2px; border-radius: 2px; }
  }
`;

let C: PaletaPdf = BASE;
let COR_ATUAL: string = C.blue;
function wordShell(title: string, body: string, opts: { ata?: boolean; extraCss?: string; pageMargins?: string } = {}): string {
  const ata = !!opts.ata;
  return `<html lang="pt-PT" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<meta name="ProgId" content="Word.Document">
<title>${esc(title)}</title>
<style>${ata ? construirEstiloActa() : construirEstilo(opts.pageMargins)}${opts.extraCss ? `\n${opts.extraCss}` : ''}</style>
</head>
<body>${body}</body>
</html>`;
}

/** Marca do escritório no topo de documentos sem cabeçalho de cliente (Ata,
 *  Declaração): logo quando existe; sem logo, o nome do escritório. */
function marcaEscritorio(c: Ctx): string {
  const logo = c.office.logoDataUrl?.startsWith('data:image')
    ? `<img src="${c.office.logoDataUrl}" alt="" style="display:block;max-height:16mm;max-width:52mm;object-fit:contain;margin-bottom:3pt" />`
    : '';
  return `<div class="marca-escritorio" style="margin:0 0 7pt">${logo}<b style="color:${C.dark};font-size:9.5pt">${esc(nomeMarcaDocumento(c.office))}</b></div>`;
}

/** Topo discreto da Ata (P1): logo ≤30 mm ou nome 9 pt 600 + linha de identidade 8 pt. */
function marcaEscritorioActa(c: Ctx): string {
  const logo = c.office.logoDataUrl?.startsWith('data:image')
    ? `<img src="${c.office.logoDataUrl}" alt="" />`
    : '';
  const contacto = [c.office.email, c.office.telefone].filter(Boolean).map(esc).join(' · ');
  const linha = [
    c.office.nif ? `NIF ${esc(c.office.nif)}` : '',
    c.cedula ? `Cédula ${esc(c.cedula)}` : '',
    contacto,
  ].filter(Boolean).join(' · ');
  return `<div class="ata-topo">${logo}${logo ? '' : `<div class="ata-topo-nome">${esc(nomeMarcaDocumento(c.office))}</div>`}${linha ? `<div class="ata-topo-meta">${linha}</div>` : ''}</div>`;
}

/** Rodapé da Ata: só identificação do escritório (nunca a localidade do escritório como local da AG). */
function rodapeActa(c: Ctx): string {
  const contacto = [c.office.email, c.office.telefone].filter(Boolean).map(esc).join(' · ');
  const escritorio = nomeMarcaDocumento(c.office);
  return `<div class="ftr">${esc(escritorio)}${contacto ? ` · ${contacto}` : ''}</div>`;
}

function cabecalho(c: Ctx, titulo: string, emEuros = true): string {
  // `titulo` é um literal de confiança com entidades HTML (ç, ã…) — NÃO escapar,
  // senão o & das entidades fica duplamente escapado. O nome da empresa (dados do
  // utilizador) continua escapado.
  const contacto = [c.office.email, c.office.telefone].filter(Boolean).map(esc).join(' · ');
  const identidade = [
    esc(nomeMarcaDocumento(c.office)),
    c.office.nif ? `NIF ${esc(c.office.nif)}` : '',
    c.cedula ? `Cédula ${esc(c.cedula)}` : '',
    contacto,
  ].filter(Boolean).join(' · ');
  const logo = c.office.logoDataUrl?.startsWith('data:image')
    ? `<img src="${c.office.logoDataUrl}" alt="" style="display:block;max-height:16mm;max-width:52mm;object-fit:contain;margin-bottom:3pt" />`
    : '';
  return `${logo}<div class="hdr"><span class="l">${esc(c.nome.toUpperCase())}</span><span class="r">NIF: ${esc(c.nif) || FILL}</span></div>
${identidade ? `<div class="office-meta">${identidade}</div>` : ''}
<h1 class="title">${titulo}</h1>
${emEuros ? '<div class="em-euros">(em euros)</div>' : ''}
<div class="doc-control"><span><b>Exerc&iacute;cio</b> ${c.ano}</span><span><b>Moeda</b> EUR</span><span><b>Emiss&atilde;o</b> ${new Intl.DateTimeFormat('pt-PT').format(new Date())}</span><span><b>Vers&atilde;o</b> 1</span></div>`;
}

function rodape(c: Ctx): string {
  const escritorio = nomeMarcaDocumento(c.office);
  const contacto = [c.office.email, c.office.telefone, c.localEscritorio].filter(Boolean).map(esc).join(' · ');
  return `<div class="ftr">${esc(escritorio)}${contacto ? ` · ${contacto}` : ''}</div>`;
}

function assinaturas(): string {
  return `<div class="sigs"><div class="c"><div class="line">(Ger&ecirc;ncia)</div></div><div class="c"><div class="line">(Contabilista Certificado)</div></div></div>`;
}

/** Assinaturas dos Fluxos de Caixa: espaço real para assinar (≥18 mm) e
 *  nomes/cédula quando existem na ficha; sem eles mantém os rótulos. */
function assinaturasFluxos(c: Ctx): string {
  const gerente = c.emp.profile?.societaria?.gerenteNome?.trim();
  const cc = c.contabilista?.trim();
  const cedula = c.cedula?.trim();
  const gerLabel = gerente ? `${esc(gerente)}<br>(Ger&ecirc;ncia)` : '(Ger&ecirc;ncia)';
  const ccLabel = cc
    ? `${esc(cc)}${cedula ? ` &middot; C&eacute;dula ${esc(cedula)}` : ''}<br>(Contabilista Certificado)`
    : '(Contabilista Certificado)';
  return `<div class="sigs"><div class="c" style="padding-top:54pt"><div class="line">${gerLabel}</div></div><div class="c" style="padding-top:54pt"><div class="line">${ccLabel}</div></div></div>`;
}

/** Assinaturas da DR: nomes do gerente e do contabilista certificado + local e data. */
function assinaturasDR(c: Ctx): string {
  const soc = c.emp.profile?.societaria;
  const gerente = soc?.gerenteNome?.trim() ? `Gerência — ${esc(soc.gerenteNome.trim())}` : 'Gerência';
  const cc = c.contabilista
    ? `${esc(c.contabilista)}${c.cedula ? `, cédula n.º ${esc(c.cedula)}` : ''}`
    : FILL;
  const data = `${c.localEscritorio ? esc(c.localEscritorio) + ', ' : ''}${hojePorExtenso()}`;
  return `<p class="local-data">${data}</p>
<div class="sigs"><div class="c"><div class="line">(${gerente})</div></div><div class="c"><div class="line">(Contabilista Certificado — ${cc})</div></div></div>`;
}

// ─── Builders ─────────────────────────────────────────────────────────────────

/**
 * Mini-gráfico de barras Word-safe: tabela de 3 colunas (rótulo | barra | valor),
 * uma cor, sem eixos. Zero/ausente não ganham largura mínima artificial.
 */
function barras(rows: { label: string; valor: number | null }[]): string {
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r.valor) || 0)));
  return `<table class="charttbl">${rows.map((r) => {
    const tem = typeof r.valor === 'number' && Number.isFinite(r.valor);
    const v = tem ? (r.valor as number) : 0;
    const w = tem ? Math.round((Math.abs(v) / max) * 100) : 0;
    return `<tr><td class="cl">${r.label}</td><td class="cb"><div class="bar"><div class="fillbar${v < 0 ? ' neg' : ''}" style="width:${w}%"></div></div></td><td class="cv">${tem ? fmtContab(v) : '<span class="dash">&mdash;</span>'}</td></tr>`;
  }).join('')}</table>`;
}

/** Cabeçalho próprio da DR: título oficial + data de referência + unidade + controlo. */
function cabecalhoDR(c: Ctx): string {
  const contacto = [c.office.email, c.office.telefone].filter(Boolean).map(esc).join(' · ');
  const identidade = [
    esc(nomeMarcaDocumento(c.office)),
    c.office.nif ? `NIF ${esc(c.office.nif)}` : '',
    c.cedula ? `Cédula ${esc(c.cedula)}` : '',
    contacto,
  ].filter(Boolean).join(' · ');
  const logo = c.office.logoDataUrl?.startsWith('data:image')
    ? `<img src="${c.office.logoDataUrl}" alt="" style="display:block;max-height:14mm;max-width:45mm;object-fit:contain;margin-bottom:3pt" />`
    : '';
  return `${logo}<div class="hdr"><span class="l">${esc(c.nome.toUpperCase())}</span><span class="r">NIF: ${esc(c.nif) || FILL}</span></div>
${identidade ? `<div class="office-meta">${identidade}</div>` : ''}
<h1 class="title">DEMONSTRA&Ccedil;&Atilde;O DOS RESULTADOS POR NATUREZAS</h1>
<table class="dr-sub"><tr><td>EM 31 DE DEZEMBRO DE ${c.ano}</td><td>Valores em euros (EUR)</td></tr></table>
<table class="doc-control"><tr><td><b>Exerc&iacute;cio</b> ${c.ano}</td><td><b>Moeda</b> EUR</td><td><b>Emiss&atilde;o</b> ${new Intl.DateTimeFormat('pt-PT').format(new Date())}</td><td class="ctrl-ult"><b>Vers&atilde;o</b> 1</td></tr></table>`;
}

export function buildDemonstracaoResultados(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const ano = anoAtualDR(c);
  const impRes = impostoPeriodo(c);
  const rlRes = resultadoLiquido(c);
  const imposto: ValorDR = impRes.valor == null ? ausenteDR() : { valor: impRes.valor, estado: impRes.estimado ? 'estimado' : 'real' };
  const liquido: ValorDR = rlRes.valor == null ? ausenteDR() : { valor: rlRes.valor, estado: rlRes.estimado ? 'estimado' : 'real' };
  const anterior = anoAnteriorDR(c);
  const temAnterior = anterior != null;
  const { comp } = ano;

  // ── Origem dos dados (por bloco) ────────────────────────────────────────────
  const origemCurta = ano.fonte === 'drContabil' ? 'Contabilidade (SAF-T)'
    : ano.fonte === 'saft' ? 'SAF-T (contas 6/7)'
    : ano.fonte === 'previsao' ? 'Estimativa Previsão'
    : ano.fonte === 'anterior' ? 'Ano anterior'
    : 'Sem dados';
  const origemLonga = ano.fonte === 'drContabil' ? 'Contabilidade (SAF-T)'
    : ano.fonte === 'saft' ? 'SAF-T (contas 6/7)'
    : ano.fonte === 'previsao' ? 'Estimativa — Previsão (valores de planeamento, não conferidos com a contabilidade)'
    : 'Sem dados de rendimentos e gastos';
  const impostoLinha = imposto.estado === 'real' ? 'Contabilidade — conta 812'
    : imposto.estado === 'estimado' ? 'Estimativa — IRC liquidado + tributações autónomas (Previsão); substituir pelo valor da conta 812 no fecho'
    : 'Sem dados';
  const liquidoLinha = liquido.estado === 'real' ? 'Contabilidade — conta 818'
    : liquido.estado === 'estimado' ? (imposto.estado === 'estimado' ? 'Derivado: RAI − imposto estimado' : 'Derivado: RAI − imposto')
    : 'Sem dados';
  const origemBox = `<div class="origem">
<div class="origem-t">Origem dos dados</div>
<div><b>Rendimentos, gastos e resultado antes de impostos:</b> ${origemLonga}</div>
<div><b>Imposto sobre o rendimento:</b> ${impostoLinha}</div>
<div><b>Resultado líquido:</b> ${liquidoLinha}</div>
</div>`;

  // ── Situação: dados nenhuns (E) / sem rubricas mas com contabilidade (D) ───
  const temAlgumDado = ano.temRubricas || ano.rai.valor != null || imposto.valor != null || liquido.valor != null;
  const situacaoE = !temAlgumDado;
  const situacaoD = !ano.temRubricas && temAlgumDado;
  let avisoHtml = '';
  if (situacaoE) {
    avisoHtml = `<div class="aviso"><b>Sem dados.</b> Sem dados de rendimentos e gastos nem de contabilidade para ${c.ano}.</div>`;
  } else if (situacaoD) {
    const oQue = imposto.valor != null && liquido.valor != null
      ? 'Só é apresentado o imposto (conta 812) e o resultado líquido (conta 818).'
      : imposto.valor != null
        ? 'Só é apresentado o imposto (conta 812).'
        : liquido.valor != null
          ? 'Só é apresentado o resultado líquido (conta 818).'
          : 'Só é apresentado o resultado antes de impostos (RAI manual do Modelo 22).';
    avisoHtml = `<div class="aviso"><b>Demonstração incompleta:</b> os rendimentos e gastos do exercício não estão preenchidos no Previsão. ${oQue}</div>`;
  }

  // ── KPIs (tabela de 4 células, Word-safe) ──────────────────────────────────
  const kpiVal = (v: ValorDR) => v.valor == null
    ? '&mdash;'
    : `${fmtContab(v.valor)}${v.estado === 'estimado' ? ' <span class="est">(est.)</span>' : ''}`;
  const kpi = (label: string, v: ValorDR, origem: string) =>
    `<td class="kpi"><div class="kpi-label">${label}</div><div class="kpi-val">${kpiVal(v)}</div><div class="kpi-orig">${origem}</div></td>`;
  const origemRai = ano.rai.valor == null ? 'Sem dados' : ano.raiManual ? 'Previsão — RAI manual' : origemCurta;
  const origemRl = liquido.estado === 'real' ? 'Contabilidade (818)'
    : liquido.estado === 'estimado' ? 'Derivado: RAI − imposto' : 'Sem dados';
  const kpisHtml = `<table class="kpis"><tr>
${kpi('Vendas e servi&ccedil;os', comp.vendas, comp.vendas.valor == null ? 'Sem dados' : origemCurta)}
${kpi('EBITDA', ano.ebitda, ano.ebitda.valor == null ? 'Sem dados' : origemCurta)}
${kpi('Resultado antes de impostos', ano.rai, origemRai)}
${kpi('Resultado l&iacute;quido', liquido, origemRl)}
</tr></table>`;

  // ── Gráfico: só com dados de rendimentos/gastos que reconciliem ────────────
  const rend = somaDR(
    [
      { v: comp.vendas, sinal: 1 }, { v: comp.subsidios, sinal: 1 }, { v: comp.trabProprios, sinal: 1 },
      { v: comp.outrosRend, sinal: 1 }, { v: comp.jurosObtidos, sinal: 1 },
    ],
    [{ v: comp.variacao, sinal: 1 }],
  );
  const gast = somaDR([
    { v: comp.cmvCmc, sinal: 1 }, { v: comp.fse, sinal: 1 }, { v: comp.pessoal, sinal: 1 },
    { v: comp.imparidade, sinal: 1 }, { v: comp.provisoes, sinal: 1 }, { v: comp.outrosGastos, sinal: 1 },
    { v: comp.deprec, sinal: 1 }, { v: comp.jurosSuportados, sinal: 1 }, { v: imposto, sinal: 1 },
  ]);
  const graficoOk = ano.temRubricas && rend.valor != null && gast.valor != null && liquido.valor != null
    && Math.abs((rend.valor - gast.valor) - liquido.valor) < 0.005;
  let graficoHtml = '';
  if (graficoOk) {
    const linhas: { label: string; v: ValorDR }[] = [
      { label: 'Rendimentos totais', v: rend },
      { label: 'Gastos totais', v: gast },
      { label: 'Resultado l&iacute;quido', v: liquido },
    ];
    const maxG = Math.max(1, ...linhas.map((l) => Math.abs(l.v.valor ?? 0)));
    graficoHtml = `<table class="charttbl">${linhas.map((l) => {
      const n = l.v.valor ?? 0;
      const w = Math.round((Math.abs(n) / maxG) * 100);
      return `<tr><td class="cl">${l.label}</td><td class="cb"><div class="bar"><div class="fillbar${n < 0 ? ' neg' : ''}" style="width:${w}%"></div></div></td><td class="cv">${textoValor(l.v)}</td></tr>`;
    }).join('')}</table>`;
  } else if (!situacaoE) {
    graficoHtml = '<p class="nota-grafico">Gráfico omitido: valores de origens diferentes não reconciliam.</p>';
  }

  const vendasNum = comp.vendas.valor;
  const rlNum = liquido.valor;
  const margemLiquida = vendasNum != null && vendasNum > 0 && rlNum != null ? (rlNum / vendasNum) * 100 : null;
  const margemHtml = margemLiquida != null
    ? `<p class="margem"><b>Margem l&iacute;quida:</b> ${margemLiquida.toFixed(1).replace('.', ',')}% do volume de vendas e servi&ccedil;os.</p>`
    : '';

  // ── Tabela DR (19 rubricas; coluna N-1 só se existir drAnoAnterior) ────────
  const ant = anterior?.rubricas;
  const antComp = ant?.comp;
  const r = (
    label: string,
    v: ValorDR,
    vAnt: ValorDR | null | undefined,
    opts: { tot?: boolean; ind?: boolean } = {},
  ) => {
    const antCell = temAnterior ? `<td class="num">${textoValor(vAnt ?? ausenteDR())}</td>` : '';
    const clsInd = opts.ind === false ? '' : 'ind';
    return `<tr class="${opts.tot ? 'tot' : ''}"><td class="${clsInd}">${label}</td><td class="notas">&nbsp;</td><td class="num">${textoValor(v)}</td>${antCell}</tr>`;
  };
  const antDe = (get: (comp: ComponentesDR) => ValorDR): ValorDR | null =>
    antComp ? get(antComp) : null;
  const headAnt = temAnterior ? `<th class="num" style="width:19.5%">${anterior!.ano}</th>` : '';
  const wAnoAtual = temAnterior ? '19.5%' : '39%';

  let tabelaHtml: string;
  if (situacaoD) {
    // Sem rubricas de rendimentos/gastos: mini-tabela só com o que a contabilidade tem.
    const linhasD: string[] = [];
    if (ano.rai.valor != null) {
      linhasD.push(r('Total resultado antes de impostos (manual)', ano.rai, null, { tot: true, ind: false }));
    }
    if (imposto.valor != null) linhasD.push(r('Imposto sobre o rendimento do per&iacute;odo', negDR(imposto), null));
    if (liquido.valor != null) linhasD.push(r('Total resultado l&iacute;quido do per&iacute;odo', liquido, null, { tot: true, ind: false }));
    tabelaHtml = `<p class="margem"><b>Dados dispon&iacute;veis da contabilidade</b></p>
<table class="dr">
<thead><tr><th style="text-align:left;width:52%">RUBRICAS</th><th class="num" style="width:9%">NOTAS</th><th class="num" style="width:39%">${c.ano}</th></tr></thead>
<tbody>
${linhasD.join('\n')}
</tbody>
</table>`;
  } else {
    const rows = [
      r('Vendas e servi&ccedil;os prestados', comp.vendas, antDe((x) => x.vendas)),
      r('Subs&iacute;dios &agrave; explora&ccedil;&atilde;o', comp.subsidios, antDe((x) => x.subsidios)),
      r('Varia&ccedil;&atilde;o nos invent&aacute;rios da produ&ccedil;&atilde;o', comp.variacao, antDe((x) => x.variacao)),
      r('Trabalhos para a pr&oacute;pria entidade', comp.trabProprios, antDe((x) => x.trabProprios)),
      r('Custo das mercadorias vendidas e das mat&eacute;rias consumidas', negDR(comp.cmvCmc), antDe((x) => negDR(x.cmvCmc))),
      r('Fornecimentos e servi&ccedil;os externos', negDR(comp.fse), antDe((x) => negDR(x.fse))),
      r('Gastos com o pessoal', negDR(comp.pessoal), antDe((x) => negDR(x.pessoal))),
      r('Imparidade (perdas / revers&otilde;es)', negDR(comp.imparidade), antDe((x) => negDR(x.imparidade))),
      r('Provis&otilde;es (aumentos / redu&ccedil;&otilde;es)', negDR(comp.provisoes), antDe((x) => negDR(x.provisoes))),
      r('Outros rendimentos', comp.outrosRend, antDe((x) => x.outrosRend)),
      r('Outros gastos', negDR(comp.outrosGastos), antDe((x) => negDR(x.outrosGastos))),
      r('Total resultado antes de deprecia&ccedil;&otilde;es, gastos de financiamento e impostos', ano.ebitda, ant ? ant.ebitda : null, { tot: true, ind: false }),
      r('Gastos / revers&otilde;es de deprecia&ccedil;&atilde;o e de amortiza&ccedil;&atilde;o', negDR(comp.deprec), antDe((x) => negDR(x.deprec))),
      r('Total resultado operacional (antes de gastos de financiamento e impostos)', ano.operacional, ant ? ant.operacional : null, { tot: true, ind: false }),
      r('Juros e rendimentos similares obtidos', comp.jurosObtidos, antDe((x) => x.jurosObtidos)),
      r('Juros e gastos similares suportados', negDR(comp.jurosSuportados), antDe((x) => negDR(x.jurosSuportados))),
      r(`Total resultado antes de impostos${ano.raiManual ? ' (manual)' : ''}`, ano.rai, ant ? ant.rai : null, { tot: true, ind: false }),
      r('Imposto sobre o rendimento do per&iacute;odo', negDR(imposto), anterior ? negDR(anterior.imposto) : null),
      r('Total resultado l&iacute;quido do per&iacute;odo', liquido, anterior ? anterior.liquido : null, { tot: true, ind: false }),
    ];
    tabelaHtml = `<table class="dr">
<thead><tr><th style="text-align:left;width:52%">RUBRICAS</th><th class="num" style="width:9%">NOTAS</th><th class="num" style="width:${wAnoAtual}">${c.ano}</th>${headAnt}</tr></thead>
<tbody>
${rows.join('\n')}
</tbody>
</table>`;
  }

  // ── Notas após a tabela (ordem: estimativa, reconciliação, RAI manual, 73, N-1) ──
  const notas: string[] = [];
  const algumEstimado = ano.estado === 'estimado' || imposto.estado === 'estimado' || liquido.estado === 'estimado';
  if (algumEstimado) {
    const partes: string[] = [];
    if (ano.estado === 'estimado') partes.push('<b>(est.)</b> = estimativa do Previsão (valores de planeamento, não conferidos com a contabilidade).');
    if (imposto.estado === 'estimado' && imposto.valor != null) {
      partes.push('o imposto sobre o rendimento é uma estimativa do Previsão (IRC liquidado + tributações autónomas) — substitua pelo valor da conta 812 ao fechar as contas.');
    }
    if (liquido.estado === 'estimado' && liquido.valor != null) {
      partes.push('o resultado líquido é derivado (RAI − imposto) por não existir o valor da conta 818 na contabilidade.');
    }
    if (partes.length) notas.push(`<p class="nota">Nota: ${partes.join(' ')}</p>`);
  }
  // Reconciliação RAI − imposto vs RL real (só quando o RL é real e a diferença existe).
  if (liquido.estado === 'real' && liquido.valor != null && ano.rai.valor != null && imposto.valor != null) {
    const esperado = ano.rai.valor - imposto.valor;
    const diff = liquido.valor - esperado;
    if (Math.abs(diff) >= 0.005) {
      notas.push(`<p class="nota"><b>Reconciliação:</b> RAI ${fmtContab(ano.rai.valor)} − imposto ${fmtContab(imposto.valor)} = ${fmtContab(esperado)}; resultado líquido contabilístico (818) ${fmtContab(liquido.valor)}; diferença ${fmtContab(diff)} não detalhada nas rubricas.</p>`);
    }
  }
  // RAI manual do Modelo 22 vs RAI calculado pelas rubricas.
  if (ano.raiManual && ano.raiManualValor != null) {
    if (ano.raiCalc.valor != null) {
      const ajuste = ano.raiManualValor - ano.raiCalc.valor;
      if (Math.abs(ajuste) >= 0.005) {
        notas.push(`<p class="nota"><b>RAI manual do Modelo 22:</b> ${fmtContab(ano.raiManualValor)}; RAI calculado pelas rubricas: ${fmtContab(ano.raiCalc.valor)}; ajustamento para o RAI do Modelo 22: ${fmtContab(ajuste)}.</p>`);
      }
    } else {
      notas.push(`<p class="nota"><b>RAI manual do Modelo 22:</b> ${fmtContab(ano.raiManualValor)} (sem rubricas de rendimentos/gastos para calcular).</p>`);
    }
  }
  if (!ano.variacaoRecolhida && !situacaoD && !situacaoE) {
    notas.push('<p class="nota"><b>Rubrica 73:</b> Variação nos inventários da produção não recolhida — apresentada como «—» (nunca 0,00 inventado).</p>');
  }
  if (!temAnterior) {
    notas.push(`<p class="nota"><b>Ano anterior:</b> Ano anterior (${c.anoAnt}) não disponível — não foi importado nem preenchido.</p>`);
  }
  const notasHtml = `<div class="notas-pos">${notas.join('\n')}</div>`;

  const body = `<div class="dr-doc">${cabecalhoDR(c)}
${avisoHtml}
${origemBox}
${kpisHtml}
${graficoHtml}
${margemHtml}
${tabelaHtml}
<div class="fecho">${notasHtml}
${assinaturasDR(c)}</div>
${rodape(c)}</div>`;
  return wordShell(`Demonstracao de Resultados ${c.ano}`, body);
}

/**
 * Dados dos fluxos de caixa para a síntese DF: presença por valor explícito
 * (zeros reais contam), caixa inicial com fallback à abertura do SAF-T.
 * A peça detalhada (buildFluxosCaixa) tem o seu próprio cálculo completo.
 */
function fluxosDados(c: Ctx) {
  const k = c.cont;
  const fcv = (key: keyof ContabilidadeData) => cvNum(k, key);
  const receb    = fcv('fcRecebimentosClientes');
  const pagForn  = fcv('fcPagamentosFornecedores');
  const pagPess  = fcv('fcPagamentosPessoal');
  const imposto  = fcv('fcImpostoRendimento');     // positivo = pago
  const outrosOp = fcv('fcOutrosOperacionais');    // líquido (positivo = recebido)
  const pagInv   = fcv('fcPagamentosInvestimento');
  const recInv   = fcv('fcRecebimentosInvestimento');
  const finObt   = fcv('fcFinanciamentosObtidos');
  const pagFin   = fcv('fcPagamentosFinanciamento');
  const realCap  = fcv('fcRealizacoesCapital');
  const temFluxos = [receb, pagForn, pagPess, imposto, outrosOp, pagInv, recInv, finObt, pagFin, realCap].some(v => v != null);
  const z = (v: number | null) => v ?? 0;
  const caixaOper = temFluxos ? z(receb) - z(pagForn) - z(pagPess) : null;
  const totalOp   = caixaOper != null ? caixaOper - z(imposto) + z(outrosOp) : null;
  const totalInv  = temFluxos ? z(recInv) - z(pagInv) : null;
  const totalFin  = temFluxos ? z(finObt) + z(realCap) - z(pagFin) : null;
  const caixaFim = cvNum(k, 'caixaDepositos');
  // Saldo inicial: caixaInicio do perfil; fallback ao fecho do ano anterior
  // (saldos de abertura do SAF-T). Zero explícito é um saldo válido.
  const caixaIni = cvNum(k, 'caixaInicio') ?? cvNum(c.contAb, 'caixaDepositos');
  const variacaoFluxos = temFluxos && totalOp != null ? totalOp + z(totalInv) + z(totalFin) : null;
  const variacaoSaldos = caixaFim != null && caixaIni != null ? caixaFim - caixaIni : null;
  return { receb, pagForn, pagPess, imposto, outrosOp, pagInv, recInv, finObt, pagFin, realCap,
    temFluxos, caixaOper, totalOp, totalInv, totalFin, caixaFim, caixaIni, variacaoFluxos, variacaoSaldos };
}

export function buildFluxosCaixa(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const k = c.cont;
  // Fluxos pelo método direto. Convenção: saídas em negativo.
  // Três estados distintos: desconhecido (null → —), zero explícito (0 → 0,00)
  // e valor não nulo. O SAF-T grava sempre as 10 chaves (zeros incluídos).
  const num = (key: keyof ContabilidadeData): number | null => {
    const v = k[key];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };
  const receb    = num('fcRecebimentosClientes');
  const pagForn  = num('fcPagamentosFornecedores');
  const pagPess  = num('fcPagamentosPessoal');
  const imposto  = num('fcImpostoRendimento');     // positivo = pago
  const outrosOp = num('fcOutrosOperacionais');    // líquido (positivo = recebido)
  const pagInv   = num('fcPagamentosInvestimento');
  const recInv   = num('fcRecebimentosInvestimento');
  const subJuros = num('fcSubsidiosJurosInvestimento');
  const finObt   = num('fcFinanciamentosObtidos');
  const pagFin   = num('fcPagamentosFinanciamento');
  const realCap  = num('fcRealizacoesCapital');
  const faltam = FC_KEYS.filter((key) => num(key) === null);
  const nFc = FC_KEYS.length - faltam.length;
  const completo = faltam.length === 0;
  const temFluxos = nFc > 0 || subJuros != null;
  const neg = (v: number | null) => (v == null ? null : -v);
  const soma = (...vals: (number | null)[]): number | null => {
    if (vals.some((v) => v == null)) return null;
    return (vals as number[]).reduce((s, v) => s + v, 0);
  };
  // "Caixa gerada pelas operações" é subtotal das rubricas operacionais
  // disponíveis (as ausentes contam 0); o TOTAL operacional só fecha quando as
  // cinco rubricas operacionais estão conhecidas.
  const caixaOper = receb != null ? receb - (pagForn ?? 0) - (pagPess ?? 0) : null;
  const totalOp = [receb, pagForn, pagPess, imposto, outrosOp].every((v) => v != null)
    ? (caixaOper as number) - (imposto as number) + (outrosOp as number)
    : null;
  // Subsídios/juros: campo opcional. Em dados legados completos (10 chaves)
  // sem este campo, conta 0 no total; em dados parciais sem o campo, o total
  // de investimento fica em aberto (—) para não somar uma ausência.
  const subNoTotal = subJuros != null ? subJuros : (completo ? 0 : null);
  const totalInv = soma(recInv, neg(pagInv), subNoTotal);
  const totalFin = soma(finObt, realCap, neg(pagFin));
  const somaAtiv = soma(totalOp, totalInv, totalFin);
  const caixaFim = num('caixaDepositos');
  const caixaIni = num('caixaInicio');
  const saldoDiff = caixaFim != null && caixaIni != null ? caixaFim - caixaIni : null;
  let variacao: number | null;
  let notaReconc = '';
  if (somaAtiv != null) {
    // Mapa completo: a variação sai das atividades e é reconciliada com os saldos.
    variacao = somaAtiv;
    if (saldoDiff != null && Math.abs(somaAtiv - saldoDiff) >= 0.005) {
      notaReconc = `Nota de reconciliação: a variação apurada pelas atividades (${valFluxo(somaAtiv)}) não bate certo com a diferença de saldos da caixa (${valFluxo(saldoDiff)}) &mdash; há movimentos por explicar nos dados.`;
    }
  } else if (!temFluxos) {
    // Sem fluxos não há mapa de atividades: a variação só pode vir dos saldos.
    variacao = saldoDiff;
  } else if (saldoDiff != null && Math.abs(saldoDiff) < 0.005) {
    // Fluxos parciais mas saldos iguais: a variação verificada é 0,00.
    variacao = 0;
  } else {
    variacao = null;
    if (saldoDiff != null) {
      notaReconc = `Fluxos incompletos: os saldos da caixa variaram ${valFluxo(saldoDiff)} (de ${valFluxo(caixaIni)} para ${valFluxo(caixaFim)}), valor não reconciliável com os fluxos disponíveis.`;
    }
  }
  // Linha de atividade: valor, 0,00 ou traço único — nunca célula vazia.
  const r = (label: string, v: number | null = null, ind = true) =>
    `<tr><td class="${ind ? 'ind' : ''}">${label}</td><td class="num"></td><td class="num">${v == null ? TRAZO : valFluxo(v)}</td></tr>`;
  // Linha com valor (ou traço se desconhecido) — totais e caixa início/fim/variação.
  const rv = (label: string, v: number | null, tot = false) =>
    `<tr class="${tot ? 'tot' : ''}"><td>${label}</td><td class="num"></td><td class="num">${v == null ? TRAZO : valFluxo(v)}</td></tr>`;
  const sec = (label: string) => `<tr class="tot"><td colspan="3" class="sec">${label}</td></tr>`;
  // Mini-gráfico: sem dados → barra vazia + traço; zero conhecido → 0,00 e
  // barra 0%; só valores não nulos ganham largura mínima visível.
  const maxBarra = Math.max(1, ...[totalOp, totalInv, totalFin].map((v) => (v == null ? 0 : Math.abs(v))));
  const barrasFluxos = [
    { label: 'Atividades operacionais', valor: totalOp },
    { label: 'Atividades de investimento', valor: totalInv },
    { label: 'Atividades de financiamento', valor: totalFin },
  ].map((row) => {
    const v = row.valor;
    const w = v == null || v === 0 ? 0 : Math.max(1.5, Math.round((Math.abs(v) / maxBarra) * 100));
    const txt = v == null ? TRAZO : valFluxo(v);
    return `<div class="row"><span>${row.label}</span><span class="barc"><span class="bar"><i class="${v != null && v < 0 ? 'neg' : ''}" style="width:${w}%"></i></span></span><span class="val">${txt}</span></div>`;
  }).join('');
  const ROTULO: Record<string, string> = {
    fcRecebimentosClientes: 'Recebimentos de clientes',
    fcPagamentosFornecedores: 'Pagamentos a fornecedores',
    fcPagamentosPessoal: 'Pagamentos ao pessoal',
    fcImpostoRendimento: 'Pagamento/recebimento do imposto sobre o rendimento',
    fcOutrosOperacionais: 'Outros recebimentos/pagamentos',
    fcPagamentosInvestimento: 'Pagamentos de investimento',
    fcRecebimentosInvestimento: 'Recebimentos de investimento',
    fcFinanciamentosObtidos: 'Financiamentos obtidos',
    fcPagamentosFinanciamento: 'Pagamentos: financiamentos, juros, dividendos',
    fcRealizacoesCapital: 'Realizações de capital',
  };
  const rotulo = (key: keyof ContabilidadeData) => ROTULO[String(key)] ?? String(key);
  const avisoParcial = temFluxos && faltam.length > 0
    ? `<div class="aviso-parcial" style="margin:0 0 7pt;padding:5pt 7pt;border:0.75pt solid ${C.dark};background:${C.light};color:${C.dark};font-size:9pt"><b>Documento parcial</b> &mdash; ${faltam.length} de ${FC_KEYS.length} rubricas de fluxos em falta, assinaladas com &mdash;: ${faltam.map(rotulo).join('; ')}. Os totais das sec&ccedil;&otilde;es com rubricas em falta ficam tamb&eacute;m com &mdash;.</div>`
    : '';
  const origemSaft = k.fluxosOrigem === 'saft' || (k.fluxosOrigem === undefined && k.saftImportado === true && temFluxos);
  const notas: string[] = [];
  if (temFluxos) {
    notas.push(origemSaft
      ? 'Nota: fluxos de caixa derivados automaticamente dos di&aacute;rios do SAF-T pelo m&eacute;todo direto (cada movimento de caixa classificado pela contrapartida dominante). A classifica&ccedil;&atilde;o &eacute; autom&aacute;tica e pode falhar em casos at&iacute;picos &mdash; reveja a classifica&ccedil;&atilde;o antes de entregar.'
      : 'Nota: fluxos de caixa pelo m&eacute;todo direto, introduzidos ou editados manualmente no perfil do cliente; sem classifica&ccedil;&atilde;o autom&aacute;tica. Reveja os valores antes de entregar.');
    if (subJuros == null) {
      notas.push('A rubrica &laquo;Subs&iacute;dios ao investimento / juros e rendimentos&raquo; n&atilde;o tem valor registado (&mdash;).');
    }
  } else {
    notas.push('Nota: n&atilde;o h&aacute; fluxos por atividade registados; a caixa no in&iacute;cio/fim do per&iacute;odo vem da contabilidade (perfil do cliente).');
  }
  if (notaReconc) notas.push(notaReconc);
  const body = `<div class="doc-fluxos">${cabecalho(c, `Fluxos de Caixa de 1 de janeiro de ${c.ano} a 31 de dezembro de ${c.ano}`)}
${avisoParcial}
<div class="chart">${barrasFluxos}</div>
<table class="dr">
<caption style="caption-side:top;text-align:left;font-size:8.5pt;color:${C.medium};padding:0 0 3pt">Demonstra&ccedil;&atilde;o dos Fluxos de Caixa &mdash; rubricas e valores em EUR</caption>
<thead><tr><th scope="col" style="text-align:left;width:59%">Rubrica</th><th scope="col" class="num" style="width:9%">Notas</th><th scope="col" class="num" style="width:32%">${c.ano}</th></tr></thead>
<tbody>
${sec('Fluxos de caixa das atividades operacionais')}
${r('Recebimentos de clientes', receb)}
${r('Pagamentos a fornecedores', neg(pagForn))}
${r('Pagamentos ao pessoal', neg(pagPess))}
${r('Caixa gerada pelas opera&ccedil;&otilde;es', caixaOper)}
${r('Pagamento/recebimento do imposto sobre o rendimento', neg(imposto))}
${r('Outros recebimentos/pagamentos', outrosOp)}
${rv('Total fluxos de caixa das atividades operacionais', totalOp, true)}
${sec('Fluxos de caixa das atividades de investimento')}
${r('Pagamentos respeitantes a ativos fixos tang&iacute;veis / intang&iacute;veis', neg(pagInv))}
${r('Recebimentos provenientes de investimentos', recInv)}
${r('Subs&iacute;dios ao investimento / juros e rendimentos', subJuros)}
${rv('Total fluxos de caixa das atividades de investimento', totalInv, true)}
${sec('Fluxos de caixa das atividades de financiamento')}
${r('Financiamentos obtidos', finObt)}
${r('Realiza&ccedil;&otilde;es de capital e cobertura de preju&iacute;zos', realCap)}
${r('Pagamentos: financiamentos, juros, dividendos', neg(pagFin))}
${rv('Total fluxos de caixa das atividades de financiamento', totalFin, true)}
${rv('Varia&ccedil;&atilde;o de caixa e seus equivalentes', variacao, true)}
${rv('Caixa e seus equivalentes no in&iacute;cio do per&iacute;odo', caixaIni)}
${rv('Caixa e seus equivalentes no fim do per&iacute;odo', caixaFim)}
</tbody>
</table>
${notas.map((n) => `<p class="meta">${n}</p>`).join('\n')}
${assinaturasFluxos(c)}
${rodape(c)}</div>`;
  return wordShell(`Fluxos de Caixa ${c.ano}`, body);
}

export function buildAlteracoesCapitalProprio(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  // Capital subscrito: prefere o realizado da contabilidade (SAF-T), senão o capital social da ficha.
  const capital = cv(c.cont, 'capitalRealizado') ?? c.emp.profile?.societaria?.capitalSocial ?? null;
  const reservasRT = cv(c.cont, 'reservasResultadosTransitados');
  const outras = cv(c.cont, 'outrasVariacoesCapital');
  const rlRes = resultadoLiquido(c);
  const rl = rlRes.valor;
  const rlNota = rlRes.estimado ? ' <span class="meta">(estimativa Previsão — confirmar no fecho)</span>' : '';
  // Posição no INÍCIO do período: APENAS saldos de abertura do SAF-T (= fecho
  // do ano anterior). Sem abertura fica traço — copiar o fecho para o início
  // implicaria "zero movimentos no período", o que seria contabilisticamente
  // falso. Exceção: o capital subscrito raramente muda; mantém-se o fallback
  // SÓ para o capital quando não há abertura nenhuma mas há capital na ficha.
  const temAbertura   = cv(c.contAb, 'capitalRealizado') != null
    || cv(c.contAb, 'reservasResultadosTransitados') != null
    || cv(c.contAb, 'outrasVariacoesCapital') != null;
  const capitalIni    = temAbertura ? cv(c.contAb, 'capitalRealizado') : capital;
  const reservasIni   = cv(c.contAb, 'reservasResultadosTransitados');
  const outrasIni     = cv(c.contAb, 'outrasVariacoesCapital');
  // Colunas: 0=Capital, 3=Prémios, ... 6=Result.Transitados, 8=Ajust/Outras, 9=Result.Líquido, 10=Total.
  const cols = ['Capital', 'A&ccedil;&otilde;es prop.', 'Outros instr.',
    'Pr&eacute;mios', 'Res. legais', 'Out. res.', 'Res. trans.',
    'Exced.', 'Ajust.', 'Res. l&iacute;quido', 'Total'];
  const head = `<tr><th style="text-align:left">DESCRI&Ccedil;&Atilde;O</th>${cols.map(x => `<th class="num">${x}</th>`).join('')}</tr>`;
  // overrides: mapa coluna→valor; células sem valor ficam tracejadas (vazio = traço).
  // Tabela larga (12 colunas) — traço curto para não forçar a largura das células.
  const SHORTDASH = '<span class="dash">&#8212;</span>';
  const sumRow = (vals: Record<number, number | null>) =>
    Object.values(vals).reduce((s: number, v) => s + (v ?? 0), 0);
  const row = (label: string, vals: Record<number, number | null>, withTotal = false) => {
    const tot = withTotal ? sumRow(vals) : null;
    return `<tr><td>${label}</td>${cols.map((_, i) => {
      if (i === 10) return `<td class="num">${tot != null ? val(tot) : SHORTDASH}</td>`;
      const v = vals[i];
      return `<td class="num">${v != null ? val(v) : SHORTDASH}</td>`;
    }).join('')}</tr>`;
  };
  const inicio = { 0: capitalIni, 6: reservasIni, 8: outrasIni } as Record<number, number | null>;
  const fim    = { 0: capital, 6: reservasRT, 8: outras, 9: rl } as Record<number, number | null>;
  const anyData = capital != null || reservasRT != null || outras != null || rl != null;
  const body = `${cabecalho(c, `Demonstra&ccedil;&atilde;o das Altera&ccedil;&otilde;es no Capital Pr&oacute;prio &mdash; ${c.ano}`)}
<table class="dr compact" style="table-layout:fixed">
<colgroup><col style="width:19%">${cols.slice(0, -1).map(() => '<col>').join('')}<col></colgroup>
${head}
${row(`Posi&ccedil;&atilde;o no in&iacute;cio do per&iacute;odo ${c.ano}`, inicio, anyData)}
${row('Altera&ccedil;&otilde;es no per&iacute;odo', {})}
${row('Resultado l&iacute;quido do per&iacute;odo' + rlNota, { 9: rl }, rl != null)}
${row('Opera&ccedil;&otilde;es com detentores de capital', {})}
${row(`Posi&ccedil;&atilde;o no fim do per&iacute;odo ${c.ano}`, fim, anyData)}
</table>
<p class="meta">Nota: capital, reservas e resultado l&iacute;quido vêm da contabilidade (perfil do cliente); movimentos do per&iacute;odo a completar.</p>
${assinaturas()}
${rodape(c)}`;
  return wordShell(`Alteracoes Capital Proprio ${c.ano}`, body);
}

/** Rubricas do Balanço num ano (N ou N-1), calculadas a partir da contabilidade. */
function balancoAno(src: Partial<ContabilidadeData>) {
  const z = (v: number | null) => v ?? 0;
  const bv = (key: keyof ContabilidadeData) => {
    const r = valorContab(src, key);
    return r.existe ? r.valor : null;
  };
  const aft = bv('ativoFixoTangivel'), intang = bv('ativoIntangivel'), invFin = bv('investimentosFinanceiros');
  const inv = bv('inventarios'), cli = bv('clientes'), eoepA = bv('estadoOutrosAtivo'),
        outrosA = bv('outrosAtivosCorrentes'), caixa = bv('caixaDepositos');
  const cap = bv('capitalRealizado'), resRT = bv('reservasResultadosTransitados'), outrasV = bv('outrasVariacoesCapital');
  const rl = bv('resultadoLiquido');
  const fin = bv('financiamentosObtidos'), forn = bv('fornecedores'), eoepP = bv('estadoOutrosPassivo'),
        outrosP = bv('outrosPassivos'), prov = bv('provisoes');
  const anyAsset = [aft, intang, invFin, inv, cli, eoepA, outrosA, caixa].some(x => x != null);
  const anyCP = [cap, resRT, rl, outrasV].some(x => x != null);
  const anyPass = [fin, forn, eoepP, outrosP, prov].some(x => x != null);
  const totalAtivo = anyAsset ? [aft, intang, invFin, inv, cli, eoepA, outrosA, caixa].reduce((s, x) => s + z(x), 0) : null;
  const totalCP = anyCP ? [cap, resRT, rl, outrasV].reduce((s, x) => s + z(x), 0) : null;
  const totalPass = anyPass ? [fin, forn, eoepP, outrosP, prov].reduce((s, x) => s + z(x), 0) : null;
  const totalCPPass = (totalCP != null || totalPass != null) ? z(totalCP) + z(totalPass) : null;
  return { aft, intang, invFin, inv, cli, eoepA, outrosA, caixa, cap, resRT, outrasV, rl, rlEstimado: false,
    fin, forn, eoepP, outrosP, prov, anyAsset, anyCP, anyPass, totalAtivo, totalCP, totalPass, totalCPPass };
}

/** Balanço completo (ano corrente + ano anterior = saldos de abertura do SAF-T). */
function balancoDados(c: Ctx) {
  const atual = balancoAno(c.cont);
  const rlRes = resultadoLiquido(c);
  atual.rl = rlRes.valor;
  atual.rlEstimado = rlRes.estimado;
  // Recalcular totais do CP/CP+Passivo com o resultado líquido (real ou estimado).
  const z = (v: number | null) => v ?? 0;
  atual.anyCP = [atual.cap, atual.resRT, atual.rl, atual.outrasV].some(x => x != null);
  atual.totalCP = atual.anyCP ? [atual.cap, atual.resRT, atual.rl, atual.outrasV].reduce((s, x) => s + z(x), 0) : null;
  atual.totalCPPass = (atual.totalCP != null || atual.totalPass != null) ? z(atual.totalCP) + z(atual.totalPass) : null;
  const anterior = balancoAno(c.contAb);
  const temAnterior = [anterior.anyAsset, anterior.anyCP, anterior.anyPass].some(Boolean);
  // O Balanço tem de fechar: Ativo = Capital próprio + Passivo. Se não fecha,
  // o documento mostra um aviso visível em vez de apresentar totais "limpos".
  const diferenca = atual.totalAtivo != null && atual.totalCPPass != null
    ? atual.totalAtivo - atual.totalCPPass : null;
  const fecha = diferenca == null ? null : Math.abs(diferenca) < 0.005;
  return { atual, anterior, temAnterior, diferenca, fecha, rlEstimado: rlRes.estimado };
}

function avisoBalanco(d: ReturnType<typeof balancoDados>): string {
  if (d.fecha !== false || d.diferenca == null) return '';
  return `<p class="df-aviso"><b>Balan&ccedil;o n&atilde;o fecha</b> &mdash; diferen&ccedil;a de ${val(Math.abs(d.diferenca))} entre o total do ativo (${val(d.atual.totalAtivo)}) e o total do capital pr&oacute;prio e do passivo (${val(d.atual.totalCPPass)}). Confirmar os saldos da contabilidade antes de entregar.</p>`;
}

/** Corpo do Balanço — partilhado pelo documento próprio e pelo pacote DF. */
function buildBalancoBody(c: Ctx, comQuebra = true): string {
  // Preenchido a partir da contabilidade (perfil/SAF-T); totais calculados.
  // Zero real (0,00) ≠ ausente (—): ver valorContab().
  // Célula numérica: valor (inclui 0 real) ou traço de «sem dados» — nunca vazia.
  const cel = (v: number | null) => (v != null ? valNum(v) : DASH);
  const brow = (label: string, v: number | null, tot = false, vAnt: number | null = null) =>
    `<tr class="${tot ? 'tot' : ''}"><td class="${tot ? '' : 'ind'}">${label}</td><td class="num"></td><td class="num">${cel(v)}</td><td class="num">${cel(vAnt)}</td></tr>`;
  const bsec = (label: string) => `<tr class="tot"><td colspan="4" class="sec">${label}</td></tr>`;
  const b = balancoDados(c);
  const { atual: n, anterior: a } = b;
  const rlNotaB = b.rlEstimado ? ' <span class="meta">(estimativa Previs&atilde;o)</span>' : '';

  // Aviso visível quando o balanço não fecha (nunca apresentar totais que não
  // reconciliam em silêncio).
  let aviso = '';
  if (n.totalAtivo != null || n.totalCPPass != null) {
    if (n.totalAtivo == null || n.totalCPPass == null) {
      const conhecido = n.totalAtivo != null
        ? `o ativo soma ${valNum(n.totalAtivo)} mas o capital pr&oacute;prio e o passivo n&atilde;o t&ecirc;m dados`
        : `o capital pr&oacute;prio e o passivo somam ${valNum(n.totalCPPass)} mas o ativo n&atilde;o tem dados`;
      aviso = `<div class="aviso"><b>Balan&ccedil;o incompleto.</b> ${conhecido} &mdash; n&atilde;o &eacute; poss&iacute;vel confirmar que fecha.</div>`;
    } else {
      const dif = n.totalAtivo - n.totalCPPass;
      if (Math.abs(dif) >= 0.005) {
        aviso = `<div class="aviso"><b>Balan&ccedil;o n&atilde;o fecha.</b> Total do ativo ${valNum(n.totalAtivo)} &ne; capital pr&oacute;prio e passivo ${valNum(n.totalCPPass)} &mdash; diferen&ccedil;a de ${valNum(Math.abs(dif))}. Confirmar os saldos antes de entregar.</div>`;
      }
    }
  }

  const notaAnoAnt = b.temAnterior
    ? `a coluna de ${c.anoAnt} vem dos saldos de abertura do SAF-T`
    : `ano anterior (${c.anoAnt}) n&atilde;o dispon&iacute;vel &mdash; n&atilde;o foi importado nem preenchido (coluna assinalada com &mdash;)`;
  const notaLiq = b.rlEstimado && n.rl != null
    ? `<p class="meta">Nota: o resultado l&iacute;quido do per&iacute;odo &eacute; uma estimativa do Previs&atilde;o (RAI &minus; imposto estimado) &mdash; substituir pelo valor da conta 818 no fecho.</p>`
    : '';
  const conteudo = `<div class="doc-balanco">${cabecalho(c, `Balan&ccedil;o em 31 de dezembro de ${c.ano}`)}
${aviso}
<table class="dr">
<thead><tr><th style="text-align:left;width:52%">Rubricas</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:19.5%">${c.ano}</th><th class="num" style="width:19.5%">${c.anoAnt}</th></tr></thead>
<tbody>
${bsec('ATIVO')}
${bsec('Ativo n&atilde;o corrente')}
${brow('Ativos fixos tang&iacute;veis', n.aft, false, a.aft)}
${brow('Ativos intang&iacute;veis', n.intang, false, a.intang)}
${brow('Investimentos financeiros', n.invFin, false, a.invFin)}
${bsec('Ativo corrente')}
${brow('Invent&aacute;rios', n.inv, false, a.inv)}
${brow('Clientes', n.cli, false, a.cli)}
${brow('Estado e outros entes p&uacute;blicos', n.eoepA, false, a.eoepA)}
${brow('Outros ativos correntes', n.outrosA, false, a.outrosA)}
${brow('Caixa e dep&oacute;sitos banc&aacute;rios', n.caixa, false, a.caixa)}
${brow('Total do ativo', n.totalAtivo, true, a.totalAtivo)}
${bsec('CAPITAL PR&Oacute;PRIO E PASSIVO')}
${bsec('Capital pr&oacute;prio')}
${brow('Capital realizado', n.cap, false, a.cap)}
${brow('Reservas e resultados transitados', n.resRT, false, a.resRT)}
${brow('Outras varia&ccedil;&otilde;es no capital pr&oacute;prio', n.outrasV, false, a.outrasV)}
${brow('Resultado l&iacute;quido do per&iacute;odo' + rlNotaB, n.rl, false, a.rl)}
${brow('Total do capital pr&oacute;prio', n.totalCP, true, a.totalCP)}
${bsec('Passivo')}
${brow('Provis&otilde;es', n.prov, false, a.prov)}
${brow('Financiamentos obtidos', n.fin, false, a.fin)}
${brow('Fornecedores', n.forn, false, a.forn)}
${brow('Estado e outros entes p&uacute;blicos', n.eoepP, false, a.eoepP)}
${brow('Outros passivos', n.outrosP, false, a.outrosP)}
${brow('Total do passivo', n.totalPass, true, a.totalPass)}
${brow('Total do capital pr&oacute;prio e do passivo', n.totalCPPass, true, a.totalCPPass)}
</tbody>
</table>
<p class="meta">Nota: Balan&ccedil;o preenchido a partir da contabilidade (perfil do cliente / SAF-T); ${notaAnoAnt}; rubricas sem dados ficam assinaladas com &mdash;.</p>
${notaLiq}
${assinaturas()}</div>${rodape(c)}`;
  // Documento próprio: o rodapé fica o último elemento do body (sem wrapper
  // depois dele). No pacote DF: quebra de página antes do balanço.
  return comQuebra ? `<div class="pgbreak">${conteudo}</div>` : conteudo;
}

/** Balanço como documento único (também incluído no pacote DF). */
export function buildBalanco(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  return wordShell(`Balanco ${c.ano}`, buildBalancoBody(c, false));
}

/** CSS Word da síntese DF: secção nomeada com rodapé real (campo de página). */
function dfWordCss(): string {
  return `@page WordSectionDF { size: 21cm 29.7cm; margin: 2.2cm 2.2cm 2.5cm 2.2cm; mso-footer: ftrDF; mso-footer-margin: 1.1cm; }
div.WordSectionDF { page: WordSectionDF; }
h1.title { font-size: 14pt; }`;
}

/** Rodapé Word real (mso-element:footer) com marca + «Página X de Y». */
function dfWordFooter(c: Ctx): string {
  const escritorio = nomeMarcaDocumento(c.office);
  const contacto = [c.office.email, c.office.telefone, c.localEscritorio].filter(Boolean).map(esc).join(' · ');
  return `<div class="ftr word-foot" style="mso-element:footer" id="ftrDF"><p style="margin:0;border-top:0.5pt solid ${C.line};padding-top:3pt;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:8.5pt;color:${C.blue};line-height:1.3"><span style="float:left">${esc(escritorio)}${contacto ? ` · ${contacto}` : ''}</span><span style="float:right">P&aacute;gina <span style="mso-field-code:PAGE">1</span> de <span style="mso-field-code:NUMPAGES">1</span></span></p></div>`;
}

export function buildDemonstracoesFinanceiras(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const d = drLinhas(c.prev);
  const b = balancoDados(c);
  const n = b.atual;
  const a = b.anterior;
  const impostoRes = impostoPeriodo(c);
  const rlRes = resultadoLiquido(c);
  const imposto = impostoRes.valor;
  const liquido = rlRes.valor;
  const fl = fluxosDados(c);

  // Células: contabilidade → zero real 0,00, ausente DASH. Previsão → zero = rubrica sem valor (DASH).
  const nz = (v: number) => (v !== 0 ? v : null);
  const estTag = (estimado: boolean, v: number | null) =>
    estimado && v != null ? ' <span class="est">(estimativa)</span>' : '';
  const thead4 = `<thead><tr><th style="text-align:left;width:56%">Rubrica</th><th class="num" style="width:8%">Notas</th><th class="num" style="width:18%">${c.ano}</th><th class="num" style="width:18%">${c.anoAnt}</th></tr></thead>`;
  const thead3 = `<thead><tr><th style="text-align:left;width:59%">Rubrica</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:32%">${c.ano}</th></tr></thead>`;
  const sec4 = (label: string) => `<tr class="tot"><td colspan="4" class="sec">${label}</td></tr>`;
  const sec3 = (label: string) => `<tr class="tot"><td colspan="3" class="sec">${label}</td></tr>`;
  const r4 = (label: string, v: number | null, opts: { tot?: boolean; ind?: boolean; vAnt?: number | null; extra?: string } = {}) =>
    `<tr class="${opts.tot ? 'tot' : ''}"><td class="${opts.ind ? 'ind' : ''}">${label}${opts.extra ?? ''}</td><td class="num"></td><td class="num">${v != null ? val(v) : DASH}</td><td class="num">${opts.vAnt != null ? val(opts.vAnt) : DASH}</td></tr>`;
  const r3 = (label: string, v: number | null, opts: { tot?: boolean; ind?: boolean; extra?: string } = {}) =>
    `<tr class="${opts.tot ? 'tot' : ''}"><td class="${opts.ind ? 'ind' : ''}">${label}${opts.extra ?? ''}</td><td class="num"></td><td class="num">${v != null ? val(v) : DASH}</td></tr>`;

  // ── 1. Balanço (N e N-1) ──────────────────────────────────────────────────
  const provLinha = (n.prov != null || a.prov != null)
    ? r4('Provis&otilde;es', n.prov, { ind: true, vAnt: a.prov }) : '';
  const balanco = `<div class="df-sec">
<h2 class="df-h"><span class="df-num">1</span>Balan&ccedil;o</h2>
<table class="dr df-tab">
${thead4}
<tbody>
${sec4('ATIVO')}
${sec4('Ativo n&atilde;o corrente')}
${r4('Ativos fixos tang&iacute;veis', n.aft, { ind: true, vAnt: a.aft })}
${r4('Ativos intang&iacute;veis', n.intang, { ind: true, vAnt: a.intang })}
${r4('Investimentos financeiros', n.invFin, { ind: true, vAnt: a.invFin })}
${sec4('Ativo corrente')}
${r4('Invent&aacute;rios', n.inv, { ind: true, vAnt: a.inv })}
${r4('Clientes', n.cli, { ind: true, vAnt: a.cli })}
${r4('Estado e outros entes p&uacute;blicos', n.eoepA, { ind: true, vAnt: a.eoepA })}
${r4('Outros ativos correntes', n.outrosA, { ind: true, vAnt: a.outrosA })}
${r4('Caixa e dep&oacute;sitos banc&aacute;rios', n.caixa, { ind: true, vAnt: a.caixa })}
${r4('Total do ativo', n.totalAtivo, { tot: true, vAnt: a.totalAtivo })}
${sec4('CAPITAL PR&Oacute;PRIO E PASSIVO')}
${sec4('Capital pr&oacute;prio')}
${r4('Capital realizado', n.cap, { ind: true, vAnt: a.cap })}
${r4('Reservas e resultados transitados', n.resRT, { ind: true, vAnt: a.resRT })}
${r4('Outras varia&ccedil;&otilde;es no capital pr&oacute;prio', n.outrasV, { ind: true, vAnt: a.outrasV })}
${r4('Resultado l&iacute;quido do per&iacute;odo', n.rl, { ind: true, vAnt: a.rl, extra: estTag(b.rlEstimado, n.rl) })}
${r4('Total do capital pr&oacute;prio', n.totalCP, { tot: true, vAnt: a.totalCP })}
${sec4('Passivo')}
${r4('Financiamentos obtidos', n.fin, { ind: true, vAnt: a.fin })}
${r4('Fornecedores', n.forn, { ind: true, vAnt: a.forn })}
${r4('Estado e outros entes p&uacute;blicos', n.eoepP, { ind: true, vAnt: a.eoepP })}
${r4('Outros passivos', n.outrosP, { ind: true, vAnt: a.outrosP })}
${provLinha}
${r4('Total do passivo', n.totalPass, { tot: true, vAnt: a.totalPass })}
${r4('Total do capital pr&oacute;prio e do passivo', n.totalCPPass, { tot: true, vAnt: a.totalCPPass })}
</tbody>
</table>
${avisoBalanco(b)}
<p class="df-nota">Balan&ccedil;o preenchido a partir da contabilidade (perfil do cliente / SAF-T)${b.temAnterior ? `; a coluna de ${c.anoAnt} vem dos saldos de abertura do SAF-T` : ''}; rubricas sem contrapartida permanecem com tra&ccedil;o.</p>
</div>`;

  // ── 2. Demonstração dos Resultados (todas as linhas de EBITDA → RL) ───────
  const drAvisos: string[] = [];
  if (imposto != null && liquido != null) {
    const esperado = d.rai - imposto;
    if (Math.abs(esperado - liquido) >= 0.005) {
      drAvisos.push(`<p class="df-aviso"><b>Resultado l&iacute;quido n&atilde;o fecha com o RAI</b> &mdash; resultado antes de impostos (${val(d.rai)}) menos imposto (${val(imposto)}) d&aacute; ${val(esperado)}, mas o resultado l&iacute;quido registado &eacute; ${val(liquido)}. Confirmar o imposto e o resultado l&iacute;quido.</p>`);
    }
  }
  const dr = `<div class="df-sec">
<h2 class="df-h"><span class="df-num">2</span>Demonstra&ccedil;&atilde;o dos Resultados por Naturezas</h2>
<table class="dr df-tab">
${thead4}
<tbody>
${r4('Vendas e servi&ccedil;os prestados', nz(d.vendas), { ind: true })}
${r4('Subs&iacute;dios &agrave; explora&ccedil;&atilde;o', nz(d.subsidios), { ind: true })}
${r4('Trabalhos para a pr&oacute;pria entidade', nz(d.trabProprios), { ind: true })}
${r4('Custo das mercadorias vendidas e das mat&eacute;rias consumidas', d.cmvCmc ? -d.cmvCmc : null, { ind: true })}
${r4('Fornecimentos e servi&ccedil;os externos', d.fse ? -d.fse : null, { ind: true })}
${r4('Gastos com o pessoal', d.pessoal ? -d.pessoal : null, { ind: true })}
${r4('Imparidade (perdas / revers&otilde;es)', d.imparidade ? -d.imparidade : null, { ind: true })}
${r4('Provis&otilde;es (aumentos / redu&ccedil;&otilde;es)', d.provisoes ? -d.provisoes : null, { ind: true })}
${r4('Outros rendimentos', nz(d.outrosRend), { ind: true })}
${r4('Outros gastos', d.outrosGastos ? -d.outrosGastos : null, { ind: true })}
${r4('Total resultado antes de deprecia&ccedil;&otilde;es, gastos de financiamento e impostos (EBITDA)', nz(d.ebitda), { tot: true })}
${r4('Gastos / revers&otilde;es de deprecia&ccedil;&atilde;o e de amortiza&ccedil;&atilde;o', d.deprec ? -d.deprec : null, { ind: true })}
${r4('Resultado operacional (antes de gastos de financiamento e impostos)', nz(d.operacional), { tot: true })}
${r4('Juros e rendimentos similares obtidos', nz(d.jurosObtidos), { ind: true })}
${r4('Juros e gastos similares suportados', d.jurosSuportados ? -d.jurosSuportados : null, { ind: true })}
${r4('Resultado antes de impostos', nz(d.rai), { tot: true, extra: (d as { raiManual?: boolean }).raiManual ? ' <span class="est">(RAI manual do Modelo 22)</span>' : '' })}
${r4('Imposto sobre o rendimento do per&iacute;odo', imposto != null ? -imposto : null, { ind: true, extra: estTag(impostoRes.estimado, imposto) })}
${r4('Resultado l&iacute;quido do per&iacute;odo', liquido, { tot: true, extra: estTag(rlRes.estimado, liquido) })}
</tbody>
</table>
${drAvisos.join('')}
<p class="df-nota">Resultados calculados a partir do Previs&atilde;o desta empresa; o imposto e o resultado l&iacute;quido usam a contabilidade quando existe.</p>
</div>`;

  // ── 3. Alterações no Capital Próprio (início → movimentos → fim = Balanço) ─
  const temAbertura = cv(c.contAb, 'capitalRealizado') != null
    || cv(c.contAb, 'reservasResultadosTransitados') != null
    || cv(c.contAb, 'outrasVariacoesCapital') != null;
  const capIni = temAbertura ? cv(c.contAb, 'capitalRealizado') : n.cap;
  const resIni = cv(c.contAb, 'reservasResultadosTransitados');
  const outIni = cv(c.contAb, 'outrasVariacoesCapital');
  const inicioConhecido = (capIni ?? 0) + (resIni ?? 0) + (outIni ?? 0);
  const outrasMov = n.totalCP != null
    ? Math.round((n.totalCP - inicioConhecido - (liquido ?? 0)) * 100) / 100 : null;
  const linhaOutrasMov = outrasMov != null && Math.abs(outrasMov) >= 0.005
    ? r3('Outras movimenta&ccedil;&otilde;es por detalhar (diferen&ccedil;a para o saldo de fecho)', outrasMov, { ind: true })
    : '';
  const dacp = `<div class="df-sec">
<h2 class="df-h"><span class="df-num">3</span>Altera&ccedil;&otilde;es no Capital Pr&oacute;prio</h2>
<table class="dr df-tab">
${thead3}
<tbody>
${sec3('Posi&ccedil;&atilde;o no in&iacute;cio do per&iacute;odo')}
${r3('Capital realizado no in&iacute;cio do per&iacute;odo', capIni, { ind: true })}
${r3('Reservas e resultados transitados no in&iacute;cio do per&iacute;odo', resIni, { ind: true })}
${r3('Outras varia&ccedil;&otilde;es no capital pr&oacute;prio no in&iacute;cio do per&iacute;odo', outIni, { ind: true })}
${sec3('Movimentos do per&iacute;odo')}
${r3('Resultado l&iacute;quido do per&iacute;odo', liquido, { ind: true, extra: estTag(rlRes.estimado, liquido) })}
${linhaOutrasMov}
${sec3('Posi&ccedil;&atilde;o no fim do per&iacute;odo')}
${r3('Capital realizado no fim do per&iacute;odo', n.cap, { ind: true })}
${r3('Reservas e resultados transitados no fim do per&iacute;odo', n.resRT, { ind: true })}
${r3('Outras varia&ccedil;&otilde;es no capital pr&oacute;prio no fim do per&iacute;odo', n.outrasV, { ind: true })}
${r3('Total do capital pr&oacute;prio no fim do per&iacute;odo', n.totalCP, { tot: true })}
</tbody>
</table>
<p class="df-nota">A posi&ccedil;&atilde;o inicial vem dos saldos de abertura do SAF-T (capital da ficha quando n&atilde;o h&aacute; abertura); o total do fim coincide com o Total do capital pr&oacute;prio do Balan&ccedil;o.</p>
</div>`;

  // ── 4. Fluxos de Caixa (método directo) + reconciliação ───────────────────
  const variacaoDf = fl.temFluxos ? fl.variacaoFluxos : null;
  let reconc = '';
  if (!fl.temFluxos) {
    const dif = fl.caixaFim != null && fl.caixaIni != null ? fl.caixaFim - fl.caixaIni : null;
    reconc = `Fluxos n&atilde;o dispon&iacute;veis (&mdash;): os fluxos por atividade n&atilde;o constam dos dados${dif != null ? `; a diferen&ccedil;a entre a caixa no fim (${val(fl.caixaFim)}) e no in&iacute;cio (${val(fl.caixaIni)}) &eacute; ${val(dif)}` : ''} &mdash; n&atilde;o foi poss&iacute;vel reconciliar a varia&ccedil;&atilde;o de caixa.`;
  } else if (fl.caixaFim == null || fl.caixaIni == null || fl.variacaoFluxos == null) {
    reconc = 'Caixa no in&iacute;cio ou no fim do per&iacute;odo indispon&iacute;vel &mdash; reconcilia&ccedil;&atilde;o n&atilde;o verificada.';
  } else {
    const esperada = fl.caixaIni + fl.variacaoFluxos;
    const difSaldos = fl.caixaFim - fl.caixaIni;
    if (Math.abs(esperada - fl.caixaFim) >= 0.005) {
      reconc = `Nota: a varia&ccedil;&atilde;o apurada (${val(fl.variacaoFluxos)}) n&atilde;o bate certo com a diferen&ccedil;a de saldos (${val(difSaldos)}) &mdash; h&aacute; movimentos por explicar nos dados.`;
    }
  }
  const fluxos = `<div class="df-sec">
<h2 class="df-h"><span class="df-num">4</span>Fluxos de Caixa</h2>
<table class="dr df-tab">
${thead3}
<tbody>
${sec3('Fluxos de caixa das atividades operacionais')}
${r3('Recebimentos de clientes', fl.receb, { ind: true })}
${r3('Pagamentos a fornecedores', fl.pagForn != null ? -fl.pagForn : null, { ind: true })}
${r3('Pagamentos ao pessoal', fl.pagPess != null ? -fl.pagPess : null, { ind: true })}
${r3('Caixa gerada pelas opera&ccedil;&otilde;es', fl.caixaOper, { ind: true })}
${r3('Imposto sobre o rendimento pago', fl.imposto != null ? -fl.imposto : null, { ind: true })}
${r3('Outros recebimentos/pagamentos operacionais', fl.outrosOp, { ind: true })}
${r3('Total fluxos de caixa das atividades operacionais', fl.totalOp, { tot: true })}
${sec3('Fluxos de caixa das atividades de investimento')}
${r3('Pagamentos respeitantes a ativos fixos tang&iacute;veis / intang&iacute;veis', fl.pagInv != null ? -fl.pagInv : null, { ind: true })}
${r3('Recebimentos provenientes de investimentos', fl.recInv, { ind: true })}
${r3('Total fluxos de caixa das atividades de investimento', fl.totalInv, { tot: true })}
${sec3('Fluxos de caixa das atividades de financiamento')}
${r3('Financiamentos obtidos', fl.finObt, { ind: true })}
${r3('Realiza&ccedil;&otilde;es de capital e cobertura de preju&iacute;zos', fl.realCap, { ind: true })}
${r3('Pagamentos: financiamentos, juros, dividendos', fl.pagFin != null ? -fl.pagFin : null, { ind: true })}
${r3('Total fluxos de caixa das atividades de financiamento', fl.totalFin, { tot: true })}
${r3('Varia&ccedil;&atilde;o de caixa e seus equivalentes', variacaoDf, { tot: true })}
${r3('Caixa e seus equivalentes no in&iacute;cio do per&iacute;odo', fl.caixaIni)}
${r3('Caixa e seus equivalentes no fim do per&iacute;odo', fl.caixaFim)}
</tbody>
</table>
${reconc ? `<p class="df-nota">${reconc}</p>` : ''}
<p class="df-nota">${fl.temFluxos
    ? 'Fluxos derivados automaticamente dos di&aacute;rios do SAF-T pelo m&eacute;todo directo (cada movimento de caixa classificado pela contrapartida) &mdash; reveja a classifica&ccedil;&atilde;o antes de entregar.'
    : 'A caixa no in&iacute;cio/fim vem da contabilidade (perfil do cliente); os fluxos por atividade n&atilde;o foram detalhados a partir do balancete.'}</p>
</div>`;

  // ── Notas finais + assinaturas (mantidas juntas na mesma página) ──────────
  const temEstimativa = (impostoRes.estimado && imposto != null) || (rlRes.estimado && liquido != null);
  const notaEstimativa = temEstimativa
    ? '<p class="df-nota"><b>Estimativas do Previs&atilde;o</b> &mdash; os valores assinalados com &laquo;(estimativa)&raquo; foram calculados pelo motor Previs&atilde;o e n&atilde;o constam da contabilidade fechada; confirmar no fecho.</p>'
    : '';
  const body = `<div class="WordSectionDF">${cabecalho(c, `Demonstra&ccedil;&otilde;es Financeiras &mdash; s&iacute;ntese em 31 de dezembro de ${c.ano}`)}
<p class="df-scope">S&iacute;ntese das quatro pe&ccedil;as (Balan&ccedil;o, Demonstra&ccedil;&atilde;o dos Resultados, Altera&ccedil;&otilde;es no Capital Pr&oacute;prio e Fluxos de Caixa). <b>N&atilde;o substitui as demonstra&ccedil;&otilde;es financeiras completas nem o Anexo</b> e n&atilde;o constitui dep&oacute;sito legal; cada pe&ccedil;a detalhada continua dispon&iacute;vel separadamente.</p>
${balanco}
${dr}
${dacp}
<div class="pgbreak"></div>
${fluxos}
<div class="df-fecho">
${notaEstimativa}
<p class="df-nota">Nota: esta s&iacute;ntese &eacute; informativa e n&atilde;o substitui as demonstra&ccedil;&otilde;es financeiras completas (Balan&ccedil;o, Demonstra&ccedil;&atilde;o dos Resultados, Altera&ccedil;&otilde;es no Capital Pr&oacute;prio e Fluxos de Caixa) nem o Anexo. Valores ausentes ficam assinalados e n&atilde;o s&atilde;o inventados.</p>
${assinaturas()}
</div>
${dfWordFooter(c)}</div>`;
  return wordShell(`Demonstracoes Financeiras Sintese ${c.ano}`, body, { extraCss: dfWordCss() });
}

// ─── Declaração de Responsabilidade Final de Exercício ───────────────────────

export type ModoDeclaracao = 'final' | 'rascunho';

export interface DeclaracaoGerente { nome: string; cargo?: string }

export interface DeclaracaoOpts {
  /** 'final' (por omissão) sai sem marca; 'rascunho' leva a marca «RASCUNHO». */
  modo?: ModoDeclaracao;
  /** Local da assinatura (por omissão, a localidade do escritório). */
  local?: string;
  /** Data da assinatura (por omissão, hoje). */
  data?: Date;
  /** Lista explícita de assinantes; omitida → lida da ficha societária. */
  gerentes?: DeclaracaoGerente[];
}

/** Linha em branco de campo por preencher (nunca pontilhados ………). */
const VAZIO = '______';

const normNome = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

function limparGerentes(lista: DeclaracaoGerente[]): DeclaracaoGerente[] {
  const out: DeclaracaoGerente[] = [];
  for (const g of lista) {
    const nome = String(g?.nome ?? '').trim().replace(/\s+/g, ' ');
    if (!nome) continue;
    if (out.some(x => normNome(x.nome) === normNome(nome))) continue;
    const cargo = String(g?.cargo ?? '').trim().replace(/\s+/g, ' ') || 'Gerente';
    out.push({ nome, cargo });
  }
  return out;
}

/**
 * Assinantes do bloco «A Gerência/Administração»: o gerente da ficha
 * societária (`gerenteNome`, aceita vários nomes separados por «;») mais os
 * gerentes/administradores adicionais de `societaria.gerentes`. Uma lista
 * explícita em `opts.gerentes` substitui a da ficha. Nunca inventa nomes nem
 * cargos: sem dados devolve lista vazia.
 */
export function gerentesDeclaracao(emp: EmpresaRecord, opts?: DeclaracaoGerente[]): DeclaracaoGerente[] {
  if (opts) return limparGerentes(opts);
  const soc = emp.profile?.societaria;
  const base: DeclaracaoGerente[] = String(soc?.gerenteNome ?? '')
    .split(/[;\n\r]+/)
    .map(n => n.trim())
    .filter(Boolean)
    .map(nome => ({ nome, cargo: 'Gerente' }));
  const extras = Array.isArray(soc?.gerentes) ? soc.gerentes : [];
  return limparGerentes([...base, ...extras]);
}

/** Campos obrigatórios em falta para emitir a declaração em versão final. */
export function pendenciasDeclaracao(emp: EmpresaRecord, office: OfficeSettings, opts: DeclaracaoOpts = {}): string[] {
  const c = ctx(emp, office);
  const out: string[] = [];
  const entidade = String(emp.nome || emp.profile?.nomeCliente || '').trim();
  if (!entidade) out.push('Nome da entidade');
  if (!c.nif) out.push('NIF/NIPC da entidade');
  if (!c.contabilista.trim()) out.push('Nome do contabilista certificado');
  if (!c.cedula.trim()) out.push('Cédula profissional do contabilista certificado');
  if (!String(opts.local ?? c.localEscritorio).trim()) out.push('Local da assinatura');
  if (opts.data !== undefined && (!(opts.data instanceof Date) || Number.isNaN(opts.data.getTime()))) {
    out.push('Data da assinatura');
  }
  if (gerentesDeclaracao(emp, opts.gerentes).length === 0) out.push('Gerente(s) / administrador(es) assinantes');
  return out;
}

/** Estilo próprio da declaração — preset P1 jurídico (A4, 25/30/25/30 mm),
 *  corpo 11 pt preto com hifenização, lista com travessão e pendente,
 *  assinaturas em bloco que nunca parte entre páginas. */
const estiloDeclaracao = () => `
  /* Declaração de Responsabilidade — texto do preset P1 (jurídico); a regra de
     página com margens 25/30/25/30 mm é a única do documento (ver wordShell). */
  .declaracao { font-family: Georgia, 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.42; color: #111111; }
  .declaracao p { font-family: Georgia, 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.42; color: #111111; margin: 0 0 6pt; text-align: justify; hyphens: auto; -webkit-hyphens: auto; orphans: 3; widows: 3; }
  .declaracao .marca-escritorio { margin: 0 0 6pt; }
  .declaracao .marca-escritorio b { font-family: Georgia, 'Times New Roman', Times, serif; font-size: 10.5pt !important; color: #111111 !important; letter-spacing: .2pt; }
  .declaracao p.rascunho { text-align: right; font-family: Arial, Helvetica, sans-serif; font-size: 10.5pt; font-weight: 700; letter-spacing: 1.2pt; color: #7a7a7a; margin: 0 0 2pt; }
  .declaracao h1.title { font-family: Georgia, 'Times New Roman', Times, serif; font-size: 15pt; font-weight: 700; line-height: 1.2; color: #111111; letter-spacing: .2pt; text-align: center; border: 0; border-bottom: 0.8pt solid ${C.blue}; padding-bottom: 4pt; margin: 0 0 10pt; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
  .declaracao p.lead { margin: 8pt 0 3pt; break-after: avoid; page-break-after: avoid; }
  .declaracao ul.afirmacoes { list-style: none; margin: 0 0 8pt; padding-left: 16pt; break-inside: auto; page-break-inside: auto; }
  .declaracao ul.afirmacoes li { margin: 0 0 3pt; padding-left: 0; text-indent: -16pt; font-family: Georgia, 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.42; color: #111111; text-align: justify; hyphens: auto; -webkit-hyphens: auto; break-inside: avoid; page-break-inside: avoid; }
  .declaracao .fecho { margin-top: 10pt; break-inside: avoid; page-break-inside: avoid; }
  .declaracao .fecho p.local-data { margin: 0 0 8pt; text-align: left; break-after: avoid; page-break-after: avoid; }
  .declaracao .fecho p.gerencia-titulo { margin: 0; text-align: left; break-after: avoid; page-break-after: avoid; }
  .declaracao table.assinantes { width: 100%; border-collapse: collapse; margin: 2pt 0 0; break-inside: avoid; page-break-inside: avoid; }
  .declaracao table.assinantes td { width: 50%; vertical-align: bottom; padding: 0 14pt 6pt 0; border: 0; }
  .declaracao .assinante { break-inside: avoid; page-break-inside: avoid; }
  .declaracao .assinante .espaco { height: 24mm; }
  .declaracao .assinante .linha { border-top: 0.9pt solid #111111; width: 100%; max-width: 72mm; }
  .declaracao .assinante .nome { padding-top: 3pt; font-size: 11pt; font-weight: 700; line-height: 1.25; color: #111111; }
  .declaracao .assinante .cargo { font-size: 10.5pt; line-height: 1.25; color: #333333; }
  .declaracao .ftr { margin-top: 16pt; padding-top: 4pt; border-top: 0.5pt solid #999999; color: #555555; font-family: Arial, Helvetica, sans-serif; font-size: 8pt; text-align: right; }
`;

export function buildDeclaracaoResponsabilidade(emp: EmpresaRecord, office: OfficeSettings, opts: DeclaracaoOpts = {}): string {
  const c = ctx(emp, office);
  const modo: ModoDeclaracao = opts.modo === 'rascunho' ? 'rascunho' : 'final';
  const entidadeBruta = String(emp.nome || emp.profile?.nomeCliente || '').trim();
  const cc = c.contabilista.trim();
  const cedula = c.cedula.trim();
  const entidade = entidadeBruta ? esc(entidadeBruta) : VAZIO;
  const nif = c.nif ? esc(c.nif) : VAZIO;
  const nomeCC = cc ? esc(cc) : VAZIO;
  const cedulaTxt = cedula ? esc(cedula) : VAZIO;
  const localBruto = String(opts.local ?? c.localEscritorio).trim();
  const localTxt = localBruto ? esc(localBruto) : `Local: ${VAZIO}`;
  const data = opts.data === undefined ? new Date() : opts.data;
  const dataValida = data instanceof Date && !Number.isNaN(data.getTime());
  const dataTxt = dataValida ? dataPorExtenso(data) : `Data: ${VAZIO}`;
  const gerentes = gerentesDeclaracao(emp, opts.gerentes);
  const marcaRascunho = modo === 'rascunho' ? '<p class="rascunho">RASCUNHO</p>' : '';

  // Um bloco por assinante (2 colunas); em falta, linha em branco rotulada.
  const celulas = gerentes.length
    ? gerentes.map(g => `<td><div class="assinante"><div class="espaco">&nbsp;</div><div class="linha"></div><div class="nome">${esc(g.nome)}</div><div class="cargo">${esc(g.cargo || 'Gerente')}</div></div></td>`)
    : [`<td><div class="assinante"><div class="espaco">&nbsp;</div><div class="linha"></div><div class="nome">${VAZIO}</div><div class="cargo">(nome e cargo)</div></div></td>`];
  const linhasAssin: string[] = [];
  for (let i = 0; i < celulas.length; i += 2) {
    const par = celulas.slice(i, i + 2);
    linhasAssin.push(`<tr>${par.join('')}${par.length === 1 ? '<td></td>' : ''}</tr>`);
  }
  const tabelaAssin = `<table class="assinantes"><tbody>${linhasAssin.join('')}</tbody></table>`;

  const body = `<div class="declaracao">
${marcaEscritorio(c)}${marcaRascunho}
<h1 class="title">Declara&ccedil;&atilde;o de responsabilidade de final de exerc&iacute;cio</h1>
<p>Nos termos do disposto no n.&ordm; 6 do Artigo 12.&ordm; do C&oacute;digo Deontol&oacute;gico dos Contabilistas Certificados, emite-se a presente declara&ccedil;&atilde;o a pedido do contabilista certificado ${nomeCC}, c&eacute;dula profissional n.&ordm; ${cedulaTxt}, a quem compete planificar, organizar, coordenar a execu&ccedil;&atilde;o da contabilidade e assumir a responsabilidade pela regularidade t&eacute;cnica, nas &aacute;reas contabil&iacute;stica e fiscal de ${entidade}, NIF/NIPC ${nif}, do exerc&iacute;cio fiscal de ${c.ano}.</p>
<p class="lead">Para o efeito, declara-se, como &eacute; nosso dever, que:</p>
<ul class="afirmacoes">
<li>&ndash; N&atilde;o foram omitidos documentos ou informa&ccedil;&otilde;es relevantes com efeitos na contabilidade e na verdade fiscal;</li>
<li>&ndash; N&atilde;o foram ocultados, omitidos, viciados ou destru&iacute;dos documentos de suporte contabil&iacute;stico ou sonegada informa&ccedil;&atilde;o que tenha influ&ecirc;ncia direta na situa&ccedil;&atilde;o contabil&iacute;stica e fiscal da entidade;</li>
<li>&ndash; Foram transmitidos todos os compromissos e todas as responsabilidades, reais ou contingentes que afetam a situa&ccedil;&atilde;o da empresa;</li>
<li>&ndash; A empresa n&atilde;o tem nenhum lit&iacute;gio ou conflito esperado com qualquer entidade para al&eacute;m dos divulgados nas demonstra&ccedil;&otilde;es financeiras;</li>
<li>&ndash; N&atilde;o existem acordos em quaisquer institui&ccedil;&otilde;es envolvendo compensa&ccedil;&otilde;es de saldos, restri&ccedil;&otilde;es de movimentos de dinheiro ou linhas de cr&eacute;dito, para al&eacute;m dos divulgados;</li>
<li>&ndash; As despesas n&atilde;o documentadas ter&atilde;o a correspondente penaliza&ccedil;&atilde;o fiscal;</li>
<li>&ndash; N&atilde;o existem irregularidades envolvendo os &oacute;rg&atilde;os sociais que possam ter efeito relevante nas demonstra&ccedil;&otilde;es financeiras;</li>
<li>&ndash; N&atilde;o temos projetos ou a&ccedil;&otilde;es em curso que possam afetar a continuidade das opera&ccedil;&otilde;es da empresa;</li>
<li>&ndash; Todas as situa&ccedil;&otilde;es que possam afetar as demonstra&ccedil;&otilde;es financeiras e fiscais foram comunicadas em devido tempo;</li>
<li>&ndash; Foram prestados todos os esclarecimentos solicitados pelo contabilista certificado.</li>
</ul>
<div class="fecho">
<p class="local-data">${localTxt}, ${dataTxt}</p>
<p class="gerencia-titulo"><strong>A Ger&ecirc;ncia/Administra&ccedil;&atilde;o</strong></p>
${tabelaAssin}
</div>
${rodape(c)}
</div>`;
  return wordShell(`Declaracao de Responsabilidade ${c.ano}`, body, { extraCss: estiloDeclaracao(), pageMargins: '2.5cm 3cm 2.5cm 3cm' });
}

export function buildActaAG(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const soc = emp.profile?.societaria;
  const socios = (soc?.socios ?? []).filter(s => !!s.nome?.trim());

  // Capital: contabilidade (SAF-T) primeiro, fallback à ficha societária.
  // Zero na contabilidade é o valor por omissão da ficha normalizada (sem SAF-T),
  // por isso só conta como capital realizado quando é > 0 — mesma regra do Balanço.
  const capitalContBruto = num(c.cont.capitalRealizado);
  const capitalCont = capitalContBruto != null && capitalContBruto > 0 ? capitalContBruto : null;
  const capitalFichaBruto = num(soc?.capitalSocial);
  const capitalFicha = capitalFichaBruto != null && capitalFichaBruto > 0 ? capitalFichaBruto : null;
  const capital = capitalCont ?? capitalFicha ?? 0;
  const temCapital = capital > 0;
  const divergenciaCapital = capitalCont != null && capitalFicha != null && Math.abs(capitalCont - capitalFicha) > 0.005;
  const somaPct = socios.reduce((s, x) => s + (typeof x.percentagem === 'number' && Number.isFinite(x.percentagem) ? x.percentagem : 0), 0);
  const pctFora = socios.length > 0 && Math.abs(somaPct - 100) > 0.01;

  const presidente = soc?.actaPresidente?.trim() || soc?.gerenteNome?.trim() || socios[0]?.nome?.trim() || '';
  const presidenteIsSocio = !!presidente && socios.some(s => s.nome.trim().toLowerCase() === presidente.toLowerCase());

  // Data e hora reais da AG — nunca inventar (sem campos → "por indicar").
  const dataExt = dataIsoPorExtenso(soc?.actaData);
  const horaExt = dataIsoPorExtenso(soc?.actaData) ? horaPorExtenso(soc?.actaHora) : null;

  // Local: sede/localidade DO CLIENTE, nunca a localidade do escritório.
  const localCliente = (emp.profile?.localidade || '').trim();

  // Resultado líquido: a contabilidade manda (0 é um número real, não ausência).
  const rlCont = num(c.cont.resultadoLiquido);
  const rlRes = rlCont != null ? { valor: rlCont, estimado: false } : resultadoLiquido(c);
  const rlValor = rlRes.valor;
  const rlEstimado = rlRes.estimado;
  const rlEur = rlValor != null ? `&euro; ${fmt(Math.abs(rlValor))}` : null;
  const rlNota = rlEstimado ? ' <span class="meta">(estimativa Previs&atilde;o &mdash; confirmar no fecho)</span>' : '';
  const rlDescricao = rlValor == null
    ? 'Resultado L&iacute;quido do Exerc&iacute;cio (valor por indicar)'
    : rlValor < 0
      ? `Resultado L&iacute;quido do Exerc&iacute;cio negativo (preju&iacute;zo) no valor de ${rlEur}`
      : `Resultado L&iacute;quido do Exerc&iacute;cio no valor de ${rlEur}`;
  const valorAplicar = rlEur ?? 'valor por indicar';

  const linhasSocios = socios.length
    ? socios.map(s => {
        const pct = typeof s.percentagem === 'number' && Number.isFinite(s.percentagem) ? s.percentagem : null;
        const valorNominal = pct != null && temCapital ? ` com valor nominal de &euro; ${fmt(capital * pct / 100)}` : '';
        const pctTxt = pct != null ? ` (${fmtPct(pct)}% do capital)` : '';
        return `<li>${esc(s.nome.trim())}; titular de quota social${valorNominal}${pctTxt}.</li>`;
      }).join('')
    : '<li>S&oacute;cios por indicar na ficha do cliente.</li>';

  const notas = [
    divergenciaCapital
      ? '<p class="nota">Capital conforme &agrave; contabilidade (SAF-T); a ficha indica um valor diferente &mdash; diverg&ecirc;ncia a confirmar.</p>'
      : '',
    pctFora
      ? `<p class="nota">As quotas dos s&oacute;cios somam ${fmtPct(somaPct)}% (devem somar 100%).</p>`
      : '',
  ].filter(Boolean).join('\n');

  const numeroAta = (soc?.actaNumero || '').trim();
  const tituloAta = numeroAta ? `ATA N.&ordm; ${esc(numeroAta)}` : 'ATA DA ASSEMBLEIA GERAL DE S&Oacute;CIOS';
  const subtituloAta = numeroAta ? '<div class="ata-sub">Ata da Assembleia Geral Ordin&aacute;ria</div>' : '';

  const linhaData = dataExt
    ? `Data e hora da realiza&ccedil;&atilde;o da AG de s&oacute;cios: ${dataExt}${horaExt ? `, pelas ${horaExt}` : ''}.`
    : 'Data de realiza&ccedil;&atilde;o da AG de s&oacute;cios: por indicar.';
  const linhaLocal = `Local da realiza&ccedil;&atilde;o da AG de s&oacute;cios: ${localCliente ? `${esc(localCliente)} &mdash; ` : ''}Sede Social da Entidade.`;

  const resultadoLine = `<p>${rlDescricao} do per&iacute;odo econ&oacute;mico ${c.ano}${rlNota}.</p>`;

  // Dispensa de convocatória — aceita também booleanos legados (true/false).
  const dispensaRaw = soc?.actaDispensaConvocatoria as unknown;
  const dispensa = dispensaRaw === true ? 'sim' : dispensaRaw === false ? 'nao' : (dispensaRaw === 'sim' || dispensaRaw === 'nao' ? dispensaRaw : '');
  let dispensaHtml = '';
  if (dispensa === 'sim') {
    dispensaHtml = '<p>Dispensa de formalidades pr&eacute;vias de convocat&oacute;ria: sim (art. 54.&ordm; CSC).</p>';
  } else if (dispensa === 'nao') {
    const dataConv = dataIsoPorExtenso(soc?.actaDataConvocatoria);
    dispensaHtml = `<p>Convocat&oacute;ria: convocada${dataConv ? ` em ${dataConv}` : ''} (art. 54.&ordm; CSC).</p>`;
  }

  // Votação: só afirma aprovação/rejeição quando o resultado foi escolhido.
  const votacaoRaw = soc?.actaVotacao;
  const votacao = votacaoRaw === 'unanimidade' || votacaoRaw === 'maioria' || votacaoRaw === 'rejeitada' ? votacaoRaw : '';
  // Aplicação do resultado: só menciona destino quando escolhido.
  const aplicacaoRaw = soc?.actaAplicacao;
  const aplicacao = aplicacaoRaw === 'resultados_transitados' || aplicacaoRaw === 'reservas_legais' || aplicacaoRaw === 'dividendos' || aplicacaoRaw === 'outra' ? aplicacaoRaw : '';
  const detalheAplicacao = (soc?.actaAplicacaoDetalhe || '').trim();
  let aplicacaoFrase = '';
  if (aplicacao === 'resultados_transitados') {
    aplicacaoFrase = `transferir o montante total do ${rlDescricao}, para a r&uacute;brica de Resultados Transitados (RT).`;
  } else if (aplicacao === 'reservas_legais') {
    aplicacaoFrase = `constituir/refor&ccedil;ar a Reserva Legal no montante de ${valorAplicar}.`;
  } else if (aplicacao === 'dividendos') {
    aplicacaoFrase = `distribuir dividendos no montante total de ${valorAplicar}.`;
  } else if (aplicacao === 'outra') {
    aplicacaoFrase = detalheAplicacao ? `${esc(detalheAplicacao.replace(/\.+$/, ''))}.` : 'aplica&ccedil;&atilde;o do resultado por indicar.';
  }

  // Cada título vai no mesmo bloco indivisível (.ata-bloco) que a sua lista:
  // «Deliberações:» nunca fica sozinho no fundo de uma página com a lista na
  // página seguinte.
  let deliberacoesHtml = '';
  if (!votacao) {
    deliberacoesHtml = '<div class="ata-bloco"><p><strong>Delibera&ccedil;&otilde;es:</strong> resultado da vota&ccedil;&atilde;o por indicar &mdash; as delibera&ccedil;&otilde;es s&atilde;o redigidas quando o resultado for escolhido.</p></div>';
  } else if (votacao === 'rejeitada') {
    deliberacoesHtml = `<div class="ata-bloco"><p><strong>Delibera&ccedil;&otilde;es (resultado da vota&ccedil;&atilde;o: rejeitadas):</strong></p>
<ol class="delib">
<li>A proposta foi rejeitada.</li>
<li>A proposta foi rejeitada.</li>
</ol></div>`;
  } else {
    const resultadoVot = votacao === 'unanimidade' ? 'aprovadas por unanimidade' : 'aprovadas por maioria';
    const item1 = `Aprovar o Relat&oacute;rio de Gest&atilde;o, as Contas e as Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano} apresentadas pelo Conselho de Ger&ecirc;ncia.`;
    const item2Base = `Aprovar a proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido do per&iacute;odo econ&oacute;mico ${c.ano}`;
    const item2 = aplicacaoFrase
      ? `${item2Base}, nos termos seguintes: ${aplicacaoFrase}`
      : `${item2Base}${rlEur ? ` (${rlEur})` : ''}.`;
    deliberacoesHtml = `<div class="ata-bloco"><p><strong>Delibera&ccedil;&otilde;es (resultado da vota&ccedil;&atilde;o: ${resultadoVot}):</strong></p>
<ol class="delib">
<li>${item1}</li>
<li>${item2}</li>
</ol></div>`;
  }

  // Presenças: só se afirma quando o utilizador o declarou.
  const presencasRaw = soc?.actaPresencas;
  const presencas = presencasRaw === 'todos_presentes' || presencasRaw === 'alguns_representados' || presencasRaw === 'lista_anexa' ? presencasRaw : '';
  const tituloAssinaturas = presencas === 'todos_presentes'
    ? 'Os S&oacute;cios presentes'
    : presencas === 'alguns_representados'
      ? 'Os S&oacute;cios presentes e representados'
      : presencas === 'lista_anexa'
        ? 'Os S&oacute;cios (lista de presen&ccedil;as em anexo)'
        : 'Os S&oacute;cios';
  const fechoPresencas = presencas === 'todos_presentes'
    ? 'Em sinal de plena concord&acirc;ncia, vai a presente ata ser assinada por todos os S&oacute;cios que nela estiveram presentes.'
    : presencas === 'alguns_representados'
      ? 'Em sinal de plena concord&acirc;ncia, vai a presente ata ser assinada pelos S&oacute;cios presentes e representados.'
      : presencas === 'lista_anexa'
        ? 'Em sinal de plena concord&acirc;ncia, vai a presente ata ser assinada pelos S&oacute;cios indicados na lista de presen&ccedil;as em anexo.'
        : 'Foi redigida a presente ata, que vai ser assinada pelos intervenientes.';

  // Fecho: local do cliente + a mesma data do corpo (nunca outra data).
  const localDataFecho = localCliente && dataExt
    ? `${esc(localCliente)}, ${dataExt}.`
    : localCliente
      ? `${esc(localCliente)}.`
      : dataExt
        ? `${dataExt}.`
        : 'Local e data: por indicar.';

  // Assinaturas: uma por sócio (nome + qualidade); presidente não sócio tem linha própria.
  const assinaturasLista: { nome: string; qualidade: string }[] = socios.map(s => ({
    nome: s.nome.trim(),
    qualidade: typeof s.percentagem === 'number' && Number.isFinite(s.percentagem)
      ? `S&oacute;cio &middot; ${fmtPct(s.percentagem)}%`
      : 'S&oacute;cio',
  }));
  if (presidente && !presidenteIsSocio) assinaturasLista.push({ nome: presidente, qualidade: 'Presidente da Mesa' });

  const celulaAssinatura = (a: { nome: string; qualidade: string }) =>
    `<td class="sig-c"><div class="sig-line"></div><div class="sig-nome">${esc(a.nome)}</div><div class="sig-qual">${a.qualidade}</div></td>`;
  let assinaturasHtml = '';
  if (assinaturasLista.length === 0) {
    assinaturasHtml = '<p class="ata-sem-assinaturas">Assinaturas: s&oacute;cios por indicar na ficha do cliente.</p>';
  } else if (assinaturasLista.length === 1) {
    assinaturasHtml = `<table class="sigs"><tr>${celulaAssinatura(assinaturasLista[0])}</tr></table>`;
  } else {
    const linhas: string[] = [];
    for (let i = 0; i < assinaturasLista.length; i += 2) {
      const a = assinaturasLista[i];
      const b = assinaturasLista[i + 1];
      linhas.push(`<tr>${celulaAssinatura(a)}${b ? celulaAssinatura(b) : '<td class="sig-c"></td>'}</tr>`);
    }
    assinaturasHtml = `<table class="sigs">${linhas.join('')}</table>`;
  }

  const body = `${marcaEscritorioActa(c)}
<h1 class="title">${tituloAta}</h1>
${subtituloAta}
<p>Reuni&atilde;o da Assembleia Geral de S&oacute;cios de <strong>${esc(c.nome)}</strong>${c.nif ? `, NIF ${esc(c.nif)}` : ''}, nos termos previstos no artigo 54.&ordm; do C&oacute;digo das Sociedades Comerciais (CSC).</p>
<p>${linhaData}<br>${linhaLocal}</p>
<p>Quotas de Capital Social subscritas e realizadas pelos S&oacute;cios:</p>
<ul class="socios">${linhasSocios}</ul>
<p>Totalidade do Capital Social subscrito e realizado pelos S&oacute;cios: ${temCapital ? `&euro; ${fmt(capital)}` : 'por indicar'}.<br>
Nome do S&oacute;cio que presidiu &agrave; AG de S&oacute;cios: ${presidente ? esc(presidente) : 'por indicar'}.</p>
${notas}
${resultadoLine}
${dispensaHtml}
<div class="ata-bloco"><p><strong>Ordem de trabalhos:</strong></p>
<ol class="ordem">
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o do Relat&oacute;rio de Gest&atilde;o, das Contas e das Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano};</li>
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o da proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido apurado no per&iacute;odo econ&oacute;mico ${c.ano}.</li>
</ol></div>
${deliberacoesHtml}
<div class="ata-fecho">
<p>E nada mais havendo a tratar, o Presidente da AG de S&oacute;cios deu por finda a presente reuni&atilde;o. Foi redigida esta ata, a qual traduz na &iacute;ntegra as incid&ecirc;ncias ocorridas na AG de S&oacute;cios. ${fechoPresencas}</p>
<p class="ata-local-data">${localDataFecho}</p>
<p class="ata-sigs-title"><strong>${tituloAssinaturas},</strong></p>
${assinaturasHtml}
</div>
${rodapeActa(c)}`;
  return wordShell(`Ata Assembleia Geral ${c.ano}`, body, { ata: true });
}

// ─── Registo de tipos de documento (alimenta o radio + o handler) ─────────────

export type DocTypeId = 'dr' | 'declaracao' | 'acta' | 'alteracoes' | 'fluxos' | 'balanco' | 'df';

export interface DocTypeDef {
  id: DocTypeId;
  label: string;
  descricao: string;
  /** 'completo' = preenchido dos dados da app; 'parcial' = identificação + alguns campos; 'modelo' = estrutura em branco. */
  fill: 'completo' | 'parcial' | 'modelo';
  /** Precisa de dados do Previsão para ficar útil. */
  precisaPrevisão: boolean;
  build: (emp: EmpresaRecord, office: OfficeSettings) => string;
  filename: (emp: EmpresaRecord) => string;
}

export const DOC_TYPES: DocTypeDef[] = [
  {
    id: 'dr', label: 'Demonstração dos Resultados por Naturezas',
    descricao: 'Preenchida com os valores do Previsão e da contabilidade (SAF-T); origem dos dados assinalada.',
    fill: 'completo', precisaPrevisão: true,
    build: buildDemonstracaoResultados,
    filename: (e) => `Demonstracao_Resultados_${slug(e.nome || '')}`,
  },
  {
    id: 'declaracao', label: 'Declaração de Responsabilidade Final de Exercício',
    descricao: 'Contabilista, entidade, NIF e ano preenchidos. (Código Deontológico dos CC)',
    fill: 'completo', precisaPrevisão: false,
    build: buildDeclaracaoResponsabilidade,
    filename: (e) => `Declaracao_Responsabilidade_${slug(e.nome || '')}`,
  },
  {
    id: 'acta', label: 'Ata de Assembleia Geral de Sócios',
    descricao: 'Sócios, capital e dados da AG (data, n.º, hora, dispensa, votação e aplicação do resultado) preenchidos a partir da ficha do cliente. Campos em falta saem por indicar.',
    fill: 'completo', precisaPrevisão: false,
    build: buildActaAG,
    filename: (e) => `Ata_Assembleia_Geral_${slug(e.nome || '')}`,
  },
  {
    id: 'alteracoes', label: 'Demonstração das Alterações no Capital Próprio',
    descricao: 'Capital, reservas e resultado preenchidos; movimentos do período para completar.',
    fill: 'parcial', precisaPrevisão: false,
    build: buildAlteracoesCapitalProprio,
    filename: (e) => `Alteracoes_Capital_Proprio_${slug(e.nome || '')}`,
  },
  {
    id: 'fluxos', label: 'Demonstração de Fluxos de Caixa',
    descricao: 'Preenchida com os movimentos de caixa do SAF-T (método direto) ou editada no perfil.',
    fill: 'completo', precisaPrevisão: false,
    build: buildFluxosCaixa,
    filename: (e) => `Fluxos_Caixa_${slug(e.nome || '')}`,
  },
  {
    id: 'balanco', label: 'Balanço',
    descricao: 'Preenchido a partir da contabilidade (perfil/SAF-T); coluna do ano anterior com os saldos de abertura.',
    fill: 'parcial', precisaPrevisão: false,
    build: buildBalanco,
    filename: (e) => `Balanco_${slug(e.nome || '')}`,
  },
  {
    id: 'df', label: 'Demonstrações Financeiras — Síntese',
    descricao: 'Visão consolidada de Balanço, Resultados, Capital Próprio e Fluxos em várias páginas; não substitui as demonstrações financeiras completas nem o Anexo. Peças detalhadas disponíveis separadamente.',
    fill: 'parcial', precisaPrevisão: true,
    build: buildDemonstracoesFinanceiras,
    filename: (e) => `Demonstracoes_Financeiras_${slug(e.nome || '')}`,
  },
];

// ─── Estado de preenchimento real (badge dinâmico) ────────────────────────────

/** Há dados contabilísticos no Previsão desta empresa? Inclui o RAI manual (c701_rai). */
export function hasPrevisãoData(emp: EmpresaRecord): boolean {
  const s = (emp.previsa ?? {}) as Record<string, unknown>;
  return Object.entries(s).some(([k, v]) =>
    (k.startsWith('rai_') || k === 'volumeNegocios' || k === 'c701_rai') && typeof v === 'number' && v !== 0,
  );
}

/**
 * Estado de preenchimento REAL de um documento para uma empresa concreta —
 * o `fill` estático do DOC_TYPES descreve o melhor caso (com todos os dados);
 * aqui verificamos os dados que o builder de facto usa e devolvemos o estado
 * honesto. Sem isto, o badge dizia "Preenchido" mesmo com o documento a sair
 * em branco (Previsão vazio, ficha societária por preencher, etc.).
 */
/** Campos canónicos dos fluxos de caixa (método direto) derivados dos diários
 *  do SAF-T. `fcSubsidiosJurosInvestimento` é adicional/opcional (campo novo):
 *  fica de fora da contagem de completude para não invalidar perfis legados
 *  que já tenham as 10 chaves. */
const FC_KEYS: (keyof ContabilidadeData)[] = [
  'fcRecebimentosClientes', 'fcPagamentosFornecedores', 'fcPagamentosPessoal',
  'fcImpostoRendimento', 'fcOutrosOperacionais', 'fcPagamentosInvestimento',
  'fcRecebimentosInvestimento', 'fcFinanciamentosObtidos', 'fcPagamentosFinanciamento',
  'fcRealizacoesCapital',
];

/** Número de contabilidade presente (inclui 0 explícito); ausente/NaN → null. */
function cvNum(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): number | null {
  const v = cont[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function fillStatusFor(id: DocTypeId, emp: EmpresaRecord, office: OfficeSettings): 'completo' | 'parcial' | 'modelo' {
  const soc = emp.profile?.societaria;
  const cont = (emp.profile?.contabilidade ?? {}) as Partial<ContabilidadeData>;
  const temSocios = (soc?.socios ?? []).some(s => !!s.nome?.trim());
  const temCapital = (soc?.capitalSocial ?? 0) > 0;
  // O builder das Alterações no CP usa capital da contabilidade (capitalRealizado,
  // ex. importado do SAF-T) com fallback à ficha societária — o badge espelha isso.
  const temCapitalCP = cvNum(cont, 'capitalRealizado') !== null || temCapital;
  const temIdent = !!((emp.nome || emp.profile?.nomeCliente) && (emp.nif || emp.profile?.nif));
  const temCC = !!(office.tipo === 'sociedade' ? (office.contabilistaResponsavel || office.nome) : office.nome);
  const previsa = hasPrevisãoData(emp);
  // Fluxos: zeros explícitos contam como rubrica conhecida (o SAF-T grava as 10).
  const nFc = FC_KEYS.filter(kk => cvNum(cont, kk) !== null).length;
  const temFluxosOpcional = cvNum(cont, 'fcSubsidiosJurosInvestimento') !== null;
  const temCaixa = cvNum(cont, 'caixaDepositos') !== null || cvNum(cont, 'caixaInicio') !== null;
  const temBalanco = (['ativoFixoTangivel', 'clientes', 'caixaDepositos', 'capitalRealizado', 'fornecedores', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
    .some(kk => cvPreenchido(cont, kk));
  switch (id) {
    case 'dr': {
      // completo só com rubricas REAIS (drContabil ou Previsão carimbada pelo
      // SAF-T) e imposto + resultado líquido reais; parcial com estimativa ou
      // só contabilidade; modelo quando não há dados nenhuns.
      const c = ctx(emp, office);
      const ano = anoAtualDR(c);
      const imp = impostoPeriodo(c);
      const rl = resultadoLiquido(c);
      const rubricasReais = ano.fonte === 'drContabil' || ano.fonte === 'saft';
      const impostoReal = imp.valor != null && !imp.estimado;
      const rlReal = rl.valor != null && !rl.estimado;
      if (rubricasReais && impostoReal && rlReal) return 'completo';
      const temDados = ano.temRubricas || ano.rai.valor != null || imp.valor != null || rl.valor != null;
      return temDados ? 'parcial' : 'modelo';
    }
    case 'declaracao': {
      // O badge espelha o que o builder precisa mesmo: sem localidade, gerente
      // ou cédula o documento NÃO está completo (não pode dizer "Preenchido").
      if (pendenciasDeclaracao(emp, office).length === 0) return 'completo';
      const temAlgo = temIdent || temCC || !!office.cedulaProfissional?.trim()
        || !!soc?.gerenteNome?.trim() || !!(soc?.gerentes ?? []).some(g => g.nome?.trim());
      return temAlgo ? 'parcial' : 'modelo';
    }
    case 'acta': {
      // Ata só está "completa" quando os dados da AG estão todos definidos:
      // sócios + capital + data + número + hora + votação + aplicação + dispensa.
      const dispensaRaw = soc?.actaDispensaConvocatoria as unknown;
      const dispensa = dispensaRaw === true ? 'sim' : dispensaRaw === false ? 'nao' : dispensaRaw;
      const temDispensa = dispensa === 'sim' || dispensa === 'nao';
      const temData = dataIsoPorExtenso(soc?.actaData) != null;
      const temHora = horaPorExtenso(soc?.actaHora) != null;
      const temNumero = !!(soc?.actaNumero || '').trim();
      const vot = soc?.actaVotacao;
      const temVotacao = vot === 'unanimidade' || vot === 'maioria' || vot === 'rejeitada';
      const apl = soc?.actaAplicacao;
      const temAplicacao = apl === 'resultados_transitados' || apl === 'reservas_legais' || apl === 'dividendos'
        || (apl === 'outra' && !!(soc?.actaAplicacaoDetalhe || '').trim());
      const temCapitalAta = temCapitalCP; // contabilidade (SAF-T) primeiro, fallback à ficha
      const completo = temSocios && temCapitalAta && temData && temNumero && temHora && temVotacao && temAplicacao && temDispensa;
      if (completo) return 'completo';
      const algum = temSocios || temCapitalAta || temData || temNumero || temHora || temVotacao || temAplicacao || temDispensa;
      return algum ? 'parcial' : 'modelo';
    }
    case 'alteracoes':
      return temCapitalCP ? 'parcial' : 'modelo';
    case 'fluxos':
      // "Preenchido" só com todas as rubricas canónicas conhecidas (zeros
      // explícitos incluídos). Faltando alguma, o documento é parcial e di-lo.
      return nFc === FC_KEYS.length ? 'completo'
        : (nFc > 0 || temFluxosOpcional || temCaixa) ? 'parcial' : 'modelo';
    case 'balanco': {
      const nBal = (['ativoFixoTangivel', 'ativoIntangivel', 'investimentosFinanceiros', 'inventarios',
        'clientes', 'estadoOutrosAtivo', 'outrosAtivosCorrentes', 'caixaDepositos', 'capitalRealizado',
        'reservasResultadosTransitados', 'outrasVariacoesCapital', 'financiamentosObtidos', 'provisoes', 'fornecedores',
        'estadoOutrosPassivo', 'outrosPassivos', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
        .filter(kk => cvPreenchido(cont, kk)).length;
      return nBal >= 6 ? 'completo' : nBal > 0 ? 'parcial' : 'modelo';
    }
    case 'df': {
      const base = previsa && temBalanco && nFc >= 3 ? 'completo' : (previsa || temBalanco) ? 'parcial' : 'modelo';
      if (base !== 'completo') return base;
      // Com estimativas do Previsão (resultado líquido ou imposto sem valor real
      // na contabilidade) o documento nunca é dado como "completo".
      const c = ctx(emp, office);
      if (impostoPeriodo(c).estimado || resultadoLiquido(c).estimado) return 'parcial';
      return base;
    }
    default:
      // Inalcançável com o union atual; protege contra um DocTypeId novo
      // adicionado sem atualizar este switch.
      return 'modelo';
  }
}

// ─── Download (.doc) ──────────────────────────────────────────────────────────

/**
 * Versão do documento para pré-visualização editável dentro de um iframe: o
 * `<body>` fica `contenteditable` para o utilizador corrigir qualquer texto
 * antes de descarregar. A classe `editing` adiciona a margem A4 só no ecrã.
 */
export function makeEditableHtml(html: string): string {
  return html.replace(
    '<body>',
    '<body class="editing" contenteditable="true" spellcheck="false">',
  );
}

/**
 * Reconstrói o HTML final (para download/Word) a partir do documento já editado
 * dentro do iframe, removendo os atributos de edição e a classe de ecrã.
 */
export function serializeEditedDoc(doc: Document): string {
  const root = doc.documentElement.cloneNode(true) as HTMLElement;
  root.querySelectorAll('[contenteditable]').forEach(el => el.removeAttribute('contenteditable'));
  root.querySelectorAll('[spellcheck]').forEach(el => el.removeAttribute('spellcheck'));
  const body = root.querySelector('body');
  if (body) body.classList.remove('editing');
  return '<html lang="pt-PT" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">'
    + root.innerHTML + '</html>';
}

/** Embrulha o HTML como .doc e dispara o download. BOM + charset garantem acentos. */
export function downloadAsWord(html: string, filename: string): void {
  const blob = new Blob(['﻿', html], { type: 'application/msword;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.doc') ? filename : `${filename}.doc`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
