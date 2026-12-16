// Casos-teste golden do motor de IRS (Modelo 3). Correr com: npx tsx src/lib/irs.test.ts
// Protegem contra regressões ao adicionar anexos (E/F/G/C) na Fase 2.
// Valores ESPERADOS calculados à mão a partir das regras 2026 no código
// (escalões art. 68.º, dedução específica art. 25.º). NÃO são a liquidação
// oficial da AT — a validação fiscal final fica internamente.

import { simular, defaultIRSState, type IRSSim, type IRSState } from './irs';

let fails = 0;
function approx(label: string, got: number, exp: number, tol = 0.05) {
  const ok = Math.abs(got - exp) <= tol;
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got.toFixed(2)}`); }
  else console.log(`✓ ${label} = ${got.toFixed(2)}`);
}

function simFrom(state: IRSState): IRSSim {
  return {
    agregado: state.agregado, cenario: state.cenario, dependentes: +state.dependentes,
    dep0a3: +state.dep0a3, regiao: state.regiao, concelho: state.concelho,
    despesas: state.despesas, pagamentosConta: +state.pagamentosConta,
    beneficioMunicipal: +state.beneficioMunicipal, perdas: +state.perdas,
    rendimentosAutonomos: state.rendimentosAutonomos,
  };
}

// ── Caso A: solteiro, só trabalho dependente 20 000 €, sem deduções ──
// dedEsp = 4 587,29 ; coletável = 15 412,71 ; 3.º escalão DL 212/2026 (20,7%, parcela 942,55)
// imposto = 15 412,71 × 0,207 − 942,55 = 2 247,92
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  const r = simular(simFrom(st));
  approx('A: IRS apurado (20k, solteiro)', r.apurado, 2247.92);
  approx('A: coleta líquida', r.coletaLiquida, 2247.92);
  approx('A: escalão', r.escalao, 3, 0);
}

// ── Caso B: igual ao A mas com 2 500 € de retenções → reembolso ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.agregado[0].retencao = 2500;
  const r = simular(simFrom(st));
  approx('B: apurado (reembolso negativo)', r.apurado, 2247.92 - 2500);
}

// ── Caso C: casal, tributação conjunta, cada um 20 000 € ──
// rendGlobal 40 000 ; dedEsp 9 174,58 ; coletável 30 825,42 ; qf=2
// baseTaxa = 15 412,71 → imposto/SP 2 247,92 ; × qf = 4 495,84
{
  const st = defaultIRSState();
  st.cenario = 'conjunto';
  st.agregado[0].rendTrabalho = 20000;
  st.agregado.push({ relacao: 'Sujeito Passivo B', nome: '', rendTrabalho: 20000, contribuicoes: 0, retencao: 0, atividade: 0, coefAtividade: 0.75, irsJovemAno: 0, pagamentosConta: 0 });
  const r = simular(simFrom(st));
  approx('C: apurado (casal 20k+20k conjunto)', r.apurado, 4495.84);
}

// ── Caso D: rendimento muito baixo (10 000 €) abaixo do mínimo de existência ──
// rendGlobal 10 000 ≤ 12 880 → imposto final 0
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 10000;
  const r = simular(simFrom(st));
  approx('D: mínimo de existência (10k → 0)', r.coletaLiquida, 0);
}

// ── Caso E: IRS Jovem ano 1 (isenção 100% até ao limite) com 20 000 € ──
// Isento = min(20 000 × 1,0 ; 29 542,15) = 20 000 → tributável 0
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.agregado[0].irsJovemAno = 1;
  const r = simular(simFrom(st));
  approx('E: IRS Jovem ano 1 (isenção total) coleta', r.coletaLiquida, 0);
}

// ── Anexos E/F/G (Fase 2): tributação autónoma 28% e englobamento ──
// Base: solteiro, trabalho 20 000 € → coleta 2 247,92 (caso A).
// ── F: + capitais 10 000 € a 28% (autónoma) → 2247,92 + 2800 ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.rendimentosAutonomos!.capitais = 10000;
  const r = simular(simFrom(st));
  approx('F: capitais 28% (coleta + 2800)', r.coletaLiquida, 5047.92);
}

// ── G: capitais 10 000 € ENGLOBADOS (escalões) — diferente de 28% ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.rendimentosAutonomos!.capitais = 10000;
  st.rendimentosAutonomos!.englobarCapitais = true;
  const r = simular(simFrom(st));
  approx('G: capitais englobados', r.coletaLiquida, 4700.27);
}

// ── H: mais-valias mobiliárias 5 000 € a 28% → 2247,92 + 1400 ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.rendimentosAutonomos!.maisValiasMobiliarias = 5000;
  const r = simular(simFrom(st));
  approx('H: mais-valias mobiliárias 28%', r.coletaLiquida, 3647.92);
}

// ── I: mais-valias imobiliárias 10 000 € → 50% englobado ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 20000;
  st.rendimentosAutonomos!.maisValiasImobiliarias = 10000;
  const r = simular(simFrom(st));
  approx('I: mais-valias imobiliárias (50% englobado)', r.coletaLiquida, 3357.60);
}

// ── Categoria B / Anexo B (regime simplificado + organizado) ──
// Valores validados pelo probe_catb.ts (arit. independente). Protegem a regra dos 15%
// (art.31 n.13/14), o IRS Jovem na Cat. B e a contabilidade organizada (Anexo C).

// ── J: Cat B simplificado, 20 000 € × 0,75, ABAIXO do limiar 27 360 (sem acréscimo) ──
// coletável 15 000 → mínimo de existência baixa o imposto a 15 000 − 12 880 = 2 120
{
  const st = defaultIRSState();
  st.agregado[0].atividade = 20000;
  st.agregado[0].coefAtividade = 0.75;
  const r = simular(simFrom(st));
  approx('J: Cat B simplificado 20k (sem regra 15%)', r.coletaLiquida, 2120.00);
}

// ── K: Cat B 40 000 € × 0,75 ACIMA do limiar, SEM despesas → acréscimo 15% ──
// acréscimo = 0,15×40 000 − 4 587,09 = 1 412,91 ; coletável 31 412,91
{
  const st = defaultIRSState();
  st.agregado[0].atividade = 40000;
  st.agregado[0].coefAtividade = 0.75;
  const r = simular(simFrom(st));
  approx('K: Cat B regra dos 15% sem despesas', r.coletaLiquida, 6616.91);
}

// ── L: igual ao K mas com 6 000 € de despesas documentadas → acréscimo anulado ──
// 0,15×40 000 = 6 000 ≤ 6 000 + 4 587,09 → acréscimo 0 ; coletável 30 000 (imposto menor que K)
{
  const st = defaultIRSState();
  st.agregado[0].atividade = 40000;
  st.agregado[0].coefAtividade = 0.75;
  st.agregado[0].despesasCatB = 6000;
  const r = simular(simFrom(st));
  approx('L: Cat B com despesas (acréscimo anulado)', r.coletaLiquida, 6128.04);
}

// ── M: IRS Jovem ano 1 aplicado à Cat B (20 000 × 0,75 = 15 000, isento 100%) → 0 ──
{
  const st = defaultIRSState();
  st.agregado[0].atividade = 20000;
  st.agregado[0].coefAtividade = 0.75;
  st.agregado[0].irsJovemAno = 1;
  const r = simular(simFrom(st));
  approx('M: IRS Jovem ano 1 sobre Cat B', r.coletaLiquida, 0);
}

// ── N: contabilidade organizada (Anexo C), lucro 25 000 € → coletável 25 000 ──
{
  const st = defaultIRSState();
  st.agregado[0].regimeCatB = 'organizado';
  st.agregado[0].lucroCatBOrganizado = 25000;
  const r = simular(simFrom(st));
  approx('N: contabilidade organizada (lucro real)', r.coletaLiquida, 4573.92);
}

// ── O: escalões DL 212/2026 no limite do 3.º escalão (17 838 € coletável → 2 749,92) ──
{
  const st = defaultIRSState();
  st.agregado[0].rendTrabalho = 17838 + 4587.29;
  const r = simular(simFrom(st));
  approx('O: DL212 limite 3.º escalão', r.coletaLiquida, 2749.92);
}

// ── P: Açores −30% (DLR 2/99/A art. 4.º) — mesma coleta do continente × 0,70 ──
{
  const st = defaultIRSState();
  st.regiao = 'acores';
  st.agregado[0].rendTrabalho = 20000;
  const r = simular(simFrom(st));
  approx('P: Açores 20k × 0,70', r.coletaLiquida, 2247.92 * 0.7);
}

// ── Q: prediais por duração do contrato (art. 72.º) — só rendas, 10 000 € ──
{
  const base = () => { const st = defaultIRSState(); st.rendimentosAutonomos!.prediais = 10000; return st; };
  let st = base(); st.rendimentosAutonomos!.prediaisAnos = 12;
  approx('Q1: contrato 12 anos → 10%', simular(simFrom(st)).coletaLiquida, 1000);
  st = base(); st.rendimentosAutonomos!.prediaisAnos = 25;
  approx('Q2: contrato 25 anos → 5%', simular(simFrom(st)).coletaLiquida, 500);
  st = base(); st.rendimentosAutonomos!.prediaisAnos = 7; st.rendimentosAutonomos!.prediaisRenovacoes = 2;
  approx('Q3: 7 anos + 2 renovações → 11%', simular(simFrom(st)).coletaLiquida, 1100);
  st = base(); st.rendimentosAutonomos!.prediaisHabitacao = false; st.rendimentosAutonomos!.prediaisAnos = 25;
  approx('Q4: outros fins → 28% sem redução', simular(simFrom(st)).coletaLiquida, 2800);
  st = base(); st.rendimentosAutonomos!.prediaisRendaModerada = true;
  approx('Q5: renda moderada → 10%', simular(simFrom(st)).coletaLiquida, 1000);
}

// ── R: Anexo H — PPR por idade, donativos (limite 15% coleta), juros HPP (teto 296 €) ──
{
  const com = (d: Partial<IRSState['despesas']>) => { const st = defaultIRSState(); st.agregado[0].rendTrabalho = 20000; Object.assign(st.despesas, d); return simular(simFrom(st)).coletaLiquida; };
  approx('R1: PPR <35 anos teto 400', com({ pprAplicado: 3000, pprIdade: 30 }), 2247.92 - 400);
  approx('R2: PPR 45 anos teto 350', com({ pprAplicado: 3000, pprIdade: 45 }), 2247.92 - 350);
  approx('R3: PPR ≥50 teto 300', com({ pprAplicado: 3000, pprIdade: 55 }), 2247.92 - 300);
  approx('R4: donativos limite 15% coleta', com({ donativos: 10000 }), 2247.92 - 2247.92 * 0.15);
  approx('R5: juros HPP teto 296', com({ jurosHabitacao: 4000 }), 2247.92 - 296);
}

// ── S: fontes oficiais 2026 — mínimo elegibilidade, dividendos 50%, reinvestimento HPP, prejuízo×jovem ──
{
  // ENI puro não-art.151 (coef. 0,35, sem trabalho): SEM mínimo de existência (art. 70.º n.º 2)
  const eni = defaultIRSState();
  eni.agregado[0].atividade = 20000; eni.agregado[0].coefAtividade = 0.35;
  approx('S1: ENI puro (0,35) sem mínimo de existência', simular(simFrom(eni)).coletaLiquida > 0 ? 1 : 0, 1);
  // Trabalhador dependente com rendimento baixo: COM mínimo (imposto zero)
  const trab = defaultIRSState();
  trab.agregado[0].rendTrabalho = 10000;
  approx('S2: trabalho dependente baixo → mínimo zera', simular(simFrom(trab)).coletaLiquida, 0);
  // Dividendos englobados a 50% (art. 40.º-A): 20 000 → 10 000 no global (≡ capitais 10 000 englobados)
  const div = defaultIRSState();
  div.rendimentosAutonomos!.dividendos = 20000; div.rendimentosAutonomos!.englobarCapitais = true;
  const cap10 = defaultIRSState();
  cap10.rendimentosAutonomos!.capitais = 10000; cap10.rendimentosAutonomos!.englobarCapitais = true;
  approx('S3: dividendos englobados a 50% ≡ capitais 10k', simular(simFrom(div)).coletaLiquida, simular(simFrom(cap10)).coletaLiquida);
  const divLib = defaultIRSState();
  divLib.rendimentosAutonomos!.dividendos = 20000;
  approx('S3b: dividendos liberatórios 28%', simular(simFrom(divLib)).coletaLiquida, 5600);
  // Reinvestimento HPP: ganho 40k, realização 200k, reinvestido 100k → exclui 50% → efetivo 20k (= caso base 20k)
  const re = defaultIRSState();
  re.rendimentosAutonomos!.maisValiasImobiliarias = 40000;
  re.rendimentosAutonomos!.mvImobValorRealizacao = 200000; re.rendimentosAutonomos!.mvImobReinvestido = 100000;
  const base20 = defaultIRSState(); base20.rendimentosAutonomos!.maisValiasImobiliarias = 20000;
  approx('S4: reinvestimento 50% ≡ ganho metade', simular(simFrom(re)).coletaLiquida, simular(simFrom(base20)).coletaLiquida);
  // Prejuízo Cat. B organizado + IRS Jovem ano 1: isenção (teto 55 IAS) excede o global → imposto zero (mecânica dos campos)
  const pj = defaultIRSState();
  pj.agregado[0].rendTrabalho = 30000; pj.agregado[0].irsJovemAno = 1;
  pj.agregado[0].regimeCatB = 'organizado'; pj.agregado[0].lucroCatBOrganizado = -10000;
  approx('S5: prejuízo + IRS Jovem → coletável zero', simular(simFrom(pj)).coletaLiquida, 0);
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden de IRS passaram.');
