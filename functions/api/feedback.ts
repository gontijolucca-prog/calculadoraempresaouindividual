/**
 * Tickets/sugestões do AI Contabilista — submissão e leitura pelo próprio.
 *
 *   POST /api/feedback   { tipo, title, detail, area?, autor?, vista?, createdAt?, anexos? }
 *                        → cria o ticket no D1 (binding TICKETS_DB); devolve { ok, id }
 *   GET  /api/feedback   → tickets do utilizador autenticado (mais recentes primeiro)
 *
 * Autenticação: Firebase ID token (Authorization: Bearer <idToken>).
 * Armazenamento: Cloudflare D1 — independente do Firestore e da sua quota.
 */
import { corsHeaders, jsonResponse, origemPermitida } from '../_equipaAccess';
import { verifyFirebaseRequest } from '../_auth';
import {
  dbDe,
  garantirTabela,
  inserirTicketDb,
  listarTicketsDoUid,
  normalizarTicketEntrada,
  ticketParaResposta,
} from '../_ticketsDb';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

// Rate-limit best-effort por utilizador/IP, em memória e por isolate.
const RL_WINDOW_MS = 60_000;
const RL_MAX = 30;
const hits = new Map<string, number[]>();

function rateLimited(key: string): boolean {
  const now = Date.now();
  const recent = (hits.get(key) || []).filter((t) => now - t < RL_WINDOW_MS);
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > RL_MAX;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return jsonResponse({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const user = await verifyFirebaseRequest(request, env);
  if (!user) return jsonResponse({ erro: 'nao_autenticado' }, 401, origin);

  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (rateLimited(`${ip}:${user.uid}`)) return jsonResponse({ erro: 'demasiados_pedidos' }, 429, origin);

  const texto = await request.text();
  if (texto.length > 2_500_000) return jsonResponse({ erro: 'pedido_demasiado_grande' }, 413, origin);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(texto);
    body = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return jsonResponse({ erro: 'json_invalido' }, 400, origin);
  }

  const norm = normalizarTicketEntrada(body, { uid: user.uid });
  if ('erro' in norm) return jsonResponse({ erro: 'dados_invalidos', detalhe: norm.erro }, 400, origin);

  const db = dbDe(env);
  if (!db) return jsonResponse({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    await garantirTabela(db);
    await inserirTicketDb(db, norm.ticket);
    return jsonResponse({ ok: true, id: norm.ticket.id }, 200, origin);
  } catch {
    return jsonResponse({ erro: 'falha_ao_guardar' }, 500, origin);
  }
};

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (origin && !origemPermitida(origin, request.headers.get('Referer'))) {
    return jsonResponse({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const user = await verifyFirebaseRequest(request, env);
  if (!user) return jsonResponse({ erro: 'nao_autenticado' }, 401, origin);
  const db = dbDe(env);
  if (!db) return jsonResponse({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    await garantirTabela(db);
    const tickets = await listarTicketsDoUid(db, user.uid);
    return jsonResponse({ tickets: tickets.map(ticketParaResposta) }, 200, origin);
  } catch {
    return jsonResponse({ erro: 'falha_ao_ler' }, 500, origin);
  }
};
