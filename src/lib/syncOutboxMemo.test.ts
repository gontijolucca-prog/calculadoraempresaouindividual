import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// localStorage falso para provar que a outbox fica em memória e só relê quando
// outra aba altera o texto bruto da chave.
function instalarStorageFalso() {
  const dados = new Map<string, string>();
  let leituras = 0; let escritas = 0;
  const localStorage = {
    getItem(k: string) { leituras++; return dados.has(k) ? dados.get(k)! : null; },
    setItem(k: string, v: string) { escritas++; dados.set(k, v); },
    removeItem(k: string) { dados.delete(k); },
  };
  (globalThis as unknown as { window: unknown }).window = { localStorage };
  return { dados, localStorage, contar: () => ({ leituras, escritas }) };
}

describe('outbox em memória', () => {
  it('não volta a fazer JSON.parse a cada listOps e deteta alteração externa', async () => {
    const stor = instalarStorageFalso();
    const KEY = 'estudo360:v1:syncOutbox';
    const enviada = { v: 1, data: [{ id: 'op1', at: 1, tries: 0, kind: 'set', path: 'p', docId: 'd1', data: { a: 1 } }] };
    stor.localStorage.setItem(KEY, JSON.stringify(enviada));

    const sync = await import('./sync');
    const originalParse = JSON.parse;
    let parses = 0;
    JSON.parse = ((...args: Parameters<typeof JSON.parse>) => { parses++; return originalParse(...args); }) as typeof JSON.parse;
    try {
      const a = sync.listOps();
      const parsesDepoisDaPrimeira = parses;
      const b = sync.listOps();
      assert.equal(a.length, 1);
      assert.equal(b, a, 'segunda leitura devolve a mesma lista em memória');
      assert.equal(parses, parsesDepoisDaPrimeira, 'não voltou a fazer JSON.parse');

      sync.enqueueOp({ kind: 'set', path: 'p', docId: 'd2', data: { b: 2 } });
      assert.deepEqual(sync.listOps().map((o) => o.docId).sort(), ['d1', 'd2']);
      assert.equal(sync.getSyncSnapshot().queued, 2);

      // Outra aba grava uma fila diferente → a cache em memória é invalidada.
      const deFora = { v: 1, data: [{ id: 'op9', at: 9, tries: 0, kind: 'delete', path: 'p', docId: 'd9' }] };
      stor.localStorage.setItem(KEY, JSON.stringify(deFora));
      assert.deepEqual(sync.listOps().map((o) => o.id), ['op9']);

      sync.clearOutbox();
      assert.equal(sync.listOps().length, 0);
      assert.equal(sync.getSyncSnapshot().queued, 0);
    } finally {
      JSON.parse = originalParse;
    }
  });
});
