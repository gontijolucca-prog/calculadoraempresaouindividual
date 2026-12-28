// Testes de auditoria (audit.ts): POST /api/auditoria em d1 (1 evento + lote 80)
// e caminho Firestore inalterado. Imports primeiro; shims depois.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  lerBackend,
  limparCacheBackend,
  type StorageLike,
} from './dataClient';
import { configurarAuditDeps, flushAuditQueue, logAudit, type AuditEvent } from './audit';
import { auth } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';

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

async function esperarPor(cond: () => boolean, rotulo = 'condição', timeoutMs = 1500): Promise<void> {
  const inicio = Date.now();
  while (!cond()) {
    if (Date.now() - inicio > timeoutMs) throw new Error(`timeout à espera: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

const GID = 'gab1';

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

function eventoSeed(over: Partial<AuditEvent> & { id: string }): AuditEvent {
  return { ts: 1000, uid: 'u1', email: 'u1@teste.pt', type: 'delete_cliente', detail: 'x', ...over };
}

let eventosFirestore: AuditEvent[] = [];
let erroFirestoreEm: string | null = null;

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  eventosFirestore = [];
  erroFirestoreEm = null;
  configurarAuditDeps({
    escreverFirestore: async (ev) => {
      if (erroFirestoreEm && ev.type === erroFirestoreEm) throw new Error('sem rede');
      eventosFirestore.push(ev);
    },
  });
  definirUtilizador(utilizador());
  saveToStorage('gabinete:activeId', GID);
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  configurarAuditDeps(null);
  definirUtilizador(null);
  store.clear();
});

describe('audit — backend d1', () => {
  it('logAudit crítico: fila local + POST /api/auditoria com 1 evento (sem uid/email no corpo)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/auditoria' && (init.method || 'GET') === 'POST') return respJson({ ok: true, aceites: 1 });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    logAudit('delete_cliente', 'Cliente X', { nif: '123456789' }, 'emp1');
    const fila = loadFromStorage<AuditEvent[]>('auditQueue', []);
    assert.equal(fila.length, 1);
    assert.equal(fila[0].uid, 'u1');
    assert.equal(fila[0].email, 'u1@teste.pt');
    await esperarPor(() => chamadas.some((c) => c.url === '/api/auditoria' && c.metodo === 'POST'), 'POST auditoria');
    assert.deepEqual(eventosFirestore, []);
    const post = chamadas.find((c) => c.url === '/api/auditoria' && c.metodo === 'POST')!;
    assert.equal(post.headers.Authorization, 'Bearer tok');
    const body = JSON.parse(post.body || '{}') as { eventos: Array<Record<string, unknown>> };
    assert.equal(body.eventos.length, 1);
    const ev = body.eventos[0];
    assert.equal(ev.type, 'delete_cliente');
    assert.equal(ev.detail, 'Cliente X');
    assert.equal(ev.empresaId, 'emp1');
    assert.deepEqual(ev.payload, { nif: '123456789' });
    assert.equal(typeof ev.id, 'string');
    assert.equal(typeof ev.ts, 'number');
    assert.equal('uid' in ev, false);
    assert.equal('email' in ev, false);
    assert.equal(chamadas[0].url, `/api/backend?gabinete=${GID}`);
  });

  it('logAudit não-crítico: fica só na fila local (nenhum POST, em d1 ou Firestore)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    logAudit('save_simulacao', 'irs', { a: 1 }, 'emp1');
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(chamadas.length, 0);
    assert.deepEqual(eventosFirestore, []);
    const fila = loadFromStorage<AuditEvent[]>('auditQueue', []);
    assert.equal(fila.length, 1);
    assert.equal(fila[0].type, 'save_simulacao');
  });

  it('sem sessão: guarda na fila com uid anon e não envia nada', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    definirUtilizador(null);
    logAudit('delete_cliente', 'x');
    await flushAuditQueue();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(chamadas.length, 0);
    const fila = loadFromStorage<AuditEvent[]>('auditQueue', []);
    assert.equal(fila.length, 1);
    assert.equal(fila[0].uid, 'anon');
  });

  it('flushAuditQueue em d1 envia lote de até 80 eventos num único POST e remove os aceites', async () => {
    const chamadas: Chamada[] = [];
    const seed: AuditEvent[] = [];
    for (let i = 0; i < 83; i++) seed.push(eventoSeed({ id: `u${i}`, type: `delete_${i}` }));
    seed.push(eventoSeed({ id: 'anon1', uid: 'anon', email: undefined, type: 'login' }));
    seed.push(eventoSeed({ id: 'anon2', uid: 'anon', email: undefined, type: 'login' }));
    seed.push(eventoSeed({ id: 'outro', uid: 'u2', email: 'u2@teste.pt', type: 'delete_x' }));
    saveToStorage('auditQueue', seed);
    let corpo: { eventos: Array<Record<string, unknown>> } | null = null;
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/auditoria' && (init.method || 'GET') === 'POST') {
          corpo = JSON.parse(init.body as string) as { eventos: Array<Record<string, unknown>> };
          return respJson({ ok: true, aceites: 80 });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await flushAuditQueue();
    assert.ok(corpo, 'fez POST');
    assert.equal(chamadas.filter((c) => c.url === '/api/auditoria').length, 1);
    assert.equal(corpo!.eventos.length, 80);
    // São os 80 mais recentes da fila (os 5 mais antigos ficam).
    assert.equal(corpo!.eventos[0].id, 'u5');
    assert.equal(corpo!.eventos[79].id, 'anon2');
    assert.ok(corpo!.eventos.every((e) => !('uid' in e) && !('email' in e)));
    const restante = loadFromStorage<AuditEvent[]>('auditQueue', []);
    assert.deepEqual(restante.map((e) => e.id), ['u0', 'u1', 'u2', 'u3', 'u4', 'outro']);
  });

  it('flushAuditQueue em d1: aceites parcial remove só os aceites; erro mantém a fila', async () => {
    const chamadas: Chamada[] = [];
    saveToStorage('auditQueue', [
      eventoSeed({ id: 'a' }), eventoSeed({ id: 'b' }), eventoSeed({ id: 'c' }),
    ]);
    let modo: 'parcial' | 'erro' = 'parcial';
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/auditoria' && (init.method || 'GET') === 'POST') {
          if (modo === 'erro') return respJson({ erro: 'falha_servidor' }, 500);
          return respJson({ ok: true, aceites: 1 });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await flushAuditQueue();
    assert.deepEqual(loadFromStorage<AuditEvent[]>('auditQueue', []).map((e) => e.id), ['b', 'c']);
    modo = 'erro';
    await flushAuditQueue();
    assert.deepEqual(loadFromStorage<AuditEvent[]>('auditQueue', []).map((e) => e.id), ['b', 'c']);
    assert.equal(eventosFirestore.length, 0);
  });
});

describe('audit — backend firestore (caminho inalterado)', () => {
  it('logAudit crítico com cache firestore escreve logo no Firestore (spy) e não chama /api/auditoria', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await lerBackend(GID), 'firestore');
    const antes = chamadas.length;
    logAudit('delete_cliente', 'Cliente X', { nif: '1' }, 'emp1');
    assert.equal(eventosFirestore.length, 1);
    assert.equal(eventosFirestore[0].uid, 'u1');
    assert.equal(eventosFirestore[0].email, 'u1@teste.pt');
    assert.equal(eventosFirestore[0].type, 'delete_cliente');
    assert.equal(eventosFirestore[0].empresaId, 'emp1');
    assert.equal(chamadas.length, antes);
    assert.equal(chamadas.some((c) => c.url === '/api/auditoria'), false);
  });

  it('logAudit crítico sem cache resolve por /api/backend (firestore) e depois escreve no Firestore', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    logAudit('delete_cliente', 'Y');
    await esperarPor(() => eventosFirestore.length === 1, 'escrita firestore');
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`]);
    assert.equal(chamadas.some((c) => c.url === '/api/auditoria'), false);
  });

  it('flushAuditQueue em firestore envia evento a evento (spy), converte anon e mantém os que falham', async () => {
    const chamadas: Chamada[] = [];
    saveToStorage('auditQueue', [
      eventoSeed({ id: 'a', type: 'ok_1' }),
      eventoSeed({ id: 'b', type: 'falha' }),
      eventoSeed({ id: 'c', uid: 'anon', email: undefined, type: 'ok_2' }),
      eventoSeed({ id: 'd', uid: 'u2', email: 'u2@teste.pt', type: 'ok_3' }),
    ]);
    erroFirestoreEm = 'falha';
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await flushAuditQueue();
    assert.deepEqual(eventosFirestore.map((e) => e.id), ['a', 'c']);
    const anon = eventosFirestore.find((e) => e.id === 'c')!;
    assert.equal(anon.uid, 'u1');
    assert.equal(anon.email, 'u1@teste.pt');
    assert.deepEqual(loadFromStorage<AuditEvent[]>('auditQueue', []).map((e) => e.id), ['b', 'd']);
    assert.equal(chamadas.some((c) => c.url === '/api/auditoria'), false);
    assert.deepEqual(chamadas.map((c) => c.url), [`/api/backend?gabinete=${GID}`]);
  });
});
