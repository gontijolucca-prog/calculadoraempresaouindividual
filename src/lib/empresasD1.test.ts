// Testes do registry de empresas com backend D1 vs Firestore (F4b).
// Imports primeiro (o firebase.ts avalia sem window); shims só depois.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  lerBackend,
  limparCacheBackend,
  type StorageLike,
} from './dataClient';
import {
  configurarEmpresasDeps,
  loadEmpresasFromFirestore,
  saveEmpresasToFirestore,
  subscribeEmpresasLive,
  syncEmpresasFromFirestore,
  listEmpresas,
  saveEmpresas,
  getEmpresa,
  getEmpresasStamp,
  newId,
  type EmpresaRecord,
  type EmpresasDeps,
} from './empresas';
import { auth } from './firebase';
import { saveToStorage } from './storage';
import type { EventoEmpresasSync } from './syncEngine';

// ── Shim mínimo de browser (localStorage) ──────────────────────────────────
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

function utilizador(uid = 'u1'): Record<string, unknown> {
  return {
    uid,
    email: `${uid}@teste.pt`,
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

function mkEmp(partial: Partial<EmpresaRecord> = {}): EmpresaRecord {
  return {
    id: newId(),
    nome: 'Empresa Teste',
    nif: '',
    createdAt: 1,
    updatedAt: 1,
    profile: { nomeCliente: 'Empresa Teste' } as never,
    ...partial,
  };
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

function spies(): { deps: Partial<EmpresasDeps>; contagem: { ler: number; gravar: number; assinar: number; feed: number } } {
  const contagem = { ler: 0, gravar: 0, assinar: 0, feed: 0 };
  return {
    contagem,
    deps: {
      lerFirestore: async () => { contagem.ler++; return null; },
      gravarFirestore: async () => { contagem.gravar++; },
      assinarFirestore: () => { contagem.assinar++; return () => {}; },
      assinarEmpresasFeed: () => { contagem.feed++; return () => {}; },
    },
  };
}

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  configurarEmpresasDeps(null);
  definirUtilizador(utilizador('u1'));
  saveToStorage('gabinete:activeId', 'g1');
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  configurarEmpresasDeps(null);
  definirUtilizador(null);
  store.clear();
});

describe('empresas — backend d1', () => {
  it('loadEmpresasFromFirestore usa GET /api/empresas?gabinete= (e não o Firestore)', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarEmpresasDeps(s.deps);
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url === '/api/empresas?gabinete=g1') {
          return respJson({ list: [{ id: 'e1', nome: 'Empresa 1', nif: '500000001' }], updatedAt: 500 });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const r = await loadEmpresasFromFirestore(undefined);
    assert.equal(r?.updatedAt, 500);
    assert.deepEqual(r?.list.map((e) => e.id), ['e1']);
    assert.equal(s.contagem.ler, 0);
    assert.deepEqual(chamadas.map((c) => c.url), ['/api/backend?gabinete=g1', '/api/empresas?gabinete=g1']);
    assert.equal(chamadas[1].metodo, 'GET');
    assert.equal(chamadas[1].headers.Authorization, 'Bearer tok');
  });

  it('loadEmpresasFromFirestore devolve null em erro do servidor D1', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarEmpresasDeps(s.deps);
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url.startsWith('/api/empresas')) return respJson({ erro: 'falha_servidor' }, 500);
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await loadEmpresasFromFirestore(undefined), null);
    assert.equal(s.contagem.ler, 0);
  });

  it('saveEmpresasToFirestore envia POST /api/empresas sem saftXml e com stamp', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarEmpresasDeps(s.deps);
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url === '/api/empresas' && (init.method || 'GET') === 'POST') return respJson({ ok: true, updatedAt: 777 });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await saveEmpresasToFirestore(undefined, [
      mkEmp({ id: 'a', nif: '500000001', saftXml: '<xml>grande</xml>' }),
      mkEmp({ id: 'b', nif: '500000002' }),
    ], 777);
    const post = chamadas.find((c) => c.url === '/api/empresas');
    assert.ok(post, 'POST /api/empresas chamado');
    assert.equal(post!.metodo, 'POST');
    const body = JSON.parse(post!.body || '{}') as { gabineteId: string; list: Array<Record<string, unknown>>; stamp: number };
    assert.equal(body.gabineteId, 'g1');
    assert.equal(body.stamp, 777);
    assert.deepEqual(body.list.map((e) => e.id), ['a', 'b']);
    assert.equal('saftXml' in body.list[0], false);
    assert.equal(s.contagem.gravar, 0);
  });

  it('saveEmpresasToFirestore propaga erro D1 (a outbox/UI decide)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url === '/api/empresas') return respJson({ erro: 'falha_servidor' }, 500);
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await assert.rejects(() => saveEmpresasToFirestore(undefined, [mkEmp({ id: 'a' })], 10));
    assert.equal(chamadas.filter((c) => c.url === '/api/empresas').length, 1);
  });

  it('syncEmpresasFromFirestore: remoto mais recente vence e preserva saftXml local', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarEmpresasDeps(s.deps);
    saveEmpresas([mkEmp({ id: 'empL', nif: '500000001', nome: 'Local', saftXml: '<xml-local/>' })]);
    const localStamp = getEmpresasStamp();
    const remoteStamp = localStamp + 500;
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url.startsWith('/api/empresas?') && url.includes('gabinete=g1')) {
          return respJson({
            list: [{ id: 'empL', nome: 'Remota', nif: '500000001', createdAt: 1, updatedAt: 2, profile: {} }],
            updatedAt: remoteStamp,
          });
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const out = await syncEmpresasFromFirestore(undefined);
    assert.equal(out.length, 1);
    assert.equal(out[0].nome, 'Remota');
    assert.equal(getEmpresa('empL')?.nome, 'Remota');
    assert.equal(getEmpresa('empL')?.saftXml, '<xml-local/>');
    assert.equal(getEmpresasStamp(), remoteStamp);
    assert.equal(s.contagem.ler, 0);
    assert.equal(s.contagem.gravar, 0);
    assert.equal(chamadas.some((c) => c.url === '/api/empresas' && c.metodo === 'POST'), false);
  });

  it('syncEmpresasFromFirestore: local mais recente empurra por POST /api/empresas', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    configurarEmpresasDeps(s.deps);
    saveEmpresas([mkEmp({ id: 'empA', nif: '500000001', nome: 'A' })]);
    const localStamp = getEmpresasStamp();
    saveEmpresas([...listEmpresas(), mkEmp({ id: 'empNova', nif: '', nome: 'Nova', saftXml: '<xml/>' })]);
    const stampNovo = getEmpresasStamp();
    assert.ok(stampNovo > localStamp);
    configurarDataClient({
      fetch: dadosFalsos('d1', (url, init) => {
        if (url.startsWith('/api/empresas?') && url.includes('gabinete=g1')) {
          return respJson({
            list: [{ id: 'empA', nome: 'A', nif: '500000001', createdAt: 1, updatedAt: 2, profile: {} }],
            updatedAt: localStamp,
          });
        }
        if (url === '/api/empresas' && (init.method || 'GET') === 'POST') return respJson({ ok: true, updatedAt: stampNovo });
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const out = await syncEmpresasFromFirestore(undefined);
    assert.deepEqual(out.map((e) => e.id).sort(), ['empA', 'empNova']);
    const post = chamadas.find((c) => c.url === '/api/empresas' && c.metodo === 'POST');
    assert.ok(post, 'empurrou a lista local');
    const body = JSON.parse(post!.body || '{}') as { list: Array<Record<string, unknown>>; stamp: number };
    assert.equal(body.stamp, stampNovo);
    assert.ok(body.list.some((e) => e.id === 'empNova'));
    assert.ok(body.list.every((e) => !('saftXml' in e)));
    assert.equal(s.contagem.ler, 0);
    assert.equal(s.contagem.gravar, 0);
  });

  it('subscribeEmpresasLive em d1: feed change_log relê /api/empresas e adota (LWW + saftXml)', async () => {
    const chamadas: Chamada[] = [];
    let feedCb: ((ev: EventoEmpresasSync) => void) | null = null;
    let feedRemovido = false;
    const s = spies();
    configurarEmpresasDeps({
      ...s.deps,
      assinarEmpresasFeed: (cb) => {
        s.contagem.feed++;
        feedCb = cb;
        return () => { feedRemovido = true; };
      },
    });
    saveEmpresas([mkEmp({ id: 'a', nif: '500000001', nome: 'Local', saftXml: '<xml-a/>' })]);
    const stampLocal = getEmpresasStamp();
    let remoto = {
      list: [{ id: 'a', nome: 'Remoto', nif: '500000001', createdAt: 1, updatedAt: 2, profile: {} }],
      updatedAt: stampLocal + 100,
    };
    let respostas = 0;
    configurarDataClient({
      fetch: dadosFalsos('d1', (url) => {
        if (url === '/api/empresas?gabinete=g1') {
          respostas++;
          return respJson(remoto);
        }
        return null;
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const recebidas: EmpresaRecord[][] = [];
    const parar = subscribeEmpresasLive(undefined, (list) => recebidas.push(list));
    await esperarPor(() => feedCb !== null, 'subscrição do feed');
    assert.equal(s.contagem.feed, 1);
    assert.equal(s.contagem.assinar, 0);
    assert.equal(s.contagem.ler, 0);

    feedCb!({ seq: 9, updatedAt: 9 });
    await esperarPor(() => recebidas.length === 1, 'adoção do remoto');
    assert.equal(respostas, 1);
    assert.equal(recebidas[0][0].nome, 'Remoto');
    assert.equal(recebidas[0][0].saftXml, '<xml-a/>');
    assert.equal(getEmpresa('a')?.nome, 'Remoto');
    assert.equal(getEmpresa('a')?.saftXml, '<xml-a/>');
    assert.equal(getEmpresasStamp(), stampLocal + 100);

    // Eco com o mesmo stamp: não volta a adotar nem chama onRemote.
    feedCb!({ seq: 10, updatedAt: 10 });
    await esperarPor(() => respostas === 2, 'segunda leitura');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(recebidas.length, 1);
    assert.equal(respostas, 2);

    // Edição local posterior é mais recente que o remoto: feed antigo não a apaga.
    saveEmpresas([...listEmpresas(), mkEmp({ id: 'b', nif: '', nome: 'Nova local' })]);
    const stampEditado = getEmpresasStamp();
    assert.ok(stampEditado > stampLocal + 100);
    feedCb!({ seq: 11, updatedAt: 11 });
    await esperarPor(() => respostas === 3, 'terceira leitura');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(recebidas.length, 1);
    assert.equal(getEmpresa('b')?.nome, 'Nova local');
    assert.equal(getEmpresa('a')?.nome, 'Remoto');
    assert.equal(getEmpresasStamp(), stampEditado);

    // Remoto volta a ser mais recente que o local → adota.
    remoto = {
      list: [{ id: 'a', nome: 'Remoto 2', nif: '500000001', createdAt: 1, updatedAt: 3, profile: {} }],
      updatedAt: stampEditado + 50,
    };
    feedCb!({ seq: 12, updatedAt: 12 });
    await esperarPor(() => recebidas.length === 2, 'adoção final');
    assert.equal(getEmpresa('a')?.nome, 'Remoto 2');
    assert.equal(getEmpresasStamp(), stampEditado + 50);

    parar();
    assert.equal(feedRemovido, true);
    const antes = respostas;
    feedCb!({ seq: 13, updatedAt: 13 });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(respostas, antes);
  });
});

describe('empresas — backend firestore (caminho inalterado)', () => {
  it('load/save usam o Firestore e nunca chamam as rotas D1 /api/empresas', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    const estado: { guardado: { officeId: string; list: EmpresaRecord[]; updatedAt: number } | null } = { guardado: null };
    configurarEmpresasDeps({
      lerFirestore: async (officeId) => {
        s.contagem.ler++;
        return { list: [mkEmp({ id: 'f1', nome: 'Do Firestore', nif: '500000001' })], updatedAt: 42 + officeId.length };
      },
      gravarFirestore: async (officeId, cloudList, updatedAt) => {
        s.contagem.gravar++;
        estado.guardado = { officeId, list: cloudList, updatedAt };
      },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const r = await loadEmpresasFromFirestore(undefined);
    assert.equal(r?.updatedAt, 44);
    assert.equal(r?.list[0].nome, 'Do Firestore');
    assert.equal(s.contagem.ler, 1);
    await saveEmpresasToFirestore(undefined, [mkEmp({ id: 'x', nif: '500000002', saftXml: '<xml/>' })], 99);
    assert.equal(s.contagem.gravar, 1);
    const guardado = estado.guardado;
    assert.ok(guardado);
    assert.equal(guardado.officeId, 'g1');
    assert.equal(guardado.updatedAt, 99);
    assert.equal('saftXml' in guardado.list[0], false);
    // Só o interruptor foi consultado por HTTP (uma vez, com cache de sessão); nenhuma rota D1 de empresas.
    assert.deepEqual(chamadas.map((c) => c.url), ['/api/backend?gabinete=g1']);
  });

  it('subscribeEmpresasLive com flag firestore abre o listener Firestore e não usa o feed D1', async () => {
    const chamadas: Chamada[] = [];
    const s = spies();
    let officeRecebido = '';
    let limpou = false;
    configurarEmpresasDeps({
      assinarFirestore: (officeId) => {
        s.contagem.assinar++;
        officeRecebido = officeId;
        return () => { limpou = true; };
      },
      assinarEmpresasFeed: () => { s.contagem.feed++; return () => {}; },
    });
    configurarDataClient({
      fetch: dadosFalsos('firestore', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await lerBackend('g1'), 'firestore');
    const parar = subscribeEmpresasLive(undefined, () => {});
    assert.equal(s.contagem.assinar, 1);
    assert.equal(s.contagem.feed, 0);
    assert.equal(officeRecebido, 'g1');
    parar();
    assert.equal(limpou, true);
    assert.equal(chamadas.some((c) => c.url.startsWith('/api/empresas')), false);
  });

  it('sem sessão ou em gabinete partilhado não consulta backend nenhum', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: dadosFalsos('d1', () => null, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    definirUtilizador(null);
    assert.equal(await loadEmpresasFromFirestore(undefined), null);
    await saveEmpresasToFirestore(undefined, [mkEmp({ id: 'a' })], 1);
    const parar = subscribeEmpresasLive(undefined, () => {});
    parar();
    assert.equal(chamadas.length, 0);
  });
});
