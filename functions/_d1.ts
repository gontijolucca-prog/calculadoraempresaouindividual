/**
 * Utilitários mínimos para a base D1 da app (`estudo360-data`, binding DATA_DB).
 * Independente de `TICKETS_DB` (ver _ticketsDb.ts). Tipos estruturais para não
 * depender de @cloudflare/workers-types (o tsconfig da app não os inclui).
 */
export interface D1Stmt {
  bind(...values: unknown[]): D1Stmt;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1Like {
  prepare(sql: string): D1Stmt;
  batch?<T = unknown>(statements: D1Stmt[]): Promise<T[]>;
}

export interface D1BatchResult {
  success?: boolean;
  meta?: { changes?: number };
  results?: unknown[];
}

export const CHARS_DOC_PADRAO = 900_000;
export const CHARS_DOC_COFRE = 950_000;
export const MAX_OPS_LOTE = 50;
export const MAX_BODY_OPS = 2_000_000;
export const LIMITE_PAGINA_PADRAO = 500;
/** Teto de bytes (aproximado, em caracteres do JSON) por página de snapshot. */
export const MAX_BYTES_PAGINA_SNAPSHOT = 2_000_000;
/** `_updatedAt`/`updatedAt` numéricos aceites: 0 .. 2100-01-01T00:00:00Z (evita valores absurdos que bloqueiem o LWW). */
export const MAX_UPDATED_AT_MS = 4_102_444_800_000;

export function dbDados(env: Record<string, unknown>): D1Like | null {
  const db = env.DATA_DB as Partial<D1Like> | undefined;
  return db && typeof db.prepare === 'function' ? (db as D1Like) : null;
}

export function parseJson<T>(texto: unknown, fallback: T): T {
  if (typeof texto !== 'string' || !texto) return fallback;
  try {
    const v = JSON.parse(texto);
    return (v === null || v === undefined) ? fallback : (v as T);
  } catch {
    return fallback;
  }
}

export function ehObjetoPlano(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function numeroFinito(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  return null;
}

/** Timestamp de documento (ms) dentro do intervalo são [0, MAX_UPDATED_AT_MS]. */
export function timestampValido(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_UPDATED_AT_MS;
}

/** Escolhe o updated_at de um documento: `_updatedAt` válido, senão `updatedAt` numérico válido, senão agora. */
export function updatedAtDoDoc(data: Record<string, unknown>, agora = Date.now()): number {
  if (timestampValido(data._updatedAt)) return Math.trunc(data._updatedAt);
  if (timestampValido(data.updatedAt)) return Math.trunc(data.updatedAt);
  return agora;
}

/** Executa um lote atómico. Em D1 real usa `batch`; em último caso corre em sequência. */
export async function d1Batch(db: D1Like, stmts: D1Stmt[]): Promise<D1BatchResult[]> {
  if (!stmts.length) return [];
  if (typeof db.batch === 'function') {
    const res = await db.batch<D1BatchResult>(stmts);
    return Array.isArray(res) ? res : [];
  }
  const out: D1BatchResult[] = [];
  for (const stmt of stmts) out.push(await stmt.run());
  return out;
}
