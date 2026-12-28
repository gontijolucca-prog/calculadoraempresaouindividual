/**
 * CORS/origem — allowlist fixa + allowlist do ambiente (ALLOWED_ORIGINS).
 * Cobre /api/backend, /api/db/snapshot e /api/db/ops com Origem de preview.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { corsHeaders, origemNaAllowlist, origemPermitida } from './_equipaAccess';
import { onRequestGet as backendGet, onRequestOptions as backendOptions } from './api/backend';
import { onRequest as rotaSnapshot, onRequestOptions as optionsSnapshot } from './api/db/snapshot';
import { onRequest as rotaOps, onRequestOptions as optionsOps } from './api/db/ops';

const PREVIEW = 'https://infra-d1-preview.estudo360-cv3.pages.dev';
const PREVIEW_HASH = 'https://82193b32.estudo360-cv3.pages.dev';
const ENV_PREVIEW = { ALLOWED_ORIGINS: 'https://*.estudo360-cv3.pages.dev' };

describe('CORS — allowlist de origens', () => {
  it('origens fixas continuam permitidas (produção e localhost)', () => {
    for (const o of ['https://estudo360.pt', 'https://www.estudo360.pt', 'http://localhost:3000', 'http://127.0.0.1:3000']) {
      assert.equal(origemNaAllowlist(o), true, o);
      assert.equal(origemNaAllowlist(o, ENV_PREVIEW), true, o);
    }
  });

  it('origem desconhecida ou malformada é recusada', () => {
    for (const o of [null, '', 'https://evil.invalid', 'https://evil.pages.dev', 'nao-e-url', 'https://estudo360.pt.evil.com']) {
      assert.equal(origemNaAllowlist(o as string | null, ENV_PREVIEW), false, String(o));
    }
  });

  it('env ALLOWED_ORIGINS aceita origem exata', () => {
    const env = { ALLOWED_ORIGINS: `https://foo.estudo360-cv3.pages.dev, ${PREVIEW}` };
    assert.equal(origemNaAllowlist(PREVIEW, env), true);
    assert.equal(origemNaAllowlist('https://foo.estudo360-cv3.pages.dev', env), true);
    assert.equal(origemNaAllowlist(PREVIEW_HASH, env), false);
    assert.equal(origemNaAllowlist(PREVIEW, {}), false);
    assert.equal(origemNaAllowlist(PREVIEW, { ALLOWED_ORIGINS: '' }), false);
    assert.equal(origemNaAllowlist(PREVIEW, { ALLOWED_ORIGINS: ['https://*.estudo360-cv3.pages.dev'] }), true);
  });

  it('padrão https://*.<domínio> aceita subdomínios de preview do projeto', () => {
    for (const o of [PREVIEW, PREVIEW_HASH, 'https://branch-com-hifen.estudo360-cv3.pages.dev', 'https://a.b.estudo360-cv3.pages.dev']) {
      assert.equal(origemNaAllowlist(o, ENV_PREVIEW), true, o);
    }
  });

  it('padrão curinga não abre outros pages.dev nem truques de URL', () => {
    const recusadas = [
      'https://estudo360-cv3.pages.dev', // apex não é subdomínio do padrão
      'https://evil.pages.dev',
      'https://evilestudo360-cv3.pages.dev',
      'https://x.estudo360-cv3.pages.dev.evil.com',
      'https://estudo360-cv3.pages.dev@evil.com',
      'http://x.estudo360-cv3.pages.dev',
      'https://x.estudo360-cv3.pages.dev:8443',
      'javascript:alert(1)',
    ];
    for (const o of recusadas) assert.equal(origemNaAllowlist(o, ENV_PREVIEW), false, o);
  });

  it('padrões de ambiente inválidos são ignorados', () => {
    for (const padrao of ['*', 'https://*', 'https://*.', 'https://*..pages.dev', 'http://*.estudo360-cv3.pages.dev', 'lixo']) {
      assert.equal(origemNaAllowlist(PREVIEW, { ALLOWED_ORIGINS: padrao }), false, padrao);
    }
  });

  it('corsHeaders ecoa a origem permitida e usa produção quando recusada', () => {
    assert.equal(corsHeaders(PREVIEW, ENV_PREVIEW)['Access-Control-Allow-Origin'], PREVIEW);
    assert.equal(corsHeaders(PREVIEW, ENV_PREVIEW).Vary, 'Origin');
    assert.equal(corsHeaders(PREVIEW)['Access-Control-Allow-Origin'], 'https://estudo360.pt');
    assert.equal(corsHeaders('https://evil.invalid', ENV_PREVIEW)['Access-Control-Allow-Origin'], 'https://estudo360.pt');
    assert.equal(corsHeaders(null, ENV_PREVIEW)['Access-Control-Allow-Origin'], 'https://estudo360.pt');
  });

  it('origemPermitida usa Origin ou Referer do preview com env', () => {
    assert.equal(origemPermitida(PREVIEW, null, ENV_PREVIEW), true);
    assert.equal(origemPermitida(null, `${PREVIEW}/gabinete`, ENV_PREVIEW), true);
    assert.equal(origemPermitida(PREVIEW, null), false);
    assert.equal(origemPermitida('https://evil.pages.dev', null, ENV_PREVIEW), false);
  });
});

describe('CORS — /api/backend', () => {
  const ctx = (url: string, headers: Record<string, string> = {}, env: Record<string, unknown> = {}) => ({
    request: new Request(url, { headers }),
    env,
  });

  it('GET com Origin de preview: permitido com env, 403 sem env', async () => {
    const ok = await backendGet(ctx('http://localhost/api/backend?gabinete=gab_abc12345', { Origin: PREVIEW }, ENV_PREVIEW) as never);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { backend: 'firestore' });
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), PREVIEW);
    assert.equal(ok.headers.get('Cache-Control'), 'no-store');

    const sem = await backendGet(ctx('http://localhost/api/backend?gabinete=gab_abc12345', { Origin: PREVIEW }) as never);
    assert.equal(sem.status, 403);
    assert.deepEqual(await sem.json(), { erro: 'origem_nao_autorizada' });
    assert.equal(sem.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
  });

  it('GET com Origin de outro pages.dev continua bloqueado mesmo com curinga do projeto', async () => {
    const r = await backendGet(ctx('http://localhost/api/backend', { Origin: 'https://evil.pages.dev' }, ENV_PREVIEW) as never);
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { erro: 'origem_nao_autorizada' });
  });

  it('OPTIONS com Origin de preview devolve 204 e ecoa a origem', async () => {
    const ok = await backendOptions(ctx('http://localhost/api/backend', { Origin: PREVIEW }, ENV_PREVIEW) as never);
    assert.equal(ok.status, 204);
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), PREVIEW);
    assert.match(ok.headers.get('Access-Control-Allow-Methods') || '', /GET/);

    const sem = await backendOptions(ctx('http://localhost/api/backend', { Origin: PREVIEW }) as never);
    assert.equal(sem.status, 204);
    assert.equal(sem.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
  });
});

describe('CORS — /api/db/snapshot e /api/db/ops', () => {
  const env = { ALLOWED_ORIGINS: 'https://*.estudo360-cv3.pages.dev', DATA_DB: undefined };

  it('snapshot com Origin de preview passa o gate CORS (401 sem token, não 403)', async () => {
    const ok = await rotaSnapshot({
      request: new Request('http://localhost/api/db/snapshot?gabinete=gab_abc12345', { headers: { Origin: PREVIEW } }),
      env,
    } as never);
    assert.equal(ok.status, 401);
    assert.deepEqual(await ok.json(), { erro: 'nao_autenticado' });
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), PREVIEW);
    assert.equal(ok.headers.get('Cache-Control'), 'no-store');

    const sem = await rotaSnapshot({
      request: new Request('http://localhost/api/db/snapshot?gabinete=gab_abc12345', { headers: { Origin: PREVIEW } }),
      env: {},
    } as never);
    assert.equal(sem.status, 403);
    assert.deepEqual(await sem.json(), { erro: 'origem_nao_autorizada' });
    assert.equal(sem.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
  });

  it('snapshot com Origin de outro pages.dev é bloqueado', async () => {
    const r = await rotaSnapshot({
      request: new Request('http://localhost/api/db/snapshot?gabinete=gab_abc12345', { headers: { Origin: 'https://evil.pages.dev' } }),
      env,
    } as never);
    assert.equal(r.status, 403);
    assert.deepEqual(await r.json(), { erro: 'origem_nao_autorizada' });
  });

  it('ops com Origin de preview passa o gate CORS (401 sem token, não 403)', async () => {
    const ok = await rotaOps({
      request: new Request('http://localhost/api/db/ops', { method: 'POST', headers: { Origin: PREVIEW, 'Content-Type': 'application/json' }, body: '{}' }),
      env,
    } as never);
    assert.equal(ok.status, 401);
    assert.deepEqual(await ok.json(), { erro: 'nao_autenticado' });
    assert.equal(ok.headers.get('Access-Control-Allow-Origin'), PREVIEW);
  });

  it('OPTIONS nas duas rotas devolve 204 com a origem de preview', async () => {
    const h = { method: 'OPTIONS', headers: { Origin: PREVIEW } };
    const a = await rotaSnapshot({ request: new Request('http://localhost/api/db/snapshot', h), env } as never);
    const b = await rotaOps({ request: new Request('http://localhost/api/db/ops', h), env } as never);
    for (const r of [a, b]) {
      assert.equal(r.status, 204);
      assert.equal(r.headers.get('Access-Control-Allow-Origin'), PREVIEW);
    }
    const c = await optionsSnapshot({ request: new Request('http://localhost/api/db/snapshot', h), env } as never);
    const d = await optionsOps({ request: new Request('http://localhost/api/db/ops', h), env } as never);
    assert.equal(c.headers.get('Access-Control-Allow-Origin'), PREVIEW);
    assert.equal(d.headers.get('Access-Control-Allow-Origin'), PREVIEW);
  });

  it('405 com Origin de preview também inclui CORS correto', async () => {
    const r = await rotaSnapshot({
      request: new Request('http://localhost/api/db/snapshot?gabinete=gab_abc12345', { method: 'DELETE', headers: { Origin: PREVIEW } }),
      env,
    } as never);
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('Allow'), 'GET, OPTIONS');
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), PREVIEW);
  });
});
