/**
 * api/backend.ts — interruptor de backend por gabinete.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestOptions } from './api/backend';
import { FakeD1 } from './_d1Fake';

const ctx = (db: FakeD1 | undefined, url: string, headers: Record<string, string> = {}) => ({
  request: new Request(url, { headers }),
  env: db ? { DATA_DB: db } : {},
});

describe('api/backend', () => {
  it('sem binding DATA_DB ou sem linhas → firestore', async () => {
    const r1 = await onRequestGet(ctx(undefined, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.equal(r1.status, 200);
    assert.deepEqual(await r1.json(), { backend: 'firestore' });
    const db = new FakeD1();
    const r2 = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.equal(r2.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await r2.json(), { backend: 'firestore' });
  });

  it('linha global * = d1 aplica-se a qualquer gabinete', async () => {
    const db = new FakeD1();
    db.semearBackend('*', 'd1');
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.deepEqual(await r.json(), { backend: 'd1' });
    const semGid = await onRequestGet(ctx(db, 'http://localhost/api/backend') as never);
    assert.deepEqual(await semGid.json(), { backend: 'd1' });
  });

  it('linha do gabinete ganha à global (canário e rollback por gabinete)', async () => {
    const db = new FakeD1();
    db.semearBackend('*', 'd1');
    db.semearBackend('gab_abc12345', 'firestore');
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.deepEqual(await r.json(), { backend: 'firestore' });
    const outro = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_outro1234') as never);
    assert.deepEqual(await outro.json(), { backend: 'd1' });
  });

  it('gabinete específico d1 com * firestore → d1', async () => {
    const db = new FakeD1();
    db.semearBackend('*', 'firestore');
    db.semearBackend('gab_abc12345', 'd1');
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.deepEqual(await r.json(), { backend: 'd1' });
  });

  it('valores inválidos na tabela são ignorados (fail-safe firestore)', async () => {
    const db = new FakeD1();
    db.semearBackend('*', 'd1');
    db.semearBackend('gab_abc12345', 'outro' as never);
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=gab_abc12345') as never);
    assert.deepEqual(await r.json(), { backend: 'd1' });
    const so = new FakeD1();
    so.semearBackend('*', 'mysql' as never);
    const r2 = await onRequestGet(ctx(so, 'http://localhost/api/backend') as never);
    assert.deepEqual(await r2.json(), { backend: 'firestore' });
  });

  it('gabinete com caracteres inválidos → 400', async () => {
    const db = new FakeD1();
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend?gabinete=abc%20def') as never);
    assert.equal(r.status, 400);
  });

  it('origem não autorizada → 403; OPTIONS → 204 com GET permitido', async () => {
    const db = new FakeD1();
    const r = await onRequestGet(ctx(db, 'http://localhost/api/backend', { Origin: 'https://evil.invalid' }) as never);
    assert.equal(r.status, 403);
    const opt = await onRequestOptions({ request: new Request('http://localhost/api/backend', { method: 'OPTIONS', headers: { Origin: 'https://estudo360.pt' } }), env: {} } as never);
    assert.equal(opt.status, 204);
    assert.match(opt.headers.get('Access-Control-Allow-Methods') || '', /GET/);
    assert.equal(opt.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
  });
});
