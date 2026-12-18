// Aviso de ticket novo: origem errada corta; sem webhook é no-op (204).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from './api/feedback-aviso';

const ctx = (origin: string | null, body?: unknown, env: Record<string, unknown> = {}) => ({
  request: new Request('http://localhost/api/feedback-aviso', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(origin ? { Origin: origin } : {}),
      'CF-Connecting-IP': 'teste-feedback-aviso',
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }),
  env,
});

describe('feedback-aviso', () => {
  it('origem desconhecida → 403', async () => {
    const r = await onRequestPost(ctx('https://malicioso.example', { title: 'x' }) as never);
    assert.equal(r.status, 403);
  });

  it('sem FEEDBACK_WEBHOOK_URL configurado → 204 (no-op)', async () => {
    const r = await onRequestPost(ctx('https://estudo360.pt', { tipo: 'problema', title: 'Falha no mapa', detail: 'x' }) as never);
    assert.equal(r.status, 204);
  });

  it('sem título → 400', async () => {
    const r = await onRequestPost(ctx('https://estudo360.pt', { detail: 'sem título' }) as never);
    assert.equal(r.status, 400);
  });
});
