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
import { impostoEstimado } from './previsaCalc';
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

/** Valor com sinal contabilístico: negativo entre parêntesis; 0/indef. → vazio. */
function val(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) return '';
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
}

/** Traço para campo por preencher (mantém a linha visível no documento). */
const DASH = '<span class="dash">&#8212;&#8212;&#8212;&#8212;&#8212;&#8212;&#8212;</span>';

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

/** Valor de contabilidade: número (mesmo 0 explícito) → formatado; ausente → null (traço). */
function cv(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): number | null {
  const v = cont[key];
  return typeof v === 'number' && Number.isFinite(v) && v !== 0 ? v : null;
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

/** Data de hoje por extenso ("5 de junho de 2026") — data de emissão dos documentos. */
function hojePorExtenso(): string {
  const d = new Date();
  return `${d.getDate()} de ${MESES_PT[d.getMonth()]} de ${d.getFullYear()}`;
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
  return { valor: impostoEstimado(c.prev) ?? 0, estimado: true };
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

const construirEstilo = () => `
  /* A4 retrato com margens de relatório (18/14 mm no ficheiro Word).
     Esta regra de página serve o .doc e o ecrã; na impressão HTML o Paged.js
     assume a página (margens + rodapé + «Página X de Y» em todas as folhas). */
  @page { size: 21cm 29.7cm; margin: 1.8cm 1.4cm; mso-page-orientation: portrait; }
  * { box-sizing: border-box; }
  html { background: ${C.white}; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 10pt; line-height: 1.32; color: ${C.dark}; margin: 0; background: ${C.white}; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .hdr { display: table; width: 100%; margin-bottom: 3pt; }
  .hdr .l { display: table-cell; text-align: left; font-weight: bold; color: ${C.dark}; font-size: 11pt; letter-spacing: .2pt; }
  .hdr .r { display: table-cell; text-align: right; font-weight: normal; color: ${C.medium}; font-size: 8.6pt; letter-spacing: .5pt; }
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

let C: PaletaPdf = BASE;
let COR_ATUAL: string = C.blue;
function wordShell(title: string, body: string): string {
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<meta name="ProgId" content="Word.Document">
<title>${esc(title)}</title>
<style>${construirEstilo()}</style>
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
  return `<div style="margin:0 0 7pt">${logo}<b style="color:${C.dark};font-size:9.5pt">${esc(nomeMarcaDocumento(c.office))}</b></div>`;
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
<table class="doc-control"><tr><td><b>Exerc&iacute;cio</b> ${c.ano}</td><td><b>Moeda</b> EUR</td><td><b>Emiss&atilde;o</b> ${new Intl.DateTimeFormat('pt-PT').format(new Date())}</td><td class="ctrl-ult"><b>Vers&atilde;o</b> 1</td></tr></table>`;
}

function rodape(c: Ctx): string {
  const escritorio = nomeMarcaDocumento(c.office);
  const contacto = [c.office.email, c.office.telefone, c.localEscritorio].filter(Boolean).map(esc).join(' · ');
  return `<div class="ftr">${esc(escritorio)}${contacto ? ` · ${contacto}` : ''}</div>`;
}

function assinaturas(): string {
  return `<div class="sigs"><div class="c"><div class="line">(Ger&ecirc;ncia)</div></div><div class="c"><div class="line">(Contabilista Certificado)</div></div></div>`;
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

export function buildFluxosCaixa(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const k = c.cont;
  // Fluxos pelo método directo, derivados dos diários do SAF-T (classificação
  // por contrapartida dos movimentos de caixa). Convenção: saídas em negativo.
  const receb    = cv(k, 'fcRecebimentosClientes');
  const pagForn  = cv(k, 'fcPagamentosFornecedores');
  const pagPess  = cv(k, 'fcPagamentosPessoal');
  const imposto  = cv(k, 'fcImpostoRendimento');     // positivo = pago
  const outrosOp = cv(k, 'fcOutrosOperacionais');    // líquido (positivo = recebido)
  const pagInv   = cv(k, 'fcPagamentosInvestimento');
  const recInv   = cv(k, 'fcRecebimentosInvestimento');
  const finObt   = cv(k, 'fcFinanciamentosObtidos');
  const pagFin   = cv(k, 'fcPagamentosFinanciamento');
  const realCap  = cv(k, 'fcRealizacoesCapital');
  const temFluxos = [receb, pagForn, pagPess, imposto, outrosOp, pagInv, recInv, finObt, pagFin, realCap].some(v => v != null);
  const z = (v: number | null) => v ?? 0;
  const caixaOper = temFluxos ? z(receb) - z(pagForn) - z(pagPess) : null;
  const totalOp   = caixaOper != null ? caixaOper - z(imposto) + z(outrosOp) : null;
  const totalInv  = temFluxos ? z(recInv) - z(pagInv) : null;
  const totalFin  = temFluxos ? z(finObt) + z(realCap) - z(pagFin) : null;
  // Linha de atividade: valor quando existe, traço quando não (mantém a linha).
  const r = (label: string, v: number | null = null, ind = true) =>
    `<tr><td class="${ind ? 'ind' : ''}">${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : (temFluxos ? '' : DASH)}</td></tr>`;
  // Linha com valor (ou traço se desconhecido) — totais e caixa início/fim/variação.
  const rv = (label: string, v: number | null, tot = false) =>
    `<tr class="${tot ? 'tot' : ''}"><td>${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : DASH}</td></tr>`;
  const sec = (label: string) => `<tr class="tot"><td colspan="3" class="sec">${label}</td></tr>`;
  const caixaFim = cv(c.cont, 'caixaDepositos');
  const caixaIni = cv(c.cont, 'caixaInicio');
  const variacao = caixaFim != null && caixaIni != null ? caixaFim - caixaIni
                 : (totalOp != null ? totalOp + z(totalInv) + z(totalFin) : null);
  const body = `${cabecalho(c, `Fluxos de Caixa de 1 de janeiro de ${c.ano} a 31 de dezembro de ${c.ano}`)}
${barras([
  { label: 'Atividades operacionais', valor: totalOp },
  { label: 'Atividades de investimento', valor: totalInv },
  { label: 'Atividades de financiamento', valor: totalFin },
])}
<table class="dr">
<tr><th style="text-align:left;width:59%">Rubrica</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:32%">${c.ano}</th></tr>
${sec('Fluxos de caixa das atividades operacionais')}
${r('Recebimentos de clientes', receb)}
${r('Pagamentos a fornecedores', pagForn != null ? -pagForn : null)}
${r('Pagamentos ao pessoal', pagPess != null ? -pagPess : null)}
${r('Caixa gerada pelas opera&ccedil;&otilde;es', caixaOper)}
${r('Pagamento/recebimento do imposto sobre o rendimento', imposto != null ? -imposto : null)}
${r('Outros recebimentos/pagamentos', outrosOp)}
${rv('Total fluxos de caixa das atividades operacionais', totalOp, true)}
${sec('Fluxos de caixa das atividades de investimento')}
${r('Pagamentos respeitantes a ativos fixos tang&iacute;veis / intang&iacute;veis', pagInv != null ? -pagInv : null)}
${r('Recebimentos provenientes de investimentos', recInv)}
${r('Subs&iacute;dios ao investimento / juros e rendimentos')}
${rv('Total fluxos de caixa das atividades de investimento', totalInv, true)}
${sec('Fluxos de caixa das atividades de financiamento')}
${r('Financiamentos obtidos', finObt)}
${r('Realiza&ccedil;&otilde;es de capital e cobertura de preju&iacute;zos', realCap)}
${r('Pagamentos: financiamentos, juros, dividendos', pagFin != null ? -pagFin : null)}
${rv('Total fluxos de caixa das atividades de financiamento', totalFin, true)}
${rv('Varia&ccedil;&atilde;o de caixa e seus equivalentes', variacao, true)}
${rv('Caixa e seus equivalentes no in&iacute;cio do per&iacute;odo', caixaIni)}
${rv('Caixa e seus equivalentes no fim do per&iacute;odo', caixaFim)}
</table>
<p class="meta">${temFluxos
    ? 'Nota: fluxos derivados automaticamente dos di&aacute;rios do SAF-T pelo m&eacute;todo directo (cada movimento de caixa classificado pela contrapartida) &mdash; reveja a classifica&ccedil;&atilde;o antes de entregar.'
    : 'Nota: a caixa no in&iacute;cio/fim vem da contabilidade (perfil do cliente); os fluxos por atividade s&atilde;o detalhados a partir do balancete.'}</p>
${assinaturas()}
${rodape(c)}`;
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

/** Corpo do Balanço — partilhado pelo documento próprio e pelo pacote DF. */
function buildBalancoBody(c: Ctx, comQuebra = true): string {
  // Preenchido a partir da contabilidade (perfil); totais calculados.
  const k = c.cont;
  const z = (v: number | null) => v ?? 0;
  const aft = cv(k, 'ativoFixoTangivel'), intang = cv(k, 'ativoIntangivel'), invFin = cv(k, 'investimentosFinanceiros');
  const inv = cv(k, 'inventarios'), cli = cv(k, 'clientes'), eoepA = cv(k, 'estadoOutrosAtivo'),
        outrosA = cv(k, 'outrosAtivosCorrentes'), caixa = cv(k, 'caixaDepositos');
  const cap = cv(k, 'capitalRealizado'), resRT = cv(k, 'reservasResultadosTransitados'), outrasV = cv(k, 'outrasVariacoesCapital');
  const rlResB = resultadoLiquido(c);
  const rl = rlResB.valor;
  const rlNotaB = rlResB.estimado ? ' <span class="meta">(estimativa Previsão)</span>' : '';
  const fin = cv(k, 'financiamentosObtidos'), forn = cv(k, 'fornecedores'), eoepP = cv(k, 'estadoOutrosPassivo'), outrosP = cv(k, 'outrosPassivos');
  const anyAsset = [aft, intang, invFin, inv, cli, eoepA, outrosA, caixa].some(x => x != null);
  const anyCP = [cap, resRT, rl, outrasV].some(x => x != null);
  const anyPass = [fin, forn, eoepP, outrosP].some(x => x != null);
  const totalAtivo = anyAsset ? [aft, intang, invFin, inv, cli, eoepA, outrosA, caixa].reduce((s, x) => s + z(x), 0) : null;
  const totalCP = anyCP ? [cap, resRT, rl, outrasV].reduce((s, x) => s + z(x), 0) : null;
  const totalPass = anyPass ? [fin, forn, eoepP, outrosP].reduce((s, x) => s + z(x), 0) : null;
  const totalCPPass = (totalCP != null || totalPass != null) ? z(totalCP) + z(totalPass) : null;
  // Coluna do ano anterior: saldos de ABERTURA do SAF-T (= fecho do ano anterior).
  const a = c.contAb;
  const aftA = cv(a, 'ativoFixoTangivel'), intangA = cv(a, 'ativoIntangivel'), invFinA = cv(a, 'investimentosFinanceiros');
  const invA = cv(a, 'inventarios'), cliA = cv(a, 'clientes'), eoepAA = cv(a, 'estadoOutrosAtivo'),
        outrosAA = cv(a, 'outrosAtivosCorrentes'), caixaA = cv(a, 'caixaDepositos');
  const capA = cv(a, 'capitalRealizado'), resRTA = cv(a, 'reservasResultadosTransitados'),
        outrasVA = cv(a, 'outrasVariacoesCapital'), rlA = cv(a, 'resultadoLiquido');
  const finA = cv(a, 'financiamentosObtidos'), fornA = cv(a, 'fornecedores'), eoepPA = cv(a, 'estadoOutrosPassivo'), outrosPA = cv(a, 'outrosPassivos');
  const anyAssetA = [aftA, intangA, invFinA, invA, cliA, eoepAA, outrosAA, caixaA].some(x => x != null);
  const anyCPA = [capA, resRTA, rlA, outrasVA].some(x => x != null);
  const anyPassA = [finA, fornA, eoepPA, outrosPA].some(x => x != null);
  const totalAtivoA = anyAssetA ? [aftA, intangA, invFinA, invA, cliA, eoepAA, outrosAA, caixaA].reduce((s, x) => s + z(x), 0) : null;
  const totalCPA = anyCPA ? [capA, resRTA, rlA, outrasVA].reduce((s, x) => s + z(x), 0) : null;
  const totalPassA = anyPassA ? [finA, fornA, eoepPA, outrosPA].reduce((s, x) => s + z(x), 0) : null;
  const totalCPPassA = (totalCPA != null || totalPassA != null) ? z(totalCPA) + z(totalPassA) : null;
  const brow = (label: string, v: number | null, tot = false, vAnt: number | null = null) =>
    `<tr class="${tot ? 'tot' : ''}"><td class="${tot ? '' : 'ind'}">${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : (tot ? '' : DASH)}</td><td class="num">${vAnt != null ? val(vAnt) : ''}</td></tr>`;
  const bsec = (label: string) => `<tr class="tot"><td colspan="4" class="sec">${label}</td></tr>`;
  return `<div class="${comQuebra ? 'pgbreak' : ''}">${cabecalho(c, `Balan&ccedil;o em 31 de dezembro de ${c.ano}`)}
<table class="dr">
<tr><th style="text-align:left;width:52%">Rubricas</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:19.5%">${c.ano}</th><th class="num" style="width:19.5%">${c.anoAnt}</th></tr>
${bsec('ATIVO')}
${bsec('Ativo n&atilde;o corrente')}
${brow('Ativos fixos tang&iacute;veis', aft, false, aftA)}
${brow('Ativos intang&iacute;veis', intang, false, intangA)}
${brow('Investimentos financeiros', invFin, false, invFinA)}
${bsec('Ativo corrente')}
${brow('Invent&aacute;rios', inv, false, invA)}
${brow('Clientes', cli, false, cliA)}
${brow('Estado e outros entes p&uacute;blicos', eoepA, false, eoepAA)}
${brow('Outros ativos correntes', outrosA, false, outrosAA)}
${brow('Caixa e dep&oacute;sitos banc&aacute;rios', caixa, false, caixaA)}
${brow('Total do ativo', totalAtivo, true, totalAtivoA)}
${bsec('CAPITAL PR&Oacute;PRIO E PASSIVO')}
${bsec('Capital pr&oacute;prio')}
${brow('Capital realizado', cap, false, capA)}
${brow('Reservas e resultados transitados', resRT, false, resRTA)}
${brow('Outras varia&ccedil;&otilde;es no capital pr&oacute;prio', outrasV, false, outrasVA)}
${brow('Resultado l&iacute;quido do per&iacute;odo' + rlNotaB, rl, false, rlA)}
${brow('Total do capital pr&oacute;prio', totalCP, true, totalCPA)}
${bsec('Passivo')}
${brow('Financiamentos obtidos', fin, false, finA)}
${brow('Fornecedores', forn, false, fornA)}
${brow('Estado e outros entes p&uacute;blicos', eoepP, false, eoepPA)}
${brow('Outros passivos', outrosP, false, outrosPA)}
${brow('Total do passivo', totalPass, true, totalPassA)}
${brow('Total do capital pr&oacute;prio e do passivo', totalCPPass, true, totalCPPassA)}
</table>
<p class="meta">Nota: Balan&ccedil;o preenchido a partir da contabilidade (perfil do cliente / SAF-T)${anyAssetA || anyCPA || anyPassA ? `; a coluna de ${c.anoAnt} vem dos saldos de abertura do SAF-T` : ''}; rubricas sem contrapartida no SAF-T permanecem em branco.</p>
${rodape(c)}</div>`;
}

/** Balanço como documento único (também incluído no pacote DF). */
export function buildBalanco(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  return wordShell(`Balanco ${c.ano}`, buildBalancoBody(c, false));
}

export function buildDemonstracoesFinanceiras(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const k = c.cont;
  const d = drLinhas(c.prev);
  const imposto = impostoPeriodo(c).valor;
  const liquido = resultadoLiquido(c).valor;

  const totalAtivo = ['ativoFixoTangivel', 'ativoIntangivel', 'investimentosFinanceiros', 'inventarios',
    'clientes', 'estadoOutrosAtivo', 'outrosAtivosCorrentes', 'caixaDepositos']
    .reduce((sum, key) => sum + (cv(k, key as keyof ContabilidadeData) ?? 0), 0);
  const totalPassivo = ['financiamentosObtidos', 'fornecedores', 'estadoOutrosPassivo', 'outrosPassivos']
    .reduce((sum, key) => sum + (cv(k, key as keyof ContabilidadeData) ?? 0), 0);
  const totalCP = ['capitalRealizado', 'reservasResultadosTransitados', 'outrasVariacoesCapital']
    .reduce((sum, key) => sum + (cv(k, key as keyof ContabilidadeData) ?? 0), liquido ?? 0);

  const receb = cv(k, 'fcRecebimentosClientes') ?? 0;
  const pagForn = cv(k, 'fcPagamentosFornecedores') ?? 0;
  const pagPess = cv(k, 'fcPagamentosPessoal') ?? 0;
  const impostoPago = cv(k, 'fcImpostoRendimento') ?? 0;
  const outrosOp = cv(k, 'fcOutrosOperacionais') ?? 0;
  const pagInv = cv(k, 'fcPagamentosInvestimento') ?? 0;
  const recInv = cv(k, 'fcRecebimentosInvestimento') ?? 0;
  const finObt = cv(k, 'fcFinanciamentosObtidos') ?? 0;
  const pagFin = cv(k, 'fcPagamentosFinanciamento') ?? 0;
  const realCap = cv(k, 'fcRealizacoesCapital') ?? 0;
  const fluxoOp = receb - pagForn - pagPess - impostoPago + outrosOp;
  const fluxoInv = recInv - pagInv;
  const fluxoFin = finObt + realCap - pagFin;
  const variacaoCaixa = fluxoOp + fluxoInv + fluxoFin;
  const caixaFim = cv(k, 'caixaDepositos');

  const row = (peca: string, indicador: string, value: number | null) =>
    `<tr><td>${peca}</td><td>${indicador}</td><td class="num">${value != null ? val(value) : DASH}</td></tr>`;
  const section = (label: string) => `<tr class="tot"><td colspan="3" class="sec">${label}</td></tr>`;
  const body = `${cabecalho(c, `Demonstra&ccedil;&otilde;es Financeiras &mdash; s&iacute;ntese em 31 de dezembro de ${c.ano}`)}
<div class="meta" style="margin:0 0 8pt">Vis&atilde;o consolidada das quatro pe&ccedil;as. Cada demonstra&ccedil;&atilde;o detalhada continua dispon&iacute;vel separadamente, tamb&eacute;m numa p&aacute;gina A4.</div>
<table class="dr compact">
<tr><th style="text-align:left">Pe&ccedil;a</th><th style="text-align:left">Indicador</th><th class="num">${c.ano}</th></tr>
${section('Balan&ccedil;o')}
${row('Ativo', 'Ativos fixos tang&iacute;veis', cv(k, 'ativoFixoTangivel'))}
${row('Ativo', 'Ativos intang&iacute;veis', cv(k, 'ativoIntangivel'))}
${row('Ativo', 'Investimentos financeiros', cv(k, 'investimentosFinanceiros'))}
${row('Ativo', 'Invent&aacute;rios', cv(k, 'inventarios'))}
${row('Ativo', 'Clientes', cv(k, 'clientes'))}
${row('Ativo', 'Estado e outros entes p&uacute;blicos (ativo)', cv(k, 'estadoOutrosAtivo'))}
${row('Ativo', 'Outros ativos correntes', cv(k, 'outrosAtivosCorrentes'))}
${row('Ativo', 'Caixa e dep&oacute;sitos', cv(k, 'caixaDepositos'))}
${row('Balan&ccedil;o', 'Total do ativo', totalAtivo || null)}
${row('Capital pr&oacute;prio', 'Capital realizado', cv(k, 'capitalRealizado'))}
${row('Capital pr&oacute;prio', 'Reservas e resultados transitados', cv(k, 'reservasResultadosTransitados'))}
${row('Capital pr&oacute;prio', 'Resultado l&iacute;quido do per&iacute;odo', liquido)}
${row('Balan&ccedil;o', 'Total do capital pr&oacute;prio', totalCP || null)}
${row('Passivo', 'Financiamentos obtidos', cv(k, 'financiamentosObtidos'))}
${row('Passivo', 'Fornecedores', cv(k, 'fornecedores'))}
${row('Passivo', 'Estado e outros entes p&uacute;blicos', cv(k, 'estadoOutrosPassivo'))}
${row('Passivo', 'Outros passivos', cv(k, 'outrosPassivos'))}
${row('Balan&ccedil;o', 'Total do passivo', totalPassivo || null)}
${section('Demonstra&ccedil;&atilde;o dos Resultados')}
${row('Resultados', 'Vendas e servi&ccedil;os prestados', d.vendas || null)}
${row('Resultados', 'Subs&iacute;dios &agrave; explora&ccedil;&atilde;o', d.subsidios || null)}
${row('Resultados', 'Custo das mercadorias vendidas e mat&eacute;rias consumidas', d.cmvCmc ? -d.cmvCmc : null)}
${row('Resultados', 'Fornecimentos e servi&ccedil;os externos', d.fse ? -d.fse : null)}
${row('Resultados', 'Gastos com o pessoal', d.pessoal ? -d.pessoal : null)}
${row('Resultados', 'Resultado antes de deprecia&ccedil;&otilde;es e impostos (EBITDA)', d.ebitda || null)}
${row('Resultados', 'Deprecia&ccedil;&otilde;es e amortiza&ccedil;&otilde;es', d.deprec ? -d.deprec : null)}
${row('Resultados', 'Resultado operacional', d.operacional || null)}
${row('Resultados', 'Resultado antes de impostos', d.rai || null)}
${row('Resultados', 'Imposto sobre o rendimento', imposto != null ? -imposto : null)}
${row('Resultados', 'Resultado l&iacute;quido do per&iacute;odo', liquido)}
${section('Altera&ccedil;&otilde;es no Capital Pr&oacute;prio')}
${row('Capital pr&oacute;prio', 'Capital realizado no in&iacute;cio do per&iacute;odo', cv(c.contAb, 'capitalRealizado'))}
${row('Capital pr&oacute;prio', 'Reservas no in&iacute;cio do per&iacute;odo', cv(c.contAb, 'reservasResultadosTransitados'))}
${row('Capital pr&oacute;prio', 'Outras varia&ccedil;&otilde;es no in&iacute;cio do per&iacute;odo', cv(c.contAb, 'outrasVariacoesCapital'))}
${row('Capital pr&oacute;prio', 'Resultado l&iacute;quido do per&iacute;odo', liquido)}
${row('Capital pr&oacute;prio', 'Total do capital pr&oacute;prio', totalCP || null)}
${section('Fluxos de Caixa')}
${row('Fluxos', 'Recebimentos de clientes', receb || null)}
${row('Fluxos', 'Pagamentos a fornecedores', pagForn ? -pagForn : null)}
${row('Fluxos', 'Pagamentos ao pessoal', pagPess ? -pagPess : null)}
${row('Fluxos', 'Imposto sobre o rendimento pago', impostoPago ? -impostoPago : null)}
${row('Fluxos', 'Outros recebimentos/pagamentos operacionais', outrosOp || null)}
${row('Fluxos', 'Atividades operacionais', fluxoOp)}
${row('Fluxos', 'Pagamentos de investimento', pagInv ? -pagInv : null)}
${row('Fluxos', 'Recebimentos de investimento', recInv || null)}
${row('Fluxos', 'Atividades de investimento', fluxoInv)}
${row('Fluxos', 'Financiamentos obtidos', finObt || null)}
${row('Fluxos', 'Realiza&ccedil;&otilde;es de capital', realCap || null)}
${row('Fluxos', 'Pagamentos de financiamento', pagFin ? -pagFin : null)}
${row('Fluxos', 'Atividades de financiamento', fluxoFin)}
${row('Fluxos', 'Varia&ccedil;&atilde;o de caixa', variacaoCaixa)}
${row('Fluxos', 'Caixa no fim do per&iacute;odo', caixaFim)}
${(() => {
  const caixaIni = cv(c.contAb, 'caixaDepositos');
  if (caixaFim == null || caixaIni == null) return '';
  const esperada = caixaIni + variacaoCaixa;
  if (Math.abs(esperada - caixaFim) < 0.005) return '';
  return `<tr><td colspan="3" class="meta">Nota: a varia&ccedil;&atilde;o apurada (${val(variacaoCaixa)}) não bate certo com a diferen&ccedil;a de saldos (${val(caixaFim - caixaIni)}) — há movimentos por explicar nos dados.</td></tr>`;
})()}
</table>
<p class="meta">Nota: a s&iacute;ntese usa os mesmos dados das pe&ccedil;as detalhadas. Valores ausentes ficam assinalados e n&atilde;o s&atilde;o inventados.</p>
${assinaturas()}
${rodape(c)}`;
  return wordShell(`Demonstracoes Financeiras Sintese ${c.ano}`, body);
}

export function buildDeclaracaoResponsabilidade(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const nomeCC = c.contabilista ? esc(c.contabilista) : FILL;
  const cedula = c.cedula ? esc(c.cedula) : FILL;
  const entidade = c.nome ? esc(c.nome) : FILL;
  const nif = c.nif ? esc(c.nif) : FILL;
  const local = c.localEscritorio ? esc(c.localEscritorio) : FILL;
  const body = `${marcaEscritorio(c)}
<p style="text-align:right;color:${C.medium};font-size:8.5pt">(PROPOSTA)</p>
<h1 class="title" style="text-align:center;border:0;color:${C.dark}">DECLARA&Ccedil;&Atilde;O DE RESPONSABILIDADE FINAL DE EXERC&Iacute;CIO</h1>
<p>Nos termos do disposto no n.&ordm; 6 do Artigo 12.&ordm; do C&oacute;digo Deontol&oacute;gico dos Contabilistas Certificados, emite-se a presente declara&ccedil;&atilde;o a pedido do contabilista certificado ${nomeCC}, c&eacute;dula profissional n.&ordm; ${cedula}, a quem compete planificar, organizar, coordenar a execu&ccedil;&atilde;o da contabilidade e assumir a responsabilidade pela regularidade t&eacute;cnica, nas &aacute;reas contabil&iacute;stica e fiscal de ${entidade} (entidade), NIF/NIPC ${nif}, do exerc&iacute;cio fiscal de ${c.ano}.</p>
<p>Para o efeito, declara-se como &eacute; nosso dever que:</p>
<p>N&atilde;o foram omitidos quaisquer documentos ou informa&ccedil;&otilde;es relevantes com efeitos na contabilidade e na verdade fiscal, designadamente:</p>
<ul>
<li>N&atilde;o foram ocultados, omitidos, viciados ou destru&iacute;dos documentos de suporte contabil&iacute;stico ou sonegada informa&ccedil;&atilde;o que tenha influ&ecirc;ncia direta na situa&ccedil;&atilde;o contabil&iacute;stica e fiscal da entidade;</li>
<li>Foram transmitidos todos os compromissos e todas as responsabilidades, reais ou contingentes que afetam a situa&ccedil;&atilde;o da empresa;</li>
<li>A empresa n&atilde;o tem nenhum lit&iacute;gio ou conflito esperado com qualquer entidade para al&eacute;m dos divulgados nas demonstra&ccedil;&otilde;es financeiras;</li>
<li>N&atilde;o existem acordos em quaisquer institui&ccedil;&otilde;es envolvendo compensa&ccedil;&otilde;es de saldos, restri&ccedil;&otilde;es de movimentos de dinheiro ou linhas de cr&eacute;dito, para al&eacute;m dos divulgados;</li>
<li>As despesas n&atilde;o documentadas ter&atilde;o a correspondente penaliza&ccedil;&atilde;o fiscal;</li>
<li>N&atilde;o existem irregularidades envolvendo os &oacute;rg&atilde;os sociais que possam ter efeito relevante nas demonstra&ccedil;&otilde;es financeiras;</li>
<li>N&atilde;o temos projetos ou a&ccedil;&otilde;es em curso que possam afetar a continuidade das opera&ccedil;&otilde;es da empresa;</li>
<li>Todas as situa&ccedil;&otilde;es que possam afetar as demonstra&ccedil;&otilde;es financeiras e fiscais foram comunicadas em devido tempo;</li>
<li>Foram prestados todos os esclarecimentos solicitados pelo contabilista certificado.</li>
</ul>
<p style="margin-top:20pt">${local}, ${hojePorExtenso()}</p>
<p style="margin-top:24pt"><strong>A Ger&ecirc;ncia/Administra&ccedil;&atilde;o</strong><br>${gerenciaNomes(emp)}</p>
${rodape(c)}`;
  return wordShell(`Declaracao de Responsabilidade ${c.ano}`, body);
}

function gerenciaNomes(emp: EmpresaRecord): string {
  const soc = emp.profile?.societaria;
  if (soc?.gerenteNome && soc.gerenteNome.trim()) return esc(soc.gerenteNome) + ' (gerente)';
  return `${FILL} (nomes e cargos)`;
}

export function buildActaAG(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const soc = emp.profile?.societaria;
  const capital = soc?.capitalSocial ?? 0;
  const socios = (soc?.socios ?? []).filter(s => s.nome?.trim() || s.percentagem);
  const presidente = soc?.gerenteNome?.trim() || (socios[0]?.nome?.trim() ?? '');
  const quota = (pct: number) => capital > 0 && pct ? `&euro; ${fmt(capital * pct / 100)}` : DASH;
  // Data da AG de aprovação de contas: por defeito o prazo legal (até 3 meses
  // após o fecho — art. 65.º-A CSC), i.e. 31 de março do ano seguinte. Editável.
  const dataAG = `31 de mar&ccedil;o de ${c.ano + 1}`;
  // Resultado líquido a aplicar: contabilidade (818) ou estimativa do Previsão.
  const { valor: rlValor, estimado: rlEstimado } = resultadoLiquido(c);
  const rlTxt = rlValor != null ? `&euro; ${fmt(rlValor)}${rlEstimado ? ' <span class="meta">(estimativa Previsão &mdash; confirmar no fecho)</span>' : ''}` : DASH;
  const linhasSocios = socios.length
    ? socios.map(s => `<li>${s.nome?.trim() ? esc(s.nome) : FILL}; titular de quota social com valor nominal de ${quota(s.percentagem)}${s.percentagem ? ` (${fmt(s.percentagem)}% do capital)` : ''}.</li>`).join('')
    : `<li>${FILL}; titular de quota social com valor nominal de ${DASH}.</li>`;
  const body = `${marcaEscritorio(c)}
<h1 class="title" style="text-align:center;border:0;color:${C.dark}">ATA N.&ordm; ${FILL}</h1>
<p>Reuni&atilde;o da Assembleia Geral de S&oacute;cios de <strong>${esc(c.nome)}</strong>${c.nif ? `, NIF ${esc(c.nif)}` : ''}, nos termos previstos no artigo 54.&ordm; do C&oacute;digo das Sociedades Comerciais (CSC).</p>
<p>Data e hora da realiza&ccedil;&atilde;o da AG de s&oacute;cios: ${dataAG}, pelas ${FILL}.<br>
Local da realiza&ccedil;&atilde;o da AG de s&oacute;cios: ${c.localEscritorio ? esc(c.localEscritorio) + ' &mdash; ' : ''}Sede Social da Entidade.</p>
<p>Quotas de Capital Social subscritas e realizadas pelos S&oacute;cios:</p>
<ul>${linhasSocios}</ul>
<p>Totalidade do Capital Social subscrito e realizado pelos S&oacute;cios: ${capital > 0 ? `&euro; ${fmt(capital)}` : DASH}.<br>
Nome do S&oacute;cio que presidiu &agrave; AG de S&oacute;cios: ${presidente ? esc(presidente) : FILL}.</p>
<p>Dispensa de formalidades pr&eacute;vias de convocat&oacute;ria (art. 54.&ordm; CSC): ${FILL}.<br>
Ordem de trabalhos:</p>
<ul>
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o do Relat&oacute;rio de Gest&atilde;o, das Contas e das Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano};</li>
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o da proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido apurado no per&iacute;odo econ&oacute;mico ${c.ano}.</li>
</ul>
<p><strong>Delibera&ccedil;&otilde;es (resultado da vota&ccedil;&atilde;o: ${FILL}):</strong></p>
<ul>
<li>Aprovar o Relat&oacute;rio de Gest&atilde;o, as Contas e as Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano} apresentadas pelo Conselho de Ger&ecirc;ncia.</li>
<li>Aprovar a proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido apurado no per&iacute;odo econ&oacute;mico ${c.ano}, nos termos seguintes: transferir o montante total de Resultado L&iacute;quido do Exerc&iacute;cio, no valor de ${rlTxt}, para a r&uacute;brica de Resultados Transitados (RT).</li>
</ul>
<p>E nada mais havendo a tratar, o Presidente da AG de S&oacute;cios deu por finda a presente reuni&atilde;o. Foi redigida esta ata, a qual traduz na &iacute;ntegra as incid&ecirc;ncias ocorridas na AG de S&oacute;cios. Em sinal de plena concord&acirc;ncia, vai a presente ata ser assinada por todos os S&oacute;cios que nela estiveram presentes.</p>
<p style="margin-top:18pt">${c.localEscritorio ? esc(c.localEscritorio) + ', ' : ''}${dataAG}.</p>
<p style="margin-top:18pt"><strong>Os S&oacute;cios presentes,</strong></p>
${(socios.length ? socios : [{ nome: '' }, { nome: '' }]).map(s => `<p style="margin-top:22pt">_______________________________<br>${s.nome?.trim() ? esc(s.nome) : ''}</p>`).join('')}
${rodape(c)}`;
  return wordShell(`Ata Assembleia Geral ${c.ano}`, body);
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
    descricao: 'Sócios, capital social e gerente preenchidos a partir da ficha do cliente.',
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
    descricao: 'Preenchida com os movimentos de caixa do SAF-T (método directo).',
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
    descricao: 'Visão consolidada de Balanço, Resultados, Capital Próprio e Fluxos numa página; peças detalhadas disponíveis separadamente.',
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
/** Campos dos fluxos de caixa (método directo) derivados dos diários do SAF-T. */
const FC_KEYS: (keyof ContabilidadeData)[] = [
  'fcRecebimentosClientes', 'fcPagamentosFornecedores', 'fcPagamentosPessoal',
  'fcImpostoRendimento', 'fcOutrosOperacionais', 'fcPagamentosInvestimento',
  'fcRecebimentosInvestimento', 'fcFinanciamentosObtidos', 'fcPagamentosFinanciamento',
  'fcRealizacoesCapital',
];

export function fillStatusFor(id: DocTypeId, emp: EmpresaRecord, office: OfficeSettings): 'completo' | 'parcial' | 'modelo' {
  const soc = emp.profile?.societaria;
  const cont = (emp.profile?.contabilidade ?? {}) as Partial<ContabilidadeData>;
  const temSocios = !!(soc?.socios ?? []).filter(s => s.nome?.trim() || s.percentagem).length;
  const temCapital = (soc?.capitalSocial ?? 0) > 0;
  // O builder das Alterações no CP usa capital da contabilidade (capitalRealizado,
  // ex. importado do SAF-T) com fallback à ficha societária — o badge espelha isso.
  const temCapitalCP = cv(cont, 'capitalRealizado') !== null || temCapital;
  const temGerente = !!soc?.gerenteNome?.trim();
  const temIdent = !!((emp.nome || emp.profile?.nomeCliente) && (emp.nif || emp.profile?.nif));
  const temCC = !!(office.tipo === 'sociedade' ? (office.contabilistaResponsavel || office.nome) : office.nome);
  const previsa = hasPrevisãoData(emp);
  const nFc = FC_KEYS.filter(kk => cv(cont, kk) !== null).length;
  const temCaixa = cv(cont, 'caixaDepositos') !== null || cv(cont, 'caixaInicio') !== null;
  const temBalanco = (['ativoFixoTangivel', 'clientes', 'caixaDepositos', 'capitalRealizado', 'fornecedores', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
    .some(kk => cv(cont, kk) !== null);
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
    case 'declaracao':
      return temCC && !!office.cedulaProfissional && temIdent ? 'completo' : (temIdent || temCC) ? 'parcial' : 'modelo';
    case 'acta':
      return temSocios && temCapital && temGerente ? 'completo' : (temSocios || temCapital) ? 'parcial' : 'modelo';
    case 'alteracoes':
      return temCapitalCP ? 'parcial' : 'modelo';
    case 'fluxos':
      // Derivados dos diários do SAF-T: com 3+ rubricas de fluxos o documento
      // sai utilizável; só caixa início/fim ou poucas rubricas → parcial.
      return nFc >= 3 ? 'completo' : (nFc > 0 || temCaixa) ? 'parcial' : 'modelo';
    case 'balanco': {
      const nBal = (['ativoFixoTangivel', 'ativoIntangivel', 'investimentosFinanceiros', 'inventarios',
        'clientes', 'estadoOutrosAtivo', 'outrosAtivosCorrentes', 'caixaDepositos', 'capitalRealizado',
        'reservasResultadosTransitados', 'outrasVariacoesCapital', 'financiamentosObtidos', 'fornecedores',
        'estadoOutrosPassivo', 'outrosPassivos', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
        .filter(kk => cv(cont, kk) !== null).length;
      return nBal >= 6 ? 'completo' : nBal > 0 ? 'parcial' : 'modelo';
    }
    case 'df':
      return previsa && temBalanco && nFc >= 3 ? 'completo' : (previsa || temBalanco) ? 'parcial' : 'modelo';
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
  return '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">'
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
