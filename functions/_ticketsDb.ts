/**
 * Armazenamento dos tickets/sugestões em Cloudflare D1 (binding TICKETS_DB).
 *
 * Independente do Firestore — que tem quota diária gratuita e bloqueava a
 * leitura da lista quando a quota de leituras esgotava. Cada ticket é uma
 * linha; os anexos vivem em JSON na coluna `anexos`.
 *
 * Tabelas (criadas automaticamente na primeira utilização do isolate):
 *   tickets (id, tipo, title, detail, area, autor, uid, vista, createdAt, status, anexos)
 *   meta    (key, value) — flags internas (ex.: migração única do Firestore)
 */
import { firestoreList, firestoreConfigurado } from './_firebaseAdmin';

export interface AnexoTicket {
  nome: string;
  tipo: string;
  tamanho: number;
  dataUrl: string;
}

export interface TicketGuardado {
  id: string;
  tipo: 'sugestao' | 'problema';
  title: string;
  detail: string;
  area?: string;
  autor?: string;
  uid?: string;
  vista?: string;
  createdAt: number;
  status: 'novo' | 'visto' | 'feito';
  anexos: AnexoTicket[];
}

export interface TicketResposta {
  id: string;
  tipo: string;
  title: string;
  detail: string;
  area: string | null;
  autor: string | null;
  vista: string | null;
  createdAt: number | null;
  status: string;
  anexos: Array<{ nome: string; tipo: string; tamanho: number | null; dataUrl: string }>;
}

export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch?(statements: D1Stmt[]): Promise<unknown>;
}

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const STATUS_VALIDOS = new Set(['novo', 'visto', 'feito']);
const MAX_ANEXOS = 3;
const MAX_ANEXO_CHARS = 820_000;
const MAX_TOTAL_ANEXOS_CHARS = 800_000;
const MAX_DETALHE = 3000;
const MIN_CREATED_AT = 1577836800000; // 2020-01-01

const CREATE_TICKETS = `CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL DEFAULT 'sugestao',
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  area TEXT,
  autor TEXT,
  uid TEXT,
  vista TEXT,
  createdAt INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'novo',
  anexos TEXT NOT NULL DEFAULT '[]'
)`;
const CREATE_META = `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;
const CREATE_IDX_CREATED = `CREATE INDEX IF NOT EXISTS idx_tickets_createdAt ON tickets("createdAt" DESC)`;
const CREATE_IDX_UID = `CREATE INDEX IF NOT EXISTS idx_tickets_uid ON tickets(uid)`;

const prontas = new WeakSet<object>();

export function dbDe(env: Record<string, unknown>): D1Like | null {
  for (const nome of ['TICKETS_DB', 'DATA_DB'] as const) {
    const db = env[nome] as Partial<D1Like> | undefined;
    if (db && typeof db.prepare === 'function') return db as D1Like;
  }
  return null;
}

/** Cria tabelas/índices uma vez por isolate (IF NOT EXISTS é idempotente). */
export async function garantirTabela(db: D1Like): Promise<void> {
  if (prontas.has(db as object)) return;
  await db.prepare(CREATE_TICKETS).run();
  await db.prepare(CREATE_META).run();
  await db.prepare(CREATE_IDX_CREATED).run();
  await db.prepare(CREATE_IDX_UID).run();
  prontas.add(db as object);
}

export function idTicketValido(id: unknown): id is string {
  return typeof id === 'string' && ID_RE.test(id);
}

export function novoIdTicket(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `tk_${Date.now().toString(36)}_${rand}`;
}

export function limparAnexos(valor: unknown): AnexoTicket[] {
  if (!Array.isArray(valor)) return [];
  const out: AnexoTicket[] = [];
  let total = 0;
  for (const raw of valor) {
    if (out.length >= MAX_ANEXOS) break;
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Record<string, unknown>;
    const dataUrl = typeof a.dataUrl === 'string' ? a.dataUrl : '';
    if (!dataUrl.startsWith('data:') || dataUrl.length > MAX_ANEXO_CHARS) continue;
    if (total + dataUrl.length > MAX_TOTAL_ANEXOS_CHARS) continue;
    total += dataUrl.length;
    const tamanho = Number(a.tamanho);
    out.push({
      nome: String(a.nome || 'anexo').slice(0, 120),
      tipo: String(a.tipo || '').slice(0, 60),
      tamanho: Number.isFinite(tamanho) && tamanho > 0 ? Math.round(tamanho) : dataUrl.length,
      dataUrl,
    });
  }
  return out;
}

/**
 * Valida e normaliza um ticket vindo do cliente (público) ou de uma importação
 * administrativa (preserva id/status/uid/createdAt originais).
 */
export function normalizarTicketEntrada(
  body: Record<string, unknown>,
  opcoes: { uid?: string; admin?: boolean } = {},
): { ok: true; ticket: TicketGuardado } | { ok: false; erro: string } {
  const title = String(body.title ?? '').trim().slice(0, 200);
  if (!title) return { ok: false, erro: 'título obrigatório' };
  const detail = String(body.detail ?? '').slice(0, MAX_DETALHE);
  const tipo: TicketGuardado['tipo'] = body.tipo === 'problema' ? 'problema' : 'sugestao';
  const agora = Date.now();

  let status: TicketGuardado['status'] = 'novo';
  if (opcoes.admin && typeof body.status === 'string' && STATUS_VALIDOS.has(body.status)) {
    status = body.status as TicketGuardado['status'];
  }

  let id: string;
  if (opcoes.admin && idTicketValido(body.id)) id = body.id;
  else id = novoIdTicket();

  let createdAt = agora;
  if (opcoes.admin) {
    const raw = Number(body.createdAt);
    if (Number.isFinite(raw) && raw >= MIN_CREATED_AT && raw <= agora + 300_000) createdAt = Math.round(raw);
  } else if (Number.isFinite(Number(body.createdAt))) {
    const raw = Number(body.createdAt);
    // A fila local preserva o createdAt original; aceita-se datas plausíveis.
    if (raw >= MIN_CREATED_AT && raw <= agora + 300_000) createdAt = Math.round(raw);
  }

  const uidAdmin = opcoes.admin && typeof body.uid === 'string' ? body.uid.slice(0, 128) : undefined;
  const uid = uidAdmin || opcoes.uid;
  const area = body.area ? String(body.area).slice(0, 120) : undefined;
  const autor = body.autor ? String(body.autor).slice(0, 180) : undefined;
  const vista = body.vista ? String(body.vista).slice(0, 60) : undefined;

  return {
    ok: true,
    ticket: {
      id,
      tipo,
      title,
      detail,
      ...(area ? { area } : {}),
      ...(autor ? { autor } : {}),
      ...(uid ? { uid } : {}),
      ...(vista ? { vista } : {}),
      createdAt,
      status,
      anexos: limparAnexos(body.anexos),
    },
  };
}

interface LinhaTicket {
  id: string;
  tipo?: string | null;
  title?: string | null;
  detail?: string | null;
  area?: string | null;
  autor?: string | null;
  uid?: string | null;
  vista?: string | null;
  createdAt?: number | string | null;
  status?: string | null;
  anexos?: string | null;
}

function linhaParaTicket(row: LinhaTicket): TicketGuardado {
  let anexos: AnexoTicket[] = [];
  if (typeof row.anexos === 'string' && row.anexos) {
    try { anexos = limparAnexos(JSON.parse(row.anexos)); } catch { anexos = []; }
  }
  const created = Number(row.createdAt);
  const status = typeof row.status === 'string' && STATUS_VALIDOS.has(row.status)
    ? (row.status as TicketGuardado['status'])
    : 'novo';
  return {
    id: String(row.id),
    tipo: row.tipo === 'problema' ? 'problema' : 'sugestao',
    title: String(row.title ?? ''),
    detail: String(row.detail ?? ''),
    ...(row.area ? { area: String(row.area) } : {}),
    ...(row.autor ? { autor: String(row.autor) } : {}),
    ...(row.uid ? { uid: String(row.uid) } : {}),
    ...(row.vista ? { vista: String(row.vista) } : {}),
    createdAt: Number.isFinite(created) ? created : 0,
    status,
    anexos,
  };
}

export function ticketParaResposta(t: TicketGuardado): TicketResposta {
  return {
    id: t.id,
    tipo: t.tipo === 'problema' ? 'problema' : 'sugestao',
    title: t.title,
    detail: t.detail,
    area: t.area ?? null,
    autor: t.autor ?? null,
    vista: t.vista ?? null,
    createdAt: typeof t.createdAt === 'number' ? t.createdAt : null,
    status: t.status,
    anexos: (t.anexos || []).slice(0, 3).map((a) => ({
      nome: a.nome,
      tipo: a.tipo,
      tamanho: typeof a.tamanho === 'number' ? a.tamanho : null,
      dataUrl: a.dataUrl,
    })),
  };
}

export async function listarTicketsDb(db: D1Like, limite = 500): Promise<TicketGuardado[]> {
  const res = await db.prepare('SELECT * FROM tickets ORDER BY "createdAt" DESC LIMIT ?').bind(limite).all<LinhaTicket>();
  return (res.results || []).map(linhaParaTicket);
}

export async function listarTicketsDoUid(db: D1Like, uid: string, limite = 100): Promise<TicketGuardado[]> {
  const res = await db
    .prepare('SELECT * FROM tickets WHERE uid = ? ORDER BY "createdAt" DESC LIMIT ?')
    .bind(uid, limite)
    .all<LinhaTicket>();
  return (res.results || []).map(linhaParaTicket);
}

export async function lerTicketDb(db: D1Like, id: string): Promise<TicketGuardado | null> {
  const row = await db.prepare('SELECT * FROM tickets WHERE id = ?').bind(id).first<LinhaTicket>();
  return row ? linhaParaTicket(row) : null;
}

export async function inserirTicketDb(db: D1Like, t: TicketGuardado, ignorarExistente = false): Promise<boolean> {
  const sql = `${ignorarExistente ? 'INSERT OR IGNORE' : 'INSERT'} INTO tickets
    (id, tipo, title, detail, area, autor, uid, vista, "createdAt", status, anexos)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
  const res = await db.prepare(sql).bind(
    t.id, t.tipo, t.title, t.detail, t.area ?? null, t.autor ?? null, t.uid ?? null, t.vista ?? null,
    t.createdAt, t.status, JSON.stringify(t.anexos || []),
  ).run();
  if (ignorarExistente) return (res?.meta?.changes ?? 0) > 0;
  return true;
}

export async function atualizarStatusTicketDb(db: D1Like, id: string, status: string): Promise<boolean> {
  const res = await db.prepare('UPDATE tickets SET status = ? WHERE id = ?').bind(status, id).run();
  return (res?.meta?.changes ?? 0) > 0;
}

export async function apagarTicketDb(db: D1Like, id: string): Promise<void> {
  await db.prepare('DELETE FROM tickets WHERE id = ?').bind(id).run();
}

/** Depois de uma tentativa falhada (ex.: Firestore 429), espera antes de repetir. */
const COOLDOWN_MIGRACAO_MS = 6 * 60 * 60 * 1000;
const CHAVE_MIGRACAO = 'migracao_firestore_v1';
const CHAVE_PROXIMA_TENTATIVA = 'migracao_firestore_v1_proxima_tentativa';

/**
 * Migração única (preguiçosa) dos tickets antigos do Firestore para D1.
 * Corre no GET administrativo enquanto a flag não existir. Se o Firestore
 * estiver limitado (429) ou sem credenciais, grava um cooldown de 6 h e só
 * volta a tentar depois — cada GET não fica a bater na quota esgotada. Usa
 * INSERT OR IGNORE para nunca sobrepor tickets já existentes no D1.
 */
export async function migrarFirestoreParaDb(env: Record<string, unknown>, db: D1Like): Promise<void> {
  if (!firestoreConfigurado(env)) return;
  try {
    const flag = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(CHAVE_MIGRACAO).first<{ value?: string }>();
    if (flag?.value) return;
    const agora = Date.now();
    const prox = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(CHAVE_PROXIMA_TENTATIVA).first<{ value?: string }>();
    const proxima = Number(prox?.value);
    if (Number.isFinite(proxima) && proxima > agora) return;

    let docs: Array<{ path: string; data: Record<string, unknown> }>;
    try {
      docs = await firestoreList(env, 'ai_suggestions');
    } catch {
      await db
        .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind(CHAVE_PROXIMA_TENTATIVA, String(agora + COOLDOWN_MIGRACAO_MS))
        .run()
        .catch(() => {});
      return;
    }
    for (const d of docs) {
      const path = String(d.path || '');
      const id = path.split('/').pop() || '';
      if (!idTicketValido(id)) continue;
      const data = (d.data || {}) as Record<string, unknown>;
      const norm = normalizarTicketEntrada({ ...data, id, status: data.status, createdAt: data.createdAt }, { admin: true });
      if (!norm.ok) continue;
      await inserirTicketDb(db, norm.ticket, true);
    }
    await db
      .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .bind(CHAVE_MIGRACAO, new Date(agora).toISOString())
      .run();
  } catch {
    /* D1 indisponível: tenta na próxima leitura. */
  }
}
