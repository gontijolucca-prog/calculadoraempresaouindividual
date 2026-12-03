// Casos-teste golden do IMT + Imposto de Selo. Correr: npx tsx src/lib/imt.test.ts
// Anti-regressão. Valores ⚠ a confirmar por um contabilista (escalões CIMT 2026,
// limites do IMT Jovem) — ver AUDITORIA-FISCAL-PENDENTE.md. Selo TGIS 1.1 = 0,8%.

import { calcIMT } from './imt';

let fails = 0;
function approx(label: string, got: number, exp: number, tol = 0.02) {
  const ok = Math.abs(got - exp) <= tol;
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got.toFixed(2)}`); }
  else console.log(`✓ ${label} = ${got.toFixed(2)}`);
}
function is(label: string, got: unknown, exp: unknown) {
  const ok = got === exp;
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got}`); }
  else console.log(`✓ ${label} = ${got}`);
}

// ── A: HPP 100 000 € (1.º escalão 0%) → isento de IMT ──
{
  const r = calcIMT(100000, 'hpp', 'continente', false, 40);
  approx('A: IMT = 0', r.imt, 0);
  approx('A: Imposto Selo (0,8%)', r.impostoSelo, 800);
  is('A: isento', r.isento, true);
}

// ── B: HPP 200 000 € (4.º escalão 7%, dedução 10 457,96) ──
{
  const r = calcIMT(200000, 'hpp', 'continente', false, 40);
  approx('B: IMT', r.imt, 3542.04);
  approx('B: total (IMT + Selo)', r.total, 5142.04);
}

// ── C: Habitação secundária 200 000 € (7%, dedução 9 394,50 — tabela II) ──
{
  const r = calcIMT(200000, 'habitacao', 'continente', false, 40);
  approx('C: IMT', r.imt, 4605.50);
}

// ── D: Prédio rústico 100 000 € → taxa plana 5% ──
{
  const r = calcIMT(100000, 'rustico', 'continente', false, 40);
  approx('D: IMT (5%)', r.imt, 5000);
}

// ── E: Prédio urbano outros fins 100 000 € → taxa plana 6,5% ──
{
  const r = calcIMT(100000, 'urbano_outros', 'continente', false, 40);
  approx('E: IMT (6,5%)', r.imt, 6500);
}

// ── F: IMT Jovem ≤35, HPP, 1.ª habitação, 300 000 € → isenção total ──
{
  const r = calcIMT(300000, 'hpp', 'continente', true, 30);
  approx('F: IMT = 0 (isento jovem)', r.imt, 0);
  approx('F: Selo = 0 (isento jovem)', r.impostoSelo, 0);
  is('F: isentoJovem', r.isentoJovem, true);
}

// ── G: IMT Jovem 400 000 € (acima da isenção, ≤ limite redução) → IMT marginal ──
// IMT(400k) − IMT(330 539) = redução parcial; Selo isento.
{
  const r = calcIMT(400000, 'hpp', 'continente', true, 30);
  approx('G: IMT Jovem (redução parcial)', r.imt, 5556.88);
  approx('G: Selo sobre o excedente (0,8%)', r.impostoSelo, 555.69);
}

// ── H: IMT Jovem acima do teto de redução (660 982 €) → sem benefício:
// IMT normal (taxa única 6% acima de 660 982 €) + Selo 0,8% normal.
{
  const r = calcIMT(700000, 'hpp', 'continente', true, 30);
  approx('H: IMT normal (6% plano)', r.imt, 42000);
  approx('H: Selo 0,8% normal', r.impostoSelo, 5600);
  approx('H: total', r.total, 47600);
  is('H: sem benefício jovem', r.isentoJovem, false);
}

// ── I: Madeira — tabela regional escala limites e deduções (continuidade) ──
{
  const limiteHppMadeira = 106346 * 1.25; // 132 932,50 €
  const noLimite = calcIMT(limiteHppMadeira, 'hpp', 'madeira', true, 40);
  approx('I: Madeira no limite do 1.º escalão = 0', noLimite.imt, 0);
  const acima = calcIMT(limiteHppMadeira + 0.01, 'hpp', 'madeira', true, 40);
  approx('I: Madeira logo acima do limite = ~0 (sem salto)', acima.imt, 0, 1);
  const meio = calcIMT(140000, 'hpp', 'madeira', true, 40);
  // 2% × 140 000 − 2 126,92×1,25 (2 658,65) = 141,35 €
  approx('I: Madeira 2.º escalão com dedução escalada', meio.imt, 141.35);
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden de IMT passaram.');
