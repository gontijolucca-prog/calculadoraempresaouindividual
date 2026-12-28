// Testes do registo de eventos de autenticação: POST /api/eventos-auth em d1;
// caminho Firestore devolve false (o auth.tsx mantém o addDoc).
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  limparCacheBackend,
  type StorageLike,
} from './dataClient';
import { registarEventoAuthD1 } from './authEventos';
import { clearStorage, saveToStorage } from './storage';

// ── Shim mínimo de browser ─────────────────────────────────────────────────
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).window = {
  localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  },
  dispatchEvent: () => true,
};

function fakeSession(): StorageLike & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => { mapa.set(k, v); },
    removeItem: (k) => { mapa.delete(k); },
    key: (i) => [...mapa.keys()][i] ?? null,
    get length() { return mapa.size; },
  };
}

function respJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

interface Chamada {
  url: string;
  metodo: string;
  headers: Record<string, string>;
  body: string | undefined;
}

function fetchFalso(
  responder: (url: string, init: RequestInit) => Response | Promise<Response>,
  chamadas: Chamada[],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    chamadas.push({
      url,
      metodo: String(init?.method || 'GET'),
      headers: { ...headers },
      body: init?.body as string | undefined,
    });
    return responder(url, init || {});
  }) as typeof fetch;
}

const GID = 'gab1';

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  saveToStorage('gabinete:activeId', GID);
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  store.clear();
});

describe('authEventos — backend d1', () => {
  it('login com gabinete d1 envia POST /api/eventos-auth e devolve true', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url === `/api/backend?gabinete=${GID}`) return respJson({ backend: 'd1' });
        if (url === '/api/eventos-auth') return respJson({ ok: true });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const antes = Date.now();
    const tratado = await registarEventoAuthD1({ uid: 'u1', email: 'u1@teste.pt', emailVerified: true }, 'login');
    assert.equal(tratado, true);
    const post = chamadas.find((c) => c.url === '/api/eventos-auth')!;
    assert.ok(post);
    assert.equal(post.metodo, 'POST');
    assert.equal(post.headers.Authorization, 'Bearer tok');
    const body = JSON.parse(post.body || '{}') as Record<string, unknown>;
    assert.equal(body.type, 'login');
    assert.equal(body.verified, true);
    assert.equal(body.app, 'estudo360');
    assert.equal(typeof body.at, 'number');
    assert.ok((body.at as number) >= antes && (body.at as number) <= Date.now());
    assert.equal('uid' in body, false);
    assert.equal('email' in body, false);
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`, '/api/eventos-auth']);
  });

  it('signup com email não verificado envia verified:false', async () => {
    const chamadas: Chamada[] = [];
    let corpo: Record<string, unknown> = {};
    configurarDataClient({
      fetch: fetchFalso((url, init) => {
        if (url === `/api/backend?gabinete=${GID}`) return respJson({ backend: 'd1' });
        if (url === '/api/eventos-auth') {
          corpo = JSON.parse((init.body as string) || '{}') as Record<string, unknown>;
          return respJson({ ok: true });
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const tratado = await registarEventoAuthD1({ uid: 'u2', email: '', emailVerified: false }, 'signup');
    assert.equal(tratado, true);
    assert.equal(corpo.type, 'signup');
    assert.equal(corpo.verified, false);
    assert.equal(corpo.app, 'estudo360');
  });

  it('falha no POST em d1 é engolida e devolve true (não cai para o Firestore)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url === `/api/backend?gabinete=${GID}`) return respJson({ backend: 'd1' });
        if (url === '/api/eventos-auth') throw new TypeError('fetch failed');
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const tratado = await registarEventoAuthD1({ uid: 'u1', emailVerified: true }, 'login');
    assert.equal(tratado, true);
    assert.equal(chamadas.filter((c) => c.url === '/api/eventos-auth').length, 1);
  });

  it('sem gabinete ativo consulta o interruptor global (*) e usa d1 se for o caso', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url === '/api/backend') return respJson({ backend: 'd1' });
        if (url === '/api/eventos-auth') return respJson({ ok: true });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    clearStorage('gabinete:activeId');
    const tratado = await registarEventoAuthD1({ uid: 'u1' }, 'login');
    assert.equal(tratado, true);
    assert.deepEqual(chamadas.map((c) => c.url), ['/api/backend', '/api/eventos-auth']);
  });

  it('utilizador sem uid devolve false sem pedidos', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => respJson({}, 500), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await registarEventoAuthD1({ uid: '' }, 'login'), false);
    assert.equal(chamadas.length, 0);
  });
});

describe('authEventos — backend firestore (caminho inalterado)', () => {
  it('com flag firestore devolve false e nunca chama /api/eventos-auth', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url === `/api/backend?gabinete=${GID}`) return respJson({ backend: 'firestore' });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const tratado = await registarEventoAuthD1({ uid: 'u1', email: 'u1@teste.pt', emailVerified: true }, 'login');
    assert.equal(tratado, false);
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`]);
    assert.equal(chamadas.some((c) => c.url === '/api/eventos-auth'), false);
  });

  it('erro no interruptor devolve false (o chamador segue para o addDoc Firestore)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => { throw new TypeError('offline'); }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await registarEventoAuthD1({ uid: 'u1' }, 'login'), false);
    assert.equal(chamadas.some((c) => c.url === '/api/eventos-auth'), false);
  });
});
