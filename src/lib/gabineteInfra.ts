/**
 * Gabinete — infraestrutura de persistência (extraída de gabinete.ts):
 * officeId (tenant), cache local (localStorage), outbox de escrita para o
 * Firestore e migração shared→user. Os restantes módulos do gabinete
 * (tipos/catálogos em gabineteTipos.ts, CRUD em gabinete.ts) importam daqui.
 */
import {
  collection, doc, setDoc, deleteDoc, getDoc, getDocs, writeBatch, serverTimestamp, Timestamp,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';
import { beginWrite, endWrite, enqueueOp, listOps, dropOp, bumpTries, saveOps, clearSyncError, mergeQueueAfterFlush } from './sync';
import { enviarOps, lerBackend, prepararPayloadD1, type BackendNome } from './dataClient';
import { fetchAllSync, kickSync } from './syncEngine';

/** Divide `gabinete/{gid}/{col}` em gid e col (caminho da outbox/cache). */
export function partesDoCaminho(path: string): { gid: string; col: string } | null {
  const partes = String(path || '').split('/');
  if (partes.length >= 3 && partes[0] === 'gabinete' && partes[1] && partes[2]) {
    return { gid: partes[1], col: partes[2] };
  }
  return null;
}

async function backendDoGabinete(gid: string | null | undefined): Promise<BackendNome> {
  if (!gid || gid === GABINETE_SHARED_ID) return 'firestore';
  return lerBackend(gid);
}

function avisarCloudSync(ok: boolean, reason?: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('estudo360:cloud-sync', { detail: { ok, ...(reason ? { reason } : {}) } }));
  } catch { /* sem window (testes Node) */ }
}

// ─── OfficeId (tenant) ───────────────────────────────────────────────────────
export const GABINETE_SHARED_ID = 'shared';
/** Retorna o gabineteId ativo (multi-gabinete) ou o uid legado.
 *  Lê de `gabinetes.ts:ACTIVE_KEY` (por utilizador). Fallback = uid para não quebrar
 *  quem ainda não tem gabinete ativo (legado gabinete/{uid}). */
export function getGabineteOfficeId(): string {
  const uid = auth.currentUser?.uid;
  // Sem sessão ativa não rebenta: usa o espaço partilhado (local) para a UI e os
  // caches continuarem a funcionar sem ErrorBoundary. As escritas em Firestore
  // falham em silêncio (regras) e o cache local mantém-se.
  if (!uid) return GABINETE_SHARED_ID;
  try {
    const v = loadFromStorage<string | null>('gabinete:activeId:' + uid, null)
           ?? loadFromStorage<string | null>('gabinete:activeId', null)
           ?? loadFromStorage<string | null>('gabinete:officeId', null);
    if (v && typeof v === 'string' && v.length >= 3) return v;
  } catch {}
  return uid;
}
/** Usado só na migração legada shared → uid/gabinete */
export function getGabineteOfficeIdOrShared(): string {
  const uid = auth.currentUser?.uid;
  if (uid) {
    try {
      const v = loadFromStorage<string | null>('gabinete:activeId:' + uid, null)
             ?? loadFromStorage<string | null>('gabinete:activeId', null)
             ?? loadFromStorage<string | null>('gabinete:officeId', null);
      if (v && typeof v === 'string' && v.length >= 3) return v;
    } catch {}
    return uid;
  }
  return (loadFromStorage<string>('gabinete:officeId', GABINETE_SHARED_ID) as string) || GABINETE_SHARED_ID;
}
export function setGabineteOfficeId(id: string) { saveToStorage('gabinete:officeId', id); }

/** Migra uma vez dados legados de gabinete/shared/* para gabinete/{uid}/* */
export async function migrateGabineteSharedToUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const markerKey = `gabinete:migrated:${uid}`;
  if (loadFromStorage<boolean>(markerKey, false)) return;
  // Legado shared não é migrado em modo D1 (coleção não existe na API genérica).
  if ((await backendDoGabinete(uid)) === 'd1') return;
  try {
    const cols = ['clientes','tarefas','obrigacoes','cofre','colaboradores','conversas','modelos','envios','tempos','actas'];
    for (const col of cols) {
      const snap = await getDocs(collection(db, `gabinete/${GABINETE_SHARED_ID}/${col}`)).catch(()=>null);
      if (!snap || snap.empty) continue;
      // Se o destino já tem dados, não sobrescreve
      const destSnap = await getDocs(collection(db, `gabinete/${uid}/${col}`)).catch(()=>null);
      if (destSnap && !destSnap.empty) continue;
      const batch = writeBatch(db);
      snap.forEach(d => {
        batch.set(doc(db, `gabinete/${uid}/${col}`, d.id), d.data(), { merge: true });
      });
      await batch.commit();
    }
    saveToStorage(markerKey, true);
  } catch (e) {
    console.warn('[gabinete] migração shared→uid falhou:', e);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}
export function colPath(col: string): string {
  return `gabinete/${getGabineteOfficeId()}/${col}`;
}
export function lsKey(col: string): string { return `gabinete:${getGabineteOfficeId()}:${col}`; }

export function readCache<T>(col: string, fallback: T[]): T[] {
  return loadFromStorage<T[]>(lsKey(col), fallback) ?? fallback;
}
export function writeCache<T>(col: string, data: T[]): boolean {
  return saveToStorage(lsKey(col), data);
}

/** Avisa a UI local (offline/sem snapshot) de que o cache mudou. */
export function notificarAtualizacaoLocal(col: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('estudo360:gabinete-local-update', { detail: { col } }));
    }
  } catch {}
}

/** Remove campos `undefined` (o Firestore rejeita) e serializa valores limpos. */
function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v === undefined) continue;          // Firestore: unsupported field value: undefined
    // Sentinels do Firestore (deleteField/serverTimestamp) têm de passar intactos.
    const sentinel = v && typeof v === 'object' && typeof (v as { _methodName?: unknown })._methodName === 'string';
    out[k] = v === null ? null : (sentinel ? v : (typeof v === 'object' ? sanitizeForFirestore(v) : v));
  }
  return out as T;
}

async function safeSetDoc(path: string, id: string, data: unknown): Promise<void> {
  // Cache local primeiro (optimistic, offline-first)
  // D1 (flag) ou Firestore (live)
  const alvo = partesDoCaminho(path);
  try {
    if (alvo && (await backendDoGabinete(alvo.gid)) === 'd1') {
      // Sem `serverTimestamp`/`_updatedAtServer` no corpo D1; `_updatedAt` numérico mantém o LWW.
      const payload = prepararPayloadD1(data);
      await enviarOps(alvo.gid, [{ kind: 'set', col: alvo.col, id, data: payload }]);
    } else {
      const payload = sanitizeForFirestore({ ...data as object, _updatedAt: Date.now(), _updatedAtServer: serverTimestamp() });
      await setDoc(doc(db, path, id), payload, { merge: true });
    }
    avisarCloudSync(true);
  } catch (e) {
    console.warn(`[gabinete] setDoc falhou ${path}/${id}:`, e);
    avisarCloudSync(false, String(e));
    // Mesmo sem rede, o cache já tem o dado — o sync volta a tentar quando houver snapshot
    throw e;
  }
}
export async function safeDeleteDoc(path: string, id: string): Promise<void> {
  const alvo = partesDoCaminho(path);
  try {
    if (alvo && (await backendDoGabinete(alvo.gid)) === 'd1') {
      await enviarOps(alvo.gid, [{ kind: 'delete', col: alvo.col, id }]);
    } else {
      await deleteDoc(doc(db, path, id));
    }
    avisarCloudSync(true);
  } catch (e) {
    console.warn(`[gabinete] deleteDoc falhou ${path}/${id}:`, e);
    avisarCloudSync(false, String(e));
    throw e;
  }
}

/**
 * Escrita local-first: dispara para Firestore em background e devolve já.
 * Se o servidor rejeitar/falhar, a operação fica na outbox com repetição.
 */
/** Uma escrita que teve sucesso torna obsoletas as operações pendentes mais
 *  antigas para o mesmo documento — reenviá-las repunha dados velhos por cima
 *  do que acabou de ser gravado. */
function limparPendentesAnteriores(path: string, id: string, ate: number): void {
  const fila = listOps();
  if (fila.length === 0) return;
  const restantes = fila.filter((o) => !(o.path === path && o.docId === id && o.at <= ate));
  if (restantes.length !== fila.length) saveOps(restantes);
}
export function queueSet(path: string, id: string, data: unknown): void {
  beginWrite();
  const inicio = Date.now();
  const gid = getGabineteOfficeId();
  safeSetDoc(path, id, data)
    .then(() => { endWrite(); limparPendentesAnteriores(path, id, inicio); })
    .catch((e) => { endWrite(e); enqueueOp({ kind: 'set', path, docId: id, data, gabineteId: gid }); });
}
export function queueRemove(path: string, id: string): void {
  beginWrite();
  const inicio = Date.now();
  const gid = getGabineteOfficeId();
  safeDeleteDoc(path, id)
    .then(() => { endWrite(); limparPendentesAnteriores(path, id, inicio); })
    .catch((e) => { endWrite(e); enqueueOp({ kind: 'delete', path, docId: id, gabineteId: gid }); });
}

/** Repete as operações pendentes da outbox. Devolve quantas ficaram resolvidas. */
export async function flushOutbox(): Promise<number> {
  const ops = listOps();
  if (ops.length === 0) { clearSyncError(); return 0; }
  let remaining = ops;
  let done = 0;
  const ativo = getGabineteOfficeId();
  for (const op of ops) {
    // Operação de outro gabinete (offline → troca de gabinete → online):
    // fica na fila até voltar lá; escrever aqui poluiria outro gabinete.
    const opGabinete = (op as { gabineteId?: string }).gabineteId;
    if (opGabinete && opGabinete !== ativo) continue;
    beginWrite();
    try {
      if (op.kind === 'set') await safeSetDoc(op.path, op.docId, op.data);
      else await safeDeleteDoc(op.path, op.docId);
      remaining = dropOp(remaining, op.id);
      done++;
      endWrite();
    } catch (e) {
      const code = (e as { code?: string; codigo?: string })?.code || (e as { codigo?: string })?.codigo || '';
      if (code === 'permission-denied' || code === 'invalid-argument') {
        // Erro permanente: repetir a cada 45 s só queima quota. Descarta,
        // avisa e repõe a coleção a partir do servidor para a UI não mentir.
        remaining = dropOp(remaining, op.id);
        endWrite(`Escrita recusada pelo servidor (${code}); operação removida da fila.`);
        const col = op.path.split('/')[1];
        if (col) {
          try {
            await fetchAll(col);
            notificarAtualizacaoLocal(col);
          } catch { /* offline: fica o cache */ }
        }
      } else {
        remaining = bumpTries(remaining, op.id);
        endWrite(e);
      }
    }
  }
  remaining = mergeQueueAfterFlush(ops, listOps(), remaining);
  saveOps(remaining);
  if (remaining.length === 0) clearSyncError();
  // Escritas aceites em D1: puxa já o delta para a cache refletir a resposta do servidor.
  if (done > 0 && (await backendDoGabinete(ativo)) === 'd1') {
    try { kickSync(); } catch { /* noop */ }
  }
  return done;
}

// ─── Tipos ───────────────────────────────────────────────────────────────────

// ─── Contactos de Quadros ──────────────────────────────────────────────────

// Leitura completa de uma coleção (Firestore + cache local) — movido do gabinete.ts.
export async function fetchAll<T>(col: string): Promise<T[]> {
  try {
    if ((await backendDoGabinete(getGabineteOfficeId())) === 'd1') {
      try {
        return await fetchAllSync<T>(col);
      } catch {
        return readCache<T>(col, []);
      }
    }
  } catch { /* cai no caminho Firestore/cache */ }
  try {
    const snap = await getDocs(collection(db, colPath(col)));
    const items: T[] = [];
    // O id vive no nome do documento, não dentro dos dados — sem o carimbo,
    // o backup saía sem identificadores e o restauro recusava o ficheiro.
    snap.forEach(d => items.push({ ...(d.data() as Record<string, unknown>), id: d.id } as unknown as T));
    writeCache(col, items as unknown as T[]);
    return items;
  } catch {
    return readCache<T>(col, []);
  }
}
