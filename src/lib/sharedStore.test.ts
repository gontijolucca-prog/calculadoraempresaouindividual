import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSharedStore } from './sharedStore';

describe('loja partilhada (contagem de referências)', () => {
  it('abre 1 fonte para vários subscritores e só cancela quando o último sai', () => {
    const store = createSharedStore<number>();
    let starts = 0;
    let stops = 0;
    let emit: (v: number) => void = () => {};
    const start = (e: (v: number) => void) => { starts++; emit = e; return () => { stops++; }; };

    const a: number[] = [];
    const b: number[] = [];
    const unsubA = store.subscribe(start, (v) => a.push(v));
    assert.equal(starts, 1);
    emit(1);
    const unsubB = store.subscribe(start, (v) => b.push(v));
    assert.equal(starts, 1, 'segundo subscritor reutiliza a fonte');
    assert.deepEqual(a, [1]);
    assert.deepEqual(b, [1], 'tardio recebe o último valor sem nova subscrição');

    emit(2);
    assert.deepEqual(a, [1, 2]);
    assert.deepEqual(b, [1, 2]);
    assert.equal(store.size(), 2);

    unsubA();
    assert.equal(stops, 0);
    unsubB();
    assert.equal(stops, 1);
    assert.equal(store.size(), 0);

    // Depois de todos saírem, um novo subscritor volta a arrancar a fonte.
    const c: number[] = [];
    const unsubC = store.subscribe(start, (v) => c.push(v));
    assert.equal(starts, 2);
    emit(3);
    assert.deepEqual(c, [3]);
    unsubC();
    assert.equal(stops, 2);
  });

  it('desligar duas vezes o mesmo subscritor não cancela a fonte duas vezes', () => {
    const store = createSharedStore<string>();
    let stops = 0;
    const unsub = store.subscribe(() => () => { stops++; }, () => {});
    unsub();
    unsub();
    assert.equal(stops, 1);
  });

  it('um subscritor que rebenta não impede os outros de receber', () => {
    const store = createSharedStore<number>();
    const start = (e: (v: number) => void) => { setTimeout(() => e(7), 0); return () => {}; };
    const vistos: number[] = [];
    store.subscribe(start, () => { throw new Error('partido'); });
    store.subscribe(start, (v) => vistos.push(v));
    return new Promise<void>((resolve) => {
      setTimeout(() => { assert.deepEqual(vistos, [7]); resolve(); }, 10);
    });
  });
});
