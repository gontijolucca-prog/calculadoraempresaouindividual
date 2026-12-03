import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setByPath } from '../ai/actions';

describe('setByPath — preenchimento do AI Contabilista', () => {
  it('escreve num caminho simples', () => {
    assert.deepEqual(setByPath({ a: 1 }, 'b', 2), { a: 1, b: 2 });
  });

  it('escreve em caminho aninhado sem tocar no original', () => {
    const orig = { custos: { mercadorias: 0 } };
    const r = setByPath(orig, 'custos.mercadorias', 100);
    assert.equal(r.custos.mercadorias, 100);
    assert.equal(orig.custos.mercadorias, 0);
  });

  it('cria objetos intermédios em falta', () => {
    assert.deepEqual(setByPath({}, 'a.b.c', 1), { a: { b: { c: 1 } } });
  });

  it('não altera o protótipo (__proto__)', () => {
    const r: any = setByPath({ a: 1 }, '__proto__.envenenado', true);
    assert.equal(({} as any).envenenado, undefined);
    assert.equal(r.envenenado, undefined);
  });

  it('não altera constructor nem prototype', () => {
    const r: any = setByPath({}, 'constructor.prototype.x', 1);
    assert.equal(({} as any).x, undefined);
    assert.equal(Object.prototype.hasOwnProperty.call(r, 'constructor'), false);
  });

  it('caminho vazio devolve o objeto intacto', () => {
    const o = { a: 1 };
    assert.equal(setByPath(o, '', 2), o);
    assert.equal(setByPath(o, '   ', 2), o);
  });
});
