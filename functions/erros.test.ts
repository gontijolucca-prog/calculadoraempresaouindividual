// Leitura de erros pela API: mesma chave dos tickets, falha fechada.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPatch } from './api/erros';

const ctx = (env: Record<string, unknown>, secret?: string) => ({
  request: new Request('http://localhost/api/erros', {
    headers: { ...(secret ? { 'x-admin-secret': secret } : {}) },
  }),
  env,
});

const ctxPatch = (env: Record<string, unknown>, secret: string | undefined, body: unknown) => ({
  request: new Request('http://localhost/api/erros', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', ...(secret ? { 'x-admin-secret': secret } : {}) },
    body: JSON.stringify(body),
  }),
  env,
});

describe('erros — GET autenticação', () => {
  it('sem AI_ADMIN_SECRET configurado → 503 (fail closed)', async () => {
    const r = await onRequestGet(ctx({}) as never);
    assert.equal(r.status, 503);
  });

  it('secret errado → 401', async () => {
    const r = await onRequestGet(ctx({ AI_ADMIN_SECRET: 'segredo-certo' }, 'errado') as never);
    assert.equal(r.status, 401);
  });

  it('PATCH sem chave → 401; com chave do link e corpo inválido → 400', async () => {
    const sem = await onRequestPatch(ctxPatch({ TICKETS_LINK_TOKEN: 'chave-do-link' }, undefined, { id: 'e1', resolvido: true }) as never);
    assert.equal(sem.status, 401);
    const com = await onRequestPatch(ctxPatch({ TICKETS_LINK_TOKEN: 'chave-do-link' }, 'chave-do-link', { id: 'e1', resolvido: 'sim' }) as never);
    assert.equal(com.status, 400);
  });
});
