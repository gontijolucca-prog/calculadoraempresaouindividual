/**
 * GET /api/backend?gabinete=<gid> — interruptor de backend por gabinete
 * (cutover/rollback sem rebuild). Público, sem dados sensíveis:
 * devolve { backend: 'firestore' | 'd1' }. Por omissão: 'firestore'.
 * Linha do gabinete ganha à linha global '*'. Sem binding DATA_DB → firestore.
 */
import { ALLOWED_ORIGINS, corsHeaders, origemPermitida } from '../_equipaAccess';
import { dbDados } from '../_d1';
import { ID_DOC_RE } from '../_acessoD1';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

function cabecalhos(origin: string | null): Record<string, string> {
  if (origin && !ALLOWED_ORIGINS.includes(origin) && !origemPermitida(origin, null)) {
    return { ...corsHeaders(null), 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
  }
  return { ...corsHeaders(origin), 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Cache-Control': 'no-store' };
}

function resposta(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cabecalhos(origin) },
  });
}

export const onRequestOptions: PagesFunction = async ({ request }) => {
  const origin = request.headers.get('Origin');
  const permitido = !origin || origemPermitida(origin, null);
  return new Response(null, { status: 204, headers: permitido ? cabecalhos(origin) : cabecalhos(null) });
};

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (origin && !origemPermitida(origin, request.headers.get('Referer'))) {
    return resposta({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const url = new URL(request.url);
  const gid = String(url.searchParams.get('gabinete') || '').trim();
  if (gid && (!ID_DOC_RE.test(gid) || gid.length > 128)) {
    return resposta({ erro: 'validacao' }, 400, origin);
  }
  const db = dbDados(env);
  if (!db) return resposta({ backend: 'firestore' }, 200, origin);
  try {
    let backend: 'firestore' | 'd1' = 'firestore';
    let decidido = false;
    if (gid && gid !== 'shared') {
      const linha = await db
        .prepare('SELECT backend FROM backend_config WHERE gabinete_id = ?')
        .bind(gid)
        .first<{ backend?: string }>();
      if (linha && (linha.backend === 'd1' || linha.backend === 'firestore')) {
        backend = linha.backend;
        decidido = true;
      }
    }
    if (!decidido) {
      const global = await db
        .prepare('SELECT backend FROM backend_config WHERE gabinete_id = ?')
        .bind('*')
        .first<{ backend?: string }>();
      if (global && (global.backend === 'd1' || global.backend === 'firestore')) backend = global.backend;
    }
    return resposta({ backend }, 200, origin);
  } catch {
    // Falha na leitura do interruptor nunca muda o tráfego para D1 sem flag explícita.
    return resposta({ backend: 'firestore' }, 200, origin);
  }
};
