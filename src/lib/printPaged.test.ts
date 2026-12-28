// Testes dos helpers puros do motor de impressão (sem DOM).
// Correr: node --import tsx src/lib/printPaged.test.ts
import {
  PDF_MARGINS,
  buildPageBreakCss,
  normalizarMediaRange,
  stripAtMedia,
  stripAtPage,
  stripCssComments,
} from './printPaged';

let fails = 0;
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`); }
function eq(label: string, got: unknown, exp: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(exp)) { fails++; console.error(`✗ ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`); }
  else console.log(`✓ ${label} = ${JSON.stringify(got)}`);
}

// ── A: presets de margens do manual (mm)
eq('A: preset jurídico', PDF_MARGINS.juridico, { top: 25, right: 30, bottom: 25, left: 30 });
eq('A: preset relatório', PDF_MARGINS.relatorio, { top: 22, right: 22, bottom: 25, left: 22 });
eq('A: preset proposta', PDF_MARGINS.proposta, { top: 20, right: 18, bottom: 22, left: 18 });

// ── B: @page do documento é removido (inclui :first e aninhado em @media print)
{
  const css = `@page { size: 21cm 29.7cm; margin: 1.8cm; }
  @page :first { margin: 0; }
  @media print { @page { margin: 0 } body { color: red } }
  h1 { color: #0677FF }`;
  const out = stripAtPage(css);
  ok('B: sem regras @page', !/@page\b/.test(out));
  ok('B: CSS seguinte preservado', out.includes('h1 { color: #0677FF }'));
}

// ── C: um @page dentro de comentário não apaga o CSS seguinte
{
  const css = `/* @page { margin: 0 } */ .a { color: red } .b { color: blue }`;
  const semComentario = stripCssComments(css);
  const out = stripAtPage(css);
  ok('C: comentário removido', !semComentario.includes('@page'));
  ok('C: regras depois do comentário ficam', out.includes('.a { color: red }') && out.includes('.b { color: blue }'));
  ok('C: string com /* não é comentário', stripCssComments('.x::before { content: "/* nao */"; }').includes('"/* nao */"'));
}

// ── D: @media print / screen removidos, incluindo blocos aninhados
{
  const css = `@media print { @page { size: a4; margin: 12mm } body { background: white } }
  @media screen and (max-width: 820px) { #proposta-print-root .pp-page { zoom: 0.46; } }
  .doc { font-size: 10.5pt }`;
  let out = stripAtMedia(css, 'print');
  out = stripAtMedia(out, 'screen');
  ok('D: @media print fora', !out.includes('@page') && !out.includes('background: white'));
  ok('D: @media screen fora', !out.includes('zoom: 0.46'));
  ok('D: regra normal fica', out.includes('.doc { font-size: 10.5pt }'));
}

// ── E: sintaxe "range" das media queries (Tailwind v4) é traduzida para o
// Paged.js 0.4.3, cujo parser rebenta com `(width >= 40rem)`.
{
  eq('E: width >=', normalizarMediaRange('@media (width >= 40rem) { .a { display: none } }'), '@media (min-width: 40rem) { .a { display: none } }');
  eq('E: width <=', normalizarMediaRange('@media (width<=48rem){.b{color:red}}'), '@media (max-width: 48rem){.b{color:red}}');
  eq('E: height >=', normalizarMediaRange('@media (height >= 30rem) { .c { color: red } }'), '@media (min-height: 30rem) { .c { color: red } }');
  eq('E: sintaxe clássica intacta', normalizarMediaRange('@media (min-width: 40rem) { .a { display: none } }'), '@media (min-width: 40rem) { .a { display: none } }');
  eq('E: prefers-reduced-motion intacto', normalizarMediaRange('@media (prefers-reduced-motion: reduce) { * { animation: none } }'), '@media (prefers-reduced-motion: reduce) { * { animation: none } }');
  // caso real do Tailwind v4 em dev: prelúdio com range + regra lá dentro
  const tw = '@media (width >= 40rem) { .sm\\:hidden { display: none !important; } }';
  ok('E: range do Tailwind deixa de ter ">="', !normalizarMediaRange(tw).includes('>='));
}

// ── F: CSS de paginação (margens, rodapé em todas as páginas, cabeçalho 2+)
{
  const css = buildPageBreakCss({
    footerLeft: 'Gabinete "Teste" & Filhos, Lda.',
    footerRight: 'Linha\ndois',
    margins: PDF_MARGINS.relatorio,
    color: '#0677FF',
  });
  ok('F: @page A4', /@page\s*\{[^}]*size:\s*A4;/s.test(css));
  ok('F: margens do preset', css.includes('margin: 22mm 22mm 25mm 22mm;'));
  ok('F: rodapé esquerdo em todas as páginas', css.includes('@bottom-left') && css.includes('content: "Gabinete \\"Teste\\" & Filhos, Lda."'));
  ok('F: numeração Página X de Y', css.includes('@bottom-right') && css.includes('"Página " counter(page) " de " counter(pages)'));
  ok('F: rodapé direito com quebra de linha escapada', css.includes('content: "Linha\\A dois"'));
  ok('F: cabeçalho compacto (top-left/top-right)', css.includes('@top-left') && css.includes('@top-right'));
  ok('F: página 1 sem cabeçalho compacto', /@page :first\s*\{\s*@top-left \{ content: none; \}\s*@top-right \{ content: none; \}/.test(css));
  const semCabecalho = buildPageBreakCss({ footerLeft: '', footerRight: '', margins: PDF_MARGINS.relatorio });
  ok('F: sem marca não inventa cabeçalho', !semCabecalho.includes('@top-left') && !semCabecalho.includes('@page :first'));
  ok('F: rodapé sem footerRight não cria bottom-center', !semCabecalho.includes('@bottom-center'));
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do motor de impressão passaram.');
