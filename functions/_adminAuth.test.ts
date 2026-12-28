// Autenticação dos endpoints de administração: password 'lucca', segredos de
// ambiente, token Firebase admin e limite de tentativas falhadas por IP.
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_ACESSO,
  adminAutorizado,
  autorizado,
  compararExato,
  resetAdminRateLimit,
  segredosAdmin,
} from './_adminAuth';
import { onRequestGet as ticketsGet } from './api/ai-tickets';
import { onRequestGet as errosGet, onRequestPatch as errosPatch } from './api/erros';
import { FakeD1 } from './_ticketsDbFake';

const pedido = (headers: Record<string, string> = {}) =>
  new Request('http://localhost/api/ai-tickets', { headers });

describe('_adminAuth — password de acesso', () => {
  beforeEach(() => resetAdminRateLimit());

  it('a password é exatamente "lucca" (sem trim nem maiúsculas)', () => {
    assert.equal(PASSWORD_ACESSO, 'lucca');
    assert.equal(compararExato('lucca', 'lucca'), true);
    assert.equal(compararExato('lucca', 'Lucca'), false);
    assert.equal(compararExato('lucca', 'luccaa'), false);
    assert.equal(compararExato('lucca', 'lucc'), false);
    assert.equal(compararExato('lucca', 'lucca '), false);
    assert.equal(compararExato('lucca', ' lucca'), false);
    assert.equal(compararExato('lucca', ''), false);
    assert.equal(compararExato('', ''), false);
  });

  it('autorizado aceita "lucca" mesmo sem segredos de ambiente', () => {
    assert.equal(autorizado(pedido({ 'x-admin-secret': 'lucca' }), {}), 'ok');
    assert.equal(autorizado(pedido({ 'x-tickets-token': 'lucca' }), {}), 'ok');
  });

  it('rejeita variantes e valores vazios; sem chave e sem ambiente → nao-configurado', async () => {
    for (const errada of ['Lucca', 'luccaa', 'luc', 'Luca', 'lucca.', 'xlucca', 'lucca2']) {
      const r = autorizado(pedido({ 'x-admin-secret': errada }), {});
      assert.equal(r, 'nao', `devia rejeitar ${JSON.stringify(errada)}`);
    }
    assert.equal(autorizado(pedido(), {}), 'nao-configurado');
    assert.equal(await adminAutorizado(pedido(), {}), 'nao-configurado');
  });

  it('com chave errada e ambiente vazio → nao (401), não 503', async () => {
    assert.equal(await adminAutorizado(pedido({ 'x-admin-secret': 'errada' }), {}), 'nao');
  });

  it('os segredos de ambiente continuam válidos e nunca são expostos', async () => {
    const env = { AI_ADMIN_SECRET: 'segredo-certo', TICKETS_LINK_TOKEN: 'link-certo' };
    assert.deepEqual(segredosAdmin(env), ['segredo-certo', 'link-certo']);
    assert.equal(await adminAutorizado(pedido({ 'x-admin-secret': 'segredo-certo' }), env), 'ok');
    assert.equal(await adminAutorizado(pedido({ 'x-admin-secret': 'link-certo' }), env), 'ok');
    assert.equal(await adminAutorizado(pedido({ 'x-admin-secret': 'errada' }), env), 'nao');
    assert.equal(JSON.stringify(segredosAdmin(env)).includes('lucca'), false);
  });

  it('sem bypass por headers vazios ou prefixos', async () => {
    for (const h of [{}, { 'x-admin-secret': '' }, { 'x-admin-secret': 'lucca=1' }, { Authorization: 'Basic lucca' }, { Authorization: 'Bearer lucca' }]) {
      const r = await adminAutorizado(pedido(h), { AI_ADMIN_SECRET: 'segredo-certo' });
      assert.notEqual(r, 'ok', `não devia aceitar ${JSON.stringify(h)}`);
    }
  });
});

describe('_adminAuth — rate-limit de tentativas falhadas', () => {
  beforeEach(() => resetAdminRateLimit());

  it('10 falhas por minuto → a 11.ª é "limitado"; outra IP e credencial válida continuam', async () => {
    const env = { AI_ADMIN_SECRET: 'segredo-certo' };
    const ip = { 'CF-Connecting-IP': '203.0.113.7' };
    for (let i = 0; i < 10; i++) {
      const r = await adminAutorizado(pedido({ ...ip, 'x-admin-secret': `errada-${i}` }), env);
      assert.equal(r, 'nao', `tentativa ${i + 1} devia ser 401`);
    }
    assert.equal(await adminAutorizado(pedido({ ...ip, 'x-admin-secret': 'errada-11' }), env), 'limitado');
    // Outra IP não é afetada.
    assert.equal(await adminAutorizado(pedido({ 'CF-Connecting-IP': '203.0.113.8', 'x-admin-secret': 'errada' }), env), 'nao');
    // Credencial válida continua a entrar (não bloqueia o uso normal).
    assert.equal(await adminAutorizado(pedido({ ...ip, 'x-admin-secret': 'lucca' }), env), 'ok');
    assert.equal(await adminAutorizado(pedido({ ...ip, 'x-admin-secret': 'segredo-certo' }), env), 'ok');
  });

  it('pedidos sem credencial não contam para o limite', async () => {
    for (let i = 0; i < 15; i++) {
      const r = await adminAutorizado(pedido({ 'CF-Connecting-IP': '203.0.113.9' }), { AI_ADMIN_SECRET: 'segredo-certo' });
      assert.equal(r, 'nao');
    }
    assert.equal(await adminAutorizado(pedido({ 'CF-Connecting-IP': '203.0.113.9', 'x-admin-secret': 'errada' }), { AI_ADMIN_SECRET: 'segredo-certo' }), 'nao');
  });
});

describe('_adminAuth — token Firebase de administração', () => {
  beforeEach(() => resetAdminRateLimit());

  const comIdentity = async (users: Array<{ localId: string; email?: string; disabled?: boolean }>, fn: () => Promise<void>) => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('accounts:lookup')) {
        return new Response(JSON.stringify({ users }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return original(input);
    }) as typeof fetch;
    try { await fn(); } finally { globalThis.fetch = original; }
  };

  it('aceita admin por uid ou email e recusa conta normal, mesmo sem segredos de ambiente', async () => {
    await comIdentity([{ localId: 'gmOnArlqP7bFm8xdZmopanDyzvx2', email: 'outro@exemplo.pt' }], async () => {
      assert.equal(await adminAutorizado(pedido({ Authorization: 'Bearer tk' }), {}), 'ok');
    });
    await comIdentity([{ localId: 'uid-normal', email: 'GontijoLucca@Gmail.com' }], async () => {
      assert.equal(await adminAutorizado(pedido({ Authorization: 'Bearer tk' }), {}), 'ok');
    });
    await comIdentity([{ localId: 'uid-normal', email: 'cliente@exemplo.pt' }], async () => {
      assert.equal(await adminAutorizado(pedido({ Authorization: 'Bearer tk' }), { AI_ADMIN_SECRET: 'segredo-certo' }), 'nao');
    });
  });
});

describe('endpoints admin com a password "lucca"', () => {
  beforeEach(() => resetAdminRateLimit());

  it('GET /api/ai-tickets com "lucca" → 200 e lista; com errada/sem header → 401; ambiente vazio → 503', async () => {
    const db = new FakeD1();
    const url = 'http://localhost/api/ai-tickets';
    const get = (headers: Record<string, string>, env: Record<string, unknown>) =>
      ticketsGet({ request: new Request(url, { headers }), env } as never);

    const ok = await get({ 'x-admin-secret': 'lucca', 'CF-Connecting-IP': '198.51.100.1' }, { TICKETS_DB: db });
    assert.equal(ok.status, 200);
    const corpo = await ok.json() as { tickets: unknown[] };
    assert.ok(Array.isArray(corpo.tickets));

    const errada = await get({ 'x-admin-secret': 'errada', 'CF-Connecting-IP': '198.51.100.2' }, { TICKETS_DB: db });
    assert.equal(errada.status, 401);
    assert.equal((await errada.text()).includes('lucca'), false);

    const semHeader = await get({ 'CF-Connecting-IP': '198.51.100.3' }, { TICKETS_DB: db, TICKETS_LINK_TOKEN: 'link-certo' });
    assert.equal(semHeader.status, 401);

    const vazio = await get({ 'CF-Connecting-IP': '198.51.100.4' }, {});
    assert.equal(vazio.status, 503);
    const texto503 = await vazio.text();
    assert.equal(texto503.includes('lucca'), false);
    assert.equal(texto503.includes('AI_ADMIN_SECRET'), false);
  });

  it('GET /api/erros: "lucca" passa o gate (não é 401); errada é 401; sem header e ambiente vazio é 503', async () => {
    const url = 'http://localhost/api/erros';
    const get = (headers: Record<string, string>, env: Record<string, unknown>, ip: string) =>
      errosGet({ request: new Request(url, { headers: { ...headers, 'CF-Connecting-IP': ip } }), env } as never);

    const comLucca = await get({ 'x-admin-secret': 'lucca' }, { FIREBASE_PROJECT_ID: 'demo' }, '198.51.100.10');
    assert.notEqual(comLucca.status, 401);
    assert.notEqual(comLucca.status, 503);

    const errada = await get({ 'x-admin-secret': 'errada' }, { AI_ADMIN_SECRET: 'segredo-certo' }, '198.51.100.11');
    assert.equal(errada.status, 401);

    const semHeader = await get({}, {}, '198.51.100.12');
    assert.equal(semHeader.status, 503);
    assert.equal((await semHeader.text()).includes('AI_ADMIN_SECRET'), false);
  });

  it('PATCH /api/erros com "lucca" e corpo inválido → 400 (passou a autenticação)', async () => {
    const r = await errosPatch({
      request: new Request('http://localhost/api/erros', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', 'x-admin-secret': 'lucca', 'CF-Connecting-IP': '198.51.100.20' },
        body: JSON.stringify({ id: 'e1', resolvido: 'sim' }),
      }),
      env: {},
    } as never);
    assert.equal(r.status, 400);
  });

  it('tentativas falhadas em /api/ai-tickets → 429 ao fim de 10; "lucca" continua a entrar', async () => {
    const db = new FakeD1();
    const url = 'http://localhost/api/ai-tickets';
    const ip = '198.51.100.30';
    const get = (secret: string) => ticketsGet({
      request: new Request(url, { headers: { 'x-admin-secret': secret, 'CF-Connecting-IP': ip } }),
      env: { TICKETS_DB: db },
    } as never);

    for (let i = 0; i < 10; i++) {
      const r = await get(`errada-${i}`);
      assert.equal(r.status, 401, `tentativa ${i + 1}`);
    }
    const limitado = await get('errada-11');
    assert.equal(limitado.status, 429);
    assert.equal((await limitado.json() as { error: string }).error, 'demasiadas_tentativas');

    const valido = await get('lucca');
    assert.equal(valido.status, 200);
  });
});
