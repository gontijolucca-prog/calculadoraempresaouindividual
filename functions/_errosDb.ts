/**
 * Armazenamento dos erros do cliente em Cloudflare D1.
 *
 * O Firestore tem quota diária gratuita de leituras e, quando esgota (429), a
 * lista "Erros recentes da app" deixava de carregar. Os erros passam a viver em
 * D1 (binding TICKETS_DB, ou DATA_DB se for esse o que existe), na tabela
 * `erros` — a mesma forma já usada pela migração da app (`erros`: id, msg,
 * stack, url, ua, build, created_at, resolvido). Em D1 sem a tabela, é criada
 * de forma idempotente (CREATE TABLE IF NOT EXISTS). Sem binding D1, a API
 * mantém o fallback antigo no Firestore.
 */
import { firestoreList, firestoreConfigurado } from './_firebaseAdmin';
import { idTicketValido, type D1Like } from './_ticketsDb';

export interface ErroGuardado {
  id: string;
  msg: string;
  stack: string;
  url: string;
  ua: string;
  build: string;
  createdAt: number;
  resolvido: boolean;
}

export interface ErroResposta {
  id: string;
  msg: string;
  stack: string;
  url: string;
  build: string;
  resolvido: boolean;
  createdAt: number | null;
}

const CREATE_ERROS = `CREATE TABLE IF NOT EXISTS erros (
  id TEXT PRIMARY KEY,
  msg TEXT NOT NULL,
  stack TEXT,
  url TEXT,
  ua TEXT,
  build TEXT,
  created_at INTEGER NOT NULL,
  resolvido INTEGER NOT NULL DEFAULT 0
)`;
const CREATE_IDX_ERROS = `CREATE INDEX IF NOT EXISTS idx_erros_created ON erros(created_at DESC)`;
// Mesma forma da tabela `meta` dos tickets e da base da app (flags internas).
const CREATE_META = `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`;

const CHAVE_MIGRACAO = 'migracao_erros_firestore_v1';
const CHAVE_PROXIMA_TENTATIVA = 'migracao_erros_firestore_v1_proxima_tentativa';
/** Depois de uma tentativa falhada (ex.: Firestore 429), só tenta outra vez passado este tempo. */
const COOLDOWN_MIGRACAO_MS = 6 * 60 * 60 * 1000;

const prontas = new WeakSet<object>();

/** Binding D1 dos erros: TICKETS_DB (produção atual) ou DATA_DB (base da app). */
export function dbErrosDe(env: Record<string, unknown>): D1Like | null {
  for (const nome of ['TICKETS_DB', 'DATA_DB'] as const) {
    const db = env[nome] as Partial<D1Like> | undefined;
    if (db && typeof db.prepare === 'function') return db as D1Like;
  }
  return null;
}

/** Cria tabela/índice uma vez por isolate (IF NOT EXISTS é idempotente). */
export async function garantirTabelaErros(db: D1Like): Promise<void> {
  if (prontas.has(db as object)) return;
  await db.prepare(CREATE_ERROS).run();
  await db.prepare(CREATE_IDX_ERROS).run();
  await db.prepare(CREATE_META).run();
  prontas.add(db as object);
}

export function novoIdErro(): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const rand = Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
  return `err_${Date.now().toString(36)}_${rand}`;
}

interface LinhaErro {
  id: string;
  msg?: string | null;
  stack?: string | null;
  url?: string | null;
  ua?: string | null;
  build?: string | null;
  created_at?: number | string | null;
  resolvido?: number | boolean | null;
}

function linhaParaErro(row: LinhaErro): ErroGuardado {
  const created = Number(row.created_at);
  return {
    id: String(row.id),
    msg: String(row.msg ?? ''),
    stack: String(row.stack ?? ''),
    url: String(row.url ?? ''),
    ua: String(row.ua ?? ''),
    build: String(row.build ?? ''),
    createdAt: Number.isFinite(created) ? created : 0,
    resolvido: row.resolvido === 1 || row.resolvido === true,
  };
}

export function erroParaResposta(e: ErroGuardado): ErroResposta {
  return {
    id: e.id,
    msg: e.msg,
    stack: e.stack.slice(0, 1000),
    url: e.url,
    build: e.build,
    resolvido: e.resolvido,
    createdAt: typeof e.createdAt === 'number' ? e.createdAt : null,
  };
}

/** Insere um erro novo. `ignorarExistente` (migração) nunca sobrepõe linhas já no D1. */
export async function inserirErroDb(db: D1Like, e: ErroGuardado, ignorarExistente = false): Promise<boolean> {
  const sql = `${ignorarExistente ? 'INSERT OR IGNORE' : 'INSERT'} INTO erros
    (id, msg, stack, url, ua, build, created_at, resolvido)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
  const res = await db.prepare(sql).bind(
    e.id, e.msg, e.stack, e.url, e.ua, e.build, e.createdAt, e.resolvido ? 1 : 0,
  ).run();
  if (ignorarExistente) return (res?.meta?.changes ?? 0) > 0;
  return true;
}

export async function listarErrosDb(db: D1Like, limite = 100): Promise<ErroGuardado[]> {
  const n = Number.isFinite(limite) ? Math.max(1, Math.min(1000, Math.trunc(limite))) : 100;
  const res = await db.prepare('SELECT * FROM erros ORDER BY created_at DESC LIMIT ?').bind(n).all<LinhaErro>();
  return (res.results || []).map(linhaParaErro);
}

export async function atualizarResolvidoErroDb(db: D1Like, id: string, resolvido: boolean): Promise<boolean> {
  const res = await db.prepare('UPDATE erros SET resolvido = ? WHERE id = ?').bind(resolvido ? 1 : 0, id).run();
  return (res?.meta?.changes ?? 0) > 0;
}

export async function apagarErroDb(db: D1Like, id: string): Promise<void> {
  await db.prepare('DELETE FROM erros WHERE id = ?').bind(id).run();
}

async function lerMeta(db: D1Like, key: string): Promise<string | null> {
  const row = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first<{ value?: string }>();
  return row?.value ? String(row.value) : null;
}

async function gravarMeta(db: D1Like, key: string, value: string): Promise<void> {
  await db
    .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, value)
    .run();
}

/**
 * Migração única (preguiçosa) dos erros antigos do Firestore para D1.
 *
 * - Sem Firestore configurado (nem emulador): não faz nada.
 * - Flag já gravada: nunca mais lê o Firestore.
 * - Falhou (ex.: 429)? Grava um cooldown de 6 h e só volta a tentar depois —
 *   uma leitura da lista nunca fica refém de uma quota esgotada.
 * - INSERT OR IGNORE: idempotente, nunca sobrepõe erros já no D1.
 */
export async function migrarErrosFirestoreParaDb(env: Record<string, unknown>, db: D1Like): Promise<void> {
  if (!firestoreConfigurado(env)) return;
  try {
    if (await lerMeta(db, CHAVE_MIGRACAO)) return;
    const agora = Date.now();
    const proxima = Number(await lerMeta(db, CHAVE_PROXIMA_TENTATIVA));
    if (Number.isFinite(proxima) && proxima > agora) return;

    let docs: Array<{ path: string; data: Record<string, unknown> }>;
    try {
      docs = await firestoreList(env, 'erros');
    } catch {
      // Firestore indisponível/limitado: espera antes de tentar novamente.
      await gravarMeta(db, CHAVE_PROXIMA_TENTATIVA, String(agora + COOLDOWN_MIGRACAO_MS)).catch(() => {});
      return;
    }

    for (const d of docs) {
      const id = String(d.path || '').split('/').pop() || '';
      if (!idTicketValido(id)) continue;
      const data = (d.data || {}) as Record<string, unknown>;
      const msg = String(data.msg ?? '').slice(0, 300);
      if (!msg) continue;
      const created = Number(data.createdAt);
      await inserirErroDb(db, {
        id,
        msg,
        stack: String(data.stack ?? '').slice(0, 2000),
        url: String(data.url ?? '').slice(0, 300),
        ua: String(data.ua ?? '').slice(0, 300),
        build: String(data.build ?? '').slice(0, 20),
        createdAt: Number.isFinite(created) && created > 0 ? Math.trunc(created) : agora,
        resolvido: data.resolvido === true,
      }, true);
    }
    await gravarMeta(db, CHAVE_MIGRACAO, new Date(agora).toISOString());
  } catch {
    /* D1 indisponível: não bloqueia a leitura; tenta na próxima. */
  }
}
