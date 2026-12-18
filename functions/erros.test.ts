// Leitura de erros pela API: mesma chave dos tickets, falha fechada.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet } from './api/erros';

const ctx = (env: Record<string, unknown>, secret?: string) => ({
  request: new Request('http://localhost/api/erros', {
    headers: { ...(secret ? { 'x-admin-secret': secret } : {}) },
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
});
