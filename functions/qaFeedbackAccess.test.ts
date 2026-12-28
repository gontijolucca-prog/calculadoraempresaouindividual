// QA independente — gate dos endpoints de feedback com a password de acesso.
// Correr: node --import tsx functions/qaFeedbackAccess.test.ts
// Não contém a password em claro: usa PASSWORD_ACESSO exportado pelo módulo.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_ACESSO,
  adminAutorizado,
  autorizado,
  compararExato,
  resetAdminRateLimit,
} from './_adminAuth';
import { onRequestGet as ticketsGet, onRequestPatch as ticketsPatch, onRequestDelete as ticketsDelete } from './api/ai-tickets';
import { onRequestGet as errosGet, onRequestPatch as errosPatch } from './api/erros';
import { FakeD1 } from './_ticketsDbFake';

const req = (url: string, headers: Record<string, string> = {}, init: RequestInit = {}) => new Request(url, { ...init, headers });
const ip = (n: number) => ({ 'CF-Connecting-IP': `198.51.100.${n}` });

describe('QA — comparação exata e gate de segredo', () => {
  beforeEach(() => resetAdminRateLimit());

  it('compararExato só aceita igualdade exata (sem trim, sem case-fold, sem prefixos)', () => {
    assert.equal(compararExato(PASSWORD_ACESSO, PASSWORD_ACESSO), true);
    assert.equal(compararExato('', ''), false);
    assert.equal(compararExato(PASSWORD_ACESSO, ''), false);
    assert.equal(compararExato(PASSWORD_ACESSO, PASSWORD_ACESSO + ' '), false);
    assert.equal(compararExato(PASSWORD_ACESSO, ' ' + PASSWORD_ACESSO), false);
    assert.equal(compararExato(PASSWORD_ACESSO, PASSWORD_ACESSO.toUpperCase() + (PASSWORD_ACESSO.toUpperCase() === PASSWORD_ACESSO ? 'x' : '')), false);
    assert.equal(compararExato(PASSWORD_ACESSO, PASSWORD_ACESSO.slice(0, -1)), false);
    assert.equal(compararExato(PASSWORD_ACESSO, PASSWORD_ACESSO + '1'), false);
  });

  it('password certa passa; variantes erradas dão "nao"; sem header e sem env é "nao-configurado"', () => {
    const env = {};
    assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': PASSWORD_ACESSO }), env), 'ok');
    const espacoNoMeio = `${PASSWORD_ACESSO.slice(0, -1)} ${PASSWORD_ACESSO.slice(-1)}`;
    for (const errada of [espacoNoMeio, PASSWORD_ACESSO + '1', 'x' + PASSWORD_ACESSO, PASSWORD_ACESSO.toUpperCase()]) {
      if (errada === PASSWORD_ACESSO) continue;
      assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': errada }), env), 'nao', `devia rejeitar ${JSON.stringify(errada)}`);
    }
    assert.equal(autorizado(req('http://localhost/api/ai-tickets'), env), 'nao-configurado');
    assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': '' }), env), 'nao-configurado');
  });

  it('segredos de ambiente continuam válidos e não incluem a password', () => {
    const env = { AI_ADMIN_SECRET: 'segredo-env-qa', TICKETS_LINK_TOKEN: 'link-env-qa' };
    assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': 'segredo-env-qa' }), env), 'ok');
    assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': 'link-env-qa' }), env), 'ok');
    assert.equal(autorizado(req('http://localhost/api/ai-tickets', { 'x-admin-secret': 'outro' }), env), 'nao');
  });

  it('sem bypass por query, body, Authorization literal, headers parecidos ou prefixos', async () => {
    const env = { AI_ADMIN_SECRET: 'segredo-env-qa' };
    const tentativas: Array<{ url?: string; headers?: Record<string, string>; init?: RequestInit }> = [
      { url: `http://localhost/api/ai-tickets?k=${encodeURIComponent(PASSWORD_ACESSO)}` },
      { url: `http://localhost/api/ai-tickets?x-admin-secret=${encodeURIComponent(PASSWORD_ACESSO)}` },
      { headers: { Authorization: `Bearer ${PASSWORD_ACESSO}` } },
      { headers: { Authorization: `Basic ${btoa(PASSWORD_ACESSO)}` } },
      { headers: { 'x-admin-secret': `${PASSWORD_ACESSO}, segredo-env-qa` } },
      { headers: { 'x-admin-secret': `${PASSWORD_ACESSO}=1` } },
      { headers: { 'x-api-key': PASSWORD_ACESSO } },
      { headers: { 'x-tickets-token': 'errado' } },
    ];
    for (const t of tentativas) {
      const r = await adminAutorizado(req(t.url || 'http://localhost/api/ai-tickets', { ...ip(1), ...(t.headers || {}) }, t.init), env);
      assert.notEqual(r, 'ok', `não pode autenticar: ${JSON.stringify({ ...t, url: t.url?.includes(PASSWORD_ACESSO) ? '(query com password)' : t.url })}`);
    }
  });
});

describe('QA — endpoints /api/ai-tickets e /api/erros', () => {
  beforeEach(() => resetAdminRateLimit());

  it('ai-tickets: password certa → 200; sem header → 401/503; errada → 401; corpo inválido → 400', async () => {
    const db = new FakeD1();
    const env = { TICKETS_DB: db, TICKETS_LINK_TOKEN: 'link-env-qa' };
    const ok = await ticketsGet({ request: req('http://localhost/api/ai-tickets', { 'x-admin-secret': PASSWORD_ACESSO, ...ip(10) }), env } as never);
    assert.equal(ok.status, 200);
    assert.ok(Array.isArray((await ok.json() as { tickets?: unknown[] }).tickets));

    const sem = await ticketsGet({ request: req('http://localhost/api/ai-tickets', ip(11)), env } as never);
    assert.equal(sem.status, 401);
    const errada = await ticketsGet({ request: req('http://localhost/api/ai-tickets', { 'x-admin-secret': `${PASSWORD_ACESSO}-errada`, ...ip(12) }), env } as never);
    assert.equal(errada.status, 401);
    const txt = await errada.text();
    assert.equal(txt.includes(PASSWORD_ACESSO), false, 'erro não ecoa a password');
    assert.equal(txt.includes('link-env-qa'), false, 'erro não ecoa segredos');

    const vazio = await ticketsGet({ request: req('http://localhost/api/ai-tickets', ip(13)), env: {} } as never);
    assert.equal(vazio.status, 503, 'fail closed sem segredos e sem credencial');

    const patchRuim = await ticketsPatch({
      request: req('http://localhost/api/ai-tickets', { 'x-admin-secret': PASSWORD_ACESSO, 'content-type': 'application/json', ...ip(14) }, { method: 'PATCH', body: JSON.stringify({ id: 'x', status: 'bogus' }) }),
      env,
    } as never);
    assert.equal(patchRuim.status, 400, 'auth passou, validação do corpo falhou');
    const delRuim = await ticketsDelete({
      request: req('http://localhost/api/ai-tickets?id=../mal', { 'x-admin-secret': PASSWORD_ACESSO, ...ip(15) }, { method: 'DELETE' }),
      env,
    } as never);
    assert.equal(delRuim.status, 400);
  });

  it('erros: password certa passa o gate (PATCH inválido → 400); errada → 401; sem header → 401/503', async () => {
    const patch = (headers: Record<string, string>, env: Record<string, unknown>, n: number) => errosPatch({
      request: req('http://localhost/api/erros', { 'content-type': 'application/json', ...ip(n), ...headers }, { method: 'PATCH', body: JSON.stringify({ id: 'e1', resolvido: 'sim' }) }),
      env,
    } as never);
    const ok = await patch({ 'x-admin-secret': PASSWORD_ACESSO }, {}, 20);
    assert.equal(ok.status, 400, 'com password certa chega à validação do corpo (não 401)');
    const errada = await patch({ 'x-admin-secret': 'errada-qa' }, { AI_ADMIN_SECRET: 'segredo-env-qa' }, 21);
    assert.equal(errada.status, 401);
    const sem = await patch({}, { AI_ADMIN_SECRET: 'segredo-env-qa' }, 22);
    assert.equal(sem.status, 401);
    const vazio = await patch({}, {}, 23);
    assert.equal(vazio.status, 503);

    // GET com password certa: o gate não pode devolver 401/403/503 (o backend Firestore pode falhar/limitar).
    const get = await errosGet({
      request: req('http://localhost/api/erros', { 'x-admin-secret': PASSWORD_ACESSO, ...ip(24) }),
      env: { FIREBASE_PROJECT_ID: 'demo-qa', FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"demo-qa","client_email":"x@y.pt","private_key":"invalida"}' },
    } as never);
    assert.ok(![401, 403, 503].includes(get.status), `GET /api/erros com password certa não pode ser rejeitado (HTTP ${get.status})`);
  });

  it('rate-limit local: 10 falhas → 11.ª 429; password certa continua a entrar e reinicia o contador', async () => {
    const db = new FakeD1();
    const env = { TICKETS_DB: db };
    const sameIp = '203.0.113.55';
    const get = (secret: string) => ticketsGet({
      request: req('http://localhost/api/ai-tickets', { 'x-admin-secret': secret, 'CF-Connecting-IP': sameIp }),
      env,
    } as never);
    for (let i = 0; i < 10; i++) {
      const r = await get(`errada-${i}`);
      assert.equal(r.status, 401, `tentativa ${i + 1}`);
    }
    const limitado = await get('errada-10');
    assert.equal(limitado.status, 429);
    assert.equal((await limitado.json() as { error?: string }).error, 'demasiadas_tentativas');

    const valido = await get(PASSWORD_ACESSO);
    assert.equal(valido.status, 200, 'password certa não é bloqueada pelo limite');
    const depois = await get('errada-depois');
    assert.equal(depois.status, 401, 'credencial válida limpa o contador');
  });
});
