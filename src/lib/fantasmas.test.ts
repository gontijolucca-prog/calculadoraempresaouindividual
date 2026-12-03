import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apagarFichas, fundirFantasmas } from './fantasmas';

const g = (nif: string, manter: string, ...apagar: string[]) => ({
  nif,
  manter: { id: manter },
  apagar: apagar.map(id => ({ id })),
});

describe('fantasmas — fundir', () => {
  it('funde cada grupo e conta as cópias apagadas', async () => {
    const chamadas: { manter: string; ids: string[] }[] = [];
    const r = await fundirFantasmas(
      [g('509', 'a', 'b', 'c'), g('510', 'd', 'e')],
      async (manter, ids) => { chamadas.push({ manter, ids }); return 2; },
    );
    assert.deepEqual(chamadas, [
      { manter: 'a', ids: ['b', 'c'] },
      { manter: 'd', ids: ['e'] },
    ]);
    assert.equal(r.grupos, 2);
    assert.equal(r.apagadas, 3);
    assert.equal(r.movidos, 4);
    assert.deepEqual(r.falhas, []);
  });

  it('ignora grupos sem manter ou sem cópias', async () => {
    const r = await fundirFantasmas(
      [g('1', '', 'x'), g('2', 'y'), { nif: '3', manter: { id: 'z' }, apagar: [{ id: 'z' }] }],
      async () => 1,
    );
    assert.equal(r.grupos, 0);
    assert.equal(r.apagadas, 0);
  });

  it('nunca manda apagar a própria ficha que fica', async () => {
    const vistos: string[][] = [];
    await fundirFantasmas([g('1', 'a', 'a', 'b')], async (_m, ids) => { vistos.push(ids); return 0; });
    assert.deepEqual(vistos, [['b']]);
  });

  it('uma falha não para os restantes grupos', async () => {
    const r = await fundirFantasmas(
      [g('1', 'a', 'b'), g('2', 'c', 'd')],
      async (manter) => { if (manter === 'a') throw new Error('sem rede'); return 3; },
    );
    assert.equal(r.grupos, 1);
    assert.equal(r.apagadas, 1);
    assert.equal(r.falhas.length, 1);
    assert.match(r.falhas[0], /sem rede/);
  });
});

describe('fantasmas — apagar fichas', () => {
  it('apaga todas e conta', async () => {
    const ids: string[] = [];
    const r = await apagarFichas([{ id: 'a' }, { id: 'b' }], async (id) => { ids.push(id); });
    assert.deepEqual(ids, ['a', 'b']);
    assert.equal(r.apagadas, 2);
    assert.deepEqual(r.falhas, []);
  });

  it('continua depois de uma falha', async () => {
    const r = await apagarFichas(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      async (id) => { if (id === 'b') throw new Error('bloqueado'); },
    );
    assert.equal(r.apagadas, 2);
    assert.equal(r.falhas.length, 1);
    assert.match(r.falhas[0], /bloqueado/);
  });

  it('salta ids vazios', async () => {
    const r = await apagarFichas([{ id: '' }, { id: 'a' }], async () => {});
    assert.equal(r.apagadas, 1);
  });
});
