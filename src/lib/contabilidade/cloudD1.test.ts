// Testes do observador de contabilidade: backend D1 (GET inicial + polling por
// rev) e caminho Firestore inalterado. Imports primeiro; shims depois.
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient,
  limparCacheBackend,
  lerBackend,
  type StorageLike,
} from '../dataClient';
import {
  configurarContabilidadeDeps,
  observarContabilidadeRemota,
  type ContabilidadeDeps,
  type ObservadorContabilidade,
  type OpcoesObservadorD1,
} from './cloud';
import { auth } from '../firebase';
import { clearStorage, saveToStorage } from '../storage';
import type { ContabilidadeEmpresa } from './tipos';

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

async function esperarPor(cond: () => boolean, rotulo = 'condição', timeoutMs = 1500): Promise<void> {
  const inicio = Date.now();
  while (!cond()) {
    if (Date.now() - inicio > timeoutMs) throw new Error(`timeout à espera: ${rotulo}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

interface EstadoRecebido {
  contab: ContabilidadeEmpresa | null;
  fromCache: boolean;
}

function criarObservador() {
  const estados: EstadoRecebido[] = [];
  const erros: string[] = [];
  const observador: ObservadorContabilidade = {
    onEstado: (contab, info) => { estados.push({ contab, fromCache: info.fromCache }); },
    onErro: (codigo) => { erros.push(codigo); },
  };
  return { observador, estados, erros };
}

function criarAmbiente(opts: { visivel?: boolean } = {}) {
  let seq = 0;
  let visivel = opts.visivel !== false;
  let cbVis: (() => void) | null = null;
  const tarefas = new Map<number, { fn: () => void; ms: number }>();
  const opcoes: OpcoesObservadorD1 = {
    agendar: (fn, ms) => { const id = ++seq; tarefas.set(id, { fn, ms }); return id; },
    cancelarAgendamento: (id) => { tarefas.delete(id as number); },
    visivel: () => visivel,
    aoMudarVisibilidade: (cb) => { cbVis = cb; return () => { cbVis = null; }; },
  };
  const pendentes = () => [...tarefas.values()];
  return {
    opcoes,
    pendentes,
    atrasoUnico(): number | null {
      const p = pendentes();
      return p.length === 1 ? p[0].ms : null;
    },
    async disparar(): Promise<void> {
      const primeiro = [...tarefas.entries()].sort((a, b) => a[0] - b[0])[0];
      if (!primeiro) throw new Error('nenhum timer agendado');
      tarefas.delete(primeiro[0]);
      primeiro[1].fn();
      await new Promise((r) => setTimeout(r, 0));
    },
    mudarVisibilidade(novo: boolean): void {
      visivel = novo;
      cbVis?.();
    },
    temCallbackVisibilidade(): boolean { return cbVis !== null; },
  };
}

const CONFIG_BASE = {
  versao: 2,
  empresaId: 'emp1',
  exercicio: { ano: 2026 },
  taxonomia: {},
  contas: [],
  diarios: [],
  saldosAbertura: {},
  configSaft: {},
  atualizadoEm: 100,
};

function lanc(id: string, criadoEm: number, extra: Record<string, unknown> = {}) {
  return { id, transactionId: `T-${id}`, dataDocumento: '2026-01-10', descricao: `Lanc ${id}`, linhas: [], criadoEm, ...extra };
}

function respostaCompleta(over: Record<string, unknown> = {}) {
  return {
    config: CONFIG_BASE,
    lancamentos: [{ id: 'l1', data: lanc('l1', 10, { _uid: 'u1' }) }],
    auditoria: [{ id: 'a1', em: 11, tipo: 'publicar_lancamento', _uid: 'u1' }],
    fechos: { '2026-01': { chave: '2026-01', fechadoEm: 12, fechadoPor: 'ana', _uid: 'u1' } },
    rev: 5,
    reset: 0,
    ...over,
  };
}

beforeEach(() => {
  store.clear();
  configurarDataClient(null);
  limparCacheBackend();
  configurarContabilidadeDeps(null);
  definirUtilizador({
    uid: 'u1',
    email: 'u1@teste.pt',
    getIdToken: async () => 'tok',
    _startProactiveRefresh: () => {},
    _stopProactiveRefresh: () => {},
  });
  saveToStorage('gabinete:activeId', 'gab1');
});

afterEach(() => {
  configurarDataClient(null);
  limparCacheBackend();
  configurarContabilidadeDeps(null);
  definirUtilizador(null);
  store.clear();
});

describe('observarContabilidadeRemota — backend d1', () => {
  it('GET inicial (sem desde) emite estado completo com fromCache:false', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) return respJson(respostaCompleta());
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.estados.length === 1, 'primeiro estado');
    const { contab, fromCache } = obs.estados[0];
    assert.equal(fromCache, false);
    assert.ok(contab);
    assert.equal(contab!.empresaId, 'emp1');
    assert.equal(contab!.lancamentos.length, 1);
    assert.equal(contab!.lancamentos[0].id, 'l1');
    assert.equal('_uid' in (contab!.lancamentos[0] as unknown as Record<string, unknown>), false);
    assert.equal(contab!.auditoria.length, 1);
    assert.equal(contab!.auditoria[0].id, 'a1');
    assert.equal('_uid' in (contab!.auditoria[0] as unknown as Record<string, unknown>), false);
    assert.deepEqual(contab!.periodosFechados['2026-01'], { fechadoEm: 12, fechadoPor: 'ana' });
    assert.equal(contab!.atualizadoEm, 100);
    assert.equal(obs.erros.length, 0);

    const contabCalls = chamadas.filter((c) => c.url.startsWith('/api/contabilidade'));
    assert.equal(contabCalls.length, 1);
    assert.equal(contabCalls[0].url, '/api/contabilidade?gabinete=gab1&empresa=emp1');
    assert.equal(contabCalls[0].headers.Authorization, 'Bearer tok');
    assert.equal(amb.atrasoUnico(), 5000);
    parar();
  });

  it('polling incremental: 5 s visível / 30 s escondido, envia desde=rev e funde só o que mudou', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    const respostas = [
      respostaCompleta(),
      {
        config: { ...CONFIG_BASE, atualizadoEm: 200 },
        lancamentos: [{ id: 'l2', data: lanc('l2', 20) }],
        auditoria: [],
        fechos: {},
        rev: 6,
        reset: 0,
      },
      // Delta sem alterações (mesma config/rev, listas vazias).
      {
        config: { ...CONFIG_BASE, atualizadoEm: 200 },
        lancamentos: [],
        auditoria: [],
        fechos: {},
        rev: 6,
        reset: 0,
      },
    ];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) return respJson(respostas.shift() ?? {});
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.estados.length === 1, 'inicial');
    assert.equal(amb.atrasoUnico(), 5000);

    await amb.disparar();
    await esperarPor(() => obs.estados.length === 2, 'delta');
    const urls = chamadas.filter((c) => c.url.startsWith('/api/contabilidade')).map((c) => c.url);
    assert.deepEqual(urls, [
      '/api/contabilidade?gabinete=gab1&empresa=emp1',
      '/api/contabilidade?gabinete=gab1&empresa=emp1&desde=5',
    ]);
    const segundo = obs.estados[1];
    assert.equal(segundo.fromCache, false);
    assert.deepEqual(segundo.contab!.lancamentos.map((l) => l.id).sort(), ['l1', 'l2']);
    assert.equal(segundo.contab!.auditoria.length, 1);
    assert.equal(segundo.contab!.atualizadoEm, 200);
    assert.equal(amb.atrasoUnico(), 5000);

    // Aba escondida: o próximo agendamento passa a 30 s (e o poll não reemite sem mudanças).
    amb.mudarVisibilidade(false);
    assert.equal(amb.atrasoUnico(), 30000);
    await amb.disparar();
    await esperarPor(() => chamadas.filter((c) => c.url.startsWith('/api/contabilidade')).length === 3, 'terceiro poll');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(obs.estados.length, 2);
    const urls2 = chamadas.filter((c) => c.url.startsWith('/api/contabilidade')).map((c) => c.url);
    assert.equal(urls2[2], '/api/contabilidade?gabinete=gab1&empresa=emp1&desde=6');
    assert.equal(amb.atrasoUnico(), 30000);

    // Volta a ficar visível → 5 s.
    amb.mudarVisibilidade(true);
    assert.equal(amb.atrasoUnico(), 5000);
    parar();
    assert.equal(amb.pendentes().length, 0);
    assert.equal(amb.temCallbackVisibilidade(), false);
  });

  it('reset na resposta incremental força GET completo e substitui o estado', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    const respostas = [
      respostaCompleta(),
      { config: CONFIG_BASE, lancamentos: [], auditoria: [], fechos: {}, rev: 9, reset: true },
      {
        config: { ...CONFIG_BASE, atualizadoEm: 300 },
        lancamentos: [{ id: 'l9', data: lanc('l9', 99) }],
        auditoria: [],
        fechos: {},
        rev: 9,
        reset: 0,
      },
    ];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) return respJson(respostas.shift() ?? {});
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.estados.length === 1, 'inicial');
    await amb.disparar();
    await esperarPor(() => obs.estados.length === 2, 'pós-reset');
    const urls = chamadas.filter((c) => c.url.startsWith('/api/contabilidade')).map((c) => c.url);
    assert.deepEqual(urls, [
      '/api/contabilidade?gabinete=gab1&empresa=emp1',
      '/api/contabilidade?gabinete=gab1&empresa=emp1&desde=5',
      '/api/contabilidade?gabinete=gab1&empresa=emp1',
    ]);
    const estado = obs.estados[1];
    assert.equal(estado.fromCache, false);
    assert.deepEqual(estado.contab!.lancamentos.map((l) => l.id), ['l9']);
    assert.equal(estado.contab!.auditoria.length, 0);
    assert.deepEqual(estado.contab!.periodosFechados, {});
    assert.equal(estado.contab!.atualizadoEm, 300);
    assert.equal(amb.atrasoUnico(), 5000);
    parar();
  });

  it('erro de rede depois de ter dados: reemite cópia com fromCache:true, faz backoff e recupera', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    let modo: 'ok' | 'rede' | 'deltaIgual' = 'ok';
    const deltaIgual = {
      config: CONFIG_BASE,
      lancamentos: [],
      auditoria: [],
      fechos: {},
      rev: 5,
      reset: 0,
    };
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) {
          if (modo === 'rede') throw new TypeError('fetch failed');
          if (modo === 'deltaIgual') return respJson(deltaIgual);
          return respJson(respostaCompleta());
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.estados.length === 1, 'inicial');
    assert.equal(obs.estados[0].fromCache, false);

    modo = 'rede';
    await amb.disparar();
    await esperarPor(() => obs.estados.length === 2, 'cópia local');
    assert.equal(obs.estados[1].fromCache, true);
    assert.equal(obs.estados[1].contab!.lancamentos.length, 1);
    assert.equal(obs.erros.length, 0);
    assert.equal(amb.atrasoUnico(), 2000);

    // Falha repetida: não reemite outra vez nem chama onErro.
    await amb.disparar();
    await esperarPor(() => chamadas.filter((c) => c.url.startsWith('/api/contabilidade')).length === 3, '2.ª falha');
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(obs.estados.length, 2);
    assert.equal(amb.atrasoUnico(), 4000);

    // Recupera com resposta igual: emite fromCache:false para limpar o aviso.
    modo = 'deltaIgual';
    await amb.disparar();
    await esperarPor(() => obs.estados.length === 3, 'recuperação');
    assert.equal(obs.estados[2].fromCache, false);
    assert.equal(amb.atrasoUnico(), 5000);
    parar();
  });

  it('erro de rede inicial chama onErro(erro) uma vez e continua a tentar', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    let falhar = true;
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) {
          if (falhar) throw new TypeError('fetch failed');
          return respJson(respostaCompleta());
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.erros.length === 1, 'erro inicial');
    assert.deepEqual(obs.erros, ['erro']);
    assert.equal(obs.estados.length, 0);
    assert.equal(amb.atrasoUnico(), 2000);

    falhar = false;
    await amb.disparar();
    await esperarPor(() => obs.estados.length === 1, 'recuperação');
    assert.equal(obs.estados[0].fromCache, false);
    assert.deepEqual(obs.erros, ['erro']);
    assert.equal(amb.atrasoUnico(), 5000);
    parar();
  });

  it('403 para e avisa sem_permissao (sem voltar a agendar)', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) return respJson({ erro: 'sem_permissao' }, 403);
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.erros.length === 1, 'erro');
    assert.deepEqual(obs.erros, ['sem_permissao']);
    assert.equal(obs.estados.length, 0);
    assert.equal(amb.pendentes().length, 0);
    assert.equal(amb.temCallbackVisibilidade(), false);
    parar();
  });

  it('401 (sessão caducada) repete com token novo, depois para com sem_sessao', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    const tokens: boolean[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) return respJson({ erro: 'sessao_invalida' }, 401);
        return respJson({}, 404);
      }, chamadas),
      obterToken: async (forca) => { tokens.push(forca); return forca ? 'tok-novo' : 'tok-velho'; },
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.erros.length === 1, 'erro');
    assert.deepEqual(obs.erros, ['sem_sessao']);
    const contabCalls = chamadas.filter((c) => c.url.startsWith('/api/contabilidade'));
    assert.equal(contabCalls.length, 2);
    assert.deepEqual(tokens, [false, true]);
    assert.equal(amb.pendentes().length, 0);
    parar();
  });

  it('config inexistente emite onEstado(null) com fromCache:false', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'd1' });
        if (url.startsWith('/api/contabilidade')) {
          return respJson({ config: null, lancamentos: [], auditoria: [], fechos: {}, rev: 0, reset: 0 });
        }
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => obs.estados.length === 1, 'estado nulo');
    assert.equal(obs.estados[0].contab, null);
    assert.equal(obs.estados[0].fromCache, false);
    parar();
  });

  it('sem sessão avisa sem_sessao sem consultar o backend', () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    configurarDataClient({
      fetch: fetchFalso(() => respJson({}), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    definirUtilizador(null);
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    assert.deepEqual(obs.erros, ['sem_sessao']);
    assert.equal(chamadas.length, 0);
    parar();
  });
});

describe('observarContabilidadeRemota — backend firestore (caminho inalterado)', () => {
  it('com flag firestore usa os listeners Firestore e nunca chama GET /api/contabilidade', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    const registo: { chamadas: Array<{ empresaId: string; gid: string; observador: ObservadorContabilidade }>; parou: number } = {
      chamadas: [],
      parou: 0,
    };
    const deps: Partial<ContabilidadeDeps> = {
      abrirFirestore: (empresaId, gid, observador) => {
        registo.chamadas.push({ empresaId, gid, observador });
        return () => { registo.parou++; };
      },
    };
    configurarContabilidadeDeps(deps);
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url.startsWith('/api/backend')) return respJson({ backend: 'firestore' });
        return respJson({}, 404);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    await esperarPor(() => registo.chamadas.length === 1, 'listener Firestore');
    assert.equal(registo.chamadas[0].empresaId, 'emp1');
    assert.equal(registo.chamadas[0].gid, 'gab1');
    assert.equal(registo.chamadas[0].observador, obs.observador);
    assert.deepEqual(chamadas.map((c) => c.url), ['/api/backend?gabinete=gab1']);
    assert.equal(amb.pendentes().length, 0);
    parar();
    assert.equal(registo.parou, 1);
  });

  it('com cache de sessão em firestore arranca os listeners sem pedir /api/backend', async () => {
    const chamadas: Chamada[] = [];
    const amb = criarAmbiente();
    const obs = criarObservador();
    const registo = { chamadas: 0, parou: 0 };
    configurarContabilidadeDeps({
      abrirFirestore: () => { registo.chamadas++; return () => { registo.parou++; }; },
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
    const parar = observarContabilidadeRemota('emp1', obs.observador, amb.opcoes);
    assert.equal(registo.chamadas, 1);
    assert.equal(chamadas.length, antes);
    parar();
    assert.equal(registo.parou, 1);
  });
});
