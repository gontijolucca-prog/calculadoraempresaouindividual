/**
 * API da contabilidade — única via de escrita no livro.
 *
 * POST /api/contabilidade
 * Authorization: Bearer <Firebase ID token>
 * { gabineteId, empresaId, action, payload?, backup? }
 *
 * O browser nunca escreve diretamente no Firestore nestas coleções; lê por
 * onSnapshot e pede as operações a esta função, que valida o cargo e o
 * domínio contabilístico no servidor antes de gravar.
 */
import {
  AccessError,
  authContext,
  corsHeaders,
  jsonResponse,
  origemPermitida,
} from '../_equipaAccess';
import { ContabError, executarAcaoContabilidade } from '../_contabilidade';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return jsonResponse({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  try {
    const auth = await authContext(request, env);
    if (!auth) return jsonResponse({ erro: 'nao_autenticado' }, 401, origin);

    const texto = await request.text();
    if (texto.length > 6_000_000) return jsonResponse({ erro: 'pedido_demasiado_grande' }, 413, origin);
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(texto);
      body = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return jsonResponse({ erro: 'json_invalido' }, 400, origin);
    }

    const contab = await executarAcaoContabilidade(env, auth, body);
    return jsonResponse({ ok: true, contab }, 200, origin);
  } catch (error) {
    if (error instanceof ContabError) {
      return jsonResponse({ erro: error.codigo, erros: error.erros ?? [] }, error.status, origin);
    }
    if (error instanceof AccessError) {
      return jsonResponse({ erro: error.codigo, erros: [] }, error.status, origin);
    }
    const raw = String((error as Error)?.message || error || '');
    if (/FIREBASE_SERVICE_ACCOUNT_JSON|FIREBASE_API_KEY|OAuth Google|Firebase Auth Admin/i.test(raw)) {
      return jsonResponse({ erro: 'servico_contabilidade_indisponivel', erros: [] }, 503, origin);
    }
    return jsonResponse({ erro: 'falha_servidor', erros: [] }, 500, origin);
  }
};
