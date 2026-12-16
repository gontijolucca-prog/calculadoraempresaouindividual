// Casos-teste golden do comparador Fiscal ENI vs Lda. Correr: npx tsx src/lib/fiscal.test.ts
// Fixam o comportamento do motor extraído (anti-regressão) + as adições da Fase 2
// (derrama municipal e hipótese de dividendos). ⚠ Valores fiscais a confirmar pela
// um contabilista — ver docs/AUDITORIA-FISCAL-PENDENTE.md.

import { compararEniLda, compararEnquadramentos, type FiscalInput } from './fiscal';

let fails = 0;
function approx(label: string, got: number, exp: number, tol = 0.5) {
  const ok = Math.abs(got - exp) <= tol;
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got.toFixed(2)}`); }
  else console.log(`✓ ${label} = ${got.toFixed(2)}`);
}
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const base: FiscalInput = {
  profSit: 'outro', currentInc: 0, isMainAct: true, monthlyNeed: 2000,
  isServices: true, rev: 50000, invEquip: 0, invLic: 0, invWorks: 0, invFundo: 0,
  fixedMo: 0, varYr: 0, accMoLda: 0, accMoEni: 0, anosAtividade: 5,
  transparenciaFiscal: false, beneficioJovem: false, idade: 40, nrDependentes: 0,
};

// ── A: serviços, 50 000 € faturação, gerente leva 2 000 €/mês ──
{
  const r = compararEniLda(base);
  approx('A: ENI SS anual', r.eni.ss, 7490);
  approx('A: ENI IRS', r.eni.irs, 9894.27);
  approx('A: ENI líquido', r.eni.net, 32615.73);
  approx('A: Lda IRC (15% sobre o lucro)', r.lda.irc, 1254.58);
  approx('A: Lda líquido (lucro retido)', r.lda.net, 31109.30);
  approx('A: Lda líquido (lucro distribuído −28%)', r.lda.netDistribuido, 29118.70);
  approx('A: PPC = 80% do IRS do ano (não 25%)', r.ppc, r.eni.irs * 0.80);
  // Gross-up resolvido: o gerente leva exatamente 2 000 €/mês no bolso.
  {
    const gross = r.lda.ssEmp / 0.11;
    approx('A: líquido do gerente = necessidade (12×2 000 €)', gross - r.lda.ssEmp - r.lda.irs, 24000, 1);
  }
}

// ── B: derrama municipal 1,5% sobre lucro maior ──
{
  const comDerrama = compararEniLda({ ...base, rev: 120000, taxaDerramaMunicipal: 0.015 });
  const semDerrama = compararEniLda({ ...base, rev: 120000, taxaDerramaMunicipal: 0 });
  approx('B: IRC (15% até 50k + 19%)', comDerrama.lda.irc, 12889.14);
  approx('B: derrama municipal (1,5% × lucro)', comDerrama.derramaMunicipal, 1175.46);
  approx('B: sem derrama = 0', semDerrama.derramaMunicipal, 0);
  approx('B: derrama reduz o líquido na exata medida', semDerrama.lda.net - comDerrama.lda.net, 1175.46);
}

// ── C: transparência fiscal → IRC = 0 (lucro tributado no IRS do sócio) ──
{
  const r = compararEniLda({ ...base, rev: 120000, transparenciaFiscal: true });
  approx('C: IRC = 0 (transparência)', r.lda.irc, 0);
  approx('C: derrama = 0 (transparência)', r.derramaMunicipal, 0);
}

// ── D: compararEnquadramentos — ENI organizada, avisos e disponibilidade ──
{
  const r = compararEnquadramentos(base); // 50k serviços, custos 0
  approx('D: organizada custos considerados = 0', r.eniOrganizada.custosConsiderados, 0);
  approx('D: organizada rend. coletável = faturação (sem custos)', r.eniOrganizada.rendColetavel, 50000);
  approx('D: organizada SS (lucro 50k/12 × 25,2% × 12)', r.eniOrganizada.ss, 12600);
  check('D: sem custos documentados, simplificado bate organizada', r.eni.net > r.eniOrganizada.net);
  check('D: simplificado disponível até 200k', r.eniSimplificadoDisponivel);
  check('D: 50k sem avisos de elegibilidade', r.avisos.length === 0);
  check('D: 6 enquadramentos informativos', r.outros.length === 6);
  check('D: EIRL listado como extinto', r.outros.some(o => o.id === 'eirl' && o.quando.includes('NÃO')));
}

// ── E: custos documentados altos → organizada compensa; coerência do líquido ──
{
  const r = compararEnquadramentos({ ...base, fixedMo: 3000 }); // 36k/ano de custos reais
  approx('E: organizada rend. coletável = 50k − 36k', r.eniOrganizada.rendColetavel, 14000);
  check('E: com custos reais altos, organizada bate simplificado', r.eniOrganizada.net > r.eni.net);
  approx('E: líquido organizada = rev − custos − SS − IRS',
    r.eniOrganizada.net, 50000 - 36000 - r.eniOrganizada.ss - r.eniOrganizada.irs);
}

// ── F: avisos de elegibilidade ──
{
  const acima = compararEnquadramentos({ ...base, rev: 250000 });
  check('F: >200k → simplificado indisponível', !acima.eniSimplificadoDisponivel);
  check('F: >200k → aviso de contabilidade organizada', acima.avisos.some(a => a.includes('200 000')));
  const profis = compararEnquadramentos({ ...base, nrSocios: 2, atividadeArt151: true });
  check('F: art. 151.º + 2 sócios → aviso transparência obrigatória', profis.avisos.some(a => a.includes('transparência') || a.includes('art. 6.º')));
  const pequeno = compararEnquadramentos({ ...base, rev: 12000 });
  check('F: ≤15k → aviso isenção de IVA art. 53.º', pequeno.avisos.some(a => a.includes('53.º')));
  const sa = compararEnquadramentos({ ...base, nrSocios: 5 });
  check('F: 5+ sócios → nota SA como alternativa real', sa.outros.some(o => o.id === 'sa' && (o.nota ?? '').includes('alternativa real')));
}

// ── G: boundary 200k — simplificado vs organizada ──
{
  const noLimiar = compararEnquadramentos({ ...base, rev: 200000 });
  check('G: 200k exactos → simplificado disponível', noLimiar.eniSimplificadoDisponivel);
  const acima = compararEnquadramentos({ ...base, rev: 200001 });
  check('G: 200 001 € → simplificado INDISPONÍVEL', !acima.eniSimplificadoDisponivel);
  const org = compararEnquadramentos({ ...base, rev: 200001, fixedMo: 5000 });
  check('G: >200k tem ENI organizada como alternativa', org.eniOrganizada.net > 0);
}

// ── H: bens (coef 0,15) vs serviços (coef 0,75) — diferença no rendimento ──
{
  const bens = compararEniLda({ ...base, isServices: false, rev: 100000 });
  const serv = compararEniLda({ ...base, isServices: true, rev: 100000 });
  approx('H: bens RC (15%)', bens.eni.rendColetavel, 15000);
  approx('H: serviços RC (75% + acréscimo 15%)', serv.eni.rendColetavel, 85412.91);
  check('H: bens IRS menor que serviços (RC menor)', bens.eni.irs < serv.eni.irs);
}

// ── I: regra de justificação 15% (art.31 n.13) — sem custos, >27 360 € ──
{
  const semCustos = compararEniLda({ ...base, isServices: true, rev: 50000, fixedMo: 0 });
  // RC base = 50k × 0,75 = 37 500. Sem custos, justificação = 0 + 4587,09 = 4587,09.
  // 15% × 50k = 7500. Acréscimo = 7500 - 4587,09 = 2912,91. RC final = 37 500 + 2912,91 = 40 412,91
  approx('I: RC com acréscimo regra 15%', semCustos.eni.rendColetavel, 40412.91);
  const comCustos = compararEniLda({ ...base, isServices: true, rev: 50000, fixedMo: 3000 });
  check('I: com custos reais >15%, sem acréscimo', comCustos.eni.rendColetavel < 40000);
}

// ── J: dependentes abatem também ao IRS do gerente na Lda ──
{
  const sem = compararEniLda(base);
  const com = compararEniLda({ ...base, nrDependentes: 2 });
  // Gross-up resolvido: com dependentes o bruto necessário baixa (menos IRS
  // para chegar aos mesmos 2 000 €/mês líquidos) — a diferença no IRS do
  // gerente é 1 200 € de dedução + efeito do bruto menor.
  approx('J: IRS do gerente desce com 2 dependentes', sem.lda.irs - com.lda.irs, 1844.56);
  check('J: IRS do gerente nunca fica negativo', com.lda.irs >= 0);
}

// ── K: PPC — ano 1 = 0, dispensa ≤200 €, base no ano anterior ──
{
  const ano1 = compararEniLda({ ...base, anosAtividade: 0 });
  approx('K: PPC no 1.º ano = 0', ano1.ppc, 0);
  const dispensa = compararEniLda({ ...base, anosAtividade: 5, irsAnoAnterior: 150 });
  approx('K: PPC dispensado com imposto de referência ≤200 €', dispensa.ppc, 0);
  const comAnterior = compararEniLda({ ...base, anosAtividade: 5, irsAnoAnterior: 10000 });
  approx('K: PPC = 80% do IRS do ano anterior', comAnterior.ppc, 8000);
  check('K: PPC nunca excede o imposto de referência', comAnterior.ppc <= 10000);
}

// ── L: retenção na fonte só no art. 151.º (indústria = 0) ──
{
  const industria = compararEniLda({ ...base, isServices: false, coefArt31: 0.15, atividadeArt151: false, rev: 16657.5 });
  approx('L: indústria sem retenção na fonte', industria.retencaoFonte, 0);
  const prof151 = compararEniLda({ ...base, atividadeArt151: true, rev: 60000 });
  approx('L: art. 151.º retém 23% (art.101 al. b)', prof151.retencaoFonte, 60000 * 0.23);
  const servGeral = compararEniLda({ ...base, atividadeArt151: false, rev: 60000 });
  approx('L: serviços genéricos retêm 11,5% (art.101 al. c)', servGeral.retencaoFonte, 60000 * 0.115);
}

// ── M: limites pelo ano anterior + aviso de prejuízo ──
{
  const fatAntAlta = compararEnquadramentos({ ...base, rev: 50000, faturacaoAnoAnterior: 250000 });
  check('M: ano anterior >200k bloqueia o simplificado mesmo com rev baixa', !fatAntAlta.eniSimplificadoDisponivel);
  const prejuizo = compararEnquadramentos({ ...base, rev: 16657.5, fixedMo: 2500, varYr: 5000 });
  check('M: prejuízo gera aviso de viabilidade/report', prejuizo.avisos.some(a => a.includes('Prejuízo')));
  const intra = compararEnquadramentos({ ...base, rev: 12000, temOperacoesIntracomunitarias: true });
  check('M: intracomunitárias afastam o art. 53.º (sem aviso de isenção possível)', intra.avisos.some(a => a.includes('intracomunitárias')) && !intra.avisos.some(a => a.includes('possível isenção')));
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden de Fiscal passaram.');
