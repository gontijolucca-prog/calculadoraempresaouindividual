// Testes do Balanço (word:balanco). Correr: node --import tsx src/lib/wordDocsBalanco.test.ts
//
// Regras que este ficheiro protege:
//  - zero real (0,00) ≠ ausente (—); perfil por omissão todo a zeros = sem dados;
//  - resultado líquido real 0 nunca é trocado por estimativa do Previsão;
//  - provisões entram no passivo; totais que não fecham mostram aviso visível;
//  - coluna N-1 nunca fica com células vazias; zeros reais da abertura → 0,00;
//  - documento tem assinaturas, rodapé no fim e cabeçalho de tabela repetível.
import { buildBalanco, fillStatusFor, makeEditableHtml } from './wordDocs';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}

const escritorio = {
  nome: 'Gabinete Teste', corPrimaria: '#0677FF', localEscritorio: 'Leiria', tipo: 'singular',
} as unknown as OfficeSettings;

/** Empresa fictícia com contabilidade (e abertura / Previsão opcionais). */
function emp(
  cont: Record<string, number | boolean>,
  ab?: Record<string, number>,
  previsa?: Record<string, number>,
): EmpresaRecord {
  return {
    id: 't', nome: 'Fixture, Lda', nif: '500000000', createdAt: 0, updatedAt: 0, sims: {},
    previsa: previsa ?? {},
    profile: {
      contabilidade: cont,
      ...(ab ? { contabilidadeAbertura: ab } : {}),
    },
  } as unknown as EmpresaRecord;
}

function decode(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&mdash;/g, '—')
    .replace(/&#8212;/g, '—')
    .replace(/&ne;/g, '≠')
    .replace(/&ccedil;/g, 'ç').replace(/&atilde;/g, 'ã').replace(/&otilde;/g, 'õ')
    .replace(/&eacute;/g, 'é').replace(/&oacute;/g, 'ó').replace(/&iacute;/g, 'í')
    .replace(/&uacute;/g, 'ú').replace(/&ecirc;/g, 'ê').replace(/&aacute;/g, 'á')
    .replace(/&agrave;/g, 'à').replace(/&ordm;/g, 'º')
    .trim();
}

const DASH = '—'.repeat(7);

/** Linhas da tabela do balanço (fora do <style>), já descodificadas. */
function linhas(html: string): { label: string; cells: string[] }[] {
  const body = html.slice(html.indexOf('<body>'));
  const table = body.slice(body.indexOf('<table'), body.indexOf('</table>') + 8);
  const out: { label: string; cells: string[] }[] = [];
  for (const m of table.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)) {
    const cells = [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c => decode(c[1]));
    if (cells.length >= 4 && cells[0] !== 'Rubricas') out.push({ label: cells[0], cells: cells.slice(1) });
  }
  return out;
}

/** Células [Notas, N, N-1] da primeira linha cujo rótulo começa por `prefixo`. */
function linha(html: string, prefixo: string, ocorrencia = 0): string[] | null {
  const found = linhas(html).filter(l => l.label.startsWith(prefixo));
  return found[ocorrencia]?.cells ?? null;
}

function iguais(label: string, obtido: string[] | null, esperado: string[]) {
  ok(label, !!obtido && JSON.stringify(obtido) === JSON.stringify(esperado));
  if (!obtido || JSON.stringify(obtido) !== JSON.stringify(esperado)) {
    console.error(`    esperado: ${JSON.stringify(esperado)}\n    obtido:   ${JSON.stringify(obtido)}`);
  }
}

/** Só o conteúdo do documento (sem <style>) — para procurar texto visível. */
const visivel = (html: string) => html.replace(/<style[\s\S]*?<\/style>/, '');

// ── A) equilibrado (Ativo 20.000 = CP 10.000 + Passivo 10.000) ────────────────
const A = buildBalanco(emp({
  ativoFixoTangivel: 10000, inventarios: 5000, clientes: 3000, caixaDepositos: 2000,
  capitalRealizado: 5000, reservasResultadosTransitados: 2000, resultadoLiquido: 3000,
  financiamentosObtidos: 5000, fornecedores: 5000,
}), escritorio);
iguais('A: Total do ativo', linha(A, 'Total do ativo'), ['', '20.000,00', DASH]);
iguais('A: Total do capital próprio', linha(A, 'Total do capital próprio'), ['', '10.000,00', DASH]);
iguais('A: Total do passivo', linha(A, 'Total do passivo'), ['', '10.000,00', DASH]);
iguais('A: Total do capital próprio e do passivo', linha(A, 'Total do capital próprio e do passivo'), ['', '20.000,00', DASH]);
ok('A: equilibrado não mostra aviso', !/Balan&ccedil;o (n&atilde;o fecha|incompleto)/.test(visivel(A)));

// ── B) provisões entram no passivo + desequilíbrio avisado ─────────────────────
const B = buildBalanco(emp({ clientes: 1000, caixaDepositos: 500, fornecedores: 800, capitalRealizado: 1000, provisoes: 200 }), escritorio);
iguais('B: linha Provisões', linha(B, 'Provisões'), ['', '200,00', DASH]);
iguais('B: Total do passivo inclui provisões', linha(B, 'Total do passivo'), ['', '1.000,00', DASH]);
iguais('B: Total do capital próprio e do passivo', linha(B, 'Total do capital próprio e do passivo'), ['', '2.000,00', DASH]);
ok('B: aviso visível de desequilíbrio', B.includes('class="aviso"') && visivel(B).includes('Balan&ccedil;o n&atilde;o fecha'));
ok('B: aviso indica a diferença exata (500,00)', visivel(B).includes('diferen&ccedil;a de 500,00'));

// B2) SAF-T típico sem fecho 818: CP+Passivo 12.500 ≠ Ativo 12.000 → aviso.
const B2 = buildBalanco(emp({
  ativoFixoTangivel: 8000, clientes: 2500, caixaDepositos: 1500, capitalRealizado: 5000,
  reservasResultadosTransitados: 1000, resultadoLiquido: 0, financiamentosObtidos: 4000,
  fornecedores: 2000, estadoOutrosPassivo: 500,
}), escritorio);
iguais('B2: Total do ativo', linha(B2, 'Total do ativo'), ['', '12.000,00', DASH]);
iguais('B2: Total do passivo', linha(B2, 'Total do passivo'), ['', '6.500,00', DASH]);
iguais('B2: Total do capital próprio e do passivo', linha(B2, 'Total do capital próprio e do passivo'), ['', '12.500,00', DASH]);
ok('B2: aviso de 500,00', B2.includes('class="aviso"') && visivel(B2).includes('diferen&ccedil;a de 500,00'));

// ── C) zeros reais aparecem como 0,00 ─────────────────────────────────────────
const C = buildBalanco(emp({ ativoFixoTangivel: 0, clientes: 1500, caixaDepositos: 0, capitalRealizado: 1500, fornecedores: 0 }), escritorio);
iguais('C: Ativos fixos = 0,00', linha(C, 'Ativos fixos'), ['', '0,00', DASH]);
iguais('C: Caixa e depósitos = 0,00', linha(C, 'Caixa e dep'), ['', '0,00', DASH]);
iguais('C: Fornecedores = 0,00', linha(C, 'Fornecedores'), ['', '0,00', DASH]);
iguais('C: Total do ativo', linha(C, 'Total do ativo'), ['', '1.500,00', DASH]);
iguais('C: Total do passivo = 0,00', linha(C, 'Total do passivo'), ['', '0,00', DASH]);
iguais('C: Total CP+Passivo', linha(C, 'Total do capital próprio e do passivo'), ['', '1.500,00', DASH]);
ok('C: equilibrado (1.500 = 1.500) sem aviso', !/Balan&ccedil;o (n&atilde;o fecha|incompleto)/.test(visivel(C)));

// ── D) resultado líquido real 0 nunca é trocado por estimativa ─────────────────
const D = buildBalanco(emp({ caixaDepositos: 1000, capitalRealizado: 1000, resultadoLiquido: 0 }, undefined, { periodo: 2025, rai_711: 500 }), escritorio);
iguais('D: RL real 0 → 0,00', linha(D, 'Resultado l'), ['', '0,00', DASH]);
iguais('D: Total do capital próprio = 1.000,00', linha(D, 'Total do capital próprio'), ['', '1.000,00', DASH]);
ok('D: sem marca de estimativa', !visivel(D).includes('estimativa Previs'));
const D2 = buildBalanco(emp({ caixaDepositos: 1000, capitalRealizado: 1000, resultadoLiquido: 0 }, undefined, { periodo: 2025, rai_711: 500, rai_62: 120 }), escritorio);
iguais('D2: RL real 0 com Previsão preenchida → 0,00', linha(D2, 'Resultado l'), ['', '0,00', DASH]);
ok('D2: sem marca de estimativa', !visivel(D2).includes('estimativa Previs'));
// SAF-T importado com tudo a zero: zeros são reais (0,00), não "sem dados".
const D0 = buildBalanco(emp({ saftImportado: true, caixaDepositos: 0, capitalRealizado: 0, resultadoLiquido: 0 }), escritorio);
iguais('D0: SAF-T a zeros → RL 0,00', linha(D0, 'Resultado l'), ['', '0,00', DASH]);
iguais('D0: SAF-T a zeros → Total do ativo 0,00', linha(D0, 'Total do ativo'), ['', '0,00', DASH]);
iguais('D0: SAF-T a zeros → Total CP+Passivo 0,00', linha(D0, 'Total do capital próprio e do passivo'), ['', '0,00', DASH]);
ok('D0: 0 = 0 não mostra aviso', !/Balan&ccedil;o (n&atilde;o fecha|incompleto)/.test(visivel(D0)));

// ── D3) sem RL na contabilidade → estimativa do Previsão (RAI − imposto) ───────
// 2025, PME, regime geral: 50.000 × 16% + excedente × 20%.
const estimado = (vendas: number, fse: number) => buildBalanco(
  emp({ caixaDepositos: 1000, capitalRealizado: 1000 }, undefined, { periodo: 2025, rai_711: vendas, rai_62: fse }), escritorio,
);
const D3 = estimado(100000, 20000); // RAI 80.000 − IRC 14.000 = 66.000
iguais('D3: RL estimado 66.000,00', linha(D3, 'Resultado l'), ['', '66.000,00', DASH]);
ok('D3: linha marca "(estimativa Previsão)"', (linha(D3, 'Resultado l') !== null) && /estimativa Previs/.test(decode(visivel(D3)).split('Resultado líquido do período')[1]?.split('\n')[0] ?? ''));
iguais('D3: Total do capital próprio inclui RL estimado', linha(D3, 'Total do capital próprio'), ['', '67.000,00', DASH]);
ok('D3: nota de estimativa no documento', visivel(D3).includes('estimativa do Previs&atilde;o'));
iguais('D3: RL estimado 50k/10k → 33.600,00', linha(estimado(50000, 10000), 'Resultado l'), ['', '33.600,00', DASH]);
iguais('D3: RL estimado 200k/150k → 42.000,00', linha(estimado(200000, 150000), 'Resultado l'), ['', '42.000,00', DASH]);
// RAI manual do Modelo 22 (c701) continua a mandar quando está preenchido.
const D4 = buildBalanco(emp({ caixaDepositos: 1000, capitalRealizado: 1000 }, undefined,
  { periodo: 2025, useRaiCalc: 0, c701_rai: 90000, rai_711: 100000, rai_62: 20000 }), escritorio);
iguais('D4: RAI manual 90.000 − IRC 16.000 = 74.000,00', linha(D4, 'Resultado l'), ['', '74.000,00', DASH]);

// ── E) coluna N-1: abertura parcial e zeros reais ─────────────────────────────
const E = buildBalanco(emp(
  { clientes: 1500, caixaDepositos: 500, capitalRealizado: 2000 },
  { clientes: 500, caixaDepositos: 0, capitalRealizado: 1000 },
), escritorio);
iguais('E: Clientes N / N-1', linha(E, 'Clientes'), ['', '1.500,00', '500,00']);
iguais('E: Caixa N / N-1 (zero real da abertura → 0,00)', linha(E, 'Caixa e dep'), ['', '500,00', '0,00']);
iguais('E: Total do ativo N / N-1', linha(E, 'Total do ativo'), ['', '2.000,00', '500,00']);
iguais('E: Capital realizado N / N-1', linha(E, 'Capital realizado'), ['', '2.000,00', '1.000,00']);
iguais('E: Total do capital próprio N / N-1', linha(E, 'Total do capital próprio'), ['', '2.000,00', '1.000,00']);
iguais('E: Fornecedores sem dados → traço nas duas colunas', linha(E, 'Fornecedores'), ['', DASH, DASH]);
ok('E: nota diz que N-1 vem da abertura', decode(visivel(E)).includes('a coluna de 2024 vem dos saldos de abertura do SAF-T'));

// E2) sem abertura: coluna N-1 nunca fica com células vazias.
const E2 = buildBalanco(emp({ clientes: 1500, caixaDepositos: 500, capitalRealizado: 2000 }), escritorio);
iguais('E2: Clientes N-1 sem dados → traço', linha(E2, 'Clientes'), ['', '1.500,00', DASH]);
iguais('E2: Total do ativo N-1 sem dados → traço', linha(E2, 'Total do ativo'), ['', '2.000,00', DASH]);
iguais('E2: Capital realizado N-1 sem dados → traço', linha(E2, 'Capital realizado'), ['', '2.000,00', DASH]);
iguais('E2: Total do passivo N-1 sem dados → traço', linha(E2, 'Total do passivo'), ['', DASH, DASH]);
ok('E2: nota avisa que o ano anterior não está disponível', decode(visivel(E2)).includes('ano anterior (2024) não disponível'));
ok('E2: colunas N e N-1 sem células vazias (sem dados = traço)', linhas(E2).every(l => l.cells[1] !== '' && l.cells[2] !== ''));
// A coluna Notas fica em branco de propósito (para a contabilista preencher).
ok('Notas continua em branco (para preencher à mão)', linhas(E2).every(l => l.cells[0] === ''));

// ── G) só ativo preenchido: totais em falta mostram traço + aviso incompleto ──
const G = buildBalanco(emp({ caixaDepositos: 700 }), escritorio);
iguais('G: Total do ativo 700,00', linha(G, 'Total do ativo'), ['', '700,00', DASH]);
iguais('G: Total do capital próprio → traço', linha(G, 'Total do capital próprio'), ['', DASH, DASH]);
iguais('G: Total do passivo → traço', linha(G, 'Total do passivo'), ['', DASH, DASH]);
iguais('G: Total CP+Passivo → traço', linha(G, 'Total do capital próprio e do passivo'), ['', DASH, DASH]);
ok('G: aviso de balanço incompleto', G.includes('class="aviso"') && visivel(G).includes('Balan&ccedil;o incompleto'));

// ── H) perfil por omissão (tudo zero, sem SAF-T) = sem dados, não 0,00 ────────
const H = buildBalanco(emp({ ativoFixoTangivel: 0, clientes: 0, caixaDepositos: 0, capitalRealizado: 0, fornecedores: 0 }), escritorio);
ok('H: perfil todo a zeros não inventa "0,00"', !visivel(H).includes('0,00'));
iguais('H: Total do ativo → traço', linha(H, 'Total do ativo'), ['', DASH, DASH]);
iguais('H: Ativos fixos → traço', linha(H, 'Ativos fixos'), ['', DASH, DASH]);
ok('H: sem aviso de desequilíbrio quando não há dados', !/Balan&ccedil;o (n&atilde;o fecha|incompleto)/.test(visivel(H)));

// ── Negativos entre parêntesis ────────────────────────────────────────────────
const N = buildBalanco(emp({ caixaDepositos: 100, capitalRealizado: 150, resultadoLiquido: -50 }), escritorio);
iguais('N: RL negativo entre parêntesis', linha(N, 'Resultado l'), ['', '(50,00)', DASH]);
iguais('N: Total do capital próprio 100,00', linha(N, 'Total do capital próprio'), ['', '100,00', DASH]);

// ── F) estrutura: assinaturas, rodapé, thead, cabeçalho, .doc ─────────────────
const corpo = A.slice(A.indexOf('<body>') + 6, A.indexOf('</body>'));
ok('F: bloco de assinaturas no corpo', /class="sigs"/.test(corpo));
ok('F: assinatura da Gerência', A.includes('(Ger&ecirc;ncia)'));
ok('F: assinatura do Contabilista Certificado', A.includes('(Contabilista Certificado)'));
ok('F: rodapé é o último elemento do body', /class="ftr">[^<]*<\/div>\s*$/.test(corpo.trim()));
ok('F: um único rodapé no corpo', (corpo.match(/class="ftr"/g) || []).length === 1);
ok('F: cabeçalho da tabela em <thead> (repete em quebra de página)', /<thead><tr><th[^>]*>Rubricas<\/th>[\s\S]*?<\/thead>/.test(corpo));
ok('F: colunas Rubricas | Notas | 2025 | 2024', /Rubricas<\/th>[\s\S]*?Notas<\/th>[\s\S]*?2025<\/th>[\s\S]*?2024<\/th>/.test(corpo));
ok('F: título do documento', decode(corpo).includes('Balanço em 31 de dezembro de 2025'));
ok('F: indicação (em euros)', corpo.includes('(em euros)'));
ok('F: barra de controlo com Exercício/Moeda/Emissão/Versão', decode(corpo).includes('Exercício 2025') && decode(corpo).includes('Moeda EUR') && decode(corpo).includes('Versão 1'));
ok('F: CSS de aviso presente', A.includes('.aviso {'));
ok('F: CSS @page presente no HTML', /@page\s*\{/.test(A));
ok('F: Word shell com namespaces e ProgId', A.includes('xmlns:w="urn:schemas-microsoft-com:office:word"') && A.includes('content="Word.Document"'));
const editavel = makeEditableHtml(A);
ok('F: preview editável continua a funcionar (contenteditable)', editavel.includes('contenteditable="true"') && editavel.includes('class="editing"'));

// ── Estado de preenchimento (badge) ───────────────────────────────────────────
ok('badge: perfil por omissão → modelo', fillStatusFor('balanco', emp({ ativoFixoTangivel: 0, clientes: 0 }), escritorio) === 'modelo');
ok('badge: poucos campos → parcial', fillStatusFor('balanco', emp({ caixaDepositos: 700 }), escritorio) === 'parcial');
ok('badge: 6+ campos → completo', fillStatusFor('balanco', emp({
  ativoFixoTangivel: 8000, clientes: 2500, caixaDepositos: 1500, capitalRealizado: 5000,
  reservasResultadosTransitados: 1000, financiamentosObtidos: 4000,
}), escritorio) === 'completo');

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do Balanço passaram.');
