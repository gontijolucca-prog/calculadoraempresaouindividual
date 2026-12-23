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
import { FirestoreCommitError } from '../_firebaseAdmin';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

// Rate-limit best-effort por IP, em memória e por isolate (padrão das outras
// APIs). O limite durável/global deve ser configurado na Cloudflare (Rate
// Limiting/WAF); isto trava rajadas simples sem bloquear o uso normal.
const RL_WINDOW_MS = 60_000;
const RL_MAX = 300;
const rlHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (rlHits.get(ip) || []).filter((t) => now - t < RL_WINDOW_MS);
  recent.push(now);
  rlHits.set(ip, recent);
  if (rlHits.size > 5000) rlHits.clear();
  return recent.length > RL_MAX;
}

export const onRequestOptions: PagesFunction = async ({ request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return jsonResponse({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (rateLimited(ip)) return jsonResponse({ erro: 'demasiados_pedidos' }, 429, origin);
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

    // Se outra operação alterou a config entretanto, a pré-condição do commit
    // falha; recarrega-se o estado e repete-se a operação (máximo 3 tentativas).
    let contab: Awaited<ReturnType<typeof executarAcaoContabilidade>> | null = null;
    for (let tentativa = 0; tentativa < 3 && !contab; tentativa++) {
      try {
        contab = await executarAcaoContabilidade(env, auth, body);
      } catch (error) {
        const conflito = error instanceof FirestoreCommitError
          && (error.status === 400 || error.status === 409 || error.status === 412);
        if (!conflito || tentativa === 2) throw error;
      }
    }
    if (!contab) throw new Error('Contabilidade sem resposta após tentativas');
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
