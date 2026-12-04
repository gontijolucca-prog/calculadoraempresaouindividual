import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { defaultCustosState } from './custosState';
import { getMissingFields } from './simRequired';
import { simHasData, summarizeSimulacao, detailSimulacao } from './simSummary';

describe('custos — estado e sistema', () => {
  it('defaults começam vazios no ano corrente', () => {
    const d = defaultCustosState(2026);
    assert.deepEqual(d, { descricao: '', inicio: '2026-01-01', termo: '2026-12-31', valor: 0, tipo: 'gasto' });
  });

  it('gating pede período e valor', () => {
    assert.deepEqual(getMissingFields('custos', {}), ['Período (início e termo)', 'Valor total do contrato']);
    assert.deepEqual(getMissingFields('custos', { inicio: '2026-01-01', termo: '2026-12-31', valor: 100 }), []);
  });

  it('gating da aquisição pede o preço', () => {
    assert.deepEqual(getMissingFields('aquisicao', {}), ['Preço da viatura']);
    assert.deepEqual(getMissingFields('aquisicao', { price: 30000 }), []);
  });

  it('simHasData distingue vazio de preenchido', () => {
    assert.equal(simHasData('custos', {}), false);
    assert.equal(simHasData('custos', { inicio: '2026-01-01', termo: '2026-06-30', valor: 1200 }), true);
    assert.equal(simHasData('aquisicao', {}), false);
    assert.equal(simHasData('aquisicao', { price: 30000 }), true);
  });

  it('resumos identificam cada simulação', () => {
    assert.match(summarizeSimulacao('custos', { descricao: '', tipo: 'gasto', valor: 1200, inicio: '2026-01-01', termo: '2026-12-31' }), /1200,00/);
    assert.match(summarizeSimulacao('aquisicao', { price: 30000, modoAquisicao: 'leasing' }), /Leasing/);
  });

  it('detalhes trazem os campos-chave', () => {
    const d = detailSimulacao('custos', { valor: 1200, tipo: 'gasto', inicio: '2026-01-01', termo: '2026-12-31' });
    assert.ok(d.some(x => x.label === 'Valor total'));
    const a = detailSimulacao('aquisicao', { price: 30000, modoAquisicao: 'compra', categoria: 'passageiros' });
    assert.ok(a.some(x => x.label === 'Preço'));
  });
});
