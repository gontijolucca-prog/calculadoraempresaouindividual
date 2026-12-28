// Casos-teste golden do IMT + Imposto de Selo. Correr: npx tsx src/lib/imt.test.ts
// Anti-regressão. Valores ⚠ a confirmar por um contabilista (escalões CIMT 2026,
// limites do IMT Jovem) — ver AUDITORIA-FISCAL-PENDENTE.md. Selo TGIS 1.1 = 0,8%.

import { calcIMT, elegivelImtJovem, idadeJovemValida, limitesImtJovem } from './imt';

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

// ── J: IMT Jovem — idade válida só entre 18 e 35 (inclusive) ──
// 300 000 € HPP + 1.ª habitação: normal = 7% × 300 000 − 10 457,96 = 10 542,04
// + Selo 2 400,00 = 12 942,04. Só 18..35 têm isenção total.
{
  const casos: Array<[string, unknown, boolean]> = [
    ['vazia (0)', 0, false],
    ['undefined', undefined, false],
    ['NaN', Number.NaN, false],
    ['17 anos', 17, false],
    ['18 anos', 18, true],
    ['30 anos', 30, true],
    ['35 anos', 35, true],
    ['36 anos', 36, false],
  ];
  for (const [label, idade, esperado] of casos) {
    const r = calcIMT(300000, 'hpp', 'continente', true, idade as number);
    is(`J: 300 000 € HPP 1.ª hab., idade ${label} — isentoJovem`, r.isentoJovem, esperado);
    if (esperado) {
      approx(`J: idade ${label} — IMT 0`, r.imt, 0);
      approx(`J: idade ${label} — Selo 0`, r.impostoSelo, 0);
      approx(`J: idade ${label} — total 0`, r.total, 0);
    } else {
      approx(`J: idade ${label} — IMT normal`, r.imt, 10542.04);
      approx(`J: idade ${label} — Selo normal`, r.impostoSelo, 2400);
      approx(`J: idade ${label} — total normal`, r.total, 12942.04);
      approx(`J: idade ${label} — taxa marginal 7%`, r.taxaAplicada, 0.07, 0.0001);
    }
  }
  is('J: idadeJovemValida(17)', idadeJovemValida(17), false);
  is('J: idadeJovemValida(18)', idadeJovemValida(18), true);
  is('J: idadeJovemValida(35)', idadeJovemValida(35), true);
  is('J: idadeJovemValida(36)', idadeJovemValida(36), false);
  is('J: idadeJovemValida("30" texto)', idadeJovemValida('30'), false);
  is('J: idadeJovemValida(null)', idadeJovemValida(null), false);
}

// ── K: fronteiras dos limites do IMT Jovem (Continente) ──
// 330 539 € → isenção total; 330 539,01 € → redução parcial (IMT 7% × 0,01).
// 660 982 € → ainda redução parcial; 660 983 € → sem benefício (IMT+IS normais).
{
  const isento = calcIMT(330539, 'hpp', 'continente', true, 30);
  is('K: 330 539 — isentoJovem', isento.isentoJovem, true);
  is('K: 330 539 — isento total', isento.isento, true);
  approx('K: 330 539 — IMT', isento.imt, 0);
  approx('K: 330 539 — Selo', isento.impostoSelo, 0);

  const acima = calcIMT(330539.01, 'hpp', 'continente', true, 30);
  is('K: 330 539,01 — isentoJovem (parcial)', acima.isentoJovem, true);
  is('K: 330 539,01 — não é isenção total', acima.isento, false);
  approx('K: 330 539,01 — IMT 7% × 0,01', acima.imt, 0.0007, 0.0001);
  approx('K: 330 539,01 — Selo 0,8% × 0,01', acima.impostoSelo, 0.00008, 0.0001);

  const teto = calcIMT(660982, 'hpp', 'continente', true, 30);
  is('K: 660 982 — isentoJovem (parcial)', teto.isentoJovem, true);
  // IMT normal 8% × 660 982 − 13 763,35 = 39 115,21; menos IMT(330 539) = 12 679,77.
  approx('K: 660 982 — IMT parcial', teto.imt, 26435.44);
  approx('K: 660 982 — Selo sobre excedente', teto.impostoSelo, 2643.54);

  // Acima de 660 982 € o IMT normal passa à taxa única de 6% (sem abatimento).
  const acimaTeto = calcIMT(660983, 'hpp', 'continente', true, 30);
  is('K: 660 983 — sem benefício', acimaTeto.isentoJovem, false);
  approx('K: 660 983 — IMT normal 6% única', acimaTeto.imt, 39658.98);
  approx('K: 660 983 — Selo normal 0,8%', acimaTeto.impostoSelo, 5287.86);

  const centimoAcima = calcIMT(660982.01, 'hpp', 'continente', true, 30);
  is('K: 660 982,01 — sem benefício (> teto)', centimoAcima.isentoJovem, false);
  approx('K: 660 982,01 — IMT normal 6% única', centimoAcima.imt, 39658.92);
  approx('K: 660 982,01 — Selo normal 0,8%', centimoAcima.impostoSelo, 5287.86);
}

// ── L: IMT Jovem exige HPP e primeira habitação ──
{
  const sem1a = calcIMT(300000, 'hpp', 'continente', false, 30);
  is('L: HPP sem 1.ª habitação — sem IMT Jovem', sem1a.isentoJovem, false);
  approx('L: HPP sem 1.ª habitação — IMT normal', sem1a.imt, 10542.04);
  approx('L: HPP sem 1.ª habitação — Selo normal', sem1a.impostoSelo, 2400);

  const secundaria = calcIMT(300000, 'habitacao', 'continente', true, 30);
  is('L: habitação secundária — sem IMT Jovem', secundaria.isentoJovem, false);
  approx('L: habitação secundária — IMT tabela própria', secundaria.imt, 11605.50);
  approx('L: habitação secundária — Selo normal', secundaria.impostoSelo, 2400);

  is('L: elegivelImtJovem(hpp,false,25)', elegivelImtJovem('hpp', false, 25), false);
  is('L: elegivelImtJovem(habitacao,true,25)', elegivelImtJovem('habitacao', true, 25), false);
  is('L: elegivelImtJovem(rustico,true,25)', elegivelImtJovem('rustico', true, 25), false);
  is('L: elegivelImtJovem(hpp,true,25)', elegivelImtJovem('hpp', true, 25), true);
}

// ── M: limites regionais do IMT Jovem (Madeira e Açores × 1,25) ──
{
  approx('M: limite isenção Continente', limitesImtJovem('continente').isencao, 330539, 0.001);
  approx('M: limite isenção Madeira × 1,25', limitesImtJovem('madeira').isencao, 413173.75, 0.001);
  approx('M: limite redução Açores × 1,25', limitesImtJovem('acores').reducao, 826227.5, 0.001);

  const noLimite = calcIMT(413173.75, 'hpp', 'madeira', true, 30);
  is('M: Madeira 413 173,75 — isentoJovem', noLimite.isentoJovem, true);
  is('M: Madeira 413 173,75 — isento total', noLimite.isento, true);
  approx('M: Madeira 413 173,75 — IMT', noLimite.imt, 0);
  approx('M: Madeira 413 173,75 — Selo', noLimite.impostoSelo, 0);

  const acima = calcIMT(413173.76, 'hpp', 'madeira', true, 30);
  is('M: Madeira 413 173,76 — redução parcial', acima.isentoJovem, true);
  is('M: Madeira 413 173,76 — já não isento total', acima.isento, false);
  approx('M: Madeira 413 173,76 — IMT 8% × 0,01', acima.imt, 0.0008, 0.0001);

  const tetoRegional = calcIMT(826227.5, 'hpp', 'madeira', true, 30);
  is('M: Madeira 826 227,50 — ainda redução parcial', tetoRegional.isentoJovem, true);
  const acimaTetoRegional = calcIMT(826227.51, 'hpp', 'madeira', true, 30);
  is('M: Madeira 826 227,51 — sem benefício', acimaTetoRegional.isentoJovem, false);
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden de IMT passaram.');
