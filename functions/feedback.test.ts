// SubmissÃ£o e leitura dos prÃ³prios tickets (/api/feedback) com D1 em memÃ³ria.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPost } from './api/feedback';
import { FakeD1 } from './_ticketsDbFake';
import { normalizarTicketEntrada } from './_ticketsDb';

const ORIGINAL_FETCH = globalThis.fetch;
function mockIdentity(uid = 'uid_teste', email = 'teste@exemplo.pt') {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('accounts:lookup')) {
      return new Response(JSON.stringify({ users: [{ localId: uid, email }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return ORIGINAL_FETCH(input, init);
  }) as typeof fetch;
}

const ctxPost = (db: FakeD1 | undefined, body: unknown, opts: { auth?: boolean; origin?: string } = {}) => ({
  request: new Request('https://estudo360.pt/api/feedback', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Origin: opts.origin ?? 'https://estudo360.pt',
      ...(opts.auth === false ? {} : { Authorization: 'Bearer token-teste' }),
    },
    body: JSON.stringify(body),
  }),
  env: { ...(db ? { TICKETS_DB: db } : {}) },
});

const ctxGet = (db: FakeD1 | undefined, opts: { auth?: boolean } = {}) => ({
  request: new Request('https://estudo360.pt/api/feedback', {
    method: 'GET',
    headers: { ...(opts.auth === false ? {} : { Authorization: 'Bearer token-teste' }) },
  }),
  env: { ...(db ? { TICKETS_DB: db } : {}) },
});

describe('feedback â€” normalizaÃ§Ã£o', () => {
  it('exige tÃ­tulo e limita o tamanho dos campos', () => {
    assert.equal(normalizarTicketEntrada({ title: '   ' }).ok, false);
    const r = normalizarTicketEntrada({ title: 'x'.repeat(300), detail: 'y'.repeat(9000), tipo: 'outro', createdAt: 1 }, { uid: 'u1' });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.ticket.title.length, 200);
      assert.equal(r.ticket.detail.length, 3000);
      assert.equal(r.ticket.tipo, 'sugestao');
      assert.equal(r.ticket.uid, 'u1');
      assert.equal(r.ticket.status, 'novo');
      assert.ok(r.ticket.createdAt > 1_700_000_000_000);
    }
  });
});

describe('feedback â€” POST/GET', () => {
  it('POST sem autenticaÃ§Ã£o â†’ 401; origem errada â†’ 403', async () => {
    const db = new FakeD1();
    try {
      mockIdentity();
      const semAuth = await onRequestPost(ctxPost(db, { title: 'Teste' }, { auth: false }) as never);
      assert.equal(semAuth.status, 401);
      const origem = await onRequestPost(ctxPost(db, { title: 'Teste' }, { origin: 'https://mau.example' }) as never);
      assert.equal(origem.status, 403);
    } finally {
      globalThis.fetch = ORIGINAL_FETCH;
    }
  });

  it('POST guarda o ticket no D1 com uid do token; GET devolve sÃ³ os do utilizador', async () => {
    const db = new FakeD1();
    try {
      mockIdentity('uid_teste');
      const r = await onRequestPost(ctxPost(db, {
        tipo: 'problema', title: 'BotÃ£o nÃ£o responde', detail: 'Ao clicar em Guardar', area: 'problema',
        autor: 'Ana Â· EscritÃ³rio', vista: 'RelatÃ³rios', uid: 'uid_forjado',
        anexos: [{ nome: 'print.png', tipo: 'image/png', tamanho: 12, dataUrl: 'data:image/png;base64,AA==' }, { nome: 'mau', tipo: 'x', dataUrl: 'http://x' }],
      }) as never);
      assert.equal(r.status, 200);
      const j = await r.json() as { ok: boolean; id: string };
      assert.equal(j.ok, true);
      assert.match(j.id, /^tk_[a-z0-9]+_[a-f0-9]+$/);
      const row = db.tickets.get(j.id);
      assert.ok(row);
      assert.equal(row?.uid, 'uid_teste');
      assert.equal(row?.title, 'BotÃ£o nÃ£o responde');
      const anexos = JSON.parse(String(row?.anexos)) as unknown[];
      assert.equal(anexos.length, 1);

      // Outro utilizador nÃ£o vÃª este ticket.
      db.tickets.set('outro', { id: 'outro', tipo: 'sugestao', title: 'De outro', detail: '', area: null, autor: null, uid: 'uid_outro', vista: null, createdAt: 100, status: 'novo', anexos: '[]' });
      const g = await onRequestGet(ctxGet(db) as never);
      assert.equal(g.status, 200);
      const lista = (await g.json() as { tickets: Array<Record<string, unknown>> }).tickets;
      assert.equal(lista.length, 1);
      assert.equal(lista[0].id, j.id);
      assert.equal(lista[0].status, 'novo');
    } finally {
      globalThis.fetch = ORIGINAL_FETCH;
    }
  });

  it('POST com tÃ­tulo vazio â†’ 400; sem binding D1 â†’ 503', async () => {
    try {
      mockIdentity();
      const db = new FakeD1();
      const r = await onRequestPost(ctxPost(db, { title: ' ' }) as never);
      assert.equal(r.status, 400);
      const semDb = await onRequestPost(ctxPost(undefined, { title: 'Teste' }) as never);
      assert.equal(semDb.status, 503);
    } finally {
      globalThis.fetch = ORIGINAL_FETCH;
    }
  });

  it('GET sem autenticaÃ§Ã£o â†’ 401', async () => {
    const db = new FakeD1();
    const r = await onRequestGet(ctxGet(db, { auth: false }) as never);
    assert.equal(r.status, 401);
  });
});
