import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatarPercentagem } from './formatos';

describe('formatarPercentagem — pt-PT, vírgula decimal (P1.3)', () => {
  it('taxas inteiras com 1 casa decimal', () => {
    assert.equal(formatarPercentagem(0.07), '7,0%');
    assert.equal(formatarPercentagem(0.08), '8,0%');
    assert.equal(formatarPercentagem(0), '0,0%');
  });
  it('taxas fracionadas mantêm as casas necessárias (até 2)', () => {
    assert.equal(formatarPercentagem(0.065), '6,5%');
    assert.equal(formatarPercentagem(0.075), '7,5%');
    assert.equal(formatarPercentagem(0.0332), '3,32%');
  });
  it('nunca usa ponto decimal nem devolve NaN', () => {
    for (const fracao of [0.07, 0.08, 0.065, 0, Number.NaN, Infinity]) {
      const s = formatarPercentagem(fracao);
      assert.ok(s.endsWith('%'));
      assert.ok(!s.includes('.'), `ponto decimal em ${s}`);
      assert.ok(!/NaN|Infinity/.test(s), `valor inválido em ${s}`);
    }
  });
});
