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
import type { ContabilidadeData } from '../ClientProfile';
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

/** Valor com sinal contabilístico: negativo entre parêntesis; 0/indef. → vazio. */
function val(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n) || n === 0) return '';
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

/** Valor de contabilidade: número (mesmo 0 explícito) → formatado; ausente → null (traço). */
function cv(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): number | null {
  const v = cont[key];
  return typeof v === 'number' && Number.isFinite(v) && v !== 0 ? v : null;
}

/** Número finito (incluindo 0) ou null. Usado na Ata, onde 0 é um valor real. */
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Há dados de contabilidade reais? O perfil por omissão é um bloco de zeros
 * com `saftImportado:false` (profileDefaults) — isso significa «sem dados».
 * Com SAF-T importado ou pelo menos um valor preenchido, os zeros passam a
 * ser zeros reais (0,00) e não «sem dados».
 */
function temDadosContab(cont: Partial<ContabilidadeData>): boolean {
  if (cont.saftImportado === true) return true;
  return Object.values(cont).some(v => typeof v === 'number' && Number.isFinite(v) && v !== 0);
}

/** Valor de contabilidade que preserva zeros reais: ausente → null; 0 real → 0. */
function valorContab(cont: Partial<ContabilidadeData>, key: keyof ContabilidadeData): number | null {
  const v = cont[key];
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  if (v === 0 && !temDadosContab(cont)) return null;
  return v;
}

/** Formata um valor do Balanço: 0 real → «0,00»; negativo → «(…)»; ausente → ''. */
function valNum(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '';
  return n < 0 ? `(${fmt(-n)})` : fmt(n);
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

/** Converte uma data de <input type="date"> (AAAA-MM-DD) em Date local. */
export function dataIsoParaDate(iso: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? '').trim());
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime()) || d.getMonth() !== Number(m[2]) - 1 || d.getDate() !== Number(m[3])) return undefined;
  return d;
}

/**
 * Imposto sobre o rendimento do período: o valor REAL da contabilidade (conta
 * 812 do SAF-T / perfil) quando existe; senão a ESTIMATIVA do motor Previsão
 * (IRC liquidado + tributações autónomas) calculada dos dados desta empresa.
 * Devolve também a origem, para o documento assinalar estimativas.
 */
function impostoPeriodo(c: Ctx): { valor: number | null; estimado: boolean } {
  // Zero real (ex.: conta 812 sem imposto) conta como valor; ausente → estimar.
  const real = valorContab(c.cont, 'impostoRendimento');
  if (real != null) return { valor: real, estimado: false };
  // Previsão: se há rendimentos/gastos mas o utilizador não ligou «calcular
  // RAI» nem indicou um RAI manual (c701), o motor tem de usar o RAI calculado
  // (o mesmo que a DR mostra) — senão assumia RAI = 0 e imposto = 0.
  const raiManual = !c.prev.useRaiCalc && Number.isFinite(c.prev.c701_rai) && c.prev.c701_rai !== 0;
  const est = impostoEstimado(raiManual || c.prev.useRaiCalc ? c.prev : { ...c.prev, useRaiCalc: true });
  if (est == null) return { valor: null, estimado: false };
  return { valor: est, estimado: true };
}

/** Resultado líquido do período: contabilidade (818) ou RAI − imposto (estimado). */
function resultadoLiquido(c: Ctx): { valor: number | null; estimado: boolean } {
  const real = valorContab(c.cont, 'resultadoLiquido');
  if (real != null) return { valor: real, estimado: false };
  // Só há estimativa se o Previsão tiver dados de rendimentos/gastos ou RAI manual.
  const temPrev = totalRendimentosClasse7(c.prev) !== 0
    || totalGastosClasse6(c.prev) !== 0
    || (Number.isFinite(c.prev.c701_rai) && c.prev.c701_rai !== 0);
  if (!temPrev) return { valor: null, estimado: false };
  const { valor: imposto } = impostoPeriodo(c);
  const rai = drLinhas(c.prev).rai;
  if (imposto != null && Number.isFinite(rai)) return { valor: rai - imposto, estimado: true };
  return { valor: null, estimado: false };
}

// ─── Demonstração de Resultados por Naturezas (a partir do Previsão) ───────────

function drLinhas(p: PreviSaState) {
  const vendas = p.rai_711 + p.rai_712 + p.rai_72;
  const subsidios = p.rai_75;
  const trabProprios = p.rai_74;
  const cmvCmc = p.rai_cmv + p.rai_cmc;
  const fse = p.rai_62;
  const pessoal = p.rai_63;
  const imparidade = p.rai_65;
  const provisoes = p.rai_67;
  const outrosRend = p.rai_76 + p.rai_77 + p.rai_78;
  const outrosGastos = p.rai_66 + p.rai_68;
  const ebitda = vendas + subsidios + trabProprios + outrosRend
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

const construirEstilo = (pageMargins = '2.2cm 2.2cm 2.5cm 2.2cm') => `
  /* A4 com as margens do preset P2 (relatório e contas): 22 / 25 / 22 / 22 mm
     (a declaração usa o P1 jurídico: 25 / 30 / 25 / 30 mm).
     Esta regra de página serve o .doc Word e o ecrã; na impressão HTML o Paged.js
     assume a paginação (margens + rodapé «Página X de Y» em todas as páginas). */
  @page { size: 21cm 29.7cm; margin: ${pageMargins}; mso-page-orientation: portrait; }
  * { box-sizing: border-box; }
  html { background: ${C.white}; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.4; color: ${C.dark}; margin: 0; background: ${C.white}; }
  .hdr { display: table; width: 100%; margin-bottom: 4pt; }
  .hdr .l { display: table-cell; text-align: left; font-weight: bold; color: ${C.dark}; font-size: 11pt; letter-spacing: .2pt; }
  .hdr .r { display: table-cell; text-align: right; font-weight: normal; color: ${C.medium}; font-size: 8.5pt; letter-spacing: .5pt; }
  .office-meta { color: ${C.medium}; font-size: 8.5pt; margin: 0 0 6pt; }
  .doc-control { display: flex; justify-content: space-between; gap: 8pt; margin: 0 0 8pt; padding: 3.5pt 6pt; background: ${C.light}; border: 0.5pt solid ${C.line}; color: ${C.medium}; font-size: 8.5pt; break-inside: avoid; page-break-inside: avoid; }
  .doc-control b { color: ${C.dark}; }
  .aviso { margin: 0 0 8pt; padding: 5pt 8pt; background: #FFF8E6; border-left: 2pt solid #B7791F; color: #5A4300; font-size: 8.6pt; line-height: 1.35; break-inside: avoid; page-break-inside: avoid; }
  .aviso b { color: #5A4300; }
  /* Balanço: 28 linhas + aviso + notas + assinaturas têm de caber numa folha A4
     (preset P2). Compacção cirúrgica só neste documento. */
  .doc-balanco .em-euros { margin-bottom: 5pt; }
  .doc-balanco .doc-control { margin-bottom: 6pt; }
  .doc-balanco .aviso { margin-bottom: 6pt; padding: 4pt 8pt; }
  .doc-balanco table.dr td, .doc-balanco table.dr th { padding: 1.2pt 4pt; }
  .doc-balanco .meta { margin: 5pt 0 0; font-size: 8.5pt; line-height: 1.35; }
  .doc-balanco .sigs { margin-top: 8pt; }
  .doc-balanco .sigs .c { padding-top: 12pt; }
  h1.title { font-family: Georgia, 'Times New Roman', serif; font-weight: 700; color: ${C.dark}; font-size: 18pt; line-height: 1.15; margin: 4pt 0 3pt; padding-bottom: 5pt; border-bottom: 0.8pt solid ${C.blue}; break-after: avoid; page-break-after: avoid; break-inside: avoid; }
  .em-euros { text-align: right; color: ${C.blue}; font-size: 9pt; font-weight: bold; margin: 2pt 0 8pt; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5pt; margin: 0 0 9pt; break-inside: avoid; page-break-inside: avoid; }
  .kpi { border-top: 1pt solid ${C.blue}; padding: 5pt 2pt 4pt; }
  .kpi small { display: block; color: ${C.medium}; font-size: 8pt; text-transform: uppercase; letter-spacing: .4pt; }
  .kpi strong { display: block; font-family: Georgia, 'Times New Roman', serif; color: ${C.dark}; font-size: 14pt; margin-top: 2pt; }
  table { border-collapse: collapse; width: 100%; max-width: 100%; break-inside: auto; page-break-inside: auto; }
  table.dr { table-layout: fixed; }
  table.dr td, table.dr th { padding: 3pt 4pt; font-size: 10pt; line-height: 1.3; border-bottom: 0.5pt solid ${C.line}; overflow-wrap: break-word; word-break: normal; }
  table.dr th { color: ${C.dark}; background: ${C.white}; border-bottom: 0.8pt solid ${C.dark}; font-size: 8.5pt; text-transform: uppercase; letter-spacing: .4pt; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  tr { break-inside: avoid; page-break-inside: avoid; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .tot td { font-weight: bold; border-top: 0.9pt solid ${C.dark}; }
  .sec { font-weight: bold; text-align: left; color: ${C.dark}; background: ${C.white}; border-top: 0.6pt solid ${C.line}; text-transform: uppercase; font-size: 9pt; letter-spacing: .5pt; }
  .ind { padding-left: 10pt !important; }
  .dash { color: ${C.medium}; letter-spacing: 1px; }
  .fill { color: ${C.medium}; letter-spacing: 1px; }
  p { line-height: 1.45; margin: 6pt 0; text-align: justify; orphans: 3; widows: 3; }
  ul { margin: 4pt 0; break-inside: avoid; page-break-inside: avoid; }
  li { margin: 3pt 0; line-height: 1.4; break-inside: avoid; page-break-inside: avoid; }
  .sigs { display: table; width: 100%; margin-top: 22pt; break-inside: avoid; page-break-inside: avoid; }
  .sigs .c { display: table-cell; width: 50%; text-align: center; font-size: 10pt; padding-top: 24pt; }
  .sigs .line { border-top: 0.75pt solid ${C.medium}; margin: 0 18pt; padding-top: 3pt; }
  .ftr { margin-top: 6pt; padding-top: 4pt; border-top: 0.5pt solid ${C.line}; color: ${C.blue}; font-size: 8.5pt; text-align: right; }
  .meta { color: ${C.medium}; font-size: 9pt; line-height: 1.35; }
  .chart { display: grid; gap: 1.6pt; margin: 0 0 5pt; break-inside: avoid; page-break-inside: avoid; }
  .chart .row { display: grid; grid-template-columns: 118pt 1fr 68pt; align-items: center; gap: 5pt; font-size: 9pt; color: ${C.medium}; }
  .chart .bar { height: 4.2pt; background: ${C.light}; }
  .chart .bar i { display: block; height: 100%; background: ${C.blue}; }
  .chart .bar i.neg { background: ${C.medium}; opacity: .55; }
  .chart .val { text-align: right; font-variant-numeric: tabular-nums; color: ${C.dark}; font-weight: 700; white-space: nowrap; }
  /* O traço de valor vazio (7 travessões a 9pt = 63pt) não cabe nos 62pt da
     coluna com o letter-spacing global de 1px: a coluna tem 68pt e o traço
     sai sem espaçamento extra (63pt < 68pt), sempre dentro da mancha. */
  .chart .val .dash { letter-spacing: 0; }
  .pgbreak { break-before: page; page-break-before: always; }
  /* Tabela larga (Alterações no Capital Próprio, 12 colunas): exceção única —
     corpo a 8 pt (mínimo legível do manual), sem letra negativa nem encolher. */
  table.compact td, table.compact th { padding: 2.5pt 2.4pt; font-size: 8pt; line-height: 1.25; }
  table.compact .num { white-space: normal; word-break: normal; overflow-wrap: anywhere; }
  table.compact .dash { letter-spacing: 0; }
  table.compact th { font-size: 7.2pt; letter-spacing: 0; word-break: normal; overflow-wrap: normal; }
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
<div class="doc-control"><span><b>Exercício</b> ${c.ano}</span><span><b>Moeda</b> EUR</span><span><b>Emissão</b> ${new Intl.DateTimeFormat('pt-PT').format(new Date())}</span><span><b>Versão</b> 1</span></div>`;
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

// ─── Builders ─────────────────────────────────────────────────────────────────

/** Mini-gráfico de barras: uma cor, sem eixos, pensado para caber em A4. */
function barras(rows: { label: string; valor: number | null }[]): string {
  const max = Math.max(1, ...rows.map((r) => Math.abs(Number(r.valor) || 0)));
  return `<div class="chart">${rows.map((r) => {
    const v = Number(r.valor) || 0;
    const w = Math.max(1.5, Math.round((Math.abs(v) / max) * 100));
    return `<div class="row"><span>${r.label}</span><span class="bar"><i class="${v < 0 ? 'neg' : ''}" style="width:${w}%"></i></span><span class="val">${v ? val(v) : DASH}</span></div>`;
  }).join('')}</div>`;
}

export function buildDemonstracaoResultados(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const d = drLinhas(c.prev);
  const { valor: imposto, estimado: impostoEst } = impostoPeriodo(c);
  const raiNota = (d as { raiManual?: boolean }).raiManual ? ' <span class="meta">(RAI manual do Modelo 22)</span>' : '';
  const liquido = cv(c.cont, 'resultadoLiquido') ?? (imposto != null && Number.isFinite(d.rai) ? d.rai - imposto : null);
  const margemLiquida = d.vendas > 0 && liquido != null ? (liquido / d.vendas) * 100 : null;
  const r = (label: string, v: number | null, opts: { tot?: boolean; ind?: boolean } = {}) =>
    `<tr class="${opts.tot ? 'tot' : ''}"><td class="${opts.ind ? 'ind' : ''}">${label}</td><td class="num"></td><td class="num">${val(v)}</td><td class="num"></td></tr>`;
  const body = `${cabecalho(c, `Demonstra&ccedil;&atilde;o dos resultados por naturezas em 31 de dezembro de ${c.ano}`)}
<div class="kpis">
  <div class="kpi"><small>Vendas e servi&ccedil;os</small><strong>${val(d.vendas) || '&mdash;'}</strong></div>
  <div class="kpi"><small>EBITDA</small><strong>${val(d.ebitda) || '&mdash;'}</strong></div>
  <div class="kpi"><small>Resultado antes de impostos</small><strong>${val(d.rai) || '&mdash;'}</strong>${raiNota}</div>
  <div class="kpi"><small>Resultado l&iacute;quido</small><strong>${val(liquido) || '&mdash;'}</strong></div>
</div>
${barras([
  { label: 'Vendas e servi&ccedil;os', valor: d.vendas },
  { label: 'Gastos totais', valor: -(d.cmvCmc + d.fse + d.pessoal + d.outrosGastos + d.deprec) },
  { label: 'Resultado l&iacute;quido', valor: liquido },
])}
${margemLiquida != null ? `<p class="meta" style="margin:0 0 7pt"><b>Margem l&iacute;quida:</b> ${margemLiquida.toFixed(1).replace('.', ',')}% do volume de vendas e servi&ccedil;os.</p>` : ''}
<table class="dr">
<tr><th style="text-align:left;width:52%">Rendimentos e Gastos</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:19.5%">${c.ano}</th><th class="num" style="width:19.5%">${c.anoAnt}</th></tr>
${r('Vendas e servi&ccedil;os prestados', d.vendas)}
${r('Subs&iacute;dios &agrave; explora&ccedil;&atilde;o', d.subsidios)}
${r('Varia&ccedil;&atilde;o nos invent&aacute;rios da produ&ccedil;&atilde;o', null)}
${r('Trabalhos para a pr&oacute;pria entidade', d.trabProprios)}
${r('Custo das mercadorias vendidas e das mat&eacute;rias consumidas', d.cmvCmc ? -d.cmvCmc : null)}
${r('Fornecimentos e servi&ccedil;os externos', d.fse ? -d.fse : null)}
${r('Gastos com o pessoal', d.pessoal ? -d.pessoal : null)}
${r('Imparidade (perdas / revers&otilde;es)', d.imparidade ? -d.imparidade : null)}
${r('Provis&otilde;es (aumentos / redu&ccedil;&otilde;es)', d.provisoes ? -d.provisoes : null)}
${r('Outros rendimentos', d.outrosRend)}
${r('Outros gastos', d.outrosGastos ? -d.outrosGastos : null)}
${r('Total resultado antes de deprecia&ccedil;&otilde;es, gastos de financiamento e impostos', d.ebitda, { tot: true })}
${r('Gastos / revers&otilde;es de deprecia&ccedil;&atilde;o e de amortiza&ccedil;&atilde;o', d.deprec ? -d.deprec : null)}
${r('Total resultado operacional (antes de gastos de financiamento e impostos)', d.operacional, { tot: true })}
${r('Juros e rendimentos similares obtidos', d.jurosObtidos)}
${r('Juros e gastos similares suportados', d.jurosSuportados ? -d.jurosSuportados : null)}
${r(`Total resultado antes de impostos${(d as { raiManual?: boolean }).raiManual ? ' (manual)' : ''}`, d.rai, { tot: true })}
${r('Imposto sobre o rendimento do per&iacute;odo', imposto != null ? -imposto : null)}
${r('Total resultado l&iacute;quido do per&iacute;odo', liquido, { tot: true })}
</table>
${impostoEst && imposto != null ? '<p class="meta">Nota: o imposto sobre o rendimento &eacute; uma estimativa do Previsão (IRC liquidado + tributa&ccedil;&otilde;es aut&oacute;nomas) &mdash; substitua pelo valor da conta 812 ao fechar as contas.</p>' : ''}
${assinaturas()}
${rodape(c)}`;
  return wordShell(`Demonstracao de Resultados ${c.ano}`, body);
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
    return `<div class="row"><span>${row.label}</span><span class="bar"><i class="${v != null && v < 0 ? 'neg' : ''}" style="width:${w}%"></i></span><span class="val">${txt}</span></div>`;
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
  const body = `${cabecalho(c, `Fluxos de Caixa de 1 de janeiro de ${c.ano} a 31 de dezembro de ${c.ano}`)}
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
  // Preenchido a partir da contabilidade (perfil/SAF-T); totais calculados.
  // Zero real (0,00) ≠ ausente (—): ver valorContab().
  const k = c.cont;
  const z = (v: number | null) => v ?? 0;
  const vk = (key: keyof ContabilidadeData) => valorContab(k, key);
  const aft = vk('ativoFixoTangivel'), intang = vk('ativoIntangivel'), invFin = vk('investimentosFinanceiros');
  const inv = vk('inventarios'), cli = vk('clientes'), eoepA = vk('estadoOutrosAtivo'),
        outrosA = vk('outrosAtivosCorrentes'), caixa = vk('caixaDepositos');
  const cap = vk('capitalRealizado'), resRT = vk('reservasResultadosTransitados'), outrasV = vk('outrasVariacoesCapital');
  const rlResB = resultadoLiquido(c);
  const rl = rlResB.valor;
  const rlNotaB = rlResB.estimado ? ' <span class="meta">(estimativa Previsão)</span>' : '';
  const fin = vk('financiamentosObtidos'), prov = vk('provisoes'), forn = vk('fornecedores'),
        eoepP = vk('estadoOutrosPassivo'), outrosP = vk('outrosPassivos');
  const linhasAtivo = [aft, intang, invFin, inv, cli, eoepA, outrosA, caixa];
  const linhasCP = [cap, resRT, outrasV, rl];
  const linhasPass = [prov, fin, forn, eoepP, outrosP];
  const anyAsset = linhasAtivo.some(x => x != null);
  const anyCP = linhasCP.some(x => x != null);
  const anyPass = linhasPass.some(x => x != null);
  const totalAtivo = anyAsset ? linhasAtivo.reduce((s, x) => s + z(x), 0) : null;
  const totalCP = anyCP ? linhasCP.reduce((s, x) => s + z(x), 0) : null;
  const totalPass = anyPass ? linhasPass.reduce((s, x) => s + z(x), 0) : null;
  const totalCPPass = (totalCP != null || totalPass != null) ? z(totalCP) + z(totalPass) : null;

  // Coluna do ano anterior: saldos de ABERTURA do SAF-T (= fecho do ano anterior).
  const a = c.contAb;
  const va = (key: keyof ContabilidadeData) => valorContab(a, key);
  const aftA = va('ativoFixoTangivel'), intangA = va('ativoIntangivel'), invFinA = va('investimentosFinanceiros');
  const invA = va('inventarios'), cliA = va('clientes'), eoepAA = va('estadoOutrosAtivo'),
        outrosAA = va('outrosAtivosCorrentes'), caixaA = va('caixaDepositos');
  const capA = va('capitalRealizado'), resRTA = va('reservasResultadosTransitados'),
        outrasVA = va('outrasVariacoesCapital'), rlA = va('resultadoLiquido');
  const finA = va('financiamentosObtidos'), provA = va('provisoes'), fornA = va('fornecedores'),
        eoepPA = va('estadoOutrosPassivo'), outrosPA = va('outrosPassivos');
  const linhasAtivoA = [aftA, intangA, invFinA, invA, cliA, eoepAA, outrosAA, caixaA];
  const linhasCPA = [capA, resRTA, outrasVA, rlA];
  const linhasPassA = [provA, finA, fornA, eoepPA, outrosPA];
  const anyAssetA = linhasAtivoA.some(x => x != null);
  const anyCPA = linhasCPA.some(x => x != null);
  const anyPassA = linhasPassA.some(x => x != null);
  const totalAtivoA = anyAssetA ? linhasAtivoA.reduce((s, x) => s + z(x), 0) : null;
  const totalCPA = anyCPA ? linhasCPA.reduce((s, x) => s + z(x), 0) : null;
  const totalPassA = anyPassA ? linhasPassA.reduce((s, x) => s + z(x), 0) : null;
  const totalCPPassA = (totalCPA != null || totalPassA != null) ? z(totalCPA) + z(totalPassA) : null;
  const temAbertura = anyAssetA || anyCPA || anyPassA;

  // Célula numérica: valor (inclui 0 real) ou traço de «sem dados» — nunca vazia.
  const cel = (v: number | null) => (v != null ? valNum(v) : DASH);
  const brow = (label: string, v: number | null, tot = false, vAnt: number | null = null) =>
    `<tr class="${tot ? 'tot' : ''}"><td class="${tot ? '' : 'ind'}">${label}</td><td class="num"></td><td class="num">${cel(v)}</td><td class="num">${cel(vAnt)}</td></tr>`;
  const bsec = (label: string) => `<tr class="tot"><td colspan="4" class="sec">${label}</td></tr>`;

  // Aviso visível quando o balanço não fecha (nunca apresentar totais que não
  // reconciliam em silêncio).
  let aviso = '';
  if (totalAtivo != null || totalCPPass != null) {
    if (totalAtivo == null || totalCPPass == null) {
      const conhecido = totalAtivo != null
        ? `o ativo soma ${valNum(totalAtivo)} mas o capital pr&oacute;prio e o passivo n&atilde;o t&ecirc;m dados`
        : `o capital pr&oacute;prio e o passivo somam ${valNum(totalCPPass)} mas o ativo n&atilde;o tem dados`;
      aviso = `<div class="aviso"><b>Balan&ccedil;o incompleto.</b> ${conhecido} &mdash; n&atilde;o &eacute; poss&iacute;vel confirmar que fecha.</div>`;
    } else {
      const dif = totalAtivo - totalCPPass;
      if (Math.abs(dif) >= 0.005) {
        aviso = `<div class="aviso"><b>Balan&ccedil;o n&atilde;o fecha.</b> Total do ativo ${valNum(totalAtivo)} &ne; capital pr&oacute;prio e passivo ${valNum(totalCPPass)} &mdash; diferen&ccedil;a de ${valNum(Math.abs(dif))}. Confirmar os saldos antes de entregar.</div>`;
      }
    }
  }

  const notaAnoAnt = temAbertura
    ? `a coluna de ${c.anoAnt} vem dos saldos de abertura do SAF-T`
    : `ano anterior (${c.anoAnt}) n&atilde;o dispon&iacute;vel &mdash; n&atilde;o foi importado nem preenchido (coluna assinalada com &mdash;)`;
  const notaLiq = rlResB.estimado && rl != null
    ? `<p class="meta">Nota: o resultado l&iacute;quido do per&iacute;odo &eacute; uma estimativa do Previs&atilde;o (RAI &minus; imposto estimado) &mdash; substituir pelo valor da conta 818 no fecho.</p>`
    : '';
  const conteudo = `<div class="doc-balanco">${cabecalho(c, `Balan&ccedil;o em 31 de dezembro de ${c.ano}`)}
${aviso}
<table class="dr">
<thead><tr><th style="text-align:left;width:52%">Rubricas</th><th class="num" style="width:9%">Notas</th><th class="num" style="width:19.5%">${c.ano}</th><th class="num" style="width:19.5%">${c.anoAnt}</th></tr></thead>
<tbody>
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
${brow('Provis&otilde;es', prov, false, provA)}
${brow('Financiamentos obtidos', fin, false, finA)}
${brow('Fornecedores', forn, false, fornA)}
${brow('Estado e outros entes p&uacute;blicos', eoepP, false, eoepPA)}
${brow('Outros passivos', outrosP, false, outrosPA)}
${brow('Total do passivo', totalPass, true, totalPassA)}
${brow('Total do capital pr&oacute;prio e do passivo', totalCPPass, true, totalCPPassA)}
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

  let deliberacoesHtml = '';
  if (!votacao) {
    deliberacoesHtml = '<p><strong>Delibera&ccedil;&otilde;es:</strong> resultado da vota&ccedil;&atilde;o por indicar &mdash; as delibera&ccedil;&otilde;es s&atilde;o redigidas quando o resultado for escolhido.</p>';
  } else if (votacao === 'rejeitada') {
    deliberacoesHtml = `<p><strong>Delibera&ccedil;&otilde;es (resultado da vota&ccedil;&atilde;o: rejeitadas):</strong></p>
<ol class="delib">
<li>A proposta foi rejeitada.</li>
<li>A proposta foi rejeitada.</li>
</ol>`;
  } else {
    const resultadoVot = votacao === 'unanimidade' ? 'aprovadas por unanimidade' : 'aprovadas por maioria';
    const item1 = `Aprovar o Relat&oacute;rio de Gest&atilde;o, as Contas e as Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano} apresentadas pelo Conselho de Ger&ecirc;ncia.`;
    const item2Base = `Aprovar a proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido do per&iacute;odo econ&oacute;mico ${c.ano}`;
    const item2 = aplicacaoFrase
      ? `${item2Base}, nos termos seguintes: ${aplicacaoFrase}`
      : `${item2Base}${rlEur ? ` (${rlEur})` : ''}.`;
    deliberacoesHtml = `<p><strong>Delibera&ccedil;&otilde;es (resultado da vota&ccedil;&atilde;o: ${resultadoVot}):</strong></p>
<ol class="delib">
<li>${item1}</li>
<li>${item2}</li>
</ol>`;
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
<p><strong>Ordem de trabalhos:</strong></p>
<ol class="ordem">
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o do Relat&oacute;rio de Gest&atilde;o, das Contas e das Demonstra&ccedil;&otilde;es Financeiras do per&iacute;odo econ&oacute;mico ${c.ano};</li>
<li>Aprecia&ccedil;&atilde;o e vota&ccedil;&atilde;o da proposta do Conselho de Ger&ecirc;ncia sobre a aplica&ccedil;&atilde;o a dar ao Resultado L&iacute;quido apurado no per&iacute;odo econ&oacute;mico ${c.ano}.</li>
</ol>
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
    descricao: 'Preenchida com os valores do Previsão desta empresa.',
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
    descricao: 'Visão consolidada de Balanço, Resultados, Capital Próprio e Fluxos numa página; peças detalhadas disponíveis separadamente.',
    fill: 'parcial', precisaPrevisão: true,
    build: buildDemonstracoesFinanceiras,
    filename: (e) => `Demonstracoes_Financeiras_${slug(e.nome || '')}`,
  },
];

// ─── Estado de preenchimento real (badge dinâmico) ────────────────────────────

/** Há dados contabilísticos no Previsão desta empresa? */
export function hasPrevisãoData(emp: EmpresaRecord): boolean {
  const s = (emp.previsa ?? {}) as Record<string, unknown>;
  return Object.entries(s).some(([k, v]) =>
    (k.startsWith('rai_') || k === 'volumeNegocios') && typeof v === 'number' && v !== 0,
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
  const temCapitalCP = cv(cont, 'capitalRealizado') !== null || temCapital;
  const temIdent = !!((emp.nome || emp.profile?.nomeCliente) && (emp.nif || emp.profile?.nif));
  const temCC = !!(office.tipo === 'sociedade' ? (office.contabilistaResponsavel || office.nome) : office.nome);
  const previsa = hasPrevisãoData(emp);
  // Fluxos: zeros explícitos contam como rubrica conhecida (o SAF-T grava as 10).
  const nFc = FC_KEYS.filter(kk => cvNum(cont, kk) !== null).length;
  const temFluxosOpcional = cvNum(cont, 'fcSubsidiosJurosInvestimento') !== null;
  const temCaixa = cvNum(cont, 'caixaDepositos') !== null || cvNum(cont, 'caixaInicio') !== null;
  const temBalanco = (['ativoFixoTangivel', 'clientes', 'caixaDepositos', 'capitalRealizado', 'fornecedores', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
    .some(kk => cv(cont, kk) !== null);
  switch (id) {
    case 'dr':
      return previsa ? 'completo' : 'modelo';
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
        .filter(kk => cv(cont, kk) !== null).length;
      return nBal >= 6 ? 'completo' : nBal > 0 ? 'parcial' : 'modelo';
    }
    case 'df':
      return previsa && temBalanco && nFc === FC_KEYS.length ? 'completo' : (previsa || temBalanco) ? 'parcial' : 'modelo';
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
