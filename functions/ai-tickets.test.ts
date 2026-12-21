// Gate de autenticação do endpoint de tickets (sem tocar no Firestore:
// sem secret ou com secret errado, falha antes de qualquer leitura/escrita).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPatch, onRequestDelete, mapearTicket } from './api/ai-tickets';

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
