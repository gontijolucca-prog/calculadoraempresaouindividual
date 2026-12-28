// Campos obrigatórios por simulador: contrato fixo para nunca bloquear um
// simulador à toa nem deixar calcular com dados em falta.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getMissingFields, isSimReady } from './simRequired';

describe('simRequired — cada simulador tem obrigatórios definidos e claros', () => {
  it('ticket: restaurante exige pessoas, valor diário, dias e meses', () => {
    const base = { tipoTicket: 'restaurante', employees: 0, ticketValue: 0, daysPerMonth: 22, months: 12 };
    const m = getMissingFields('ticket', base);
    assert.ok(m.some((x) => /beneficiários/.test(x)));
    assert.ok(m.some((x) => /Valor diário/.test(x)));
    assert.equal(isSimReady('ticket', { ...base, employees: 5, ticketValue: 10.46 }), true);
    // campos limpos deixam de estar prontos (dias/meses são obrigatórios também)
    assert.equal(isSimReady('ticket', { ...base, employees: 5, ticketValue: 10.46, daysPerMonth: 0 }), false);
    assert.equal(isSimReady('ticket', { ...base, employees: 5, ticketValue: 10.46, months: 0 }), false);
  });

  it('ticket: outros tipos exigem valor anual por pessoa/viatura', () => {
    const base = { tipoTicket: 'infancia', employees: 3, valorAnualPorPessoa: 0 };
    assert.ok(getMissingFields('ticket', base).some((x) => /Valor anual/.test(x)));
    assert.equal(isSimReady('ticket', { ...base, valorAnualPorPessoa: 600 }), true);
  });

  it('vehicle / imt / imoveis / salario / selfss: um obrigatório principal', () => {
    assert.deepEqual(getMissingFields('vehicle', { price: 0 }), ['Custo de aquisição']);
    assert.equal(isSimReady('vehicle', { price: 30000 }), true);
    assert.ok(getMissingFields('imt', { valor: 0 }).length === 1);
    assert.equal(isSimReady('imt', { valor: 250000 }), true);
    assert.ok(getMissingFields('imoveis', { valorImovel: 0 }).length === 1);
    assert.equal(isSimReady('imoveis', { valorImovel: 200000 }), true);
    assert.ok(getMissingFields('salario', { salarioBruto: 0 }).length === 1);
    assert.equal(isSimReady('salario', { salarioBruto: 1200 }), true);
    // fronteiras do gate: negativo/NaN/infinito/string não geram; 0,01 gera
    assert.equal(isSimReady('salario', { salarioBruto: -1 }), false);
    assert.equal(isSimReady('salario', { salarioBruto: Number.NaN }), false);
    assert.equal(isSimReady('salario', { salarioBruto: Number.POSITIVE_INFINITY }), false);
    assert.equal(isSimReady('salario', { salarioBruto: '2000' }), false);
    assert.equal(isSimReady('salario', { salarioBruto: 0.01 }), true);
    assert.ok(getMissingFields('selfss', { income: 0 }).length === 1);
    assert.equal(isSimReady('selfss', { income: 1500 }), true);
  });

  it('imt: idade só é obrigatória em HPP + 1.ª habitação quando falta (0/vazio/NaN)', () => {
    const base = { valor: 250000, tipo: 'hpp', primeiraHabitacao: true };
    for (const idade of [0, undefined, null, Number.NaN, -1]) {
      const m = getMissingFields('imt', { ...base, idadeComprador: idade });
      assert.ok(m.some((x) => /Idade do comprador/.test(x)), `idade ${String(idade)} devia estar em falta`);
      assert.equal(isSimReady('imt', { ...base, idadeComprador: idade }), false);
    }
    // 17 e 36 são idades preenchidas (não elegíveis para IMT Jovem, mas o cálculo normal corre).
    for (const idade of [17, 18, 30, 35, 36]) {
      assert.deepEqual(getMissingFields('imt', { ...base, idadeComprador: idade }), []);
      assert.equal(isSimReady('imt', { ...base, idadeComprador: idade }), true);
    }
    // Sem 1.ª habitação ou fora de HPP a idade não decide nada → não é obrigatória.
    assert.deepEqual(getMissingFields('imt', { ...base, primeiraHabitacao: false, idadeComprador: 0 }), []);
    assert.deepEqual(getMissingFields('imt', { ...base, tipo: 'habitacao', idadeComprador: 0 }), []);
    assert.deepEqual(getMissingFields('imt', { ...base, tipo: 'rustico', idadeComprador: 0 }), []);
    // Valor em falta + idade em falta → ambos listados.
    const ambos = getMissingFields('imt', { valor: 0, tipo: 'hpp', primeiraHabitacao: true, idadeComprador: 0 });
    assert.equal(ambos.length, 2);
    assert.ok(ambos.includes('Valor do imóvel'));
    assert.ok(ambos.includes('Idade do comprador'));
  });

  it('tax exige faturação anual prevista', () => {
    assert.ok(getMissingFields('tax', { rev: 0 }).length === 1);
    assert.equal(isSimReady('tax', { rev: 50000 }), true);
  });

  it('diagnostico exige ativo total e volume de negócios', () => {
    const m = getMissingFields('diagnostico', {});
    assert.equal(m.length, 2);
    assert.equal(isSimReady('diagnostico', { ativoTotal: 100000, volumeNegocios: 50000 }), true);
  });

  it('irs aceita qualquer fonte de rendimento, incluindo Cat. B organizada', () => {
    const vazio = { agregado: [{ rendTrabalho: 0, atividade: 0, lucroCatBOrganizado: 0 }], rendimentosAutonomos: {} };
    assert.equal(isSimReady('irs', vazio), false);
    assert.equal(isSimReady('irs', { ...vazio, agregado: [{ rendTrabalho: 1 }] }), true);
    assert.equal(isSimReady('irs', { ...vazio, agregado: [{ atividade: 500 }] }), true);
    assert.equal(isSimReady('irs', { ...vazio, agregado: [{ lucroCatBOrganizado: 12000 }] }), true);
    assert.equal(isSimReady('irs', { ...vazio, rendimentosAutonomos: { capitais: 300 } }), true);
    assert.equal(isSimReady('irs', { ...vazio, rendimentosAutonomos: { maisValiasImobiliarias: 1000 } }), true);
  });

  it('previsa aceita volume de negócios ou RAI lançado', () => {
    assert.equal(isSimReady('previsa', {}), false);
    assert.equal(isSimReady('previsa', { volumeNegocios: 100000 }), true);
    assert.equal(isSimReady('previsa', { volumeNegocios: 0, c701_rai: 15000 }), true);
    assert.equal(isSimReady('previsa', { volumeNegocios: 0, c753: 9000 }), true);
  });

  it('custos diferidos exige datas e valor; aquisicao exige preço', () => {
    const m = getMissingFields('custos', { inicio: '', termo: '', valor: 0 });
    assert.equal(m.length, 2);
    assert.equal(isSimReady('custos', { inicio: '2026-01-01', termo: '2026-12-31', valor: 100 }), true);
    assert.equal(isSimReady('custos', { inicio: '2026-01-01', termo: '2026-12-31', valor: 0 }), false);
    assert.ok(getMissingFields('aquisicao', { price: 0 }).length === 1);
    assert.equal(isSimReady('aquisicao', { price: 25000 }), true);
  });

  it('mensagens nunca aparecem vazias nem com *', () => {
    for (const [view, state] of [
      ['ticket', {}], ['vehicle', {}], ['tax', {}], ['imt', {}], ['imoveis', {}], ['selfss', {}],
      ['salario', {}], ['irs', {}], ['diagnostico', {}], ['previsa', {}], ['custos', {}], ['aquisicao', {}],
    ] as const) {
      for (const m of getMissingFields(view, state)) {
        assert.ok(m.trim().length > 2, `${view}: frase vazia`);
        assert.ok(!m.includes('*'), `${view}: asterisco na mensagem (${m})`);
      }
    }
  });
});
