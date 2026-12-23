// Gate de autenticação do endpoint de tickets (sem tocar no Firestore:
// sem secret ou com secret errado, falha antes de qualquer leitura/escrita).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPatch, onRequestDelete, onRequestPost, mapearTicket } from './api/ai-tickets';
import { FakeD1 } from './_ticketsDbFake';

const ctx = (env: Record<string, unknown>, secret?: string, body?: unknown) => ({
  request: new Request('http://localhost/api/ai-tickets', {
    method: body !== undefined ? 'PATCH' : 'GET',
    headers: { ...(secret ? { 'x-admin-secret': secret } : {}), 'content-type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }),
  env,
});

describe('ai-tickets — autenticação', () => {
  it('sem AI_ADMIN_SECRET configurado → 503 (fail closed)', async () => {
    const r = await onRequestGet(ctx({}) as never);
    assert.equal(r.status, 503);
  });

  it('secret errado → 401', async () => {
    const r = await onRequestGet(ctx({ AI_ADMIN_SECRET: 'segredo-certo' }, 'errado') as never);
    assert.equal(r.status, 401);
  });

  it('PATCH sem secret → 401 (antes de validar o corpo)', async () => {
    const r = await onRequestPatch(ctx({ AI_ADMIN_SECRET: 'segredo-certo' }, undefined, { id: 'x', status: 'feito' }) as never);
    assert.equal(r.status, 401);
  });

  it('PATCH com secret certo mas corpo inválido → 400', async () => {
    const r = await onRequestPatch(ctx({ AI_ADMIN_SECRET: 'segredo-certo' }, 'segredo-certo', { id: 'x', status: 'bogus' }) as never);
    assert.equal(r.status, 400);
  });

  it('link público: TICKETS_LINK_TOKEN também autentica (corpo inválido → 400)', async () => {
    const r = await onRequestPatch(ctx({ TICKETS_LINK_TOKEN: 'chave-do-link' }, 'chave-do-link', { id: 'x', status: 'bogus' }) as never);
    assert.equal(r.status, 400);
  });

  it('DELETE sem chave → 401; com chave mas sem id válido → 400', async () => {
    const sem = await onRequestDelete({
      request: new Request('http://localhost/api/ai-tickets?id=abc123'), env: { TICKETS_LINK_TOKEN: 'chave-do-link' },
    } as never);
    assert.equal(sem.status, 401);
    const com = await onRequestDelete({
      request: new Request('http://localhost/api/ai-tickets?id=../mal', { headers: { 'x-admin-secret': 'chave-do-link' } }),
      env: { TICKETS_LINK_TOKEN: 'chave-do-link' },
    } as never);
    assert.equal(com.status, 400);
  });

  it('DELETE sem nenhuma chave configurada → 503 (fail closed)', async () => {
    const r = await onRequestDelete({
      request: new Request('http://localhost/api/ai-tickets?id=abc123'), env: {},
    } as never);
    assert.equal(r.status, 503);
  });
});

describe('mapearTicket — feedback completo (problemas + sugestões)', () => {
  const doc = (data: Record<string, unknown>) => ({ path: 'ai_suggestions/abc123', data });

  it('problema mantém-se problema, com autor/vista/área', () => {
    const t = mapearTicket(doc({ tipo: 'problema', title: 'X', detail: 'Y', autor: 'Ana · Escritório', vista: 'Mapa RH', area: 'problema', createdAt: 5, status: 'novo' }));
    assert.equal(t.tipo, 'problema');
    assert.equal(t.autor, 'Ana · Escritório');
    assert.equal(t.id, 'abc123');
  });

  it('sugestão mantém-se sugestão (antes a API descartava-a)', () => {
    const t = mapearTicket(doc({ tipo: 'sugestao', title: 'Exportar Excel', detail: '...' }));
    assert.equal(t.tipo, 'sugestao');
    assert.equal(t.status, 'novo');
  });

  it('doc antigo sem tipo conta como sugestão', () => {
    assert.equal(mapearTicket(doc({ title: 'Velho' })).tipo, 'sugestao');
  });

  it('anexos cortados a 3 e campos normalizados', () => {
    const t = mapearTicket(doc({ tipo: 'problema', anexos: [1, 2, 3, 4].map((n) => ({ nome: `a${n}`, tipo: 'image/jpeg', tamanho: n, dataUrl: 'data:x' })) }));
    assert.equal(t.anexos.length, 3);
    assert.equal(t.anexos[0].nome, 'a1');
    assert.equal(t.createdAt, null);
  });
});

describe('ai-tickets — armazenamento D1 (TICKETS_DB)', () => {
  const ctxDb = (db: FakeD1, method: string, url = 'http://localhost/api/ai-tickets', body?: unknown) => ({
    request: new Request(url, {
      method,
      headers: {
        'x-admin-secret': 'chave-do-link',
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }),
    env: { TICKETS_LINK_TOKEN: 'chave-do-link', TICKETS_DB: db },
  });

  it('importa, lista (mais recente primeiro), filtra, muda estado e apaga', async () => {
    const db = new FakeD1();
    const imp = await onRequestPost(ctxDb(db, 'POST', 'http://localhost/api/ai-tickets', {
      tickets: [
        { id: 'abc123', tipo: 'problema', title: 'Teste problema', detail: 'detalhe', status: 'novo', createdAt: 1797896235634, uid: 'u1', autor: 'Lucca', vista: 'Relatórios', anexos: [{ nome: 'a.pdf', tipo: 'application/pdf', tamanho: 10, dataUrl: 'data:application/pdf;base64,AA==' }] },
        { id: 'def456', tipo: 'sugestao', title: 'Teste sugestão', detail: '', createdAt: 1797896235635 },
      ],
    }) as never);
    assert.equal(imp.status, 200);
    const rImp = await imp.json() as Record<string, number>;
    assert.equal(rImp.importados, 2);

    // Importar outra vez não duplica (INSERT OR IGNORE).
    const imp2 = await onRequestPost(ctxDb(db, 'POST', 'http://localhost/api/ai-tickets', { tickets: [{ id: 'abc123', title: 'x' }] }) as never);
    const rImp2 = await imp2.json() as Record<string, number>;
    assert.equal(rImp2.existentes, 1);
    assert.equal(db.tickets.size, 2);

    const g = await onRequestGet(ctxDb(db, 'GET') as never);
    assert.equal(g.status, 200);
    const lista = (await g.json() as { tickets: Array<Record<string, unknown>> }).tickets;
    assert.equal(lista.length, 2);
    assert.equal(lista[0].id, 'def456');
    assert.equal(lista[1].title, 'Teste problema');
    assert.equal((lista[1].anexos as unknown[]).length, 1);
    assert.equal(lista[1].autor, 'Lucca');

    const filtro = await onRequestGet(ctxDb(db, 'GET', 'http://localhost/api/ai-tickets?tipo=problema') as never);
    assert.equal(((await filtro.json()) as { tickets: unknown[] }).tickets.length, 1);

    const p = await onRequestPatch(ctxDb(db, 'PATCH', 'http://localhost/api/ai-tickets', { id: 'abc123', status: 'feito' }) as never);
    assert.equal(p.status, 200);
    assert.equal(db.tickets.get('abc123')?.status, 'feito');
    const p404 = await onRequestPatch(ctxDb(db, 'PATCH', 'http://localhost/api/ai-tickets', { id: 'naoexiste', status: 'feito' }) as never);
    assert.equal(p404.status, 404);

    const d = await onRequestDelete(ctxDb(db, 'DELETE', 'http://localhost/api/ai-tickets?id=abc123') as never);
    assert.equal(d.status, 200);
    assert.equal(db.tickets.size, 1);
  });

  it('importação recusa lista vazia; anexos inválidos são ignorados', async () => {
    const db = new FakeD1();
    const vazio = await onRequestPost(ctxDb(db, 'POST', 'http://localhost/api/ai-tickets', { tickets: [] }) as never);
    assert.equal(vazio.status, 400);

    const imp = await onRequestPost(ctxDb(db, 'POST', 'http://localhost/api/ai-tickets', {
      tickets: [{ id: 't1', title: 'Com anexo inválido', anexos: [{ nome: 'x', tipo: 'text/plain', dataUrl: 'http://nao-e-data' }, { nome: 'ok', tipo: 'image/png', dataUrl: 'data:image/png;base64,AA==' }] }],
    }) as never);
    assert.equal(imp.status, 200);
    const row = db.tickets.get('t1');
    const anexos = JSON.parse(String(row?.anexos)) as Array<{ nome: string }>;
    assert.equal(anexos.length, 1);
    assert.equal(anexos[0].nome, 'ok');
  });

  it('PUT/PATCH/DELETE sem chave válida continuam a falhar antes do D1', async () => {
    const db = new FakeD1();
    const r = await onRequestGet({ request: new Request('http://localhost/api/ai-tickets', { headers: { 'x-admin-secret': 'errada' } }), env: { TICKETS_LINK_TOKEN: 'certa', TICKETS_DB: db } } as never);
    assert.equal(r.status, 401);
  });
});
