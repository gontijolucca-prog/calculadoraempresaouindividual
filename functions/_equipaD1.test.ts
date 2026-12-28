/**
 * Equipa / contas em D1 (F3): criação, login técnico, alteração/reposição de
 * password, renomeação de identificador, revogação (bloqueio imediato),
 * vinculação de conta normal, convites legados e auditoria em `audit_events`.
 * Usa FakeD1 + Identity Toolkit falso + ID tokens RS256 assinados em teste.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { D1Like, D1Stmt } from './_d1';
import { onRequestPost as equipaPost } from './api/equipa-contas';
import { onRequestPost as loginPost } from './api/colaborador-login';
import { onRequestPost as vincularPost } from './api/vincular-conta';
import { FakeD1 } from './_d1Fake';
import type { GabineteMeta } from './_acessoD1';
import { hashEmail } from './_firebaseAdmin';
import { limparCacheJwks } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';

const GID = 'gab_abc12345';
const ORIGEM = 'https://estudo360.pt';

function metaEquipa(extra: Record<string, unknown> = {}): GabineteMeta {
  return {
    id: GID,
    nome: 'Gabinete Teste',
    nif: '500000000',
    ownerUid: 'u_owner',
    ownerEmail: 'dono@exemplo.invalid',
    createdAt: 1,
    updatedAt: 2,
    memberUids: ['u_owner', 'u_cont', 'u_est', 'u_gestor'],
    members: {
      u_owner: { role: 'admin', addedAt: 1, email: '' },
      u_cont: { role: 'contabilista', addedAt: 1, email: '' },
      u_est: { role: 'estagiaria', addedAt: 1, email: '' },
      u_gestor: { role: 'custom:gestor', addedAt: 1, email: '' },
    },
    customRoles: {
      'custom:gestor': { nome: 'Gestor de acessos', permissoes: ['gerir-acessos'] },
      'custom:leitura': { nome: 'Só leitura', permissoes: ['ver-contabilidade'] },
    },
    extra,
  };
}

interface FakeAuthUser {
  localId: string;
  email: string;
  password: string;
  displayName?: string;
  claims: Record<string, unknown>;
  disabled: boolean;
  validSince?: string;
}

let chaves: ChavesTeste;
let fetchJwks: ReturnType<typeof fetchJwksFalso>['fetchImpl'];
let fakeAuth: FakeIdentity;
const fetchOriginal = globalThis.fetch;

class FakeIdentity {
  users = new Map<string, FakeAuthUser>();
  chamadas: string[] = [];

  async handle(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = String(input);
    if (url.includes('jwks')) return fetchJwks(input, init);
    const u = new URL(url);
    const path = u.pathname
      .replace(/^\/identitytoolkit\.googleapis\.com\/v1/, '')
      .replace(/^\/projects\/[^/]+/, '');
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {};
    this.chamadas.push(path);
    const json = (obj: unknown, status = 200) => new Response(JSON.stringify(obj), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

    if (path === '/accounts:lookup') {
      const porUid = Array.isArray(body.localId) ? String(body.localId[0]) : '';
      const porEmail = Array.isArray(body.email) ? String(body.email[0]).toLowerCase() : '';
      const user = porUid
        ? this.users.get(porUid)
        : [...this.users.values()].find((x) => x.email.toLowerCase() === porEmail);
      return json({
        users: user ? [{
          localId: user.localId,
          email: user.email,
          emailVerified: false,
          customAttributes: JSON.stringify(user.claims),
        }] : [],
      });
    }
    if (path === '/accounts') {
      const localId = String(body.localId || '');
      const email = String(body.email || '');
      if (this.users.has(localId) || [...this.users.values()].some((x) => x.email.toLowerCase() === email.toLowerCase())) {
        return json({ error: { message: 'EMAIL_EXISTS' } }, 400);
      }
      this.users.set(localId, {
        localId,
        email,
        password: String(body.password || ''),
        displayName: typeof body.displayName === 'string' ? body.displayName : undefined,
        claims: {},
        disabled: body.disabled === true,
      });
      return json({ localId });
    }
    if (path === '/accounts:update') {
      const localId = String(body.localId || '');
      const user = this.users.get(localId);
      if (!user) return json({ error: { message: 'USER_NOT_FOUND' } }, 400);
      if (typeof body.password === 'string') user.password = body.password;
      if (typeof body.customAttributes === 'string') {
        user.claims = JSON.parse(body.customAttributes) as Record<string, unknown>;
      }
      if (typeof body.disableUser === 'boolean') user.disabled = body.disableUser;
      if (typeof body.validSince === 'string') user.validSince = body.validSince;
      return json({ localId });
    }
    if (path === '/accounts:signInWithPassword') {
      const email = String(body.email || '').toLowerCase();
      const user = [...this.users.values()].find((x) => x.email.toLowerCase() === email);
      if (!user || user.password !== String(body.password || '')) {
        return json({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, 400);
      }
      return json({ localId: user.localId, email: user.email, idToken: 'fake-id-token' });
    }
    if (path === '/accounts:delete') {
      this.users.delete(String(body.localId || ''));
      return json({});
    }
    throw new Error(`FakeIdentity: rota inesperada ${path}`);
  }

  semearNormal(localId: string, email: string, password: string, claims: Record<string, unknown> = {}): void {
    this.users.set(localId, { localId, email, password, claims, disabled: false });
  }
}

before(async () => {
  chaves = await gerarChavesTeste('kid-equipa');
  fetchJwks = fetchJwksFalso([chaves]).fetchImpl;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('jwks')) return fetchJwks(input, init);
    return fakeAuth.handle(input, init);
  }) as typeof fetch;
  limparCacheJwks();
});
after(() => {
  globalThis.fetch = fetchOriginal;
  limparCacheJwks();
});
beforeEach(() => {
  fakeAuth = new FakeIdentity();
});

async function tokenDe(uid: string, claims: Record<string, unknown> = {}): Promise<string> {
  return assinarTokenTeste(chaves, payloadTokenTeste(uid, claims));
}

function ambiente(extra: Record<string, unknown> = {}) {
  const db = new FakeD1();
  db.semearGabinete(metaEquipa(extra));
  const env: Record<string, unknown> = {
    FIREBASE_PROJECT_ID: 'estudo360-app',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199',
    FIREBASE_API_KEY: 'test-key',
    FIREBASE_JWKS_URL: 'https://jwks.teste.invalid/jwks',
    DATA_DB: db,
  };
  return { db, env };
}

async function chamar(
  handler: (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>,
  path: string,
  env: Record<string, unknown>,
  body: unknown,
  token: string | null,
  opts: { origin?: string | null } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.0.0.1' };
  const origin = opts.origin === undefined ? ORIGEM : opts.origin;
  if (origin) headers.Origin = origin;
  if (token) headers.Authorization = `Bearer ${token}`;
  const request = new Request(`https://estudo360.pt${path}`, {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return handler({ request, env } as never);
}

const equipa = (env: Record<string, unknown>, token: string | null, body: unknown, opts?: { origin?: string | null }) =>
  chamar(equipaPost, '/api/equipa-contas', env, body, token, opts);
const login = (env: Record<string, unknown>, body: unknown) =>
  chamar(loginPost, '/api/colaborador-login', env, body, null);
const vincular = (env: Record<string, unknown>, token: string | null, body: unknown) =>
  chamar(vincularPost, '/api/vincular-conta', env, body, token);

async function criarConta(
  env: Record<string, unknown>,
  token: string,
  input: { nome: string; email: string; password: string; role: string },
): Promise<{ status: number; json: Record<string, any> }> {
  const r = await equipa(env, token, { action: 'criar', gabineteId: GID, ...input });
  return { status: r.status, json: await r.json() as Record<string, any> };
}

function decodificarToken(token: string): Record<string, any> {
  const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(Buffer.from(payload, 'base64').toString('utf8')) as Record<string, any>;
}

describe('_equipaD1 — criar conta técnica', () => {
  it('cria credencial, índice, perfil, colaborador, membro e auditoria na D1 (sem password persistida)', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    const antesLog = db.changeLog.length;
    const r = await criarConta(env, owner, {
      nome: '  Ana   Silva ', email: 'ANA', password: 'Equipa2026', role: 'contabilista',
    });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal(r.json.ok, true);
    assert.match(r.json.credencialId, /^cred_[a-f0-9]{24}$/);
    assert.equal(r.json.loginEmail, 'ana');
    assert.equal(r.json.normalAccountLinked, false);
    assert.equal(r.json.colaborador.nome, 'Ana Silva');
    assert.equal(r.json.colaborador.email, 'ana');
    assert.equal(r.json.colaborador.role, 'contabilista');
    assert.equal(r.json.colaborador.status, 'ativo');
    assert.equal(r.json.colaborador.accessStatus, 'active');
    assert.equal(JSON.stringify(r.json).includes('Equipa2026'), false);

    const credId = String(r.json.credencialId);
    const uid = `emp_${credId.slice(5)}`;
    const emailHash = await hashEmail('ana');

    const credRow = db.employeeCredentials.get(credId)!;
    assert.ok(credRow);
    assert.equal(credRow.gabinete_id, GID);
    assert.equal(credRow.uid, uid);
    assert.equal(credRow.nome, 'Ana Silva');
    assert.equal(credRow.email, 'ana');
    assert.equal(credRow.email_hash, emailHash);
    assert.equal(credRow.role, 'contabilista');
    assert.equal(credRow.status, 'active');
    assert.equal(credRow.normal_uid, null);
    assert.equal(typeof credRow.data, 'string');
    assert.equal(String(credRow.data).includes('Equipa2026'), false);

    const indice = db.employeeLoginIndexes.get(emailHash)!;
    assert.ok(indice);
    assert.equal(indice.email, 'ana');
    assert.deepEqual(JSON.parse(String(indice.credential_ids)), [credId]);

    const perfil = db.employeeProfiles.get(uid)!;
    assert.ok(perfil);
    assert.equal(perfil.credential_id, credId);
    assert.equal(perfil.gabinete_id, GID);
    assert.equal(perfil.status, 'active');
    assert.equal(perfil.role, 'contabilista');
    assert.equal(JSON.parse(String(perfil.data)).credentialId, credId);

    const colab = db.doc(GID, 'colaboradores', credId);
    assert.ok(colab);
    const colabData = JSON.parse(String(colab!.data));
    assert.equal(colabData.id, credId);
    assert.equal(colabData.status, 'ativo');
    assert.equal(colabData.linkedUid, uid);
    assert.equal(colab?._updateMask, undefined);
    assert.equal(db.changeLog.length, antesLog + 1);
    const logColab = db.changeLog[db.changeLog.length - 1];
    assert.equal(logColab.col, 'colaboradores');
    assert.equal(logColab.doc_id, credId);
    assert.equal(logColab.op, 'set');

    const membro = db.gabMembros.find((m) => m.gabinete_id === GID && m.uid === uid);
    assert.ok(membro);
    assert.equal(membro!.role, 'contabilista');
    assert.equal(membro!.email, 'ana');

    const authUser = fakeAuth.users.get(uid)!;
    assert.ok(authUser);
    assert.equal(authUser.email, `employee+${credId}@auth.estudo360.pt`);
    assert.equal(authUser.claims.employeeOnly, true);
    assert.equal(authUser.claims.credentialId, credId);
    assert.equal(authUser.claims.gabineteId, GID);

    const auditoria = [...db.auditEvents.values()];
    assert.equal(auditoria.length, 1);
    assert.equal(auditoria[0].type, 'create_employee_credential');
    assert.equal(auditoria[0].uid, 'u_owner');
    assert.equal(auditoria[0].empresa_id, GID);
    assert.equal(auditoria[0].detail, credId);
    assert.equal(JSON.stringify(auditoria).includes('Equipa2026'), false);

    // duplicar acesso ativo no mesmo gabinete → 409
    const dup = await criarConta(env, owner, { nome: 'Ana Outra', email: 'ana', password: 'Outra2026x', role: 'estagiaria' });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.erro, 'email_ja_tem_acesso');

    // email do dono → 409
    const dono = await criarConta(env, owner, { nome: 'Dono', email: 'dono@exemplo.invalid', password: 'Outra2026x', role: 'admin' });
    assert.equal(dono.status, 409);
    assert.equal(dono.json.erro, 'email_do_dono');
  });

  it('valida permissões e cargos (estagiária/contabilista sem gestão; custom gerir-acessos não escala)', async () => {
    const { env } = ambiente();
    const owner = await tokenDe('u_owner');
    const cont = await tokenDe('u_cont');
    const est = await tokenDe('u_est');
    const gestor = await tokenDe('u_gestor');

    const base = { action: 'criar', gabineteId: GID, nome: 'Novo Acesso', email: 'novo', password: 'Equipa2026', role: 'estagiaria' };
    assert.equal((await equipa(env, est, base)).status, 403);
    const rCont = await equipa(env, cont, base);
    assert.equal(rCont.status, 403);
    assert.equal((await rCont.json()).erro, 'sem_permissao_acessos');
    const rSem = await equipa(env, null, base);
    assert.equal(rSem.status, 401);
    assert.equal((await rSem.json()).erro, 'sessao_invalida');

    // cargo personalizado com gerir-acessos não pode atribuir cargos com permissões superiores
    const rGestor = await equipa(env, gestor, base);
    assert.equal(rGestor.status, 403);
    assert.equal((await rGestor.json()).erro, 'cargo_superior_ao_seu');

    // validações de entrada
    const inval = async (extra: Record<string, unknown>, status: number, erro: string) => {
      const r = await equipa(env, owner, { ...base, email: 'valido', ...extra });
      assert.equal(r.status, status, `${erro}: ${await r.clone().text()}`);
      assert.equal((await r.json()).erro, erro);
    };
    await inval({ nome: 'A' }, 400, 'nome_invalido');
    await inval({ email: 'ab' }, 400, 'identificador_invalido');
    await inval({ email: 'employee+x@auth.estudo360.pt' }, 400, 'email_reservado');
    await inval({ password: 'semnumero' }, 400, 'password_fraca');
    await inval({ role: 'superadmin' }, 400, 'cargo_invalido');
    await inval({ email: 'valido123', password: 'valido123' }, 400, 'password_fraca');
    await inval({ gabineteId: 'gab_inexistente123' }, 404, 'gabinete_nao_encontrado');
    await inval({ gabineteId: 'shared' }, 400, 'gabinete_invalido');
  });
});

describe('_equipaD1 — login técnico e passwords', () => {
  it('login técnico devolve token com claims; alteração própria e reposição funcionam', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    const created = await criarConta(env, owner, { nome: 'Ana Silva', email: 'ana', password: 'Equipa2026', role: 'contabilista' });
    assert.equal(created.status, 201);
    const credId = String(created.json.credencialId);
    const uid = `emp_${credId.slice(5)}`;

    const l1 = await login(env, { email: 'ANA', password: 'Equipa2026' });
    assert.equal(l1.status, 200);
    const body1 = await l1.json();
    assert.equal(body1.ok, true);
    assert.equal(body1.credentialId, credId);
    assert.equal(body1.gabineteId, GID);
    assert.equal(body1.status, 'active');
    assert.equal(typeof body1.token, 'string');
    const payload = decodificarToken(body1.token);
    assert.equal(payload.uid, uid);
    assert.deepEqual(payload.claims, { employeeOnly: true, credentialId: credId, gabineteId: GID });

    assert.equal((await login(env, { email: 'ana', password: 'Errada2026' })).status, 401);
    assert.equal((await login(env, { email: 'naoexiste', password: 'Equipa2026' })).status, 401);
    assert.equal((await login(env, { email: 'ana', password: '' })).status, 401);

    // sessão técnica: alterar a própria password
    const techToken = await tokenDe(uid, { employeeOnly: true, credentialId: credId, gabineteId: GID });
    const rAlterar = await equipa(env, techToken, {
      action: 'alterar_password', passwordAtual: 'Equipa2026', passwordNova: 'NovaSenha2027',
    });
    assert.equal(rAlterar.status, 200, await rAlterar.clone().text());
    assert.equal((await rAlterar.json()).ok, true);
    assert.equal((await login(env, { email: 'ana', password: 'Equipa2026' })).status, 401);
    assert.equal((await login(env, { email: 'ana', password: 'NovaSenha2027' })).status, 200);

    const rErrada = await equipa(env, techToken, {
      action: 'alterar_password', passwordAtual: 'Equipa2026', passwordNova: 'OutraSenha2028',
    });
    assert.equal(rErrada.status, 401);
    assert.equal((await rErrada.json()).erro, 'password_atual_incorreta');

    // conta normal não pode usar alterar_password
    const normal = await tokenDe('u_normal');
    const rNormal = await equipa(env, normal, { action: 'alterar_password', passwordAtual: 'x', passwordNova: 'OutraSenha2028' });
    assert.equal(rNormal.status, 403);
    assert.equal((await rNormal.json()).erro, 'conta_nao_tecnica');

    let cred = JSON.parse(String(db.employeeCredentials.get(credId)!.data));
    assert.equal(cred.passwordUpdatedBy, uid);
    assert.equal(typeof cred.passwordUpdatedAt, 'number');
    assert.equal(JSON.stringify(cred).includes('NovaSenha2027'), false);

    // dono repõe a password
    const rRepor = await equipa(env, owner, { action: 'repor_password', credentialId: credId, password: 'Reposta2028' });
    assert.equal(rRepor.status, 200);
    const repor = await rRepor.json();
    assert.equal(repor.ok, true);
    assert.equal(repor.credencialId, credId);
    assert.equal(repor.loginEmail, 'ana');
    assert.equal((await login(env, { email: 'ana', password: 'NovaSenha2027' })).status, 401);
    assert.equal((await login(env, { email: 'ana', password: 'Reposta2028' })).status, 200);
    cred = JSON.parse(String(db.employeeCredentials.get(credId)!.data));
    assert.equal(cred.passwordUpdatedBy, 'u_owner');
    assert.equal(JSON.stringify(cred).includes('Reposta2028'), false);

    const tipos = new Set([...db.auditEvents.values()].map((e) => String(e.type)));
    assert.ok(tipos.has('reset_employee_password'));
    assert.ok(tipos.has('change_own_employee_password'));
    assert.equal(JSON.stringify([...db.auditEvents.values()]).match(/Equipa2026|NovaSenha2027|Reposta2028/), null);
  });
});

describe('_equipaD1 — atualizar credencial', () => {
  it('renomear identificador atualiza índice/credencial/perfil/colaborador/membro e audita', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    const ana = await criarConta(env, owner, { nome: 'Ana Silva', email: 'ana', password: 'Equipa2026', role: 'contabilista' });
    const bia = await criarConta(env, owner, { nome: 'Bia Costa', email: 'bia', password: 'Equipa2026', role: 'estagiaria' });
    assert.equal(ana.status, 201);
    assert.equal(bia.status, 201);
    const credId = String(ana.json.credencialId);
    const uid = `emp_${credId.slice(5)}`;

    // colisão de identificador no mesmo gabinete
    const rUso = await equipa(env, owner, {
      action: 'atualizar', credentialId: credId, nome: 'Ana Silva', role: 'contabilista', identificador: 'bia',
    });
    assert.equal(rUso.status, 409);
    assert.equal((await rUso.json()).erro, 'utilizador_em_uso');
    const rInval = await equipa(env, owner, {
      action: 'atualizar', credentialId: credId, nome: 'Ana Silva', role: 'contabilista', identificador: 'ab',
    });
    assert.equal(rInval.status, 400);
    assert.equal((await rInval.json()).erro, 'identificador_invalido');

    const rRen = await equipa(env, owner, {
      action: 'atualizar', credentialId: credId, nome: 'Ana Silva Nova', role: 'estagiaria', identificador: 'ana.silva',
    });
    assert.equal(rRen.status, 200, await rRen.clone().text());
    const ren = await rRen.json();
    assert.equal(ren.colaborador.nome, 'Ana Silva Nova');
    assert.equal(ren.colaborador.email, 'ana.silva');
    assert.equal(ren.colaborador.role, 'estagiaria');

    const antigoHash = await hashEmail('ana');
    const novoHash = await hashEmail('ana.silva');
    assert.equal(db.employeeLoginIndexes.has(antigoHash), false);
    assert.deepEqual(JSON.parse(String(db.employeeLoginIndexes.get(novoHash)!.credential_ids)), [credId]);

    const credRow = db.employeeCredentials.get(credId)!;
    assert.equal(credRow.nome, 'Ana Silva Nova');
    assert.equal(credRow.email, 'ana.silva');
    assert.equal(credRow.email_hash, novoHash);
    assert.equal(credRow.role, 'estagiaria');
    const perfil = db.employeeProfiles.get(uid)!;
    assert.equal(perfil.nome, 'Ana Silva Nova');
    assert.equal(perfil.email, 'ana.silva');
    assert.equal(perfil.role, 'estagiaria');
    const colab = JSON.parse(String(db.doc(GID, 'colaboradores', credId)!.data));
    assert.equal(colab.nome, 'Ana Silva Nova');
    assert.equal(colab.email, 'ana.silva');
    assert.equal(colab.role, 'estagiaria');
    const membro = db.gabMembros.find((m) => m.uid === uid)!;
    assert.equal(membro.role, 'estagiaria');
    assert.equal(membro.email, 'ana.silva');

    const auditoria = [...db.auditEvents.values()];
    const renAud = auditoria.find((e) => e.type === 'rename_employee_identifier');
    assert.ok(renAud);
    assert.equal(renAud!.detail, 'ana -> ana.silva');

    assert.equal((await login(env, { email: 'ana', password: 'Equipa2026' })).status, 401);
    assert.equal((await login(env, { email: 'ana.silva', password: 'Equipa2026' })).status, 200);

    // atualizar sem mudar identificador → update_employee_credential
    const rUpd = await equipa(env, owner, {
      action: 'atualizar', credentialId: credId, nome: 'Ana Final', role: 'contabilista',
    });
    assert.equal(rUpd.status, 200);
    assert.ok([...db.auditEvents.values()].some((e) => e.type === 'update_employee_credential'));
    assert.equal(await (await login(env, { email: 'ana.silva', password: 'Equipa2026' })).status, 200);

    // credencial inexistente / sem permissão
    const rInex = await equipa(env, owner, {
      action: 'atualizar', credentialId: `cred_${'a'.repeat(24)}`, nome: 'X Y', role: 'estagiaria',
    });
    assert.equal(rInex.status, 404);
    assert.equal((await rInex.json()).erro, 'credencial_nao_encontrada');
    const cont = await tokenDe('u_cont');
    const rCont = await equipa(env, cont, {
      action: 'atualizar', credentialId: credId, nome: 'X Y', role: 'estagiaria',
    });
    assert.equal(rCont.status, 403);
    assert.equal((await rCont.json()).erro, 'sem_permissao_acessos');
  });
});

describe('_equipaD1 — revogar / bloquear acesso', () => {
  it('remover revoga credencial/perfil, apaga colaborador, tira membro, bloqueia login e token', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    const created = await criarConta(env, owner, { nome: 'Rita Revogada', email: 'rita', password: 'Equipa2026', role: 'contabilista' });
    assert.equal(created.status, 201);
    const credId = String(created.json.credencialId);
    const uid = `emp_${credId.slice(5)}`;
    const emailHash = await hashEmail('rita');

    const techToken = await tokenDe(uid, { employeeOnly: true, credentialId: credId, gabineteId: GID });
    // antes de revogar, o token técnico é aceite
    const antes = await equipa(env, techToken, {
      action: 'alterar_password', passwordAtual: 'Equipa2026', passwordNova: 'OutraSenha2027',
    });
    assert.equal(antes.status, 200, await antes.clone().text());

    const r = await equipa(env, owner, { action: 'remover', credentialId: credId });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { ok: true, credencialId: credId, status: 'revoked' });

    const credRow = db.employeeCredentials.get(credId)!;
    assert.equal(credRow.status, 'revoked');
    const credData = JSON.parse(String(credRow.data));
    assert.equal(credData.status, 'revoked');
    assert.equal(credData.revokedBy, 'u_owner');
    assert.equal(typeof credData.revokedAt, 'number');

    const perfil = db.employeeProfiles.get(uid)!;
    assert.equal(perfil.status, 'revoked');
    assert.equal(db.doc(GID, 'colaboradores', credId), undefined);
    assert.ok(db.changeLog.some((row) => row.col === 'colaboradores' && row.doc_id === credId && row.op === 'delete'));
    assert.equal(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === uid), false);
    assert.equal(fakeAuth.users.get(uid)!.disabled, true);
    // o índice mantém a credencial (ecrã de acesso removido)
    assert.deepEqual(JSON.parse(String(db.employeeLoginIndexes.get(emailHash)!.credential_ids)), [credId]);
    assert.ok([...db.auditEvents.values()].some((e) => e.type === 'revoke_employee_access' && e.detail === credId));

    // login da conta revogada → 403 acesso_revogado; password errada → 401
    const lRev = await login(env, { email: 'rita', password: 'OutraSenha2027' });
    assert.equal(lRev.status, 403);
    assert.equal((await lRev.json()).erro, 'acesso_revogado');
    const lErrada = await login(env, { email: 'rita', password: 'Errada2026x' });
    assert.equal(lErrada.status, 401);
    assert.equal((await lErrada.json()).erro, 'credenciais_invalidas');

    // token técnico antigo deixa de valer no pedido seguinte
    const depois = await equipa(env, techToken, {
      action: 'alterar_password', passwordAtual: 'OutraSenha2027', passwordNova: 'OutraSenha2028',
    });
    assert.equal(depois.status, 401);
    assert.equal((await depois.json()).erro, 'sessao_invalida');

    // repor password de acesso revogado → 409
    const repor = await equipa(env, owner, { action: 'repor_password', credentialId: credId, password: 'Reposta2028' });
    assert.equal(repor.status, 409);
    assert.equal((await repor.json()).erro, 'acesso_revogado');

    // o dono nunca pode ser removido
    const credDono = `cred_${'a'.repeat(24)}`;
    db.semearCredencial({
      credentialId: credDono, gabineteId: GID, uid: 'u_owner', nome: 'Dono', email: 'dono@exemplo.invalid',
      emailHash: await hashEmail('dono@exemplo.invalid'), role: 'contabilista', status: 'active',
      createdAt: 1, updatedAt: 1, createdBy: 'x',
    });
    const rDono = await equipa(env, owner, { action: 'remover', credentialId: credDono });
    assert.equal(rDono.status, 409);
    assert.equal((await rDono.json()).erro, 'dono_nao_pode_ser_removido');
  });

  it('remover credencial de membro normal pré-existente não remove o membro normal', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    fakeAuth.semearNormal('u_normal', 'normal@empresa.pt', 'Normal12345!');
    // membro normal já existente (u_cont) com conta Auth
    fakeAuth.semearNormal('u_cont', 'u_cont@exemplo.invalid', 'Normal12345!');
    const existente = await criarConta(env, owner, {
      nome: 'Contabilista Existente', email: 'u_cont@exemplo.invalid', password: 'Gabinete2026', role: 'contabilista',
    });
    assert.equal(existente.status, 201, JSON.stringify(existente.json));
    assert.equal(existente.json.normalAccountLinked, true);
    const credId = String(existente.json.credencialId);
    const credData = JSON.parse(String(db.employeeCredentials.get(credId)!.data));
    assert.equal(credData.normalUid, 'u_cont');
    assert.equal(credData.normalMembershipAddedByCredential, false);
    assert.ok(db.gabMembros.some((m) => m.uid === 'u_cont'));
    // conta normal não foi tocada
    assert.equal(fakeAuth.users.get('u_cont')!.password, 'Normal12345!');

    const r = await equipa(env, owner, { action: 'remover', credentialId: credId });
    assert.equal(r.status, 200);
    // u_cont continua membro porque já era membro antes da credencial
    assert.ok(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_cont'));
  });
});

describe('_equipaD1 — vincular conta normal', () => {
  it('password do gabinete liga conta normal existente a membro e credencial', async () => {
    const { db, env } = ambiente();
    const owner = await tokenDe('u_owner');
    fakeAuth.semearNormal('u_normal', 'normal@empresa.pt', 'Normal12345!');
    const created = await criarConta(env, owner, {
      nome: 'Utilizador Normal', email: 'normal@empresa.pt', password: 'Gabinete2026', role: 'contabilista',
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.normalAccountLinked, true);
    const credId = String(created.json.credencialId);
    // liga logo a conta normal existente e adiciona-a como membro (adicionada pela credencial)
    assert.ok(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_normal' && m.role === 'contabilista'));
    let credData = JSON.parse(String(db.employeeCredentials.get(credId)!.data));
    assert.equal(credData.normalUid, 'u_normal');
    assert.equal(credData.normalMembershipAddedByCredential, true);
    assert.equal(fakeAuth.users.get('u_normal')!.password, 'Normal12345!');

    const normalToken = await tokenDe('u_normal', { email: 'normal@empresa.pt' });
    const r = await vincular(env, normalToken, { password: 'Gabinete2026' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { ok: true, gabinetesVinculados: [GID] });
    credData = JSON.parse(String(db.employeeCredentials.get(credId)!.data));
    assert.equal(credData.normalUid, 'u_normal');
    const colab = JSON.parse(String(db.doc(GID, 'colaboradores', credId)!.data));
    assert.equal(colab.linkedUid, 'u_normal');
    assert.equal(colab.status, 'ativo');
    assert.ok([...db.auditEvents.values()].some((e) => e.type === 'link_normal_account' && e.uid === 'u_normal'));

    // erros
    const rErrada = await vincular(env, normalToken, { password: 'Errada2026x' });
    assert.equal(rErrada.status, 401);
    assert.equal((await rErrada.json()).erro, 'credenciais_invalidas');
    const rSem = await vincular(env, normalToken, {});
    assert.equal(rSem.status, 400);
    assert.equal((await rSem.json()).erro, 'password_obrigatoria');
    const techToken = await tokenDe(`emp_${credId.slice(5)}`, { employeeOnly: true, credentialId: credId, gabineteId: GID });
    const rTec = await vincular(env, techToken, { password: 'Gabinete2026' });
    assert.equal(rTec.status, 403);
    assert.equal((await rTec.json()).erro, 'conta_tecnica');

    // remover a credencial remove o membro normal que foi adicionado por ela
    const rem = await equipa(env, owner, { action: 'remover', credentialId: credId });
    assert.equal(rem.status, 200);
    assert.equal(db.gabMembros.some((m) => m.gabinete_id === GID && m.uid === 'u_normal'), false);
  });
});

describe('_equipaD1 — convites legados e erros gerais', () => {
  it('migrar_convites limpa gabinetes.extra na D1 e exige admin@estudo360.pt', async () => {
    const { db, env } = ambiente({
      inviteEmails: ['antigo@exemplo.invalid'],
      invites: [{ x: 1 }],
      inviteRoles: { a: 'admin' },
      inviteExpiries: { a: 1 },
      outroCampo: 'fica',
    });
    const owner = await tokenDe('u_owner');
    const rNao = await equipa(env, owner, { action: 'migrar_convites' });
    assert.equal(rNao.status, 403);
    assert.equal((await rNao.json()).erro, 'apenas_admin');

    const admin = await tokenDe('u_admin', { email: 'admin@estudo360.pt' });
    const r = await equipa(env, admin, { action: 'migrar_convites' });
    assert.equal(r.status, 200, await r.clone().text());
    assert.deepEqual(await r.json(), { ok: true, convitesRemovidos: 0, gabinetesLimpos: 1 });
    const extra = JSON.parse(String(db.gabinetes.get(GID)!.extra));
    assert.deepEqual(extra, { outroCampo: 'fica' });
    assert.ok([...db.auditEvents.values()].some((e) => e.type === 'migrate_legacy_invites'));

    const r2 = await equipa(env, admin, { action: 'migrar_convites' });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).gabinetesLimpos, 0);
  });

  it('sem binding DATA_DB → 503; ação/JSON/origem inválidos → 400/403', async () => {
    const { env } = ambiente();
    const owner = await tokenDe('u_owner');
    const semDb = { ...env };
    delete semDb.DATA_DB;
    const r503 = await equipa(semDb, owner, {
      action: 'criar', gabineteId: GID, nome: 'Ana Silva', email: 'ana', password: 'Equipa2026', role: 'contabilista',
    });
    assert.equal(r503.status, 503);
    assert.equal((await r503.json()).erro, 'servico_acessos_indisponivel');

    const rAcao = await equipa(env, owner, { action: 'nao_existe' });
    assert.equal(rAcao.status, 400);
    assert.equal((await rAcao.json()).erro, 'acao_invalida');
    const rJson = await equipa(env, owner, '{json');
    assert.equal(rJson.status, 400);
    assert.equal((await rJson.json()).erro, 'json_invalido');
    const rOrigem = await equipa(env, owner, { action: 'criar' }, { origin: 'https://evil.invalid' });
    assert.equal(rOrigem.status, 403);
    assert.equal((await rOrigem.json()).erro, 'origem_nao_autorizada');
    const rSemOrigem = await equipa(env, owner, { action: 'criar' }, { origin: null });
    assert.equal(rSemOrigem.status, 403);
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

class SqliteD1Equipa implements D1Like {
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
      all: async <T,>() => ({ results: db.prepare(sql).all(...params).map((r) => ({ ...r })) as T[] }),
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

describe('_equipaD1 — SQLite real (schema 0001)', () => {
  it('criar → login → renomear → revogar funciona no SQL real', async () => {
    let DatabaseSync: (new (file: string) => SqliteDbSync) | null = null;
    try {
      ({ DatabaseSync } = (await import('node:sqlite')) as unknown as { DatabaseSync: NonNullable<typeof DatabaseSync> });
    } catch {
      DatabaseSync = null;
    }
    if (!DatabaseSync) return;

    const sqlite = new DatabaseSync(':memory:');
    sqlite.exec(fs.readFileSync(fileURLToPath(new URL('../migrations/0001_init.sql', import.meta.url)), 'utf8'));
    const db = new SqliteD1Equipa(sqlite);
    const agora = Date.now();
    sqlite.prepare('INSERT INTO gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(GID, 'Gabinete Teste', '500000000', 'u_owner', 'dono@exemplo.invalid', 1, 2, '{}');
    sqlite.prepare('INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?)')
      .run(GID, 'u_owner', 'admin', 'dono@exemplo.invalid', agora);

    const env: Record<string, unknown> = {
      FIREBASE_PROJECT_ID: 'estudo360-app',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9199',
      FIREBASE_API_KEY: 'test-key',
      FIREBASE_JWKS_URL: 'https://jwks.teste.invalid/jwks',
      DATA_DB: db,
    };
    const owner = await tokenDe('u_owner');
    const created = await criarConta(env, owner, { nome: 'Ana Silva', email: 'ana', password: 'Equipa2026', role: 'contabilista' });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const credId = String(created.json.credencialId);
    const uid = `emp_${credId.slice(5)}`;

    const l1 = await login(env, { email: 'ana', password: 'Equipa2026' });
    assert.equal(l1.status, 200);

    const rRen = await equipa(env, owner, {
      action: 'atualizar', credentialId: credId, nome: 'Ana Nova', role: 'estagiaria', identificador: 'ana.silva',
    });
    assert.equal(rRen.status, 200, await rRen.clone().text());
    assert.equal((await login(env, { email: 'ana.silva', password: 'Equipa2026' })).status, 200);

    const rRem = await equipa(env, owner, { action: 'remover', credentialId: credId });
    assert.equal(rRem.status, 200, await rRem.clone().text());

    const credRow = sqlite.prepare('SELECT status, nome, email, role FROM employee_credentials WHERE credential_id = ?').get(credId)!;
    assert.equal(credRow.status, 'revoked');
    assert.equal(credRow.nome, 'Ana Nova');
    assert.equal(credRow.email, 'ana.silva');
    assert.equal(credRow.role, 'estagiaria');
    const perfilRow = sqlite.prepare('SELECT status FROM employee_profiles WHERE uid = ?').get(uid)!;
    assert.equal(perfilRow.status, 'revoked');
    const colabRow = sqlite.prepare("SELECT id FROM gab_docs WHERE gabinete_id = ? AND col = 'colaboradores' AND id = ?").get(GID, credId);
    assert.equal(colabRow, undefined);
    const membroRow = sqlite.prepare('SELECT uid FROM gab_membros WHERE gabinete_id = ? AND uid = ?').get(GID, uid);
    assert.equal(membroRow, undefined);
    const indice = sqlite.prepare('SELECT credential_ids FROM employee_login_indexes WHERE email_hash = ?').get(await hashEmail('ana.silva'))!;
    assert.deepEqual(JSON.parse(String(indice.credential_ids)), [credId]);
    const logs = sqlite.prepare("SELECT op FROM change_log WHERE gabinete_id = ? AND col = 'colaboradores' ORDER BY seq").all(GID).map((r) => String(r.op));
    assert.deepEqual(logs, ['set', 'set', 'delete']);
    const auditTipos = sqlite.prepare('SELECT type FROM audit_events ORDER BY ts, type').all().map((r) => String(r.type));
    for (const tipo of ['create_employee_credential', 'rename_employee_identifier', 'revoke_employee_access']) {
      assert.ok(auditTipos.includes(tipo), tipo);
    }
    const lRev = await login(env, { email: 'ana.silva', password: 'Equipa2026' });
    assert.equal(lRev.status, 403);
    sqlite.close();
  });
});
