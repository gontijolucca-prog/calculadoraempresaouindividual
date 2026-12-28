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

const MESES_PT = ['janeiro', 'fevereiro', 'mar&ccedil;o', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Data de hoje por extenso ("5 de junho de 2026") — data de emissão dos documentos. */
function hojePorExtenso(): string {
  const d = new Date();
  return `${d.getDate()} de ${MESES_PT[d.getMonth()]} de ${d.getFullYear()}`;
}

/**
 * Imposto sobre o rendimento do período: o valor REAL da contabilidade (conta
 * 812 do SAF-T / perfil) quando existe; senão a ESTIMATIVA do motor Previsão
 * (IRC liquidado + tributações autónomas) calculada dos dados desta empresa.
 * Devolve também a origem, para o documento assinalar estimativas.
 */
function impostoPeriodo(c: Ctx): { valor: number | null; estimado: boolean } {
  const real = cv(c.cont, 'impostoRendimento');
  if (real != null) return { valor: real, estimado: false };
  const est = impostoEstimado(c.prev);
  return { valor: est != null && est !== 0 ? est : null, estimado: est != null && est !== 0 };
}

/** Resultado líquido do período: contabilidade (818) ou RAI − imposto (estimado). */
function resultadoLiquido(c: Ctx): { valor: number | null; estimado: boolean } {
  const real = cv(c.cont, 'resultadoLiquido');
  if (real != null) return { valor: real, estimado: false };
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

const construirEstilo = () => `
  /* A4 com as margens do preset P2 (relatório e contas): 22 / 25 / 22 / 22 mm.
     Este @page serve o .doc Word e o ecrã; na impressão HTML o Paged.js assume
     o @page (margens + rodapé «Página X de Y» em todas as páginas). */
  @page { size: 21cm 29.7cm; margin: 2.2cm 2.2cm 2.5cm 2.2cm; mso-page-orientation: portrait; }
  * { box-sizing: border-box; }
  html { background: ${C.white}; }
  body { font-family: 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.4; color: ${C.dark}; margin: 0; background: ${C.white}; }
  .hdr { display: table; width: 100%; margin-bottom: 4pt; }
  .hdr .l { display: table-cell; text-align: left; font-weight: bold; color: ${C.dark}; font-size: 11pt; letter-spacing: .2pt; }
  .hdr .r { display: table-cell; text-align: right; font-weight: normal; color: ${C.medium}; font-size: 8.5pt; letter-spacing: .5pt; }
  .office-meta { color: ${C.medium}; font-size: 8.5pt; margin: 0 0 6pt; }
  .doc-control { display: flex; justify-content: space-between; gap: 8pt; margin: 0 0 8pt; padding: 3.5pt 6pt; background: ${C.light}; border: 0.5pt solid ${C.line}; color: ${C.medium}; font-size: 8.5pt; break-inside: avoid; page-break-inside: avoid; }
  .doc-control b { color: ${C.dark}; }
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
  .chart .row { display: grid; grid-template-columns: 118pt 1fr 62pt; align-items: center; gap: 5pt; font-size: 9pt; color: ${C.medium}; }
  .chart .bar { height: 4.2pt; background: ${C.light}; }
  .chart .bar i { display: block; height: 100%; background: ${C.blue}; }
  .chart .bar i.neg { background: ${C.medium}; opacity: .55; }
  .chart .val { text-align: right; font-variant-numeric: tabular-nums; color: ${C.dark}; font-weight: 700; white-space: nowrap; }
  .pgbreak { break-before: page; page-break-before: always; }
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
  /* Tabela larga (Alterações no Capital Próprio, 12 colunas): exceção única —
     corpo a 8 pt (mínimo legível do manual), sem letra negativa nem encolher. */
  table.compact td, table.compact th { padding: 2.5pt 2.4pt; font-size: 8pt; line-height: 1.25; }
  table.compact .num { white-space: normal; word-break: normal; overflow-wrap: anywhere; }
  table.compact .dash { letter-spacing: 0; }
  table.compact th { font-size: 7.2pt; letter-spacing: 0; word-break: normal; overflow-wrap: normal; }
  /* Ecrã: pré-visualização fluida à largura do painel (nunca corta na horizontal).
     A paginação/medidas A4 reais vêm do @page na impressão e no Word. */
  @media screen {
    body.editing { padding: 1.4cm 1.2cm; max-width: 21cm; margin: 0 auto; }
    body.editing [contenteditable]:focus { outline: 2px solid rgba(6,119,255,0.35); outline-offset: 2px; border-radius: 2px; }
  }
`;

let C: PaletaPdf = BASE;
let COR_ATUAL: string = C.blue;
function wordShell(title: string, body: string, extraCss = ''): string {
  return `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<meta name="ProgId" content="Word.Document">
<title>${esc(title)}</title>
<style>${construirEstilo()}${extraCss ? `\n${extraCss}` : ''}</style>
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

/**
 * Fluxos de caixa pelo método directo, derivados dos diários do SAF-T
 * (classificação por contrapartida dos movimentos de caixa). Convenção: saídas
 * em positivo nos campos fc* (excepto fcOutrosOperacionais, líquido) e
 * apresentadas em negativo. Partilhado pela peça detalhada e pela síntese DF.
 */
function fluxosDados(c: Ctx) {
  const k = c.cont;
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
  const caixaFim = cv(k, 'caixaDepositos');
  // Saldo inicial: caixaInicio do perfil; fallback ao fecho do ano anterior
  // (saldos de abertura do SAF-T). Zero explícito é um saldo válido.
  const caixaIni = cv(k, 'caixaInicio') ?? cv(c.contAb, 'caixaDepositos');
  const variacaoFluxos = temFluxos && totalOp != null ? totalOp + z(totalInv) + z(totalFin) : null;
  const variacaoSaldos = caixaFim != null && caixaIni != null ? caixaFim - caixaIni : null;
  return { receb, pagForn, pagPess, imposto, outrosOp, pagInv, recInv, finObt, pagFin, realCap,
    temFluxos, caixaOper, totalOp, totalInv, totalFin, caixaFim, caixaIni, variacaoFluxos, variacaoSaldos };
}

export function buildFluxosCaixa(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  const { receb, pagForn, pagPess, imposto, outrosOp, pagInv, recInv, finObt, pagFin, realCap,
    temFluxos, caixaOper, totalOp, totalInv, totalFin, caixaFim, caixaIni, variacaoFluxos, variacaoSaldos } = fluxosDados(c);
  // Linha de atividade: valor quando existe, traço quando não (mantém a linha).
  const r = (label: string, v: number | null = null, ind = true) =>
    `<tr><td class="${ind ? 'ind' : ''}">${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : (temFluxos ? '' : DASH)}</td></tr>`;
  // Linha com valor (ou traço se desconhecido) — totais e caixa início/fim/variação.
  const rv = (label: string, v: number | null, tot = false) =>
    `<tr class="${tot ? 'tot' : ''}"><td>${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : DASH}</td></tr>`;
  const sec = (label: string) => `<tr class="tot"><td colspan="3" class="sec">${label}</td></tr>`;
  const variacao = variacaoSaldos ?? variacaoFluxos;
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

/** Rubricas do Balanço num ano (N ou N-1), calculadas a partir da contabilidade. */
function balancoAno(src: Partial<ContabilidadeData>) {
  const z = (v: number | null) => v ?? 0;
  const aft = cv(src, 'ativoFixoTangivel'), intang = cv(src, 'ativoIntangivel'), invFin = cv(src, 'investimentosFinanceiros');
  const inv = cv(src, 'inventarios'), cli = cv(src, 'clientes'), eoepA = cv(src, 'estadoOutrosAtivo'),
        outrosA = cv(src, 'outrosAtivosCorrentes'), caixa = cv(src, 'caixaDepositos');
  const cap = cv(src, 'capitalRealizado'), resRT = cv(src, 'reservasResultadosTransitados'), outrasV = cv(src, 'outrasVariacoesCapital');
  const rl = cv(src, 'resultadoLiquido');
  const fin = cv(src, 'financiamentosObtidos'), forn = cv(src, 'fornecedores'), eoepP = cv(src, 'estadoOutrosPassivo'),
        outrosP = cv(src, 'outrosPassivos'), prov = cv(src, 'provisoes');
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
  const b = balancoDados(c);
  const { atual: n, anterior: a } = b;
  const rlNotaB = b.rlEstimado ? ' <span class="meta">(estimativa Previs&atilde;o)</span>' : '';
  const brow = (label: string, v: number | null, tot = false, vAnt: number | null = null) =>
    `<tr class="${tot ? 'tot' : ''}"><td class="${tot ? '' : 'ind'}">${label}</td><td class="num"></td><td class="num">${v != null ? val(v) : (tot ? '' : DASH)}</td><td class="num">${vAnt != null ? val(vAnt) : ''}</td></tr>`;
  const bsec = (label: string) => `<tr class="tot"><td colspan="4" class="sec">${label}</td></tr>`;
  const linhaProvisoes = (n.prov != null || a.prov != null)
    ? brow('Provis&otilde;es', n.prov, false, a.prov) : '';
  return `<div class="${comQuebra ? 'pgbreak' : ''}">${cabecalho(c, `Balan&ccedil;o em 31 de dezembro de ${c.ano}`)}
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
${brow('Financiamentos obtidos', n.fin, false, a.fin)}
${brow('Fornecedores', n.forn, false, a.forn)}
${brow('Estado e outros entes p&uacute;blicos', n.eoepP, false, a.eoepP)}
${brow('Outros passivos', n.outrosP, false, a.outrosP)}
${linhaProvisoes}
${brow('Total do passivo', n.totalPass, true, a.totalPass)}
${brow('Total do capital pr&oacute;prio e do passivo', n.totalCPPass, true, a.totalCPPass)}
</tbody>
</table>
${avisoBalanco(b)}
<p class="meta">Nota: Balan&ccedil;o preenchido a partir da contabilidade (perfil do cliente / SAF-T)${b.temAnterior ? `; a coluna de ${c.anoAnt} vem dos saldos de abertura do SAF-T` : ''}; rubricas sem contrapartida no SAF-T permanecem em branco.</p>
${rodape(c)}</div>`;
}

/** Balanço como documento único (também incluído no pacote DF). */
export function buildBalanco(emp: EmpresaRecord, office: OfficeSettings): string {
  const c = ctx(emp, office);
  return wordShell(`Balanco ${c.ano}`, buildBalancoBody(c, false));
}

/** CSS Word da síntese DF: secção nomeada com rodapé real (campo de página). */
function dfWordCss(): string {
  return `@page WordSectionDF { size: 21cm 29.7cm; margin: 2.2cm 2.2cm 2.5cm 2.2cm; mso-footer: ftrDF; mso-footer-margin: 1.1cm; }
div.WordSectionDF { page: WordSectionDF; }`;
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
    `<tr class="${opts.tot ? 'tot' : ''}"><td class="${opts.ind ? 'ind' : ''}">${label}${opts.extra ?? ''}</td><td class="num"></td><td class="num">${v != null ? val(v) : DASH}</td><td class="num">${opts.vAnt != null ? val(opts.vAnt) : ''}</td></tr>`;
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
  return wordShell(`Demonstracoes Financeiras Sintese ${c.ano}`, body, dfWordCss());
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
    descricao: 'Visão consolidada de Balanço, Resultados, Capital Próprio e Fluxos em várias páginas; não substitui as demonstrações financeiras completas nem o Anexo. Peças detalhadas disponíveis separadamente.',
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
  const temCapitalCP = cvPreenchido(cont, 'capitalRealizado') || temCapital;
  const temGerente = !!soc?.gerenteNome?.trim();
  const temIdent = !!((emp.nome || emp.profile?.nomeCliente) && (emp.nif || emp.profile?.nif));
  const temCC = !!(office.tipo === 'sociedade' ? (office.contabilistaResponsavel || office.nome) : office.nome);
  const previsa = hasPrevisãoData(emp);
  // Presença para badges = valor explícito diferente de zero (um zero do SAF-T
  // não conta como rubrica preenchida); o builder, esse, mostra 0,00 real.
  const nFc = FC_KEYS.filter(kk => cvPreenchido(cont, kk)).length;
  const temCaixa = cvPreenchido(cont, 'caixaDepositos') || cvPreenchido(cont, 'caixaInicio');
  const temBalanco = (['ativoFixoTangivel', 'clientes', 'caixaDepositos', 'capitalRealizado', 'fornecedores', 'resultadoLiquido'] as (keyof ContabilidadeData)[])
    .some(kk => cvPreenchido(cont, kk));
  switch (id) {
    case 'dr':
      return previsa ? 'completo' : 'modelo';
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
