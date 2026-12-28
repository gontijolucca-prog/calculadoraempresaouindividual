/**
 * Recolha mínima de erros do cliente — agora em D1 (`erros`, binding DATA_DB).
 * Nunca recebe dados de clientes: só mensagem, stack, URL e user-agent.
 *
 *   POST  /api/erros   → grava (origem permitida, 20/10 min por IP; 204)
 *   GET   /api/erros   → lista os 100 mais recentes (x-admin-secret do link ou
 *                        token de admin, como antes) → { erros:[...] }
 *   PATCH /api/erros   → { id, resolvido } marca/desmarca como resolvido (admin)
 *
 * Mantém o contrato de resposta de GET/PATCH usado por SuggestionsAdmin
 * (`{ erros }`, `{ ok, id, resolvido }`, mensagens `error` de 503/401/400).
 */
import { dbDados } from '../_d1';
import { adminAutorizado, ID_DOC_RE } from '../_adminAuth';
import {
  respostaErro, respostaMetodoNaoPermitido, tratarOptions, origemLeituraOk,
  criarLimitador, cabecalhosApi,
} from '../_apiF3';
import { origemPermitida } from '../_equipaAccess';

type Env = Record<string, unknown>;
type PagesFunction = (ctx: { request: Request; env: Env }) => Promise<Response>;

const METODOS = 'GET, POST, PATCH, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'PATCH', 'OPTIONS'];
const rate = criarLimitador();

function cabecalhos(origin: string | null): Record<string, string> {
  return cabecalhosApi(origin, METODOS);
}

function jsonLegado(obj: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhos(origin) },
  });
}

function textoCortado(v: unknown, max: number): string {
  return String(v ?? '').slice(0, max);
}

/** Leitura para a equipa: x-admin-secret (AI_ADMIN_SECRET/TICKETS_LINK_TOKEN) ou admin Firebase. */
export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return jsonLegado({ error: 'AI_ADMIN_SECRET não configurado no servidor.' }, 503, origin);
  if (a === 'nao') return jsonLegado({ error: 'Não autorizado.' }, 401, origin);
  const db = dbDados(env);
  if (!db) return jsonLegado({ error: 'Serviço de erros indisponível.' }, 503, origin);
  try {
    const res = await db
      .prepare('SELECT id, msg, stack, url, build, resolvido, created_at FROM erros ORDER BY created_at DESC LIMIT ?')
      .bind(100)
      .all<{ id: string; msg: string; stack: string | null; url: string | null; build: string | null; resolvido: number | boolean; created_at: number }>();
    const erros = (res.results || []).map((r) => ({
      id: String(r.id ?? ''),
      msg: String(r.msg ?? ''),
      stack: String(r.stack ?? '').slice(0, 1000),
      url: String(r.url ?? ''),
      build: String(r.build ?? ''),
      resolvido: Number(r.resolvido) === 1 || r.resolvido === true,
      createdAt: Number(r.created_at) || 0,
    }));
    return jsonLegado({ erros }, 200, origin);
  } catch {
    return jsonLegado({ error: 'Falha a ler os erros.' }, 500, origin);
  }
};

export const onRequestPatch: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return jsonLegado({ error: 'AI_ADMIN_SECRET não configurado no servidor.' }, 503, origin);
  if (a === 'nao') return jsonLegado({ error: 'Não autorizado.' }, 401, origin);
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return jsonLegado({ error: 'JSON inválido.' }, 400, origin);
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonLegado({ error: 'JSON inválido.' }, 400, origin);
  }
  const id = String(body.id ?? '').trim();
  if (!ID_DOC_RE.test(id) || typeof body.resolvido !== 'boolean') {
    return jsonLegado({ error: 'Envie {id, resolvido} com resolvido verdadeiro/falso.' }, 400, origin);
  }
  const db = dbDados(env);
  if (!db) return jsonLegado({ error: 'Serviço de erros indisponível.' }, 503, origin);
  try {
    const res = await db
      .prepare('UPDATE erros SET resolvido = ? WHERE id = ?')
      .bind(body.resolvido ? 1 : 0, id)
      .run();
    if (Number(res.meta?.changes ?? 0) <= 0) return jsonLegado({ error: 'Erro não encontrado.' }, 404, origin);
    return jsonLegado({ ok: true, id, resolvido: body.resolvido }, 200, origin);
  } catch {
    return jsonLegado({ error: 'Falha a atualizar.' }, 500, origin);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'sem-ip';
  if (!rate.permitido(`erros:${ip}`, 20, 10 * 60 * 1000)) {
    return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return respostaErro('validacao', 400, origin, METODOS);
    body = parsed as Record<string, unknown>;
  } catch {
    return respostaErro('validacao', 400, origin, METODOS);
  }
  const msg = textoCortado(body.msg, 300);
  if (!msg.trim()) return respostaErro('validacao', 400, origin, METODOS);
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    const id = `err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await db
      .prepare('INSERT INTO erros (id, msg, stack, url, ua, build, created_at, resolvido) VALUES (?, ?, ?, ?, ?, ?, ?, 0)')
      .bind(
        id,
        msg,
        textoCortado(body.stack, 2000),
        textoCortado(body.url, 300),
        textoCortado(request.headers.get('User-Agent'), 300),
        textoCortado(body.build, 20),
        Date.now(),
      )
      .run();
    return new Response(null, { status: 204, headers: cabecalhos(origin) });
  } catch {
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'PATCH') return onRequestPatch(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
