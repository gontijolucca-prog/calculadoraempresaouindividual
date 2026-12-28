// Testes dos helpers do PDF. Correr: npx tsx src/lib/reportPdf.test.ts
import { paginarLinhas, slugFicheiro, formatarEuros, sanitizePdf, RelatorioPdf } from './reportPdf';

let fails = 0;
function eq(label: string, got: unknown, exp: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(exp)) { fails++; console.error(`✗ ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`); }
  else console.log(`✓ ${label} = ${JSON.stringify(got)}`);
}
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`); }

// ── A: paginação
eq('A: uma página', paginarLinhas(3, 10, 100), [3]);
eq('A: exatamente no limite', paginarLinhas(10, 10, 100), [10]);
eq('A: duas páginas', paginarLinhas(11, 10, 100), [10, 1]);
eq('A: três páginas', paginarLinhas(25, 10, 100), [10, 10, 5]);
eq('A: sem linhas', paginarLinhas(0, 10, 100), []);
eq('A: linha maior que a página ainda paga', paginarLinhas(2, 500, 100), [1, 1]);

// ── B: nomes de ficheiro
eq('B: acentos e espaços', slugFicheiro('Relatório de Simulação — Empresa A'), 'Relatorio-de-Simulacao-Empresa-A');
eq('B: vazio cai no nome base', slugFicheiro('   '), 'Estudo360');
ok('B: tamanho máximo', slugFicheiro('a'.repeat(300)).length <= 90);

// ── C: euros pt-PT
ok('C: euros com símbolo', formatarEuros(1234.5).includes('€'));
ok('C: inválido vira 0', formatarEuros(Number.NaN).includes('0'));

// ── D: gerar PDF real (jsPDF corre em Node) e crescer em páginas
{
  const pdf = new RelatorioPdf({
    titulo: 'Simulação de teste',
    subtitulo: 'Relatório gerado nos testes',
    cliente: 'Empresa A',
    nif: '123456789',
    escritorio: { nome: 'Gabinete Teste', corPrimaria: '#0677FF' },
  });
  pdf.seccao('Parâmetros').tabela([{ label: 'Preço', valor: '30 000 €' }, { label: 'Prazo', valor: '48 meses' }]);
  pdf.seccao('Resultado').tabela([{ label: 'TA', valor: '1 234 €' }], { destaquePrimeira: true });
  pdf.seccao('Mapa').matriz(['Cliente', 'JAN', 'FEV', 'MAR'], [['Empresa A', '—', '✓', '✕']]);
  pdf.nota('Valores indicativos.');
  eq('D: inicia com 1 página', pdf.numeroPaginas, 1);
  for (let i = 0; i < 60; i++) pdf.tabela([{ label: `Linha ${i}`, valor: '1 000 €' }]);
  ok('D: cresce para várias páginas', pdf.numeroPaginas > 1);
}

// ── E: regra "uma folha" — o save() encolhe até caber
{
  const grande = new RelatorioPdf({ titulo: 'Simulação grande', cliente: 'Empresa A', nif: '501234567' });
  grande.seccao('Parâmetros');
  for (let i = 0; i < 45; i++) grande.tabela([{ label: `Parâmetro ${i}`, valor: `${i * 10} €` }]);
  grande.seccao('Mapa');
  grande.matriz(['Cliente', 'JAN', 'FEV'], [['A', 'OK', 'X'], ['B', 'X', 'OK']]);
  grande.nota('Valores indicativos.');
  ok('E: em tamanho normal passaria de uma página', grande.numeroPaginas > 1);
  eq('E: página final = 1', grande.paginasFinais(), 1);
  ok('E: fator dentro do piso', grande.fatorFinal() >= 0.72 && grande.fatorFinal() <= 1);
}

// ── F: relatório curto fica no tamanho normal
{
  const curto = new RelatorioPdf({ titulo: 'Curto' });
  curto.seccao('Resumo').tabela([{ label: 'Total', valor: '100 €' }]);
  eq('F: curto continua em fator 1', curto.fatorFinal(), 1);
  eq('F: curto numa página', curto.paginasFinais(), 1);
}

// ── G: matriz gigante nunca sai em 2 páginas (trunca com aviso)
{
  const m = new RelatorioPdf({ titulo: 'Mapa enorme', paisagem: true });
  const linhas = Array.from({ length: 120 }, (_, i) => [`Cliente ${i}`, 'OK', 'X', 'OK']);
  m.matriz(['Cliente', 'JAN', 'FEV', 'MAR'], linhas);
  eq('G: matriz de 120 linhas fica numa folha', m.paginasFinais(), 1);
}

// ── J: sanitizePdf preserva o que existe na WinAnsi (P1.3/D12) ──
eq('J: preserva travessão, meia-risca, ×, •, …, € e acentos', sanitizePdf('Aquisição — 7,0% × 2 – nota • … € ç ã'), 'Aquisição — 7,0% × 2 – nota • … € ç ã');
eq('J: converte só glifos ausentes da WinAnsi', sanitizePdf('✓ ✔ ✕ ✖ → ← ⊘'), 'OK OK X X -> <- N/A');

// ── K: multi-página real não encolhe nem trunca ──
{
  const pdf = new RelatorioPdf({ titulo: 'Relatório IMT', multipagina: true, rodape: 'Estimativa indicativa — não substitui o Contabilista Certificado.' });
  pdf.seccao('Parâmetros').tabela([{ label: 'Valor', valor: '200 000,00 €' }]);
  pdf.destaques([{ label: 'Total de impostos', valor: '5 142,04 €' }, { label: 'IMT', valor: '3 542,04 €' }, { label: 'Imposto de Selo', valor: '1 600,00 €' }]);
  for (let i = 0; i < 60; i++) pdf.tabela([{ label: `Linha ${i}`, valor: '1 000 €' }]);
  pdf.nota('Pressupostos e limitações: texto longo que tem de sair completo na última página.');
  ok('K: multi-página usa fator 1', pdf.fatorFinal() === 1);
  ok('K: multi-página tem várias páginas', pdf.paginasFinais() > 1);
  ok('K: bytes gerados', pdf.paraBytes().length > 1000);
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do PDF passaram.');

// ── H: tamanho físico A4 e conteúdo acima do rodapé
{
  const pdf = new RelatorioPdf({ titulo: 'A4 físico', cliente: 'Empresa A', nif: '501234560' });
  pdf.seccao('Tabela');
  for (let i = 0; i < 40; i++) pdf.tabela([{ label: `Linha ${i}`, valor: '1 000 €' }]);
  const anyp = pdf as unknown as { escolherParaUmaFolha: () => { doc: { internal: { pageSize: { getWidth(): number; getHeight(): number } } } } };
  const { doc } = anyp.escolherParaUmaFolha();
  const w = doc.internal.pageSize.getWidth();
  const h = doc.internal.pageSize.getHeight();
  ok('H: largura A4 210 mm', Math.abs(w - 210) < 0.5);
  ok('H: altura A4 297 mm', Math.abs(h - 297) < 0.5);
  eq('H: uma só página', pdf.paginasFinais(), 1);
}

// ── I: paisagem também é A4 físico (297×210)
{
  const pdf = new RelatorioPdf({ titulo: 'Mapa A4 paisagem', paisagem: true });
  pdf.seccao('Mapa');
  pdf.matriz(['Cliente', 'JAN', 'FEV'], [['A', 'OK', 'X'], ['B', 'X', 'OK']]);
  const anyp = pdf as unknown as { escolherParaUmaFolha: () => { doc: { internal: { pageSize: { getWidth(): number; getHeight(): number } } } } };
  const { doc } = anyp.escolherParaUmaFolha();
  ok('I: largura A4 paisagem 297 mm', Math.abs(doc.internal.pageSize.getWidth() - 297) < 0.5);
  ok('I: altura A4 paisagem 210 mm', Math.abs(doc.internal.pageSize.getHeight() - 210) < 0.5);
}

// ── J: matriz logo a seguir a uma tabela que acaba no fundo da página não
// deixa o cabeçalho da matriz órfão (colado ao rodapé) na página anterior.
{
  const pdf = new RelatorioPdf({
    titulo: 'Tabela seguida de matriz',
    escritorio: { nome: 'Gabinete Teste', corPrimaria: '#0677FF' },
    multipagina: true,
  });
  pdf.seccao('Tabela longa');
  pdf.tabela(Array.from({ length: 27 }, (_, i) => ({ label: `Linha ${i + 1}`, valor: `${(i + 1) * 10} €` })));
  pdf.matriz(['Cliente', 'JAN', 'FEV', 'MAR'], [['Cliente 1', 'OK', 'N/A', '-']]);
  pdf.nota('Fim.');
  const anyp = pdf as unknown as { doc: { internal: { pages: string[][] } } };
  const p1 = anyp.doc.internal.pages[1].join('\n');
  const p2 = anyp.doc.internal.pages[2].join('\n');
  ok('J: cabeçalho da matriz não sai no fundo da página 1', !p1.includes('JAN'));
  ok('J: cabeçalho da matriz sai no topo da página 2', p2.includes('JAN') && p2.includes('Cliente 1'));
  eq('J: tabela + matriz ocupa 2 páginas', pdf.numeroPaginas, 2);
}

// ── K: as linhas de um parágrafo nunca enchem a mancha a 100% da largura
// medida pelo jsPDF (a tabela Helvetica dele é arredondada e o texto real sai
// até ~1,1% mais largo; sem folga, a linha passava a margem direita).
{
  const p = new RelatorioPdf({ titulo: 'Paragrafo', escritorio: { nome: 'Gabinete Teste', corPrimaria: '#0677FF' } });
  const texto = Array.from({ length: 500 }, (_, i) => 'a'.repeat(1 + (i * 7) % 9)).join(' ');
  (p as unknown as { _paragrafo(t: string): void })._paragrafo(texto);
  const doc = (p as unknown as { doc: { internal: { pages: string[][] }; getTextWidth(t: string): number } }).doc;
  const stream = doc.internal.pages[1].join('\n');
  const larguras: number[] = [];
  for (const m of stream.matchAll(/\(([^)]*)\) Tj/g)) larguras.push(doc.getTextWidth(m[1]));
  ok('K: parágrafo com várias linhas', larguras.length >= 3);
  const maxW = Math.max(...larguras);
  const util = 210 - 18 * 2;
  ok(`K: maior linha medida ${maxW.toFixed(1)}mm <= ${(util * 0.986).toFixed(1)}mm (folga p/ o erro do jsPDF)`, maxW <= util * 0.986);
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes do PDF passaram.');
