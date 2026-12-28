/**
 * F3 (dados/API) — coleções raiz convertidas para D1: /api/notas,
 * /api/erros, /api/auditoria e /api/eventos-auth. FakeD1 + tokens RS256/JWKS
 * falsos; cobre contrato público/marcador, admin, validação, isolamento,
 * idempotência, concorrência e rate limits.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest as notasRequest, onRequestGet as notasGet, onRequestPost as notasPost, chaveValida, sha256Hex, iguaisSeguro } from './api/notas';
import { onRequest as errosRequest, onRequestGet as errosGet, onRequestPatch as errosPatch, onRequestPost as errosPost } from './api/erros';
import { onRequest as auditoriaRequest } from './api/auditoria';
import { onRequest as authEventosRequest } from './api/eventos-auth';
import { FakeD1 } from './_d1Fake';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';
import { limparRateLimitsF3 } from './_apiF3';
import type { PagesFunction } from './_apiF3';
import { MAX_UPDATED_AT_MS } from './_d1';

const ORIGEM = 'https://estudo360.pt';
const ADMIN_UID = 'gmOnArlqP7bFm8xdZmopanDyzvx2';

let chaves: ChavesTeste;
let fetchJwks: ReturnType<typeof fetchJwksFalso>['fetchImpl'];
const fetchOriginal = globalThis.fetch;

before(async () => {
  chaves = await gerarChavesTeste('kid-f3a-reg');
  const falso = fetchJwksFalso([chaves]);
  fetchJwks = falso.fetchImpl;
  globalThis.fetch = fetchJwks;
  limparCacheJwks();
});
after(() => {
  globalThis.fetch = fetchOriginal;
  limparCacheJwks();
});
beforeEach(() => {
  limparRateLimitsF3();
});

async function tokenDe(uid: string, extras: Record<string, unknown> = {}): Promise<string> {
  return assinarTokenTeste(chaves, payloadTokenTeste(uid, extras));
}
function envDe(db: FakeD1 | undefined, extra: Record<string, unknown> = {}) {
  return { FIREBASE_PROJECT_ID: 'estudo360-app', ...(db ? { DATA_DB: db } : {}), ...extra };
}

interface OpcoesPedido {
  method?: string;
  url?: string;
  body?: unknown;
  token?: string;
  origin?: string | null;
  headers?: Record<string, string>;
  env: Record<string, unknown>;
}

async function chamar(handler: PagesFunction, o: OpcoesPedido): Promise<Response> {
  const method = o.method || 'GET';
  const headers: Record<string, string> = {};
  if (o.origin !== null) headers.Origin = o.origin ?? ORIGEM;
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  Object.assign(headers, o.headers || {});
  let body: BodyInit | undefined;
  if (o.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  }
  const request = new Request(`http://localhost${o.url || '/api/x'}`, { method, headers, body });
  return handler({ request, env: o.env });
}

async function json(r: Response): Promise<Record<string, any>> {
  return (await r.json()) as Record<string, any>;
}

function dbComPrepareQueFalha(): FakeD1 {
  const db = new FakeD1();
  db.prepare = () => { throw new Error('segredo-interno-xyz'); };
  return db;
}

// ── /api/notas ─────────────────────────────────────────────────────────────

describe('api/notas — D1 notas_reuniao', () => {
  it('helpers públicos continuam exportados', async () => {
    assert.equal(chaveValida('a'.repeat(64)), true);
    assert.equal(chaveValida('curta'), false);
    assert.equal((await sha256Hex('abc')).length, 64);
    assert.equal(iguaisSeguro('abc', 'abc'), true);
    assert.equal(iguaisSeguro('abc', 'abd'), false);
  });

  it('GET valida marcador; lista vazia sem linhas; sem DATA_DB → 503', async () => {
    const db = new FakeD1();
    assert.equal((await chamar(notasRequest, { url: '/api/notas', env: envDe(db), origin: null })).status, 400);
    assert.deepEqual(await json(await chamar(notasRequest, { url: '/api/notas?m=ab', env: envDe(db), origin: null })), { erro: 'marcador_invalido' });
    assert.equal((await chamar(notasRequest, { url: '/api/notas?m=MAIUSCULO', env: envDe(db), origin: null })).status, 400);
    const ok = await chamar(notasRequest, { url: '/api/notas?m=proximos:semana-03-11', env: envDe(db), origin: null });
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { ok: true, entries: [] });
    const semDb = await chamar(notasRequest, { url: '/api/notas?m=proximos:semana-03-11', env: envDe(undefined), origin: null });
    assert.equal(semDb.status, 503);
    const body = await semDb.text();
    assert.equal(JSON.parse(body).erro, 'servico_indisponivel');
    assert.equal(body.includes('detalhe'), false);
  });

  it('POST grava linha nova (append-only) com texto aparado, marcador por omissão e id nota_…; GET ordena e filtra vazias', async () => {
    const db = new FakeD1();
    const r = await chamar(notasRequest, {
      method: 'POST', env: envDe(db), origin: ORIGEM,
      body: { texto: '  Olá equipa  ', marcador: 'proximos:semana-03-11' },
    });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.match(j.id, /^nota_/);
    const row = db.notasReuniao.get(j.id);
    assert.equal(row?.marcador, 'proximos:semana-03-11');
    assert.equal(row?.text, 'Olá equipa');
    assert.equal(row?.autor, 'proximos:semana-03-11');
    assert.equal(row?.atualizado, 0);
    assert.equal(row?.aprovado, 0);
    assert.ok(Number(row?.created_at) > 0);

    // marcador por omissão (pequena pausa para created_at não empatar com o anterior)
    await new Promise((resolve) => setTimeout(resolve, 3));
    const r2 = await chamar(notasRequest, { method: 'POST', env: envDe(db), origin: ORIGEM, body: { texto: 'Sem marcador' } });
    assert.equal(r2.status, 200);
    assert.equal(db.notasReuniao.get((await json(r2)).id)?.marcador, 'proximos:semana-03-11');

    // linhas antigas/vazias inseridas diretamente (importação) não aparecem
    db.notasReuniao.set('velha', { id: 'velha', marcador: 'proximos:semana-03-11', text: 'Velha', created_at: 10, autor: 'x', atualizado: 0, aprovado: 0 });
    db.notasReuniao.set('vazia', { id: 'vazia', marcador: 'proximos:semana-03-11', text: '   ', created_at: 99, autor: 'x', atualizado: 0, aprovado: 0 });
    const g = await chamar(notasRequest, { url: '/api/notas?m=proximos:semana-03-11', env: envDe(db), origin: null });
    const jg = await json(g);
    assert.equal(jg.ok, true);
    assert.deepEqual(jg.entries.map((e: any) => e.text), ['Sem marcador', 'Olá equipa', 'Velha']);
    assert.deepEqual(Object.keys(jg.entries[0]).sort(), ['createdAt', 'id', 'text']);
    assert.equal(jg.entries.some((e: any) => e.id === 'vazia'), false);

    // outro marcador isolado; limite 20 mais recentes
    for (let i = 0; i < 25; i++) {
      db.notasReuniao.set(`n${i}`, { id: `n${i}`, marcador: 'outro:marcador', text: `Nota ${i}`, created_at: 1000 + i, autor: 'outro:marcador', atualizado: 0, aprovado: 0 });
    }
    const g2 = await chamar(notasRequest, { url: '/api/notas?m=outro:marcador', env: envDe(db), origin: null });
    const jg2 = await json(g2);
    assert.equal(jg2.entries.length, 20);
    assert.equal(jg2.entries[0].text, 'Nota 24');
    assert.equal(jg2.entries[19].text, 'Nota 5');
  });

  it('POST valida JSON, texto (vazio/4000/4001) e marcador; sem D1 → 503 sem detalhes', async () => {
    const db = new FakeD1();
    const post = (body: unknown, env = envDe(db)) => chamar(notasRequest, { method: 'POST', env, origin: ORIGEM, body });
    assert.deepEqual(await json(await post('{x')), { erro: 'json_invalido' });
    assert.deepEqual(await json(await post([1, 2])), { erro: 'json_invalido' });
    assert.deepEqual(await json(await post({ texto: '   ' })), { erro: 'texto_vazio' });
    assert.deepEqual(await json(await post({})), { erro: 'texto_vazio' });
    assert.deepEqual(await json(await post({ texto: 'x'.repeat(4001) })), { erro: 'texto_longo' });
    assert.deepEqual(await json(await post({ texto: 'ok', marcador: 'mau marcador' })), { erro: 'marcador_invalido' });
    assert.equal(db.notasReuniao.size, 0);

    const exacto = await post({ texto: 'a'.repeat(4000) });
    assert.equal(exacto.status, 200);
    assert.equal(db.notasReuniao.size, 1);

    const semDb = await chamar(notasRequest, { method: 'POST', env: envDe(undefined), origin: ORIGEM, body: { texto: 'ok' } });
    assert.equal(semDb.status, 503);
    const texto = await semDb.text();
    assert.equal(texto.includes('detalhe'), false);

    const falha = await chamar(notasRequest, { method: 'POST', env: envDe(dbComPrepareQueFalha()), origin: ORIGEM, body: { texto: 'ok' } });
    assert.equal(falha.status, 500);
    const tf = await falha.text();
    assert.equal(JSON.parse(tf).erro, 'falha_ao_guardar');
    assert.equal(tf.includes('segredo-interno'), false);
  });

  it('rate limit 40/h por IP: 41.º → 429; outro IP continua', async () => {
    const db = new FakeD1();
    const ipA = { 'CF-Connecting-IP': '198.51.100.7' };
    for (let i = 0; i < 40; i++) {
      const r = await chamar(notasPost, { method: 'POST', env: envDe(db), origin: null, headers: ipA, body: { texto: `Nota ${i}` } });
      assert.equal(r.status, 200);
    }
    const r41 = await chamar(notasPost, { method: 'POST', env: envDe(db), origin: null, headers: ipA, body: { texto: 'demais' } });
    assert.equal(r41.status, 429);
    assert.deepEqual(await json(r41), { erro: 'demasiadas_gravacoes' });
    assert.equal(db.notasReuniao.size, 40);
    const outroIp = await chamar(notasPost, { method: 'POST', env: envDe(db), origin: null, headers: { 'CF-Connecting-IP': '198.51.100.8' }, body: { texto: 'outro' } });
    assert.equal(outroIp.status, 200);
  });

  it('CORS/OPTIONS/405 e handler nomeado', async () => {
    const db = new FakeD1();
    const o = await chamar(notasRequest, { method: 'OPTIONS', env: envDe(db), origin: ORIGEM });
    assert.equal(o.status, 204);
    assert.equal(o.headers.get('Access-Control-Allow-Origin'), ORIGEM);
    assert.match(o.headers.get('Access-Control-Allow-Methods') || '', /GET, POST, OPTIONS/);
    const g = await chamar(notasGet, { url: '/api/notas?m=proximos:semana-03-11', env: envDe(db), origin: 'https://evil.invalid' });
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('Access-Control-Allow-Origin'), null);
    const p = await chamar(notasPost, { method: 'POST', env: envDe(db), origin: 'https://evil.invalid', body: { texto: 'olá' } });
    assert.equal(p.status, 200);
    assert.equal(p.headers.get('Access-Control-Allow-Origin'), null);
    const p2 = await chamar(notasPost, { method: 'POST', env: envDe(db), origin: ORIGEM, body: { texto: 'olá' } });
    assert.equal(p2.headers.get('Access-Control-Allow-Origin'), ORIGEM);
    const mau = await chamar(notasRequest, { method: 'PUT', env: envDe(db), origin: ORIGEM });
    assert.equal(mau.status, 405);
    assert.equal(mau.headers.get('Allow'), 'GET, POST, OPTIONS');
    assert.deepEqual(await json(mau), { erro: 'metodo_nao_permitido' });
  });
});

// ── /api/erros ─────────────────────────────────────────────────────────────

describe('api/erros — D1 erros', () => {
  const SECRET = 'segredo-admin';

  it('POST público grava com cortes de tamanho; valida origem/msg/JSON; sem D1 → 503', async () => {
    const db = new FakeD1();
    const r = await chamar(errosRequest, {
      method: 'POST', env: envDe(db), origin: ORIGEM,
      headers: { 'CF-Connecting-IP': '203.0.113.1', 'User-Agent': 'UA'.repeat(250) },
      body: { msg: 'm'.repeat(400), stack: 's'.repeat(3000), url: 'u'.repeat(400), build: 'b'.repeat(40), resolvido: true, extra: 1 },
    });
    assert.equal(r.status, 204);
    assert.equal(await r.text(), '');
    assert.equal(db.erros.size, 1);
    const row = [...db.erros.values()][0];
    assert.match(String(row.id), /^err_/);
    assert.equal(String(row.msg).length, 300);
    assert.equal(String(row.stack).length, 2000);
    assert.equal(String(row.url).length, 300);
    assert.equal(String(row.ua).length, 300);
    assert.equal(String(row.build).length, 20);
    assert.equal(row.resolvido, 0);
    assert.ok(Number(row.created_at) > 0);

    const semMsg = await chamar(errosRequest, { method: 'POST', env: envDe(db), origin: ORIGEM, headers: { 'CF-Connecting-IP': '203.0.113.2' }, body: { msg: '   ' } });
    assert.equal(semMsg.status, 400);
    assert.deepEqual(await json(semMsg), { erro: 'validacao' });
    const jsonMau = await chamar(errosRequest, { method: 'POST', env: envDe(db), origin: ORIGEM, headers: { 'CF-Connecting-IP': '203.0.113.2' }, body: '{nao' });
    assert.equal(jsonMau.status, 400);
    const origemMa = await chamar(errosRequest, { method: 'POST', env: envDe(db), origin: 'https://evil.invalid', body: { msg: 'x' } });
    assert.equal(origemMa.status, 403);
    assert.deepEqual(await json(origemMa), { erro: 'origem_nao_autorizada' });
    const semOrigem = await chamar(errosRequest, { method: 'POST', env: envDe(db), origin: null, body: { msg: 'x' } });
    assert.equal(semOrigem.status, 403);
    const semDb = await chamar(errosRequest, { method: 'POST', env: envDe(undefined), origin: ORIGEM, headers: { 'CF-Connecting-IP': '203.0.113.3' }, body: { msg: 'x' } });
    assert.equal(semDb.status, 503);
  });

  it('POST rate limit 20/10 min por IP → 429; outro IP continua', async () => {
    const db = new FakeD1();
    const ipA = { 'CF-Connecting-IP': '203.0.113.50' };
    for (let i = 0; i < 20; i++) {
      const r = await chamar(errosPost, { method: 'POST', env: envDe(db), origin: ORIGEM, headers: ipA, body: { msg: `erro ${i}` } });
      assert.equal(r.status, 204);
    }
    const r21 = await chamar(errosPost, { method: 'POST', env: envDe(db), origin: ORIGEM, headers: ipA, body: { msg: 'demais' } });
    assert.equal(r21.status, 429);
    assert.deepEqual(await json(r21), { erro: 'demasiados_pedidos' });
    const outro = await chamar(errosPost, { method: 'POST', env: envDe(db), origin: ORIGEM, headers: { 'CF-Connecting-IP': '203.0.113.51' }, body: { msg: 'ok' } });
    assert.equal(outro.status, 204);
  });

  it('GET com x-admin-secret: 100 mais recentes, ordenados, resolvido booleano, stack cortada', async () => {
    const db = new FakeD1();
    for (let i = 0; i < 105; i++) {
      db.erros.set(`e${i}`, {
        id: `e${i}`, msg: `msg ${i}`, stack: 's'.repeat(1500), url: '/x', ua: 'ua', build: 'b1',
        created_at: 1000 + i, resolvido: i === 104 ? 1 : 0,
      });
    }
    const r = await chamar(errosGet, { env: envDe(db, { AI_ADMIN_SECRET: SECRET }), origin: null, headers: { 'x-admin-secret': SECRET } });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.erros.length, 100);
    assert.equal(j.erros[0].id, 'e104');
    assert.equal(j.erros[0].resolvido, true);
    assert.equal(j.erros[0].createdAt, 1104);
    assert.equal(j.erros[0].stack.length, 1000);
    assert.equal(j.erros[1].id, 'e103');
    assert.equal(j.erros[1].resolvido, false);
    assert.equal(j.erros[99].id, 'e5');
    // link token também autentica
    const rLink = await chamar(errosGet, { env: envDe(db, { TICKETS_LINK_TOKEN: 'link-token' }), origin: null, headers: { 'x-tickets-token': 'link-token' } });
    assert.equal(rLink.status, 200);
  });

  it('GET/PATCH aceitam token de admin (lookup) e PATCH marca/desmarca resolvido', async () => {
    const db = new FakeD1();
    db.erros.set('e1', { id: 'e1', msg: 'erro', stack: null, url: null, ua: null, build: null, created_at: 5, resolvido: 0 });
    // Mock do accounts:lookup (verifyFirebaseRequest) para admin
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('accounts:lookup')) {
        return new Response(JSON.stringify({ users: [{ localId: ADMIN_UID, email: 'admin@estudo360.pt' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return fetchJwks(input as RequestInfo);
    }) as typeof fetch;
    try {
      const g = await chamar(errosGet, { env: envDe(db), origin: null, headers: { Authorization: 'Bearer token-qualquer' } });
      assert.equal(g.status, 200);
      assert.equal((await json(g)).erros.length, 1);

      const p = await chamar(errosPatch, {
        method: 'PATCH', env: envDe(db), origin: null, headers: { Authorization: 'Bearer token-qualquer' },
        body: { id: 'e1', resolvido: true },
      });
      assert.equal(p.status, 200);
      assert.deepEqual(await json(p), { ok: true, id: 'e1', resolvido: true });
      assert.equal(db.erros.get('e1')?.resolvido, 1);

      const p2 = await chamar(errosPatch, {
        method: 'PATCH', env: envDe(db), origin: null, headers: { Authorization: 'Bearer token-qualquer' },
        body: { id: 'e1', resolvido: false },
      });
      assert.equal(p2.status, 200);
      assert.equal(db.erros.get('e1')?.resolvido, 0);
    } finally {
      globalThis.fetch = fetchJwks;
    }
  });

  it('PATCH: secret válido atualiza; inexistente → 404; inválidos → 400; sem secret → 401; falha → 500 sem detalhes', async () => {
    const db = new FakeD1();
    db.erros.set('e1', { id: 'e1', msg: 'erro', stack: '', url: '', ua: '', build: '', created_at: 5, resolvido: 0 });
    const env = envDe(db, { AI_ADMIN_SECRET: SECRET });
    const patch = (body: unknown, headers: Record<string, string> = { 'x-admin-secret': SECRET }, e = env) =>
      chamar(errosPatch, { method: 'PATCH', env: e, origin: null, headers, body });
    const ok = await patch({ id: 'e1', resolvido: true });
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { ok: true, id: 'e1', resolvido: true });
    assert.equal(db.erros.get('e1')?.resolvido, 1);
    const inexistente = await patch({ id: 'nao_existe', resolvido: false });
    assert.equal(inexistente.status, 404);
    assert.deepEqual(await json(inexistente), { error: 'Erro não encontrado.' });
    assert.equal((await patch('{x')).status, 400);
    assert.equal((await patch({ id: 'id inválido!', resolvido: true })).status, 400);
    assert.equal((await patch({ id: 'e1', resolvido: 'sim' })).status, 400);
    assert.equal((await patch({ id: 'e1', resolvido: true }, {})).status, 401);
    const semDb = await patch({ id: 'e1', resolvido: true }, { 'x-admin-secret': SECRET }, envDe(undefined, { AI_ADMIN_SECRET: SECRET }));
    assert.equal(semDb.status, 503);

    const falhaEnv = envDe(dbComPrepareQueFalha(), { AI_ADMIN_SECRET: SECRET });
    const falhaGet = await chamar(errosGet, { env: falhaEnv, origin: null, headers: { 'x-admin-secret': SECRET } });
    assert.equal(falhaGet.status, 500);
    const tg = await falhaGet.text();
    assert.equal(JSON.parse(tg).error, 'Falha a ler os erros.');
    assert.equal(tg.includes('segredo-interno'), false);
    const falhaPatch = await patch({ id: 'e1', resolvido: true }, { 'x-admin-secret': SECRET }, falhaEnv);
    assert.equal(falhaPatch.status, 500);
    const tp = await falhaPatch.text();
    assert.equal(tp.includes('segredo-interno'), false);
  });

  it('métodos: DELETE → 405 Allow; OPTIONS → 204', async () => {
    const db = new FakeD1();
    const mau = await chamar(errosRequest, { method: 'DELETE', env: envDe(db), origin: null });
    assert.equal(mau.status, 405);
    assert.equal(mau.headers.get('Allow'), 'GET, POST, PATCH, OPTIONS');
    assert.deepEqual(await json(mau), { erro: 'metodo_nao_permitido' });
    const o = await chamar(errosRequest, { method: 'OPTIONS', env: envDe(db), origin: ORIGEM });
    assert.equal(o.status, 204);
    assert.match(o.headers.get('Access-Control-Allow-Methods') || '', /GET, POST, PATCH, OPTIONS/);
  });
});

// ── /api/auditoria ─────────────────────────────────────────────────────────

describe('api/auditoria — D1 audit_events', () => {
  function evento(over: Record<string, unknown> = {}) {
    return { id: 'ev_1', ts: 1000, type: 'login', detail: 'ok', empresaId: 'gab_abc12345', payload: { nif: '500' }, ...over };
  }
  const post = (token: string, events: unknown[], env = envDe(new FakeD1())) =>
    chamar(auditoriaRequest, { method: 'POST', env, token, body: { events } });

  it('POST grava com uid do token e campos do cliente; id/ts/email por omissão; GET próprio devolve payload', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const r = await chamar(auditoriaRequest, {
      method: 'POST', env, token,
      body: { events: [{ id: 'ev_1', ts: 1000, uid: 'u_a', email: 'a@exemplo.invalid', type: 'delete_cliente', detail: 'Cliente X', empresaId: 'emp_1', payload: { nif: '500', nome: 'X' } }] },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), { ok: true, aceites: 1, inseridos: 1 });
    assert.deepEqual({ ...db.auditEvents.get('ev_1') }, {
      id: 'ev_1', uid: 'u_a', email: 'a@exemplo.invalid', type: 'delete_cliente', detail: 'Cliente X',
      empresa_id: 'emp_1', ts: 1000, payload: JSON.stringify({ nif: '500', nome: 'X' }),
    });

    const antes = Date.now();
    const r2 = await chamar(auditoriaRequest, {
      method: 'POST', env, token,
      body: { events: [{ type: 'save_cofre' }, { type: 'export_saft', ts: 5, email: 'b@exemplo.invalid', payload: [1, 'x'], detail: null, empresaId: undefined }] },
    });
    assert.equal(r2.status, 200);
    const j2 = await json(r2);
    assert.equal(j2.aceites, 2);
    assert.equal(j2.inseridos, 2);
    const gerados = [...db.auditEvents.values()].filter((e) => e.id !== 'ev_1');
    assert.equal(gerados.length, 2);
    const evSemId = gerados.find((e) => e.type === 'save_cofre');
    assert.match(String(evSemId?.id), /^aud_/);
    assert.equal(evSemId?.uid, 'u_a');
    assert.equal(evSemId?.email, 'u_a@exemplo.invalid'); // email do token
    assert.ok(Number(evSemId?.ts) >= antes);
    assert.equal(evSemId?.payload, null);
    const evComPayload = gerados.find((e) => e.type === 'export_saft');
    assert.equal(evComPayload?.payload, '[1,"x"]');
    assert.equal(evComPayload?.detail, '');

    const g = await chamar(auditoriaRequest, { url: '/api/auditoria', env, token });
    assert.equal(g.status, 200);
    const jg = await json(g);
    assert.equal(jg.ok, true);
    assert.equal(jg.events.length, 3);
    // ordenado por ts descendente (os dois gerados têm ts ~agora > 1000; dentro deles id desc)
    const ev1 = jg.events.find((e: any) => e.id === 'ev_1');
    assert.deepEqual(ev1, {
      id: 'ev_1', ts: 1000, uid: 'u_a', email: 'a@exemplo.invalid', type: 'delete_cliente', detail: 'Cliente X',
      empresaId: 'emp_1', payload: { nif: '500', nome: 'X' },
    });
    const evArray = jg.events.find((e: any) => e.type === 'export_saft');
    assert.deepEqual(evArray.payload, [1, 'x']);
  });

  it('POST aceita um único evento (forma logAudit/writeAccessAudit) e usa uid do token', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const r = await chamar(auditoriaRequest, {
      method: 'POST', env, token,
      body: { id: 'ev_single', ts: 1500, type: 'equipa_cargo', detail: 'x → admin', empresaId: 'gab_abc12345' },
    });
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), { ok: true, aceites: 1, inseridos: 1 });
    const row = db.auditEvents.get('ev_single');
    assert.equal(row?.uid, 'u_a');
    assert.equal(row?.email, 'u_a@exemplo.invalid');
    assert.equal(row?.type, 'equipa_cargo');
    assert.equal(row?.empresa_id, 'gab_abc12345');
    assert.equal(row?.payload, null);
  });

  it('POST não confia no uid do corpo (outro uid → 403); valida evento/tipo/ts/campos/payload', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const r = await post(token, [evento({ uid: 'u_b' })], env);
    assert.equal(r.status, 403);
    assert.deepEqual(await json(r), { erro: 'sem_permissao' });
    assert.equal(db.auditEvents.size, 0);

    const invalidos: unknown[] = [
      { events: [] },
      { events: 'x' },
      {},
      { events: Array.from({ length: 81 }, (_, i) => evento({ id: `e${i}` })) },
      { events: [null] },
      { events: [evento({ type: '' })] },
      { events: [evento({ type: '   ' })] },
      { events: [evento({ type: 'x'.repeat(80) })] },
      { events: [evento({ type: 123 })] },
      { events: [evento({ extra: 1 })] },
      { events: [evento({ ts: 'agora' })] },
      { events: [evento({ ts: -1 })] },
      { events: [evento({ ts: MAX_UPDATED_AT_MS + 1 })] },
      { events: [evento({ id: 'id inválido!' })] },
      { events: [evento({ id: 5 })] },
      { events: [evento({ email: 'x'.repeat(255) })] },
      { events: [evento({ email: 5 })] },
      { events: [evento({ detail: 'x'.repeat(501) })] },
      { events: [evento({ detail: 5 })] },
      { events: [evento({ empresaId: 'x'.repeat(129) })] },
      { events: [evento({ payload: { grande: 'x'.repeat(20_001) } })] },
    ];
    for (const body of invalidos) {
      const rr = await chamar(auditoriaRequest, { method: 'POST', env, token, body });
      assert.equal(rr.status, 400, JSON.stringify(body).slice(0, 60));
    }
    assert.equal(db.auditEvents.size, 0);

    // fronteiras aceites: type 79 chars, detail 500, ts 0, payload 20k aprox
    const ok = await chamar(auditoriaRequest, {
      method: 'POST', env, token,
      body: { events: [evento({ id: 'ok1', type: 't'.repeat(79), detail: 'd'.repeat(500), ts: 0, payload: 'p'.repeat(19_900), email: 'e'.repeat(254), empresaId: 'g'.repeat(128) })] },
    });
    assert.equal(ok.status, 200);
    assert.equal(db.auditEvents.get('ok1')?.ts, 0);

    const jsonMau = await chamar(auditoriaRequest, { method: 'POST', env, token, body: '{x' });
    assert.equal(jsonMau.status, 400);
    const semDb = await post(token, [evento()], envDe(undefined));
    assert.equal(semDb.status, 503);
    const semToken = await chamar(auditoriaRequest, { method: 'POST', env, body: { events: [evento()] } });
    assert.equal(semToken.status, 401);
    const origemMa = await chamar(auditoriaRequest, { method: 'POST', env, token, origin: null, body: { events: [evento()] } });
    assert.equal(origemMa.status, 403);
  });

  it('lote de 80 eventos é aceite e reenviar os mesmos ids é idempotente', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const events = Array.from({ length: 80 }, (_, i) => evento({ id: `lote_${i}`, ts: 1000 + i }));
    const r1 = await chamar(auditoriaRequest, { method: 'POST', env, token, body: { events } });
    assert.equal(r1.status, 200);
    assert.deepEqual(await json(r1), { ok: true, aceites: 80, inseridos: 80 });
    assert.equal(db.auditEvents.size, 80);
    limparRateLimitsF3();
    const r2 = await chamar(auditoriaRequest, { method: 'POST', env, token, body: { events } });
    assert.equal(r2.status, 200);
    assert.deepEqual(await json(r2), { ok: true, aceites: 80, inseridos: 0 });
    assert.equal(db.auditEvents.size, 80);
  });

  it('GET: próprio por omissão; admin lê todos/filtra uid/limit; não-admin a pedir outro uid → 403', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const a = await tokenDe('u_a');
    const b = await tokenDe('u_b');
    const admin = await tokenDe(ADMIN_UID, { email: 'admin@estudo360.pt' });
    const adminEmail = await tokenDe('u_qualquer', { email: 'lucca@estudo360.pt' });
    const ins = (tk: string, evs: Record<string, unknown>[]) => chamar(auditoriaRequest, { method: 'POST', env, token: tk, body: { events: evs } });
    assert.equal((await ins(a, [evento({ id: 'a1', ts: 10 }), evento({ id: 'a2', ts: 30 })])).status, 200);
    assert.equal((await ins(b, [evento({ id: 'b1', ts: 20 })])).status, 200);

    const ga = await json(await chamar(auditoriaRequest, { url: '/api/auditoria', env, token: a }));
    assert.deepEqual(ga.events.map((e: any) => e.id), ['a2', 'a1']);
    const gb = await json(await chamar(auditoriaRequest, { url: '/api/auditoria', env, token: b }));
    assert.deepEqual(gb.events.map((e: any) => e.id), ['b1']);
    const negado = await chamar(auditoriaRequest, { url: '/api/auditoria?uid=u_b', env, token: a });
    assert.equal(negado.status, 403);
    const proprioExpl = await chamar(auditoriaRequest, { url: '/api/auditoria?uid=u_a&limit=1', env, token: a });
    assert.equal(proprioExpl.status, 200);
    assert.deepEqual((await json(proprioExpl)).events.map((e: any) => e.id), ['a2']);

    const todos = await json(await chamar(auditoriaRequest, { url: '/api/auditoria', env, token: admin }));
    assert.deepEqual(todos.events.map((e: any) => e.id), ['a2', 'b1', 'a1']);
    const porEmail = await json(await chamar(auditoriaRequest, { url: '/api/auditoria?limit=2', env, token: adminEmail }));
    assert.equal(porEmail.events.length, 2);
    const filtrado = await json(await chamar(auditoriaRequest, { url: '/api/auditoria?uid=u_b', env, token: admin }));
    assert.deepEqual(filtrado.events.map((e: any) => e.id), ['b1']);

    for (const q of ['?limit=0', '?limit=201', '?limit=abc', '?limit=-1', '?uid=id inválido!']) {
      const rr = await chamar(auditoriaRequest, { url: `/api/auditoria${q}`, env, token: admin });
      assert.equal(rr.status, 400, q);
    }
    assert.equal((await chamar(auditoriaRequest, { url: '/api/auditoria', env })).status, 401);
    assert.equal((await chamar(auditoriaRequest, { url: '/api/auditoria', env, token: a, origin: 'https://evil.invalid' })).status, 403);
    assert.equal((await chamar(auditoriaRequest, { url: '/api/auditoria', env: envDe(undefined), token: a })).status, 503);
  });

  it('POST rate limit 30/min por uid → 429; métodos/OPTIONS/500 sem vazamento', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    for (let i = 0; i < 30; i++) {
      const r = await chamar(auditoriaRequest, { method: 'POST', env, token, body: { events: [evento({ id: `r${i}` })] } });
      assert.equal(r.status, 200);
    }
    const r31 = await chamar(auditoriaRequest, { method: 'POST', env, token, body: { events: [evento({ id: 'r31' })] } });
    assert.equal(r31.status, 429);
    assert.deepEqual(await json(r31), { erro: 'demasiados_pedidos' });
    assert.equal(db.auditEvents.has('r31'), false);
    // outro uid continua
    assert.equal((await chamar(auditoriaRequest, { method: 'POST', env, token: await tokenDe('u_b'), body: { events: [evento({ id: 'b1' })] } })).status, 200);

    limparRateLimitsF3();
    const falha = await chamar(auditoriaRequest, { method: 'POST', env: envDe(dbComPrepareQueFalha()), token, body: { events: [evento()] } });
    assert.equal(falha.status, 500);
    const tf = await falha.text();
    assert.equal(JSON.parse(tf).erro, 'falha_ao_guardar');
    assert.equal(tf.includes('segredo-interno'), false);
    const gFalha = await chamar(auditoriaRequest, { url: '/api/auditoria', env: envDe(dbComPrepareQueFalha()), token });
    assert.equal(gFalha.status, 500);
    assert.deepEqual(await json(gFalha), { erro: 'falha_ao_ler' });

    const mau = await chamar(auditoriaRequest, { method: 'DELETE', env, token });
    assert.equal(mau.status, 405);
    assert.equal(mau.headers.get('Allow'), 'GET, POST, OPTIONS');
    const o = await chamar(auditoriaRequest, { method: 'OPTIONS', env });
    assert.equal(o.status, 204);
    assert.match(o.headers.get('Access-Control-Allow-Methods') || '', /GET, POST, OPTIONS/);
  });
});

// ── /api/eventos-auth ──────────────────────────────────────────────────────

describe('api/eventos-auth — D1 auth_events', () => {
  it('POST grava login/signup com uid do token e campos de auth.tsx', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a', { email: 'a@exemplo.invalid' });
    const r = await chamar(authEventosRequest, {
      method: 'POST', env, token,
      body: { uid: 'u_a', email: 'a@exemplo.invalid', type: 'login', at: 1234, verified: true, app: 'estudo360' },
    });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.match(j.id, /^auth_/);
    assert.deepEqual({ ...db.authEvents.get(j.id) }, {
      id: j.id, uid: 'u_a', email: 'a@exemplo.invalid', type: 'login', at: 1234, verified: 1, app: 'estudo360',
    });

    const r2 = await chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'signup', verified: false } });
    assert.equal(r2.status, 200);
    const j2 = await json(r2);
    const row2 = db.authEvents.get(j2.id);
    assert.equal(row2?.uid, 'u_a');
    assert.equal(row2?.email, 'a@exemplo.invalid'); // email do token
    assert.equal(row2?.type, 'signup');
    assert.ok(Number(row2?.at) > 0);
    assert.equal(row2?.verified, 0);
    assert.equal(row2?.app, null);

    const r3 = await chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'login', at: 0 } });
    assert.equal(r3.status, 200);
    assert.equal(db.authEvents.get((await json(r3)).id)?.at, 0);
    assert.equal(db.authEvents.size, 3);
  });

  it('POST não confia no uid do corpo (403); valida type/at/email/verified/app/campos', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const post = (body: unknown) => chamar(authEventosRequest, { method: 'POST', env, token, body });

    const spoof = await post({ uid: 'u_b', type: 'login' });
    assert.equal(spoof.status, 403);
    assert.deepEqual(await json(spoof), { erro: 'sem_permissao' });
    const invalidos: unknown[] = [
      { type: 'logout' },
      {},
      { type: 'login', at: 'agora' },
      { type: 'login', at: -1 },
      { type: 'login', at: MAX_UPDATED_AT_MS + 1 },
      { type: 'login', email: 'x'.repeat(255) },
      { type: 'login', email: 5 },
      { type: 'login', verified: 'sim' },
      { type: 'login', app: 'x'.repeat(65) },
      { type: 'login', app: 5 },
      { type: 'login', uid: 5 },
      { type: 'login', extra: 1 },
    ];
    for (const body of invalidos) {
      const rr = await post(body);
      assert.equal(rr.status, 400, JSON.stringify(body).slice(0, 50));
    }
    assert.equal(db.authEvents.size, 0);
    const jsonMau = await chamar(authEventosRequest, { method: 'POST', env, token, body: '{x' });
    assert.equal(jsonMau.status, 400);
    const semToken = await chamar(authEventosRequest, { method: 'POST', env, body: { type: 'login' } });
    assert.equal(semToken.status, 401);
    const origemMa = await chamar(authEventosRequest, { method: 'POST', env, token, origin: null, body: { type: 'login' } });
    assert.equal(origemMa.status, 403);
    const semDb = await chamar(authEventosRequest, { method: 'POST', env: envDe(undefined), token, body: { type: 'login' } });
    assert.equal(semDb.status, 503);
  });

  it('dois POST concorrentes do mesmo utilizador criam dois eventos distintos', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    const [a, b] = await Promise.all([
      chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'login' } }),
      chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'login' } }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.notEqual((await json(a)).id, (await json(b)).id);
    assert.equal(db.authEvents.size, 2);
  });

  it('rate limit 30/min por uid → 429 (outro uid continua); GET → 405; OPTIONS → 204; 500 sem vazamento', async () => {
    const db = new FakeD1();
    const env = envDe(db);
    const token = await tokenDe('u_a');
    for (let i = 0; i < 30; i++) {
      const r = await chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'login' } });
      assert.equal(r.status, 200);
    }
    const r31 = await chamar(authEventosRequest, { method: 'POST', env, token, body: { type: 'login' } });
    assert.equal(r31.status, 429);
    assert.deepEqual(await json(r31), { erro: 'demasiados_pedidos' });
    assert.equal(db.authEvents.size, 30);
    const outro = await chamar(authEventosRequest, { method: 'POST', env, token: await tokenDe('u_b'), body: { type: 'login' } });
    assert.equal(outro.status, 200);

    limparRateLimitsF3();
    const falha = await chamar(authEventosRequest, { method: 'POST', env: envDe(dbComPrepareQueFalha()), token, body: { type: 'login' } });
    assert.equal(falha.status, 500);
    const tf = await falha.text();
    assert.equal(JSON.parse(tf).erro, 'falha_ao_guardar');
    assert.equal(tf.includes('segredo-interno'), false);

    const mau = await chamar(authEventosRequest, { method: 'GET', env, token });
    assert.equal(mau.status, 405);
    assert.equal(mau.headers.get('Allow'), 'POST, OPTIONS');
    assert.deepEqual(await json(mau), { erro: 'metodo_nao_permitido' });
    const o = await chamar(authEventosRequest, { method: 'OPTIONS', env });
    assert.equal(o.status, 204);
    assert.match(o.headers.get('Access-Control-Allow-Methods') || '', /^POST, OPTIONS$/);
  });
});
