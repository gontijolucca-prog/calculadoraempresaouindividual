/**
 * Sincronização de escritas — local-first.
 * Cada escrita atualiza primeiro o cache local; o envio para Firestore corre em
 * background. Se o servidor rejeitar (permission-denied, rede), a operação fica
 * numa outbox local com repetição manual/automática — nada se perde em silêncio.
 */
import { loadFromStorage, saveToStorageIfChanged, peekStorage } from './storage';

export interface OutboxOp {
  id: string;
  at: number;
  tries: number;
  kind: 'set' | 'delete';
  path: string;
  docId: string;
  data?: unknown;
  /** Gabinete ativo quando a operação foi enfileirada (evita escrever noutro). */
  gabineteId?: string;
}

export interface SyncSnapshot {
  pending: number; // escritas em voo
  queued: number;  // operações na outbox à espera de repetição
  error: string | null;
}

type Listener = () => void;

const QUEUE_KEY = 'syncOutbox';

let inflight = 0;
let lastError: string | null = null;
const listeners = new Set<Listener>();

function emit(): void {
  for (const l of listeners) {
    try { l(); } catch { /* listener partido não pode partir o sync */ }
  }
}

// Outbox em memória: evita JSON.parse do localStorage em cada snapshot. Se
// outra aba alterar a chave (o texto bruto muda), volta a ler do storage.
let queueMemo: OutboxOp[] | null = null;
let queueMemoRaw: string | null = null;
function readQueue(): OutboxOp[] {
  const raw = peekStorage(QUEUE_KEY);
  if (queueMemo && raw === queueMemoRaw) return queueMemo;
  const parsed = loadFromStorage<OutboxOp[]>(QUEUE_KEY, []);
  queueMemo = Array.isArray(parsed) ? parsed : [];
  queueMemoRaw = raw;
  return queueMemo;
}
function writeQueue(q: OutboxOp[]): void {
  // O limite protege o localStorage, mas não pode ser silencioso: ficam as 200
  // operações mais recentes e o utilizador é avisado de que houve descarte.
  let next = q;
  if (q.length > 200) {
    lastError = `Demasiadas alterações pendentes (${q.length}); foram mantidas as 200 mais recentes.`;
    next = q.slice(-200);
  }
  queueMemo = next;
  saveToStorageIfChanged(QUEUE_KEY, next);
  queueMemoRaw = peekStorage(QUEUE_KEY);
}

// ——— helpers puros (testáveis) ———
export function upsertOp(list: OutboxOp[], op: OutboxOp): OutboxOp[] {
  const without = list.filter(x => !(x.docId === op.docId && x.kind === op.kind && x.path === op.path));
  return [...without, op];
}
export function dropOp(list: OutboxOp[], id: string): OutboxOp[] {
  return list.filter(x => x.id !== id);
}

function opId(): string {
  return `op_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
}

export function subscribeSync(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getSyncSnapshot(): SyncSnapshot {
  return { pending: inflight, queued: readQueue().length, error: lastError };
}

export function beginWrite(): void { inflight++; emit(); }
export function endWrite(error?: unknown): void {
  inflight = Math.max(0, inflight - 1);
  if (error !== undefined) lastError = String(error);
  else if (inflight === 0 && readQueue().length === 0) lastError = null;
  emit();
}
export function clearSyncError(): void { lastError = null; emit(); }
/** Limpa a fila de operações que o servidor recusou (ex.: após migração). */
export function clearOutbox(): void { writeQueue([]); clearSyncError(); }

export function enqueueOp(op: Omit<OutboxOp, 'id' | 'at' | 'tries'>): void {
  writeQueue(upsertOp(readQueue(), { ...op, id: opId(), at: Date.now(), tries: 0 }));
  emit();
}
export function listOps(): OutboxOp[] { return readQueue(); }
export function dropOpById(id: string): void { writeQueue(dropOp(readQueue(), id)); emit(); }
export function bumpTries(list: OutboxOp[], id: string): OutboxOp[] {
  return list.map(x => (x.id === id ? { ...x, tries: x.tries + 1 } : x));
}
/**
 * Mescla operações adicionadas durante um flush com o resultado da fotografia
 * inicial. Sem isto, o `saveOps(remaining)` final apagava alterações novas.
 */
export function mergeQueueAfterFlush(
  processados: OutboxOp[],
  atuais: OutboxOp[],
  restantes: OutboxOp[],
): OutboxOp[] {
  const idsProcessados = new Set(processados.map((op) => op.id));
  let out = restantes;
  for (const op of atuais) {
    if (!idsProcessados.has(op.id)) out = upsertOp(out, op);
  }
  return out;
}
export function saveOps(list: OutboxOp[]): void { writeQueue(list); emit(); }
