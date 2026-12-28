// Testes do PDF do Previsão (Modelo 22). Correr: node --import tsx src/lib/previsaPdf.test.ts
import { criarPrevisãoPdf } from './previsaPdf';
import { defaultPreviSaState } from '../previSaState';

let fails = 0;
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`); }
function eq(label: string, got: unknown, exp: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(exp)) { fails++; console.error(`✗ ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`); }
  else console.log(`✓ ${label} = ${JSON.stringify(got)}`);
}

const esc = {
  nome: 'Gabinete Teste, Lda.', nif: '507654321', email: 'geral@teste.pt', telefone: '+351 210 000 000',
  morada: 'Rua 1', codigoPostal: '1250-146', localidade: 'Lisboa', corPrimaria: '#0B5FFF',
};
// Estado realista sem depreciações, sem PPC e sem prejuízos: o "Como ler este
// resumo" empurra o título «Indicadores» para o fim da página 1.
const base: any = {
  ...defaultPreviSaState(),
  designacao: 'Silva & Costa, Lda.', nif: '509123456', periodo: 2026, regime: 'geral', isPME: true, territorio: 'continental', useRaiCalc: true,
  rai_711: 120000, rai_712: 30000, rai_72: 180000, rai_75: 5000, rai_76: 0, rai_78: 0, rai_79: 3000,
  rai_cmv: 110000, rai_62: 65000, rai_63: 90000, rai_64: 0, rai_68: 4000, rai_69: 6000,
  c702: 2000, c704: 1000, c709: 2500, c710: 1200, c711: 800, c713: 300, c754: 900, c755: 400,
  retencoesFonte: 1500, pcPagamentos: 4000, beneficiosFiscais: 0, taxaDerramaMunicipal: 0.015,
  ppcPrestacaoAno: 0, ppcPago1: true, ppcPago2: true, volumeNegocios: 335000, viaturas: [],
  ta_lucrosDistribuidos: 20000, prej_2022: 0,
};
type Doc = { getNumberOfPages(): number; internal: { pages: string[][] } };
const paginas = (d: Doc): string[] => Array.from({ length: d.getNumberOfPages() }, (_, i) => d.internal.pages[i + 1].join('\n'));

// ── A: título «Indicadores» nunca fica órfão no fundo de uma página
{
  const doc = criarPrevisãoPdf(base, 'Silva & Costa, Lda.', esc) as unknown as Doc;
  const ps = paginas(doc);
  eq('A: 2 páginas', ps.length, 2);
  const pIndic = ps.findIndex((p) => p.includes('Indicadores'));
  const pCaixa = ps.findIndex((p) => p.includes('Margem antes de impostos'));
  ok('A: título «Indicadores» existe', pIndic >= 0);
  ok('A: título e caixa dos indicadores na MESMA página', pIndic === pCaixa);
  ok('A: página 1 não acaba com o título órfão', !ps[0].includes('Indicadores'));
  const rot = ps.map((p) => (p.match(/Página \d+ de \d+/) || [''])[0]);
  ok('A: rodapé "Página X de Y" em todas as páginas', rot.every((r, i) => r === `Página ${i + 1} de ${ps.length}`));
}

// ── B: 「Como ler este resumo」 também não fica sozinho no fundo
{
  for (const [nome, over] of [
    ['base', {}],
    ['sem ppc e sem beneficios', { ppcPrestacaoAno: 0, beneficiosFiscais: 0 }],
    ['com prejuizo', { prej_2022: 20000, prej_2022_elegivel: true }],
  ] as Array<[string, any]>) {
    const doc = criarPrevisãoPdf({ ...base, ...over }, 'Silva & Costa, Lda.', esc) as unknown as Doc;
    for (const p of paginas(doc)) {
      const linhas = p.split('\n').map((l) => l.trim()).filter(Boolean);
      // ignora o rodapé (últimas 2 linhas: nota + página)
      const corpo = linhas.slice(0, -2);
      ok(`B (${nome}): «Como ler este resumo» não é a última linha da página`, corpo[corpo.length - 1] !== 'Como ler este resumo');
      ok(`B (${nome}): «Indicadores» não é a última linha da página`, corpo[corpo.length - 1] !== 'Indicadores');
    }
  }
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do PDF do Previsão passaram.');
