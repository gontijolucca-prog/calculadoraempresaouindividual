/**
 * Autorização multi-gabinete na D1 — UM único módulo, espelho de firestore.rules
 * e de `resolverAcessoContabilidade` (_contabilidade.ts).
 *
 * Regras de ouro (ver docs/MIGRACAO-D1.md §3.2 e §7.2):
 *  - `gabineteId` `shared` é sempre recusado;
 *  - `uid` vem sempre do token verificado, nunca do corpo;
 *  - `col` tem de estar na whitelist; `contabilidade` e `employee_*` nunca
 *    entram no endpoint genérico de documentos;
 *  - cargo `custom:…` com `gerir-equipa` NÃO pode alterar membros nem cargos.
 */
import { parseJson, ehObjetoPlano, timestampValido, CHARS_DOC_PADRAO, CHARS_DOC_COFRE } from './_d1';
import type { D1Like } from './_d1';

export const ID_DOC_RE = /^[A-Za-z0-9_-]{1,128}$/;
export const GAB_ID_RE = /^gab_[a-z0-9]{8,}$/;

export const COLECOES_GABINETE = [
  'actas', 'alertasGeral', 'assuntosGeral', 'clientes', 'cofre', 'colaboradores',
  'contactosGeral', 'conversas', 'documentos', 'envios', 'meta', 'modelos',
  'obrigacoes', 'ocorrencias', 'propostas', 'tarefas', 'tempos',
] as const;
export type ColGabinete = (typeof COLECOES_GABINETE)[number];

/** Whitelist do endpoint genérico /api/db (plano §3.2; exclui contabilidade e legado assuntosGeral). */
export const COLECOES_API = [
  'actas', 'alertasGeral', 'clientes', 'cofre', 'colaboradores',
  'contactosGeral', 'conversas', 'documentos', 'envios', 'meta', 'modelos',
  'obrigacoes', 'ocorrencias', 'propostas', 'tarefas', 'tempos',
] as const;

export const PERMISSOES_ADMIN = [
  'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
  'ver-cofre', 'editar-cofre', 'apagar', 'restaurar', 'purgar',
  'gerir-equipa', 'gerir-acessos', 'gerir-gabinete',
  'ver-contabilidade', 'editar-contabilidade',
];
export const PERMISSOES_CONTABILISTA = [
  'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
  'ver-cofre', 'editar-cofre', 'apagar', 'restaurar',
  'ver-contabilidade', 'editar-contabilidade',
];
export const PERMISSOES_ESTAGIARIA = ['editar-operacional'];

export interface MembroMeta {
  role: string;
  addedAt: number;
  email: string;
}
export interface CustomRole {
  nome: string;
  permissoes: string[];
  createdAt?: number;
  createdBy?: string;
}
export interface GabineteMeta {
  id: string;
  nome: string;
  nif?: string | null;
  ownerUid: string;
  ownerEmail: string;
  createdAt: number;
  updatedAt: number;
  memberUids: string[];
  members: Record<string, MembroMeta>;
  customRoles: Record<string, CustomRole>;
  extra: Record<string, unknown>;
}

interface LinhaGabinete {
  id: string;
  nome: string;
  nif: string | null;
  owner_uid: string;
  owner_email: string;
  created_at: number;
  updated_at: number;
  extra: string;
}
interface LinhaMembro {
  uid: string;
  role: string;
  email: string;
  added_at: number;
}
interface LinhaCargo {
  role_id: string;
  nome: string;
  permissoes: string;
  created_at: number | null;
  created_by: string | null;
}

/** Lê gabinetes + gab_membros + gab_custom_roles e monta a GabineteMeta (forma Firestore). */
export async function carregarGabinete(db: D1Like, gid: string): Promise<GabineteMeta | null> {
  if (!gid || !ID_DOC_RE.test(gid) || gid === 'shared') return null;
  const row = await db
    .prepare('SELECT id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra FROM gabinetes WHERE id = ?')
    .bind(gid)
    .first<LinhaGabinete>();
  if (!row) return null;
  const membros = await db
    .prepare('SELECT uid, role, email, added_at FROM gab_membros WHERE gabinete_id = ?')
    .bind(gid)
    .all<LinhaMembro>();
  const cargos = await db
    .prepare('SELECT role_id, nome, permissoes, created_at, created_by FROM gab_custom_roles WHERE gabinete_id = ?')
    .bind(gid)
    .all<LinhaCargo>();
  const members: Record<string, MembroMeta> = {};
  const memberUids: string[] = [];
  for (const m of membros.results || []) {
    memberUids.push(String(m.uid));
    members[String(m.uid)] = {
      role: String(m.role || 'contabilista'),
      addedAt: Number(m.added_at) || 0,
      email: String(m.email || ''),
    };
  }
  const customRoles: Record<string, CustomRole> = {};
  for (const c of cargos.results || []) {
    const permissoes = parseJson<unknown>(c.permissoes, []);
    customRoles[String(c.role_id)] = {
      nome: String(c.nome || ''),
      permissoes: Array.isArray(permissoes) ? permissoes.map(String) : [],
      ...(c.created_at !== null && c.created_at !== undefined ? { createdAt: Number(c.created_at) } : {}),
      ...(c.created_by !== null && c.created_by !== undefined ? { createdBy: String(c.created_by) } : {}),
    };
  }
  return {
    id: String(row.id),
    nome: String(row.nome || ''),
    nif: row.nif,
    ownerUid: String(row.owner_uid || ''),
    ownerEmail: String(row.owner_email || ''),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    memberUids,
    members,
    customRoles,
    extra: parseJson<Record<string, unknown>>(row.extra, {}),
  };
}

/** Meta sintética para o namespace legado `gabinete/{uid}` sem doc em `gabinetes` (gabIsOwnerUid). */
export function metaLegadoDono(gid: string, uid: string): GabineteMeta {
  return {
    id: gid,
    nome: '',
    nif: null,
    ownerUid: uid,
    ownerEmail: '',
    createdAt: 0,
    updatedAt: 0,
    memberUids: [uid],
    members: { [uid]: { role: 'admin', addedAt: 0, email: '' } },
    customRoles: {},
    extra: {},
  };
}

export function gabIsUser(meta: GabineteMeta, uid: string): boolean {
  if (!uid || meta.id === 'shared') return false;
  return uid === meta.id || uid === meta.ownerUid || meta.memberUids.includes(uid);
}

/** admin (dono/id legado/role admin) · members[uid].role · memberUids → contabilista · senão null */
export function papelDoMembro(meta: GabineteMeta, uid: string): string | null {
  if (!uid || !gabIsUser(meta, uid)) return null;
  if (meta.ownerUid === uid || meta.id === uid) return 'admin';
  const direto = String(meta.members?.[uid]?.role || '').trim();
  if (direto) return direto;
  if (meta.memberUids.includes(uid)) return 'contabilista';
  return null;
}

export function permissoesDoCargo(meta: GabineteMeta, role: string | null): string[] {
  if (!role) return [];
  if (role === 'admin') return PERMISSOES_ADMIN;
  if (role === 'contabilista') return PERMISSOES_CONTABILISTA;
  if (role === 'estagiaria') return PERMISSOES_ESTAGIARIA;
  if (role.startsWith('custom:')) {
    return meta.customRoles?.[role]?.permissoes
      || meta.customRoles?.[role.slice('custom:'.length)]?.permissoes
      || [];
  }
  return [];
}

export function temPermissao(meta: GabineteMeta, uid: string, perm: string): boolean {
  const role = papelDoMembro(meta, uid);
  if (!role) return false;
  return permissoesDoCargo(meta, role).includes(perm);
}

function papelAdminOuContab(meta: GabineteMeta, uid: string): boolean {
  const role = papelDoMembro(meta, uid);
  return role === 'admin' || role === 'contabilista';
}

export function podeVerCofre(meta: GabineteMeta, uid: string): boolean {
  return papelAdminOuContab(meta, uid) || temPermissao(meta, uid, 'ver-cofre');
}

export function podeEditarCol(meta: GabineteMeta, uid: string, col: string): boolean {
  return papelAdminOuContab(meta, uid)
    || (col === 'cofre' && temPermissao(meta, uid, 'editar-cofre'))
    || (col === 'clientes' && temPermissao(meta, uid, 'editar-clientes'))
    || (col === 'obrigacoes' && temPermissao(meta, uid, 'gerir-obrigacoes'));
}

export function podeApagarCol(meta: GabineteMeta, uid: string, col: string): boolean {
  const base = papelAdminOuContab(meta, uid);
  if (col !== 'cofre') {
    return base || temPermissao(meta, uid, 'apagar') || temPermissao(meta, uid, 'purgar');
  }
  return podeVerCofre(meta, uid)
    && (base || temPermissao(meta, uid, 'apagar') || temPermissao(meta, uid, 'editar-cofre'));
}

export function podeLixeira(meta: GabineteMeta, uid: string): boolean {
  return papelAdminOuContab(meta, uid)
    || temPermissao(meta, uid, 'restaurar')
    || temPermissao(meta, uid, 'apagar');
}

export function isColRestrita(col: string): boolean {
  return col === 'cofre' || col === 'clientes' || col === 'obrigacoes';
}

export function isColLixeira(col: string): boolean {
  return col === 'clientes' || col === 'tarefas' || col === 'obrigacoes'
    || col === 'contactosGeral' || col === 'alertasGeral' || col === 'ocorrencias'
    || col === 'documentos';
}

function tinhaCampo(obj: Record<string, unknown>, chave: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, chave);
}

/** Soft-delete (deletedAt > 0) ou restauro (deletedAt volta a 0/removido) — como nas regras. */
export function isLixeiraChange(antes: Record<string, unknown> | null, depois: Record<string, unknown>): boolean {
  if (tinhaCampo(depois, 'deletedAt') && Number(depois.deletedAt) > 0) return true;
  if (antes && tinhaCampo(antes, 'deletedAt') && Number(antes.deletedAt) > 0) {
    if (!tinhaCampo(depois, 'deletedAt')) return true;
    if (Number(depois.deletedAt) === 0) return true;
  }
  return false;
}

/** Cópia de isValidGabineteDoc (regras) + limites de tamanho do plano (§2.2). */
export function isValidGabineteDoc(depois: unknown, col: string): boolean {
  if (!ehObjetoPlano(depois)) return false;
  const d = depois;
  if (Object.keys(d).length >= 200) return false;
  // `_updatedAt` é o relógio LWW: tem de ser um timestamp são (0 .. 2100); valores absurdos
  // (ex.: 9007199254740991) bloqueavam todas as escritas futuras do documento.
  if ('_updatedAt' in d && !timestampValido(d._updatedAt)) return false;
  if ('updatedAt' in d && typeof d.updatedAt === 'number' && !timestampValido(d.updatedAt)) return false;
  if ('titulo' in d && (typeof d.titulo !== 'string' || d.titulo.length >= 300)) return false;
  if ('nome' in d && (typeof d.nome !== 'string' || d.nome.length >= 200)) return false;
  if ('segredo' in d && (typeof d.segredo !== 'string' || d.segredo.length >= 500)) return false;
  if ('cipher' in d) {
    const c = d.cipher;
    if (typeof c === 'string') {
      if (c.length >= 800) return false;
    } else if (Array.isArray(c)) {
      if (c.length >= 800) return false;
    } else if (ehObjetoPlano(c)) {
      if (Object.keys(c).length >= 800) return false;
    } else {
      return false;
    }
  }
  if ('username' in d && (typeof d.username !== 'string' || d.username.length >= 300)) return false;
  if ('url' in d && (typeof d.url !== 'string' || d.url.length >= 500)) return false;
  let tamanho: number;
  try {
    tamanho = JSON.stringify(d).length;
  } catch {
    return false;
  }
  const limite = col === 'cofre' ? CHARS_DOC_COFRE : CHARS_DOC_PADRAO;
  return tamanho <= limite;
}

export function colApiValida(col: unknown): col is string {
  return typeof col === 'string' && (COLECOES_API as readonly string[]).includes(col);
}

export function idDocValido(id: unknown): id is string {
  return typeof id === 'string' && ID_DOC_RE.test(id);
}

export function podeLer(meta: GabineteMeta, uid: string, col: string): boolean {
  if (col === 'contabilidade' || !colApiValida(col)) return false;
  if (!gabIsUser(meta, uid)) return false;
  if (col === 'cofre' && !podeVerCofre(meta, uid)) return false;
  return true;
}

/**
 * Espelho de `match /gabinete/{officeId}/{col}/{docId}` (create/update).
 * `antes` = documento atual (null se não existe); `depois` = novo conteúdo.
 */
export function podeEscrever(
  meta: GabineteMeta,
  uid: string,
  col: string,
  antes: Record<string, unknown> | null,
  depois: unknown,
): boolean {
  if (col === 'contabilidade' || !colApiValida(col)) return false;
  if (!gabIsUser(meta, uid)) return false;
  if (!isValidGabineteDoc(depois, col)) return false;
  const novo = depois as Record<string, unknown>;
  if (antes === null || antes === undefined) {
    if (isColRestrita(col)) return podeEditarCol(meta, uid, col);
    return true;
  }
  if (isColRestrita(col)) return podeEditarCol(meta, uid, col);
  return !isLixeiraChange(antes, novo) || podeLixeira(meta, uid);
}

/** Espelho de `allow delete` (purga definitiva vs lixeira). */
export function podeApagar(meta: GabineteMeta, uid: string, col: string): boolean {
  if (col === 'contabilidade' || !colApiValida(col)) return false;
  if (!gabIsUser(meta, uid)) return false;
  if (isColLixeira(col)) {
    return papelDoMembro(meta, uid) === 'admin' || temPermissao(meta, uid, 'purgar');
  }
  return podeApagarCol(meta, uid, col);
}

// ── Contabilidade (igual a resolverAcessoContabilidade em _contabilidade.ts) ──

export interface AcessoContabilidade {
  membro: boolean;
  role: string;
  ver: boolean;
  editar: boolean;
  restaurar: boolean;
}

export function resolverAcessoContabilidade(meta: GabineteMeta, uid: string): AcessoContabilidade {
  const role = papelDoMembro(meta, uid) || '';
  const permissoes = role ? permissoesDoCargo(meta, role) : [];
  const editar = permissoes.includes('editar-contabilidade');
  const ver = permissoes.includes('ver-contabilidade') || editar;
  const restaurar = role === 'admin' || permissoes.includes('gerir-gabinete');
  return { membro: !!role, role, ver, editar, restaurar };
}

export function podeVerContabilidade(meta: GabineteMeta, uid: string): boolean {
  return resolverAcessoContabilidade(meta, uid).ver;
}
export function podeEditarContabilidade(meta: GabineteMeta, uid: string): boolean {
  return resolverAcessoContabilidade(meta, uid).editar;
}
export function podeRestaurarContabilidade(meta: GabineteMeta, uid: string): boolean {
  return resolverAcessoContabilidade(meta, uid).restaurar;
}

// ── Gabinetes (meta): criar / alterar equipa ──

export function podeCriarGabinete(input: { uid: string; gid: string; ownerUid: string; employeeOnly?: unknown }): boolean {
  if (!input.uid || input.employeeOnly === true) return false;
  if (input.ownerUid !== input.uid) return false;
  if (input.gid === 'shared') return false;
  return input.gid === input.uid || GAB_ID_RE.test(input.gid);
}

/** Campos da equipa que um update a `gabinetes/{id}` pode tentar mudar. */
export interface AlteracaoEquipa {
  ownerUid?: unknown;
  members?: unknown;
  memberUids?: unknown;
  customRoles?: unknown;
}

/** Serialização canónica: chaves de objetos ordenadas (ordem do JSON não conta). */
function canonico(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonico);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v as Record<string, unknown>).sort()) {
      const val = (v as Record<string, unknown>)[k];
      if (val !== undefined) out[k] = canonico(val);
    }
    return out;
  }
  return v;
}

function iguaisCanonico(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonico(a ?? {})) === JSON.stringify(canonico(b ?? {}));
}

function uidsOrdenados(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  return [...new Set(v.filter((x) => typeof x === 'string').map(String))].sort();
}

/**
 * Espelho de `allow update` em gabinetes/{id}. A comparação é feita contra a
 * meta REAL (não contra um "antes" vindo do corpo do pedido):
 *  - dono pode tudo;
 *  - papel atual 'admin' pode mudar a equipa, mas nunca `ownerUid`;
 *  - qualquer outro cargo (incluindo `custom:…` com `gerir-equipa`) só pode
 *    atualizar campos que não sejam da equipa: `members`, `memberUids` e
 *    `customRoles` têm de ficar iguais aos da meta real (anti-escalada).
 *  - campos omitidos em `depois` contam como inalterados.
 */
export function podeAtualizarEquipa(meta: GabineteMeta, uid: string, depois: AlteracaoEquipa): boolean {
  if (!gabIsUser(meta, uid)) return false;
  if (!depois || typeof depois !== 'object') return false;
  const dono = meta.ownerUid === uid || meta.id === uid;
  if (dono) return true;
  const role = papelDoMembro(meta, uid);
  if (!role) return false;
  const admin = role === 'admin';
  if (!admin && !temPermissao(meta, uid, 'gerir-equipa')) return false;
  if (depois.ownerUid !== undefined && depois.ownerUid !== meta.ownerUid) return false;
  if (admin) return true;
  const mudouMembros = depois.members !== undefined && !iguaisCanonico(depois.members, meta.members);
  const mudouCargos = depois.customRoles !== undefined && !iguaisCanonico(depois.customRoles, meta.customRoles);
  let mudouUids = false;
  if (depois.memberUids !== undefined) {
    const novos = uidsOrdenados(depois.memberUids);
    const atuais = uidsOrdenados(meta.memberUids) || [];
    mudouUids = !novos || JSON.stringify(novos) !== JSON.stringify(atuais);
  }
  return !mudouMembros && !mudouCargos && !mudouUids;
}

/**
 * Remover membro = alterar `members` em gabinetes/{id}. Espelho das regras
 * Firestore: só o dono ou um membro com papel ATUAL 'admin' (um cargo
 * `custom:…` com `gerir-equipa` não basta). O dono nunca é removido; um admin
 * não remove outro admin (só o dono).
 */
export function podeRemoverMembro(meta: GabineteMeta, uid: string, alvoUid: string): boolean {
  if (!gabIsUser(meta, uid)) return false;
  if (!alvoUid || alvoUid === meta.ownerUid || alvoUid === meta.id) return false;
  const dono = meta.ownerUid === uid || meta.id === uid;
  const roleAtor = papelDoMembro(meta, uid);
  if (!dono && roleAtor !== 'admin') return false;
  const roleAlvo = papelDoMembro(meta, alvoUid);
  if (roleAlvo === 'admin' && !dono) return false;
  return true;
}
