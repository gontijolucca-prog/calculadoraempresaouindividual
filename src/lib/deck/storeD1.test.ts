// Testes da persistência de propostas (deck/store.ts) em backend D1 e Firestore.
// Imports primeiro (firebase avalia sem window); shims depois.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase/firestore';
import {
  configurarDataClient,
  limparCacheBackend,
  type StorageLike,
} from '../dataClient';
import {
  configurarDeckDeps,
  loadDeck,
  loadDeckLocal,
  loadPublicDeck,
  publishDeck,
  removeDeck,
  revokeDeck,
  saveDeck,
  syncMetas,
  listMetas,
  type DeckDeps,
  type PublicDeck,
} from './store';
import type { DeckDoc } from './types';
import type { OfficeSettings } from '../officeSettings';
import { auth } from '../firebase';
import { loadFromStorage, saveToStorage } from '../storage';
import { reiniciarSyncEnginePadrao } from '../syncEngine';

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

function definirUtilizador(user: Record<string, unknown> | null): void {
  Object.defineProperty(auth, 'currentUser', { value: user, configurable: true, writable: true });
}

function utilizador(): Record<string, unknown> {
  return {
    uid: 'u1',
    email: 'u1@teste.pt',
    getIdToken: async () => 'tok',
    _startProactiveRefresh: () => {},
    _stopProactiveRefresh: () => {},
  };
}

async function esperarPor(cond: () => boolean, rotulo = 'condição', timeoutMs = 2000): Promise<void> {
  const inicio = Date.now();
  while (!cond()) {
    if (Date.now() - inicio > timeoutMs) throw new Error(`timeout à espera: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

const GID = 'gab1';

function deckFixture(partial: Partial<DeckDoc> = {}): DeckDoc {
  return {
    v: 1,
    id: 'd1',
    titulo: 'Proposta Teste',
    clienteId: null,
    tema: 'claro',
    cards: [{ id: 'c1', kind: 'cover', title: 'Olá' }],
    ownerUid: 'u1',
    gabineteId: GID,
    createdAt: 100,
    updatedAt: 100,
    ...partial,
  };
}

const OFFICE = { nome: 'Escritório Teste', corPrimaria: '#123456', email: 'x@y.pt' } as unknown as OfficeSettings;

function spies() {
  const contagem = { lerDeck: 0, listar: 0, publicar: 0, revogar: 0, lerPublico: 0 };
  const capturado: {
    deck: { gid: string; id: string } | null;
    publicado: { slug: string; payload: unknown } | null;
  } = { deck: null, publicado: null };
  const deps: Partial<DeckDeps> = {
    lerDeckFirestore: async (gid, id) => { contagem.lerDeck++; capturado.deck = { gid, id }; return null; },
    listarDecksFirestore: async () => { contagem.listar++; return []; },
    publicarFirestore: async (slug, payload) => { contagem.publicar++; capturado.publicado = { slug, payload }; },
    revogarFirestore: async () => { contagem.revogar++; },
    lerPublicoFirestore: async () => { contagem.lerPublico++; return { estado: 'indisponivel' }; },
  };
  return { deps, contagem, capturado };
}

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

const FUTURO = Date.now() + 10 * 24 * 60 * 60 * 1000;

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  configurarDeckDeps(null);
  reiniciarSyncEnginePadrao();
  definirUtilizador(utilizador());
  saveToStorage('gabinete:activeId', GID);
});

afterEach(() => {
  reiniciarSyncEnginePadrao();
  configurarDataClient(null);
  limparCacheBackend();
  configurarDeckDeps(null);
  definirUtilizador(null);
  store.clear();
});

describe('deck/store — backend d1', () => {
  it('saveDeck grava local + outbox por POST /api/db/ops (payload D1 com _updatedAt numérico)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/db/ops' && (init.method || 'GET') === 'POST') return respJson({ ok: true, seq: 1, resultados: [] });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const guardado = saveDeck(deckFixture());
    assert.equal(loadDeckLocal('d1')?.titulo, 'Proposta Teste');
    assert.equal(typeof guardado.updatedAt, 'number');
    assert.equal(listMetas()[0].id, 'd1');

    await esperarPor(() => chamadas.some((c) => c.url === '/api/db/ops'), 'POST /api/db/ops');
    const post = chamadas.find((c) => c.url === '/api/db/ops')!;
    const body = JSON.parse(post.body || '{}') as { gabineteId: string; ops: Array<{ kind: string; col: string; id: string; data: Record<string, unknown> }> };
    assert.equal(body.gabineteId, GID);
    assert.equal(body.ops.length, 1);
    assert.equal(body.ops[0].kind, 'set');
    assert.equal(body.ops[0].col, 'propostas');
    assert.equal(body.ops[0].id, 'd1');
    assert.equal(body.ops[0].data.titulo, 'Proposta Teste');
    assert.equal(typeof body.ops[0].data._updatedAt, 'number');
    assert.equal('_updatedAtServer' in body.ops[0].data, false);
  });

  it('loadDeck lê a cache do syncEngine (snapshot D1) quando não há cópia local', async () => {
    const chamadas: Chamada[] = [];
    const remoto = deckFixture({ id: 'dRemoto', titulo: 'Do D1', updatedAt: 500 });
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url.startsWith('/api/db/snapshot')) {
          if (url.includes('desde=')) return respJson({ seq: 7, docs: [], hasMore: false });
          return respJson({
            seq: 7,
            docs: [{ col: 'propostas', id: 'dRemoto', data: remoto, updatedAt: 500, op: 'set' }],
            hasMore: false,
          });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(loadDeckLocal('dRemoto'), null);
    const deck = await loadDeck('dRemoto');
    assert.equal(deck?.id, 'dRemoto');
    assert.equal(deck?.titulo, 'Do D1');
    assert.equal(loadDeckLocal('dRemoto')?.titulo, 'Do D1');
    assert.equal(listMetas().find((m) => m.id === 'dRemoto')?.titulo, 'Do D1');
    assert.ok(chamadas.some((c) => c.url.startsWith('/api/db/snapshot?gabinete=gab1')), 'pediu snapshot D1');
    assert.equal(chamadas.some((c) => c.url.startsWith('/api/public-propostas')), false);
  });

  it('syncMetas junta as metas locais com as propostas vindas do snapshot D1', async () => {
    const chamadas: Chamada[] = [];
    saveToStorage('deck:index', [
      { id: 'localSó', titulo: 'Só local', updatedAt: 9_999_999_999_999 },
      { id: 'd2', titulo: 'Antiga', updatedAt: 10 },
    ]);
    const d1 = deckFixture({ id: 'd1', titulo: 'Proposta A', updatedAt: 500, slug: 'slug-a', expiresAt: 1234 });
    const d2 = deckFixture({ id: 'd2', titulo: 'Proposta B', updatedAt: 800, clienteNome: 'Cliente B' });
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url.startsWith('/api/db/snapshot')) {
          if (url.includes('desde=')) return respJson({ seq: 7, docs: [], hasMore: false });
          return respJson({
            seq: 7,
            docs: [
              { col: 'propostas', id: 'd1', data: d1, updatedAt: 500, op: 'set' },
              { col: 'propostas', id: 'd2', data: d2, updatedAt: 800, op: 'set' },
            ],
            hasMore: false,
          });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const metas = await syncMetas();
    assert.deepEqual(metas.map((m) => m.id), ['localSó', 'd2', 'd1']);
    const m2 = metas.find((m) => m.id === 'd2')!;
    assert.equal(m2.titulo, 'Proposta B');
    assert.equal(m2.clienteNome, 'Cliente B');
    assert.equal(m2.updatedAt, 800);
    const m1 = metas.find((m) => m.id === 'd1')!;
    assert.equal(m1.slug, 'slug-a');
    assert.equal(m1.expiresAt, 1234);
    assert.equal(listMetas().length, 3);
  });

  it('publishDeck publica por POST /api/public-propostas com expiresAt em ms e sem ownerUid', async () => {
    const chamadas: Chamada[] = [];
    let resposta: Record<string, unknown> = { ok: true, slug: 'devolvido', expiresAt: FUTURO };
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/public-propostas' && (init.method || 'GET') === 'POST') return respJson(resposta);
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const antes = Date.now();
    const deck = deckFixture({ slug: 'slug-fixo', clienteNome: 'Cliente X' });
    const r = await publishDeck(deck, OFFICE);
    assert.deepEqual(r, { slug: 'devolvido', expiresAt: FUTURO });
    const post = chamadas.find((c) => c.url === '/api/public-propostas' && c.metodo === 'POST')!;
    assert.equal(post.headers.Authorization, 'Bearer tok');
    const body = JSON.parse(post.body || '{}') as { slug: string; payload: Record<string, unknown> };
    assert.equal(body.slug, 'slug-fixo');
    assert.equal(body.payload.slug, 'slug-fixo');
    assert.equal(body.payload.titulo, 'Proposta Teste');
    assert.equal(body.payload.tema, 'claro');
    assert.equal(body.payload.clienteNome, 'Cliente X');
    assert.deepEqual((body.payload.escritorio as Record<string, unknown>).nome, 'Escritório Teste');
    assert.equal(typeof body.payload.expiresAt, 'number');
    assert.ok((body.payload.expiresAt as number) >= antes + 89 * 24 * 60 * 60 * 1000);
    assert.equal('ownerUid' in body.payload, false);
    assert.equal(typeof body.payload.updatedAt, 'number');

    // Sem slug no deck → gera um novo; resposta sem expiresAt usa o calculado.
    resposta = { ok: true };
    const r2 = await publishDeck(deckFixture({ slug: undefined }), OFFICE);
    assert.match(r2.slug, /^[0-9A-Za-z]{18}$/);
    assert.ok(r2.expiresAt > Date.now());

    // Servidor recusa (ok:false) → erro para a UI mostrar.
    resposta = { ok: false, erro: 'validacao' };
    await assert.rejects(() => publishDeck(deckFixture({ slug: 's' }), OFFICE), /publicar/);
  });

  it('revokeDeck usa DELETE /api/public-propostas?slug= em d1', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url.startsWith('/api/public-propostas') && (init.method || 'GET') === 'DELETE') return respJson({ ok: true });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await revokeDeck('slug/abc');
    const del = chamadas.find((c) => c.metodo === 'DELETE');
    assert.ok(del, 'DELETE feito');
    assert.equal(del!.url, '/api/public-propostas?slug=slug%2Fabc');
    assert.equal(del!.headers.Authorization, 'Bearer tok');
  });

  it('removeDeck em d1 revoga o link (se existir) e enfileira delete em /api/db/ops', async () => {
    const chamadas: Chamada[] = [];
    saveToStorage('deck:dX', deckFixture({ id: 'dX', slug: 'slug-x' }));
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url.startsWith('/api/public-propostas') && (init.method || 'GET') === 'DELETE') return respJson({ ok: true });
        if (url === '/api/db/ops' && (init.method || 'GET') === 'POST') return respJson({ ok: true, seq: 1, resultados: [] });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    removeDeck('dX');
    assert.equal(loadDeckLocal('dX'), null);
    await esperarPor(() => chamadas.some((c) => c.metodo === 'DELETE') && chamadas.some((c) => c.url === '/api/db/ops'), 'revogar + outbox');
    const del = chamadas.find((c) => c.metodo === 'DELETE')!;
    assert.equal(del.url, '/api/public-propostas?slug=slug-x');
    const ops = chamadas.find((c) => c.url === '/api/db/ops')!;
    const body = JSON.parse(ops.body || '{}') as { ops: Array<{ kind: string; col: string; id: string }> };
    assert.deepEqual(body.ops, [{ kind: 'delete', col: 'propostas', id: 'dX' }]);
  });

  it('loadPublicDeck em d1 usa GET /api/public-propostas?slug= sem sessão e respeita expiração/motivos', async () => {
    const chamadas: Chamada[] = [];
    let resposta: Record<string, unknown> | 'erro' = {};
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/public-propostas')) {
          if (resposta === 'erro') throw new TypeError('fetch failed');
          return respJson(resposta);
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const deck: PublicDeck = {
      slug: 's1', titulo: 'Proposta', cards: [], tema: 'claro',
      escritorio: { nome: 'E', corPrimaria: '#000' }, expiresAt: FUTURO, updatedAt: 1,
    };
    resposta = { ok: true, deck };
    assert.deepEqual(await loadPublicDeck('s1'), { deck });
    const get = chamadas.filter((c) => c.url.startsWith('/api/public-propostas'))[0];
    assert.equal(get.url, '/api/public-propostas?slug=s1');
    assert.equal(get.headers.Authorization, undefined);
    assert.equal(chamadas[0].url, '/api/backend');

    // deck serializado como string JSON (payload da coluna D1)
    resposta = { ok: true, payload: JSON.stringify(deck) };
    assert.deepEqual(await loadPublicDeck('s1'), { deck });

    // expirado no próprio payload
    resposta = { ok: true, deck: { ...deck, expiresAt: Date.now() - 10 } };
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'expirada' });

    resposta = { ok: false, motivo: 'expirada' };
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'expirada' });

    resposta = { ok: false, motivo: 'indisponivel' };
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'indisponivel' });

    resposta = 'erro';
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'expirada' });
  });
});

describe('deck/store — backend firestore (caminho inalterado)', () => {
  it('loadDeck/syncMetas usam o Firestore e nunca pedem snapshot/ops D1', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    const remoto = deckFixture({ id: 'dF', titulo: 'Do Firestore', updatedAt: 700 });
    configurarDeckDeps({
      ...s.deps,
      lerDeckFirestore: async (gid, id) => {
        s.contagem.lerDeck++;
        s.capturado.deck = { gid, id };
        return remoto;
      },
      listarDecksFirestore: async () => {
        s.contagem.listar++;
        return [deckFixture({ id: 'd1', titulo: 'A', updatedAt: 500 }), deckFixture({ id: 'd2', titulo: 'B', updatedAt: 800 })];
      },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const deck = await loadDeck('dF');
    assert.equal(deck?.id, 'dF');
    assert.equal(deck?.titulo, 'Do Firestore');
    assert.deepEqual(s.capturado.deck, { gid: GID, id: 'dF' });
    assert.equal(loadDeckLocal('dF')?.titulo, 'Do Firestore');
    // Com cópia local já não vai à rede.
    assert.equal((await loadDeck('dF'))?.titulo, 'Do Firestore');
    assert.equal(s.contagem.lerDeck, 1);

    const metas = await syncMetas();
    assert.deepEqual(metas.map((m) => m.id), ['d2', 'dF', 'd1']);
    assert.equal(s.contagem.listar, 1);
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`]);
  });

  it('publishDeck em firestore mantém Timestamp e chama setDoc (spy); revokeDeck chama deleteDoc (spy)', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarDeckDeps(s.deps);
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const deck = deckFixture({ slug: 'slug-ff' });
    const r = await publishDeck(deck, OFFICE);
    assert.equal(r.slug, 'slug-ff');
    assert.ok(r.expiresAt > Date.now());
    assert.equal(s.contagem.publicar, 1);
    assert.ok(s.capturado.publicado);
    assert.equal(s.capturado.publicado!.slug, 'slug-ff');
    const payload = s.capturado.publicado!.payload as { expiresAt: unknown; ownerUid: string; titulo: string };
    assert.ok(payload.expiresAt instanceof Timestamp);
    assert.equal(payload.expiresAt.toMillis(), r.expiresAt);
    assert.equal(payload.ownerUid, 'u1');
    assert.equal(payload.titulo, 'Proposta Teste');

    await revokeDeck('slug-ff');
    assert.equal(s.contagem.revogar, 1);
    assert.equal(chamadas.some((c) => c.url.includes('/api/public-propostas')), false);
  });

  it('loadPublicDeck em firestore lê o Firestore primeiro; só cai na API se não existir lá', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    const deck: PublicDeck = {
      slug: 's1', titulo: 'Firestore', cards: [], tema: 'claro',
      escritorio: { nome: 'E', corPrimaria: '#000' }, expiresAt: FUTURO, updatedAt: 1,
    };
    let estadoFirestore: Awaited<ReturnType<NonNullable<DeckDeps['lerPublicoFirestore']>>> = { estado: 'ok', deck };
    let respostaApi: Record<string, unknown> | null = null;
    configurarDeckDeps({
      lerPublicoFirestore: async () => {
        s.contagem.lerPublico++;
        return estadoFirestore;
      },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', (url, init) => {
        if (url.startsWith('/api/public-propostas')) {
          if (!respostaApi) return respJson({}, 404);
          return respJson(respostaApi);
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    // 1) Firestore tem a proposta → nem toca na API pública.
    assert.deepEqual(await loadPublicDeck('s1'), { deck });
    assert.equal(s.contagem.lerPublico, 1);
    assert.equal(chamadas.some((c) => c.url.startsWith('/api/public-propostas')), false);
    assert.deepEqual(chamadas.map((c) => c.url), ['/api/backend']);

    // 2) Firestore diz expirada → devolve expirada sem chamar a API.
    estadoFirestore = { estado: 'expirada' };
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'expirada' });
    assert.equal(chamadas.some((c) => c.url.startsWith('/api/public-propostas')), false);

    // 3) Firestore não tem (canário D1) → tenta a API pública e devolve o que lá estiver.
    estadoFirestore = { estado: 'indisponivel' };
    respostaApi = { ok: true, deck };
    assert.deepEqual(await loadPublicDeck('s1'), { deck });
    assert.equal(chamadas.filter((c) => c.url === '/api/public-propostas?slug=s1').length, 1);
    assert.equal(chamadas.find((c) => c.url === '/api/public-propostas?slug=s1')!.headers.Authorization, undefined);

    // 4) Nem Firestore nem API têm → mantém indisponivel do Firestore.
    respostaApi = { ok: false, motivo: 'indisponivel' };
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'indisponivel' });

    // 5) Firestore com erro de leitura e API falha → expirada (comportamento antigo do catch).
    estadoFirestore = { estado: 'erro' };
    const guardado = chamadas.length;
    // respostaApi null → 404 → DataError → cai no motivo de falha 'expirada'
    respostaApi = null;
    assert.deepEqual(await loadPublicDeck('s1'), { deck: null, reason: 'expirada' });
    assert.ok(chamadas.length > guardado);
  });
});
