// Audit — grava cada input/mutação em audit_events (Firestore ou D1) + fila local.
// Falha aberto: nunca bloqueia a app. Para recuperar o que a equipa fez hoje.
// Coleção: audit_events/{id} {uid,email,type,detail,payload,empresaId,ts}
// Backend d1: POST /api/auditoria (1 evento por logAudit; flushAuditQueue em lote até 80).
import { doc, setDoc } from 'firebase/firestore';
import { db, auth } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';
import { getGabineteOfficeId } from './gabineteInfra';
import {
  backendEmCache,
  enviarEventosAuditoriaApi,
  lerBackend,
  type BackendNome,
  type EventoAuditoriaApi,
} from './dataClient';

const COL = 'audit_events';
const QUEUE_KEY = 'auditQueue';
const LOTE_MAX = 80;

export type AuditEvent = {
  id: string;
  ts: number;
  uid: string;
  email?: string;
  type: string;
  detail?: string;
  empresaId?: string;
  // payload leve (ex: nif, nome, sim tipo) — nunca saftXml
  payload?: unknown;
};

function nid(): string { return Math.random().toString(36).slice(2,9) + Date.now().toString(36).slice(-4); }
function uid(): string | null { return auth.currentUser?.uid ?? null; }

/** Remove campos `undefined` — o setDoc do Firestore rejeita-os com throw síncrono. */
function semUndefined<T>(v: T): T {
  if (Array.isArray(v)) return v.map(semUndefined) as unknown as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (x === undefined) continue;
      out[k] = semUndefined(x);
    }
    return out as T;
  }
  return v;
}

// ─── Dependências Firestore (substituíveis nos testes) ────────────────────────

export interface AuditDeps {
  escreverFirestore: (ev: AuditEvent) => Promise<void>;
}

async function escreverFirestorePadrao(ev: AuditEvent): Promise<void> {
  await setDoc(doc(db, COL, ev.id), semUndefined(ev) as any);
}

function depsAuditPadrao(): AuditDeps {
  return { escreverFirestore: escreverFirestorePadrao };
}

let auditDeps: AuditDeps = depsAuditPadrao();

/** Substitui dependências Firestore (testes). `null` repõe as reais. */
export function configurarAuditDeps(parcial: Partial<AuditDeps> | null): void {
  auditDeps = parcial ? { ...depsAuditPadrao(), ...parcial } : depsAuditPadrao();
}

// ─── Backend ──────────────────────────────────────────────────────────────────

function gabineteParaFlag(): string | null {
  try {
    const gid = getGabineteOfficeId();
    return gid && gid !== 'shared' ? gid : null;
  } catch {
    return null;
  }
}

async function backendAuditoria(): Promise<BackendNome> {
  return lerBackend(gabineteParaFlag());
}

/** Chama o ramo certo sem esperar pela rede quando o backend já está em cache. */
function comBackendAuditoria(aoD1: () => void, aoFirestore: () => void): void {
  const gid = gabineteParaFlag();
  const emCache = backendEmCache(gid);
  if (emCache === 'd1') { aoD1(); return; }
  if (emCache === 'firestore') { aoFirestore(); return; }
  void lerBackend(gid)
    .then((backend) => { if (backend === 'd1') aoD1(); else aoFirestore(); })
    .catch(aoFirestore);
}

/** Evento no formato da API: uid/email vêm do token no servidor (não vão no corpo). */
function eventoAuditoriaApi(ev: AuditEvent): EventoAuditoriaApi {
  return semUndefined({
    id: ev.id,
    ts: ev.ts,
    type: ev.type,
    detail: ev.detail,
    empresaId: ev.empresaId,
    payload: ev.payload,
  }) as EventoAuditoriaApi;
}

function queueLocal(ev: AuditEvent): void {
  try {
    const q = loadFromStorage<AuditEvent[]>(QUEUE_KEY, []);
    q.push(ev);
    saveToStorage(QUEUE_KEY, q.slice(-300));
  } catch {}
}

/** Log fire-and-forget. Nunca lança. */
export function logAudit(type: string, detail?: string, payload?: unknown, empresaId?: string): void {
  try {
    const u = uid();
    const ev: AuditEvent = {
      id: nid(),
      ts: Date.now(),
      uid: u ?? 'anon',
      email: auth.currentUser?.email ?? undefined,
      type,
      detail: detail?.slice(0, 500),
      empresaId,
      payload,
    };
    queueLocal(ev);
    if (!u) return;
    // Só eventos críticos vão para a cloud: gravar TODAS as ações duplicava
    // as escritas e esgotava a quota gratuita em horas. O resto fica local.
    const CRITICO = /(login|signup|logout|delete_|invite|convite|colaborador|cargo|gabinete|cofre|export|restaur|purgar)/i;
    if (!CRITICO.test(ev.type)) return;
    comBackendAuditoria(
      () => {
        try { void enviarEventosAuditoriaApi([eventoAuditoriaApi(ev)]).catch(() => {}); } catch {}
      },
      () => {
        try { void auditDeps.escreverFirestore(ev).catch(() => {}); } catch {}
      },
    );
  } catch {}
}

/** Tenta reenviar queue local (chamado no arranque e antes de unload). */
export async function flushAuditQueue(): Promise<void> {
  const u = uid();
  if (!u) return;
  const q = loadFromStorage<AuditEvent[]>(QUEUE_KEY, []);
  if (!q.length) return;
  const pending = q.filter(e => e.uid === u || e.uid === 'anon');
  if (!pending.length) return;
  const lote = pending.slice(-LOTE_MAX);
  let backend: BackendNome = 'firestore';
  try { backend = await backendAuditoria(); } catch { backend = 'firestore'; }

  if (backend === 'd1') {
    const paraEnviar = lote.map((ev) => {
      const toSend = ev.uid === 'anon' ? { ...ev, uid: u, email: auth.currentUser?.email ?? undefined } : ev;
      return eventoAuditoriaApi(toSend);
    });
    try {
      const resp = await enviarEventosAuditoriaApi(paraEnviar);
      if (resp.ok) {
        const aceites = typeof resp.aceites === 'number' && resp.aceites >= 0 && resp.aceites < lote.length
          ? resp.aceites
          : lote.length;
        const ids = new Set(lote.slice(0, aceites).map((e) => e.id));
        if (ids.size > 0) saveToStorage(QUEUE_KEY, q.filter(e => !ids.has(e.id)));
      }
    } catch { /* fica na fila para a próxima */ }
    return;
  }

  const enviados = new Set<string>();
  for (const ev of lote) {
    const toSend = ev.uid === 'anon' ? { ...ev, uid: u, email: auth.currentUser?.email ?? undefined } : ev;
    try { await auditDeps.escreverFirestore(toSend); enviados.add(ev.id); } catch {}
  }
  // Sem remover os enviados, cada abertura da app reescrevia os mesmos 80
  // eventos para sempre — foi isto que esgotou as 20 mil gravações diárias.
  if (enviados.size > 0) {
    saveToStorage(QUEUE_KEY, q.filter(e => !enviados.has(e.id)));
  }
}
