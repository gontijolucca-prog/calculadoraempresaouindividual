import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  configurarDataClient, apiGet, apiPost, apiPut, apiDelete, DataError, token,
  lerBackend, backendEmCache, backendEhD1, limparCacheBackend,
  limparPayloadD1, prepararPayloadD1, obterSnapshot, enviarOps, listarGabinetes,
  obterGabineteApi, acaoGabinete, obterSettingApi, guardarSettingApi,
  obterEmpresasApi, guardarEmpresasApi, obterContabilidadeApi, pedirAcaoContabilidadeApi,
  obterPerfilTecnicoApi, enviarEventosAuditoriaApi, listarEventosAuditoriaApi,
  enviarEventoAuthApi, obterPropostaPublicaApi, publicarPropostaApi, revogarPropostaApi,
  CHAVE_CACHE_BACKEND_PREFIX,
} from './dataClient';

function fakeSession() {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (k: string) => mapa.get(k) ?? null,
    setItem: (k: string, v: string) => { mapa.set(k, v); },
    removeItem: (k: string) => { mapa.delete(k); },
    key: (i: number) => [...mapa.keys()][i] ?? null,
    get length() { return mapa.size; },
  };
}

function respJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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
    chamadas.push({ url, metodo: String(init?.method || 'GET'), headers: { ...headers }, body: init?.body as string | undefined });
    return responder(url, init || {});
  }) as typeof fetch;
}

afterEach(() => {
  configurarDataClient(null);
});

describe('dataClient — HTTP base, token e erros', () => {
  it('apiGet envia Bearer token e devolve o JSON', async () => {
    const chamadas: Chamada[] = [];
    const tokens: boolean[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => respJson({ ok: true, eco: 1 }), chamadas),
      obterToken: async (forca) => { tokens.push(forca); return 'tok-abc'; },
      sessionStorage: fakeSession(),
    });
    const r = await apiGet<{ ok: boolean; eco: number }>('/api/teste');
    assert.equal(r.eco, 1);
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].url, '/api/teste');
    assert.equal(chamadas[0].metodo, 'GET');
    assert.equal(chamadas[0].headers.Authorization, 'Bearer tok-abc');
    assert.deepEqual(tokens, [false]);
  });

  it('401 renova o token com forca=true e repete uma única vez', async () => {
    const chamadas: Chamada[] = [];
    const tokens: boolean[] = [];
    let n = 0;
    configurarDataClient({
      fetch: fetchFalso(() => {
        n++;
        return n === 1 ? respJson({ erro: 'sessao_invalida' }, 401) : respJson({ ok: true });
      }, chamadas),
      obterToken: async (forca) => { tokens.push(forca); return forca ? 'tok-novo' : 'tok-velho'; },
      sessionStorage: fakeSession(),
    });
    const r = await apiPost<{ ok: boolean }>('/api/x', { a: 1 });
    assert.equal(r.ok, true);
    assert.equal(chamadas.length, 2);
    assert.deepEqual(tokens, [false, true]);
    assert.equal(chamadas[0].headers.Authorization, 'Bearer tok-velho');
    assert.equal(chamadas[1].headers.Authorization, 'Bearer tok-novo');
    assert.equal(chamadas[0].body, JSON.stringify({ a: 1 }));
  });

  it('segundo 401 depois de renovar termina em DataError nao_autenticado (sem 3.ª tentativa)', async () => {
    let chamadas = 0;
    configurarDataClient({
      fetch: fetchFalso(() => { chamadas++; return respJson({ erro: 'sessao_invalida' }, 401); }, []),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await assert.rejects(
      () => apiGet('/api/x'),
      (e: unknown) => e instanceof DataError && e.codigo === 'nao_autenticado' && e.status === 401,
    );
    assert.equal(chamadas, 2);
  });

  it('sem utilizador autenticado lança nao_autenticado sem chamar fetch', async () => {
    let chamadas = 0;
    configurarDataClient({
      fetch: fetchFalso(() => { chamadas++; return respJson({}); }, []),
      obterToken: async () => null,
      sessionStorage: fakeSession(),
    });
    await assert.rejects(() => token(), (e: unknown) => e instanceof DataError && e.codigo === 'nao_autenticado' && e.status === 401);
    await assert.rejects(() => apiGet('/api/x'), (e: unknown) => e instanceof DataError && e.status === 401);
    assert.equal(chamadas, 0);
  });

  it('403 → permission-denied e 400 → invalid-argument (código e aliases para a outbox)', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso((url) => {
        if (url === '/api/db/ops') {
          return respJson({ erro: 'sem_permissao', conflito: true, seq: 9, resultados: [{ col: 'cofre', id: 'x', status: 'sem_permissao' }] }, 403);
        }
        return respJson({ erro: 'validacao' }, 400);
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await assert.rejects(
      () => enviarOps('g1', [{ kind: 'set', col: 'cofre', id: 'x', data: {} }]),
      (e: unknown) => {
        assert.ok(e instanceof DataError);
        assert.equal(e.codigo, 'permission-denied');
        assert.equal(e.code, 'permission-denied');
        assert.equal(e.status, 403);
        assert.equal(e.erro, 'sem_permissao');
        assert.equal(e.corpo?.conflito, true);
        assert.equal(e.corpo?.seq, 9);
        return true;
      },
    );
    await assert.rejects(
      () => apiPost('/api/outro', {}),
      (e: unknown) => e instanceof DataError && e.codigo === 'invalid-argument' && e.code === 'invalid-argument' && e.status === 400 && e.erro === 'validacao',
    );
  });

  it('erros 500/429 mantêm o código do servidor; rede e timeout normalizam', async () => {
    let modo: '500' | '429' | 'rede' | 'pendura' = '500';
    configurarDataClient({
      fetch: (async () => {
        if (modo === '500') return respJson({ erro: 'falha_ao_guardar' }, 500);
        if (modo === '429') return respJson({ erro: 'demasiados_pedidos' }, 429);
        if (modo === 'rede') throw new TypeError('fetch failed');
        return await new Promise<Response>(() => {});
      }) as typeof fetch,
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
      timeoutMs: 25,
    });
    await assert.rejects(() => apiGet('/api/x'), (e: unknown) => e instanceof DataError && e.codigo === 'falha_ao_guardar' && e.status === 500);
    modo = '429';
    await assert.rejects(() => apiGet('/api/x'), (e: unknown) => e instanceof DataError && e.codigo === 'demasiados_pedidos' && e.status === 429);
    modo = 'rede';
    await assert.rejects(() => apiGet('/api/x'), (e: unknown) => e instanceof DataError && e.codigo === 'sem_ligacao' && e.status === 0);
    modo = 'pendura';
    await assert.rejects(() => apiGet('/api/x'), (e: unknown) => e instanceof DataError && e.codigo === 'tempo_esgotado' && e.status === 0);
  });

  it('apiPut e apiDelete usam os métodos certos', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => respJson({ ok: true }), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await apiPut('/api/y', { v: 1 });
    await apiDelete('/api/z?slug=a');
    assert.equal(chamadas[0].metodo, 'PUT');
    assert.equal(chamadas[0].body, JSON.stringify({ v: 1 }));
    assert.equal(chamadas[1].metodo, 'DELETE');
    assert.equal(chamadas[1].body, undefined);
  });
});

describe('dataClient — interruptor de backend', () => {
  it('só ativa D1 quando /api/backend devolve exatamente d1; cacheia em sessionStorage', async () => {
    const storage = fakeSession();
    const chamadas: Chamada[] = [];
    let relogio = 1_000_000;
    let resposta: unknown = { backend: 'd1' };
    configurarDataClient({
      fetch: fetchFalso(() => respJson(resposta), chamadas),
      obterToken: async () => { throw new Error('público: não deve pedir token'); },
      sessionStorage: storage,
      agora: () => relogio,
    });
    assert.equal(await lerBackend('g1'), 'd1');
    assert.equal(chamadas.length, 1);
    assert.equal(chamadas[0].url, '/api/backend?gabinete=g1');
    assert.equal(chamadas[0].headers.Authorization, undefined);
    const guardado = JSON.parse(storage.getItem(`${CHAVE_CACHE_BACKEND_PREFIX}g1`) || '{}') as { backend?: string; at?: number };
    assert.equal(guardado.backend, 'd1');
    assert.equal(guardado.at, relogio);
    assert.equal(backendEmCache('g1'), 'd1');
    assert.equal(await backendEhD1('g1'), true);

    // Dentro do TTL não volta a pedir.
    assert.equal(await lerBackend('g1'), 'd1');
    assert.equal(chamadas.length, 1);

    // Expirado: pergunta outra vez e aceita a mudança para firestore (rollback sem rebuild).
    relogio += 61_000;
    resposta = { backend: 'firestore' };
    assert.equal(await lerBackend('g1'), 'firestore');
    assert.equal(chamadas.length, 2);
    assert.equal(backendEmCache('g1'), 'firestore');
  });

  it('valores estranhos, erros e falta de rede caem em firestore (ou cache anterior)', async () => {
    const storage = fakeSession();
    let relogio = 5_000;
    let modo: 'estranho' | 'erro' | 'd1' = 'estranho';
    configurarDataClient({
      fetch: (async () => {
        if (modo === 'erro') throw new TypeError('offline');
        if (modo === 'd1') return respJson({ backend: 'd1' });
        if (modo === 'estranho') return respJson({ backend: 'D1' });
        return respJson({});
      }) as typeof fetch,
      obterToken: async () => 'tok',
      sessionStorage: storage,
      agora: () => relogio,
    });
    assert.equal(await lerBackend('g2'), 'firestore');
    assert.equal(backendEmCache('g2'), 'firestore');

    // Sem cache e com rede em baixo → firestore e não grava cache.
    limparCacheBackend('g2');
    assert.equal(backendEmCache('g2'), null);
    modo = 'erro';
    assert.equal(await lerBackend('g2'), 'firestore');
    assert.equal(backendEmCache('g2'), null);

    // Com cache d1 expirado e rede em baixo → mantém a última decisão (offline).
    modo = 'd1';
    assert.equal(await lerBackend('g3'), 'd1');
    relogio += 61_000;
    modo = 'erro';
    assert.equal(await lerBackend('g3'), 'd1');
    assert.equal(backendEmCache('g3'), 'd1');

    // Sem gabinete consulta o global '*'.
    modo = 'd1';
    assert.equal(await lerBackend(null), 'd1');
    assert.ok(storage.getItem(`${CHAVE_CACHE_BACKEND_PREFIX}*`));
  });
});

describe('dataClient — payload D1 sem sentinels Firestore', () => {
  it('remove _updatedAtServer, serverTimestamp/deleteField e undefined; acrescenta _updatedAt numérico', () => {
    const sentinelaTs = { _methodName: 'serverTimestamp' };
    const sentinelaDel = { _methodName: 'deleteField' };
    const entrada = {
      id: 'a1',
      nome: 'Ana',
      vazio: undefined,
      _updatedAtServer: sentinelaTs,
      updatedAt: 123,
      aninhado: { ok: true, ts: sentinelaTs, apagar: sentinelaDel, undef: undefined },
      lista: [1, undefined, sentinelaTs],
      naoFinito: Number.NaN,
    };
    const limpo = limparPayloadD1(entrada) as Record<string, unknown>;
    assert.deepEqual(limpo, {
      id: 'a1',
      nome: 'Ana',
      updatedAt: 123,
      aninhado: { ok: true },
      lista: [1, null, null],
      naoFinito: null,
    });
    const payload = prepararPayloadD1(entrada, 999);
    assert.deepEqual(payload, { ...limpo, _updatedAt: 999 });
    assert.equal(typeof payload._updatedAt, 'number');
    assert.equal('_updatedAtServer' in payload, false);
    assert.equal(JSON.stringify(payload).includes('serverTimestamp'), false);
    assert.equal(JSON.stringify(payload).includes('_updatedAtServer'), false);
  });

  it('prepararPayloadD1 com entrada não-objeto devolve só _updatedAt', () => {
    assert.deepEqual(prepararPayloadD1(null, 1), { _updatedAt: 1 });
    assert.deepEqual(prepararPayloadD1([1, 2], 2), { _updatedAt: 2 });
  });
});

describe('dataClient — funções tipadas dos endpoints', () => {
  it('obterSnapshot monta a query (desde, limit, cursor) e enviaBearer', async () => {
    const chamadas: Chamada[] = [];
    configurarDataClient({
      fetch: fetchFalso(() => respJson({ seq: 4, docs: [], hasMore: false }), chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const r = await obterSnapshot({ gabinete: 'g1', desde: 12, limit: 500 });
    assert.equal(r.seq, 4);
    assert.equal(chamadas[0].url, '/api/db/snapshot?gabinete=g1&desde=12&limit=500');
    await obterSnapshot({ gabinete: 'g1', cursor: 'cur-1' });
    assert.equal(chamadas[1].url, '/api/db/snapshot?gabinete=g1&cursor=cur-1');
    assert.equal(chamadas[1].headers.Authorization, 'Bearer tok');
  });

  it('gabinetes: lista, obtém, ação e normalização de extra/customRoles', async () => {
    const chamadas: Chamada[] = [];
    const meta = {
      id: 'g1', nome: 'Gabinete 1', ownerUid: 'u1', ownerEmail: 'a@b.pt', createdAt: 1, updatedAt: 2,
      memberUids: ['u1'], members: { u1: { role: 'admin', addedAt: 1, email: 'a@b.pt' } },
      customRoles: { r1: { nome: 'Revisor', permissoes: ['ver'] } },
      extra: { inviteEmails: ['x@y.pt'] },
    };
    configurarDataClient({
      fetch: fetchFalso((url, init) => {
        if (url === '/api/gabinetes' && (init.method || 'GET') === 'GET') return respJson({ gabinetes: [meta] });
        if (url.startsWith('/api/gabinetes?id=')) return respJson(meta);
        return respJson({ ok: true, id: 'g1', gabinete: meta });
      }, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    const lista = await listarGabinetes();
    assert.equal(lista.length, 1);
    assert.equal(lista[0].id, 'g1');
    assert.deepEqual(lista[0].inviteEmails, ['x@y.pt']);
    assert.equal(lista[0].customRoles?.r1.nome, 'Revisor');
    const uma = await obterGabineteApi('g1');
    assert.equal(uma?.nome, 'Gabinete 1');
    assert.equal(chamadas[1].url, '/api/gabinetes?id=g1');
    const acao = await acaoGabinete({ action: 'criar', nome: 'X' });
    assert.equal(acao.id, 'g1');
    assert.equal(chamadas[2].metodo, 'POST');
    assert.equal(chamadas[2].body, JSON.stringify({ action: 'criar', nome: 'X' }));
  });

  it('obterGabineteApi devolve null em 404 e propaga 500', async () => {
    let status = 404;
    configurarDataClient({
      fetch: fetchFalso(() => respJson({ erro: 'nao_encontrado' }, status), []),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    assert.equal(await obterGabineteApi('nao-existe'), null);
    status = 500;
    await assert.rejects(() => obterGabineteApi('x'), (e: unknown) => e instanceof DataError && e.status === 500);
  });

  it('settings, empresas, contabilidade, perfil, auditoria, eventos-auth e propostas', async () => {
    const chamadas: Chamada[] = [];
    const responder = (url: string, init: RequestInit): Response => {
      if (url.startsWith('/api/gabinetes/settings')) {
        if ((init.method || 'GET') === 'PUT') return respJson({ ok: true, updatedAt: 55 });
        return respJson({ valor: { honorarios: 10 }, updatedAt: 44 });
      }
      if (url.startsWith('/api/empresas')) {
        if ((init.method || 'GET') === 'POST') return respJson({ ok: true, updatedAt: 7 });
        return respJson({ list: [{ id: 'e1' }], updatedAt: 8 });
      }
      if (url.startsWith('/api/contabilidade')) {
        if ((init.method || 'GET') === 'POST') return respJson({ ok: true, contab: { empresaId: 'e1', rev: 2 } });
        return respJson({ config: { plano: 'x' }, lancamentos: [{ id: 'l1' }], auditoria: [{ id: 'a1' }], fechos: { '2026-01': {} }, rev: 3, reset: 0 });
      }
      if (url === '/api/perfil-tecnico') return respJson({ perfil: { credential_id: 'c1', gabinete_id: 'g1', nome: 'Ana', email: 'a@b.pt', role: 'admin', status: 'active' } });
      if (url === '/api/auditoria' && (init.method || 'GET') === 'POST') return respJson({ ok: true, aceites: 2 });
      if (url.startsWith('/api/auditoria')) return respJson({ eventos: [{ type: 'login' }] });
      if (url === '/api/eventos-auth') return respJson({ ok: true });
      if (url.startsWith('/api/public-propostas')) {
        if ((init.method || 'GET') === 'DELETE') return respJson({ ok: true });
        if ((init.method || 'GET') === 'POST') return respJson({ ok: true, slug: 's1', expiresAt: 99 });
        return respJson({ ok: false, motivo: 'expirada' });
      }
      return respJson({}, 404);
    };
    configurarDataClient({
      fetch: fetchFalso(responder, chamadas),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });

    assert.deepEqual(await obterSettingApi('g1', 'pricing'), { valor: { honorarios: 10 }, updatedAt: 44 });
    assert.equal(chamadas.at(-1)?.url, '/api/gabinetes/settings?gabinete=g1&chave=pricing');
    assert.deepEqual(await guardarSettingApi('g1', 'pricing', { honorarios: 12 }), { ok: true, updatedAt: 55 });
    assert.equal(chamadas.at(-1)?.metodo, 'PUT');
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ valor: { honorarios: 12 } }));

    assert.deepEqual(await obterEmpresasApi('g1'), { list: [{ id: 'e1' }], updatedAt: 8 });
    assert.deepEqual(await guardarEmpresasApi('g1', [{ id: 'e1' }], 123), { ok: true, updatedAt: 7 });
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ gabineteId: 'g1', list: [{ id: 'e1' }], stamp: 123 }));

    const contab = await obterContabilidadeApi('g1', 'e1');
    assert.equal(chamadas.at(-1)?.url, '/api/contabilidade?gabinete=g1&empresa=e1');
    assert.equal(contab.rev, 3);
    assert.equal(contab.config?.plano, 'x');
    assert.deepEqual(contab.fechos, { '2026-01': {} });
    await obterContabilidadeApi('g1', 'e1', 5);
    assert.equal(chamadas.at(-1)?.url, '/api/contabilidade?gabinete=g1&empresa=e1&desde=5');
    const acao = await pedirAcaoContabilidadeApi({ gabineteId: 'g1', empresaId: 'e1', action: 'fechar', payload: { periodo: '2026-01' } });
    assert.equal(acao.ok, true);
    assert.equal(acao.contab.rev, 2);
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ gabineteId: 'g1', empresaId: 'e1', action: 'fechar', payload: { periodo: '2026-01' } }));

    const perfil = await obterPerfilTecnicoApi();
    assert.equal(perfil?.credentialId, 'c1');
    assert.equal(perfil?.gabineteId, 'g1');
    assert.equal(perfil?.status, 'active');

    assert.deepEqual(await enviarEventosAuditoriaApi([{ type: 'login' }, { type: 'delete_x' }]), { ok: true, aceites: 2 });
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ eventos: [{ type: 'login' }, { type: 'delete_x' }] }));
    assert.deepEqual(await listarEventosAuditoriaApi({ limite: 10 }), [{ type: 'login' }]);
    assert.equal(chamadas.at(-1)?.url, '/api/auditoria?limite=10');
    assert.deepEqual(await enviarEventoAuthApi({ type: 'login' }), { ok: true });
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ type: 'login' }));

    const pub = await obterPropostaPublicaApi('s1');
    assert.equal(pub.ok, false);
    assert.equal(pub.motivo, 'expirada');
    assert.equal(chamadas.at(-1)?.url, '/api/public-propostas?slug=s1');
    assert.equal(chamadas.at(-1)?.headers.Authorization, undefined);
    assert.deepEqual(await publicarPropostaApi('s1', { titulo: 'T' }), { ok: true, slug: 's1', expiresAt: 99 });
    assert.equal(chamadas.at(-1)?.body, JSON.stringify({ slug: 's1', payload: { titulo: 'T' } }));
    assert.deepEqual(await revogarPropostaApi('s1'), { ok: true });
    assert.equal(chamadas.at(-1)?.metodo, 'DELETE');
    assert.equal(chamadas.at(-1)?.url, '/api/public-propostas?slug=s1');
  });

  it('pedirAcaoContabilidadeApi sem contab na resposta lança resposta_invalida', async () => {
    configurarDataClient({
      fetch: fetchFalso(() => respJson({ ok: true }), []),
      obterToken: async () => 'tok',
      sessionStorage: fakeSession(),
    });
    await assert.rejects(
      () => pedirAcaoContabilidadeApi({ gabineteId: 'g1', empresaId: 'e1', action: 'publicar' }),
      (e: unknown) => e instanceof DataError && e.codigo === 'resposta_invalida',
    );
  });
});
