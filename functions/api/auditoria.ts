/**
 * /api/auditoria — eventos de auditoria (`audit_events`, D1 DATA_DB).
 *
 *   POST /api/auditoria   Bearer
 *     body { events: AuditEvent[] }  (1 a 80 eventos) ou um único AuditEvent
 *     AuditEvent = { id?, ts?, uid?, email?, type, detail?, empresaId?, payload? }
 *     - `uid` vem SEMPRE do token (se o corpo trouxer outro uid → 403);
 *     - `type` string 1..79 chars; `ts` ms válido (omissão = agora);
 *     - `id` opcional (ID_DOC_RE; omissão = `aud_<uuid>`); reenviar o mesmo id
 *       é idempotente (ON CONFLICT DO NOTHING);
 *     → 200 { ok:true, aceites, inseridos }
 *
 *   GET /api/auditoria?uid=&limit=   Bearer
 *     - próprio uid por omissão; admins da app (mesma lista de firestore.rules /
 *       _adminAuth) podem ler todos ou filtrar `?uid=`; não-admin a pedir outro
 *       uid → 403; `limit` 1..200 (omissão 100);
 *     → 200 { ok:true, events: AuditEvent[] } (mais recentes primeiro)
 *
 * Campos iguais aos de `src/lib/audit.ts` e `_firebaseAdmin.writeAccessAudit`.
 */
import { autenticarBearer } from '../_idToken';
import { dbDados, ehObjetoPlano, parseJson, timestampValido, d1Batch } from '../_d1';
import type { D1Stmt } from '../_d1';
import { ID_DOC_RE } from '../_acessoD1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, origemEscritaOk, criarLimitador, lerCorpoJson, ehAdminApp,
} from '../_apiF3';

const METODOS = 'GET, POST, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'OPTIONS'];
const LIMITE_EVENTOS = 80;
const MAX_BODY = 500_000;
const MAX_PAYLOAD_CHARS = 20_000;
const CHAVES_EVENTO = ['id', 'ts', 'uid', 'email', 'type', 'detail', 'empresaId', 'payload'];

const rate = criarLimitador();

interface EventoNormalizado {
  id: string;
  uid: string;
  email: string;
  type: string;
  detail: string;
  empresaId: string;
  ts: number;
  payload: string | null;
}

function validarEvento(raw: unknown, uidToken: string, emailToken: string, agora: number): EventoNormalizado {
  if (!ehObjetoPlano(raw)) throw new ErroHttp(400, 'validacao');
  for (const k of Object.keys(raw)) if (!CHAVES_EVENTO.includes(k)) throw new ErroHttp(400, 'validacao');

  if (raw.uid !== undefined && raw.uid !== null) {
    if (typeof raw.uid !== 'string') throw new ErroHttp(400, 'validacao');
    if (raw.uid !== uidToken) throw new ErroHttp(403, 'sem_permissao');
  }
  const id = raw.id === undefined || raw.id === null ? `aud_${crypto.randomUUID()}` : raw.id;
  if (typeof id !== 'string' || !ID_DOC_RE.test(id)) throw new ErroHttp(400, 'validacao');

  if (typeof raw.type !== 'string') throw new ErroHttp(400, 'validacao');
  if (raw.type.length < 1 || raw.type.length > 79 || !raw.type.trim()) throw new ErroHttp(400, 'validacao');

  let ts: number;
  if (raw.ts === undefined || raw.ts === null) ts = agora;
  else if (timestampValido(raw.ts)) ts = Math.trunc(raw.ts);
  else throw new ErroHttp(400, 'validacao');

  let email: string;
  if (raw.email === undefined || raw.email === null) email = emailToken;
  else if (typeof raw.email === 'string' && raw.email.length <= 254) email = raw.email;
  else throw new ErroHttp(400, 'validacao');

  let detail = '';
  if (raw.detail !== undefined && raw.detail !== null) {
    if (typeof raw.detail !== 'string' || raw.detail.length > 500) throw new ErroHttp(400, 'validacao');
    detail = raw.detail;
  }
  let empresaId = '';
  if (raw.empresaId !== undefined && raw.empresaId !== null) {
    if (typeof raw.empresaId !== 'string' || raw.empresaId.length > 128) throw new ErroHttp(400, 'validacao');
    empresaId = raw.empresaId;
  }
  let payload: string | null = null;
  if (raw.payload !== undefined && raw.payload !== null) {
    try {
      payload = JSON.stringify(raw.payload);
    } catch {
      throw new ErroHttp(400, 'validacao');
    }
    if (typeof payload !== 'string' || payload.length > MAX_PAYLOAD_CHARS) throw new ErroHttp(400, 'validacao');
  }
  return { id, uid: uidToken, email, type: raw.type, detail, empresaId, ts, payload };
}

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`post:${user.uid}`, 30)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const corpo = await lerCorpoJson(request, MAX_BODY);
  if (!corpo.ok) return respostaErro(corpo.erro, corpo.status, origin, METODOS);
  try {
    const body = corpo.body;
    const eventsRaw = 'events' in body
      ? body.events
      : [body]; // também aceita um único evento (logAudit / writeAccessAudit)
    if (!Array.isArray(eventsRaw) || eventsRaw.length < 1 || eventsRaw.length > LIMITE_EVENTOS) {
      throw new ErroHttp(400, 'validacao');
    }
    const agora = Date.now();
    const eventos: EventoNormalizado[] = [];
    for (const ev of eventsRaw) eventos.push(validarEvento(ev, user.uid, user.email || '', agora));
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    const stmts: D1Stmt[] = eventos.map((ev) =>
      db
        .prepare('INSERT INTO audit_events (id, uid, email, type, detail, empresa_id, ts, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING')
        .bind(ev.id, ev.uid, ev.email, ev.type, ev.detail, ev.empresaId, ev.ts, ev.payload),
    );
    const res = await d1Batch(db, stmts);
    let inseridos = 0;
    for (const r of res) inseridos += Number(r?.meta?.changes ?? 0);
    return respostaJson({ ok: true, aceites: eventos.length, inseridos }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`get:${user.uid}`, 120)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  try {
    const url = new URL(request.url);
    const admin = ehAdminApp(user);
    const uidRaw = url.searchParams.get('uid');
    let uidFiltro: string | null = null;
    if (uidRaw !== null && uidRaw !== '') {
      if (!ID_DOC_RE.test(uidRaw)) throw new ErroHttp(400, 'validacao');
      if (!admin && uidRaw !== user.uid) throw new ErroHttp(403, 'sem_permissao');
      uidFiltro = uidRaw;
    } else if (!admin) {
      uidFiltro = user.uid;
    }
    const limitRaw = url.searchParams.get('limit');
    let limit = 100;
    if (limitRaw !== null && limitRaw !== '') {
      if (!/^\d{1,3}$/.test(limitRaw)) throw new ErroHttp(400, 'validacao');
      const n = Number(limitRaw);
      if (n < 1 || n > 200) throw new ErroHttp(400, 'validacao');
      limit = n;
    }
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    interface LinhaAudit {
      id: string; uid: string; email: string | null; type: string; detail: string | null;
      empresa_id: string | null; ts: number; payload: string | null;
    }
    const res = uidFiltro !== null
      ? await db
        .prepare('SELECT id, uid, email, type, detail, empresa_id, ts, payload FROM audit_events WHERE uid = ? ORDER BY ts DESC, id DESC LIMIT ?')
        .bind(uidFiltro, limit)
        .all<LinhaAudit>()
      : await db
        .prepare('SELECT id, uid, email, type, detail, empresa_id, ts, payload FROM audit_events ORDER BY ts DESC, id DESC LIMIT ?')
        .bind(limit)
        .all<LinhaAudit>();
    const events = (res.results || []).map((r) => ({
      id: String(r.id ?? ''),
      ts: Number(r.ts) || 0,
      uid: String(r.uid ?? ''),
      email: String(r.email ?? ''),
      type: String(r.type ?? ''),
      detail: String(r.detail ?? ''),
      empresaId: String(r.empresa_id ?? ''),
      payload: r.payload === null || r.payload === undefined ? null : parseJson<unknown>(r.payload, r.payload),
    }));
    return respostaJson({ ok: true, events }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
