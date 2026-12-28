/**
 * Rotas reais /api/db/snapshot e /api/db/ops (functions/api/db/*.ts → _dbApi.ts)
 * com FakeD1 + ID token real assinado em teste (RS256/JWKS falso). Cobre rotas e
 * métodos, permissões, contas técnicas, paginação concorrente, cursor global,
 * limites de bytes/rate, lixeira atómica (TOCTOU), change_log e erros 429/5xx.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { onRequest as rotaSnapshot, onRequestGet, onRequestOptions as optionsSnapshot } from './api/db/snapshot';
import { onRequest as rotaOps, onRequestPost, onRequestOptions as optionsOps } from './api/db/ops';
import { limparRateLimit, LIMITES_RATE, GUARDA_LIXEIRA_SQL } from './_dbApi';
import { FakeD1 } from './_d1Fake';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';
import type { GabineteMeta } from './_acessoD1';
import { MAX_UPDATED_AT_MS, MAX_BYTES_PAGINA_SNAPSHOT } from './_d1';

const GID = 'gab_abc12345';
const GID2 = 'gab_outro1234';
const ORIGEM = 'https://estudo360.pt';
const TEC_UID = 'emp_tec1';

const meta = (id: string, owner = 'u_dono'): GabineteMeta => ({
  id,
  nome: 'Gabinete Teste',
  nif: '500000000',
  ownerUid: owner,
  ownerEmail: 'dono@exemplo.invalid',
  createdAt: 1,
  updatedAt: 2,
  memberUids: [owner, 'u_admin', 'u_contab', 'u_estag', 'u_cofre', 'u_leitura', 'u_apagar', 'u_legado', TEC_UID],
  members: {
    [owner]: { role: 'admin', addedAt: 1, email: '' },
    u_admin: { role: 'admin', addedAt: 1, email: '' },
    u_contab: { role: 'contabilista', addedAt: 1, email: '' },
    u_estag: { role: 'estagiaria', addedAt: 1, email: '' },
    u_cofre: { role: 'custom:cofre', addedAt: 1, email: '' },
    u_leitura: { role: 'custom:leit', addedAt: 1, email: '' },
    u_apagar: { role: 'custom:apag', addedAt: 1, email: '' },
    [TEC_UID]: { role: 'estagiaria', addedAt: 1, email: '' },
  },
  customRoles: {
    'custom:cofre': { nome: 'Cofre', permissoes: ['ver-cofre', 'editar-cofre'] },
    'custom:leit': { nome: 'Leitura contab', permissoes: ['ver-contabilidade'] },
    'custom:apag': { nome: 'Apagar', permissoes: ['apagar'] },
  },
  extra: {},
});

function ambiente(): FakeD1 {
  const db = new FakeD1();
  db.semearGabinete(meta(GID));
  db.semearGabinete(meta(GID2, 'u_outro'));
  db.semearDoc(GID, 'tarefas', 't1', { titulo: 'Tarefa 1', _updatedAt: 1000 }, 1000);
  db.semearDoc(GID, 'tarefas', 't2', { titulo: 'Tarefa 2', _updatedAt: 2000 }, 2000);
  db.semearDoc(GID, 'tarefas', 't3', { titulo: 'Tarefa 3', _updatedAt: 3000 }, 3000);
  db.semearDoc(GID, 'clientes', 'c1', { nome: 'Cliente 1', _updatedAt: 1000 }, 1000);
  db.semearDoc(GID, 'cofre', 'cf1', { titulo: 'Cofre 1', cipher: { ciphertext: 'abc', iv: 'x', salt: 'y' }, _updatedAt: 1000 }, 1000);
  db.semearDoc(GID, 'meta', 'quadroVisiveis', { ids: ['c1'], _updatedAt: 1000 }, 1000);
  db.semearDoc(GID, 'actas', 'a1', { titulo: 'Acta 1', _updatedAt: 1000 }, 1000);
  db.semearDoc(GID, 'assuntosGeral', 'leg1', { titulo: 'Legado', _updatedAt: 1000 }, 1000);
  db.semearDoc(GID2, 'tarefas', 'x1', { titulo: 'Outro gabinete', _updatedAt: 1000 }, 1000);
  return db;
}

let chaves: ChavesTeste;
let fetchJwks: ReturnType<typeof fetchJwksFalso>['fetchImpl'];
const fetchOriginal = globalThis.fetch;

before(async () => {
  chaves = await gerarChavesTeste('kid-db');
  fetchJwks = fetchJwksFalso([chaves]).fetchImpl;
  globalThis.fetch = fetchJwks;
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

async function tokenTecnico(claims: Record<string, unknown>, uid = TEC_UID): Promise<string> {
  return tokenDe(uid, { employeeOnly: true, ...claims });
}

function envDe(db: FakeD1 | undefined) {
  return { FIREBASE_PROJECT_ID: 'estudo360-app', ...(db ? { DATA_DB: db } : {}) };
}

async function get(
  db: FakeD1 | undefined,
  uid: string | null,
  params: Record<string, string | number>,
  headers: Record<string, string> = {},
  tokenOverride?: string,
) {
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).toString();
  const h: Record<string, string> = { Origin: ORIGEM, ...headers };
  if (tokenOverride !== undefined) h.Authorization = `Bearer ${tokenOverride}`;
  else if (uid) h.Authorization = `Bearer ${await tokenDe(uid)}`;
  const request = new Request(`http://localhost/api/db/snapshot?${qs}`, { headers: h });
  return rotaSnapshot({ request, env: envDe(db) } as never);
}

async function post(
  db: FakeD1 | undefined,
  uid: string | null,
  body: unknown,
  headers: Record<string, string> = {},
  tokenOverride?: string,
) {
  const h: Record<string, string> = { Origin: ORIGEM, 'Content-Type': 'application/json', ...headers };
  if (tokenOverride !== undefined) h.Authorization = `Bearer ${tokenOverride}`;
  else if (uid) h.Authorization = `Bearer ${await tokenDe(uid)}`;
  const request = new Request('http://localhost/api/db/ops', {
    method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return rotaOps({ request, env: envDe(db) } as never);
}

describe('api/db — rotas reais e métodos', () => {
  it('GET /api/db/snapshot e POST /api/db/ops funcionam (onRequest das rotas)', async () => {
    const db = ambiente();
    const r1 = await get(db, 'u_admin', { gabinete: GID });
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).docs.length, 7);
    const r2 = await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Nova', _updatedAt: 4000 } }] });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).seq, 1);
    // handlers nomeados equivalem às rotas
    const h = { Origin: ORIGEM, Authorization: `Bearer ${await tokenDe('u_admin')}` };
    const r3 = await onRequestGet({ request: new Request(`http://localhost/api/db/snapshot?gabinete=${GID}`, { headers: h }), env: envDe(db) } as never);
    assert.equal(r3.status, 200);
    const r4 = await onRequestPost({
      request: new Request('http://localhost/api/db/ops', {
        method: 'POST',
        headers: { ...h, 'Content-Type': 'application/json' },
        body: JSON.stringify({ gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't5', data: { titulo: 'Outra', _updatedAt: 5000 } }] }),
      }),
      env: envDe(db),
    } as never);
    assert.equal(r4.status, 200);
  });

  it('método errado → 405 metodo_nao_permitido com Allow correto', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const auth = { Origin: ORIGEM, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const corpo = JSON.stringify({ gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't9', data: { titulo: 'x', _updatedAt: 9000 } }] });
    // POST em /snapshot
    const r1 = await rotaSnapshot({ request: new Request(`http://localhost/api/db/snapshot?gabinete=${GID}`, { method: 'POST', headers: auth, body: corpo }), env: envDe(db) } as never);
    assert.equal(r1.status, 405);
    assert.equal((await r1.json()).erro, 'metodo_nao_permitido');
    assert.equal(r1.headers.get('Allow'), 'GET, OPTIONS');
    // GET/PUT/DELETE em /ops
    for (const metodo of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const r = await rotaOps({ request: new Request('http://localhost/api/db/ops', { method: metodo, headers: auth }), env: envDe(db) } as never);
      assert.equal(r.status, 405, metodo);
      assert.equal((await r.json()).erro, 'metodo_nao_permitido');
      assert.equal(r.headers.get('Allow'), 'POST, OPTIONS');
    }
    // DELETE em /snapshot
    const r2 = await rotaSnapshot({ request: new Request(`http://localhost/api/db/snapshot?gabinete=${GID}`, { method: 'DELETE', headers: auth }), env: envDe(db) } as never);
    assert.equal(r2.status, 405);
    // nada foi escrito
    assert.equal(db.doc(GID, 'tarefas', 't9'), undefined);
    assert.equal(db.changeLog.length, 0);
  });

  it('OPTIONS em ambas as rotas devolve 204 com CORS', async () => {
    const r1 = await rotaSnapshot({ request: new Request('http://localhost/api/db/snapshot', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never);
    const r2 = await rotaOps({ request: new Request('http://localhost/api/db/ops', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never);
    for (const r of [r1, r2]) {
      assert.equal(r.status, 204);
      assert.match(r.headers.get('Access-Control-Allow-Methods') || '', /GET/);
      assert.match(r.headers.get('Access-Control-Allow-Methods') || '', /POST/);
      assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGEM);
    }
    assert.equal((await optionsSnapshot({ request: new Request('http://localhost/api/db/snapshot', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never)).status, 204);
    assert.equal((await optionsOps({ request: new Request('http://localhost/api/db/ops', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never)).status, 204);
  });

  it('/api/db (sem sufixo) e /api/db/<outra> não têm ficheiro de rota → 404 do Pages', () => {
    // Estrutura de rotas: só existem snapshot.ts e ops.ts dentro de functions/api/db/,
    // e já não existe functions/api/db.ts (que servia apenas /api/db).
    assert.equal(fs.existsSync(new URL('./api/db.ts', import.meta.url)), false);
    const ficheiros = fs.readdirSync(new URL('./api/db/', import.meta.url)).sort();
    assert.deepEqual(ficheiros, ['ops.ts', 'snapshot.ts']);
  });
});

describe('api/db — autenticação e erros base', () => {
  it('GET/POST sem token ou token inválido → 401', async () => {
    const db = ambiente();
    assert.equal((await get(db, null, { gabinete: GID })).status, 401);
    const r = await rotaSnapshot({ request: new Request(`http://localhost/api/db/snapshot?gabinete=${GID}`, { headers: { Origin: ORIGEM, Authorization: 'Bearer invalido' } }), env: envDe(db) } as never);
    assert.equal(r.status, 401);
    assert.equal((await post(db, null, { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] })).status, 401);
  });

  it('POST com origem não autorizada → 403 origem_nao_autorizada', async () => {
    const db = ambiente();
    const r = await post(db, 'u_dono', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] }, { Origin: 'https://evil.invalid' });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).erro, 'origem_nao_autorizada');
    assert.ok(db.doc(GID, 'actas', 'a1'));
  });

  it('sem binding DATA_DB → 503', async () => {
    const r = await get(undefined, 'u_dono', { gabinete: GID });
    assert.equal(r.status, 503);
    const p = await post(undefined, 'u_dono', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] });
    assert.equal(p.status, 503);
  });

  it('gabinete inválido/shared, desde/limit/cursor inválidos → 400 validacao', async () => {
    const db = ambiente();
    assert.equal((await get(db, 'u_dono', { gabinete: 'shared' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: 'id com espaco' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: GID, desde: 'abc' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: GID, desde: '-1' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: GID, limit: '0x' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: GID, cursor: 'lixo' })).status, 400);
    assert.equal((await get(db, 'u_dono', { gabinete: GID, limit: 0 })).status, 400);
    // cursores antigos/sem seq de snapshot ou com seq inválido → 400
    const semSeq = Buffer.from(JSON.stringify({ c: 'actas', i: 'a1' })).toString('base64url');
    const seqNeg = Buffer.from(JSON.stringify({ c: 'actas', i: 'a1', s: -1 })).toString('base64url');
    const seqTexto = Buffer.from(JSON.stringify({ c: 'actas', i: 'a1', s: '1' })).toString('base64url');
    for (const cursor of [semSeq, seqNeg, seqTexto]) {
      assert.equal((await get(db, 'u_dono', { gabinete: GID, cursor })).status, 400, cursor);
    }
  });

  it('não-membro → 403 sem_permissao (GET e POST)', async () => {
    const db = ambiente();
    const g = await get(db, 'u_intruso', { gabinete: GID });
    assert.equal(g.status, 403);
    assert.equal((await g.json()).erro, 'sem_permissao');
    const p = await post(db, 'u_intruso', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't9', data: { titulo: 'x' } }] });
    assert.equal(p.status, 403);
    assert.equal((await p.json()).erro, 'sem_permissao');
    assert.equal(db.doc(GID, 'tarefas', 't9'), undefined);
  });

  it('membro de outro gabinete não lê nem escreve no GID (isolamento multi-tenant)', async () => {
    const db = ambiente();
    assert.equal((await get(db, 'u_outro', { gabinete: GID })).status, 403);
    assert.equal((await post(db, 'u_outro', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x9', data: { titulo: 'x' } }] })).status, 403);
    const ok = await get(db, 'u_outro', { gabinete: GID2 });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.deepEqual(body.docs.map((d: { id: string }) => d.id), ['x1']);
  });

  it('falha interna da D1 → 500 (GET falha_ao_ler, POST falha_ao_guardar) sem escrita parcial', async () => {
    const db = ambiente();
    const original = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if (/select coalesce\(max\(seq\), 0\) as seq from change_log/i.test(sql)) throw new Error('D1 em baixo');
      return original(sql);
    }) as typeof db.prepare;
    const g = await get(db, 'u_admin', { gabinete: GID });
    assert.equal(g.status, 500);
    assert.equal((await g.json()).erro, 'falha_ao_ler');
    db.prepare = original;
    const originalBatch = db.batch.bind(db);
    db.batch = (async () => { throw new Error('D1 em baixo'); }) as typeof db.batch;
    const p = await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Nova', _updatedAt: 5000 } }] });
    assert.equal(p.status, 500);
    assert.equal((await p.json()).erro, 'falha_ao_guardar');
    assert.equal(db.doc(GID, 'tarefas', 't4'), undefined);
    assert.equal(db.changeLog.length, 0);
    db.batch = originalBatch;
  });
});

describe('api/db — contas técnicas (employeeOnly)', () => {
  it('conta técnica com perfil ativo e claims iguais lê e escreve conforme o cargo', async () => {
    const db = ambiente();
    db.semearPerfilTecnico(TEC_UID, { credentialId: 'cred1', gabineteId: GID, status: 'active' });
    const token = await tokenTecnico({ credentialId: 'cred1', gabineteId: GID, role: 'estagiaria' });
    const g = await get(db, null, { gabinete: GID }, {}, token);
    assert.equal(g.status, 200);
    const body = await g.json();
    assert.equal(body.docs.length, 6); // estagiária: sem cofre
    assert.ok(!body.docs.some((d: { col: string }) => d.col === 'cofre'));
    const p = await post(db, null, { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Técnica', _updatedAt: 5000 } }] }, {}, token);
    assert.equal(p.status, 200);
    assert.ok(db.doc(GID, 'tarefas', 't4'));
    // não pode escrever em cofre (estagiária)
    const p2 = await post(db, null, { gabineteId: GID, ops: [{ kind: 'set', col: 'cofre', id: 'cf2', data: { cipher: { iv: 'a' }, _updatedAt: 5000 } }] }, {}, token);
    assert.equal(p2.status, 403);
    // nem entrar noutro gabinete
    assert.equal((await get(db, null, { gabinete: GID2 }, {}, token)).status, 403);
  });

  it('conta técnica revogada (ou com perfil em falta / claims trocados) → 403 em GET e POST, nada escrito', async () => {
    const db = ambiente();
    db.semearPerfilTecnico(TEC_UID, { credentialId: 'cred1', gabineteId: GID, status: 'revoked' });
    const revogada = await tokenTecnico({ credentialId: 'cred1', gabineteId: GID });
    assert.equal((await get(db, null, { gabinete: GID }, {}, revogada)).status, 403);
    const p = await post(db, null, { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't9', data: { titulo: 'Revogada', _updatedAt: 5000 } }] }, {}, revogada);
    assert.equal(p.status, 403);
    assert.equal((await p.json()).erro, 'sem_permissao');
    assert.equal(db.doc(GID, 'tarefas', 't9'), undefined);
    assert.equal(db.changeLog.length, 0);

    // perfil em falta
    const db2 = ambiente();
    const semPerfil = await tokenTecnico({ credentialId: 'cred1', gabineteId: GID });
    assert.equal((await get(db2, null, { gabinete: GID }, {}, semPerfil)).status, 403);
    assert.equal((await post(db2, null, { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] }, {}, semPerfil)).status, 403);

    // claims diferentes do perfil (credentialId ou gabineteId)
    const db3 = ambiente();
    db3.semearPerfilTecnico(TEC_UID, { credentialId: 'cred1', gabineteId: GID, status: 'active' });
    const credErrada = await tokenTecnico({ credentialId: 'cred-outra', gabineteId: GID });
    const gabErrado = await tokenTecnico({ credentialId: 'cred1', gabineteId: GID2 });
    const semClaims = await tokenTecnico({});
    for (const tk of [credErrada, gabErrado, semClaims]) {
      assert.equal((await get(db3, null, { gabinete: GID }, {}, tk)).status, 403);
      assert.equal((await post(db3, null, { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] }, {}, tk)).status, 403);
    }
    assert.ok(db3.doc(GID, 'actas', 'a1'));
  });

  it('conta normal com claims employeeOnly ausente continua a funcionar', async () => {
    const db = ambiente();
    const g = await get(db, 'u_admin', { gabinete: GID });
    assert.equal(g.status, 200);
  });
});

describe('api/db — GET snapshot completo', () => {
  it('membro recebe só docs do seu gabinete e coleções permitidas (sem legado assuntosGeral)', async () => {
    const db = ambiente();
    const r = await get(db, 'u_estag', { gabinete: GID });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    const body = await r.json();
    const chavesDocs = body.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`).sort();
    assert.deepEqual(chavesDocs, ['actas/a1', 'clientes/c1', 'meta/quadroVisiveis', 'tarefas/t1', 'tarefas/t2', 'tarefas/t3']);
    assert.equal(body.hasMore, false);
    assert.equal(body.cursor, null);
    assert.equal(body.seq, 0);
    assert.ok(!JSON.stringify(body.docs).includes('Outro gabinete'));
    assert.ok(!JSON.stringify(body.docs).includes('Legado'));
    assert.deepEqual(body.docs[0], { col: 'actas', id: 'a1', data: { titulo: 'Acta 1', _updatedAt: 1000 }, updatedAt: 1000, op: 'set' });
  });

  it('estagiária não recebe cofre; admin/contabilista/custom cofre recebem', async () => {
    const db = ambiente();
    const estag = await (await get(db, 'u_estag', { gabinete: GID })).json();
    assert.ok(!estag.docs.some((d: { col: string }) => d.col === 'cofre'));
    for (const uid of ['u_dono', 'u_contab', 'u_cofre']) {
      const b = await (await get(db, uid, { gabinete: GID })).json();
      assert.ok(b.docs.some((d: { col: string; id: string }) => d.col === 'cofre' && d.id === 'cf1'), `${uid} vê cofre`);
    }
    const leitura = await (await get(db, 'u_leitura', { gabinete: GID })).json();
    assert.ok(!leitura.docs.some((d: { col: string }) => d.col === 'cofre'));
  });

  it('pagina com limit + cursor até ao fim, sem repetir nem saltar', async () => {
    const db = ambiente();
    const vistos: string[] = [];
    let cursor: string | null = null;
    let paginas = 0;
    let primeiroSeq: number | null = null;
    do {
      const params: Record<string, string | number> = { gabinete: GID, limit: 2 };
      if (cursor) params.cursor = cursor;
      const b = await (await get(db, 'u_admin', params)).json();
      if (primeiroSeq === null) primeiroSeq = b.seq;
      assert.equal(b.seq, primeiroSeq, 'o seq do snapshot não muda entre páginas');
      for (const d of b.docs) vistos.push(`${d.col}/${d.id}`);
      cursor = b.cursor;
      paginas++;
      assert.ok(paginas <= 10);
    } while (cursor);
    assert.equal(paginas, 4); // 7 docs / 2 = 2+2+2+1
    assert.deepEqual(vistos, ['actas/a1', 'clientes/c1', 'cofre/cf1', 'meta/quadroVisiveis', 'tarefas/t1', 'tarefas/t2', 'tarefas/t3']);
  });

  it('paginação concorrente: alteração entre páginas mantém o seq do snapshot e chega no delta seguinte', async () => {
    const db = ambiente();
    // página 1 (limit 2): actas/a1, clientes/c1
    const p1 = await (await get(db, 'u_admin', { gabinete: GID, limit: 2 })).json();
    assert.deepEqual(p1.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`), ['actas/a1', 'clientes/c1']);
    assert.equal(p1.seq, 0);
    assert.ok(p1.cursor);
    // entre páginas: editam t3, criam a0 (antes do cursor → fora do snapshot) e t4 (depois do cursor)
    await post(db, 'u_contab', {
      gabineteId: GID,
      ops: [
        { kind: 'set', col: 'tarefas', id: 't3', data: { titulo: 'Tarefa 3 editada', _updatedAt: 9000 } },
        { kind: 'set', col: 'actas', id: 'a0', data: { titulo: 'Acta nova antes do cursor', _updatedAt: 9100 } },
        { kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Tarefa 4', _updatedAt: 9200 } },
      ],
    });
    assert.equal(db.seq, 3);
    // página 2 com o cursor da página 1: o seq TEM de continuar 0 (não relê o MAX(seq))
    const p2 = await (await get(db, 'u_admin', { gabinete: GID, limit: 2, cursor: p1.cursor })).json();
    assert.equal(p2.seq, 0, 'seq fixado na 1.ª página');
    assert.deepEqual(p2.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`), ['cofre/cf1', 'meta/quadroVisiveis']);
    const p3 = await (await get(db, 'u_admin', { gabinete: GID, limit: 2, cursor: p2.cursor })).json();
    assert.equal(p3.seq, 0);
    assert.deepEqual(p3.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`), ['tarefas/t1', 'tarefas/t2']);
    const p4 = await (await get(db, 'u_admin', { gabinete: GID, limit: 2, cursor: p3.cursor })).json();
    assert.equal(p4.seq, 0);
    assert.deepEqual(p4.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`), ['tarefas/t3', 'tarefas/t4']);
    assert.equal(p4.cursor, null);
    assert.equal(p4.hasMore, false);
    assert.equal(p4.docs[0].data.titulo, 'Tarefa 3 editada'); // snapshot vê o valor mais recente
    // delta desde o seq do snapshot (0) traz tudo o que mudou durante a paginação, incluindo a0
    const delta = await (await get(db, 'u_admin', { gabinete: GID, desde: p1.seq })).json();
    assert.equal(delta.seq, 3);
    const idsDelta = delta.docs.map((d: { col: string; id: string }) => `${d.col}/${d.id}`).sort();
    assert.deepEqual(idsDelta, ['actas/a0', 'tarefas/t3', 'tarefas/t4']);
    assert.equal(delta.hasMore, false);
  });

  it('página limitada por bytes (MAX_BYTES_PAGINA_SNAPSHOT), não por 500×900k', async () => {
    const db = new FakeD1();
    db.semearGabinete(meta(GID));
    const grande = 'x'.repeat(800_000);
    db.semearDoc(GID, 'tarefas', 'b1', { blob: grande, _updatedAt: 1 }, 1);
    db.semearDoc(GID, 'tarefas', 'b2', { blob: grande, _updatedAt: 2 }, 2);
    db.semearDoc(GID, 'tarefas', 'b3', { blob: grande, _updatedAt: 3 }, 3);
    const p1 = await (await get(db, 'u_admin', { gabinete: GID, limit: 500 })).json();
    assert.equal(p1.docs.length, 2);
    assert.equal(p1.hasMore, true);
    assert.ok(p1.cursor);
    const bytes1 = JSON.stringify(p1.docs).length;
    assert.ok(bytes1 <= MAX_BYTES_PAGINA_SNAPSHOT + 2000, `página 1 com ${bytes1} bytes`);
    const p2 = await (await get(db, 'u_admin', { gabinete: GID, limit: 500, cursor: p1.cursor })).json();
    assert.equal(p2.seq, p1.seq);
    assert.deepEqual(p2.docs.map((d: { id: string }) => d.id), ['b3']);
    assert.equal(p2.hasMore, false);
    assert.equal(p2.cursor, null);
    // um único documento grande (até 900k) é sempre devolvido sozinho (progresso garantido)
    const db2 = new FakeD1();
    db2.semearGabinete(meta(GID));
    db2.semearDoc(GID, 'tarefas', 'g1', { blob: 'y'.repeat(899_000), _updatedAt: 1 }, 1);
    const unico = await (await get(db2, 'u_admin', { gabinete: GID })).json();
    assert.equal(unico.docs.length, 1);
    assert.equal(unico.hasMore, false);
  });

  it('gabinete sem docs devolve lista vazia e seq atual', async () => {
    const db = new FakeD1();
    db.semearGabinete(meta(GID));
    const b = await (await get(db, 'u_estag', { gabinete: GID })).json();
    assert.deepEqual(b.docs, []);
    assert.equal(b.hasMore, false);
    assert.equal(b.seq, 0);
  });

  it('legado gabinete/{uid} sem doc em gabinetes: dono acede como admin', async () => {
    const db = new FakeD1();
    const uidLegado = 'u_sozinho';
    const token = await tokenDe(uidLegado);
    const request = new Request(`http://localhost/api/db/snapshot?gabinete=${uidLegado}`, { headers: { Origin: ORIGEM, Authorization: `Bearer ${token}` } });
    const r = await rotaSnapshot({ request, env: envDe(db) } as never);
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).docs, []);
    const r2 = await get(db, 'u_intruso', { gabinete: uidLegado });
    assert.equal(r2.status, 403);
  });
});

describe('api/db — POST ops + delta', () => {
  it('estagiária cria/edita tarefa (não restrita): grava gab_docs + change_log com updated_by do token', async () => {
    const db = ambiente();
    const r = await post(db, 'u_estag', {
      gabineteId: GID,
      ops: [
        { kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Nova', _updatedAt: 5000 } },
        { kind: 'set', col: 'tarefas', id: 't1', data: { titulo: 'Editada', _updatedAt: 5000, _uid: 'u_falso' } },
      ],
    });
    assert.equal(r.status, 200);
    const body = await r.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.resultados, [{ col: 'tarefas', id: 't4', status: 'ok' }, { col: 'tarefas', id: 't1', status: 'ok' }]);
    assert.equal(body.seq, 2);
    const t4 = db.doc(GID, 'tarefas', 't4');
    assert.ok(t4);
    assert.equal(JSON.parse(String(t4.data)).titulo, 'Nova');
    assert.equal(t4.updated_at, 5000);
    assert.equal(t4.updated_by, 'u_estag');
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't1')!.data)).titulo, 'Editada');
    assert.equal(db.changeLog.length, 2);
    assert.deepEqual(db.changeLog.map((c) => [c.gabinete_id, c.col, c.doc_id, c.op]), [[GID, 'tarefas', 't4', 'set'], [GID, 'tarefas', 't1', 'set']]);
  });

  it('estagiária não pode escrever em cofre/clientes/obrigações (403 sem_permissao, nada gravado)', async () => {
    const db = ambiente();
    for (const col of ['cofre', 'clientes', 'obrigacoes']) {
      const r = await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col, id: 'novo1', data: { titulo: 'x', _updatedAt: 9000 } }] });
      assert.equal(r.status, 403, `${col}`);
      assert.equal((await r.json()).erro, 'sem_permissao');
      assert.equal(db.doc(GID, col, 'novo1'), undefined);
    }
    assert.equal(db.changeLog.length, 0);
  });

  it('custom cofre edita cofre mas não clientes; contabilista edita ambos', async () => {
    const db = ambiente();
    assert.equal((await post(db, 'u_cofre', { gabineteId: GID, ops: [{ kind: 'set', col: 'cofre', id: 'cf2', data: { cipher: { iv: 'a' }, _updatedAt: 9000 } }] })).status, 200);
    assert.equal((await post(db, 'u_cofre', { gabineteId: GID, ops: [{ kind: 'set', col: 'clientes', id: 'c2', data: { nome: 'x', _updatedAt: 9000 } }] })).status, 403);
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'clientes', id: 'c2', data: { nome: 'x', _updatedAt: 9000 } }] })).status, 200);
  });

  it('lixeira: estagiária não apaga (soft-delete) nem restaura; contabilista pode', async () => {
    const db = ambiente();
    const soft = { titulo: 'Tarefa 1', _updatedAt: 8000, deletedAt: 777 };
    const r = await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't1', data: soft }] });
    assert.equal(r.status, 403);
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't1')!.data)).deletedAt, undefined);
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't1', data: soft }] })).status, 200);
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't1')!.data)).deletedAt, 777);
    // restauro por estagiária → 403
    assert.equal((await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't1', data: { titulo: 'Tarefa 1', _updatedAt: 9000, deletedAt: 0 } }] })).status, 403);
    // criar já na lixeira também é proibido a quem não pode lixeira
    assert.equal((await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't9', data: { titulo: 'x', _updatedAt: 9000, deletedAt: 1 } }] })).status, 403);
    assert.equal(db.doc(GID, 'tarefas', 't9'), undefined);
    // contabilista restaura
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't1', data: { titulo: 'Tarefa 1', _updatedAt: 9000, deletedAt: 0 } }] })).status, 200);
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't1')!.data)).deletedAt, 0);
  });

  it('TOCTOU da lixeira: condição atómica no UPDATE bloqueia restauro se o doc for posto na lixeira entre o SELECT e o lote', async () => {
    const db = ambiente();
    // A estagiária lê t2 (não apagada) na pré-validação. Antes do lote, outra pessoa
    // apaga t2 (deletedAt > 0). O UPDATE condicional não pode sobrescrever a lixeira.
    db.aoAntesDoBatch = () => {
      db.semearDoc(GID, 'tarefas', 't2', { titulo: 'Tarefa 2', _updatedAt: 4000, deletedAt: 4500, deletedBy: 'u_admin' }, 4000);
    };
    const r = await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't2', data: { titulo: 'Editada pela estagiária', _updatedAt: 9000 } }] });
    assert.equal(r.status, 403);
    const body = await r.json();
    assert.equal(body.erro, 'sem_permissao');
    assert.equal(body.conflito, true);
    assert.equal(body.resultados[0].status, 'sem_permissao');
    const t2 = db.doc(GID, 'tarefas', 't2')!;
    const dados = JSON.parse(String(t2.data));
    assert.equal(dados.deletedAt, 4500, 'a lixeira não foi apagada');
    assert.equal(dados.titulo, 'Tarefa 2', 'o conteúdo apagado não foi sobrescrito');
    assert.equal(db.changeLog.length, 0);
    // o mesmo ataque a uma tarefa que não estava na lixeira mas fica com updated_at mais recente → obsoleto normal, não 403
    const db2 = ambiente();
    db2.aoAntesDoBatch = () => {
      db2.semearDoc(GID, 'tarefas', 't2', { titulo: 'Tarefa 2 (mais recente)', _updatedAt: 9500 }, 9500);
    };
    const r2 = await post(db2, 'u_estag', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't2', data: { titulo: 'Editada', _updatedAt: 9000 } }] });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).resultados[0].status, 'obsoleto');
    assert.equal(JSON.parse(String(db2.doc(GID, 'tarefas', 't2')!.data)).titulo, 'Tarefa 2 (mais recente)');
    // e quem pode lixeira (contabilista) restaura sem guarda mesmo com o doc na lixeira
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't2', data: { titulo: 'Restaurada', _updatedAt: 9000, deletedAt: 0 } }] })).status, 200);
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't2')!.data)).titulo, 'Restaurada');
  });

  it('GUARDA_LIXEIRA_SQL (expressão SQLite real): bloqueia só linhas com deletedAt > 0', async () => {
    let DatabaseSync: (new (file: string) => { exec(sql: string): void; prepare(sql: string): { run(...p: unknown[]): void; all(): Array<{ ok: number }> }; close(): void }) | null = null;
    try {
      // node:sqlite existe no Node >= 22.5 (CI usa 22; local 26). Sem ele, o teste fica coberto pelo FakeD1.
      ({ DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: NonNullable<typeof DatabaseSync> });
    } catch { DatabaseSync = null; }
    if (!DatabaseSync) return;
    const db = new DatabaseSync(':memory:');
    db.exec('CREATE TABLE gab_docs (data TEXT NOT NULL)');
    const ins = db.prepare('INSERT INTO gab_docs (data) VALUES (?)');
    for (const d of [{ deletedAt: 4500 }, { deletedAt: '777' }, { deletedAt: 0 }, { deletedAt: null }, { titulo: 'sem campo' }, { deletedAt: -1 }]) ins.run(JSON.stringify(d));
    const res = db.prepare(`SELECT ${GUARDA_LIXEIRA_SQL} AS ok FROM gab_docs ORDER BY rowid`).all().map((r) => Number(r.ok));
    assert.deepEqual(res, [0, 0, 1, 1, 1, 1]);
    db.close();
  });

  it('delete: lixeira só admin; coluna sem lixeira contabilista/admin/apagar', async () => {
    const db = ambiente();
    assert.equal((await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 't1' }] })).status, 403);
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 't1' }] })).status, 403);
    assert.equal((await post(db, 'u_admin', { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 't1' }] })).status, 200);
    assert.equal(db.doc(GID, 'tarefas', 't1'), undefined);
    // actas: sem lixeira → contabilista apaga; estagiária não
    assert.equal((await post(db, 'u_estag', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] })).status, 403);
    assert.equal((await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] })).status, 200);
    assert.equal(db.doc(GID, 'actas', 'a1'), undefined);
    // custom 'apagar' apaga actas mas não purga tarefas (lixeira)
    assert.equal((await post(db, 'u_apagar', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a2' }] })).status, 200);
    assert.equal((await post(db, 'u_apagar', { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 't2' }] })).status, 403);
    // apagar doc inexistente (com permissão) → sem_alteracao e sem change_log
    const logAntes = db.changeLog.length;
    const r = await post(db, 'u_admin', { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 'naoexiste' }] });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).resultados[0].status, 'sem_alteracao');
    assert.equal(db.changeLog.length, logAntes);
  });

  it('upsert condicional: updated_at mais antigo → obsoleto (não altera nem regista change_log)', async () => {
    const db = ambiente();
    const r = await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't3', data: { titulo: 'Velha', _updatedAt: 1500 } }] });
    assert.equal(r.status, 200);
    const b = await r.json();
    assert.equal(b.resultados[0].status, 'obsoleto');
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't3')!.data)).titulo, 'Tarefa 3');
    assert.equal(db.changeLog.length, 0);
    // mesmo updated_at → atualiza (LWW >=)
    const r2 = await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't3', data: { titulo: 'Nova', _updatedAt: 3000 } }] });
    assert.equal((await r2.json()).resultados[0].status, 'ok');
    assert.equal(JSON.parse(String(db.doc(GID, 'tarefas', 't3')!.data)).titulo, 'Nova');
    assert.equal(db.changeLog.length, 1);
  });

  it('lote é atómico: se uma op falhar permissão, nenhuma é gravada', async () => {
    const db = ambiente();
    const r = await post(db, 'u_estag', {
      gabineteId: GID,
      ops: [
        { kind: 'set', col: 'tarefas', id: 't9', data: { titulo: 'Devia ficar por gravar', _updatedAt: 9000 } },
        { kind: 'set', col: 'cofre', id: 'cf9', data: { titulo: 'proibido', _updatedAt: 9000 } },
      ],
    });
    assert.equal(r.status, 403);
    assert.equal(db.doc(GID, 'tarefas', 't9'), undefined);
    assert.equal(db.doc(GID, 'cofre', 'cf9'), undefined);
    assert.equal(db.changeLog.length, 0);
  });

  it('contrato: op inválida no meio de ops válidas → 400 e o lote inteiro é rejeitado (nada gravado, não 500)', async () => {
    const db = ambiente();
    const r = await post(db, 'u_contab', {
      gabineteId: GID,
      ops: [
        { kind: 'set', col: 'tarefas', id: 'valida1', data: { titulo: 'Válida', _updatedAt: 9000 } },
        { kind: 'set', col: 'tarefas', id: 'invalida1', data: { titulo: 'x', _updatedAt: 9007199254740991 } },
        { kind: 'set', col: 'tarefas', id: 'valida2', data: { titulo: 'Válida 2', _updatedAt: 9000 } },
      ],
    });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).erro, 'validacao');
    assert.equal(db.doc(GID, 'tarefas', 'valida1'), undefined);
    assert.equal(db.doc(GID, 'tarefas', 'valida2'), undefined);
    assert.equal(db.changeLog.length, 0);
  });

  it('validações: col contabilidade/desconhecida, id inválido, data inválida, updatedAt não numérico/absurdo, >50 ops, JSON inválido → 400', async () => {
    const db = ambiente();
    const casos: unknown[] = [
      { gabineteId: GID, ops: [{ kind: 'set', col: 'contabilidade', id: 'x1', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'assuntosGeral', id: 'x1', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'id com espaco', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: 'texto' }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { _updatedAt: 'ontem' } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { _updatedAt: 9007199254740991 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { _updatedAt: MAX_UPDATED_AT_MS + 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { _updatedAt: -5 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { titulo: 'x'.repeat(300) } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { blob: 'x'.repeat(900001) } }] },
      { gabineteId: GID, ops: [{ kind: 'mover', col: 'tarefas', id: 'x1' }] },
      { gabineteId: GID, ops: [{ kind: 'delete', col: 'tarefas', id: 123 }] },
      { gabineteId: GID, ops: [null] },
      { gabineteId: GID, ops: [] },
      { gabineteId: GID, ops: Array.from({ length: 51 }, (_, i) => ({ kind: 'delete', col: 'actas', id: `a${i}` })) },
      { gabineteId: 'shared', ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] },
    ];
    for (const body of casos) {
      const r = await post(db, 'u_dono', body);
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 120));
      assert.equal((await r.json()).erro, 'validacao');
    }
    for (const raw of ['{nao e json', 'null', '[]', '"texto"']) {
      const rJson = await post(db, 'u_dono', raw);
      assert.equal(rJson.status, 400, raw);
      assert.equal((await rJson.json()).erro, 'validacao');
    }
    const rGrande = await post(db, 'u_dono', JSON.stringify({ gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { blob: 'x'.repeat(2_000_100) } }] }));
    assert.equal(rGrande.status, 413);
    assert.equal(db.changeLog.length, 0);
  });

  it('_updatedAt no máximo são é aceite e fica gravado', async () => {
    const db = ambiente();
    const r = await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't1', data: { titulo: 'Máximo', _updatedAt: MAX_UPDATED_AT_MS } }] });
    assert.equal(r.status, 200);
    assert.equal(db.doc(GID, 'tarefas', 't1')!.updated_at, MAX_UPDATED_AT_MS);
    assert.equal((await r.json()).resultados[0].status, 'ok');
  });

  it('cursor global: POST devolve MAX(seq) global (mesmo sem alterações) e nunca recua', async () => {
    const db = ambiente();
    const p1 = await (await post(db, 'u_dono', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Nova', _updatedAt: 4000 } }] })).json();
    assert.equal(p1.seq, 1);
    // outro gabinete escreve → seq global passa a 2, o máximo do GID continua 1
    const p2 = await (await post(db, 'u_outro', { gabineteId: GID2, ops: [{ kind: 'set', col: 'tarefas', id: 'x2', data: { titulo: 'Outro', _updatedAt: 4000 } }] })).json();
    assert.equal(p2.seq, 2);
    // POST no GID que não altera nada (obsoleto) → devolve o cursor GLOBAL 2, não o máximo do GID (1)
    const p3 = await (await post(db, 'u_dono', { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Velha', _updatedAt: 1000 } }] })).json();
    assert.equal(p3.resultados[0].status, 'obsoleto');
    assert.equal(p3.seq, 2);
    // GET snapshot do GID também devolve o cursor global 2
    const g = await (await get(db, 'u_dono', { gabinete: GID })).json();
    assert.equal(g.seq, 2);
    // GET delta com desde acima do máximo global: nunca recua
    const d = await (await get(db, 'u_dono', { gabinete: GID, desde: 50 })).json();
    assert.equal(d.seq, 50);
    assert.deepEqual(d.docs, []);
  });

  it('GET desde=seq devolve alterações e apagados; polling sem alterações mantém seq; bootstrap → reset', async () => {
    const db = ambiente();
    const p1 = await (await post(db, 'u_contab', {
      gabineteId: GID,
      ops: [
        { kind: 'set', col: 'tarefas', id: 't4', data: { titulo: 'Nova', _updatedAt: 4000 } },
        { kind: 'delete', col: 'actas', id: 'a1' },
      ],
    })).json();
    assert.equal(p1.seq, 2);
    // polling sem alterações
    const sem = await (await get(db, 'u_estag', { gabinete: GID, desde: 2 })).json();
    assert.equal(sem.seq, 2);
    assert.deepEqual(sem.docs, []);
    assert.equal(sem.hasMore, false);
    // desde 0: vê set + delete
    const delta = await (await get(db, 'u_estag', { gabinete: GID, desde: 0 })).json();
    assert.equal(delta.seq, 2);
    assert.equal(delta.docs.length, 2);
    const porChave = Object.fromEntries(delta.docs.map((d: { col: string; id: string; op: string; data: unknown }) => [`${d.col}/${d.id}`, d]));
    assert.equal(porChave['tarefas/t4'].op, 'set');
    assert.deepEqual(porChave['tarefas/t4'].data, { titulo: 'Nova', _updatedAt: 4000 });
    assert.deepEqual(porChave['actas/a1'], { col: 'actas', id: 'a1', data: null, updatedAt: porChave['actas/a1'].updatedAt, op: 'delete' });
    // delta pagina (limit 1)
    const d1 = await (await get(db, 'u_estag', { gabinete: GID, desde: 0, limit: 1 })).json();
    assert.equal(d1.docs.length, 1);
    assert.equal(d1.hasMore, true);
    assert.equal(d1.seq, 1);
    const d2 = await (await get(db, 'u_estag', { gabinete: GID, desde: 1, limit: 1 })).json();
    assert.equal(d2.docs.length, 1);
    assert.equal(d2.hasMore, false);
    assert.equal(d2.seq, 2);
    // estagiária: change_log de cofre escrito por admin não é exposto
    await post(db, 'u_contab', { gabineteId: GID, ops: [{ kind: 'set', col: 'cofre', id: 'cf1', data: { titulo: 'Cofre 2', cipher: { iv: 'z' }, _updatedAt: 9000 } }] });
    const dEstag = await (await get(db, 'u_estag', { gabinete: GID, desde: 2 })).json();
    assert.equal(dEstag.seq, 3);
    assert.ok(!dEstag.docs.some((d: { col: string }) => d.col === 'cofre'));
    const dAdmin = await (await get(db, 'u_admin', { gabinete: GID, desde: 2 })).json();
    assert.ok(dAdmin.docs.some((d: { col: string; id: string }) => d.col === 'cofre' && d.id === 'cf1'));
    // bootstrap → reset:true
    db.seq += 1;
    db.changeLog.push({ seq: db.seq, gabinete_id: GID, col: 'bootstrap', doc_id: GID, op: 'set', updated_at: Date.now() });
    const reset = await (await get(db, 'u_admin', { gabinete: GID, desde: 3 })).json();
    assert.equal(reset.reset, true);
    assert.deepEqual(reset.docs, []);
    assert.equal(reset.seq, 4);
  });

  it('delta limitado por bytes: para antes do orçamento e não perde linhas no poll seguinte', async () => {
    const db = new FakeD1();
    db.semearGabinete(meta(GID));
    const grande = 'z'.repeat(700_000);
    db.changeLog.push(
      { seq: 1, gabinete_id: GID, col: 'tarefas', doc_id: 'd1', op: 'set', updated_at: 1 },
      { seq: 2, gabinete_id: GID, col: 'tarefas', doc_id: 'd2', op: 'set', updated_at: 2 },
      { seq: 3, gabinete_id: GID, col: 'tarefas', doc_id: 'd3', op: 'set', updated_at: 3 },
    );
    db.seq = 3;
    db.semearDoc(GID, 'tarefas', 'd1', { blob: grande, _updatedAt: 1 }, 1);
    db.semearDoc(GID, 'tarefas', 'd2', { blob: grande, _updatedAt: 2 }, 2);
    db.semearDoc(GID, 'tarefas', 'd3', { blob: grande, _updatedAt: 3 }, 3);
    const p1 = await (await get(db, 'u_admin', { gabinete: GID, desde: 0 })).json();
    assert.deepEqual(p1.docs.map((d: { id: string }) => d.id), ['d1', 'd2']);
    assert.equal(p1.seq, 2);
    assert.equal(p1.hasMore, true);
    const p2 = await (await get(db, 'u_admin', { gabinete: GID, desde: p1.seq })).json();
    assert.deepEqual(p2.docs.map((d: { id: string }) => d.id), ['d3']);
    assert.equal(p2.seq, 3);
    assert.equal(p2.hasMore, false);
  });

  it('desde abaixo de meta.sync_floor → reset:true', async () => {
    const db = ambiente();
    db.meta.set('sync_floor', '100');
    const r = await (await get(db, 'u_admin', { gabinete: GID, desde: 50 })).json();
    assert.equal(r.reset, true);
    assert.deepEqual(r.docs, []);
    assert.ok(r.seq >= 100, 'seq nunca recua');
    const ok = await (await get(db, 'u_admin', { gabinete: GID, desde: 100 })).json();
    assert.equal(ok.reset, undefined);
    assert.deepEqual(ok.docs, []);
  });

  it('delta também filtra pelo gabinete (não vaza alterações de outro gabinete)', async () => {
    const db = ambiente();
    const t = await tokenDe('u_dono');
    const req = new Request('http://localhost/api/db/ops', {
      method: 'POST', headers: { Origin: ORIGEM, Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ gabineteId: GID2, ops: [{ kind: 'set', col: 'tarefas', id: 'x2', data: { titulo: 'Só GID2', _updatedAt: 5000 } }] }),
    });
    assert.equal((await rotaOps({ request: req, env: envDe(db) } as never)).status, 403); // u_dono não é membro do GID2
    await post(db, 'u_outro', { gabineteId: GID2, ops: [{ kind: 'set', col: 'tarefas', id: 'x2', data: { titulo: 'Só GID2', _updatedAt: 5000 } }] });
    const r = await (await get(db, 'u_dono', { gabinete: GID, desde: 0 })).json();
    assert.deepEqual(r.docs, []);
    assert.equal(r.seq, 0);
    // o snapshot completo do GID, esse, devolve o cursor global (1) mesmo sem alterações do GID
    const g = await (await get(db, 'u_dono', { gabinete: GID })).json();
    assert.equal(g.seq, 1);
  });
});

describe('api/db — rate limit e abuso', () => {
  it('GET acima do limite por uid → 429 demasiados_pedidos; outro uid continua a ler', async () => {
    const db = ambiente();
    const token = await tokenDe('u_nao_membro');
    for (let i = 0; i < LIMITES_RATE.getUid; i++) {
      const r = await get(db, null, { gabinete: GID }, {}, token);
      assert.equal(r.status, 403, `pedido ${i + 1}`); // autenticado, mas sem permissão
    }
    const bloqueado = await get(db, null, { gabinete: GID }, {}, token);
    assert.equal(bloqueado.status, 429);
    assert.equal((await bloqueado.json()).erro, 'demasiados_pedidos');
    // outro uid não é afetado
    assert.equal((await get(db, 'u_admin', { gabinete: GID })).status, 200);
    limparRateLimit();
    assert.equal((await get(db, null, { gabinete: GID }, {}, token)).status, 403);
  });

  it('POST acima do limite por uid → 429 sem escrever', async () => {
    const db = ambiente();
    const token = await tokenDe('u_nao_membro');
    const body = { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] };
    for (let i = 0; i < LIMITES_RATE.postUid; i++) {
      const r = await post(db, null, body, {}, token);
      assert.equal(r.status, 403, `pedido ${i + 1}`);
    }
    const bloqueado = await post(db, null, body, {}, token);
    assert.equal(bloqueado.status, 429);
    assert.equal((await bloqueado.json()).erro, 'demasiados_pedidos');
    assert.ok(db.doc(GID, 'actas', 'a1'));
    limparRateLimit();
    assert.equal((await post(db, null, body, {}, token)).status, 403);
  });

  it('GET acima do limite por IP → 429 mesmo com uids diferentes', async () => {
    limparRateLimit();
    const db = ambiente();
    const tokens: string[] = [];
    for (let i = 0; i < 7; i++) tokens.push(await tokenDe(`u_ip_${i}`));
    let enviados = 0;
    outer:
    for (const token of tokens) {
      // 100 pedidos por uid (< 120) × 6 uids = 600 = limite por IP
      for (let k = 0; k < 100; k++) {
        if (enviados >= LIMITES_RATE.getIp) break outer;
        const r = await get(db, null, { gabinete: GID }, { 'CF-Connecting-IP': '203.0.113.9' }, token);
        assert.equal(r.status, 403, `pedido ${enviados + 1}`);
        enviados++;
      }
    }
    assert.equal(enviados, LIMITES_RATE.getIp);
    const bloqueado = await get(db, null, { gabinete: GID }, { 'CF-Connecting-IP': '203.0.113.9' }, tokens[6]);
    assert.equal(bloqueado.status, 429);
    // outro IP não é afetado
    const outroIp = await get(db, 'u_admin', { gabinete: GID }, { 'CF-Connecting-IP': '198.51.100.7' });
    assert.equal(outroIp.status, 200);
    limparRateLimit();
  });
});
