/**
 * F3 (dados/API): /api/gabinetes, /api/gabinetes/settings, /api/empresas,
 * /api/acesso-gabinete, /api/public-propostas e /api/perfil-tecnico.
 * Usa FakeD1 + tokens RS256/JWKS falsos (como api-db.test.ts) e cobre
 * feliz, negado, validação, concorrência e idempotência.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest as gabRequest, onRequestGet as gabGet, onRequestPost as gabPost, onRequestOptions as gabOptions } from './api/gabinetes';
import { onRequest as settingsRequest } from './api/gabinetes/settings';
import {
  onRequest as empresasRequest, stripSaftXmlForCloud, dividirEmChunks, MAX_EMPRESAS, LIMITE_CHUNK_BYTES,
} from './api/empresas';
import { onRequest as acessoRequest } from './api/acesso-gabinete';
import {
  onRequest as propostasRequest, isValidPublicDeck, novoSlugPublico, SLUG_RE, SHARE_MS, MAX_DECK_CHARS,
} from './api/public-propostas';
import { onRequest as perfilRequest } from './api/perfil-tecnico';
import { FakeD1 } from './_d1Fake';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';
import { limparRateLimitsF3, lerCorpoJson, criarLimitador, idGabineteValido } from './_apiF3';
import type { PagesFunction } from './_apiF3';
import { MAX_UPDATED_AT_MS } from './_d1';
import type { GabineteMeta } from './_acessoD1';

const GID = 'gab_abc12345';
const GID2 = 'gab_outro1234';
const TEC_UID = 'emp_tec1';
const TEC_CRED = 'cred_tec1';
const TEC_REV_UID = 'emp_tec_rev';
const TEC_REV_CRED = 'cred_tec_rev';
const ORIGEM = 'https://estudo360.pt';

function metaBase(id: string, owner = 'u_dono'): GabineteMeta {
  const email = `${owner}@exemplo.invalid`;
  const memberUids = [owner, 'u_admin', 'u_admin2', 'u_contab', 'u_estag', 'u_gestor', 'u_semperm'];
  return {
    id,
    nome: 'Gabinete Teste',
    nif: '500000000',
    ownerUid: owner,
    ownerEmail: email,
    createdAt: 1,
    updatedAt: 10,
    memberUids,
    members: {
      [owner]: { role: 'admin', addedAt: 1, email },
      u_admin: { role: 'admin', addedAt: 2, email: 'u_admin@exemplo.invalid' },
      u_admin2: { role: 'admin', addedAt: 2, email: 'u_admin2@exemplo.invalid' },
      u_contab: { role: 'contabilista', addedAt: 3, email: 'contab@exemplo.invalid' },
      u_estag: { role: 'estagiaria', addedAt: 4, email: 'estag@exemplo.invalid' },
      u_gestor: { role: 'custom:gestor', addedAt: 5, email: 'gestor@exemplo.invalid' },
      u_semperm: { role: 'custom:leitura', addedAt: 6, email: 'leitura@exemplo.invalid' },
    },
    customRoles: {
      'custom:gestor': { nome: 'Gestor', permissoes: ['gerir-equipa', 'gerir-gabinete'], createdAt: 5, createdBy: 'owner' },
      'custom:leitura': { nome: 'Leitura', permissoes: ['editar-operacional'], createdAt: 6, createdBy: 'owner' },
    },
    extra: {},
  };
}

function ambiente(): FakeD1 {
  const db = new FakeD1();
  const m1 = metaBase(GID);
  m1.extra = {
    inviteEmails: ['estag@exemplo.invalid', 'manter@exemplo.invalid'],
    invites: [{ email: 'estag@exemplo.invalid', role: 'estagiaria' }, { email: 'manter@exemplo.invalid', role: 'contabilista' }],
    inviteRoles: { 'estag@exemplo.invalid': 'estagiaria', 'manter@exemplo.invalid': 'contabilista' },
    inviteExpiries: { 'estag@exemplo.invalid': 123, 'manter@exemplo.invalid': 456 },
    legadoExtra: 'x',
  };
  db.semearGabinete(m1);
  const m2 = metaBase(GID2, 'u_outro');
  m2.memberUids = ['u_outro'];
  m2.members = { u_outro: { role: 'admin', addedAt: 1, email: 'u_outro@exemplo.invalid' } };
  m2.customRoles = {};
  db.semearGabinete(m2);
  // Contas técnicas (membros do GID; revogada também consta como membro para provar que o perfil manda).
  db.gabMembros.push(
    { gabinete_id: GID, uid: TEC_UID, role: 'estagiaria', email: 'tec@exemplo.invalid', added_at: 9 },
    { gabinete_id: GID, uid: TEC_REV_UID, role: 'estagiaria', email: 'tec-rev@exemplo.invalid', added_at: 9 },
  );
  db.semearPerfilTecnico(TEC_UID, {
    credentialId: TEC_CRED, gabineteId: GID, status: 'active', nome: 'Técnico', email: 'tec@exemplo.invalid',
    role: 'estagiaria', createdAt: 7, updatedAt: 8, data: { credentialId: TEC_CRED, gabineteId: GID },
  });
  db.semearPerfilTecnico(TEC_REV_UID, { credentialId: TEC_REV_CRED, gabineteId: GID, status: 'revoked' });
  return db;
}

let chaves: ChavesTeste;
const fetchOriginal = globalThis.fetch;

before(async () => {
  chaves = await gerarChavesTeste('kid-f3a');
  globalThis.fetch = fetchJwksFalso([chaves]).fetchImpl;
  limparCacheJwks();
});
after(() => {
  globalThis.fetch = fetchOriginal;
  limparCacheJwks();
});
beforeEach(() => {
  limparRateLimitsF3();
});

async function tokenDe(uid: string, extras: Record<string, unknown> = {}): Promise<string> {
  return assinarTokenTeste(chaves, payloadTokenTeste(uid, extras));
}
async function tokenTecnico(uid = TEC_UID, cred = TEC_CRED, gid = GID): Promise<string> {
  return tokenDe(uid, { employeeOnly: true, credentialId: cred, gabineteId: gid });
}
function envDe(db: FakeD1 | undefined, extra: Record<string, unknown> = {}) {
  return { FIREBASE_PROJECT_ID: 'estudo360-app', ...(db ? { DATA_DB: db } : {}), ...extra };
}

interface OpcoesPedido {
  method?: string;
  url?: string;
  body?: unknown;
  token?: string;
  origin?: string | null;
  headers?: Record<string, string>;
  env: Record<string, unknown>;
}

async function chamar(handler: PagesFunction, o: OpcoesPedido): Promise<Response> {
  const method = o.method || 'GET';
  const headers: Record<string, string> = {};
  if (o.origin !== null) headers.Origin = o.origin ?? ORIGEM;
  if (o.token) headers.Authorization = `Bearer ${o.token}`;
  Object.assign(headers, o.headers || {});
  let body: BodyInit | undefined;
  if (o.body !== undefined) {
    headers['Content-Type'] = headers['Content-Type'] || 'application/json';
    body = typeof o.body === 'string' ? o.body : JSON.stringify(o.body);
  }
  const request = new Request(`http://localhost${o.url || '/api/x'}`, { method, headers, body });
  return handler({ request, env: o.env });
}

async function json(r: Response): Promise<Record<string, any>> {
  return (await r.json()) as Record<string, any>;
}

// ── Helpers / CORS / erros ─────────────────────────────────────────────────

describe('F3 API — CORS, 405, origem e erros base', () => {
  it('OPTIONS devolve 204 com origem permitida e métodos; origem má recebe a origem por omissão', async () => {
    const r = await gabOptions({ request: new Request('http://localhost/api/gabinetes', { method: 'OPTIONS', headers: { Origin: ORIGEM } }), env: {} } as never);
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), ORIGEM);
    assert.match(r.headers.get('Access-Control-Allow-Methods') || '', /GET, POST, OPTIONS/);
    const r2 = await gabOptions({ request: new Request('http://localhost/api/gabinetes', { method: 'OPTIONS', headers: { Origin: 'https://evil.invalid' } }), env: {} } as never);
    assert.equal(r2.status, 204);
    assert.equal(r2.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
  });

  it('método errado → 405 JSON com Allow', async () => {
    const db = ambiente();
    const r = await chamar(gabRequest, { method: 'PUT', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('Allow'), 'GET, POST, OPTIONS');
    assert.deepEqual(await json(r), { erro: 'metodo_nao_permitido' });
    const r2 = await chamar(acessoRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(r2.status, 405);
    assert.equal(r2.headers.get('Allow'), 'GET, OPTIONS');
    const r3 = await chamar(perfilRequest, { method: 'DELETE', env: envDe(db) });
    assert.equal(r3.status, 405);
    assert.equal(r3.headers.get('Allow'), 'GET, OPTIONS');
  });

  it('origem errada/sem origem em escrita → 403; leitura com origem má → 403; sem token → 401', async () => {
    const db = ambiente();
    const semOrigem = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token: await tokenDe('u_admin'), origin: null });
    assert.equal(semOrigem.status, 403);
    assert.deepEqual(await json(semOrigem), { erro: 'origem_nao_autorizada' });
    const maOrigem = await chamar(gabRequest, { method: 'GET', env: envDe(db), token: await tokenDe('u_admin'), origin: 'https://evil.invalid' });
    assert.equal(maOrigem.status, 403);
    const semToken = await chamar(gabRequest, { env: envDe(db) });
    assert.equal(semToken.status, 401);
    assert.deepEqual(await json(semToken), { erro: 'nao_autenticado' });
    const tokenMau = await chamar(gabRequest, { env: envDe(db), token: 'nao.e.token' });
    assert.equal(tokenMau.status, 401);
  });

  it('sem binding DATA_DB → 503 servico_indisponivel', async () => {
    const r = await chamar(gabRequest, { env: envDe(undefined), token: await tokenDe('u_admin') });
    assert.equal(r.status, 503);
    assert.deepEqual(await json(r), { erro: 'servico_indisponivel' });
  });

  it('falha interna da D1 → 500 com JSON consistente e sem vazar a mensagem', async () => {
    const db = new FakeD1();
    db.prepare = () => { throw new Error('segredo-interno-abc'); };
    const r = await chamar(gabRequest, { env: envDe(db), token: await tokenDe('u_dono') });
    assert.equal(r.status, 500);
    const texto = await r.text();
    assert.equal(JSON.parse(texto).erro, 'falha_ao_ler');
    assert.equal(texto.includes('segredo-interno-abc'), false);
  });
});

describe('_apiF3 — helpers partilhados', () => {
  it('lerCorpoJson limita tamanho, rejeita JSON inválido/não-objeto e aceita objeto', async () => {
    const grande = await lerCorpoJson(new Request('http://x', { method: 'POST', body: 'x'.repeat(50) }), 10);
    assert.deepEqual(grande, { ok: false, body: {}, status: 413, erro: 'pedido_demasiado_grande' });
    for (const raw of ['{x', '[]', 'null', '"texto"', '123']) {
      const r = await lerCorpoJson(new Request('http://x', { method: 'POST', body: raw }), 100);
      assert.deepEqual(r, { ok: false, body: {}, status: 400, erro: 'validacao' }, raw);
    }
    const ok = await lerCorpoJson(new Request('http://x', { method: 'POST', body: '{"a":1}' }), 100);
    assert.equal(ok.ok, true);
    assert.deepEqual(ok.body, { a: 1 });
  });

  it('criarLimitador conta por chave e janela; limparRateLimitsF3 repõe', () => {
    const lim = criarLimitador();
    for (let i = 0; i < 3; i++) assert.equal(lim.permitido('a', 3), true);
    assert.equal(lim.permitido('a', 3), false);
    assert.equal(lim.permitido('b', 3), true);
    limparRateLimitsF3();
    assert.equal(lim.permitido('a', 3), true);
  });

  it('idGabineteValido recusa shared/vazio/caracteres inválidos', () => {
    assert.equal(idGabineteValido(GID), true);
    assert.equal(idGabineteValido('u_legado_1'), true);
    assert.equal(idGabineteValido('shared'), false);
    assert.equal(idGabineteValido(''), false);
    assert.equal(idGabineteValido('a b'), false);
    assert.equal(idGabineteValido('x'.repeat(129)), false);
    assert.equal(idGabineteValido(123), false);
  });
});

// ── /api/gabinetes ─────────────────────────────────────────────────────────

describe('api/gabinetes — leitura', () => {
  it('GET lista devolve os gabinetes onde é membro/dono, mais recentes primeiro', async () => {
    const db = ambiente();
    const r = await chamar(gabRequest, { url: '/api/gabinetes', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.deepEqual(j.meus.map((m: any) => m.id), [GID]);
    assert.equal(j.meus[0].members.u_admin.role, 'admin');
    assert.equal(j.meus[0].customRoles['custom:gestor'].nome, 'Gestor');
    // extra legado aparece no topo (forma Firestore), sem chave `extra`
    assert.deepEqual(j.meus[0].inviteEmails, ['estag@exemplo.invalid', 'manter@exemplo.invalid']);
    assert.equal('extra' in j.meus[0], false);

    const rOutro = await chamar(gabRequest, { url: '/api/gabinetes', env: envDe(db), token: await tokenDe('u_outro') });
    assert.deepEqual((await json(rOutro)).meus.map((m: any) => m.id), [GID2]);
    const rNovo = await chamar(gabRequest, { url: '/api/gabinetes', env: envDe(db), token: await tokenDe('u_novo') });
    assert.deepEqual((await json(rNovo)).meus, []);
  });

  it('GET ?id devolve GabineteMeta só a membros; inválido → 400; conta técnica restrita ao claim', async () => {
    const db = ambiente();
    const ok = await chamar(gabRequest, { url: `/api/gabinetes?id=${GID}`, env: envDe(db), token: await tokenDe('u_contab') });
    assert.equal(ok.status, 200);
    const meta = await json(ok);
    assert.equal(meta.id, GID);
    assert.equal(meta.ownerUid, 'u_dono');
    assert.equal(meta.nif, '500000000');
    assert.equal(meta.members.u_estag.role, 'estagiaria');
    assert.equal('extra' in meta, false);

    const negado = await chamar(gabRequest, { url: `/api/gabinetes?id=${GID}`, env: envDe(db), token: await tokenDe('u_outro') });
    assert.equal(negado.status, 403);
    assert.deepEqual(await json(negado), { erro: 'sem_permissao' });
    const shared = await chamar(gabRequest, { url: '/api/gabinetes?id=shared', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(shared.status, 400);
    const vazio = await chamar(gabRequest, { url: '/api/gabinetes?id=', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(vazio.status, 400);

    const tec = await chamar(gabRequest, { url: `/api/gabinetes?id=${GID}`, env: envDe(db), token: await tokenTecnico() });
    assert.equal(tec.status, 200);
    const tecOutro = await chamar(gabRequest, { url: `/api/gabinetes?id=${GID2}`, env: envDe(db), token: await tokenTecnico() });
    assert.equal(tecOutro.status, 403);
    const tecRev = await chamar(gabRequest, { url: `/api/gabinetes?id=${GID}`, env: envDe(db), token: await tokenTecnico(TEC_REV_UID, TEC_REV_CRED) });
    assert.equal(tecRev.status, 403);
  });

  it('GET ?id no namespace legado (id = uid sem doc) devolve meta de dono; outro uid → 403', async () => {
    const db = ambiente();
    const dono = await chamar(gabRequest, { url: '/api/gabinetes?id=u_legado', env: envDe(db), token: await tokenDe('u_legado') });
    assert.equal(dono.status, 200);
    const meta = await json(dono);
    assert.equal(meta.id, 'u_legado');
    assert.equal(meta.ownerUid, 'u_legado');
    const outro = await chamar(gabRequest, { url: '/api/gabinetes?id=u_legado', env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(outro.status, 403);
  });
});

describe('api/gabinetes — POST garantir_default / criar', () => {
  it('garantir_default cria gabinetes/{uid} uma vez (idempotente) e devolve null-ish criado=false na repetição', async () => {
    const db = ambiente();
    const token = await tokenDe('u_novo');
    const r1 = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token });
    assert.equal(r1.status, 200);
    const j1 = await json(r1);
    assert.equal(j1.ok, true);
    assert.equal(j1.id, 'u_novo');
    assert.equal(j1.criado, true);
    assert.equal(j1.gabinete.ownerUid, 'u_novo');
    assert.equal(j1.gabinete.members.u_novo.role, 'admin');
    assert.equal(j1.gabinete.nome, 'Gabinete de u_novo');
    assert.equal(db.gabinetes.size, 3);
    assert.equal(db.gabMembros.filter((m) => m.gabinete_id === 'u_novo').length, 1);

    const r2 = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token });
    assert.equal(r2.status, 200);
    const j2 = await json(r2);
    assert.equal(j2.id, 'u_novo');
    assert.equal(j2.criado, false);
    assert.equal(db.gabinetes.size, 3);
  });

  it('garantir_default não cria default se já for membro de outro gabinete', async () => {
    const db = ambiente();
    const r = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token: await tokenDe('u_estag') });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.id, GID);
    assert.equal(j.criado, false);
    assert.equal(db.gabinetes.size, 2);
  });

  it('garantir_default concorrente: duas chamadas ao mesmo tempo → 1 gabinete, 1 membro, ambos 200', async () => {
    const db = ambiente();
    const token = await tokenDe('u_corrida');
    const [a, b] = await Promise.all([
      chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token }),
      chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token }),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    assert.equal((await json(a)).id, 'u_corrida');
    assert.equal((await json(b)).id, 'u_corrida');
    assert.equal(db.gabinetes.has('u_corrida'), true);
    assert.equal(db.gabMembros.filter((m) => m.gabinete_id === 'u_corrida').length, 1);
  });

  it('conta técnica não cria gabinete: devolve o do claim se for membro; senão 403', async () => {
    const db = ambiente();
    const ok = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token: await tokenTecnico() });
    assert.equal(ok.status, 200);
    const j = await json(ok);
    assert.equal(j.id, GID);
    assert.equal(j.criado, false);

    db.semearPerfilTecnico('emp_sem', { credentialId: 'cred_sem', gabineteId: GID2, status: 'active' });
    const negado = await chamar(gabRequest, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token: await tokenTecnico('emp_sem', 'cred_sem', GID2) });
    assert.equal(negado.status, 403);
    assert.equal(db.gabinetes.size, 2);
  });

  it('criar gera gab_…, ignora uid/ownerUid do corpo e valida nome/nif', async () => {
    const db = ambiente();
    const token = await tokenDe('u_novo');
    const r = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token,
      body: { action: 'criar', nome: '  Escritório X  ', nif: ' 509999999 ', ownerUid: 'u_hacker', uid: 'u_hacker', role: 'admin' },
    });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.match(j.id, /^gab_[a-z0-9]{8,}$/);
    assert.equal(j.gabinete.ownerUid, 'u_novo');
    assert.equal(j.gabinete.nome, 'Escritório X');
    assert.equal(j.gabinete.nif, '509999999');
    assert.equal(j.gabinete.members.u_novo.role, 'admin');
    const row = db.gabinetes.get(j.id);
    assert.equal(row?.owner_uid, 'u_novo');

    const semNome = await chamar(gabRequest, { method: 'POST', body: { action: 'criar', nome: '   ' }, env: envDe(db), token });
    assert.equal(semNome.status, 200);
    assert.equal((await json(semNome)).gabinete.nome, 'Novo Gabinete');
    assert.equal(db.gabinetes.has('u_hacker'), false);

    const nomeMau = await chamar(gabRequest, { method: 'POST', body: { action: 'criar', nome: 123 }, env: envDe(db), token });
    assert.equal(nomeMau.status, 400);
    const nomeLongo = await chamar(gabRequest, { method: 'POST', body: { action: 'criar', nome: 'x'.repeat(201) }, env: envDe(db), token });
    assert.equal(nomeLongo.status, 400);
    const nifMau = await chamar(gabRequest, { method: 'POST', body: { action: 'criar', nif: 123 }, env: envDe(db), token });
    assert.equal(nifMau.status, 400);
  });

  it('conta técnica não pode criar gabinete; ação inválida/JSON inválido → 400', async () => {
    const db = ambiente();
    const tec = await chamar(gabRequest, { method: 'POST', body: { action: 'criar', nome: 'X' }, env: envDe(db), token: await tokenTecnico() });
    assert.equal(tec.status, 403);
    const token = await tokenDe('u_admin');
    const invalida = await chamar(gabRequest, { method: 'POST', body: { action: 'apagar_tudo' }, env: envDe(db), token });
    assert.equal(invalida.status, 400);
    const jsonMau = await chamar(gabRequest, { method: 'POST', body: '{nao json', env: envDe(db), token });
    assert.equal(jsonMau.status, 400);
    const semAction = await chamar(gabRequest, { method: 'POST', body: {}, env: envDe(db), token });
    assert.equal(semAction.status, 400);
  });
});

describe('api/gabinetes — POST equipa/cargos', () => {
  it('atualizar_cargo: dono/admin mudam; custom com gerir-equipa/contab/estagiária → 403; dono protegido', async () => {
    const db = ambiente();
    const dono = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'ESTAG@exemplo.invalid', role: 'contabilista' },
    });
    assert.equal(dono.status, 200);
    const j = await json(dono);
    assert.equal(j.alterado, true);
    assert.equal(j.gabinete.members.u_estag.role, 'contabilista');
    assert.equal(db.gabMembros.find((m) => m.gabinete_id === GID && m.uid === 'u_estag')?.role, 'contabilista');
    assert.ok(Number(db.gabinetes.get(GID)?.updated_at) > 10);

    const admin = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'contab@exemplo.invalid', role: 'custom:gestor', uid: 'u_contab' },
    });
    assert.equal(admin.status, 200);
    assert.equal((await json(admin)).gabinete.members.u_contab.role, 'custom:gestor');

    // cargo personalizado com gerir-equipa NÃO altera membros (anti-escalada)
    const gestor = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_gestor'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'estag@exemplo.invalid', role: 'admin' },
    });
    assert.equal(gestor.status, 403);
    assert.equal(db.gabMembros.find((m) => m.gabinete_id === GID && m.uid === 'u_estag')?.role, 'contabilista');

    for (const uid of ['u_contab', 'u_estag']) {
      const r = await chamar(gabRequest, {
        method: 'POST', env: envDe(db), token: await tokenDe(uid),
        body: { action: 'atualizar_cargo', gabineteId: GID, email: 'estag@exemplo.invalid', role: 'admin' },
      });
      assert.equal(r.status, 403);
    }
    const donoAlvo = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'u_dono@exemplo.invalid', role: 'estagiaria' },
    });
    assert.equal(donoAlvo.status, 403);
    const donoPorUid = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'qualquer@exemplo.invalid', role: 'estagiaria', uid: 'u_dono' },
    });
    assert.equal(donoPorUid.status, 403);
    const cargoInvalido = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'estag@exemplo.invalid', role: 'custom:nao-existe' },
    });
    assert.equal(cargoInvalido.status, 400);
    const inexistente = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'ninguem@exemplo.invalid', role: 'contabilista' },
    });
    assert.equal(inexistente.status, 200);
    assert.equal((await json(inexistente)).alterado, false);
    const naoMembro = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_outro'),
      body: { action: 'atualizar_cargo', gabineteId: GID, email: 'estag@exemplo.invalid', role: 'admin' },
    });
    assert.equal(naoMembro.status, 403);
  });

  it('remover_membro: remove por uid/email, limpa convites legados e protege dono/admins', async () => {
    const db = ambiente();
    const r = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'ESTAG@exemplo.invalid', uid: 'u_estag' },
    });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.deepEqual(j.removidos, ['u_estag']);
    assert.equal(j.gabinete.memberUids.includes('u_estag'), false);
    assert.equal(j.gabinete.members.u_estag, undefined);
    assert.equal(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_estag'), false);
    assert.deepEqual(j.gabinete.inviteEmails, ['manter@exemplo.invalid']);
    assert.deepEqual(j.gabinete.invites.map((i: any) => i.email), ['manter@exemplo.invalid']);
    assert.deepEqual(Object.keys(j.gabinete.inviteRoles), ['manter@exemplo.invalid']);
    assert.deepEqual(Object.keys(j.gabinete.inviteExpiries), ['manter@exemplo.invalid']);
    assert.equal(j.gabinete.legadoExtra, 'x');

    const dono = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'u_dono@exemplo.invalid', uid: 'u_dono' },
    });
    assert.equal(dono.status, 403);
    const gestor = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_gestor'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'contab@exemplo.invalid' },
    });
    assert.equal(gestor.status, 403);
    const adminRemoveAdmin = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'u_admin2@exemplo.invalid', uid: 'u_admin2' },
    });
    assert.equal(adminRemoveAdmin.status, 403);
    assert.equal(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_admin2'), true);
    const adminRemoveNormal = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'contab@exemplo.invalid' },
    });
    assert.equal(adminRemoveNormal.status, 200);
    assert.deepEqual((await json(adminRemoveNormal)).removidos, ['u_contab']);
    const donoRemoveAdmin = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'u_admin2@exemplo.invalid' },
    });
    assert.equal(donoRemoveAdmin.status, 200);
    const naoExiste = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'remover_membro', gabineteId: GID, email: 'ninguem@exemplo.invalid' },
    });
    assert.equal(naoExiste.status, 200);
    assert.deepEqual((await json(naoExiste)).removidos, []);
    const vazio = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: { action: 'remover_membro', gabineteId: GID },
    });
    assert.equal(vazio.status, 400);
  });

  it('guardar_cargos: substitui o mapa (dono/admin); custom/contab/estag → 403; validações', async () => {
    const db = ambiente();
    const cargos = {
      'custom:novo': { nome: 'Novo', permissoes: ['editar-operacional', 'ver-contabilidade'], createdAt: 123, createdBy: 'owner' },
    };
    const r = await chamar(gabRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_admin'), body: { action: 'guardar_cargos', gabineteId: GID, cargos } });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.deepEqual(Object.keys(j.gabinete.customRoles), ['custom:novo']);
    assert.deepEqual(j.gabinete.customRoles['custom:novo'].permissoes, ['editar-operacional', 'ver-contabilidade']);
    assert.equal(db.gabCargos.filter((c) => c.gabinete_id === GID).length, 1);
    assert.equal(db.gabCargos.find((c) => c.gabinete_id === GID)?.role_id, 'custom:novo');

    // Repor cargos originais para os testes de negado
    const db2 = ambiente();
    const negado = await chamar(gabRequest, { method: 'POST', env: envDe(db2), token: await tokenDe('u_gestor'), body: { action: 'guardar_cargos', gabineteId: GID, cargos } });
    assert.equal(negado.status, 403);
    const negado2 = await chamar(gabRequest, { method: 'POST', env: envDe(db2), token: await tokenDe('u_contab'), body: { action: 'guardar_cargos', gabineteId: GID, cargos } });
    assert.equal(negado2.status, 403);
    assert.equal(db2.gabCargos.filter((c) => c.gabinete_id === GID).length, 2);

    const dono = await chamar(gabRequest, { method: 'POST', env: envDe(db2), token: await tokenDe('u_dono'), body: { action: 'guardar_cargos', gabineteId: GID, cargos: {} } });
    assert.equal(dono.status, 200);
    assert.deepEqual((await json(dono)).gabinete.customRoles, {});
    assert.equal(db2.gabCargos.filter((c) => c.gabinete_id === GID).length, 0);

    const token = await tokenDe('u_dono');
    const invalidos: unknown[] = [
      { action: 'guardar_cargos', gabineteId: GID, cargos: [] },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'custom:x': { nome: '', permissoes: ['apagar'] } } },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'custom:x': { nome: 'X', permissoes: ['nao-existe'] } } },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'custom:x': { nome: 'X', permissoes: 'apagar' } } },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'mau id!': { nome: 'X', permissoes: [] } } },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'custom:x': { nome: 'X', permissoes: [], createdAt: MAX_UPDATED_AT_MS + 1 } } },
      { action: 'guardar_cargos', gabineteId: GID, cargos: { 'custom:x': { nome: 'X', permissoes: [], extra: 1 } } },
    ];
    for (const body of invalidos) {
      const rr = await chamar(gabRequest, { method: 'POST', env: envDe(db2), token, body });
      assert.equal(rr.status, 400);
    }
  });

  it('garantir_membros: adiciona/remove em lote, idempotente, remove ganha a adicionar; permissões e validações', async () => {
    const db = ambiente();
    const body = {
      action: 'garantir_membros', gabineteId: GID,
      adicionar: [{ uid: 'u_novo', email: 'Novo@Exemplo.invalid', role: 'contabilista' }],
      remover: ['u_estag', 'u_inexistente'],
    };
    const r = await chamar(gabRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_dono'), body });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.deepEqual(j.adicionados, ['u_novo']);
    assert.deepEqual(j.removidos, ['u_estag']);
    assert.equal(j.gabinete.members.u_novo.role, 'contabilista');
    assert.equal(j.gabinete.members.u_novo.email, 'novo@exemplo.invalid');
    assert.equal(j.gabinete.members.u_estag, undefined);
    assert.equal(j.gabinete.memberUids.includes('u_novo'), true);
    assert.equal(j.gabinete.memberUids.includes('u_estag'), false);
    assert.equal(db.gabMembros.filter((m) => m.gabinete_id === GID && m.uid === 'u_novo').length, 1);

    const repetido = await chamar(gabRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_dono'), body });
    assert.equal(repetido.status, 200);
    const jr = await json(repetido);
    assert.deepEqual(jr.adicionados, []);
    assert.deepEqual(jr.removidos, []);
    assert.equal(db.gabMembros.filter((m) => m.gabinete_id === GID && m.uid === 'u_novo').length, 1);

    const adminAdd = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'garantir_membros', gabineteId: GID, adicionar: [{ uid: 'u_outro_add', email: 'x@exemplo.invalid', role: 'estagiaria' }] },
    });
    assert.equal(adminAdd.status, 200);

    const adminRemoveAdmin = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'garantir_membros', gabineteId: GID, remover: ['u_admin2'] },
    });
    assert.equal(adminRemoveAdmin.status, 403);
    const gestorAdd = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_gestor'),
      body: { action: 'garantir_membros', gabineteId: GID, adicionar: [{ uid: 'u_x', email: 'x@exemplo.invalid', role: 'estagiaria' }] },
    });
    assert.equal(gestorAdd.status, 403);
    const gestorRemove = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_gestor'),
      body: { action: 'garantir_membros', gabineteId: GID, remover: ['u_contab'] },
    });
    assert.equal(gestorRemove.status, 403);
    assert.equal(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_contab'), true);
    const donoRemovido = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_admin'),
      body: { action: 'garantir_membros', gabineteId: GID, remover: ['u_dono'] },
    });
    assert.equal(donoRemovido.status, 403);

    // remove ganha a adicionar para o mesmo uid
    const ambos = await chamar(gabRequest, {
      method: 'POST', env: envDe(db), token: await tokenDe('u_dono'),
      body: {
        action: 'garantir_membros', gabineteId: GID,
        adicionar: [{ uid: 'u_contab', email: 'contab@exemplo.invalid', role: 'admin' }],
        remover: ['u_contab'],
      },
    });
    assert.equal(ambos.status, 200);
    const jb = await json(ambos);
    assert.equal(jb.gabinete.members.u_contab, undefined);
    assert.deepEqual(jb.adicionados, []);

    const invalidos: unknown[] = [
      { action: 'garantir_membros', gabineteId: GID, adicionar: [{ uid: 'u_y', email: 'y@exemplo.invalid', role: 'super' }] },
      { action: 'garantir_membros', gabineteId: GID, adicionar: [{ uid: 'uid inválido!', email: 'y@exemplo.invalid', role: 'admin' }] },
      { action: 'garantir_membros', gabineteId: GID, adicionar: [{ uid: 'u_y', email: 123, role: 'admin' }] },
      { action: 'garantir_membros', gabineteId: GID, remover: ['uid inválido!'] },
      { action: 'garantir_membros', gabineteId: GID, remover: 'u_estag' },
      { action: 'garantir_membros', gabineteId: GID, adicionar: 'não-array' },
    ];
    for (const b of invalidos) {
      const rr = await chamar(gabRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_dono'), body: b });
      assert.equal(rr.status, 400);
    }
  });

  it('rate limit: leitura 60/min e escrita 30/min por uid → 429', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    for (let i = 0; i < 60; i++) {
      const r = await chamar(gabGet, { url: '/api/gabinetes', env: envDe(db), token });
      assert.equal(r.status, 200);
    }
    const r61 = await chamar(gabGet, { url: '/api/gabinetes', env: envDe(db), token });
    assert.equal(r61.status, 429);
    assert.deepEqual(await json(r61), { erro: 'demasiados_pedidos' });

    limparRateLimitsF3();
    for (let i = 0; i < 30; i++) {
      const r = await chamar(gabPost, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token });
      assert.equal(r.status, 200);
    }
    const r31 = await chamar(gabPost, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token });
    assert.equal(r31.status, 429);
  });

  it('handlers nomeados equivalem à rota (GET/POST)', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const g = await chamar(gabGet, { url: '/api/gabinetes', env: envDe(db), token });
    assert.equal(g.status, 200);
    const p = await chamar(gabPost, { method: 'POST', body: { action: 'garantir_default' }, env: envDe(db), token });
    assert.equal(p.status, 200);
    const g2 = await gabGet({ request: new Request('http://localhost/api/gabinetes', { headers: { Origin: ORIGEM, Authorization: `Bearer ${token}` } }), env: envDe(db) } as never);
    assert.equal(g2.status, 200);
  });
});

// ── /api/gabinetes/settings ────────────────────────────────────────────────

describe('api/gabinetes/settings — gab_settings pricing', () => {
  it('GET sem valor → valor null; PUT admin grava; GET membro lê; PUT faz merge', async () => {
    const db = ambiente();
    const estag = await tokenDe('u_estag');
    const admin = await tokenDe('u_admin');
    const g0 = await chamar(settingsRequest, { url: `/api/gabinetes/settings?gabinete=${GID}&chave=pricing`, env: envDe(db), token: estag });
    assert.equal(g0.status, 200);
    assert.deepEqual(await json(g0), { ok: true, gabinete: GID, chave: 'pricing', valor: null, updatedAt: 0 });

    const p1 = await chamar(settingsRequest, {
      method: 'PUT', url: `/api/gabinetes/settings?gabinete=${GID}&chave=pricing`, env: envDe(db), token: admin,
      body: { valor: { contabilidadeEni: 90, contabilidadeLda: 160 } },
    });
    assert.equal(p1.status, 200);
    const j1 = await json(p1);
    assert.equal(j1.ok, true);
    assert.deepEqual(j1.valor, { contabilidadeEni: 90, contabilidadeLda: 160 });
    assert.ok(j1.updatedAt > 0);
    const row = [...db.gabSettings.values()].find((r) => r.gabinete_id === GID && r.chave === 'pricing');
    assert.deepEqual(JSON.parse(String(row?.valor)), { contabilidadeEni: 90, contabilidadeLda: 160 });

    const g1 = await chamar(settingsRequest, { url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token: estag });
    assert.equal(g1.status, 200);
    assert.deepEqual((await json(g1)).valor, { contabilidadeEni: 90, contabilidadeLda: 160 });

    const p2 = await chamar(settingsRequest, {
      method: 'PUT', url: '/api/gabinetes/settings', env: envDe(db), token: admin,
      body: { gabinete: GID, chave: 'pricing', valor: { contabilidadeEni: 100 } },
    });
    assert.equal(p2.status, 200);
    assert.deepEqual((await json(p2)).valor, { contabilidadeEni: 100, contabilidadeLda: 160 });

    // corpo = objeto de pricing diretamente (sem envelope `valor`)
    const p3 = await chamar(settingsRequest, {
      method: 'PUT', url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token: admin,
      body: { contabilidadeLda: 170 },
    });
    assert.equal(p3.status, 200);
    assert.deepEqual((await json(p3)).valor, { contabilidadeEni: 100, contabilidadeLda: 170 });
  });

  it('PUT: dono/admin/cargo com gerir-gabinete podem; contabilista/estagiária/custom sem permissão/não-membro → 403', async () => {
    const db = ambiente();
    for (const uid of ['u_dono', 'u_admin', 'u_gestor']) {
      const r = await chamar(settingsRequest, {
        method: 'PUT', url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token: await tokenDe(uid),
        body: { valor: { contabilidadeEni: 80 } },
      });
      assert.equal(r.status, 200, uid);
    }
    for (const uid of ['u_contab', 'u_estag', 'u_semperm', 'u_outro']) {
      const r = await chamar(settingsRequest, {
        method: 'PUT', url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token: await tokenDe(uid),
        body: { valor: { contabilidadeEni: 1 } },
      });
      assert.equal(r.status, 403, uid);
    }
    const negadoGet = await chamar(settingsRequest, { url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token: await tokenDe('u_outro') });
    assert.equal(negadoGet.status, 403);
  });

  it('validação: chave só pricing, gabinete válido, valor objeto plano limitado, origem/token', async () => {
    const db = ambiente();
    const token = await tokenDe('u_dono');
    const casos: string[] = [];
    const r = (url: string, body?: unknown, method = body === undefined ? 'GET' : 'PUT', tk = token) =>
      chamar(settingsRequest, { method, url, body, env: envDe(db), token: tk });
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}&chave=outra`)).status, 400);
    assert.equal((await r('/api/gabinetes/settings')).status, 400);
    assert.equal((await r('/api/gabinetes/settings?gabinete=shared')).status, 400);
    for (const valor of [[], { a: { b: 1 } }, { a: [1] }, { a: 'x'.repeat(501) }, { ['x'.repeat(32_100)]: 1 }, null]) {
      const rr = await r(`/api/gabinetes/settings?gabinete=${GID}`, { valor });
      assert.equal(rr.status, 400, JSON.stringify(valor).slice(0, 40));
    }
    const muitas = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`k${i}`, i]));
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}`, { valor: muitas })).status, 400);
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}`, {})).status, 400);
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}`, { gabinete: GID, chave: 'pricing' })).status, 400);
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}`, { valor: { a: 1 } }, 'PUT', '')).status, 401);
    const semOrigem = await chamar(settingsRequest, { method: 'PUT', url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(db), token, body: { valor: { a: 1 } }, origin: null });
    assert.equal(semOrigem.status, 403);
    assert.equal((await r(`/api/gabinetes/settings?gabinete=${GID}`)).status, 200);
    assert.equal(casos.length, 0);
  });

  it('métodos: POST → 405 Allow GET, PUT, OPTIONS; OPTIONS → 204; sem DATA_DB → 503', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const r = await chamar(settingsRequest, { method: 'POST', env: envDe(db), token, url: `/api/gabinetes/settings?gabinete=${GID}` });
    assert.equal(r.status, 405);
    assert.equal(r.headers.get('Allow'), 'GET, PUT, OPTIONS');
    const o = await chamar(settingsRequest, { method: 'OPTIONS', env: envDe(db) });
    assert.equal(o.status, 204);
    assert.match(o.headers.get('Access-Control-Allow-Methods') || '', /GET, PUT, OPTIONS/);
    const semDb = await chamar(settingsRequest, { url: `/api/gabinetes/settings?gabinete=${GID}`, env: envDe(undefined), token });
    assert.equal(semDb.status, 503);
  });
});

// ── /api/empresas ──────────────────────────────────────────────────────────

describe('api/empresas — helpers puros', () => {
  it('stripSaftXmlForCloud remove saftXml sem mutar; dividirEmChunks usa 20', () => {
    const original = [
      { id: 'a', nome: 'A', saftXml: '<saft/>' },
      { id: 'b', nome: 'B' },
      { id: 'c', nome: 'C', saftXml: '' },
    ];
    const cloud = stripSaftXmlForCloud(original);
    assert.equal('saftXml' in cloud[0], false);
    assert.equal(cloud[0].nome, 'A');
    assert.equal(original[0].saftXml, '<saft/>');
    assert.equal('saftXml' in cloud[1], false);
    assert.equal(cloud[2].saftXml, ''); // igual ao cliente: só remove se for truthy
    const lista = Array.from({ length: 45 }, (_, i) => i);
    const chunks = dividirEmChunks(lista);
    assert.deepEqual(chunks.map((c) => c.length), [20, 20, 5]);
    assert.deepEqual(chunks.flat(), lista);
    assert.deepEqual(dividirEmChunks([]), []);
  });
});

describe('api/empresas — GET/POST', () => {
  const empresas = (n: number, inicio = 0) => Array.from({ length: n }, (_, i) => ({
    id: `emp_${inicio + i}`, nome: `Empresa ${inicio + i}`, nif: String(500000000 + i), profile: { nomeCliente: `Empresa ${inicio + i}` },
    ...(i % 3 === 0 ? { saftXml: '<saft>grande</saft>' } : {}),
  }));

  it('GET sem snapshot → lista vazia; GET com chunks monta a lista pela ordem idx', async () => {
    const db = ambiente();
    const token = await tokenDe('u_estag');
    const vazio = await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token });
    assert.equal(vazio.status, 200);
    assert.deepEqual(await json(vazio), { ok: true, list: [], updatedAt: 0 });

    db.semearEmpresas(GID, empresas(45), 1234);
    const r = await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.equal(j.updatedAt, 1234);
    assert.equal(j.list.length, 45);
    assert.deepEqual(j.list.map((e: any) => e.id), empresas(45).map((e) => e.id));
    // não vaza dados de outro gabinete
    const outro = await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token: await tokenDe('u_outro') });
    assert.equal(outro.status, 403);
  });

  it('POST feliz: valida membro, remove saftXml, divide em chunks de 20, grava snapshot + change_log num lote', async () => {
    const db = ambiente();
    db.seq = 10;
    const token = await tokenDe('u_estag');
    const lista = empresas(45);
    const r = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: lista, stamp: 5000 } });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.deepEqual(j, { ok: true, updatedAt: 5000, chunks: 3, seq: 11 });

    const chunks = [...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID).sort((a, b) => Number(a.idx) - Number(b.idx));
    assert.equal(chunks.length, 3);
    const partes = chunks.map((c) => JSON.parse(String(c.list_json)));
    assert.deepEqual(partes.map((p: unknown[]) => p.length), [20, 20, 5]);
    for (const p of partes) for (const e of p as Record<string, unknown>[]) assert.equal('saftXml' in e, false);
    for (const c of chunks) assert.equal(c.updated_at, 5000);
    const snap = db.empresaSnapshots.get(GID);
    assert.deepEqual(snap, { gabinete_id: GID, updated_at: 5000, chunks: 3, seq: 11 });
    const logs = db.changeLog.filter((l) => l.gabinete_id === GID && l.col === 'empresas');
    assert.equal(logs.length, 1);
    assert.deepEqual(
      { seq: logs[0].seq, col: logs[0].col, doc_id: logs[0].doc_id, op: logs[0].op, updated_at: logs[0].updated_at },
      { seq: 11, col: 'empresas', doc_id: GID, op: 'set', updated_at: 5000 },
    );

    const g = await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token });
    const jg = await json(g);
    assert.equal(jg.updatedAt, 5000);
    assert.equal(jg.list.length, 45);
    assert.equal(jg.list.some((e: any) => 'saftXml' in e), false);
    assert.deepEqual(jg.list.map((e: any) => e.id), lista.map((e) => e.id));

    // Nova carteira menor: chunks antigos desaparecem
    const r2 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: empresas(5, 100), stamp: 6000 } });
    assert.equal(r2.status, 200);
    assert.equal((await json(r2)).chunks, 1);
    assert.equal([...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID).length, 1);
    const snap2 = db.empresaSnapshots.get(GID);
    assert.equal(snap2?.chunks, 1);
    assert.equal(snap2?.seq, 12);
    assert.equal((await json(await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token }))).list.length, 5);

    // Lista vazia: apaga chunks, snapshot fica com 0
    const r3 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: [], stamp: 7000 } });
    assert.equal(r3.status, 200);
    assert.equal((await json(r3)).chunks, 0);
    assert.equal([...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID).length, 0);
    assert.equal((await json(await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token }))).updatedAt, 7000);
  });

  it('POST idempotente (repetir não duplica chunks) e concorrência mantém snapshot coerente', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const a = empresas(30, 0);
    const b = empresas(45, 500);
    const bodyA = { gabineteId: GID, list: a, stamp: 1000 };
    const bodyB = { gabineteId: GID, list: b, stamp: 2000 };

    const rep1 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: bodyA });
    assert.equal(rep1.status, 200);
    const rep2 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: bodyA });
    assert.equal(rep2.status, 200);
    assert.equal([...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID).length, 2);

    limparRateLimitsF3();
    const [ra, rb] = await Promise.all([
      chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: bodyA }),
      chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: bodyB }),
    ]);
    assert.equal(ra.status, 200);
    assert.equal(rb.status, 200);
    const g = await json(await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token }));
    const ids = g.list.map((e: any) => e.id);
    const ehA = JSON.stringify(ids) === JSON.stringify(a.map((e) => e.id));
    const ehB = JSON.stringify(ids) === JSON.stringify(b.map((e) => e.id));
    assert.ok(ehA || ehB, 'lista final tem de ser inteiramente A ou B');
    const snap = db.empresaSnapshots.get(GID);
    const chunksReais = [...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID);
    assert.equal(Number(snap?.chunks), chunksReais.length);
    assert.equal(chunksReais.length, ehA ? 2 : 3);
    assert.equal(Number(snap?.updated_at), ehA ? 1000 : 2000);
    assert.equal(g.updatedAt, ehA ? 1000 : 2000);
  });

  it('POST é atómico: falha a meio do lote não deixa chunks nem snapshot alterados', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const antes = empresas(30, 0);
    const r1 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: antes, stamp: 1000 } });
    assert.equal(r1.status, 200);
    const seqAntes = db.seq;
    const logsAntes = db.changeLog.length;
    db.aposExecutarBatch = () => { throw new Error('falha simulada no fim do lote'); };
    const r2 = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: empresas(5, 900), stamp: 2000 } });
    assert.equal(r2.status, 500);
    assert.deepEqual(await json(r2), { erro: 'falha_ao_guardar' });
    assert.equal(db.seq, seqAntes);
    assert.equal(db.changeLog.length, logsAntes);
    const g = await json(await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token }));
    assert.equal(g.updatedAt, 1000);
    assert.equal(g.list.length, 30);
    assert.equal([...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID).length, 2);
    assert.equal(db.empresaSnapshots.get(GID)?.chunks, 2);
  });

  it('POST validações: limites, campos, stamp, membro, conta técnica e origem', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const post = (body: unknown, tk = token) => chamar(empresasRequest, { method: 'POST', env: envDe(db), token: tk, body });

    assert.equal((await post({ gabineteId: GID, list: {}, stamp: 1 })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [123], stamp: 1 })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [{ id: 'x' }], stamp: 1 })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [], stamp: 'agora' })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [], stamp: -1 })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [], stamp: MAX_UPDATED_AT_MS + 1 })).status, 400);
    assert.equal((await post({ gabineteId: 'shared', list: [], stamp: 1 })).status, 400);
    assert.equal((await post({ gabineteId: GID, list: [], stamp: 1 }, await tokenDe('u_outro'))).status, 403);
    assert.equal((await post({ gabineteId: GID, list: [], stamp: 1 }, await tokenTecnico())).status, 200);
    limparRateLimitsF3();
    assert.equal((await post({ gabineteId: GID, list: [], stamp: 1 }, await tokenTecnico(TEC_REV_UID, TEC_REV_CRED))).status, 403);
    limparRateLimitsF3();
    assert.equal((await post({ gabineteId: GID2, list: [], stamp: 1 }, await tokenTecnico())).status, 403);
    limparRateLimitsF3();
    assert.equal((await post({ gabineteId: GID, list: [], stamp: 1 }, '')).status, 401);
    limparRateLimitsF3();

    // stamp omitido → agora; stamp 0 é aceite
    const semStamp = await post({ gabineteId: GID, list: [] });
    assert.equal(semStamp.status, 200);
    assert.ok((await json(semStamp)).updatedAt > 1_600_000_000_000);
    limparRateLimitsF3();
    const zero = await post({ gabineteId: GID, list: [], stamp: 0 });
    assert.equal(zero.status, 200);
    assert.equal((await json(zero)).updatedAt, 0);

    // 5001 empresas → 400; 5000 → 200 (250 chunks de 20)
    limparRateLimitsF3();
    const demais = Array.from({ length: MAX_EMPRESAS + 1 }, (_, i) => ({ id: `e${i}`, nome: `E${i}` }));
    assert.equal((await post({ gabineteId: GID, list: demais, stamp: 1 })).status, 400);
    limparRateLimitsF3();
    const limite = demais.slice(0, MAX_EMPRESAS);
    const okLimite = await post({ gabineteId: GID, list: limite, stamp: 2 });
    assert.equal(okLimite.status, 200);
    const jl = await json(okLimite);
    assert.equal(jl.chunks, 250);
    const chunks = [...db.empresaChunks.values()].filter((c) => c.gabinete_id === GID);
    assert.equal(chunks.length, 250);
    assert.equal(Math.max(...chunks.map((c) => JSON.parse(String(c.list_json)).length)), 20);

    // chunk demasiado grande → 400 e nada escrito (change_log não cresce)
    limparRateLimitsF3();
    const logsAntes = db.changeLog.length;
    const gigante = [{ id: 'g', nome: 'G', profile: { texto: 'x'.repeat(LIMITE_CHUNK_BYTES) } }];
    const grande = await post({ gabineteId: GID, list: gigante, stamp: 3 });
    assert.equal(grande.status, 400);
    assert.equal(db.changeLog.length, logsAntes);

    // origem má / sem origem → 403; JSON inválido → 400
    limparRateLimitsF3();
    const semOrigem = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: { gabineteId: GID, list: [], stamp: 1 }, origin: null });
    assert.equal(semOrigem.status, 403);
    const jsonMau = await chamar(empresasRequest, { method: 'POST', env: envDe(db), token, body: '{x' });
    assert.equal(jsonMau.status, 400);

    // GET validações
    assert.equal((await chamar(empresasRequest, { url: '/api/empresas', env: envDe(db), token })).status, 400);
    assert.equal((await chamar(empresasRequest, { url: '/api/empresas?gabinete=shared', env: envDe(db), token })).status, 400);
    assert.equal((await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(undefined), token })).status, 503);
    assert.equal((await chamar(empresasRequest, { url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token: '' })).status, 401);
    assert.equal((await chamar(empresasRequest, { method: 'PUT', url: `/api/empresas?gabinete=${GID}`, env: envDe(db), token })).status, 405);
  });
});

// ── /api/acesso-gabinete ───────────────────────────────────────────────────

describe('api/acesso-gabinete — VPS', () => {
  it('membro devolve {ok,papel,permissoes} por cargo; dono é admin', async () => {
    const db = ambiente();
    const pedir = async (token: string | undefined, gid = GID) => chamar(acessoRequest, {
      url: `/api/acesso-gabinete?gabinete=${encodeURIComponent(gid)}`, env: envDe(db), token,
    });

    const dono = await json(await pedir(await tokenDe('u_dono')));
    assert.equal(dono.ok, true);
    assert.equal(dono.papel, 'admin');
    assert.ok(dono.permissoes.includes('gerir-equipa'));
    assert.ok(dono.permissoes.includes('purgar'));
    assert.equal(dono.permissoes.length, 13);
    const estag = await json(await pedir(await tokenDe('u_estag')));
    assert.deepEqual(estag, { ok: true, papel: 'estagiaria', permissoes: ['editar-operacional'] });
    const contab = await json(await pedir(await tokenDe('u_contab')));
    assert.equal(contab.papel, 'contabilista');
    assert.ok(contab.permissoes.includes('editar-contabilidade'));
    assert.equal(contab.permissoes.includes('gerir-equipa'), false);
    const gestor = await json(await pedir(await tokenDe('u_gestor')));
    assert.equal(gestor.papel, 'custom:gestor');
    assert.deepEqual(gestor.permissoes, ['gerir-equipa', 'gerir-gabinete']);
  });

  it('nega não-membro, token inválido, gabinete inválido, conta técnica revogada/outro gabinete; legado dono ok', async () => {
    const db = ambiente();
    const pedir = (token: string | undefined, gid = GID, env = envDe(db)) => chamar(acessoRequest, {
      url: `/api/acesso-gabinete?gabinete=${encodeURIComponent(gid)}`, env, token,
    });
    assert.equal((await pedir(undefined)).status, 401);
    assert.equal((await pedir('lixo')).status, 401);
    const naoMembro = await pedir(await tokenDe('u_outro'));
    assert.equal(naoMembro.status, 403);
    assert.deepEqual(await json(naoMembro), { erro: 'sem_permissao' });
    assert.equal((await pedir(await tokenDe('u_dono'), 'shared')).status, 400);
    assert.equal((await pedir(await tokenDe('u_dono'), 'id inválido!')).status, 400);
    assert.equal((await pedir(await tokenDe('u_dono'), GID, envDe(undefined))).status, 503);

    const tec = await pedir(await tokenTecnico());
    assert.equal(tec.status, 200);
    assert.equal((await json(tec)).papel, 'estagiaria');
    assert.equal((await pedir(await tokenTecnico(TEC_REV_UID, TEC_REV_CRED))).status, 403);
    assert.equal((await pedir(await tokenTecnico(), GID2)).status, 403);
    // conta técnica ativa com claims trocados
    assert.equal((await pedir(await tokenTecnico(TEC_UID, 'cred_errado'))).status, 403);
    // perfil em falta
    assert.equal((await pedir(await tokenTecnico('emp_sem_perfil', 'cred_x'))).status, 403);

    const legado = await pedir(await tokenDe('u_legado_xyz'), 'u_legado_xyz');
    assert.equal(legado.status, 200);
    assert.equal((await json(legado)).papel, 'admin');

    const origemMa = await chamar(acessoRequest, { url: `/api/acesso-gabinete?gabinete=${GID}`, env: envDe(db), token: await tokenDe('u_dono'), origin: 'https://evil.invalid' });
    assert.equal(origemMa.status, 403);
    // VPS sem Origin funciona
    const semOrigem = await chamar(acessoRequest, { url: `/api/acesso-gabinete?gabinete=${GID}`, env: envDe(db), token: await tokenDe('u_dono'), origin: null });
    assert.equal(semOrigem.status, 200);
  });
});

// ── /api/public-propostas ──────────────────────────────────────────────────

describe('api/public-propostas — validação e helpers', () => {
  function deckValido(slug = 'abcDEF123456', uid = 'u_admin') {
    return {
      slug, titulo: 'Proposta X', tema: 'claro',
      cards: [{ id: 'c1', kind: 'cover', title: 'Capa' }, { id: 'c2', kind: 'bullets', body: 'Olá' }],
      escritorio: { nome: 'Escritório', corPrimaria: '#0677FF' },
      expiresAt: 2_000_000_000_000, updatedAt: 1_900_000_000_000, ownerUid: uid,
    };
  }
  it('isValidPublicDeck espelha as regras (campos, tamanhos, tema, dono, expiração)', () => {
    const d = deckValido();
    assert.equal(isValidPublicDeck(d, d.slug, 'u_admin'), true);
    assert.equal(isValidPublicDeck({ ...d, clienteNome: 'Cliente' }, d.slug, 'u_admin'), true);
    assert.equal(isValidPublicDeck({ ...d, escritorio: { ...d.escritorio, logoDataUrl: 'data:image/png;base64,AAA' } }, d.slug, 'u_admin'), true);
    assert.equal(isValidPublicDeck(d, 'outroSlug123', 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, slug: 'outroSlug123' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, titulo: '' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, titulo: 'x'.repeat(300) }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, cards: [] }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, cards: Array.from({ length: 15 }, () => ({ id: 'c', kind: 'cover' })) }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, cards: [1] }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, tema: 'roxo' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, escritorio: 'x' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, clienteNome: 5 }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, clienteNome: 'x'.repeat(201) }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, expiresAt: '2030-01-01' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, expiresAt: MAX_UPDATED_AT_MS + 1 }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, updatedAt: -1 }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, ownerUid: 'u_outro' }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, extra: 1 }, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck(null, d.slug, 'u_admin'), false);
    assert.equal(isValidPublicDeck({ ...d, escritorio: { grande: 'x'.repeat(MAX_DECK_CHARS) } }, d.slug, 'u_admin'), false);
    const slug = novoSlugPublico();
    assert.match(slug, SLUG_RE);
    assert.equal(slug.length, 18);
  });
});

describe('api/public-propostas — GET/POST/DELETE', () => {
  function deck(over: Record<string, unknown> = {}) {
    return {
      titulo: 'Proposta Comercial', tema: 'brand',
      cards: [{ id: 'c1', kind: 'cover', title: 'Capa' }, { id: 'c2', kind: 'bullets', body: 'Conteúdo' }, { id: 'c3', kind: 'contact' }],
      escritorio: { nome: 'Escritório Teste', corPrimaria: '#0677FF' },
      clienteNome: 'Cliente X',
      ...over,
    };
  }
  const SLUG = 'abcDEF123456';

  it('POST publica com owner_uid do token e expires_at = agora + 90 dias; GET público lê sem ownerUid', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const antes = Date.now();
    const r = await chamar(propostasRequest, {
      method: 'POST', env: envDe(db), token,
      body: deck({ slug: SLUG, ownerUid: 'u_hacker', expiresAt: 1, updatedAt: 1 }),
    });
    assert.equal(r.status, 200);
    const j = await json(r);
    assert.equal(j.ok, true);
    assert.equal(j.slug, SLUG);
    assert.ok(j.expiresAt >= antes + SHARE_MS - 1000 && j.expiresAt <= Date.now() + SHARE_MS + 1000);
    const row = db.publicPropostas.get(SLUG);
    assert.equal(row?.owner_uid, 'u_admin');
    assert.equal(row?.expires_at, j.expiresAt);
    const payload = JSON.parse(String(row?.payload));
    assert.equal(payload.ownerUid, 'u_admin');
    assert.equal(payload.expiresAt, j.expiresAt);
    assert.equal(payload.updatedAt, row?.updated_at);
    assert.equal(payload.titulo, 'Proposta Comercial');

    const g = await chamar(propostasRequest, { url: `/api/public-propostas?slug=${SLUG}`, env: envDe(db), origin: null });
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('Cache-Control'), 'no-store');
    const jg = await json(g);
    assert.equal(jg.ok, true);
    assert.equal(jg.deck.slug, SLUG);
    assert.equal(jg.deck.titulo, 'Proposta Comercial');
    assert.equal(jg.deck.tema, 'brand');
    assert.equal(jg.deck.cards.length, 3);
    assert.equal(jg.deck.escritorio.nome, 'Escritório Teste');
    assert.equal(jg.deck.clienteNome, 'Cliente X');
    assert.equal(typeof jg.deck.expiresAt, 'number');
    assert.equal(jg.deck.expiresAt, j.expiresAt);
    assert.equal(typeof jg.deck.updatedAt, 'number');
    assert.equal('ownerUid' in jg.deck, false);

    // sem slug gera um novo de 18 chars
    const r2 = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_outro'), body: deck() });
    assert.equal(r2.status, 200);
    const j2 = await json(r2);
    assert.match(j2.slug, SLUG_RE);
    assert.equal(j2.slug.length, 18);
    assert.equal(db.publicPropostas.get(j2.slug)?.owner_uid, 'u_outro');

    // mesmo autor republica → atualiza o mesmo slug (1 linha), expiração renovada
    const antes2 = Date.now();
    const r3 = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token, body: deck({ slug: SLUG, titulo: 'Proposta Revista' }) });
    assert.equal(r3.status, 200);
    const j3 = await json(r3);
    assert.equal(j3.slug, SLUG);
    assert.ok(j3.expiresAt >= antes2 + SHARE_MS - 1000);
    assert.equal(db.publicPropostas.size, 2);
    assert.equal((await json(await chamar(propostasRequest, { url: `/api/public-propostas?slug=${SLUG}`, env: envDe(db), origin: null }))).deck.titulo, 'Proposta Revista');

    // outro autor com o mesmo slug → 403 e conteúdo intacto
    const r4 = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_outro'), body: deck({ slug: SLUG, titulo: 'Roubada' }) });
    assert.equal(r4.status, 403);
    assert.equal((await json(await chamar(propostasRequest, { url: `/api/public-propostas?slug=${SLUG}`, env: envDe(db), origin: null }))).deck.titulo, 'Proposta Revista');
  });

  it('POST validações e erros: 401/403/400/503; deck grande demais → 400', async () => {
    const db = ambiente();
    const token = await tokenDe('u_admin');
    const post = (body: unknown, tk = token, env = envDe(db)) => chamar(propostasRequest, { method: 'POST', env, token: tk, body });
    assert.equal((await post(deck(), '')).status, 401);
    const semOrigem = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token, body: deck(), origin: null });
    assert.equal(semOrigem.status, 403);
    assert.equal((await post('{x')).status, 400);
    assert.equal((await post(deck({ extra: 1 }))).status, 400);
    assert.equal((await post(deck({ titulo: '' }))).status, 400);
    assert.equal((await post(deck({ tema: 'roxo' }))).status, 400);
    assert.equal((await post(deck({ cards: [] }))).status, 400);
    assert.equal((await post(deck({ cards: Array.from({ length: 15 }, () => ({ id: 'c', kind: 'cover' })) }))).status, 400);
    assert.equal((await post(deck({ escritorio: null }))).status, 400);
    assert.equal((await post(deck({ slug: 'inválido!' }))).status, 400);
    assert.equal((await post(deck({ slug: 123 }))).status, 400);
    const gigante = deck({ escritorio: { nome: 'E', grande: 'x'.repeat(MAX_DECK_CHARS) } });
    assert.equal((await post(gigante)).status, 400);
    assert.equal(db.publicPropostas.size, 0);
    assert.equal((await post(deck(), token, envDe(undefined))).status, 503);
  });

  it('POST concorrente com o mesmo slug livre: um autor ganha (200), o outro recebe 403', async () => {
    const db = ambiente();
    const [a, b] = await Promise.all([
      chamar(propostasRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_admin'), body: deck({ slug: 'corridaABC123', titulo: 'De A' }) }),
      chamar(propostasRequest, { method: 'POST', env: envDe(db), token: await tokenDe('u_outro'), body: deck({ slug: 'corridaABC123', titulo: 'De B' }) }),
    ]);
    const estados = [a.status, b.status].sort();
    assert.deepEqual(estados, [200, 403]);
    const row = db.publicPropostas.get('corridaABC123');
    assert.ok(row);
    const payload = JSON.parse(String(row?.payload));
    if (a.status === 200) {
      assert.equal(row?.owner_uid, 'u_admin');
      assert.equal(payload.titulo, 'De A');
    } else {
      assert.equal(row?.owner_uid, 'u_outro');
      assert.equal(payload.titulo, 'De B');
    }
  });

  it('GET: inexistente → indisponivel; expirada → expirada; importado normaliza expiresAt/updatedAt e remove ownerUid', async () => {
    const db = ambiente();
    const g0 = await chamar(propostasRequest, { url: '/api/public-propostas?slug=naoexiste123', env: envDe(db), origin: null });
    assert.equal(g0.status, 200);
    assert.equal(g0.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await json(g0), { ok: false, motivo: 'indisponivel' });

    db.publicPropostas.set('expirada12345', {
      slug: 'expirada12345', owner_uid: 'u_admin', expires_at: Date.now() - 1000, updated_at: 111,
      payload: JSON.stringify({ titulo: 'Velha', cards: [], tema: 'claro', escritorio: {}, expiresAt: new Date(Date.now() - 1000).toISOString(), updatedAt: 111 }),
    });
    const g1 = await chamar(propostasRequest, { url: '/api/public-propostas?slug=expirada12345', env: envDe(db), origin: null });
    assert.equal(g1.status, 200);
    assert.deepEqual(await json(g1), { ok: false, motivo: 'expirada' });

    const futuro = Date.now() + 86_400_000;
    db.publicPropostas.set('importada12345', {
      slug: 'importada12345', owner_uid: 'u_autor', expires_at: futuro, updated_at: 222,
      payload: JSON.stringify({
        slug: 'importada12345', titulo: 'Importada', cards: [{ id: 'c1', kind: 'cover' }], tema: 'claro',
        escritorio: { nome: 'E' }, expiresAt: '2030-01-01T00:00:00.000Z', updatedAt: 111, ownerUid: 'u_autor',
      }),
    });
    const g2 = await chamar(propostasRequest, { url: '/api/public-propostas?slug=importada12345', env: envDe(db), origin: null });
    const j2 = await json(g2);
    assert.equal(j2.ok, true);
    assert.equal(j2.deck.slug, 'importada12345');
    assert.equal(j2.deck.expiresAt, futuro);
    assert.equal(j2.deck.updatedAt, 222);
    assert.equal('ownerUid' in j2.deck, false);
    assert.equal(j2.deck.titulo, 'Importada');

    assert.equal((await chamar(propostasRequest, { url: '/api/public-propostas', env: envDe(db), origin: null })).status, 400);
    assert.equal((await chamar(propostasRequest, { url: '/api/public-propostas?slug=curto', env: envDe(db), origin: null })).status, 400);
    assert.equal((await chamar(propostasRequest, { url: '/api/public-propostas?slug=naoexiste123', env: envDe(undefined), origin: null })).status, 503);
  });

  it('GET público: rate limit 120/min por IP → 429 (outro IP continua)', async () => {
    const db = ambiente();
    for (let i = 0; i < 120; i++) {
      const r = await chamar(propostasRequest, {
        url: '/api/public-propostas?slug=naoexiste123', env: envDe(db), origin: null,
        headers: { 'CF-Connecting-IP': '203.0.113.10' },
      });
      assert.equal(r.status, 200);
    }
    const r121 = await chamar(propostasRequest, {
      url: '/api/public-propostas?slug=naoexiste123', env: envDe(db), origin: null,
      headers: { 'CF-Connecting-IP': '203.0.113.10' },
    });
    assert.equal(r121.status, 429);
    const outroIp = await chamar(propostasRequest, {
      url: '/api/public-propostas?slug=naoexiste123', env: envDe(db), origin: null,
      headers: { 'CF-Connecting-IP': '203.0.113.11' },
    });
    assert.equal(outroIp.status, 200);
  });

  it('DELETE: só o autor revoga; idempotente; aceita query ou corpo; erros 401/403/400/405', async () => {
    const db = ambiente();
    const dono = await tokenDe('u_admin');
    const p = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token: dono, body: deck({ slug: SLUG }) });
    assert.equal(p.status, 200);

    const del = (slugQuery: string | null, tk: string | undefined, body?: unknown) => chamar(propostasRequest, {
      method: 'DELETE', env: envDe(db), token: tk,
      url: `/api/public-propostas${slugQuery !== null ? `?slug=${slugQuery}` : ''}`, body,
    });
    assert.equal((await del(SLUG, undefined)).status, 401);
    const semOrigem = await chamar(propostasRequest, { method: 'DELETE', url: `/api/public-propostas?slug=${SLUG}`, env: envDe(db), token: dono, origin: null });
    assert.equal(semOrigem.status, 403);
    assert.equal((await del(SLUG, await tokenDe('u_outro'))).status, 403);
    assert.equal(db.publicPropostas.has(SLUG), true);
    assert.equal((await del('slug inválido!', dono)).status, 400);
    assert.equal((await del(null, dono)).status, 400);
    assert.equal((await del(null, dono, '{x')).status, 400);
    const inexistente = await del(null, dono, { slug: 'outroABC123' });
    assert.equal(inexistente.status, 200);
    assert.deepEqual(await json(inexistente), { ok: true, revogado: false });
    assert.equal((await del(null, dono, { slug: 'x' })).status, 400);
    assert.equal((await del(null, dono, { outro: 'x' })).status, 400);

    const ok = await del(SLUG, dono);
    assert.equal(ok.status, 200);
    assert.deepEqual(await json(ok), { ok: true, revogado: true });
    assert.equal(db.publicPropostas.has(SLUG), false);
    const deNovo = await del(SLUG, dono);
    assert.equal(deNovo.status, 200);
    assert.deepEqual(await json(deNovo), { ok: true, revogado: false });
    const g = await chamar(propostasRequest, { url: `/api/public-propostas?slug=${SLUG}`, env: envDe(db), origin: null });
    assert.deepEqual(await json(g), { ok: false, motivo: 'indisponivel' });

    // revogar via corpo JSON
    const p2 = await chamar(propostasRequest, { method: 'POST', env: envDe(db), token: dono, body: deck({ slug: 'corpoABC12345' }) });
    assert.equal(p2.status, 200);
    const okCorpo = await del(null, dono, { slug: 'corpoABC12345' });
    assert.equal(okCorpo.status, 200);
    assert.deepEqual(await json(okCorpo), { ok: true, revogado: true });
    assert.equal((await del(SLUG, dono)).status, 200);
    const mauMetodo = await chamar(propostasRequest, { method: 'PATCH', env: envDe(db), token: dono });
    assert.equal(mauMetodo.status, 405);
    assert.equal(mauMetodo.headers.get('Allow'), 'GET, POST, DELETE, OPTIONS');
  });
});

// ── /api/perfil-tecnico ────────────────────────────────────────────────────

describe('api/perfil-tecnico', () => {
  it('conta técnica ativa recebe o perfil próprio com a forma de lerPerfilTecnico', async () => {
    const db = ambiente();
    const r = await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico() });
    assert.equal(r.status, 200);
    assert.deepEqual(await json(r), {
      ok: true,
      perfil: {
        credentialId: TEC_CRED, gabineteId: GID, nome: 'Técnico', email: 'tec@exemplo.invalid',
        role: 'estagiaria', status: 'active', createdAt: 7, updatedAt: 8,
      },
    });
  });

  it('devolve também perfil revogado/erro (status normalizado) e null se não existir', async () => {
    const db = ambiente();
    const rev = await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico(TEC_REV_UID, TEC_REV_CRED) });
    assert.equal(rev.status, 200);
    const jr = await json(rev);
    assert.equal(jr.perfil.status, 'revoked');
    assert.equal(jr.perfil.credentialId, TEC_REV_CRED);

    db.semearPerfilTecnico('emp_erro', { credentialId: 'c', gabineteId: GID, status: 'error' });
    db.semearPerfilTecnico('emp_vazio', { data: { credentialId: 'c_data', gabineteId: GID, nome: 'Do Data', email: 'd@exemplo.invalid', role: 'admin', status: 'active', createdAt: 11, updatedAt: 12 } });
    const erro = await json(await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico('emp_erro', 'qualquer') }));
    assert.equal(erro.perfil.status, 'error');
    assert.equal(erro.perfil.nome, '');
    const vazio = await json(await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico('emp_vazio', 'qualquer') }));
    assert.deepEqual(vazio.perfil, {
      credentialId: 'c_data', gabineteId: GID, nome: 'Do Data', email: 'd@exemplo.invalid', role: 'admin',
      status: 'active', createdAt: 11, updatedAt: 12,
    });
    const sem = await json(await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico('emp_nao_existe', 'qualquer') }));
    assert.deepEqual(sem, { ok: true, perfil: null });
  });

  it('nega conta normal (403), sem token (401), origem má (403), sem DATA_DB (503)', async () => {
    const db = ambiente();
    const normal = await chamar(perfilRequest, { env: envDe(db), token: await tokenDe('u_admin') });
    assert.equal(normal.status, 403);
    assert.deepEqual(await json(normal), { erro: 'sem_permissao' });
    assert.equal((await chamar(perfilRequest, { env: envDe(db) })).status, 401);
    const origemMa = await chamar(perfilRequest, { env: envDe(db), token: await tokenTecnico(), origin: 'https://evil.invalid' });
    assert.equal(origemMa.status, 403);
    assert.equal((await chamar(perfilRequest, { env: envDe(undefined), token: await tokenTecnico() })).status, 503);
  });
});
