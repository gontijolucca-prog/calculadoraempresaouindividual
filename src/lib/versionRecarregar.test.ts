// Reload de nova versão: o URL tem de ser diferente do atual (mesmo URL = no-op no Chrome)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { urlParaRecarregar } from './version-checker';

describe('urlParaRecarregar', () => {
  it('muda o URL (cache-bust) e preserva a rota no hash', () => {
    const href = 'https://estudo360.pt/?v=abc#/cliente/emp_t2/salario';
    const novo = urlParaRecarregar(href, 123);
    assert.notEqual(novo, href);
    const u = new URL(novo);
    assert.equal(u.searchParams.get('_r'), '123');
    assert.equal(u.searchParams.get('v'), 'abc');
    assert.equal(u.hash, '#/cliente/emp_t2/salario');
  });

  it('funciona sem query/hash', () => {
    assert.equal(urlParaRecarregar('https://estudo360.pt/', 7), 'https://estudo360.pt/?_r=7');
  });

  it('preserva parâmetros existentes e reescreve _r antigo', () => {
    const u = new URL(urlParaRecarregar('https://estudo360.pt/?_r=1&x=2#gabinete', 99));
    assert.equal(u.searchParams.get('x'), '2');
    assert.equal(u.searchParams.get('_r'), '99');
    assert.equal(u.hash, '#gabinete');
  });
});
