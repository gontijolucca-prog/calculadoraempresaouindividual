// Casos-teste golden do motor Previsão (IRC Modelo 22). Correr: npx tsx src/lib/previsa.test.ts
// Cobrem as partes ESTÁVEIS (coleta IRC PME/geral, derrama estadual por escalões,
// tributação autónoma de viaturas, matéria coletável). NÃO cobrem o PEC, cuja
// fórmula/limite em 2026 está por confirmar (ver AUDITORIA-FISCAL-PENDENTE.md).
// Valores ⚠ a confirmar por um contabilista; isto é anti-regressão, não a liquidação da AT.

import { calculate, calcTAVeiculo, calcDerramaEstadual } from './previsaCalc';
import { defaultPreviSaState } from '../previSaState';

let fails = 0;
function approx(label: string, got: number, exp: number, tol = 0.5) {
  const ok = Math.abs(got - exp) <= tol;
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got.toFixed(2)}`); }
  else console.log(`✓ ${label} = ${got.toFixed(2)}`);
}

// ── A: PME geral, matéria coletável 40 000 € → 15% ──
{
  const s = defaultPreviSaState();
  s.isPME = true; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 40000; s.periodo = 2026;
  const r = calculate(s);
  approx('A: matéria coletável', r.materiaColetavel, 40000);
  approx('A: coleta IRC (15%)', r.ircColeta, 6000);
  approx('A: c358 IRC liquidado', r.c358, 6000);
}

// ── B: PME geral, 80 000 € → 50k×15% + 30k×19% ──
{
  const s = defaultPreviSaState();
  s.isPME = true; s.regime = 'geral'; s.c701_rai = 80000; s.periodo = 2026;
  const r = calculate(s);
  approx('B: coleta (7500 + 5700)', r.ircColeta, 13200);
}

// ── C: não-PME geral, 100 000 € → 19% ──
{
  const s = defaultPreviSaState();
  s.isPME = false; s.regime = 'geral'; s.c701_rai = 100000; s.periodo = 2026;
  const r = calculate(s);
  approx('C: coleta (19%)', r.ircColeta, 19000);
}

// ── D: Derrama estadual continental, MC = 2 000 000 € → (2M−1,5M)×3% ──
{
  approx('D: derrama estadual (15 000)', calcDerramaEstadual(2_000_000, 'continental'), 15000);
  approx('D: derrama isenta até 1,5M', calcDerramaEstadual(1_400_000, 'continental'), 0);
  // Madeira: continental × 0,70 → 500k × 2,1% = 10 500 (OCC Agenda 2026)
  approx('D2: derrama Madeira (2M → 2,1%)', calcDerramaEstadual(2_000_000, 'madeira'), 10500);
  approx('D3: derrama Açores (2M → 2,4%)', calcDerramaEstadual(2_000_000, 'acores'), 12000);
}

// ── E: Tributação autónoma de viatura convencional 40 000 € (escalão 0,25) ──
{
  const v = { id: 'x', ano: 2025, combustivel: 'convencional' as const, custoHistorico: 40000, encargos: 10000 };
  approx('E: TA viatura (25%)', calcTAVeiculo(v, false), 2500);
  approx('E: TA viatura c/ agravamento (+10 p.p. = 35%)', calcTAVeiculo(v, true), 3500);
}

// ── E2: fronteiras dos escalões de TA (a lei diz "inferior a") ──
{
  const v37500 = { id: 'b1', ano: 2025, combustivel: 'convencional' as const, custoHistorico: 37500, encargos: 10000 };
  const v45000 = { id: 'b2', ano: 2025, combustivel: 'convencional' as const, custoHistorico: 45000, encargos: 10000 };
  approx('E2: exatamente 37 500 € → 25% (não 8%)', calcTAVeiculo(v37500, false), 2500);
  approx('E2: exatamente 45 000 € → 32% (não 25%)', calcTAVeiculo(v45000, false), 3200);
}

// ── F: viatura elétrica até 62 500 € → 0% de TA ──
{
  const v = { id: 'e', ano: 2025, combustivel: 'eletrico' as const, custoHistorico: 50000, encargos: 8000 };
  approx('F: TA viatura elétrica = 0', calcTAVeiculo(v, false), 0);
}

// ── G: PPC do próximo período (art. 105.º) — VN 400k → taxa 80% sobre (c358 − retenções) ──
{
  const s = defaultPreviSaState();
  s.isPME = true; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 40000;
  s.volumeNegocios = 400_000; s.retencoesFonte = 1000; s.periodo = 2026;
  const r = calculate(s);                       // c358 = 6000 (caso A)
  approx('G: taxa PPC 80% (VN ≤ 500k)', r.ppcTaxa, 0.8, 0.001);
  approx('G: PPC = (6000 − 1000) × 80%', r.ppcProximoAno, 4000);
  approx('G: prestação = teto(PPC/3)', r.ppcPrestacao, Math.ceil(4000 / 3));
}

// ── H: PPC com VN > 500k → taxa 95%; dispensa quando a base ≤ 200 € ──
{
  const s = defaultPreviSaState();
  s.isPME = true; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 40000;
  s.volumeNegocios = 600_000; s.periodo = 2026;
  const r = calculate(s);
  approx('H: taxa PPC 95% (VN > 500k)', r.ppcTaxa, 0.95, 0.001);
  approx('H: PPC = 6000 × 95%', r.ppcProximoAno, 5700);

  const s2 = defaultPreviSaState();
  s2.isPME = true; s2.regime = 'geral'; s2.useRaiCalc = false; s2.c701_rai = 1000; // c358 = 150 ≤ 200
  const r2 = calculate(s2);
  approx('H: base ≤ 200 € → sem PPC', r2.ppcProximoAno, 0);
}

// ── I: PAC do próximo período (art. 105.º-A) — só acima de 1,5M de lucro tributável ──
{
  const s = defaultPreviSaState();
  s.isPME = false; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 2_000_000;
  s.territorio = 'continental';
  const r = calculate(s);
  approx('I: PAC = (2M − 1,5M) × 2,5%', r.pacProximoAno, 12_500);

  const s2 = defaultPreviSaState();
  s2.isPME = false; s2.regime = 'geral'; s2.useRaiCalc = false; s2.c701_rai = 1_000_000;
  approx('I: LT 1M → PAC = 0', calculate(s2).pacProximoAno, 0);
}

// (resumo final no fim do ficheiro — antes estava aqui a meio e as falhas
// dos casos PPC abaixo nunca faziam exit ≠ 0)


// ── PPC — reavaliação do 3.º PPC (Sandrine 11-jun, art. 107.º) ──
import { reavaliar3PPC } from './previsaCalc';

{
  // Exemplo da Sandrine: prestação 3200, 1.º+2.º pagos = 6400, IRC estimado 7000
  const s = defaultPreviSaState();
  s.ppcPago1 = true; s.ppcPago2 = true; s.ppcIrcEstimado = 7000;
  const r = reavaliar3PPC(s, 3200);
  if (r.tipo !== 'limitar' || Math.abs(r.valor - 600) > 0.01) { fails++; console.error(`✗ PPC limitar: ${r.tipo} ${r.valor}`); }
  else console.log(`✓ PPC 3.º limitado a ${r.valor.toFixed(0)} € (diferença 600)`);
}

{
  // Pagos ≥ estimado → suspender
  const s = defaultPreviSaState();
  s.ppcPago1 = true; s.ppcPago2 = true; s.ppcIrcEstimado = 6000;
  const r = reavaliar3PPC(s, 3200);
  if (r.tipo !== 'suspender' || r.valor !== 0) { fails++; console.error(`✗ PPC suspender: ${r.tipo}`); }
  else console.log('✓ PPC 3.º suspenso (pagos ≥ estimado)');
}

{
  // Diferença ≥ prestação normal → pagar integralmente
  const s = defaultPreviSaState();
  s.ppcPago1 = true; s.ppcPago2 = true; s.ppcIrcEstimado = 15000;
  const r = reavaliar3PPC(s, 3200);
  if (r.tipo !== 'pagar' || r.valor !== 3200) { fails++; console.error(`✗ PPC pagar: ${r.tipo}`); }
  else console.log('✓ PPC 3.º pago integralmente (diferença ≥ normal)');
}

// ── PPC: compara com o IRC liquidado, não com as tributações autónomas ──
{
  const s = defaultPreviSaState();
  s.isPME = true; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 40000;
  s.volumeNegocios = 400000; s.retencoesFonte = 1000; s.periodo = 2026;
  s.ta_despNaoDocPrincipal = 10000; // +5 000 € de TA
  s.ppcPago1 = true; s.ppcPago2 = true;
  const calc = calculate(s);
  if (Math.abs(calc.c358 - 6000) > 1 || calc.taTotal < 4000) { fails++; console.error('✗ PPC-TA: cenário inesperado'); }
  const r = reavaliar3PPC(s, 3200); // pagos 6400 ≥ IRC 6000 → suspender
  if (r.tipo !== 'suspender') { fails++; console.error(`✗ PPC-TA: esperado suspender, obteve ${r.tipo} (${r.valor})`); }
  else console.log('✓ PPC 3.º suspenso pelo IRC, sem contar a TA');
}

// PPC arredondamento por excesso: total 9600 → 3200 cada (já exato)
{
  // 3 prestações com ceil: total 10 000 → 3 334 / 3 333 + resto? Reiniciamos: ceil(10000/3) = 3334
  const prest = Math.ceil(10000 / 3);
  if (prest !== 3334) { fails++; console.error(`✗ ceil prestação: ${prest}`); }
  else console.log(`✓ Prestação por excesso: ${prest} € (10 000 ÷ 3)`);
}

// ── Prejuízos: limite de 75% só para 2020/2021; restantes a 65% ──
{
  const base = () => { const s = defaultPreviSaState(); s.isPME = true; s.regime = 'geral'; s.useRaiCalc = false; s.c701_rai = 100000; s.periodo = 2026; return s; };
  const s2023 = base(); s2023.prej_2023 = 100000; s2023.prej_2023_elegivel = true; s2023.limiteMaisPP = true;
  approx('L: prejuízo 2023 com limiteMaisPP → teto 65% (matéria 35k)', calculate(s2023).materiaColetavel, 35000);
  const s2021 = base(); s2021.prej_2021 = 100000; s2021.prej_2021_elegivel = true; s2021.limiteMaisPP = true;
  approx('L: prejuízo 2021 com limiteMaisPP → teto 75% (matéria 25k)', calculate(s2021).materiaColetavel, 25000);
  const s2021off = base(); s2021off.prej_2021 = 100000; s2021off.prej_2021_elegivel = true; s2021off.limiteMaisPP = false;
  approx('L: prejuízo 2021 sem limiteMaisPP → teto 65% (matéria 35k)', calculate(s2021off).materiaColetavel, 35000);
  const sMisto = base(); sMisto.prej_2021 = 50000; sMisto.prej_2021_elegivel = true; sMisto.prej_2023 = 50000; sMisto.prej_2023_elegivel = true; sMisto.limiteMaisPP = true;
  approx('L: misto 2021+2023 → teto total 75% (50k PP + 25k outros), matéria 25k', calculate(sMisto).materiaColetavel, 25000);
}

// ── TA elétrico ≤62 500 €: sem taxa, o agravamento não cria imposto ──
{
  const vEl = { id: 'x', ano: 2026, custoHistorico: 40000, combustivel: 'eletrico' as const, encargos: 10000 };
  approx('TA elétrico c/ prejuízo = 0', calcTAVeiculo(vEl, true), 0);
  const vEl2 = { id: 'y', ano: 2026, custoHistorico: 70000, combustivel: 'eletrico' as const, encargos: 10000 };
  approx('TA elétrico >62,5k c/ prejuízo = 20% → 2000', calcTAVeiculo(vEl2, true), 2000);
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden do Previsão passaram.');
