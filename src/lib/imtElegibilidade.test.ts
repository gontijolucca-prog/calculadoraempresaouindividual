// IMT Jovem — fronteiras de elegibilidade + gate de campos obrigatórios do IMT.
// Cobre a correção de 28-dez-2026: idade vazia/0 deixou de dar isenção indevida.
// Correr: node --import tsx src/lib/imtElegibilidade.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calcIMT } from './imt';
import { getMissingFields, isSimReady } from './simRequired';

const perto = (got: number, exp: number, tol = 0.02) =>
  assert.ok(Math.abs(got - exp) <= tol, `esperado ${exp}, obteve ${got}`);

describe('IMT Jovem — idade válida só entre 18 e 35 (inclusive)', () => {
  it('idade vazia/0/undefined/NaN/null não dá isenção (HPP + 1.ª habitação)', () => {
    for (const idade of [0, undefined, Number.NaN, null, -1]) {
      const r = calcIMT(300000, 'hpp', 'continente', true, idade as number);
      assert.equal(r.isentoJovem, false, `idade=${String(idade)}`);
      assert.equal(r.isento, false, `idade=${String(idade)}`);
      perto(r.imt, 10542.04);
      perto(r.impostoSelo, 2400);
      perto(r.total, 12942.04);
      assert.equal(r.taxaAplicada, 0.07);
    }
  });

  it('17 anos não é elegível; 18, 30 e 35 são; 36 não é', () => {
    const r17 = calcIMT(300000, 'hpp', 'continente', true, 17);
    assert.equal(r17.isentoJovem, false);
    perto(r17.imt, 10542.04);
    for (const idade of [18, 30, 35]) {
      const r = calcIMT(300000, 'hpp', 'continente', true, idade);
      assert.equal(r.isentoJovem, true, `idade=${idade}`);
      assert.equal(r.isento, true, `idade=${idade}`);
      assert.equal(r.imt, 0);
      assert.equal(r.impostoSelo, 0);
    }
    const r36 = calcIMT(300000, 'hpp', 'continente', true, 36);
    assert.equal(r36.isentoJovem, false);
    perto(r36.imt, 10542.04);
    perto(r36.impostoSelo, 2400);
  });

  it('sem 1.ª habitação ou fora de HPP nunca há IMT Jovem', () => {
    const sem1a = calcIMT(300000, 'hpp', 'continente', false, 30);
    assert.equal(sem1a.isentoJovem, false);
    perto(sem1a.imt, 10542.04);
    const secundaria = calcIMT(200000, 'habitacao', 'continente', true, 30);
    assert.equal(secundaria.isentoJovem, false);
    perto(secundaria.imt, 4605.5);
    for (const tipo of ['rustico', 'urbano_outros', 'outros'] as const) {
      assert.equal(calcIMT(100000, tipo, 'continente', true, 30).isentoJovem, false, tipo);
    }
  });

  it('fronteira 330 539 € (isenção total) vs 330 539,01 € (redução parcial)', () => {
    const noLimite = calcIMT(330539, 'hpp', 'continente', true, 30);
    assert.equal(noLimite.isentoJovem, true);
    assert.equal(noLimite.isento, true);
    assert.equal(noLimite.imt, 0);
    assert.equal(noLimite.impostoSelo, 0);

    const acima = calcIMT(330539.01, 'hpp', 'continente', true, 30);
    assert.equal(acima.isentoJovem, true);
    assert.equal(acima.isento, false); // redução parcial ≠ isenção total
    perto(acima.imt, 0.0008, 1e-6); // 8% × 0,01 €
    perto(acima.impostoSelo, 0.00008, 1e-6); // 0,8% × 0,01 €
    perto(acima.total, 0.00088, 1e-6);

    // Caso da tabela de ouro: 330 540 € → 1 € acima do limite
    const umEuroAcima = calcIMT(330540, 'hpp', 'continente', true, 30);
    assert.equal(umEuroAcima.isentoJovem, true);
    assert.equal(umEuroAcima.isento, false);
    perto(umEuroAcima.imt, 0.08);
    perto(umEuroAcima.impostoSelo, 0.01);
    perto(umEuroAcima.total, 0.09);
    assert.equal(umEuroAcima.taxaAplicada, 0.08);
  });

  it('fronteira 660 982 € (redução parcial) vs 660 982,01 € (sem benefício)', () => {
    const noLimite = calcIMT(660982, 'hpp', 'continente', true, 30);
    assert.equal(noLimite.isentoJovem, true);
    assert.equal(noLimite.isento, false);
    perto(noLimite.imt, 26435.44); // 39 115,21 − 12 679,77
    perto(noLimite.impostoSelo, 2643.54); // 330 443 × 0,8%

    const acima = calcIMT(660982.01, 'hpp', 'continente', true, 30);
    assert.equal(acima.isentoJovem, false);
    perto(acima.imt, 39658.92); // 6% plano
    perto(acima.impostoSelo, 5287.86); // 0,8% normal
    assert.equal(acima.taxaAplicada, 0.06);
  });

  it('regressão do caso auditado: 300 000 €, 30 anos, 1.ª habitação → poupança 12 942,04 €', () => {
    const jovem = calcIMT(300000, 'hpp', 'continente', true, 30);
    const normal = calcIMT(300000, 'hpp', 'continente', true, 36);
    assert.equal(jovem.total, 0);
    perto(normal.total - jovem.total, 12942.04);
  });
});

describe('simRequired — IMT: idade obrigatória em HPP + 1.ª habitação', () => {
  it('valor 0 → Valor do imóvel', () => {
    assert.deepEqual(getMissingFields('imt', { valor: 0 }), ['Valor do imóvel']);
  });

  it('HPP + 1.ª habitação + idade 0/undefined/NaN → Idade do comprador', () => {
    const base = { valor: 300000, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: true };
    for (const idade of [undefined, 0, Number.NaN, -5]) {
      assert.deepEqual(getMissingFields('imt', { ...base, idadeComprador: idade }), ['Idade do comprador'], String(idade));
    }
  });

  it('sem valor e sem idade lista os dois campos, por esta ordem', () => {
    assert.deepEqual(
      getMissingFields('imt', { valor: 0, tipo: 'hpp', primeiraHabitacao: true }),
      ['Valor do imóvel', 'Idade do comprador'],
    );
  });

  it('estado válido → pronto (18 e 35 inclusive)', () => {
    const s = { valor: 300000, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: true, idadeComprador: 18 };
    assert.deepEqual(getMissingFields('imt', s), []);
    assert.equal(isSimReady('imt', s), true);
    assert.equal(isSimReady('imt', { ...s, idadeComprador: 35 }), true);
  });

  it('a idade só é exigida em HPP + 1.ª habitação', () => {
    assert.equal(isSimReady('imt', { valor: 200000, tipo: 'hpp', primeiraHabitacao: false, idadeComprador: 0 }), true);
    assert.equal(isSimReady('imt', { valor: 200000, tipo: 'habitacao', primeiraHabitacao: true, idadeComprador: 0 }), true);
    assert.equal(isSimReady('imt', { valor: 200000, tipo: 'rustico', primeiraHabitacao: false, idadeComprador: 0 }), true);
    assert.equal(isSimReady('imt', { valor: 200000 }), true); // estado mínimo sem tipo (defaults do simulador)
    assert.equal(isSimReady('imt', { valor: 0.01, tipo: 'hpp', primeiraHabitacao: false, idadeComprador: 0 }), true);
  });
});
