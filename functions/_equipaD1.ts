/**
 * Equipa / acessos em Cloudflare D1 (binding DATA_DB) — substitui o Firestore
 * nas tabelas `gabinetes`, `gab_membros`, `gab_custom_roles`, `gab_docs`
 * (col='colaboradores'), `employee_credentials`, `employee_login_indexes`,
 * `employee_profiles` e `audit_events` (via `writeAccessAudit`).
 *
 * Funções puras de acesso a dados (sem HTTP nem Identity Toolkit): as
 * validações e os fluxos de negócio continuam em `_equipaAccess.ts`.
 */
import { d1Batch, parseJson } from './_d1';
import type { D1Like } from './_d1';
import { carregarGabinete } from './_acessoD1';
import type { GabineteMeta } from './_acessoD1';
import { hashEmail } from './_firebaseAdmin';

export interface NovoMembro {
  uid: string;
  email: string;
  role: string;
}

export interface EmployeeCredential {
  credentialId: string;
  gabineteId: string;
  uid: string;
  nome: string;
  email: string;
  emailHash: string;
  role: string;
  status: 'preparing' | 'active' | 'revoked' | 'error';
  creationNonce?: string;
  normalUid?: string;
  normalMembershipAddedByCredential?: boolean;
  createdAt: number;
  createdBy: string;
  updatedAt: number;
  passwordUpdatedAt?: number;
  passwordUpdatedBy?: string;
  revokedAt?: number;
  revokedBy?: string;
  failureReason?: string;
  [key: string]: unknown;
}

export interface EmployeeLoginIndex {
  email: string;
  credentialIds: string[];
  updatedAt: number;
  [key: string]: unknown;
}

export interface EmployeeProfile {
  credentialId: string;
  gabineteId: string;
  nome: string;
  email: string;
  role: string;
  status: 'active' | 'revoked' | 'error';
  createdAt: number;
  updatedAt: number;
  [key: string]: unknown;
}

function normalizeEmail(value: unknown): string {
  return String(value || '').trim().toLowerCase();
}

// ── Gabinete / membros ───────────────────────────────────────────────────────

/** Lê `gabinetes` + `gab_membros` + `gab_custom_roles` (via `_acessoD1`). */
export async function loadGabinete(db: D1Like, gabineteId: string): Promise<GabineteMeta | null> {
  if (!gabineteId || gabineteId === 'shared') return null;
  return carregarGabinete(db, gabineteId);
}

const INS_MEMBRO =
  'INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?) ' +
  'ON CONFLICT(gabinete_id, uid) DO UPDATE SET role = excluded.role, email = excluded.email, added_at = excluded.added_at';
const DEL_MEMBRO = 'DELETE FROM gab_membros WHERE gabinete_id = ? AND uid = ?';
const UPD_GAB_UPDATED = 'UPDATE gabinetes SET updated_at = ? WHERE id = ?';

export const SQL_EQUIPA = { INS_MEMBRO, DEL_MEMBRO, UPD_GAB_UPDATED } as const;

/**
 * Adiciona/atualiza e remove membros num único batch atómico.
 * Equivale ao antigo `commitFirestoreFields` (members + memberUids + updatedAt).
 */
export async function atualizarMembros(
  db: D1Like,
  gabineteId: string,
  adicionar: NovoMembro[] = [],
  remover: string[] = [],
): Promise<void> {
  const removerSet = new Set(remover.filter(Boolean));
  const porUid = new Map<string, NovoMembro>();
  for (const membro of adicionar) {
    if (!membro.uid || removerSet.has(membro.uid)) continue;
    porUid.set(membro.uid, membro);
  }
  const agora = Date.now();
  const stmts = [];
  for (const membro of porUid.values()) {
    stmts.push(
      db
        .prepare(INS_MEMBRO)
        .bind(gabineteId, membro.uid, membro.role, normalizeEmail(membro.email), agora),
    );
  }
  for (const uid of removerSet) {
    stmts.push(db.prepare(DEL_MEMBRO).bind(gabineteId, uid));
  }
  stmts.push(db.prepare(UPD_GAB_UPDATED).bind(agora, gabineteId));
  await d1Batch(db, stmts);
}

// ── Credenciais ──────────────────────────────────────────────────────────────

interface LinhaCredencial {
  credential_id: string;
  gabinete_id: string;
  uid: string;
  nome: string;
  email: string;
  email_hash: string;
  role: string;
  status: string;
  normal_uid: string | null;
  created_at: number | null;
  updated_at: number | null;
  data: string | null;
}

const SEL_CRED = 'SELECT * FROM employee_credentials WHERE credential_id = ?';
const UPS_CRED =
  'INSERT INTO employee_credentials (credential_id, gabinete_id, uid, nome, email, email_hash, role, status, normal_uid, created_at, updated_at, data) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(credential_id) DO UPDATE SET ' +
  'gabinete_id = excluded.gabinete_id, uid = excluded.uid, nome = excluded.nome, email = excluded.email, ' +
  'email_hash = excluded.email_hash, role = excluded.role, status = excluded.status, normal_uid = excluded.normal_uid, ' +
  'created_at = excluded.created_at, updated_at = excluded.updated_at, data = excluded.data';
const DEL_CRED = 'DELETE FROM employee_credentials WHERE credential_id = ?';

export async function carregarCredencial(
  db: D1Like,
  credentialId: string,
): Promise<EmployeeCredential | null> {
  const row = await db.prepare(SEL_CRED).bind(credentialId).first<LinhaCredencial>();
  if (!row) return null;
  const d = parseJson<Record<string, unknown>>(row.data, {});
  const status = String(d.status ?? row.status ?? 'preparing');
  const cred: EmployeeCredential = {
    ...d,
    credentialId: String(row.credential_id || d.credentialId || credentialId),
    gabineteId: String(d.gabineteId ?? row.gabinete_id ?? ''),
    uid: String(d.uid ?? row.uid ?? ''),
    nome: String(d.nome ?? row.nome ?? ''),
    email: String(d.email ?? row.email ?? ''),
    emailHash: String(d.emailHash ?? row.email_hash ?? ''),
    role: String(d.role ?? row.role ?? ''),
    status: (status === 'active' || status === 'revoked' || status === 'error' || status === 'preparing'
      ? status
      : 'preparing') as EmployeeCredential['status'],
    createdAt: Number(d.createdAt ?? row.created_at ?? 0) || 0,
    updatedAt: Number(d.updatedAt ?? row.updated_at ?? 0) || 0,
    createdBy: String(d.createdBy ?? ''),
  };
  const normalUid = d.normalUid ?? row.normal_uid ?? undefined;
  if (normalUid !== undefined && normalUid !== null && normalUid !== '') cred.normalUid = String(normalUid);
  else delete cred.normalUid;
  return cred;
}

export async function guardarCredencial(db: D1Like, cred: EmployeeCredential): Promise<void> {
  const data = JSON.stringify(cred);
  await db
    .prepare(UPS_CRED)
    .bind(
      cred.credentialId,
      cred.gabineteId,
      cred.uid,
      cred.nome,
      cred.email,
      cred.emailHash || '',
      cred.role,
      cred.status,
      cred.normalUid ?? null,
      Number.isFinite(Number(cred.createdAt)) ? Number(cred.createdAt) : null,
      Number.isFinite(Number(cred.updatedAt)) ? Number(cred.updatedAt) : null,
      data,
    )
    .run();
}

export async function removerCredencial(db: D1Like, credentialId: string): Promise<void> {
  await db.prepare(DEL_CRED).bind(credentialId).run();
}

// ── Índice de login por identificador (email/utilizador) ────────────────────

interface LinhaIndice {
  email_hash: string;
  email: string;
  credential_ids: string;
  updated_at: number;
}

const SEL_INDICE = 'SELECT * FROM employee_login_indexes WHERE email_hash = ?';
const UPS_INDICE =
  'INSERT INTO employee_login_indexes (email_hash, email, credential_ids, updated_at) VALUES (?, ?, ?, ?) ' +
  'ON CONFLICT(email_hash) DO UPDATE SET email = excluded.email, credential_ids = excluded.credential_ids, updated_at = excluded.updated_at';
const DEL_INDICE = 'DELETE FROM employee_login_indexes WHERE email_hash = ?';

export async function carregarIndice(
  db: D1Like,
  emailHash: string,
): Promise<EmployeeLoginIndex | null> {
  const row = await db.prepare(SEL_INDICE).bind(emailHash).first<LinhaIndice>();
  if (!row) return null;
  const ids = parseJson<unknown>(row.credential_ids, []);
  return {
    email: String(row.email || ''),
    credentialIds: Array.isArray(ids) ? ids.map(String) : [],
    updatedAt: Number(row.updated_at) || 0,
  };
}

export async function guardarIndice(
  db: D1Like,
  email: string,
  credentialId: string,
): Promise<void> {
  const emailHash = await hashEmail(email);
  const atual = await carregarIndice(db, emailHash);
  const credentialIds = Array.from(new Set([...(atual?.credentialIds || []), credentialId]));
  await db
    .prepare(UPS_INDICE)
    .bind(emailHash, normalizeEmail(email), JSON.stringify(credentialIds), Date.now())
    .run();
}

export async function removerDoIndice(
  db: D1Like,
  email: string,
  credentialId: string,
): Promise<void> {
  const emailHash = await hashEmail(email);
  const atual = await carregarIndice(db, emailHash);
  if (!atual?.credentialIds?.length) return;
  const restantes = atual.credentialIds.filter((id) => id !== credentialId);
  if (!restantes.length) {
    await db.prepare(DEL_INDICE).bind(emailHash).run();
    return;
  }
  await db
    .prepare(UPS_INDICE)
    .bind(emailHash, atual.email || normalizeEmail(email), JSON.stringify(restantes), Date.now())
    .run();
}

// ── Perfis técnicos ──────────────────────────────────────────────────────────

interface LinhaPerfil {
  uid: string;
  credential_id: string | null;
  gabinete_id: string | null;
  nome: string | null;
  email: string | null;
  role: string | null;
  status: string | null;
  created_at: number | null;
  updated_at: number | null;
  data: string | null;
}

const SEL_PERFIL = 'SELECT * FROM employee_profiles WHERE uid = ?';
const UPS_PERFIL =
  'INSERT INTO employee_profiles (uid, credential_id, gabinete_id, nome, email, role, status, created_at, updated_at, data) ' +
  'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(uid) DO UPDATE SET ' +
  'credential_id = excluded.credential_id, gabinete_id = excluded.gabinete_id, nome = excluded.nome, email = excluded.email, ' +
  'role = excluded.role, status = excluded.status, created_at = excluded.created_at, updated_at = excluded.updated_at, data = excluded.data';
const DEL_PERFIL = 'DELETE FROM employee_profiles WHERE uid = ?';

function perfilDeLinha(row: LinhaPerfil): EmployeeProfile {
  const d = parseJson<Record<string, unknown>>(row.data, {});
  const rawStatus = String(d.status ?? row.status ?? '');
  const status: EmployeeProfile['status'] = rawStatus === 'revoked' ? 'revoked' : rawStatus === 'error' ? 'error' : 'active';
  return {
    ...d,
    credentialId: String(d.credentialId ?? row.credential_id ?? ''),
    gabineteId: String(d.gabineteId ?? row.gabinete_id ?? ''),
    nome: String(d.nome ?? row.nome ?? ''),
    email: String(d.email ?? row.email ?? ''),
    role: String(d.role ?? row.role ?? ''),
    status,
    createdAt: Number(d.createdAt ?? row.created_at ?? 0) || 0,
    updatedAt: Number(d.updatedAt ?? row.updated_at ?? 0) || 0,
  };
}

export async function carregarPerfil(db: D1Like, uid: string): Promise<EmployeeProfile | null> {
  const row = await db.prepare(SEL_PERFIL).bind(uid).first<LinhaPerfil>();
  return row ? perfilDeLinha(row) : null;
}

export async function guardarPerfil(db: D1Like, cred: EmployeeCredential): Promise<void> {
  const profile: EmployeeProfile = {
    credentialId: cred.credentialId,
    gabineteId: cred.gabineteId,
    nome: cred.nome,
    email: cred.email,
    role: cred.role,
    status: cred.status === 'active' ? 'active' : cred.status === 'revoked' ? 'revoked' : 'error',
    createdAt: cred.createdAt,
    updatedAt: cred.updatedAt,
  };
  await db
    .prepare(UPS_PERFIL)
    .bind(
      cred.uid,
      profile.credentialId,
      profile.gabineteId,
      profile.nome,
      profile.email,
      profile.role,
      profile.status,
      Number(profile.createdAt) || 0,
      Number(profile.updatedAt) || 0,
      JSON.stringify(profile),
    )
    .run();
}

export async function removerPerfil(db: D1Like, uid: string): Promise<void> {
  await db.prepare(DEL_PERFIL).bind(uid).run();
}

/**
 * Conta técnica (`employeeOnly`): o perfil na D1 tem de estar ativo e bater
 * certo com `uid`, `credentialId` e `gabineteId` dos claims do token. Uma
 * credencial revogada falha aqui no pedido seguinte (o token pode ainda ser válido).
 */
export async function perfilTecnicoAtivo(
  db: D1Like,
  uid: string,
  claims: { credentialId?: unknown; gabineteId?: unknown },
): Promise<boolean> {
  const credentialId = typeof claims.credentialId === 'string' ? claims.credentialId : '';
  const gabineteId = typeof claims.gabineteId === 'string' ? claims.gabineteId : '';
  if (!uid || !credentialId || !gabineteId) return false;
  const perfil = await db
    .prepare('SELECT uid, credential_id, gabinete_id, status FROM employee_profiles WHERE uid = ?')
    .bind(uid)
    .first<{ uid?: string; credential_id?: string | null; gabinete_id?: string | null; status?: string | null }>();
  if (!perfil) return false;
  return String(perfil.status || '') === 'active'
    && String(perfil.credential_id || '') === credentialId
    && String(perfil.gabinete_id || '') === gabineteId
    && String(perfil.uid || '') === uid;
}

// ── Colaboradores (gab_docs col='colaboradores') ─────────────────────────────

export function publicCollaborator(cred: EmployeeCredential): Record<string, unknown> {
  return {
    id: cred.credentialId,
    credentialId: cred.credentialId,
    nome: cred.nome,
    email: cred.email,
    role: cred.role,
    status: cred.status === 'active' ? 'ativo' : 'pendente',
    linkedUid: cred.normalUid || cred.uid,
    accessStatus: cred.status,
    createdAt: cred.createdAt,
    updatedAt: cred.updatedAt,
    _updatedAt: cred.updatedAt,
  };
}

const UPS_COLABORADOR =
  'INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ' +
  'ON CONFLICT(gabinete_id, col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by';
const DEL_COLABORADOR = 'DELETE FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?';
const INS_CHANGE_FLAG = "INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, ?, ?, 'set', ? WHERE changes() > 0";
const INS_CHANGE_DEL = "INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, ?, ?, 'delete', ? WHERE changes() > 0";

export async function guardarColaborador(db: D1Like, cred: EmployeeCredential): Promise<void> {
  const updatedAt = Number(cred.updatedAt) || Date.now();
  const data = JSON.stringify(publicCollaborator(cred));
  await d1Batch(db, [
    db.prepare(UPS_COLABORADOR).bind(cred.gabineteId, 'colaboradores', cred.credentialId, data, updatedAt, cred.uid),
    db.prepare(INS_CHANGE_FLAG).bind(cred.gabineteId, 'colaboradores', cred.credentialId, updatedAt),
  ]);
}

export async function removerColaborador(db: D1Like, gabineteId: string, credentialId: string): Promise<void> {
  await d1Batch(db, [
    db.prepare(DEL_COLABORADOR).bind(gabineteId, 'colaboradores', credentialId),
    db.prepare(INS_CHANGE_DEL).bind(gabineteId, 'colaboradores', credentialId, Date.now()),
  ]);
}

// ── Limpeza de resíduos de criação falhada ───────────────────────────────────

export async function removerResiduos(
  db: D1Like,
  cred: EmployeeCredential,
  opcoes: { removerDaEquipa?: string[] } = {},
): Promise<void> {
  const removerDaEquipa = opcoes.removerDaEquipa ?? [];
  await Promise.allSettled([
    removerColaborador(db, cred.gabineteId, cred.credentialId),
    removerPerfil(db, cred.uid),
    removerCredencial(db, cred.credentialId),
    removerDaEquipa.length
      ? atualizarMembros(db, cred.gabineteId, [], removerDaEquipa)
      : Promise.resolve(),
  ]);
}

// ── Convites legados (limpeza em `gabinetes.extra`) ──────────────────────────

const CAMPOS_CONVITE = ['inviteEmails', 'invites', 'inviteRoles', 'inviteExpiries'] as const;

/**
 * Limpa os metadados de convites antigos de `gabinetes.extra` na D1 (a antiga
 * coleção `convites` não foi importada: estava vazia no inventário F0).
 */
export async function limparConvitesLegados(
  db: D1Like,
): Promise<{ gabinetesLimpos: number }> {
  const res = await db.prepare('SELECT id, extra FROM gabinetes').all<{ id: string; extra: string }>();
  const rows = res.results || [];
  const stmts = [];
  const agora = Date.now();
  let gabinetesLimpos = 0;
  for (const row of rows) {
    const extra = parseJson<Record<string, unknown>>(row.extra, {});
    let mudou = false;
    for (const campo of CAMPOS_CONVITE) {
      if (Object.prototype.hasOwnProperty.call(extra, campo)) {
        delete extra[campo];
        mudou = true;
      }
    }
    if (!mudou) continue;
    gabinetesLimpos++;
    stmts.push(
      db.prepare('UPDATE gabinetes SET extra = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(extra), agora, String(row.id)),
    );
  }
  if (stmts.length) await d1Batch(db, stmts);
  return { gabinetesLimpos };
}
