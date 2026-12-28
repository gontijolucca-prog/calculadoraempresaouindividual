/**
 * Contabilidade em D1 (F3): invariantes SVAT, API GET/POST, concorrência,
 * permissões, restauro/reset e formato completo/delta.
 * Usa FakeD1 para o grosso e, quando existe `node:sqlite`, repete o fluxo
 * contra SQLite real com o schema de `migrations/0001_init.sql`.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { onRequestGet, onRequestPost, onRequestOptions, limparRateLimit } from './api/contabilidade';
import { executarAcaoContabilidade } from './_contabilidade';
import {
  ConflitoRevD1,
  SQL_CONTAB,
  carregarEstadoRemotoD1,
  gravarAcaoD1,
  lerContabilidadeD1,
  validarAppendOnly,
} from './_contabD1';
import { FakeD1 } from './_d1Fake';
import type { D1Like, D1Stmt } from './_d1';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';
import type { GabineteMeta } from './_acessoD1';
import {
  atualizarConfiguracao,
  criarContabilidadeInicial,
  publicarLancamento,
} from '../src/lib/contabilidade/motor';
import type { ContabilidadeEmpresa } from '../src/lib/contabilidade/tipos';

const GID = 'gab_abc12345';
const EID = 'emp_1';
const ORIGEM = 'https://estudo360.pt';

const configValida = {
  exercicio: {
    ano: 2026, inicio: '2026-01-01', fim: '2026-12-31',
    companyId: '509123456', nif: '509123456', nome: 'Empresa Teste, Lda',
    enderecoDetalhe: 'Rua 1', localidade: 'Lisboa', codigoPostal: '1000-001',
  },
  taxonomia: 'S',
  configSaft: {
    productCompanyTaxID: '509123456',
    productID: 'Estudo360/Teste',
    productVersion: '1.0.0',
    softwareCertificateNumber: 0,
  },
};

const aberturaValida = {
  '111': { debito: 10000, credito: 0 },
  '511': { debito: 0, credito: 10000 },
};

function metaBase(): GabineteMeta {
  return {
    id: GID,
    nome: 'Gabinete Teste',
    nif: '500000000',
    ownerUid: 'u_owner',
    ownerEmail: 'dono@exemplo.invalid',
    createdAt: 1,
    updatedAt: 2,
    memberUids: ['u_owner', 'u_admin', 'u_cont', 'u_est', 'u_ver', 'u_edita', 'u_tec'],
    members: {
      u_owner: { role: 'admin', addedAt: 1, email: '' },
      u_admin: { role: 'admin', addedAt: 1, email: '' },
      u_cont: { role: 'contabilista', addedAt: 1, email: '' },
      u_est: { role: 'estagiaria', addedAt: 1, email: '' },
      u_ver: { role: 'custom:ver', addedAt: 1, email: '' },
      u_edita: { role: 'custom:edita', addedAt: 1, email: '' },
      u_tec: { role: 'contabilista', addedAt: 1, email: '' },
    },
    customRoles: {
      'custom:ver': { nome: 'Só ver', permissoes: ['ver-contabilidade'] },
      'custom:edita': { nome: 'Editar', permissoes: ['editar-contabilidade'] },
    },
    extra: {},
  };
}

function ambiente(): FakeD1 {
  const db = new FakeD1();
  db.semearGabinete(metaBase());
  return db;
}

let chaves: ChavesTeste;
const fetchOriginal = globalThis.fetch;

before(async () => {
  chaves = await gerarChavesTeste('kid-contab');
  globalThis.fetch = fetchJwksFalso([chaves]).fetchImpl;
  limparCacheJwks();
});
after(() => {
  globalThis.fetch = fetchOriginal;
  limparCacheJwks();
});
beforeEach(() => {
  limparRateLimit();
});

async function tokenDe(uid: string, claims: Record<string, unknown> = {}): Promise<string> {
  return assinarTokenTeste(chaves, payloadTokenTeste(uid, claims));
}

function envDe(db: D1Like | undefined, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    FIREBASE_PROJECT_ID: 'estudo360-app',
    FIREBASE_JWKS_URL: 'https://jwks.teste.invalid/jwks',
    ...(db ? { DATA_DB: db } : {}),
    ...extra,
  };
}

async function post(
  db: D1Like | undefined,
  uid: string | null,
  body: unknown,
  opts: { token?: string; origin?: string | null } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const origin = opts.origin === undefined ? ORIGEM : opts.origin;
  if (origin) headers.Origin = origin;
  const token = opts.token ?? (uid ? await tokenDe(uid) : undefined);
  if (token) headers.Authorization = `Bearer ${token}`;
  const request = new Request('http://localhost/api/contabilidade', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return onRequestPost({ request, env: envDe(db) } as never);
}

async function get(
  db: D1Like | undefined,
  uid: string | null,
  params: Record<string, string | number>,
  opts: { token?: string; origin?: string | null } = {},
): Promise<Response> {
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).toString();
  const headers: Record<string, string> = {};
  const origin = opts.origin === undefined ? ORIGEM : opts.origin;
  if (origin) headers.Origin = origin;
  const token = opts.token ?? (uid ? await tokenDe(uid) : undefined);
  if (token) headers.Authorization = `Bearer ${token}`;
  const request = new Request(`http://localhost/api/contabilidade?${qs}`, { headers });
  return onRequestGet({ request, env: envDe(db) } as never);
}

function lanc(docArquivo: string, dia: string, linhas: unknown[], descricao = 'Movimento de teste') {
  return { diarioId: 'G', dataDocumento: dia, dataMovimento: dia, docArquivo, descricao, linhas };
}
function linha(contaId: string, debito: number, credito: number) {
  return { contaId, debito, credito, descricao: 'Teste' };
}
const LANC_A = lanc('A1', '2026-01-10', [linha('6224', 1000, 0), linha('2211', 0, 1000)], 'Serviço A');
const LANC_B = lanc('B1', '2026-01-11', [linha('632', 2000, 0), linha('2312', 0, 2000)], 'Serviço B');
const LANC_C = lanc('C1', '2026-02-10', [linha('642', 4000, 0), linha('438', 0, 4000)], 'Serviço C');

async function preparar(db: D1Like, empresaId = EID): Promise<void> {
  const r1 = await post(db, 'u_owner', { gabineteId: GID, empresaId, action: 'configurar', payload: configValida });
  assert.equal(r1.status, 200);
  const r2 = await post(db, 'u_owner', { gabineteId: GID, empresaId, action: 'abertura', payload: aberturaValida });
  assert.equal(r2.status, 200);
}

function backupDe(contab: unknown): string {
  return JSON.stringify({
    formato: 'estudo360-contabilidade-backup',
    versao: 1,
    exportadoEm: new Date(0).toISOString(),
    contabilidade: contab,
  });
}

function configKey(db: FakeD1, gid = GID, eid = EID): string {
  return `${gid}\u0001${eid}`;
}

// ── Conflito de rev ──────────────────────────────────────────────────────────

describe('_contabD1 — conflito de rev', () => {
  it('conflito no batch não deixa escrita parcial e lança ConflitoRevD1', async () => {
    const db = ambiente();
    await preparar(db);
    const estado = await carregarEstadoRemotoD1(db, GID, EID);
    assert.equal(estado.rev, 2);
    assert.ok(estado.contab);
    const r = publicarLancamento(estado.contab, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'A1', descricao: 'Concorrida',
      linhas: [{ contaId: '6224', debito: 1000, credito: 0, descricao: 'a' }, { contaId: '2211', debito: 0, credito: 1000, descricao: 'b' }],
    }, { utilizador: 'ana', agora: Date.now() });
    assert.equal(r.ok, true);
    assert.ok(r.contab);

    const lancAntes = db.contabLanc.size;
    const audAntes = db.contabAud.size;
    const logAntes = db.changeLog.length;

    // Outro escritor ganha a corrida entre a leitura e o batch: rev 2 → 3 com outro commit.
    db.aoAntesDoBatch = () => {
      const row = db.contabConfig.get(configKey(db))!;
      const data = JSON.parse(String(row.data));
      data._commitId = 'commit-concorrente';
      db.executarRun(SQL_CONTAB.UPD_CONFIG, [
        JSON.stringify(data), 3, 0, Date.now(), 'u_cont', GID, EID, 2,
      ]);
    };

    await assert.rejects(
      gravarAcaoD1(db, {
        gabineteId: GID, empresaId: EID, estado, depois: r.contab!,
        uid: 'u_owner', agoraMs: Date.now(),
      }),
      (e: unknown) => e instanceof ConflitoRevD1,
    );

    assert.equal(db.contabConfig.get(configKey(db))!.rev, 3);
    assert.equal(db.contabLanc.size, lancAntes);
    assert.equal(db.contabAud.size, audAntes);
    assert.equal(db.changeLog.length, logAntes);
    const lido = await lerContabilidadeD1(db, GID, EID);
    assert.equal(lido.rev, 3);
    assert.equal(lido.lancamentos.length, 0);
  });

  it('duas criações simultâneas (empresa sem config): a segunda falha sem duplicar auditoria', async () => {
    const db = ambiente();
    const base = { ...criarContabilidadeInicial(EID, { nome: 'Empresa, Lda', nif: '509123456', ano: 2026 }), atualizadoEm: 0 };
    const depois = atualizarConfiguracao(base, configValida.exercicio as never, 'S', configValida.configSaft as never, 'ana', 10);
    const est = { gabineteId: GID, empresaId: EID, contab: null, rev: 0, reset: 0 };
    const a = await gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado: est, depois, uid: 'u_owner', agoraMs: 10 });
    assert.equal(a.rev, 1);
    assert.equal(db.contabAud.size, 1);
    await assert.rejects(
      gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado: est, depois, uid: 'u_cont', agoraMs: 11 }),
      (e: unknown) => e instanceof ConflitoRevD1,
    );
    assert.equal(db.contabConfig.get(configKey(db))!.rev, 1);
    assert.equal(db.contabAud.size, 1);
    assert.equal(db.changeLog.length, 1);
  });

  it('dois utilizadores em simultâneo via POST → 200 + 200 (o segundo relê e aplica)', async () => {
    const db = ambiente();
    await preparar(db);

    // Barreira: as duas primeiras leituras da config (uma por pedido) esperam uma pela outra,
    // garantindo que ambos leem rev=2 antes de qualquer batch.
    const originais = new WeakMap<D1Stmt, D1Stmt>();
    let chegadas = 0;
    let libertar!: () => void;
    const barreira = new Promise<void>((resolve) => { libertar = resolve; });
    const chegar = () => {
      chegadas += 1;
      if (chegadas === 2) libertar();
      return barreira;
    };
    const envolver = (stmt: D1Stmt, esperar: boolean): D1Stmt => {
      const wrapper: D1Stmt = {
        bind: (...vals: unknown[]) => {
          const w = envolver(stmt.bind(...vals), esperar);
          return w;
        },
        first: async <T,>() => {
          if (esperar) await chegar();
          return stmt.first<T>();
        },
        all: <T,>() => stmt.all<T>(),
        run: () => stmt.run(),
      };
      originais.set(wrapper, stmt);
      return wrapper;
    };
    const dbb: D1Like = {
      prepare(sql: string) {
        return envolver(db.prepare(sql), /^select data, rev, reset from contab_config/i.test(sql));
      },
      async batch(statements: D1Stmt[]) {
        const reais = statements.map((s) => originais.get(s) ?? s);
        return db.batch(reais);
      },
    };

    const [ra, rb] = await Promise.all([
      post(dbb, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A }),
      post(dbb, 'u_cont', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_B }),
    ]);
    assert.equal(ra.status, 200, await ra.clone().text());
    assert.equal(rb.status, 200, await rb.clone().text());
    const ja = await ra.json();
    const jb = await rb.json();
    assert.equal(ja.ok, true);
    assert.equal(jb.ok, true);

    const lido = await lerContabilidadeD1(db, GID, EID);
    assert.equal(lido.rev, 4);
    assert.equal(lido.lancamentos.length, 2);
    const tids = new Set(lido.lancamentos.map((l) => l.transactionId));
    assert.ok(tids.has('2026-01-10 G A1'));
    assert.ok(tids.has('2026-01-11 G B1'));
    assert.equal(lido.auditoria.filter((e) => e.acao === 'publicar_lancamento').length, 2);
    assert.equal(db.changeLog.filter((r) => r.col === 'contabilidade').length, 4);
    assert.equal(db.contabLanc.size, 2);
  });
});

// ── Permissões, conta técnica e validações ───────────────────────────────────

describe('_contabD1 — permissões e API', () => {
  it('permissões ver/editar/restaurar por cargo em GET e POST', async () => {
    const db = ambiente();
    await preparar(db);

    // GET (ver-contabilidade)
    assert.equal((await get(db, 'u_owner', { gabinete: GID, empresa: EID })).status, 200);
    assert.equal((await get(db, 'u_cont', { gabinete: GID, empresa: EID })).status, 200);
    assert.equal((await get(db, 'u_ver', { gabinete: GID, empresa: EID })).status, 200);
    assert.equal((await get(db, 'u_edita', { gabinete: GID, empresa: EID })).status, 200);
    const rEst = await get(db, 'u_est', { gabinete: GID, empresa: EID });
    assert.equal(rEst.status, 403);
    assert.equal((await rEst.json()).erro, 'sem_permissao_contabilidade');
    const rIntruso = await get(db, 'intruso', { gabinete: GID, empresa: EID });
    assert.equal(rIntruso.status, 403);
    assert.equal((await rIntruso.json()).erro, 'sem_permissao_contabilidade');
    assert.equal((await get(db, null, { gabinete: GID, empresa: EID })).status, 401);

    // POST publicar (editar-contabilidade)
    const pEst = await post(db, 'u_est', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A });
    assert.equal(pEst.status, 403);
    assert.equal((await pEst.json()).erro, 'sem_permissao_contabilidade');
    const pVer = await post(db, 'u_ver', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A });
    assert.equal(pVer.status, 403);
    assert.equal((await pVer.json()).erro, 'sem_permissao_edicao_contabilidade');
    assert.equal((await post(db, 'u_edita', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A })).status, 200);
    assert.equal((await post(db, 'u_cont', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_B })).status, 200);
    const pOwner = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_C });
    assert.equal(pOwner.status, 200);
    const contabAtual = (await pOwner.json()).contab;

    // restaurar (só admin / gerir-gabinete)
    const backup = backupDe(contabAtual);
    for (const uid of ['u_cont', 'u_edita', 'u_ver']) {
      const rr = await post(db, uid, { gabineteId: GID, empresaId: EID, action: 'restaurar', backup });
      assert.equal(rr.status, 403, uid);
      assert.equal((await rr.json()).erro, 'sem_permissao_restauro', uid);
    }
    const rAdmin = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'restaurar', backup });
    assert.equal(rAdmin.status, 200);
    const full = await (await get(db, 'u_owner', { gabinete: GID, empresa: EID })).json();
    assert.equal(full.reset, 1);
    assert.equal(full.lancamentos.length, 3);
  });

  it('conta técnica: só o gabinete do claim; revogação nega no pedido seguinte', async () => {
    const db = ambiente();
    await preparar(db);
    db.semearPerfilTecnico('u_tec', { credentialId: 'cred_x', gabineteId: GID, status: 'active' });
    const token = await tokenDe('u_tec', { employeeOnly: true, credentialId: 'cred_x', gabineteId: GID });

    const okGet = await get(db, null, { gabinete: GID, empresa: EID }, { token });
    assert.equal(okGet.status, 200);
    const okPost = await post(db, null, { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A }, { token });
    assert.equal(okPost.status, 200);

    // pedido a outro gabinete com o mesmo token → recusado (claim não bate)
    const outro = await get(db, null, { gabinete: 'gab_outro1234', empresa: EID }, { token });
    assert.equal(outro.status, 403);
    assert.equal((await outro.json()).erro, 'sem_permissao_contabilidade');

    // token com claims que não batem com o perfil → 401
    const tokenErrado = await tokenDe('u_tec', { employeeOnly: true, credentialId: 'cred_outro', gabineteId: GID });
    assert.equal((await get(db, null, { gabinete: GID, empresa: EID }, { token: tokenErrado })).status, 401);

    // revogar perfil → token antigo deixa de funcionar imediatamente
    db.employeeProfiles.get('u_tec')!.status = 'revoked';
    const revogado = await get(db, null, { gabinete: GID, empresa: EID }, { token });
    assert.equal(revogado.status, 401);
    assert.equal((await revogado.json()).erro, 'nao_autenticado');
    assert.equal((await post(db, null, { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_B }, { token })).status, 401);
  });

  it('validação de entrada, origem, corpo grande, binding ausente e rate limits', async () => {
    const db = ambiente();
    await preparar(db);

    assert.equal((await post(db, 'u_owner', { gabineteId: 'shared', empresaId: EID, action: 'publicar', payload: LANC_A })).status, 400);
    const badId = await post(db, 'u_owner', { gabineteId: 'bad id!', empresaId: EID, action: 'publicar', payload: LANC_A });
    assert.equal(badId.status, 400);
    assert.equal((await badId.json()).erro, 'identificador_invalido');
    assert.equal((await post(db, 'u_owner', '{json')).status, 400);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'desconhecida' })).status, 400);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'restaurar', backup: '{}' })).status, 400);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'restaurar' })).status, 400);
    const semInit = await post(db, 'u_owner', { gabineteId: GID, empresaId: 'emp_nova', action: 'abertura', payload: aberturaValida });
    assert.equal(semInit.status, 409);
    assert.equal((await semInit.json()).erro, 'contabilidade_nao_inicializada');

    assert.equal((await post(db, 'u_owner', { x: 1 }, { origin: 'https://evil.invalid' })).status, 403);
    const grande = `{"x":"${'a'.repeat(6_000_001)}"}`;
    assert.equal((await post(db, 'u_owner', grande)).status, 413);

    // GET validação
    assert.equal((await get(db, 'u_owner', { gabinete: GID })).status, 400);
    assert.equal((await get(db, 'u_owner', { gabinete: GID, empresa: EID, desde: 'abc' })).status, 400);
    assert.equal((await get(db, 'u_owner', { gabinete: GID, empresa: EID }, { origin: 'https://evil.invalid' })).status, 403);

    // sem binding DATA_DB → 503
    assert.equal((await post(undefined, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A })).status, 503);
    const semDb = await get(undefined, 'u_owner', { gabinete: GID, empresa: EID });
    assert.equal(semDb.status, 503);
    assert.equal((await semDb.json()).erro, 'servico_contabilidade_indisponivel');

    // OPTIONS
    const opt = await onRequestOptions({
      request: new Request('http://localhost/api/contabilidade', { method: 'OPTIONS', headers: { Origin: ORIGEM } }),
      env: {},
    } as never);
    assert.equal(opt.status, 204);
    assert.match(opt.headers.get('Access-Control-Allow-Methods') || '', /GET/);
    assert.match(opt.headers.get('Access-Control-Allow-Methods') || '', /POST/);

    // rate limit GET: 120/min por uid
    limparRateLimit();
    let ultimo = 0;
    for (let i = 0; i < 121; i++) {
      ultimo = (await get(db, 'u_cont', { gabinete: GID, empresa: EID })).status;
    }
    assert.equal(ultimo, 429);
    assert.equal((await get(db, 'u_owner', { gabinete: GID, empresa: EID })).status, 200);

    // rate limit POST: 60/min por uid
    limparRateLimit();
    let ultimoPost = 0;
    for (let i = 0; i < 61; i++) {
      ultimoPost = (await post(db, 'u_cont', { gabineteId: GID, empresaId: EID, action: 'acao_invalida_x' })).status;
    }
    assert.equal(ultimoPost, 429);
  });
});

// ── Formato GET completo e delta ─────────────────────────────────────────────

describe('_contabD1 — GET completo e delta', () => {
  it('estado completo tem o formato acordado e o delta devolve só rev > desde + config + reset', async () => {
    const db = ambiente();
    await preparar(db);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A })).status, 200);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_B })).status, 200);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'fechar', payload: { ano: 2026, periodo: 1 } })).status, 200);

    const rFull = await get(db, 'u_cont', { gabinete: GID, empresa: EID });
    assert.equal(rFull.status, 200);
    assert.equal(rFull.headers.get('Cache-Control'), 'no-store');
    const full = await rFull.json();
    assert.deepEqual(Object.keys(full).sort(), ['auditoria', 'config', 'fechos', 'lancamentos', 'reset', 'rev']);
    assert.equal(full.rev, 5);
    assert.equal(full.reset, 0);
    assert.equal(full.config.empresaId, EID);
    assert.equal(full.config.exercicio.ano, 2026);
    assert.equal('_commitId' in full.config, false);
    assert.equal(full.lancamentos.length, 2);
    for (const l of full.lancamentos) {
      assert.equal(typeof l.id, 'string');
      assert.equal(typeof l.transactionId, 'string');
    }
    assert.ok(full.auditoria.length >= 5);
    for (const ev of full.auditoria) assert.equal(typeof ev.id, 'string');
    assert.deepEqual(Object.keys(full.fechos), ['2026-01']);
    assert.equal(typeof full.fechos['2026-01'].fechadoEm, 'number');
    assert.equal(typeof full.fechos['2026-01'].fechadoPor, 'string');

    // delta sem alterações
    const vazio = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 5 })).json();
    assert.deepEqual(vazio, {
      config: full.config, lancamentos: [], auditoria: [], fechos: {}, rev: 5, reset: 0,
    });

    // novo lançamento → só a linha nova
    assert.equal((await post(db, 'u_cont', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_C })).status, 200);
    const delta1 = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 5 })).json();
    assert.equal(delta1.rev, 6);
    assert.equal(delta1.reset, 0);
    assert.equal(delta1.lancamentos.length, 1);
    assert.equal(delta1.lancamentos[0].transactionId, '2026-02-10 G C1');
    assert.equal(delta1.auditoria.length, 1);
    assert.equal(delta1.auditoria[0].acao, 'publicar_lancamento');
    assert.deepEqual(delta1.fechos, {});
    assert.equal(delta1.config.atualizadoEm >= full.config.atualizadoEm, true);

    // novo fecho → só o fecho novo (+ auditoria nova)
    assert.equal((await post(db, 'u_cont', { gabineteId: GID, empresaId: EID, action: 'fechar', payload: { ano: 2026, periodo: 2 } })).status, 200);
    const delta2 = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 6 })).json();
    assert.equal(delta2.rev, 7);
    assert.deepEqual(Object.keys(delta2.fechos), ['2026-02']);
    assert.equal(delta2.lancamentos.length, 0);
    assert.equal(delta2.auditoria.length, 1);

    // desde=0 → tudo; desde à frente da base → reset
    const tudo = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 0 })).json();
    assert.equal(tudo.lancamentos.length, 3);
    const frente = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 99 })).json();
    assert.equal(frente.reset, 1);
    assert.equal(frente.lancamentos.length, 0);

    // empresa inexistente
    const vazia = await (await get(db, 'u_cont', { gabinete: GID, empresa: 'emp_nao_existe' })).json();
    assert.deepEqual(vazia, { config: null, lancamentos: [], auditoria: [], fechos: {}, rev: 0, reset: 0 });
  });
});

// ── Restauro e invariantes append-only ───────────────────────────────────────

describe('_contabD1 — restauro e invariantes SVAT', () => {
  it('restaurar deixa reset=1, preserva auditoria, apaga o que sobra, incrementa rev e sinaliza no delta', async () => {
    const db = ambiente();
    await preparar(db);
    const pubA = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_A });
    const contabComA = (await pubA.json()).contab as ContabilidadeEmpresa;
    const backup = backupDe(contabComA);

    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_B })).status, 200);
    assert.equal((await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'fechar', payload: { ano: 2026, periodo: 1 } })).status, 200);
    const antes = await lerContabilidadeD1(db, GID, EID);
    assert.equal(antes.rev, 5);
    assert.equal(antes.lancamentos.length, 2);
    assert.equal(Object.keys(antes.fechos).length, 1);
    const audAntes = new Set(antes.auditoria.map((e) => String(e.id)));

    const r = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'restaurar', backup });
    assert.equal(r.status, 200);
    const depois = await lerContabilidadeD1(db, GID, EID);
    assert.equal(depois.rev, 6);
    assert.equal(depois.reset, 1);
    assert.equal(depois.lancamentos.length, 1);
    assert.equal(depois.lancamentos[0].transactionId, '2026-01-10 G A1');
    assert.equal(Object.keys(depois.fechos).length, 0);
    // auditoria atual preservada + backup (dedup) + evento de restauro
    const idsDepois = new Set(depois.auditoria.map((e) => String(e.id)));
    for (const id of audAntes) assert.ok(idsDepois.has(id), `evento de auditoria preservado: ${id}`);
    assert.ok(depois.auditoria.some((e) => e.acao === 'restaurar_backup'));
    assert.equal(depois.auditoria.some((e) => e.acao === 'fechar_periodo'), true);
    // linhas extra apagadas na D1
    assert.equal(db.contabLanc.size, 1);
    assert.equal(db.contabFechos.size, 0);
    // linhas repostas/novas ficam com o rev novo
    for (const row of db.contabLanc.values()) assert.equal(row.rev, 6);
    const evRestauro = [...db.contabAud.values()].find((row) => JSON.parse(String(row.data)).acao === 'restaurar_backup');
    assert.ok(evRestauro);
    assert.equal(evRestauro!.rev, 6);
    // reserve sticky e delta sinaliza reset para quem está atrás
    const deltaAtras = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 5 })).json();
    assert.equal(deltaAtras.reset, 1);
    assert.equal(deltaAtras.rev, 6);
    assert.ok(deltaAtras.lancamentos.length >= 1);
    const deltaAtual = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 6 })).json();
    assert.equal(deltaAtual.reset, 0);
    assert.equal(deltaAtual.lancamentos.length, 0);
    const deltaMuitoAtras = await (await get(db, 'u_cont', { gabinete: GID, empresa: EID, desde: 1 })).json();
    assert.equal(deltaMuitoAtras.reset, 1);

    // ação normal depois do restauro continua com reset sticky e rev a subir
    const pubC = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, action: 'publicar', payload: LANC_C });
    assert.equal(pubC.status, 200);
    const final = await lerContabilidadeD1(db, GID, EID);
    assert.equal(final.rev, 7);
    assert.equal(final.reset, 1);
    assert.equal(final.lancamentos.length, 2);
  });

  it('lançamentos e auditoria nunca desaparecem nem mudam fora de restauro', async () => {
    const db = ambiente();
    await preparar(db);
    const snapshots: Array<{ rev: number; lanc: Map<string, string>; aud: Map<string, string> }> = [];
    const snapshot = async () => {
      const lido = await lerContabilidadeD1(db, GID, EID);
      snapshots.push({
        rev: lido.rev,
        lanc: new Map([...db.contabLanc.entries()].map(([k, r]) => [k, String(r.data)])),
        aud: new Map([...db.contabAud.entries()].map(([k, r]) => [k, String(r.data)])),
      });
      return lido;
    };
    const svat = async (body: Record<string, unknown>) => {
      const res = await post(db, 'u_owner', { gabineteId: GID, empresaId: EID, ...body });
      assert.equal(res.status, 200, await res.clone().text());
      const antes = snapshots[snapshots.length - 1];
      const lido = await snapshot();
      assert.equal(lido.rev, antes.rev + 1);
      const agoraLanc = new Map([...db.contabLanc.entries()].map(([k, r]) => [k, String(r.data)]));
      const agoraAud = new Map([...db.contabAud.entries()].map(([k, r]) => [k, String(r.data)]));
      for (const [id, data] of antes.lanc) assert.equal(agoraLanc.get(id), data, `lançamento ${id} intacto`);
      for (const [id, data] of antes.aud) assert.equal(agoraAud.get(id), data, `auditoria ${id} intacta`);
      assert.ok(agoraLanc.size >= antes.lanc.size);
      assert.ok(agoraAud.size >= antes.aud.size);
      for (const [k, row] of db.contabLanc) {
        if (!antes.lanc.has(k)) assert.equal(row.rev, lido.rev);
      }
      for (const [k, row] of db.contabAud) {
        if (!antes.aud.has(k)) assert.equal(row.rev, lido.rev);
      }
      return { lido, body: await res.json() };
    };

    await snapshot();
    const pubA = await svat({ action: 'publicar', payload: LANC_A });
    const idA = String(pubA.body.contab.lancamentos[0].id);
    const revA = await svat({ action: 'reverter', payload: { lancamentoId: idA } });
    const reversao = (revA.body.contab.lancamentos as Array<Record<string, unknown>>).find((l) => l.reversaoDe === idA);
    assert.ok(reversao);
    assert.equal(reversao!.tipo, 'R');
    assert.equal(reversao!.id, `rev_${idA}`);
    await svat({ action: 'publicar', payload: LANC_B });
    await svat({ action: 'fechar', payload: { ano: 2026, periodo: 1 } });
    await svat({ action: 'adicionar_conta', payload: { id: '6269', descricao: 'Outros', agrupadora: '626', taxonomia: '379' } });
    const exportado = await svat({ action: 'registar_exportacao' });
    assert.equal(exportado.lido.rev, 8);
    assert.ok(exportado.lido.auditoria.some((e) => e.acao === 'exportar_saft'));
    assert.equal(exportado.lido.lancamentos.length, 3);

    // conteúdo das linhas antigas não foi reescrito pelo motor
    for (const snap of snapshots) {
      for (const [k, data] of snap.lanc) {
        assert.equal(db.contabLanc.get(k)!.data, data);
      }
    }

    // defesa: gravarAcaoD1 recusa alterar/remover linhas existentes fora de restauro
    const estado = await carregarEstadoRemotoD1(db, GID, EID);
    const contab = estado.contab!;
    const alterado: ContabilidadeEmpresa = {
      ...contab,
      lancamentos: contab.lancamentos.map((l, i) => (i === 0 ? { ...l, descricao: 'Alterado à força' } : l)),
    };
    await assert.rejects(
      gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado, depois: alterado, uid: 'u_owner', agoraMs: Date.now() }),
      /violacao_append_only: lancamento/,
    );
    const removidoLanc: ContabilidadeEmpresa = { ...contab, lancamentos: contab.lancamentos.slice(1) };
    await assert.rejects(
      gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado, depois: removidoLanc, uid: 'u_owner', agoraMs: Date.now() }),
      /violacao_append_only: lancamento/,
    );
    const removidoAud: ContabilidadeEmpresa = { ...contab, auditoria: contab.auditoria.slice(1) };
    await assert.rejects(
      gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado, depois: removidoAud, uid: 'u_owner', agoraMs: Date.now() }),
      /violacao_append_only: auditoria/,
    );
    assert.throws(() => validarAppendOnly(contab, { ...contab, periodosFechados: {} }), /violacao_append_only: fecho/);
    // nada mudou na D1
    assert.equal((await lerContabilidadeD1(db, GID, EID)).rev, 8);

    // o código (sem comentários) nunca usa INSERT OR REPLACE em lançamentos
    const fonte = fs.readFileSync(fileURLToPath(new URL('./_contabD1.ts', import.meta.url)), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    assert.equal(/insert\s+or\s+replace/i.test(fonte), false);
    assert.equal(Object.values(SQL_CONTAB).some((sql) => /insert\s+or\s+replace/i.test(sql)), false);
  });
});

// ── Paridade com SQLite real (quando disponível) ─────────────────────────────

interface SqliteStmtSync {
  get(...params: unknown[]): Record<string, unknown> | undefined;
  all(...params: unknown[]): Array<Record<string, unknown>>;
  run(...params: unknown[]): { changes?: number | bigint };
}
interface SqliteDbSync {
  exec(sql: string): void;
  prepare(sql: string): SqliteStmtSync;
  close(): void;
}

class SqliteD1 implements D1Like {
  constructor(private readonly db: SqliteDbSync) {}

  prepare(sql: string): D1Stmt {
    const db = this.db;
    const criar = (params: unknown[]): D1Stmt & { __sql: string; __params: unknown[] } => ({
      __sql: sql,
      __params: params,
      bind: (...values: unknown[]) => criar(values),
      first: async <T,>() => {
        const row = db.prepare(sql).get(...params);
        return row ? ({ ...row } as T) : null;
      },
      all: async <T,>() => {
        const rows = db.prepare(sql).all(...params).map((r) => ({ ...r }));
        return { results: rows as T[] };
      },
      run: async () => {
        const r = db.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(r.changes) || 0 } };
      },
    });
    return criar([]);
  }

  async batch<T = unknown>(statements: D1Stmt[]): Promise<T[]> {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out: Array<{ success: boolean; meta: { changes: number } }> = [];
      for (const s of statements) {
        const { __sql, __params } = s as unknown as { __sql: string; __params: unknown[] };
        const r = this.db.prepare(__sql).run(...__params);
        out.push({ success: true, meta: { changes: Number(r.changes) || 0 } });
      }
      this.db.exec('COMMIT');
      return out as unknown as T[];
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}

describe('_contabD1 — SQLite real (schema 0001)', () => {
  it('fluxo completo, concorrência e restauro funcionam no SQL real', async () => {
    let DatabaseSync: (new (file: string) => SqliteDbSync) | null = null;
    try {
      ({ DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: NonNullable<typeof DatabaseSync> });
    } catch {
      DatabaseSync = null;
    }
    if (!DatabaseSync) return;

    const sqlite = new DatabaseSync(':memory:');
    const schema = fs.readFileSync(fileURLToPath(new URL('../migrations/0001_init.sql', import.meta.url)), 'utf8');
    sqlite.exec(schema);
    const db = new SqliteD1(sqlite);
    const env = envDe(db);
    const auth = { uid: 'u_owner', email: 'dono@exemplo.invalid', claims: {} };
    const agora = Date.now();
    await db.prepare('INSERT INTO gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(GID, 'Gabinete Teste', '500000000', 'u_owner', 'dono@exemplo.invalid', 1, 2, '{}').run();
    await db.prepare('INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?)')
      .bind(GID, 'u_owner', 'admin', 'dono@exemplo.invalid', 1).run();

    const acao = (action: string, extra: Record<string, unknown> = {}) =>
      executarAcaoContabilidade(env, auth, { gabineteId: GID, empresaId: EID, action, ...extra });
    await acao('configurar', { payload: configValida });
    await acao('abertura', { payload: aberturaValida });
    const contabA = await acao('publicar', { payload: LANC_A });
    const backup = backupDe(contabA);

    // dois escritores leem o mesmo rev e calculam em paralelo; o segundo falha sem escrever nada
    const [est1, est2] = await Promise.all([
      carregarEstadoRemotoD1(db, GID, EID),
      carregarEstadoRemotoD1(db, GID, EID),
    ]);
    const d1 = publicarLancamento(est1.contab!, {
      diarioId: 'G', dataDocumento: '2026-01-11', docArquivo: 'B1', descricao: 'B',
      linhas: [{ contaId: '632', debito: 2000, credito: 0, descricao: 'b' }, { contaId: '2312', debito: 0, credito: 2000, descricao: 'b' }],
    }, { utilizador: 'ana', agora: agora + 1 });
    const d2 = publicarLancamento(est2.contab!, {
      diarioId: 'G', dataDocumento: '2026-01-12', docArquivo: 'C1', descricao: 'C',
      linhas: [{ contaId: '642', debito: 4000, credito: 0, descricao: 'c' }, { contaId: '438', debito: 0, credito: 4000, descricao: 'c' }],
    }, { utilizador: 'bia', agora: agora + 2 });
    assert.ok(d1.ok && d1.contab && d2.ok && d2.contab);
    const g1 = await gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado: est1, depois: d1.contab!, uid: 'u_owner', agoraMs: agora + 1 });
    assert.equal(g1.rev, 4);
    const antesConflito = await lerContabilidadeD1(db, GID, EID);
    await assert.rejects(
      gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado: est2, depois: d2.contab!, uid: 'u_owner', agoraMs: agora + 2 }),
      (e: unknown) => e instanceof ConflitoRevD1,
    );
    const depoisConflito = await lerContabilidadeD1(db, GID, EID);
    assert.deepEqual(depoisConflito, antesConflito);
    assert.equal(depoisConflito.rev, 4);
    assert.equal(depoisConflito.lancamentos.length, 2);

    // o segundo relê e aplica
    const est3 = await carregarEstadoRemotoD1(db, GID, EID);
    const d3 = publicarLancamento(est3.contab!, {
      diarioId: 'G', dataDocumento: '2026-01-12', docArquivo: 'C1', descricao: 'C',
      linhas: [{ contaId: '642', debito: 4000, credito: 0, descricao: 'c' }, { contaId: '438', debito: 0, credito: 4000, descricao: 'c' }],
    }, { utilizador: 'bia', agora: agora + 2 });
    assert.ok(d3.ok && d3.contab);
    const g3 = await gravarAcaoD1(db, { gabineteId: GID, empresaId: EID, estado: est3, depois: d3.contab!, uid: 'u_cont', agoraMs: agora + 2 });
    assert.equal(g3.rev, 5);
    await acao('fechar', { payload: { ano: 2026, periodo: 1 } });
    const antesRestauro = await lerContabilidadeD1(db, GID, EID);
    assert.equal(antesRestauro.rev, 6);
    assert.equal(antesRestauro.lancamentos.length, 3);
    assert.equal(Object.keys(antesRestauro.fechos).length, 1);

    // restauro: volta ao backup (1 movimento), reset=1, rev+1, auditoria preservada
    const r = await lerContabilidadeD1(db, GID, EID, 0);
    assert.equal(r.lancamentos.length, 3);
    await acao('restaurar', { backup });
    const depoisRestauro = await lerContabilidadeD1(db, GID, EID);
    assert.equal(depoisRestauro.rev, 7);
    assert.equal(depoisRestauro.reset, 1);
    assert.equal(depoisRestauro.lancamentos.length, 1);
    assert.equal(depoisRestauro.lancamentos[0].transactionId, '2026-01-10 G A1');
    assert.equal(Object.keys(depoisRestauro.fechos).length, 0);
    assert.ok(depoisRestauro.auditoria.some((e) => e.acao === 'restaurar_backup'));
    assert.ok(depoisRestauro.auditoria.some((e) => e.acao === 'fechar_periodo'));
    const delta = await lerContabilidadeD1(db, GID, EID, 6);
    assert.equal(delta.reset, 1);
    assert.equal(delta.rev, 7);
    const rows = await db.prepare('SELECT COUNT(*) AS n FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ?').bind(GID, EID).first<{ n: number }>();
    assert.equal(Number(rows?.n), 1);
    const log = await db.prepare("SELECT COUNT(*) AS n FROM change_log WHERE gabinete_id = ? AND col = 'contabilidade'").bind(GID).first<{ n: number }>();
    assert.ok(Number(log?.n) >= 7);
    sqlite.close();
  });
});
