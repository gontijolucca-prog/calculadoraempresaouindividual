/**
 * api/db.ts — GET /api/db/snapshot e POST /api/db/ops com FakeD1 + ID token real
 * assinado em teste (RS256/JWKS falso). Cobre permissões, paginação, delta,
 * change_log, upsert condicional, lote atómico e erros permanentes.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestGet, onRequestPost, onRequestOptions } from './api/db';
import { FakeD1 } from './_d1Fake';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';
import type { GabineteMeta } from './_acessoD1';

const GID = 'gab_abc12345';
const GID2 = 'gab_outro1234';
const ORIGEM = 'https://estudo360.pt';

const meta = (id: string, owner = 'u_dono'): GabineteMeta => ({
  id,
  nome: 'Gabinete Teste',
  nif: '500000000',
  ownerUid: owner,
  ownerEmail: 'dono@exemplo.invalid',
  createdAt: 1,
  updatedAt: 2,
  memberUids: [owner, 'u_admin', 'u_contab', 'u_estag', 'u_cofre', 'u_leitura', 'u_apagar', 'u_legado'],
  members: {
    [owner]: { role: 'admin', addedAt: 1, email: '' },
    u_admin: { role: 'admin', addedAt: 1, email: '' },
    u_contab: { role: 'contabilista', addedAt: 1, email: '' },
    u_estag: { role: 'estagiaria', addedAt: 1, email: '' },
    u_cofre: { role: 'custom:cofre', addedAt: 1, email: '' },
    u_leitura: { role: 'custom:leit', addedAt: 1, email: '' },
    u_apagar: { role: 'custom:apag', addedAt: 1, email: '' },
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

async function tokenDe(uid: string, claims: Record<string, unknown> = {}): Promise<string> {
  return assinarTokenTeste(chaves, payloadTokenTeste(uid, claims));
}

function envDe(db: FakeD1 | undefined) {
  return { FIREBASE_PROJECT_ID: 'estudo360-app', ...(db ? { DATA_DB: db } : {}) };
}

async function get(db: FakeD1 | undefined, uid: string | null, params: Record<string, string | number>, headers: Record<string, string> = {}) {
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)]))).toString();
  const h: Record<string, string> = { Origin: ORIGEM, ...headers };
  if (uid) h.Authorization = `Bearer ${await tokenDe(uid)}`;
  const request = new Request(`http://localhost/api/db/snapshot?${qs}`, { headers: h });
  return onRequestGet({ request, env: envDe(db) } as never);
}

async function post(db: FakeD1 | undefined, uid: string | null, body: unknown, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { Origin: ORIGEM, 'Content-Type': 'application/json', ...headers };
  if (uid) h.Authorization = `Bearer ${await tokenDe(uid)}`;
  const request = new Request('http://localhost/api/db/ops', {
    method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return onRequestPost({ request, env: envDe(db) } as never);
}

describe('api/db — autenticação e erros base', () => {
  it('GET/POST sem token ou token inválido → 401', async () => {
    const db = ambiente();
    assert.equal((await get(db, null, { gabinete: GID })).status, 401);
    const r = await onRequestGet({ request: new Request(`http://localhost/api/db/snapshot?gabinete=${GID}`, { headers: { Origin: ORIGEM, Authorization: 'Bearer invalido' } }), env: envDe(db) } as never);
    assert.equal(r.status, 401);
    assert.equal((await post(db, null, { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] })).status, 401);
  });

  it('POST com origem não autorizada → 403 origem_nao_autorizada', async () => {
    const db = ambiente();
    const r = await post(db, 'u_dono', { gabineteId: GID, ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] }, { Origin: 'https://evil.invalid' });
    assert.equal(r.status, 403);
    assert.equal((await r.json()).erro, 'origem_nao_autorizada');
  });

  it('sem binding DATA_DB → 503', async () => {
    const r = await get(undefined, 'u_dono', { gabinete: GID });
    assert.equal(r.status, 503);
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
    do {
      const params: Record<string, string | number> = { gabinete: GID, limit: 2 };
      if (cursor) params.cursor = cursor;
      const b = await (await get(db, 'u_admin', params)).json();
      for (const d of b.docs) vistos.push(`${d.col}/${d.id}`);
      cursor = b.cursor;
      paginas++;
      assert.ok(paginas <= 10);
    } while (cursor);
    assert.equal(paginas, 4); // 7 docs / 2 = 3 páginas + ... (3,3,1 → 3 páginas) → na verdade 7 docs: 2+2+2+1 = 4
    assert.deepEqual(vistos, ['actas/a1', 'clientes/c1', 'cofre/cf1', 'meta/quadroVisiveis', 'tarefas/t1', 'tarefas/t2', 'tarefas/t3']);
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
    // sem gabinete criado; namespace legado gabinete/{uid}
    const token = await tokenDe(uidLegado);
    const request = new Request(`http://localhost/api/db/snapshot?gabinete=${uidLegado}`, { headers: { Origin: ORIGEM, Authorization: `Bearer ${token}` } });
    const r = await onRequestGet({ request, env: envDe(db) } as never);
    assert.equal(r.status, 200);
    assert.deepEqual((await r.json()).docs, []);
    // outro utilizador não pode usar o namespace dele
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

  it('validações: col contabilidade/desconhecida, id inválido, data inválida, updatedAt não numérico, >50 ops, JSON inválido → 400', async () => {
    const db = ambiente();
    const casos: unknown[] = [
      { gabineteId: GID, ops: [{ kind: 'set', col: 'contabilidade', id: 'x1', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'assuntosGeral', id: 'x1', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'id com espaco', data: { a: 1 } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: 'texto' }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { _updatedAt: 'ontem' } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { titulo: 'x'.repeat(300) } }] },
      { gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { blob: 'x'.repeat(900001) } }] },
      { gabineteId: GID, ops: [{ kind: 'mover', col: 'tarefas', id: 'x1' }] },
      { gabineteId: GID, ops: [] },
      { gabineteId: GID, ops: Array.from({ length: 51 }, (_, i) => ({ kind: 'delete', col: 'actas', id: `a${i}` })) },
      { gabineteId: 'shared', ops: [{ kind: 'delete', col: 'actas', id: 'a1' }] },
    ];
    for (const body of casos) {
      const r = await post(db, 'u_dono', body);
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 120));
      assert.equal((await r.json()).erro, 'validacao');
    }
    const rJson = await post(db, 'u_dono', '{nao e json');
    assert.equal(rJson.status, 400);
    const rGrande = await post(db, 'u_dono', JSON.stringify({ gabineteId: GID, ops: [{ kind: 'set', col: 'tarefas', id: 'x1', data: { blob: 'x'.repeat(2_000_100) } }] }));
    assert.equal(rGrande.status, 413);
    assert.equal(db.changeLog.length, 0);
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

  it('desde abaixo de meta.sync_floor → reset:true', async () => {
    const db = ambiente();
    db.meta.set('sync_floor', '100');
    const r = await (await get(db, 'u_admin', { gabinete: GID, desde: 50 })).json();
    assert.equal(r.reset, true);
    assert.deepEqual(r.docs, []);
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
    assert.equal((await onRequestPost({ request: req, env: envDe(db) } as never)).status, 403); // u_dono não é membro do GID2
    await post(db, 'u_outro', { gabineteId: GID2, ops: [{ kind: 'set', col: 'tarefas', id: 'x2', data: { titulo: 'Só GID2', _updatedAt: 5000 } }] });
    const r = await (await get(db, 'u_dono', { gabinete: GID, desde: 0 })).json();
    assert.deepEqual(r.docs, []);
    assert.equal(r.seq, 0);
  });
});

describe('api/db — CORS', () => {
  it('OPTIONS devolve métodos GET/POST e origem permitida', async () => {
    const r = await onRequestOptions({ request: new Request('http://localhost/api/db/ops', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never);
    assert.equal(r.status, 204);
    assert.match(r.headers.get('Access-Control-Allow-Methods') || '', /GET/);
    assert.match(r.headers.get('Access-Control-Allow-Methods') || '', /POST/);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGEM);
  });
});
