import { dbDados } from './_d1';
import type { D1Like } from './_d1';
import {
  createAuthUser,
  createEmployeeCustomToken,
  hashEmail,
  lookupAuthByEmail,
  lookupAuthByUid,
  signInAuthPassword,
  updateAuthUser,
  writeAccessAudit,
} from './_firebaseAdmin';
import { autenticarBearer } from './_idToken';
import type { GabineteMeta } from './_acessoD1';
import {
  atualizarMembros as atualizarMembrosD1,
  carregarCredencial as carregarCredencialD1,
  carregarIndice as carregarIndiceD1,
  guardarIndice as guardarIndiceD1,
  removerDoIndice as removerDoIndiceD1,
  guardarCredencial as guardarCredencialD1,
  guardarPerfil as guardarPerfilD1,
  guardarColaborador as guardarColaboradorD1,
  removerColaborador as removerColaboradorD1,
  removerResiduos as removerResiduosD1,
  loadGabinete as loadGabineteD1,
  limparConvitesLegados as limparConvitesLegadosD1,
  perfilTecnicoAtivo as perfilTecnicoAtivoD1,
  publicCollaborator,
  type EmployeeCredential,
  type EmployeeLoginIndex,
  type NovoMembro,
} from './_equipaD1';

export type { EmployeeCredential } from './_equipaD1';

type Env = Record<string, unknown>;

export const ALLOWED_ORIGINS = [
  'https://estudo360.pt',
  'https://www.estudo360.pt',
  'https://estudo360.pages.dev',
  'http://localhost:3000',
  'http://localhost:3100',
  'http://localhost:3200',
  'http://localhost:3300',
  'http://localhost:3400',
  'http://127.0.0.1:3000',
];

/**
 * Origens adicionais vindas do ambiente (env.ALLOWED_ORIGINS), separadas por vírgulas.
 * Serve para permitir domínios de preview (ex.: `https://*.estudo360-cv3.pages.dev`)
 * sem os fixar no código nem abrir a produção. Aceita origens exatas ou o padrão
 * `https://*.<domínio>` (só https, sem porta, apenas subdomínios desse domínio).
 */
function origensDoAmbiente(env?: Env): string[] {
  const raw = env?.ALLOWED_ORIGINS;
  const texto = Array.isArray(raw) ? raw.join(',') : typeof raw === 'string' ? raw : '';
  return texto.split(',').map((v) => v.trim()).filter(Boolean);
}

function origemCanonica(value: string): string | null {
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const PADRAO_CURINGA_HTTPS = /^https:\/\/\*\.([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+)$/i;
const HOSTNAME_VALIDO = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/;

function origemCorresponde(candidateOrigin: string, allowed: string): boolean {
  const curinga = PADRAO_CURINGA_HTTPS.exec(allowed);
  if (curinga) {
    const base = curinga[1].toLowerCase();
    let url: URL;
    try {
      url = new URL(candidateOrigin);
    } catch {
      return false;
    }
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
    const host = url.hostname.toLowerCase();
    return host.endsWith(`.${base}`) && host.length > base.length + 1 && HOSTNAME_VALIDO.test(host);
  }
  const exact = origemCanonica(allowed);
  return exact !== null && exact === candidateOrigin;
}

/** Origem (ou URL de referência) na allowlist fixa ou na allowlist do ambiente. */
export function origemNaAllowlist(origin: string | null, env?: Env): boolean {
  if (!origin) return false;
  const candidate = origemCanonica(origin);
  if (!candidate) return false;
  if (ALLOWED_ORIGINS.some((allowed) => origemCanonica(allowed) === candidate)) return true;
  return origensDoAmbiente(env).some((allowed) => origemCorresponde(candidate, allowed));
}

export function corsHeaders(origin: string | null, env?: Env): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': origemNaAllowlist(origin, env) && origin ? origin : 'https://estudo360.pt',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function origemPermitida(origin: string | null, referer: string | null, env?: Env): boolean {
  for (const value of [origin, referer]) {
    if (!value) continue;
    if (origemNaAllowlist(value, env)) return true;
  }
  return false;
}

export function jsonResponse(body: unknown, status = 200, origin: string | null = null, env?: Env): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin, env) },
  });
}

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

export function emailValido(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/**
 * Identificador de entrada de um colaborador.
 *
 * O dono cria o login; não é preciso existir email. Aceita:
 *  - um utilizador simples: `ana`, `ana.silva`, `recepcao-2` (3 a 40 chars);
 *  - ou um email, para os acessos que já foram criados assim.
 */
export function identificadorValido(valor: string): boolean {
  const v = String(valor || '').trim().toLowerCase();
  if (!v || v.length > 254) return false;
  if (emailValido(v)) return true;
  return /^[a-z0-9][a-z0-9._-]{2,39}$/.test(v);
}

export function passwordValida(password: string): boolean {
  return password.length >= 8
    && password.length <= 128
    && /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(password)
    && /\d/.test(password)
    && !/^\s|\s$/.test(password);
}

function validarNome(value: unknown): string {
  const nome = String(value || '').trim().replace(/\s+/g, ' ');
  if (nome.length < 2 || nome.length > 120) throw new AccessError('nome_invalido', 400);
  return nome;
}

function validarGabineteId(value: unknown): string {
  const id = String(value || '').trim();
  if (id === 'shared' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw new AccessError('gabinete_invalido', 400);
  return id;
}

function validarCredentialId(value: unknown): string {
  const id = String(value || '').trim();
  if (!/^cred_[a-f0-9]{24}$/.test(id)) throw new AccessError('credencial_invalida', 400);
  return id;
}

function validarPassword(value: unknown): string {
  const password = String(value || '');
  if (!passwordValida(password)) throw new AccessError('password_fraca', 400);
  return password;
}

export class AccessError extends Error {
  constructor(public readonly codigo: string, public readonly status = 400) {
    super(codigo);
  }
}

export type GabineteMetaLite = GabineteMeta;

export interface AuthContext {
  uid: string;
  email: string;
  claims: Record<string, unknown>;
}

export function parseCustomClaims(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

/**
 * Contexto de autenticação: verifica o ID token localmente (`_idToken.ts`,
 * RS256 + JWKS em cache) e devolve uid/email/claims. Para contas técnicas
 * (`employeeOnly`) confirma na D1 que o perfil `employee_profiles` está ativo
 * e bate certo com os claims `credentialId`/`gabineteId` — a revogação vale no
 * pedido seguinte sem esperar que o token expire. Não faz `accounts:lookup`
 * por pedido; o Identity Toolkit só é usado na gestão de contas.
 */
export async function authContext(
  request: Request,
  env: Env,
  fetchImpl?: typeof fetch,
): Promise<AuthContext | null> {
  const verified = await autenticarBearer(request, env, fetchImpl ? { fetchImpl } : undefined);
  if (!verified) return null;
  const payload = parseCustomClaims(verified.claims);
  const reservados = new Set([
    'iss', 'aud', 'sub', 'iat', 'exp', 'auth_time', 'email', 'email_verified',
    'user_id', 'firebase', 'nonce', 'acr', 'amr', 'azp', 'name', 'picture',
  ]);
  const claims: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(payload)) {
    if (!reservados.has(chave)) claims[chave] = valor;
  }
  if (claims.employeeOnly === true) {
    const db = dbDados(env);
    if (!db) return null;
    const autorizado = await perfilTecnicoAtivoD1(db, verified.uid, claims).catch(() => false);
    if (!autorizado) return null;
  }
  return {
    uid: verified.uid,
    email: normalizeEmail(verified.email),
    claims,
  };
}

function dbDe(env: Env): D1Like {
  const db = dbDados(env);
  if (!db) throw new AccessError('servico_acessos_indisponivel', 503);
  return db;
}

export async function loadGabinete(
  env: Env,
  gabineteId: string,
  _fetchImpl?: typeof fetch,
): Promise<GabineteMeta> {
  const db = dbDe(env);
  const stored = await loadGabineteD1(db, gabineteId);
  if (!stored) throw new AccessError('gabinete_nao_encontrado', 404);
  return stored;
}

function roleDoMembro(meta: GabineteMetaLite, uid: string): string {
  if (uid === meta.ownerUid || uid === meta.id) return 'admin';
  return String(meta.members?.[uid]?.role || '');
}

const PERMISSOES_BASE: Record<string, string[]> = {
  admin: [
    'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
    'ver-cofre', 'editar-cofre', 'apagar', 'restaurar', 'purgar',
    'gerir-equipa', 'gerir-acessos', 'gerir-gabinete',
    'ver-contabilidade', 'editar-contabilidade',
  ],
  contabilista: [
    'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
    'ver-cofre', 'editar-cofre', 'apagar', 'restaurar',
    'ver-contabilidade', 'editar-contabilidade',
  ],
  estagiaria: ['editar-operacional'],
};

function eAdmin(meta: GabineteMetaLite, uid: string): boolean {
  return roleDoMembro(meta, uid) === 'admin';
}

function permissoesDoCargo(meta: GabineteMetaLite, role: string): string[] {
  if (PERMISSOES_BASE[role]) return PERMISSOES_BASE[role];
  if (!role.startsWith('custom:')) return [];
  return meta.customRoles?.[role]?.permissoes || meta.customRoles?.[role.slice(7)]?.permissoes || [];
}

export function podeGerirAcessos(meta: GabineteMetaLite, uid: string): boolean {
  const role = roleDoMembro(meta, uid);
  if (role === 'admin') return true;
  if (!role.startsWith('custom:')) return false;
  const permissoes = meta.customRoles?.[role]?.permissoes || meta.customRoles?.[role.slice(7)]?.permissoes || [];
  return permissoes.includes('gerir-acessos');
}

export function podeAtribuirCargo(meta: GabineteMetaLite, auth: AuthContext, role: string): boolean {
  if (eAdmin(meta, auth.uid)) return true;
  if (role === 'admin') return false;
  const ator = permissoesDoCargo(meta, roleDoMembro(meta, auth.uid));
  const alvo = permissoesDoCargo(meta, role);
  return alvo.length > 0 && alvo.every((permissao) => ator.includes(permissao));
}

function exigirGestaoDeCredencial(meta: GabineteMetaLite, auth: AuthContext, cred: EmployeeCredential): void {
  if (!podeAtribuirCargo(meta, auth, cred.role)) {
    throw new AccessError('cargo_superior_ao_seu', 403);
  }
}

export function roleValida(meta: GabineteMetaLite, role: string): boolean {
  if (['admin', 'contabilista', 'estagiaria'].includes(role)) return true;
  return role.startsWith('custom:')
    && !!(meta.customRoles?.[role] || meta.customRoles?.[role.slice(7)]);
}

function exigirGestor(meta: GabineteMetaLite, auth: AuthContext): void {
  if (!podeGerirAcessos(meta, auth.uid)) throw new AccessError('sem_permissao_acessos', 403);
}

function roleRecebida(value: unknown, meta: GabineteMetaLite): string {
  const role = String(value || '').trim();
  if (!roleValida(meta, role)) throw new AccessError('cargo_invalido', 400);
  return role;
}

async function credentialIdDeterministico(gabineteId: string, email: string): Promise<string> {
  const digest = await hashEmail(`${gabineteId}:${normalizeEmail(email)}`);
  return `cred_${digest.slice(0, 24)}`;
}

function technicalAuthEmail(credentialId: string): string {
  return `employee+${credentialId}@auth.estudo360.pt`;
}

function technicalClaims(credentialId: string, gabineteId: string): Record<string, unknown> {
  return { employeeOnly: true, credentialId, gabineteId };
}

// ── Camada de dados (D1) — mesmas operações que existiam em Firestore ────────

async function atualizarMembros(
  env: Env,
  gabineteId: string,
  adicionar: NovoMembro[] = [],
  remover: string[] = [],
): Promise<void> {
  await atualizarMembrosD1(dbDe(env), gabineteId, adicionar, remover);
}

async function carregarCredencial(
  env: Env,
  credentialId: string,
  _fetchImpl?: typeof fetch,
): Promise<EmployeeCredential | null> {
  return carregarCredencialD1(dbDe(env), credentialId);
}

async function carregarIndice(
  env: Env,
  emailHash: string,
  _fetchImpl?: typeof fetch,
): Promise<EmployeeLoginIndex | null> {
  return carregarIndiceD1(dbDe(env), emailHash);
}

async function guardarIndice(
  env: Env,
  email: string,
  credentialId: string,
  _fetchImpl?: typeof fetch,
): Promise<void> {
  await guardarIndiceD1(dbDe(env), email, credentialId);
}

async function removerDoIndice(
  env: Env,
  email: string,
  credentialId: string,
  _fetchImpl?: typeof fetch,
): Promise<void> {
  await removerDoIndiceD1(dbDe(env), email, credentialId);
}

async function guardarCredencial(
  env: Env,
  cred: EmployeeCredential,
): Promise<void> {
  await guardarCredencialD1(dbDe(env), cred);
}

async function guardarPerfil(
  env: Env,
  cred: EmployeeCredential,
  _fetchImpl?: typeof fetch,
): Promise<void> {
  await guardarPerfilD1(dbDe(env), cred);
}

async function guardarColaborador(
  env: Env,
  cred: EmployeeCredential,
  _fetchImpl?: typeof fetch,
): Promise<void> {
  await guardarColaboradorD1(dbDe(env), cred);
}

async function marcarFalhaCriacao(
  env: Env,
  cred: EmployeeCredential,
  motivo: string,
): Promise<void> {
  const agora = Date.now();
  const atual = (await carregarCredencial(env, cred.credentialId).catch(() => null)) ?? cred;
  const erro: EmployeeCredential = { ...atual, status: 'error', failureReason: motivo, updatedAt: agora };
  await guardarCredencial(env, erro).catch(() => {});
  await guardarPerfil(env, erro).catch(() => {});
}

async function removerResiduosCriacao(
  env: Env,
  cred: EmployeeCredential,
  opcoes: { removerDaEquipa?: string[]; desativarAuth?: string[] } = {},
  _fetchImpl?: typeof fetch,
): Promise<void> {
  const { removerDaEquipa = [], desativarAuth = [] } = opcoes;
  const db = dbDe(env);
  await Promise.allSettled([
    // Se a falha aconteceu depois de escrever a equipa, o membro ficaria com
    // acesso real apesar de a UI dizer que a criação falhou.
    removerResiduosD1(db, cred, { removerDaEquipa }),
    ...desativarAuth.map((uid) => updateAuthUser(env, { localId: uid, disable: true, revoke: true }).catch(() => {})),
  ]);
}

export async function criarCredencial(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  const gabineteId = validarGabineteId(body.gabineteId);
  const meta = await loadGabinete(env, gabineteId);
  exigirGestor(meta, auth);

  const nome = validarNome(body.nome);
  const email = normalizeEmail(body.email);
  const password = validarPassword(body.password);
  const role = roleRecebida(body.role, meta);
  if (!podeAtribuirCargo(meta, auth, role)) {
    throw new AccessError('cargo_superior_ao_seu', 403);
  }
  if (!identificadorValido(email)) throw new AccessError('identificador_invalido', 400);
  if (email.endsWith('@auth.estudo360.pt')) throw new AccessError('email_reservado', 400);
  if (email === normalizeEmail(meta.ownerEmail)) throw new AccessError('email_do_dono', 409);
  if (password === email) throw new AccessError('password_fraca', 400);

  const emailHash = await hashEmail(email);
  const credentialId = await credentialIdDeterministico(gabineteId, email);
  const existente = await carregarCredencial(env, credentialId);
  if (existente?.status === 'active') throw new AccessError('email_ja_tem_acesso', 409);
  if (existente?.status === 'preparing' && Date.now() - Number(existente.updatedAt || 0) < 10 * 60_000) {
    throw new AccessError('acesso_a_ser_criado', 409);
  }
  const indice = await carregarIndice(env, emailHash);
  const credenciaisExistentes = await Promise.all(
    (indice?.credentialIds || []).slice(0, 20).map((id) => carregarCredencial(env, id)),
  );
  if (credenciaisExistentes.some((c) => c?.gabineteId === gabineteId && c.status === 'active')) {
    throw new AccessError('email_ja_tem_acesso', 409);
  }

  const normal = await lookupAuthByEmail(env, email).catch(() => null);
  if (parseCustomClaims(normal?.customAttributes).employeeOnly === true) {
    throw new AccessError('email_reservado', 409);
  }
  const normalUid = normal?.uid || existente?.normalUid;
  const normalJaEraMembro = !!normalUid && (
    normalUid === meta.ownerUid
    || normalUid === meta.id
    || !!meta.memberUids?.includes(normalUid)
  );
  const normalMembershipAddedByCredential = normalUid
    ? (typeof existente?.normalMembershipAddedByCredential === 'boolean'
        ? existente.normalMembershipAddedByCredential
        : !normalJaEraMembro)
    : false;
  const uid = `emp_${credentialId.slice(5)}`;
  const authEmail = technicalAuthEmail(credentialId);
  const claims = technicalClaims(credentialId, gabineteId);
  const agora = Date.now();
  const creationNonce = crypto.randomUUID();
  const cred: EmployeeCredential = {
    credentialId,
    gabineteId,
    uid,
    nome,
    email,
    emailHash,
    role,
    status: 'preparing',
    creationNonce,
    normalUid,
    normalMembershipAddedByCredential,
    createdAt: Number(existente?.createdAt || agora),
    createdBy: String(existente?.createdBy || auth.uid),
    updatedAt: agora,
  };

  try {
    const authExistente = await lookupAuthByUid(env, uid).catch(() => null);
    if (authExistente) {
      await updateAuthUser(env, {
        localId: uid,
        password,
        claims,
        disable: false,
        revoke: true,
      });
    } else {
      await createAuthUser(env, {
        localId: uid,
        email: authEmail,
        password,
        displayName: nome,
        claims,
      });
    }
    await guardarCredencial(env, cred);

    await atualizarMembros(env, gabineteId, [
      { uid, email, role },
      ...(normalUid && !normalJaEraMembro && normalMembershipAddedByCredential
        ? [{ uid: normalUid, email, role }]
        : []),
    ]);

    const ativa: EmployeeCredential = { ...cred, status: 'active', updatedAt: Date.now() };
    await guardarCredencial(env, ativa);
    await guardarIndice(env, email, credentialId);
    await guardarPerfil(env, ativa);
    await guardarColaborador(env, ativa);
    await writeAccessAudit(env, {
      uid: auth.uid,
      email: auth.email,
      gabineteId,
      type: 'create_employee_credential',
      detail: credentialId,
    });
    return {
      ok: true,
      colaborador: publicCollaborator(ativa),
      credencialId: credentialId,
      loginEmail: email,
      normalAccountLinked: !!normalUid,
    };
  } catch (e) {
    if (e instanceof AccessError) throw e;
    const concorrente = await carregarCredencial(env, credentialId).catch(() => null);
    if (!existente && concorrente && concorrente.status !== 'error' && concorrente.creationNonce !== creationNonce) {
      throw new AccessError('acesso_a_ser_criado', 409);
    }
    if (existente) {
      await guardarCredencial(env, { ...existente, updatedAt: Date.now() }).catch(() => {});
      await guardarPerfil(env, existente).catch(() => {});
    } else {
      await marcarFalhaCriacao(env, cred, 'falha_criacao').catch(() => {});
      await removerResiduosCriacao(env, cred, {
        removerDaEquipa: [uid, ...(normalUid && normalMembershipAddedByCredential ? [normalUid] : [])],
        desativarAuth: [uid],
      }).catch(() => {});
    }
    throw new AccessError('nao_foi_possivel_criar_acesso', 502);
  }
}

export async function atualizarCredencial(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  const credentialId = validarCredentialId(body.credentialId);
  const cred = await carregarCredencial(env, credentialId);
  if (!cred) throw new AccessError('credencial_nao_encontrada', 404);
  const meta = await loadGabinete(env, cred.gabineteId);
  exigirGestor(meta, auth);
  exigirGestaoDeCredencial(meta, auth, cred);
  const nome = validarNome(body.nome);
  const role = roleRecebida(body.role, meta);
  if (!podeAtribuirCargo(meta, auth, role)) {
    throw new AccessError('cargo_superior_ao_seu', 403);
  }

  // O utilizador de entrada pode ser renomeado (ex.: conta antiga com email a
  // passar a "ana.silva"). O login técnico não muda: só o índice de entrada.
  const pedido = body.identificador === undefined ? '' : normalizeEmail(body.identificador);
  let email = cred.email;
  let emailHash = cred.emailHash;
  if (pedido && pedido !== cred.email) {
    if (!identificadorValido(pedido)) throw new AccessError('identificador_invalido', 400);
    const novoHash = await hashEmail(pedido);
    const indice = await carregarIndice(env, novoHash);
    // O mesmo identificador pode existir noutro gabinete (é a password que
    // desempata no login). Dentro deste gabinete tem de ser único.
    const outros = (indice?.credentialIds || []).filter((id) => id !== credentialId);
    const credenciais = await Promise.all(outros.slice(0, 20).map((id) => carregarCredencial(env, id)));
    const emUso = credenciais.some((c) => c && c.gabineteId === cred.gabineteId && c.status === 'active');
    if (emUso) throw new AccessError('utilizador_em_uso', 409);
    email = pedido;
    emailHash = novoHash;
  }
  const mudouIdentificador = email !== cred.email;

  const updated: EmployeeCredential = {
    ...cred,
    nome,
    role,
    email,
    emailHash,
    updatedAt: Date.now(),
  };
  await Promise.all([
    atualizarMembros(env, cred.gabineteId, [
      { uid: cred.uid, email, role },
      ...(cred.normalUid && cred.normalMembershipAddedByCredential
        ? [{ uid: cred.normalUid, email, role }]
        : []),
    ]),
    guardarCredencial(env, updated),
    ...(mudouIdentificador
      ? [guardarIndice(env, email, credentialId), removerDoIndice(env, cred.email, credentialId)]
      : []),
    guardarPerfil(env, updated),
    guardarColaborador(env, updated),
    writeAccessAudit(env, {
      uid: auth.uid,
      email: auth.email,
      gabineteId: cred.gabineteId,
      type: mudouIdentificador ? 'rename_employee_identifier' : 'update_employee_credential',
      detail: mudouIdentificador ? `${cred.email} -> ${email}` : credentialId,
    }),
  ]);
  return { ok: true, colaborador: publicCollaborator(updated) };
}

export async function reporPassword(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  const credentialId = validarCredentialId(body.credentialId);
  const cred = await carregarCredencial(env, credentialId);
  if (!cred) throw new AccessError('credencial_nao_encontrada', 404);
  if (cred.status !== 'active') throw new AccessError('acesso_revogado', 409);
  const meta = await loadGabinete(env, cred.gabineteId);
  exigirGestor(meta, auth);
  exigirGestaoDeCredencial(meta, auth, cred);
  const password = validarPassword(body.password);
  const claims = technicalClaims(cred.credentialId, cred.gabineteId);
  await updateAuthUser(env, {
    localId: cred.uid,
    password,
    claims,
    revoke: true,
  });
  const updatedAt = Date.now();
  await guardarCredencial(env, {
    ...cred,
    passwordUpdatedAt: updatedAt,
    passwordUpdatedBy: auth.uid,
    updatedAt,
  });
  await writeAccessAudit(env, {
    uid: auth.uid,
    email: auth.email,
    gabineteId: cred.gabineteId,
    type: 'reset_employee_password',
    detail: credentialId,
  });
  return { ok: true, credencialId: credentialId, loginEmail: cred.email, updatedAt };
}

export async function alterarPasswordPropria(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  if (auth.claims.employeeOnly !== true) throw new AccessError('conta_nao_tecnica', 403);
  const credentialId = validarCredentialId(auth.claims.credentialId);
  const cred = await carregarCredencial(env, credentialId);
  if (!cred || cred.uid !== auth.uid) throw new AccessError('credencial_nao_encontrada', 404);
  if (cred.status !== 'active') throw new AccessError('acesso_revogado', 403);
  const passwordAtual = String(body.passwordAtual || '');
  const passwordNova = validarPassword(body.passwordNova);
  const confirmada = await signInAuthPassword(env, technicalAuthEmail(credentialId), passwordAtual);
  if (!confirmada || confirmada.uid !== cred.uid) throw new AccessError('password_atual_incorreta', 401);
  await updateAuthUser(env, {
    localId: cred.uid,
    password: passwordNova,
    claims: technicalClaims(cred.credentialId, cred.gabineteId),
  });
  const updatedAt = Date.now();
  await guardarCredencial(env, {
    ...cred,
    passwordUpdatedAt: updatedAt,
    passwordUpdatedBy: cred.uid,
    updatedAt,
  });
  await writeAccessAudit(env, {
    uid: cred.uid,
    email: cred.email,
    gabineteId: cred.gabineteId,
    type: 'change_own_employee_password',
    detail: credentialId,
  });
  return { ok: true };
}

async function existeOutraCredencialAtiva(
  env: Env,
  cred: EmployeeCredential,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const indice = await carregarIndice(env, cred.emailHash, fetchImpl);
  const outras = (indice?.credentialIds || []).filter((id) => id !== cred.credentialId);
  const carregadas = await Promise.all(outras.slice(0, 20).map((id) => carregarCredencial(env, id, fetchImpl)));
  return carregadas.some((c) => c?.status === 'active' && c.gabineteId === cred.gabineteId);
}

export async function removerAcesso(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  const credentialId = validarCredentialId(body.credentialId);
  const cred = await carregarCredencial(env, credentialId);
  if (!cred) throw new AccessError('credencial_nao_encontrada', 404);
  const meta = await loadGabinete(env, cred.gabineteId);
  exigirGestor(meta, auth);
  exigirGestaoDeCredencial(meta, auth, cred);
  if (cred.uid === meta.ownerUid || cred.normalUid === meta.ownerUid) {
    throw new AccessError('dono_nao_pode_ser_removido', 409);
  }

  const removeUids = [cred.uid];
  if (cred.normalUid && cred.normalMembershipAddedByCredential && !(await existeOutraCredencialAtiva(env, cred))) {
    if (cred.normalUid === meta.ownerUid || cred.normalUid === meta.id) {
      throw new AccessError('dono_nao_pode_ser_removido', 409);
    }
    removeUids.push(cred.normalUid);
  }
  const agora = Date.now();
  const revoked: EmployeeCredential = {
    ...cred,
    status: 'revoked',
    revokedAt: agora,
    revokedBy: auth.uid,
    updatedAt: agora,
  };
  await Promise.all([
    atualizarMembros(env, cred.gabineteId, [], removeUids),
    guardarCredencial(env, revoked),
    guardarPerfil(env, revoked),
    removerColaboradorD1(dbDe(env), cred.gabineteId, credentialId),
    // Sem isto, a password técnica continuava válida e o token antigo passava
    // no lookup até expirar. Best-effort: a remoção não falha por causa disto.
    updateAuthUser(env, { localId: cred.uid, disable: true, revoke: true }).catch(() => {}),
    writeAccessAudit(env, {
      uid: auth.uid,
      email: auth.email,
      gabineteId: cred.gabineteId,
      type: 'revoke_employee_access',
      detail: credentialId,
    }),
  ]);
  return { ok: true, credencialId: credentialId, status: 'revoked' };
}

interface LoginMatch {
  cred: EmployeeCredential;
  authEmail: string;
}

async function tentarPasswords(
  env: Env,
  credenciais: EmployeeCredential[],
  password: string,
): Promise<LoginMatch[]> {
  const out: LoginMatch[] = [];
  for (const cred of credenciais.slice(0, 12)) {
    const authEmail = technicalAuthEmail(cred.credentialId);
    const match = await signInAuthPassword(env, authEmail, password);
    if (match?.uid === cred.uid) out.push({ cred, authEmail });
  }
  return out;
}

export async function loginTecnico(
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const email = normalizeEmail(body.email);
  const password = String(body.password || '');
  if (!identificadorValido(email) || !password || password.length > 128) {
    throw new AccessError('credenciais_invalidas', 401);
  }
  const emailHash = await hashEmail(email);
  const indice = await carregarIndice(env, emailHash);
  if (!indice?.credentialIds?.length) throw new AccessError('credenciais_invalidas', 401);
  const credenciais = (await Promise.all(
    indice.credentialIds.slice(0, 20).map((id) => carregarCredencial(env, id)),
  )).filter((c): c is EmployeeCredential => !!c);
  const ativas = credenciais.filter((c) => c.status === 'active');
  const ativasMatch = await tentarPasswords(env, ativas, password);
  if (ativasMatch.length > 1) throw new AccessError('credenciais_ambiguas', 409);
  if (ativasMatch.length === 1) {
    const { cred } = ativasMatch[0];
    const token = await createEmployeeCustomToken(
      env,
      cred.uid,
      technicalClaims(cred.credentialId, cred.gabineteId),
    );
    return {
      ok: true,
      token,
      credentialId: cred.credentialId,
      gabineteId: cred.gabineteId,
      status: 'active',
    };
  }

  const revogadas = credenciais.filter((c) => c.status === 'revoked');
  const revogadasMatch = await tentarPasswords(env, revogadas, password);
  // Conta removida: nunca emitir token. O frontend já traduz este código.
  if (revogadasMatch.length > 0) throw new AccessError('acesso_revogado', 403);
  throw new AccessError('credenciais_invalidas', 401);
}

export async function vincularContaNormal(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  if (auth.claims.employeeOnly === true) throw new AccessError('conta_tecnica', 403);
  const email = normalizeEmail(auth.email);
  if (!emailValido(email)) return { ok: true, gabinetesVinculados: [] };
  const password = String(body.password || '');
  if (!password) throw new AccessError('password_obrigatoria', 400);
  const emailHash = await hashEmail(email);
  const indice = await carregarIndice(env, emailHash);
  if (!indice?.credentialIds?.length) return { ok: true, gabinetesVinculados: [] };
  const credenciais = (await Promise.all(
    indice.credentialIds.slice(0, 20).map((id) => carregarCredencial(env, id)),
  )).filter((c): c is EmployeeCredential => !!c && c.status === 'active');

  const matches = await tentarPasswords(env, credenciais, password);
  if (matches.length > 1) throw new AccessError('credenciais_ambiguas', 409);
  if (matches.length === 0) throw new AccessError('credenciais_invalidas', 401);

  const cred = matches[0].cred;
  const meta = await loadGabinete(env, cred.gabineteId);
  if (meta.ownerUid === auth.uid) return { ok: true, gabinetesVinculados: [] };
  const jaEraMembro = !!meta.memberUids?.includes(auth.uid);
  if (!jaEraMembro) {
    await atualizarMembros(env, cred.gabineteId, [{
      uid: auth.uid,
      email,
      role: cred.role,
    }]);
  }
  let atualizado = cred;
  if (!cred.normalUid) {
    atualizado = {
      ...cred,
      normalUid: auth.uid,
      normalMembershipAddedByCredential: !jaEraMembro,
      updatedAt: Date.now(),
    };
    await guardarCredencial(env, atualizado);
  }
  await guardarColaborador(env, atualizado).catch(() => {});
  await writeAccessAudit(env, {
    uid: auth.uid,
    email,
    gabineteId: cred.gabineteId,
    type: 'link_normal_account',
    detail: cred.credentialId,
  });
  return { ok: true, gabinetesVinculados: [cred.gabineteId] };
}

/**
 * Limpeza dos convites antigos: a coleção `convites` não foi importada para a
 * D1 (estava vazia no inventário F0), por isso só há que limpar os campos
 * `invite*` guardados em `gabinetes.extra`. Mantém o mesmo contrato externo.
 */
export async function migrarConvitesLegados(
  request: Request,
  env: Env,
): Promise<Record<string, unknown>> {
  const auth = await authContext(request, env);
  if (!auth) throw new AccessError('sessao_invalida', 401);
  if (auth.email !== 'admin@estudo360.pt') throw new AccessError('apenas_admin', 403);
  const convitesRemovidos = 0;
  const { gabinetesLimpos } = await limparConvitesLegadosD1(dbDe(env));
  await writeAccessAudit(env, {
    uid: auth.uid,
    email: auth.email,
    type: 'migrate_legacy_invites',
    detail: `${convitesRemovidos} convites, ${gabinetesLimpos} gabinetes`,
  });
  return { ok: true, convitesRemovidos, gabinetesLimpos };
}
