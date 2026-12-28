// Erros do cliente em D1: GET deixa de falhar (429) quando o binding existe,
// PATCH/DELETE coerentes, migração idempotente e fallback Firestore só sem D1.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  onRequestGet,
  onRequestPatch,
  onRequestPost,
  onRequestDelete,
} from './api/erros';
import { onRequestGet as ticketsGet } from './api/ai-tickets';
import { FakeD1 } from './_ticketsDbFake';
import { inserirTicketDb } from './_ticketsDb';

const SECRET = 'chave-teste';
const URL_ERROS = 'http://localhost/api/erros';

const getCtx = (env: Record<string, unknown>, url = URL_ERROS, secret: string | null = SECRET) => ({
  request: new Request(url, { headers: secret ? { 'x-admin-secret': secret } : {} }),
  env,
});

const patchCtx = (env: Record<string, unknown>, body: unknown, secret: string | null = SECRET) => ({
  request: new Request(URL_ERROS, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(secret ? { 'x-admin-secret': secret } : {}) },
    body: JSON.stringify(body),
  }),
  env,
});

const deleteCtx = (env: Record<string, unknown>, url = URL_ERROS, secret: string | null = SECRET) => ({
  request: new Request(url, { method: 'DELETE', headers: secret ? { 'x-admin-secret': secret } : {} }),
  env,
});

const postCtx = (env: Record<string, unknown>, body: unknown, ip: string) => ({
  request: new Request(URL_ERROS, {
    method: 'POST',
    headers: { 'content-type': 'application/json', Origin: 'https://estudo360.pt', 'CF-Connecting-IP': ip, 'User-Agent': 'TestUA/1.0' },
    body: JSON.stringify(body),
  }),
  env,
});

async function comFetch<T>(mock: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response, fn: (chamadas: Array<{ url: string; method: string; body?: string }>) => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  const chamadas: Array<{ url: string; method: string; body?: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    chamadas.push({ url, method: String(init?.method || 'GET'), body: typeof init?.body === 'string' ? init.body : undefined });
    return mock(input, init);
  }) as typeof fetch;
  try {
    return await fn(chamadas);
  } finally {
    globalThis.fetch = original;
  }
}

const fsDoc = (id: string, data: Record<string, unknown>) => ({
  name: `projects/demo/databases/(default)/documents/erros/${id}`,
  fields: Object.fromEntries(Object.entries(data).map(([k, v]) => {
    if (typeof v === 'string') return [k, { stringValue: v }];
    if (typeof v === 'boolean') return [k, { booleanValue: v }];
    if (typeof v === 'number') return [k, { integerValue: String(v) }];
    return [k, { nullValue: null }];
  })),
});

describe('erros — armazenamento D1 (TICKETS_DB / DATA_DB)', () => {
  it('POST grava em D1, GET lista (mais recente primeiro, stack cortada a 1000) sem tocar no Firestore', async () => {
    const db = new FakeD1();
    const env = { TICKETS_LINK_TOKEN: SECRET, TICKETS_DB: db };

    await comFetch(() => { throw new Error('não devia chamar a rede'); }, async (chamadas) => {
      const p1 = await onRequestPost(postCtx(env, { msg: 'Erro A', stack: 'a'.repeat(1500), url: '/app', build: 'b1' }, '203.0.113.1') as never);
      assert.equal(p1.status, 204);
      const p2 = await onRequestPost(postCtx(env, { msg: 'Erro B', stack: 'b'.repeat(1200), url: '/x', build: 'b2' }, '203.0.113.2') as never);
      assert.equal(p2.status, 204);
      assert.equal(db.erros.size, 2);

      // Datas distintas para a ordenação ser determinística.
      const linhas = [...db.erros.values()];
      assert.equal(linhas[0].msg, 'Erro A');
      assert.equal(linhas[0].stack, 'a'.repeat(1500));
      assert.equal(linhas[0].ua, 'TestUA/1.0');
      assert.equal(linhas[0].resolvido, 0);
      assert.equal(typeof linhas[0].created_at, 'number');
      linhas[0].created_at = 1000;
      linhas[1].created_at = 2000;

      const g = await onRequestGet(getCtx(env) as never);
      assert.equal(g.status, 200);
      const corpo = (await g.json()) as { erros: Array<Record<string, unknown>> };
      assert.equal(corpo.erros.length, 2);
      assert.equal(corpo.erros[0].msg, 'Erro B');
      assert.equal(corpo.erros[1].msg, 'Erro A');
      assert.equal((corpo.erros[1].stack as string).length, 1000);
      assert.equal(corpo.erros[0].resolvido, false);
      assert.equal(corpo.erros[0].createdAt, 2000);
      assert.equal(corpo.erros[0].ua, undefined);
      assert.equal(chamadas.length, 0, 'sem Firestore configurado nunca há leitura ao Firestore');
    });
  });

  it('POST/GET/PATCH/DELETE funcionam com DATA_DB quando não há TICKETS_DB', async () => {
    const db = new FakeD1();
    const env = { TICKETS_LINK_TOKEN: SECRET, DATA_DB: db };
    const p = await onRequestPost(postCtx(env, { msg: 'Erro DATA_DB' }, '203.0.113.3') as never);
    assert.equal(p.status, 204);
    assert.equal(db.erros.size, 1);
    const id = [...db.erros.keys()][0];

    const g = await onRequestGet(getCtx(env) as never);
    assert.equal(g.status, 200);
    const erros = ((await g.json()) as { erros: Array<{ id: string; msg: string }> }).erros;
    assert.equal(erros.length, 1);
    assert.equal(erros[0].id, id);
    assert.equal(erros[0].msg, 'Erro DATA_DB');

    const patch = await onRequestPatch(patchCtx(env, { id, resolvido: true }) as never);
    assert.equal(patch.status, 200);
    assert.deepEqual(await patch.json(), { ok: true, id, resolvido: true });
    assert.equal(db.erros.get(id)?.resolvido, 1);

    const del = await onRequestDelete(deleteCtx(env, `${URL_ERROS}?id=${id}`) as never);
    assert.equal(del.status, 200);
    assert.equal(db.erros.size, 0);
  });

  it('com TICKETS_DB e DATA_DB, os erros ficam no TICKETS_DB', async () => {
    const ticketsDb = new FakeD1();
    const dataDb = new FakeD1();
    const env = { TICKETS_LINK_TOKEN: SECRET, TICKETS_DB: ticketsDb, DATA_DB: dataDb };
    const p = await onRequestPost(postCtx(env, { msg: 'Onde fica?' }, '203.0.113.4') as never);
    assert.equal(p.status, 204);
    assert.equal(ticketsDb.erros.size, 1);
    assert.equal(dataDb.erros.size, 0);
  });

  it('PATCH: inexistente → 404; corpo inválido → 400; sem chave → 401; DELETE sem id → 400', async () => {
    const db = new FakeD1();
    const env = { TICKETS_LINK_TOKEN: SECRET, TICKETS_DB: db };
    const p404 = await onRequestPatch(patchCtx(env, { id: 'naoexiste', resolvido: true }) as never);
    assert.equal(p404.status, 404);
    const invalido = await onRequestPatch(patchCtx(env, { id: 'e1', resolvido: 'sim' }) as never);
    assert.equal(invalido.status, 400);
    const sem = await onRequestPatch(patchCtx(env, { id: 'e1', resolvido: true }, null) as never);
    assert.equal(sem.status, 401);
    const delInvalido = await onRequestDelete(deleteCtx(env, `${URL_ERROS}?id=../mal`) as never);
    assert.equal(delInvalido.status, 400);
    const delSem = await onRequestDelete(deleteCtx(env, `${URL_ERROS}?id=e1`, null) as never);
    assert.equal(delSem.status, 401);
  });

  it('POST sem origem permitida → 403; sem msg → 400', async () => {
    const db = new FakeD1();
    const env = { TICKETS_DB: db };
    const semOrigem = await onRequestPost({
      request: new Request(URL_ERROS, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msg: 'x' }) }),
      env,
    } as never);
    assert.equal(semOrigem.status, 403);
    const vazio = await onRequestPost(postCtx(env, { msg: '' }, '203.0.113.5') as never);
    assert.equal(vazio.status, 400);
    assert.equal(db.erros.size, 0);
  });
});

describe('erros — Firestore limitado (429) não afecta GET quando há D1', () => {
  const envComEmulador = (db: FakeD1) => ({
    TICKETS_LINK_TOKEN: SECRET,
    TICKETS_DB: db,
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:9',
    FIREBASE_PROJECT_ID: 'demo',
  });

  it('GET devolve 200 a partir do D1; a tentativa de migração falhada entra em cooldown e não repete', async () => {
    const db = new FakeD1();
    const seed = { id: 'err_seed', msg: 'Erro local', stack: '', url: '/a', ua: '', build: 'b', createdAt: 5000, resolvido: false };
    await onRequestPost(postCtx({ TICKETS_DB: db }, { msg: seed.msg, url: '/a' }, '203.0.113.10') as never);
    const id = [...db.erros.keys()][0];

    await comFetch(
      () => new Response(JSON.stringify({ error: { code: 429, message: 'RESOURCE_EXHAUSTED: quota' } }), { status: 429, headers: { 'content-type': 'application/json' } }),
      async (chamadas) => {
        const env = envComEmulador(db);
        const g1 = await onRequestGet(getCtx(env) as never);
        assert.equal(g1.status, 200, 'não pode devolver 429 por quota do Firestore');
        const c1 = (await g1.json()) as { erros: Array<Record<string, unknown>> };
        assert.equal(c1.erros.length, 1);
        assert.equal(c1.erros[0].id, id);
        assert.equal(c1.erros[0].msg, 'Erro local');
        assert.equal(chamadas.length, 1, 'primeira tentativa de migração tenta o Firestore uma vez');
        assert.equal(chamadas[0].method, 'GET');
        assert.ok(chamadas[0].url.includes('/documents/erros'));

        const prox = Number(db.meta.get('migracao_erros_firestore_v1_proxima_tentativa'));
        assert.ok(prox > Date.now(), 'cooldown gravado no meta');

        const g2 = await onRequestGet(getCtx(env) as never);
        assert.equal(g2.status, 200);
        assert.equal(((await g2.json()) as { erros: unknown[] }).erros.length, 1);
        assert.equal(chamadas.length, 1, 'segundo GET não volta a bater na quota esgotada');

        // PATCH/DELETE também não tocam no Firestore.
        const p = await onRequestPatch(patchCtx(env, { id, resolvido: true }) as never);
        assert.equal(p.status, 200);
        assert.equal(chamadas.length, 1);
      },
    );
  });

  it('migra os erros antigos do Firestore uma única vez (idempotente) e não sobrepõe os que já estão no D1', async () => {
    const db = new FakeD1();
    // Já existe no D1 com o mesmo id de um doc antigo: INSERT OR IGNORE tem de preservar o local.
    await onRequestPost(postCtx({ TICKETS_DB: db }, { msg: 'Local' }, '203.0.113.11') as never);
    const localId = [...db.erros.keys()][0];
    db.erros.get(localId)!.created_at = 9000;

    const docs = [
      fsDoc(localId, { msg: 'Antigo (não deve ganhar)', createdAt: 100, resolvido: false, stack: 's' }),
      fsDoc('old2', { msg: 'Antigo 2', createdAt: 1500, resolvido: true, stack: 'velho', url: '/old', build: 'b0' }),
    ];
    await comFetch(
      () => new Response(JSON.stringify({ documents: docs }), { status: 200, headers: { 'content-type': 'application/json' } }),
      async (chamadas) => {
        const env = envComEmulador(db);
        const g1 = await onRequestGet(getCtx(env) as never);
        assert.equal(g1.status, 200);
        const l1 = (await g1.json()) as { erros: Array<Record<string, unknown>> };
        assert.equal(l1.erros.length, 2);
        assert.equal(l1.erros[0].id, localId);
        assert.equal(l1.erros[0].msg, 'Local');
        assert.equal(l1.erros[1].id, 'old2');
        assert.equal(l1.erros[1].msg, 'Antigo 2');
        assert.equal(l1.erros[1].resolvido, true);
        assert.equal(l1.erros[1].createdAt, 1500);
        assert.ok(db.meta.get('migracao_erros_firestore_v1'), 'flag de migração gravada');
        assert.equal(chamadas.length, 1);

        const g2 = await onRequestGet(getCtx(env) as never);
        assert.equal(g2.status, 200);
        assert.equal(((await g2.json()) as { erros: unknown[] }).erros.length, 2);
        assert.equal(chamadas.length, 1, 'flag evita nova leitura do Firestore');
      },
    );
  });
});

describe('erros — fallback Firestore quando não há binding D1', () => {
  const envFs = { TICKETS_LINK_TOKEN: SECRET, FIRESTORE_EMULATOR_HOST: '127.0.0.1:9', FIREBASE_PROJECT_ID: 'demo' };

  it('GET lê do Firestore e mantém o 429 limite_temporario quando a quota está esgotada', async () => {
    await comFetch(
      () => new Response(JSON.stringify({ documents: [fsDoc('a1', { msg: 'Antigo', createdAt: 123, resolvido: true, stack: 'stack', url: '/u', build: 'b' })] }), { status: 200, headers: { 'content-type': 'application/json' } }),
      async () => {
        const g = await onRequestGet(getCtx(envFs) as never);
        assert.equal(g.status, 200);
        const erros = ((await g.json()) as { erros: Array<Record<string, unknown>> }).erros;
        assert.equal(erros.length, 1);
        assert.equal(erros[0].id, 'a1');
        assert.equal(erros[0].resolvido, true);
        assert.equal(erros[0].createdAt, 123);
      },
    );
    await comFetch(
      () => new Response('quota', { status: 429 }),
      async () => {
        const g = await onRequestGet(getCtx(envFs) as never);
        assert.equal(g.status, 429);
        assert.equal(((await g.json()) as { error: string }).error, 'limite_temporario');
      },
    );
  });

  it('POST e PATCH sem D1 continuam a escrever no Firestore', async () => {
    await comFetch(
      () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } }),
      async (chamadas) => {
        const p = await onRequestPost(postCtx(envFs, { msg: 'Erro FS' }, '203.0.113.20') as never);
        assert.equal(p.status, 204);
        assert.equal(chamadas.length, 1);
        assert.equal(chamadas[0].method, 'PATCH');
        assert.ok(chamadas[0].url.includes('/documents/erros/err_'));

        const patch = await onRequestPatch(patchCtx(envFs, { id: 'e1', resolvido: true }) as never);
        assert.equal(patch.status, 200);
        assert.equal(chamadas.length, 2);
        assert.equal(chamadas[1].method, 'PATCH');
        assert.ok(chamadas[1].url.includes('/documents/erros/e1'));
        assert.ok(String(chamadas[1].body).includes('"booleanValue":true'));
      },
    );
  });
});

describe('ai-tickets — migração Firestore deixa de repetir a cada GET', () => {
  it('quota 429: primeiro GET tenta uma vez, devolve 200 do D1; GET seguinte não chama o Firestore', async () => {
    const db = new FakeD1();
    await inserirTicketDb(db, {
      id: 'tk1', tipo: 'problema', title: 'T', detail: '', createdAt: 1000, status: 'novo', anexos: [],
    }, true);
    const env = { TICKETS_LINK_TOKEN: SECRET, TICKETS_DB: db, FIRESTORE_EMULATOR_HOST: '127.0.0.1:9', FIREBASE_PROJECT_ID: 'demo' };
    await comFetch(
      () => new Response('quota', { status: 429 }),
      async (chamadas) => {
        const g1 = await ticketsGet(getCtx(env, 'http://localhost/api/ai-tickets') as never);
        assert.equal(g1.status, 200);
        assert.equal(((await g1.json()) as { tickets: unknown[] }).tickets.length, 1);
        assert.equal(chamadas.length, 1);
        assert.ok(db.meta.get('migracao_firestore_v1_proxima_tentativa'));
        assert.equal(db.meta.get('migracao_firestore_v1'), undefined);

        const g2 = await ticketsGet(getCtx(env, 'http://localhost/api/ai-tickets') as never);
        assert.equal(g2.status, 200);
        assert.equal(chamadas.length, 1, 'cooldown impede ler o Firestore outra vez');
      },
    );
  });
});
