// Gate de autenticação do endpoint de tickets (sem tocar no Firestore:
// sem secret ou com secret errado, falha antes de qualquer leitura/escrita).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPatch } from './api/ai-tickets';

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
});
