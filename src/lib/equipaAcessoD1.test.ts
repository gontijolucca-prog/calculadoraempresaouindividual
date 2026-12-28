// Testes do perfil técnico (equipaAcesso.ts): GET /api/perfil-tecnico + polling
// 30 s em d1; Firestore inalterado no outro caminho.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  lerBackend,
  limparCacheBackend,
  type StorageLike,
} from './dataClient';
import {
  configurarEquipaAcessoDeps,
  lerPerfilTecnico,
  subscreverPerfilTecnico,
  type EmployeeAccessProfile,
  type OpcoesPerfilTecnicoD1,
} from './equipaAcesso';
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

async function esperarPor(cond: () => boolean, rotulo = 'condição', timeoutMs = 1500): Promise<void> {
  const inicio = Date.now();
  while (!cond()) {
    if (Date.now() - inicio > timeoutMs) throw new Error(`timeout à espera: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

function criarTimers() {
  let seq = 0;
  const tarefas = new Map<number, { fn: () => void; ms: number }>();
  const opcoes: OpcoesPerfilTecnicoD1 = {
    agendar: (fn, ms) => { const id = ++seq; tarefas.set(id, { fn, ms }); return id; },
    cancelarAgendamento: (id) => { tarefas.delete(id as number); },
  };
  return {
    opcoes,
    pendentes: () => [...tarefas.values()],
    async disparar(): Promise<void> {
      const primeiro = [...tarefas.entries()][0];
      if (!primeiro) throw new Error('nenhum timer agendado');
      tarefas.delete(primeiro[0]);
      primeiro[1].fn();
      await new Promise((r) => setTimeout(r, 0));
    },
  };
}

const PERFIL_API = {
  credential_id: 'cred_1',
  gabinete_id: 'gab1',
  nome: 'Ana Técnica',
  email: 'ana@teste.pt',
  role: 'estagiaria',
  status: 'active',
  created_at: 1000,
  updated_at: 2000,
};

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  configurarEquipaAcessoDeps(null);
  saveToStorage('gabinete:activeId', 'gab1');
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  configurarEquipaAcessoDeps(null);
  store.clear();
});

describe('equipaAcesso — backend d1', () => {
  it('lerPerfilTecnico usa GET /api/perfil-tecnico e normaliza o perfil', async () => {
    const chamadas: Chamada[] = [];
    const contagem = { firestore: 0 };
    configurarEquipaAcessoDeps({
      lerPerfilFirestore: async () => { contagem.firestore++; return null; },
    });
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url === '/api/perfil-tecnico') return respJson({ perfil: PERFIL_API });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const perfil = await lerPerfilTecnico('uid_tecnico');
    assert.equal(contagem.firestore, 0);
    assert.equal(perfil?.credentialId, 'cred_1');
    assert.equal(perfil?.gabineteId, 'gab1');
    assert.equal(perfil?.nome, 'Ana Técnica');
    assert.equal(perfil?.email, 'ana@teste.pt');
    assert.equal(perfil?.role, 'estagiaria');
    assert.equal(perfil?.status, 'active');
    assert.equal(perfil?.createdAt, 1000);
    assert.equal(perfil?.updatedAt, 2000);
    const url = chamadas.find((c) => c.url === '/api/perfil-tecnico')!;
    assert.equal(url.metodo, 'GET');
    assert.equal(url.headers.Authorization, 'Bearer tok');
  });

  it('lerPerfilTecnico devolve null quando a API não devolve perfil válido', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url === '/api/perfil-tecnico') return respJson({});
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await lerPerfilTecnico('u1'), null);
  });

  it('subscreverPerfilTecnico em d1 faz polling de 30 s e só emite quando o perfil muda', async () => {
    const chamadas: Chamada[] = [];
    const timers = criarTimers();
    const recebidos: Array<EmployeeAccessProfile | null> = [];
    const erros: unknown[] = [];
    let estado: 'ok' | 'mudou' | '403' | 'rede' = 'ok';
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url === '/api/perfil-tecnico') {
          if (estado === 'rede') throw new TypeError('fetch failed');
          if (estado === '403') return respJson({ erro: 'sem_permissao' }, 403);
          const perfil = estado === 'mudou' ? { ...PERFIL_API, email: 'nova@teste.pt', updated_at: 3000 } : PERFIL_API;
          return respJson({ perfil });
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = subscreverPerfilTecnico('u1', (p) => recebidos.push(p), (e) => erros.push(e), timers.opcoes);
    await esperarPor(() => recebidos.length === 1, 'primeira leitura');
    assert.equal(recebidos[0]?.email, 'ana@teste.pt');
    assert.equal(timers.pendentes().length, 1);
    assert.equal(timers.pendentes()[0].ms, 30000);

    // Mesmo perfil: novo GET mas sem onData.
    await timers.disparar();
    await esperarPor(() => chamadas.filter((c) => c.url === '/api/perfil-tecnico').length === 2, '2.º GET');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(recebidos.length, 1);
    assert.equal(timers.pendentes().length, 1);

    // Perfil mudou: emite.
    estado = 'mudou';
    await timers.disparar();
    await esperarPor(() => recebidos.length === 2, 'perfil alterado');
    assert.equal(recebidos[1]?.email, 'nova@teste.pt');
    assert.equal(recebidos[1]?.updatedAt, 3000);
    assert.equal(timers.pendentes()[0].ms, 30000);

    // Erro de rede: mantém polling e não chama onError.
    estado = 'rede';
    await timers.disparar();
    await esperarPor(() => chamadas.filter((c) => c.url === '/api/perfil-tecnico').length === 4, 'falha de rede');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(erros.length, 0);
    assert.equal(recebidos.length, 2);
    assert.equal(timers.pendentes().length, 1);

    // 403: avisa e pára o polling.
    estado = '403';
    await timers.disparar();
    await esperarPor(() => erros.length === 1, 'erro 403');
    assert.equal(erros.length, 1);
    assert.equal(timers.pendentes().length, 0);
    parar();
    assert.equal(timers.pendentes().length, 0);
  });

  it('cancelar a subscrição D1 pára o polling', async () => {
    const chamadas: Chamada[] = [];
    const timers = criarTimers();
    const recebidos: Array<EmployeeAccessProfile | null> = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url === '/api/perfil-tecnico') return respJson({ perfil: PERFIL_API });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = subscreverPerfilTecnico('u1', (p) => recebidos.push(p), undefined, timers.opcoes);
    await esperarPor(() => recebidos.length === 1, 'primeira leitura');
    assert.equal(timers.pendentes().length, 1);
    parar();
    assert.equal(timers.pendentes().length, 0);
  });
});

describe('equipaAcesso — backend firestore (caminho inalterado)', () => {
  it('lerPerfilTecnico usa o Firestore e não chama /api/perfil-tecnico', async () => {
    const chamadas: Chamada[] = [];
    const perfilFirestore: EmployeeAccessProfile = {
      credentialId: 'cred_fs', gabineteId: 'gab1', nome: 'FS', email: 'fs@teste.pt',
      role: 'contabilista', status: 'active', createdAt: 1, updatedAt: 2,
    };
    const recebidos: string[] = [];
    configurarEquipaAcessoDeps({
      lerPerfilFirestore: async (uid) => { recebidos.push(uid); return perfilFirestore; },
    });
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'firestore' });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const perfil = await lerPerfilTecnico('uid_fs');
    assert.equal(perfil?.credentialId, 'cred_fs');
    assert.deepEqual(recebidos, ['uid_fs']);
    assert.equal(chamadas.some((c) => c.url === '/api/perfil-tecnico'), false);
  });

  it('subscreverPerfilTecnico usa o listener Firestore (spy) e devolve o unsubscribe', async () => {
    const chamadas: Chamada[] = [];
    const registo: { uid: string | null; limpou: number } = { uid: null, limpou: 0 };
    configurarEquipaAcessoDeps({
      subscreverPerfilFirestore: (uid) => { registo.uid = uid; return () => { registo.limpou++; }; },
    });
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'firestore' });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await lerBackend('gab1'), 'firestore');
    const antes = chamadas.length;
    const parar = subscreverPerfilTecnico('uid_fs', () => {});
    assert.equal(registo.uid, 'uid_fs');
    assert.equal(chamadas.length, antes);
    parar();
    assert.equal(registo.limpou, 1);
    assert.equal(chamadas.some((c) => c.url === '/api/perfil-tecnico'), false);
  });

  it('sem gabinete ativo usa o Firestore sem consultar o backend', async () => {
    const chamadas: Chamada[] = [];
    const recebidos: string[] = [];
    configurarEquipaAcessoDeps({
      lerPerfilFirestore: async (uid) => { recebidos.push(uid); return null; },
      subscreverPerfilFirestore: (uid) => { recebidos.push(`sub:${uid}`); return () => {}; },
    });
    configurarDataClient({
      fetch: fetchFalso(() => respJson({}, 500), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    clearStorage('gabinete:activeId');
    assert.equal(await lerPerfilTecnico('u9'), null);
    const parar = subscreverPerfilTecnico('u9', () => {});
    parar();
    assert.deepEqual(recebidos, ['u9', 'sub:u9']);
    assert.equal(chamadas.length, 0);
  });
});
