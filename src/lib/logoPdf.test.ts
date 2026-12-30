// Testes do logótipo nos documentos PDF (jsPDF). Correr: node --import tsx src/lib/logoPdf.test.ts
import { jsPDF } from 'jspdf';
import { dimensionarLogoPdf, desenharLogoPdf } from './logoPdf';

let fails = 0;
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`? ${label}`); } else console.log(`OK ${label}`); }
function eq(label: string, got: unknown, exp: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(exp)) { fails++; console.error(`? ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`); }
  else console.log(`OK ${label} = ${JSON.stringify(got)}`);
}

// PNG 1x1 válido (base64) para o teste de integração com o jsPDF.
const PNG_1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// A: logótipo horizontal (420×120) cabe na largura e mantém a proporção.
{
  const d = dimensionarLogoPdf(420, 120, 34, 10.5)!;
  ok('A: existe', !!d);
  eq('A: largura máxima usada', Math.round(d.w * 100) / 100, 34);
  eq('A: altura proporcional (34 / 3,5)', Math.round(d.h * 100) / 100, 9.71);
  ok('A: não passa a caixa', d.w <= 34 && d.h <= 10.5);
}

// B: logótipo vertical (200×400) cabe na altura e mantém a proporção.
{
  const d = dimensionarLogoPdf(200, 400, 34, 10.5)!;
  eq('B: altura máxima usada', d.h, 10.5);
  eq('B: largura proporcional', d.w, 5.25);
  ok('B: não passa a caixa', d.w <= 34 && d.h <= 10.5);
}

// C: quadrado fica quadrado e limitado ao lado menor da caixa.
{
  eq('C: quadrado em caixa 34×10,5', dimensionarLogoPdf(100, 100, 34, 10.5), { w: 10.5, h: 10.5 });
  eq('C: quadrado em caixa 30×10', dimensionarLogoPdf(600, 600, 30, 10), { w: 10, h: 10 });
}

// D: fronteiras — dimensões inválidas ou zero nunca rebentam nem desenham.
{
  eq('D: largura zero', dimensionarLogoPdf(0, 120, 34, 10.5), null);
  eq('D: altura negativa', dimensionarLogoPdf(420, -1, 34, 10.5), null);
  eq('D: NaN', dimensionarLogoPdf(NaN, 120, 34, 10.5), null);
  eq('D: caixa zero', dimensionarLogoPdf(420, 120, 0, 10.5), null);
}

// E: integração com jsPDF — horizontal devolve a largura da caixa; inválidos
// devolvem 0 sem lançar (o documento segue só com o nome do escritório).
{
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const w = desenharLogoPdf(doc, PNG_1x1, 16, 10, 34, 10.5);
  ok('E: quadrado 1×1 desenha e devolve largura > 0', w > 0 && w <= 10.5 + 1e-9);
  eq('E: sem logo → 0', desenharLogoPdf(doc, '', 16, 10, 34, 10.5), 0);
  eq('E: SVG → 0 (não suportado pelo jsPDF)', desenharLogoPdf(doc, 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', 16, 10, 34, 10.5), 0);
  eq('E: data URL inválido → 0', desenharLogoPdf(doc, 'data:image/png;base64,AAAA', 16, 10, 34, 10.5), 0);
}

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nlogoPdf: todos os testes passaram');
