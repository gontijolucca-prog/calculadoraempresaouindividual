// Testes do motor de impressão paginada (Paged.js) — regressões da auditoria
// da Declaração de Responsabilidade (28-dez-2026):
//  - o comentário CSS que continha «@page» não pode comer o CSS injetado depois;
//  - `@page` original (com margin-boxes aninhadas) é removido por inteiro;
//  - o CSS de paginação traz as margens do preset, rodapé em todas as páginas
//    e «Página X de Y».
// Correr: node --import tsx src/lib/printPaged.test.ts
import {
  stripCssComments, stripAtPage, stripAtMedia, buildPageBreakCss, PDF_MARGINS,
} from './printPaged';
import { buildDeclaracaoResponsabilidade } from './wordDocs';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}

// ── stripCssComments: remove comentários, preserva strings ───────────────────
ok('comentários: removidos preservando o resto da regra', stripCssComments('a{/* x */color:red}').replace(/\s+/g, '') === 'a{color:red}');
ok('comentários: string com /* … */ fica intacta', stripCssComments('a{content:"/* não é comentário */"}') === 'a{content:"/* não é comentário */"}');

// ── O bug P0: comentário com «@page» seguido de @media screen ────────────────
const cssAntigo = `/* Ecrã: medidas A4 vêm do @page na impressão e no Word. */
@media screen { body.editing { padding: 1.4cm 1.2cm; } }
table.compact td { font-size: 8pt; }
.depois { color: red; }
`;
const limpoAntigo = stripAtPage(stripAtMedia(stripCssComments(cssAntigo), 'screen'));
ok('comentário com @page não apaga o CSS seguinte', limpoAntigo.includes('table.compact td') && limpoAntigo.includes('.depois'));
ok('comentário com @page não sobrevive ao strip', !limpoAntigo.includes('@page') && !limpoAntigo.includes('@media screen'));
ok('comentário com @page: CSS injetado depois não fica dentro de comentário', (limpoAntigo + '\nhtml, body { margin: 0; }').includes('html, body { margin: 0; }') && !limpoAntigo.includes('/*') && !limpoAntigo.includes('*/'));

// ── stripAtPage: regras simples e com margin-boxes aninhadas ─────────────────
ok('stripAtPage: remove @page simples', stripAtPage('@page { margin: 1cm; }\n.x { color: red; }').trim() === '.x { color: red; }');
ok('stripAtPage: equilibra margin-boxes aninhadas', stripAtPage('@page { size: A4; @bottom-left { content: "x"; } }\n.depois { color: red; }').trim() === '.depois { color: red; }');
ok('stripAtPage: não toca em @media print (só @page)', !stripAtPage('@media print { .x { color: red; } }').includes('@page') && stripAtPage('@media print { .x { color: red; } }').includes('.x'));

// ── CSS real da Declaração (construirEstilo + estiloDeclaracao) ──────────────
const emp = {
  id: 'e1', nome: 'Empresa Exemplo, Lda.', nif: '501234567', createdAt: 1, updatedAt: 1,
  profile: { nomeCliente: 'Empresa Exemplo, Lda.', nif: '501234567', societaria: { gerenteNome: 'Ana Martins' } },
  previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;
const office = {
  tipo: 'individual', nome: 'Gabinete Teste', nif: '999999999', cedulaProfissional: '12345',
  localidade: 'Fátima', corPrimaria: '#0677FF', logoDataUrl: '',
} as unknown as OfficeSettings;
const html = buildDeclaracaoResponsabilidade(emp, office, { modo: 'final', local: 'Fátima', data: new Date(2026, 0, 15) });
const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
const cssReal = stripAtPage(stripAtMedia(stripCssComments(style), 'screen'));
ok('CSS real: @page do documento removido (o Paged.js é dono da página)', !cssReal.includes('@page'));
ok('CSS real: o comentário @page já não existe no CSS base', !/construirEstilo|@page[^\n]*\*\/[\s\S]*@media screen/.test(style) || !style.includes('A paginação/medidas A4 reais vêm do @page'));
ok('CSS real: regras da declaração sobrevivem', cssReal.includes('.declaracao') && cssReal.includes('.afirmacoes') && cssReal.includes('.assinante'));
ok('CSS real: @media screen removido, regras compactas seguintes ficam', !cssReal.includes('@media screen') && cssReal.includes('table.compact td'));
ok('CSS real: sem comentários abertos por fechar', !cssReal.includes('/*') && !cssReal.includes('*/'));
const comInjecao = stripAtPage(cssReal + '\nhtml, body { margin: 0 !important; padding: 0 !important; }\n@page { size: A4; margin: 0; }');
ok('CSS real + CSS injetado: regras injetadas ficam fora de comentário', comInjecao.includes('html, body { margin: 0 !important; padding: 0 !important; }') && !comInjecao.includes('@page'));

// ── buildPageBreakCss: preset P1, rodapé por página e numeração ──────────────
ok('PDF_MARGINS.juridico = 25/30/25/30 mm', PDF_MARGINS.juridico.top === 25 && PDF_MARGINS.juridico.right === 30 && PDF_MARGINS.juridico.bottom === 25 && PDF_MARGINS.juridico.left === 30);
const pb = buildPageBreakCss({
  footerLeft: 'Pereira & "Associados"',
  headerLeft: 'Pereira & Associados',
  headerRight: 'Declaração · Cliente',
  margins: PDF_MARGINS.juridico,
  color: '#0677FF',
});
ok('paginação: @page A4 com margens P1', pb.includes('@page {') && pb.includes('size: A4;') && pb.includes('margin: 25mm 30mm 25mm 30mm;'));
ok('paginação: rodapé esquerdo com a marca (aspas escapadas)', pb.includes('@bottom-left') && pb.includes('content: "Pereira & \\"Associados\\""'));
ok('paginação: «Página X de Y» à direita em todas as páginas', pb.includes('@bottom-right') && pb.includes('content: "Página " counter(page) " de " counter(pages);'));
ok('paginação: cabeçalho compacto só a partir da 2.ª página', pb.includes('@top-left') && pb.includes('@page :first') && pb.includes('@top-left { content: none; }') && pb.includes('@top-right { content: none; }'));
ok('paginação: sem @bottom-center quando não há footerRight', !pb.includes('@bottom-center'));
ok('paginação: chaves equilibradas', (pb.match(/\{/g) ?? []).length === (pb.match(/\}/g) ?? []).length);

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do motor de impressão passaram.');
