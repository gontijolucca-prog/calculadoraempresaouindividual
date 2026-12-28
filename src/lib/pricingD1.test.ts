// Testes da tabela de preços (pricing.ts): d1 via /api/gabinetes/settings vs Firestore.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  limparCacheBackend,
  type StorageLike,
} from './dataClient';
import {
  configurarPricingDeps,
  defaultPricing,
  loadPricingFromFirestore,
  savePricingToFirestore,
  type PricingConfig,
} from './pricing';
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
const URL_SETTINGS = `/api/gabinetes/settings?gabinete=${GID}&chave=pricing`;

function dadosFalsos(
  backend: 'd1' | 'firestore',
  extras: (url: string, init: RequestInit) => Response | null,
  chamadas: Chamada[],
): typeof fetch {
  return fetchFalso((url, init) => {
    if (url.startsWith('/api/backend')) return respJson({ backend });
    const r = extras(url, init);
    return r ?? respJson({ erro: 'nao_encontrado' }, 404);
  }, chamadas);
}

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  configurarPricingDeps(null);
  saveToStorage('gabinete:activeId', GID);
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  configurarPricingDeps(null);
  store.clear();
});

describe('pricing — backend d1', () => {
  it('loadPricingFromFirestore faz GET /api/gabinetes/settings?gabinete=&chave=pricing e funde com os defaults', async () => {
    const chamadas: Chamada[] = [];
    const contagem = { ler: 0, gravar: 0 };
    configurarPricingDeps({
      lerFirestore: async () => { contagem.ler++; return null; },
      gravarFirestore: async () => { contagem.gravar++; },
    });
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url === URL_SETTINGS) return respJson({ valor: { contabilidadeLda: 222, ivaDeclaracaoMensal: 60 }, updatedAt: 55 });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const p = await loadPricingFromFirestore();
    assert.ok(p);
    assert.equal(p!.contabilidadeLda, 222);
    assert.equal(p!.ivaDeclaracaoMensal, 60);
    assert.equal(p!.contabilidadeEni, defaultPricing().contabilidadeEni);
    assert.equal(contagem.ler, 0);
    assert.equal(contagem.gravar, 0);
    const get = chamadas.find((c) => c.url === URL_SETTINGS)!;
    assert.equal(get.metodo, 'GET');
    assert.equal(get.headers.Authorization, 'Bearer tok');
    assert.deepEqual(chamadas[0].url, `/api/backend?gabinete=${GID}`);
  });

  it('loadPricingFromFirestore devolve null sem valor, em 500 ou em erro de rede', async () => {
    const chamadas: Chamada[] = [];
    let modo: 'nulo' | '500' | 'rede' = 'nulo';
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url === URL_SETTINGS) {
          if (modo === 'rede') throw new TypeError('fetch failed');
          if (modo === '500') return respJson({ erro: 'falha_servidor' }, 500);
          return respJson({ valor: null, updatedAt: 0 });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await loadPricingFromFirestore(), null);
    modo = '500';
    assert.equal(await loadPricingFromFirestore(), null);
    modo = 'rede';
    assert.equal(await loadPricingFromFirestore(), null);
  });

  it('savePricingToFirestore faz PUT /api/gabinetes/settings?gabinete=&chave=pricing com {valor}', async () => {
    const chamadas: Chamada[] = [];
    const contagem = { ler: 0, gravar: 0 };
    let resposta: Response | 'erro' = respJson({ ok: true, updatedAt: 77 });
    configurarPricingDeps({
      lerFirestore: async () => { contagem.ler++; return null; },
      gravarFirestore: async () => { contagem.gravar++; },
    });
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === URL_SETTINGS) {
          if (resposta === 'erro') throw new TypeError('fetch failed');
          return resposta;
        }
        if (url === '/api/outra') return respJson({}, 200);
        void init;
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const p: PricingConfig = { ...defaultPricing(), contabilidadeEni: 123 };
    assert.equal(await savePricingToFirestore(p), true);
    const put = chamadas.find((c) => c.metodo === 'PUT')!;
    assert.equal(put.url, URL_SETTINGS);
    assert.deepEqual(JSON.parse(put.body || '{}'), { valor: p });
    assert.equal(contagem.gravar, 0);

    // Servidor recusa (ok:false) → false (o chamador avisa).
    resposta = respJson({ ok: false });
    assert.equal(await savePricingToFirestore(p), false);
    // Rede em baixo → false.
    resposta = 'erro';
    assert.equal(await savePricingToFirestore(p), false);
  });

  it('sem gabinete ativo não consulta o backend', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => respJson({}, 500), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    clearStorage('gabinete:activeId');
    assert.equal(await loadPricingFromFirestore(), null);
    assert.equal(await savePricingToFirestore(defaultPricing()), false);
    assert.equal(chamadas.length, 0);
  });
});

describe('pricing — backend firestore (caminho inalterado)', () => {
  it('load/save usam o Firestore (spies) e nunca chamam /api/gabinetes/settings', async () => {
    const chamadas: Chamada[] = [];
    const contagem = { ler: 0, gravar: 0 };
    const estado: { guardado: { gid: string; p: PricingConfig } | null } = { guardado: null };
    configurarPricingDeps({
      lerFirestore: async (gid) => { contagem.ler++; return { contabilidadeLda: 333, gabineteLido: gid }; },
      gravarFirestore: async (gid, p) => { contagem.gravar++; estado.guardado = { gid, p }; },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const p = await loadPricingFromFirestore();
    assert.equal(p?.contabilidadeLda, 333);
    assert.equal(p?.contabilidadeEni, defaultPricing().contabilidadeEni);
    assert.equal(contagem.ler, 1);

    const novo: PricingConfig = { ...defaultPricing(), consultoriaHora: 90 };
    assert.equal(await savePricingToFirestore(novo), true);
    assert.equal(contagem.gravar, 1);
    assert.equal(estado.guardado?.gid, GID);
    assert.equal(estado.guardado?.p.consultoriaHora, 90);
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`]);
    assert.equal(chamadas.some((c) => c.url.includes('/api/gabinetes/settings')), false);
  });

  it('erros do Firestore continuam a devolver null/false sem chamar rotas D1', async () => {
    const chamadas: Chamada[] = [];
    configurarPricingDeps({
      lerFirestore: async () => { throw new Error('sem rede'); },
      gravarFirestore: async () => { throw new Error('sem rede'); },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await loadPricingFromFirestore(), null);
    assert.equal(await savePricingToFirestore(defaultPricing()), false);
    assert.equal(chamadas.some((c) => c.url.includes('/api/gabinetes/settings')), false);
  });
});
