// Testes da semente da ficha para o simulador de Aquisição de viatura.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { seedAquisicaoFromProfile } from './aquisicaoState';
import { defaultProfile } from '../ClientProfile';

describe('seedAquisicaoFromProfile', () => {
  it('ENI → IRS; sociedade → IRC', () => {
    assert.equal(seedAquisicaoFromProfile({ ...defaultProfile, tipoEntidade: 'eni' }).regimeTributario, 'irs');
    assert.equal(seedAquisicaoFromProfile({ ...defaultProfile, tipoEntidade: 'lda' }).regimeTributario, 'irc');
  });
  it('diagnóstico de viaturas alimenta categoria, motor e preço', () => {
    const p = { ...defaultProfile, viaturasDiag: { tem: 'sim' as const, tipo: { comercial: true, passageiros: false, eletrico: true, hibrido: false }, valor: 35000 } };
    const s = seedAquisicaoFromProfile(p);
    assert.equal(s.categoria, 'comercial');
    assert.equal(s.motor, 'electric');
    assert.equal(s.price, 35000);
  });
  it('sem diagnóstico → preço 0 e passageiros', () => {
    const s = seedAquisicaoFromProfile(defaultProfile);
    assert.equal(s.categoria, 'passageiros');
    assert.equal(s.price, 0);
  });
});
