// Fonte única do IMT (imtResumo) + memória de cálculo + PDF dedicado.
// Correr: node --import tsx src/lib/imtResumo.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { imtResumo, type LinhaImt } from './imtResumo';
import { calcIMT, type Localizacao, type TipoImovel } from './imt';
import { detailSimulacao, summarizeSimulacao } from './simSummary';
import { resultSimulacao, destaquesImt } from './simResults';
import { construirRelatorioImt } from './imtPdf';

/** Normaliza espaços finos/não quebrados do Intl pt-PT para espaço normal. */
const N = (s: string): string => s.replace(/[\u00a0\u202f\u2009]/g, ' ');
const val = (linhas: LinhaImt[], label: string): string =>
  N(linhas.find((l) => l.label === label)?.valor ?? '');
const perto = (got: number, exp: number, tol = 0.02) =>
  assert.ok(Math.abs(got - exp) <= tol, `esperado ${exp}, obteve ${got}`);

const base = (over: Record<string, unknown> = {}) => ({
  valor: 200000, tipo: 'hpp', localizacao: 'continente',
  primeiraHabitacao: false, idadeComprador: 40, ...over,
});

describe('imtResumo — sem valor não há simulação nem PDF', () => {
  it('valor 0, negativo, NaN, undefined ou state nulo → null', () => {
    for (const valor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined, '200000', null]) {
      assert.equal(imtResumo(base({ valor })), null, `valor=${String(valor)}`);
    }
    assert.equal(imtResumo(null), null);
    assert.equal(imtResumo(undefined), null);
    assert.equal(imtResumo({}), null);
  });
  it('histórico/resultados ficam vazios com valor <= 0', () => {
    assert.deepEqual(detailSimulacao('imt', base({ valor: 0 })), []);
    assert.deepEqual(resultSimulacao('imt', base({ valor: 0 })), []);
    assert.deepEqual(destaquesImt(base({ valor: 0 })), []);
  });
});

describe('imtResumo — parâmetros legíveis em PT-PT (P0.3/C3)', () => {
  it('HPP 200 000 €: 6 linhas, labels PT e valores extensos (sem códigos internos)', () => {
    const r = imtResumo(base())!;
    assert.deepEqual(r.inputs.map((l) => l.label), [
      'Valor de aquisição', 'Tipo de imóvel', 'Localização',
      'Primeira habitação', 'Idade do comprador', 'Tabela aplicada',
    ]);
    assert.equal(val(r.inputs, 'Valor de aquisição'), '200 000,00 €');
    assert.equal(val(r.inputs, 'Tipo de imóvel'), 'Habitação Própria e Permanente (HPP)');
    assert.equal(val(r.inputs, 'Localização'), 'Continente');
    assert.equal(val(r.inputs, 'Primeira habitação'), 'Não');
    assert.equal(val(r.inputs, 'Idade do comprador'), '40 anos');
    assert.equal(val(r.inputs, 'Tabela aplicada'), 'HPP — Continente');
    const proibidos = ['hpp', 'habitacao', 'rustico', 'urbano_outros', 'outros', 'continente', 'madeira', 'acores'];
    for (const linha of r.inputs) {
      assert.ok(!proibidos.includes(linha.valor), `código interno em ${linha.label}: ${linha.valor}`);
    }
  });

  it('primeira habitação e idade: Sim/Não, n.º de anos, Por preencher e Não aplicável', () => {
    const jovem = imtResumo(base({ primeiraHabitacao: true, idadeComprador: 30 }))!;
    assert.equal(val(jovem.inputs, 'Primeira habitação'), 'Sim');
    assert.equal(val(jovem.inputs, 'Idade do comprador'), '30 anos');

    const semIdade = imtResumo(base({ primeiraHabitacao: true, idadeComprador: 0 }))!;
    assert.equal(val(semIdade.inputs, 'Primeira habitação'), 'Sim');
    assert.equal(val(semIdade.inputs, 'Idade do comprador'), 'Por preencher');

    const rustico = imtResumo(base({ tipo: 'rustico', idadeComprador: 0 }))!;
    assert.equal(val(rustico.inputs, 'Tipo de imóvel'), 'Prédio Rústico');
    assert.equal(val(rustico.inputs, 'Primeira habitação'), 'Não aplicável');
    assert.equal(val(rustico.inputs, 'Idade do comprador'), 'Não aplicável');
    assert.equal(val(rustico.inputs, 'Tabela aplicada'), 'Prédio rústico — taxa única 5 %');

    const urbano = imtResumo(base({ tipo: 'urbano_outros', idadeComprador: 0 }))!;
    assert.equal(val(urbano.inputs, 'Tipo de imóvel'), 'Prédio Urbano — Outros Fins (comércio, serviços)');
    assert.equal(val(urbano.inputs, 'Tabela aplicada'), 'Prédio urbano (outros fins) — taxa única 6,5 %');
    assert.equal(val(urbano.inputs, 'Idade do comprador'), 'Não aplicável');

    const secundaria = imtResumo(base({ tipo: 'habitacao' }))!;
    assert.equal(val(secundaria.inputs, 'Tipo de imóvel'), 'Habitação Secundária / Investimento');
    assert.equal(val(secundaria.inputs, 'Tabela aplicada'), 'Habitação secundária — Continente');

    const outros = imtResumo(base({ tipo: 'outros', idadeComprador: 0 }))!;
    assert.equal(val(outros.inputs, 'Tipo de imóvel'), 'Outros / Genérico');
    assert.equal(val(outros.inputs, 'Tabela aplicada'), 'Outros — taxa única 6,5 %');
  });

  it('regiões: Continente/Madeira/Açores e tabela regional marcada (+25 %)', () => {
    for (const [loc, label] of [['continente', 'Continente'], ['madeira', 'Madeira'], ['acores', 'Açores']] as [Localizacao, string][]) {
      const r = imtResumo(base({ localizacao: loc }))!;
      assert.equal(val(r.inputs, 'Localização'), label);
      const tabela = val(r.inputs, 'Tabela aplicada');
      if (loc === 'continente') {
        assert.equal(tabela, 'HPP — Continente');
      } else {
        assert.ok(tabela.startsWith(`HPP — ${label}`), tabela);
        assert.ok(tabela.includes('+25 %'), tabela);
      }
    }
  });
});

describe('imtResumo — resultados obrigatórios (C4/C5)', () => {
  it('HPP 200 000 €: IMT, Selo, Total, Total de aquisição, taxas, benefício e poupança', () => {
    const r = imtResumo(base())!;
    assert.deepEqual(r.resultados.map((l) => l.label), [
      'IMT', 'Imposto de Selo', 'Total de impostos', 'Valor total de aquisição',
      'Taxa marginal do escalão', 'Taxa efetiva de IMT', 'Benefício IMT Jovem', 'Poupança IMT Jovem',
    ]);
    assert.equal(val(r.resultados, 'IMT'), '3 542,04 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '1 600,00 €'); // milhares também em 4 dígitos
    assert.equal(val(r.resultados, 'Total de impostos'), '5 142,04 €');
    assert.equal(val(r.resultados, 'Valor total de aquisição'), '205 142,04 €');
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '7,0%');
    assert.equal(val(r.resultados, 'Taxa efetiva de IMT'), '1,77%');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Não aplicável');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '0,00 €');
    // IMT + Selo = Total; valor + Total = Total de aquisição
    perto(r.resultado.imt + r.resultado.impostoSelo, r.resultado.total, 1e-9);
    perto(200000 + r.resultado.total, 205142.04, 0.001);
  });

  it('histórico e PDF bebem da mesma fonte (detailSimulacao/resultSimulacao == imtResumo)', () => {
    const state = base();
    const r = imtResumo(state)!;
    assert.deepEqual(detailSimulacao('imt', state), r.inputs);
    assert.deepEqual(resultSimulacao('imt', state), r.resultados);
    // linhas «Não aplicável» / «0,00 €» nunca são filtradas no IMT
    const rustico = base({ tipo: 'rustico', idadeComprador: 0 });
    assert.deepEqual(detailSimulacao('imt', rustico), imtResumo(rustico)!.inputs);
    assert.ok(detailSimulacao('imt', rustico).some((l) => l.valor === 'Não aplicável'));
  });
});

describe('imtResumo — destaques (Total primeiro; sem três zeros em isenção total)', () => {
  it('sem benefício: Total de impostos, IMT e Valor total de aquisição', () => {
    const r = imtResumo(base())!;
    assert.equal(r.destaques[0].label, 'Total de impostos');
    assert.equal(N(r.destaques[0].valor), '5 142,04 €');
    assert.deepEqual(r.destaques.map((d) => d.label), ['Total de impostos', 'IMT', 'Valor total de aquisição']);
    assert.equal(N(r.destaques[2].valor), '205 142,04 €');
    assert.deepEqual(destaquesImt(base()), r.destaques);
  });

  it('isenção total (300 000 €, 30 anos): Total 0,00 € + Poupança 12 942,04 € (não três zeros)', () => {
    const state = base({ valor: 300000, primeiraHabitacao: true, idadeComprador: 30 });
    const r = imtResumo(state)!;
    assert.equal(r.destaques[0].label, 'Total de impostos');
    assert.equal(N(r.destaques[0].valor), '0,00 €');
    assert.deepEqual(r.destaques.map((d) => d.label), ['Total de impostos', 'Poupança IMT Jovem', 'Valor total de aquisição']);
    assert.equal(N(r.destaques[1].valor), '12 942,04 €');
    assert.equal(N(r.destaques[2].valor), '300 000,00 €');
    assert.equal(r.destaques.filter((d) => N(d.valor) === '0,00 €').length, 1);
    assert.ok(r.destaques.some((d) => d.label === 'Poupança IMT Jovem' && N(d.valor) === '12 942,04 €'));
    assert.equal(r.jovem.estado, 'isencao_total');
    assert.equal(r.jovem.label, 'Isenção total');
    assert.ok(r.jovem.motivo.includes('Isenção total — IMT Jovem'));
    assert.ok(N(r.jovem.motivo).includes('330 539,00 €'));
    assert.equal(N(val(r.resultados, 'Poupança IMT Jovem')), '12 942,04 €');
  });

  it('redução parcial (400 000 €, 30 anos): Total 6 112,57 €, IMT 5 556,88 €, Poupança 15 324,08 €', () => {
    const state = base({ valor: 400000, primeiraHabitacao: true, idadeComprador: 30 });
    const r = imtResumo(state)!;
    assert.deepEqual(r.destaques.map((d) => d.label), ['Total de impostos', 'IMT', 'Poupança IMT Jovem']);
    assert.equal(N(r.destaques[0].valor), '6 112,57 €');
    assert.equal(N(r.destaques[1].valor), '5 556,88 €');
    assert.equal(N(r.destaques[2].valor), '15 324,08 €');
    assert.equal(r.jovem.estado, 'reducao_parcial');
    assert.equal(r.jovem.label, 'Redução parcial');
    assert.equal(N(val(r.resultados, 'Imposto de Selo')), '555,69 €');
    assert.equal(N(val(r.resultados, 'Valor total de aquisição')), '406 112,57 €');
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '8,0%');
  });
});

describe('imtResumo — fronteiras do IMT Jovem (330 539 / 330 539,01 / 660 982 / 660 982,01)', () => {
  const jovem = (valor: number) => base({ valor, primeiraHabitacao: true, idadeComprador: 30 });

  it('330 539 € — isenção total', () => {
    const r = imtResumo(jovem(330539))!;
    assert.equal(r.jovem.estado, 'isencao_total');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Isenção total');
    assert.equal(val(r.resultados, 'IMT'), '0,00 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '0,00 €');
    assert.equal(val(r.resultados, 'Total de impostos'), '0,00 €');
    assert.equal(val(r.resultados, 'Valor total de aquisição'), '330 539,00 €');
    assert.equal(val(r.resultados, 'Taxa efetiva de IMT'), '0,0%');
    // Poupança face ao IMT normal de 330 539 € (8 % × 330 539 − 13 763,35 = 12 679,77) + Selo 2 644,31.
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '15 324,08 €');
    assert.equal(r.resultado.imt, 0);
    assert.equal(r.resultado.isentoJovem, true);
    assert.equal(r.resultado.isento, true);
    assert.equal(r.destaques[0].label, 'Total de impostos');
    assert.equal(N(r.destaques[1].valor), '15 324,08 €');
    const metodo = N(r.metodo.join(' | '));
    assert.ok(metodo.includes('IMT Jovem — isenção total (CIMT, art. 11.º-A)'));
    assert.ok(metodo.includes('Imposto de Selo: isento'));
    assert.ok(!metodo.includes('Imposto de Selo de 0,8 %'));
    assert.equal(r.baseLegal, 'CIMT, arts. 17.º e 11.º-A (DL n.º 48-A/2024; limites de 2026 atualizados pelo OE 2026)');
  });

  it('330 539,01 € — redução parcial (1 cêntimo acima)', () => {
    const r = imtResumo(jovem(330539.01))!;
    assert.equal(r.jovem.estado, 'reducao_parcial');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Redução parcial');
    assert.equal(r.resultado.isentoJovem, true);
    assert.equal(r.resultado.isento, false);
    perto(r.resultado.imt, 0.0008, 1e-9); // 8 % × 0,01 €
    perto(r.resultado.impostoSelo, 0.00008, 1e-9); // 0,8 % × 0,01 €
    perto(r.resultado.total, 0.00088, 1e-9);
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '8,0%');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '15 324,08 €');
    assert.ok(N(r.jovem.motivo).includes('entre 330 539,00 € e 660 982,00 €'));
    const metodo = N(r.metodo.join(' | '));
    assert.ok(metodo.includes('redução parcial (CIMT, art. 11.º-A)'));
    assert.ok(metodo.includes('o excedente'));
    assert.ok(metodo.includes('15 324,08 €'));
  });

  it('660 982 € — ainda redução parcial', () => {
    const r = imtResumo(jovem(660982))!;
    assert.equal(r.jovem.estado, 'reducao_parcial');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Redução parcial');
    assert.equal(r.resultado.isentoJovem, true);
    assert.equal(r.resultado.isento, false);
    perto(r.resultado.imt, 26435.44);
    perto(r.resultado.impostoSelo, 2643.54);
    perto(r.resultado.total, 29078.98);
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '8,0%');
    assert.equal(val(r.resultados, 'IMT'), '26 435,44 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '2 643,54 €');
    assert.equal(val(r.resultados, 'Total de impostos'), '29 078,98 €');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '15 324,08 €');
    assert.ok(N(r.metodo.join(' | ')).includes('8 % × 660 982,00 € − 13 763,35 € = 39 115,21 €'));
  });

  it('660 982,01 € — sem benefício (tabela normal, taxa única 6 %)', () => {
    const r = imtResumo(jovem(660982.01))!;
    assert.equal(r.jovem.estado, 'nao_aplicavel');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Não aplicável');
    assert.equal(r.resultado.isentoJovem, false);
    perto(r.resultado.imt, 39658.92);
    perto(r.resultado.impostoSelo, 5287.86);
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '6,0%');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '0,00 €');
    assert.equal(r.destaques[0].label, 'Total de impostos');
    assert.deepEqual(r.destaques.map((d) => d.label), ['Total de impostos', 'IMT', 'Valor total de aquisição']);
    const metodo = N(r.metodo.join(' | '));
    assert.ok(metodo.includes('sem benefício'));
    assert.ok(metodo.includes('acima do limite de redução parcial (660 982,00 €, Continente)'));
    assert.ok(metodo.includes('taxa única 6 %'));
    assert.ok(r.jovem.motivo.includes('sem benefício'));
  });
});

describe('imtResumo — idades 0/17/18/35/36 (IMT Jovem só entre 18 e 35)', () => {
  const caso = (idade: number) => base({ valor: 300000, primeiraHabitacao: true, idadeComprador: idade });

  it('0 anos (por preencher) não é elegível: IMT normal 10 542,04 € + Selo 2 400,00 €', () => {
    const r = imtResumo(caso(0))!;
    assert.equal(r.jovem.estado, 'nao_aplicavel');
    assert.equal(val(r.inputs, 'Idade do comprador'), 'Por preencher');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Não aplicável');
    assert.equal(val(r.resultados, 'IMT'), '10 542,04 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '2 400,00 €');
    assert.equal(val(r.resultados, 'Total de impostos'), '12 942,04 €');
    assert.equal(val(r.resultados, 'Taxa marginal do escalão'), '7,0%');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '0,00 €');
    assert.ok(r.jovem.motivo.includes('por preencher'));
    assert.equal(r.resultado.isentoJovem, false);
  });

  it('17 anos não é elegível', () => {
    const r = imtResumo(caso(17))!;
    assert.equal(r.jovem.estado, 'nao_aplicavel');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Não aplicável');
    assert.equal(val(r.resultados, 'IMT'), '10 542,04 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '2 400,00 €');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '0,00 €');
    assert.ok(r.jovem.motivo.includes('17 anos fora do intervalo de 18 a 35 anos'));
  });

  for (const idade of [18, 35]) {
    it(`${idade} anos é elegível: isenção total (0,00 €) e poupança 12 942,04 €`, () => {
      const r = imtResumo(caso(idade))!;
      assert.equal(r.jovem.estado, 'isencao_total');
      assert.equal(val(r.inputs, 'Idade do comprador'), `${idade} anos`);
      assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Isenção total');
      assert.equal(val(r.resultados, 'IMT'), '0,00 €');
      assert.equal(val(r.resultados, 'Imposto de Selo'), '0,00 €');
      assert.equal(val(r.resultados, 'Total de impostos'), '0,00 €');
      assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '12 942,04 €');
      assert.equal(r.resultado.isentoJovem, true);
      assert.equal(r.destaques[0].label, 'Total de impostos');
      assert.equal(N(r.destaques[1].valor), '12 942,04 €');
    });
  }

  it('36 anos não é elegível: IMT normal 10 542,04 € + Selo 2 400,00 €', () => {
    const r = imtResumo(caso(36))!;
    assert.equal(r.jovem.estado, 'nao_aplicavel');
    assert.equal(val(r.resultados, 'Benefício IMT Jovem'), 'Não aplicável');
    assert.equal(val(r.resultados, 'IMT'), '10 542,04 €');
    assert.equal(val(r.resultados, 'Imposto de Selo'), '2 400,00 €');
    assert.equal(val(r.resultados, 'Total de impostos'), '12 942,04 €');
    assert.equal(val(r.resultados, 'Poupança IMT Jovem'), '0,00 €');
    assert.ok(r.jovem.motivo.includes('36 anos fora do intervalo de 18 a 35 anos'));
    assert.equal(r.resultado.isentoJovem, false);
  });
});

describe('calcIMT — campos derivados e memória de cálculo (P0.4)', () => {
  it('HPP 200 000 €: taxa efetiva, taxa total, limites, tabela, base legal e fórmula', () => {
    const r = calcIMT(200000, 'hpp', 'continente', false, 40);
    perto(r.taxaEfetivaImt, 3542.04 / 200000, 1e-9);
    perto(r.taxaEfetivaTotal, 5142.04 / 200000, 1e-9);
    assert.equal(r.poupancaJovem, 0);
    assert.equal(r.beneficioJovem, 'nao_aplicavel');
    assert.equal(r.limiteIsencaoJovem, 330539);
    assert.equal(r.limiteReducaoJovem, 660982);
    assert.equal(r.tabela, 'HPP — Continente');
    assert.equal(r.baseLegal, 'CIMT, art. 17.º, n.º 1');
    assert.ok(Array.isArray(r.formula) && r.formula.length >= 3);
    assert.deepEqual(r.memoriaCalculo, r.formula);
    const metodo = N(r.formula.join(' | '));
    assert.ok(metodo.includes('HPP — Continente, 4.º escalão (até 330 539,00 €): 7 % × 200 000,00 € − 10 457,96 € = 3 542,04 €'));
    assert.ok(metodo.includes('Imposto de Selo: 0,8 % × 200 000,00 € = 1 600,00 €'));
    assert.ok(metodo.includes('Total de impostos: 3 542,04 € + 1 600,00 € = 5 142,04 €'));
  });

  it('HPP 100 000 €: 1.º escalão (0 %) — IMT 0,00 €; Selo 0,8 % = 800,00 €', () => {
    const r = imtResumo(base({ valor: 100000 }))!;
    const metodo = N(r.metodo.join(' | '));
    assert.ok(metodo.includes('1.º escalão (até 106 346,00 €), taxa 0 %: IMT 0,00 €'));
    assert.ok(metodo.includes('Imposto de Selo: 0,8 % × 100 000,00 € = 800,00 €'));
    assert.ok(metodo.includes('IMT Jovem: não aplicável'));
    assert.equal(r.resultado.isento, true); // isenção do 1.º escalão, não é IMT Jovem
    assert.equal(r.resultado.isentoJovem, false);
    assert.equal(r.resultado.beneficioJovem, 'nao_aplicavel');
    assert.equal(r.resultado.poupancaJovem, 0);
    assert.equal(val(r.resultados, 'Taxa efetiva de IMT'), '0,0%');
  });

  it('rústico: taxa única 5 %; outros urbanos: taxa única 6,5 %', () => {
    const rustico = calcIMT(100000, 'rustico', 'continente', false, 40);
    assert.equal(rustico.tabela, 'Prédio rústico — taxa única 5 %');
    assert.equal(rustico.baseLegal, 'CIMT, art. 17.º');
    const mRustico = N(rustico.formula.join(' | '));
    assert.ok(mRustico.includes('IMT: 5 % × 100 000,00 € = 5 000,00 €'));
    assert.ok(mRustico.includes('Imposto de Selo: 0,8 % × 100 000,00 € = 800,00 €'));
    assert.ok(mRustico.includes('Total de impostos: 5 000,00 € + 800,00 € = 5 800,00 €'));
    perto(rustico.taxaEfetivaImt, 0.05, 1e-9);

    const urbano = calcIMT(100000, 'urbano_outros', 'continente', false, 40);
    assert.equal(urbano.tabela, 'Prédio urbano (outros fins) — taxa única 6,5 %');
    const mUrbano = N(urbano.formula.join(' | '));
    assert.ok(mUrbano.includes('IMT: 6,5 % × 100 000,00 € = 6 500,00 €'));
    assert.ok(mUrbano.includes('Imposto de Selo: 0,8 % × 100 000,00 € = 800,00 €'));

    const outros = calcIMT(100000, 'outros' as TipoImovel, 'continente', false, 40);
    assert.equal(outros.tabela, 'Outros — taxa única 6,5 %');
    perto(outros.imt, 6500);
  });

  it('habitação secundária 200 000 €: escalão próprio (4.º, até 330 539 €) e dedução 9 394,50 €', () => {
    const r = calcIMT(200000, 'habitacao', 'continente', false, 40);
    assert.equal(r.tabela, 'Habitação secundária — Continente');
    assert.equal(r.baseLegal, 'CIMT, art. 17.º, n.º 2');
    const metodo = N(r.formula.join(' | '));
    assert.ok(metodo.includes('4.º escalão (até 330 539,00 €): 7 % × 200 000,00 € − 9 394,50 € = 4 605,50 €'));
    // 5.º escalão da habitação secundária termina em 633 931 € (não 660 982 € da HPP):
    // a 633 931 € ainda aplica 8 %; a 633 932 € já passa à taxa única de 6 %.
    const noLimite = calcIMT(633931, 'habitacao', 'continente', false, 40);
    assert.ok(N(noLimite.formula.join(' | ')).includes('5.º escalão (até 633 931,00 €): 8 % × 633 931,00 € − 12 699,89 €'));
    const acima = calcIMT(633932, 'habitacao', 'continente', false, 40);
    const mAcima = N(acima.formula.join(' | '));
    assert.ok(mAcima.includes('6.º escalão (até 1 150 853,00 €)'));
    assert.ok(mAcima.includes('taxa única 6 %'));
    perto(acima.imt, 633932 * 0.06);
  });

  it('Madeira: tabela regional com limites +25 % na fórmula', () => {
    const r = calcIMT(200000, 'hpp', 'madeira', false, 40);
    assert.equal(r.tabela, 'HPP — Madeira (limites +25 %)');
    const metodo = N(r.formula.join(' | '));
    assert.ok(metodo.includes('3.º escalão (até 247 933,75 €)'));
    assert.ok(metodo.includes('5 % × 200 000,00 €'));
    assert.ok(metodo.includes('1 886,22 €'));
    assert.equal(r.limiteIsencaoJovem, 413173.75);
    assert.equal(r.limiteReducaoJovem, 826227.5);
  });

  it('IMT Jovem parcial 400 000 €: fórmula própria (base isenta, excedente e poupança)', () => {
    const r = calcIMT(400000, 'hpp', 'continente', true, 30);
    perto(r.poupancaJovem, 15324.08);
    perto(r.taxaEfetivaImt, 5556.88 / 400000, 1e-9);
    perto(r.taxaEfetivaTotal, 6112.568 / 400000, 1e-9);
    assert.equal(r.beneficioJovem, 'reducao_parcial');
    const metodo = N(r.formula.join(' | '));
    assert.ok(metodo.includes('IMT Jovem — redução parcial (CIMT, art. 11.º-A): isenta a base até 330 539,00 €'));
    assert.ok(metodo.includes('IMT sobre a base isenta: 4.º escalão (até 330 539,00 €): 7 % × 330 539,00 € − 10 457,96 € = 12 679,77 €'));
    assert.ok(metodo.includes('IMT devido: 18 236,65 € − 12 679,77 € = 5 556,88 €'));
    assert.ok(metodo.includes('Imposto de Selo sobre o excedente: 0,8 % × 69 461,00 € = 555,69 €'));
    assert.ok(metodo.includes('Poupança IMT Jovem: 21 436,65 € (IMT + Selo normais) − 6 112,57 € = 15 324,08 €'));
    assert.ok(r.baseLegal.includes('11.º-A'));
    assert.ok(r.baseLegal.includes('48-A/2024'));
  });

  it('IMT Jovem 700 000 € (acima do teto): fórmula normal, 6.º escalão taxa única 6 %, sem poupança', () => {
    const r = calcIMT(700000, 'hpp', 'continente', true, 30);
    perto(r.imt, 42000);
    perto(r.impostoSelo, 5600);
    assert.equal(r.isentoJovem, false);
    assert.equal(r.beneficioJovem, 'nao_aplicavel');
    assert.equal(r.poupancaJovem, 0);
    const metodo = N(r.formula.join(' | '));
    assert.ok(metodo.includes('IMT Jovem: sem benefício'));
    assert.ok(metodo.includes('6.º escalão (até 1 150 853,00 €), taxa única 6 %: 6 % × 700 000,00 € = 42 000,00 €'));
    assert.ok(metodo.includes('Imposto de Selo: 0,8 % × 700 000,00 € = 5 600,00 €'));
  });

  it('valor inválido devolve resultado vazio coerente (sem NaN)', () => {
    const r = calcIMT(0, 'hpp', 'continente', true, 30);
    assert.equal(r.imt, 0);
    assert.equal(r.taxaEfetivaImt, 0);
    assert.deepEqual(r.formula, []);
    assert.equal(r.beneficioJovem, 'nao_aplicavel');
  });
});

describe('simSummary/simResults — IMT sem códigos internos e com milhares', () => {
  it('summarizeSimulacao usa tipos legíveis (inclui urbano_outros e outros; sem terreno morto)', () => {
    const u = summarizeSimulacao('imt', base({ tipo: 'urbano_outros' }));
    assert.ok(u.includes('Prédio urbano — outros fins'), u);
    assert.ok(!u.includes('urbano_outros'), u);
    assert.ok(N(u).includes('200 000,00 €'), u);
    const o = summarizeSimulacao('imt', base({ tipo: 'outros' }));
    assert.ok(o.includes('Outros / genérico'), o);
    const r = summarizeSimulacao('imt', base({ tipo: 'rustico' }));
    assert.ok(r.includes('Prédio rústico'), r);
    const h = summarizeSimulacao('imt', base({ tipo: 'habitacao' }));
    assert.ok(h.includes('Habitação secundária'), h);
    assert.ok(N(h).includes('Continente'));
  });
});

describe('imtPdf — relatório dedicado (sem Enquadramento da empresa; com pressupostos e memória)', () => {
  const escritorio = {
    nome: 'Gabinete Teste', nif: '509999999', cedulaProfissional: '12345',
    numeroInscricaoOCC: '99', email: 'geral@teste.pt', telefone: '210000000',
    morada: 'Rua A', codigoPostal: '1000-001', localidade: 'Lisboa', corPrimaria: '#0677FF',
  };

  function textoDoc(state: unknown): { texto: string; paginas: number; fator: number; bytes: Uint8Array } {
    const pdf = construirRelatorioImt({ state, cliente: 'Cliente Teste', nif: '501234567', escritorio });
    const bytes = pdf.paraBytes();
    const anyp = pdf as unknown as {
      escolherParaUmaFolha: () => { doc: { internal: { pages: string[][] } } };
    };
    const { doc } = anyp.escolherParaUmaFolha();
    const texto = doc.internal.pages.filter(Boolean).map((p) => p.join('\n')).join('\n');
    return { texto, paginas: pdf.paginasFinais(), fator: pdf.fatorFinal(), bytes };
  }

  it('HPP 200 000 €: 1–2 páginas, fator 1, sem «Enquadramento da empresa», com pressupostos e fórmula', () => {
    const { texto, paginas, fator, bytes } = textoDoc(base());
    assert.ok(paginas >= 1 && paginas <= 2, `páginas=${paginas}`);
    assert.equal(fator, 1);
    assert.ok(bytes.length > 5000);
    assert.ok(texto.includes('Total de impostos'));
    assert.ok(texto.includes('COMO SE CALCULA'));
    assert.ok(texto.includes('PRESSUPOSTOS DO IM'), 'secção de pressupostos do imóvel/comprador');
    assert.ok(!texto.toUpperCase().includes('ENQUADRAMENTO DA EMPRESA'));
    assert.ok(texto.includes('Base legal'));
    assert.ok(texto.includes('Gabinete Teste'));
  });

  it('isenção total e redução parcial geram PDF sem erro (fator 1, sem truncagem)', () => {
    for (const valor of [300000, 400000, 660982, 660983, 330539.01]) {
      const { paginas, fator, bytes } = textoDoc(base({ valor, primeiraHabitacao: true, idadeComprador: 30 }));
      assert.ok(paginas >= 1 && paginas <= 3, `valor=${valor} páginas=${paginas}`);
      assert.equal(fator, 1);
      assert.ok(bytes.length > 5000);
    }
  });

  it('sem valor de aquisição recusa construir o relatório', () => {
    assert.throws(() => construirRelatorioImt({ state: base({ valor: 0 }) }), /sem valor/i);
  });
});
