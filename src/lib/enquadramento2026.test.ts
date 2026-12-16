// Golden tests do motor de enquadramento 2026 (2 camadas: validação + economia).
// Correr: npx tsx src/lib/enquadramento2026.test.ts
// Valores de coeficientes/limiares calculados à mão a partir do desenho da
// contabilista; IRS progressivo composto via calculateIRS (fixado em pt2026).

import {
  compararEnquadramento2026, validarRegimes, defaultInputEnq2026,
  rendColetavelIrsSimplificado, materiaColetavelIrcSimplificado, ssIndependente,
  type InputEnq2026,
} from './enquadramento2026';
import { calculateIRS } from './pt2026';
import { DED_ESPECIFICA_CAT_A_2026 } from './fiscal';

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

const base: InputEnq2026 = {
  ...defaultInputEnq2026(),
  rend: { vendas: 60000, servicosProf: 30000, outrosServicos: 10000, subsidiosExploracao: 0, restantes: 0 },
  faturacaoAnoAnterior: 90000, anoAtividade: 3,
  gastosReais: 40000, ivaDedutivelCompras: 3000,
  remGerenteMensal: 1500, pctLucroDistribuido: 0.5,
  totalBalanco: 120000,
  clientesParticularesPct: 0.8,
  accMensalSimplificado: 50, accMensalOrganizada: 150,
};

// ── A: coeficientes IRS simplificado por natureza ──
{
  // RC bruto 35 000 − dedução SS art.31 n.º2: SS 8 560 − 10%×40 000 = 4 560
  approx('A: RC simplificado (15/75/35 − dedSS n.º2)', rendColetavelIrsSimplificado(base.rend, 3, 40000).rc, 30440);
  approx('A: RC 1.º ano (0,75/0,35 reduzidos 50%)', rendColetavelIrsSimplificado(base.rend, 1, 40000).rc, 22000);
  approx('A: RC 2.º ano (reduzidos 25% − dedSS)', rendColetavelIrsSimplificado(base.rend, 2, 40000).rc, 23940);
  // Regra dos 15%: serviços 100k sem gastos justificados → acréscimo
  const r15 = rendColetavelIrsSimplificado({ vendas: 0, servicosProf: 100000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 }, 3, 0);
  // SS 14 980 → dedSS n.º2 = 4 980; justificado n.º13 = max(4 587,29; 14 980−4 980)=10 000
  approx('A: acréscimo regra 15% (sem gastos)', r15.acrescimo15, 5000);
  approx('A: RC com acréscimo (75 000 − 4 980 + 5 000)', r15.rc, 75020);
}

// ── B: matéria coletável IRC simplificado ──
{
  approx('B: MC IRC simplificado (4/75/10)', materiaColetavelIrcSimplificado(base.rend, 3), 25900);
  approx('B: MC 1.º ano (vendas+restantes reduzidos 50%)', materiaColetavelIrcSimplificado(base.rend, 1), 24200);
  approx('B: MC 2.º ano (reduzidos 25%)', materiaColetavelIrcSimplificado(base.rend, 2), 25050);
}

// ── C: SS independente por natureza ──
approx('C: SS independente (70% serviços + 20% vendas × 21,4%)', ssIndependente(base.rend), 8560);

// ── D: camada de validação jurídica ──
{
  const v = validarRegimes(base);
  check('D: IRS simplificado elegível (90k ≤ 200k)', v.irsSimplificado.elegivel);
  check('D: IRC simplificado elegível (6 condições)', v.ircSimplificado.elegivel);
  check('D: isenção 53.º excluída (90k > 15k)', !v.ivaIsencao53.elegivel);
  check('D: IVA trimestral elegível (< 650k)', v.ivaTrimestral.elegivel);
  check('D: IVA mensal não obrigatório', !v.ivaMensalObrigatorio);

  const v2 = validarRegimes({ ...base, faturacaoAnoAnterior: 250000 });
  check('D: >200k → IRS simplificado e IRC simplificado excluídos', !v2.irsSimplificado.elegivel && !v2.ircSimplificado.elegivel);
  const v3 = validarRegimes({ ...base, totalBalanco: 600000 });
  check('D: balanço >500k → IRC simplificado excluído', !v3.ircSimplificado.elegivel);
  const v4 = validarRegimes({ ...base, revisaoLegalContas: true });
  check('D: revisão legal de contas → IRC simplificado excluído', !v4.ircSimplificado.elegivel);
  const v5 = validarRegimes({ ...base, faturacaoAnoAnterior: 700000 });
  check('D: ≥650k → trimestral excluído + mensal obrigatório', !v5.ivaTrimestral.elegivel && v5.ivaMensalObrigatorio);
  // Início de atividade: isenção avaliada pela ESTIMATIVA do próprio ano
  const v6 = validarRegimes({ ...base, anoAtividade: 1, faturacaoAnoAnterior: 0, rend: { vendas: 0, servicosProf: 12000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 } });
  check('D: 1.º ano com estimativa 12k → isenção 53.º elegível', v6.ivaIsencao53.elegivel);
}

// ── E: cenários e decomposição económica ──
{
  const r = compararEnquadramento2026(base);
  check('E: 4 regimes × 2 IVA = 8 cenários elegíveis', r.cenarios.length === 8);
  check('E: isenção 53.º aparece nos excluídos', r.excluidos.some(e => e.label.includes('53')));
  check('E: cenários ordenados por disponível desc', r.cenarios.every((c, i, a) => i === 0 || a[i - 1].disponivel >= c.disponivel));
  check('E: recomendação = 1.º cenário', r.recomendacao?.melhor.id === r.cenarios[0].id);

  const eniS = r.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'trimestral')!;
  const irsEsp = Math.max(0, calculateIRS(30440));
  approx('E: ENI simplificado — disponível', eniS.disponivel, 100000 - 40000 - 600 - 8560 - irsEsp);

  const eniO = r.cenarios.find(c => c.rendimento === 'eni-organizada' && c.iva === 'trimestral')!;
  const irsOrg = Math.max(0, calculateIRS(58200));
  // SS organizada: lucro 58 200/12 = 4 850 base × 25,2% × 12 = 14 666,40
  approx('E: ENI organizada — disponível', eniO.disponivel, 100000 - 40000 - 1800 - 14666.40 - irsOrg);

  const socN = r.cenarios.find(c => c.rendimento === 'soc-irc-normal' && c.iva === 'trimestral')!;
  approx('E: sociedade — SS total MOE (23,75% + 11% de 21k)', socN.ss, 7297.5);
  // lucroContab = 100000−40000−1800−21000−4987.5 = 32212.5; IRC 15% = 4831.88
  // apósImposto = 27380.63; distribuído 50% = 13690.31 = retido
  approx('E: sociedade normal — lucro retido (50%)', socN.lucroRetido, 13690.31);
  approx('E: sociedade normal — imposto s/ dividendos (28%)', socN.impostoDividendos, 13690.31 * 0.28, 1);

  const socS = r.cenarios.find(c => c.rendimento === 'soc-irc-simplificado' && c.iva === 'trimestral')!;
  // IRC simplificado: MC 25900 × 15% = 3885 < IRC normal 4831.88 → simplificado liberta mais
  check('E: IRC simplificado disponibiliza mais que IRC normal (MC 25,9k < lucro 32,2k)', socS.disponivel > socN.disponivel);

  // IVA: tesouraria, não poupança — trimestral e mensal têm o MESMO disponível
  const socNMensal = r.cenarios.find(c => c.rendimento === 'soc-irc-normal' && c.iva === 'mensal')!;
  approx('E: IVA mensal vs trimestral — disponível IGUAL (não é poupança)', socNMensal.disponivel, socN.disponivel, 0.01);
  approx('E: saldo IVA anual (23% de 100k − 3k dedutível)', socN.ivaSaldoAnual, 20000);
  approx('E: pico tesouraria trimestral (1/4 do saldo)', socN.ivaPicoTesouraria, 5000);
  approx('E: pico tesouraria mensal (1/12 do saldo)', socNMensal.ivaPicoTesouraria, 20000 / 12, 1);
  check('E: trimestral tem menos obrigações que mensal', socN.obrigacoes < socNMensal.obrigacoes);
}

// ── F: isenção 53.º — o IVA das compras vira custo ──
{
  const peq: InputEnq2026 = {
    ...defaultInputEnq2026(),
    rend: { vendas: 0, servicosProf: 14000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 14000, anoAtividade: 3,
    gastosReais: 2000, ivaDedutivelCompras: 460,
    accMensalSimplificado: 0, accMensalOrganizada: 100,
  };
  const r = compararEnquadramento2026(peq);
  const isen = r.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'isencao53')!;
  const trim = r.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'trimestral')!;
  approx('F: isenção — IVA das compras vira custo (460)', isen.custoIvaNaoDeduzido, 460);
  approx('F: trimestral − isenção = exatamente o IVA não deduzido', trim.disponivel - isen.disponivel, 460);
  approx('F: isenção — saldo e pico IVA a zero', isen.ivaSaldoAnual + isen.ivaPicoTesouraria, 0);
  check('F: alerta de proximidade do limite de 15k (14k > 90%)', r.alertas.some(a => a.includes('próxima')));
}

// ── G: alertas ──
{
  const saida = compararEnquadramento2026({
    ...defaultInputEnq2026(),
    rend: { vendas: 0, servicosProf: 19000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 14000, anoAtividade: 3,
  });
  check('G: previsão >18 750 € com isenção → alerta de saída IMEDIATA', saida.alertas.some(a => a.includes('IMEDIATA')));

  const margem = compararEnquadramento2026({ ...base, gastosReais: 30000 });
  check('G: gastos >25% da faturação → alerta contabilidade organizada', margem.alertas.some(a => a.includes('25%')));

  const divid = compararEnquadramento2026({ ...base, pctLucroDistribuido: 1 });
  check('G: distribuição quase total → alerta dividendos', divid.alertas.some(a => a.includes('dividendos')));

  check('G: TA a zero com gastos → alerta validar tributações autónomas', base.taManual === 0 && compararEnquadramento2026(base).alertas.some(a => a.toLowerCase().includes('autónomas')));
  check('G: clientes particulares ≥50% → alerta impacto comercial do IVA', compararEnquadramento2026(base).alertas.some(a => a.includes('particulares')));

  const salto = compararEnquadramento2026({ ...base, rend: { vendas: 260000, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 } });
  check('G: previsão >250k (limite +25%) → alerta organizada obrigatória no seguinte', salto.alertas.some(a => a.includes('25%') && a.includes('seguinte')));
}

// ── H: obrigações declarativas estimadas ──
{
  const peq = compararEnquadramento2026({
    ...defaultInputEnq2026(),
    rend: { vendas: 0, servicosProf: 13000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 14000, anoAtividade: 3,
  });
  const isen = peq.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'isencao53')!;
  approx('H: ENI simplificado + isenção = 5 obrigações (Mod3 + 4×SS)', isen.obrigacoes, 5);
  const r = compararEnquadramento2026(base);
  const socM = r.cenarios.find(c => c.rendimento === 'soc-irc-normal' && c.iva === 'mensal')!;
  approx('H: sociedade + IVA mensal = 38 obrigações (Mod22+IES+DMR 12+DeclSS 12+IVA 12)', socM.obrigacoes, 38);
}

// ── I: auto-preenchimento a partir do SAF-T (seedEnqFromSaft) ──
{
  const { seedEnqFromSaft } = await import('./enqSaftSeed');
  const emp = {
    id: 'x', nome: 'Teste',
    previsa: { rai_711: 50000, rai_72: 30000, rai_75: 1000, rai_cmv: 10000, rai_62: 5000, rai_63: 8000, rai_64: 2000 },
  } as never;
  const prof = { atividadePrincipal: 'servicos_listados', contabilidade: { clientes: 20000, caixaDepositos: 30000 } } as never;
  const { seed, preenchidos } = seedEnqFromSaft(emp, prof);
  approx('I: vendas do SAF-T (711)', seed.rend?.vendas ?? 0, 50000);
  approx('I: prestações 72 → serviços art. 151.º (atividade do perfil)', seed.rend?.servicosProf ?? 0, 30000);
  // rai_75 (subsídios à exploração) → rend.subsidiosExploracao (coef. 0,30); rai_78 → restantes (coef. 0,10)
  approx('I: subsídios à exploração (75)', seed.rend?.subsidiosExploracao ?? 0, 1000);
  approx('I: outros rendimentos (78)', seed.rend?.restantes ?? 0, 0);
  approx('I: faturação ano anterior = total SAF-T', seed.faturacaoAnoAnterior ?? 0, 81000);
  approx('I: gastos de caixa (sem depreciações 64)', seed.gastosReais ?? 0, 23000);
  approx('I: total balanço = ativo do perfil', seed.totalBalanco ?? 0, 50000);
  check('I: proveniência lista os campos', preenchidos.length >= 5);
  // atividade NÃO-151.º → prestações vão para "outros serviços"
  const outro = seedEnqFromSaft(emp, { atividadePrincipal: 'servicos_outros', contabilidade: {} } as never);
  approx('I: atividade não-151.º → 72 vai para outros serviços', outro.seed.rend?.outrosServicos ?? 0, 30000);
  // sem empresa → não preenche nada
  check('I: sem empresa → seed vazio', Object.keys(seedEnqFromSaft(null, undefined).seed).length === 0);
}


// ── D: teto mensal de 12×IAS também no enquadramento (antes faltava) ──
{
  const alto = {
    vendas: 0, servicosProf: 200000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0,
  } as Parameters<typeof ssIndependente>[0];
  approx('D: SS limitada ao teto (12×IAS × 12)', ssIndependente(alto), 77346.72 * 0.214);
}

// ── E: teto aplica-se à base TOTAL, não a cada parcela ──
{
  const misto = {
    vendas: 200000, servicosProf: 200000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0,
  } as Parameters<typeof ssIndependente>[0];
  approx('E: SS serviços+vendas limitada uma só vez', ssIndependente(misto), 77346.72 * 0.214);
}

// ── F: isenção de SS no 1.º ano de atividade (art. 164.º CRCSPSS) ──
{
  const rend = { vendas: 0, servicosProf: 40000, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 };
  approx('F: 1.º ano sem SS', ssIndependente(rend as never, 1), 0);
  check('F: 2.º ano já paga SS', ssIndependente(rend as never, 2) > 0);
}

// ── G: subsídios à exploração entram na matéria coletável do IRC simplificado ──
{
  const soSubsidios = { vendas: 0, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 10000, restantes: 0 };
  // Art. 86.º-B n.º 1 c): subsídios destinados à exploração = 0,10 (não 0,30)
  approx('G: MC = 10% dos subsídios à exploração (al. c)', materiaColetavelIrcSimplificado(soSubsidios as never, 3), 1000);
}

// ── J: crédito de IVA + autoliquidação ──
{
  const credito = compararEnquadramento2026({ ...base, ivaDedutivelCompras: 99999 });
  const c = credito.cenarios.find(x => x.iva !== 'isencao53')!;
  check('J: IVA dedutível > liquidado → saldo negativo (crédito, não escondido)', c.ivaSaldoAnual < 0);
  approx('J: pico de tesouraria com crédito = 0', c.ivaPicoTesouraria, 0);
  const auto = compararEnquadramento2026({ ...base, autoliquidacaoIVA: true });
  const ca = auto.cenarios.find(x => x.iva !== 'isencao53')!;
  approx('J: autoliquidação → saldo IVA 0', ca.ivaSaldoAnual, 0);
  check('J: autoliquidação gera alerta de tesouraria', auto.alertas.some(a => a.includes('Autoliquidação')));
}

// ── K: conformidade em destaque — regime atual incorreto, prejuízo, classificação ──
{
  const v = validarRegimes({ ...base, faturacaoAnoAnterior: 700000, temOperacoesIntracomunitarias: false });
  check('K: mensal obrigatório aos 700k', v.ivaMensalObrigatorio);
  const incorreto = compararEnquadramento2026({
    ...base, faturacaoAnoAnterior: 700000, regimeIvaAtual: 'trimestral',
    rend: { vendas: 700000, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
  });
  check('K: regime atual incorreto aparece como alerta principal', incorreto.alertas.some(a => a.includes('incorreto')));
  const intra = validarRegimes({ ...defaultInputEnq2026(), faturacaoAnoAnterior: 10000, anoAtividade: 3, rend: { vendas: 10000, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 }, temOperacoesIntracomunitarias: true });
  check('K: intracomunitárias excluem isenção art. 53.º aos 10k', !intra.ivaIsencao53.elegivel);
  const prej = compararEnquadramento2026({ ...base, gastosReais: 150000 });
  check('K: prejuízo gera alerta de viabilidade/report', prej.alertas.some(a => a.includes('Prejuízo operacional')));
  const classif = compararEnquadramento2026({
    ...defaultInputEnq2026(),
    rend: { vendas: 0, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 16657.5, restantes: 0 },
    faturacaoAnoAnterior: 16657.5, gastosReais: 24879, anoAtividade: 2,
  });
  check('K: tudo em 75/78 sem vendas/serviços → classificação suspeita', classif.alertas.some(a => a.includes('suspeita')));
}

// ── L: IRS Jovem cat. B + transparência + dividendos englobados ──
{
  const semJovem = compararEnquadramento2026(base);
  const comJovem = compararEnquadramento2026({ ...base, beneficioJovem: true, idade: 30, anoAtividade: 3 });
  const a = semJovem.cenarios.find(c => c.rendimento === 'eni-simplificado')!;
  const b = comJovem.cenarios.find(c => c.rendimento === 'eni-simplificado')!;
  check('L: IRS Jovem reduz o IRS do ENI simplificado', b.imposto < a.imposto);
  const transp = compararEnquadramento2026({ ...base, transparenciaFiscal: true, nrSocios: 2 });
  check('L: transparência fiscal cria cenário próprio', transp.cenarios.some(c => c.rendimento === 'soc-transparencia'));
  const transpC = transp.cenarios.find(c => c.rendimento === 'soc-transparencia')!;
  approx('L: transparência sem imposto sobre dividendos', transpC.impostoDividendos, 0);
  const engl = compararEnquadramento2026({ ...base, dividendosEnglobados: true });
  const engC = engl.cenarios.find(c => c.rendimento === 'soc-irc-normal')!;
  const liberC = semJovem.cenarios.find(c => c.rendimento === 'soc-irc-normal')!;
  check('L: englobamento muda o imposto sobre dividendos vs 28%', Math.abs(engC.impostoDividendos - liberC.impostoDividendos) > 1);
}

// ── M: regimes especiais de IVA — pequenos retalhistas (art. 60.º) + forfetário agrícola (arts. 59.º-A/B) ──
{
  const retalho: InputEnq2026 = {
    ...defaultInputEnq2026(),
    rend: { vendas: 40000, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 38000, anoAtividade: 3,
    gastosReais: 5000, ivaDedutivelCompras: 4600, // 4 600 total: 4 000 revenda + 600 investimento/outros
    ivaSuportadoRevenda: 4000,
    atividadeRetalho: true, volumeComprasAnoAnterior: 20000,
    accMensalSimplificado: 0, accMensalOrganizada: 100,
  };
  const v = validarRegimes(retalho);
  check('M: retalhista com compras 20k ≤ 50k → pequenos elegível', v.ivaPequenosRetalhistas.elegivel);
  check('M: compras >50k → pequenos excluído', !validarRegimes({ ...retalho, volumeComprasAnoAnterior: 60000 }).ivaPequenosRetalhistas.elegivel);
  check('M: sem compras indicadas → pequenos excluído com motivo', !validarRegimes({ ...retalho, volumeComprasAnoAnterior: undefined }).ivaPequenosRetalhistas.elegivel);
  check('M: não-retalhista → pequenos excluído', !validarRegimes({ ...retalho, atividadeRetalho: false }).ivaPequenosRetalhistas.elegivel);
  check('M: intracomunitárias → pequenos excluído (art. 60.º n.º 8)', !validarRegimes({ ...retalho, temOperacoesIntracomunitarias: true }).ivaPequenosRetalhistas.elegivel);

  const r = compararEnquadramento2026(retalho);
  const pq = r.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'pequenosRetalhistas')!;
  check('M: pequenos só combina com ENI simplificado', !!pq && !r.cenarios.some(c => c.iva === 'pequenosRetalhistas' && c.rendimento !== 'eni-simplificado'));
  // pagamento = 25% × 4 000 − 600 dedutível = 400 ; custo IVA = 4 600 + 400 = 5 000
  approx('M: pequenos — pagamento ao Estado (25% revenda − investimento)', pq.ivaSaldoAnual, 400);
  approx('M: pequenos — IVA não deduzido (compras + pagamento)', pq.custoIvaNaoDeduzido, 5000);
  approx('M: pequenos — pico trimestral = pagamento/4', pq.ivaPicoTesouraria, 100);
  approx('M: pequenos — obrigações IVA trimestrais (4)', pq.obrigacoes, 1 + 4 + 4);
  check('M: pequenos aparece nos excluídos para outros rendimentos', r.excluidos.some(e => e.label.includes('outros regimes de rendimento')));

  // Forfetário agrícola: exige art. 53.º + produtor; compensação 6% (mín. 10 €)
  const agric: InputEnq2026 = {
    ...defaultInputEnq2026(),
    rend: { vendas: 12000, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 11000, anoAtividade: 3,
    gastosReais: 3000, ivaDedutivelCompras: 300,
    atividadeAgricola: true, vendasAgricolasElegiveis: 10000,
  };
  const va = validarRegimes(agric);
  check('M: agricultor ≤15k → forfetário elegível', va.ivaForfetarioAgricola.elegivel);
  check('M: >15k → forfetário excluído (exige art. 53.º)', !validarRegimes({ ...agric, faturacaoAnoAnterior: 20000 }).ivaForfetarioAgricola.elegivel);
  check('M: não-agricultor → forfetário excluído', !validarRegimes({ ...agric, atividadeAgricola: false }).ivaForfetarioAgricola.elegivel);
  const ra = compararEnquadramento2026(agric);
  const fo = ra.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'forfetarioAgricola')!;
  const is53 = ra.cenarios.find(c => c.rendimento === 'eni-simplificado' && c.iva === 'isencao53')!;
  approx('M: forfetário — compensação 6% de 10 000 = 600', fo.compensacaoForfetaria, 600);
  approx('M: forfetário = isenção + compensação no disponível', fo.disponivel, is53.disponivel + 600);
  approx('M: forfetário — IVA das compras vira custo como na isenção', fo.custoIvaNaoDeduzido, 300);
  const foMin = compararEnquadramento2026({ ...agric, vendasAgricolasElegiveis: 100 }).cenarios.find(c => c.iva === 'forfetarioAgricola')!;
  approx('M: compensação < 10 € não é paga (art. 59.º-B n.º 6)', foMin.compensacaoForfetaria, 0);
}

// ── N: subsídios à exploração 0,10 (art.31 al. f) + redução + SS mínimo €20 ──
{
  const soSubs = { vendas: 0, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 10000, restantes: 0 };
  approx('N: subsídios exploração = 10% (al. f, não 30%)', rendColetavelIrsSimplificado(soSubs, 3, 0).rc, 1000);
  approx('N: subsídios exploração ano 1 = 10% × 50% (redução al. f)', rendColetavelIrsSimplificado(soSubs, 1, 0).rc, 500);
  approx('N: SS mínimo €20/mês sem rendimentos (art.163 n.º2)', ssIndependente({ vendas: 0, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 }, 3), 240);
  check('N: capital externo >20% exclui IRC simplificado (art.86-A n.º1 d)', !validarRegimes({ ...base, capitalExternoMais20Pct: true }).ircSimplificado.elegivel);
  check('N: maior cliente >80% → alerta entidade contratante 10% (art.140 CRC)', compararEnquadramento2026({ ...base, maiorClientePct: 0.9 }).alertas.some(a => a.includes('entidade contratante') && a.includes('10%')));
  check('N: acumulação SS reduz a contribuição do simplificado', ssIndependente(base.rend, 3, undefined, { acumulaDependente: true }) < ssIndependente(base.rend, 3));
}

if (fails) { console.error(`\n${fails} caso(s) FALHARAM`); process.exit(1); }
else console.log('\nTodos os casos golden do Enquadramento 2026 passaram.');
