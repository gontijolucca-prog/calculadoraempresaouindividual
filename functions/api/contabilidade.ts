/**
 * API da contabilidade — única via de escrita no livro e leitura síncrona
 * (polling/delta) sobre a D1 (`DATA_DB`, ver `_contabD1.ts`).
 *
 * GET /api/contabilidade?gabinete=<gid>&empresa=<eid>[&desde=<rev>]
 *   Authorization: Bearer <Firebase ID token>
 *   - sem `desde`: estado completo `{config, lancamentos[], auditoria[], fechos{}, rev, reset}`;
 *   - com `desde=rev`: só linhas com `rev > desde` + `config` + `rev` + `reset`.
 *
 * POST /api/contabilidade
 *   Authorization: Bearer <Firebase ID token>
 *   { gabineteId, empresaId, action, payload?, backup? }  (mesmo contrato de sempre)
 *   Devolve `{ok:true, contab}`. Em conflito de `rev` relê o estado e repete
 *   a operação até 3 tentativas.
 *
 * O browser nunca escreve diretamente nas tabelas de contabilidade; a API
 * valida o cargo (`_acessoD1`) e o domínio contabilístico no servidor.
 */
import {
  AccessError,
  authContext,
  corsHeaders,
  jsonResponse,
  loadGabinete,
  origemPermitida,
} from '../_equipaAccess';
import { ContabError, executarAcaoContabilidade } from '../_contabilidade';
import { ConflitoRevD1, lerContabilidadeD1 } from '../_contabD1';
import { podeVerContabilidade } from '../_acessoD1';
import { dbDados } from '../_d1';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

const ID_RE = /^[A-Za-z0-9_-]{1,120}$/;
const MAX_BODY_BYTES = 6_000_000;

// Rate-limit best-effort por isolate (janela de 60 s), em memória. O limite
// durável/global deve ser configurado na Cloudflare (Rate Limiting/WAF).
const RL_WINDOW_MS = 60_000;
const LIMITES = {
  getUid: 120,
  getIp: 600,
  postIp: 300,
  postUid: 60,
} as const;
const rlHits = new Map<string, number[]>();

function limitado(chave: string, max: number): boolean {
  const now = Date.now();
  const recent = (rlHits.get(chave) || []).filter((t) => now - t < RL_WINDOW_MS);
  recent.push(now);
  rlHits.set(chave, recent);
  if (rlHits.size > 5000) rlHits.clear();
  return recent.length > max;
}

/** Só para testes: limpa as janelas de rate limit em memória. */
export function limparRateLimit(): void {
  rlHits.clear();
}

function respostaJson(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin),
    },
  });
}

function ipDoPedido(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'local';
}

export const onRequestOptions: PagesFunction = async ({ request }) => {
  const origin = request.headers.get('Origin');
  const permitido = !origin || origemPermitida(origin, request.headers.get('Referer'));
  return new Response(null, { status: 204, headers: corsHeaders(permitido ? origin : null) });
};

// ── GET /api/contabilidade ───────────────────────────────────────────────────

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (origin && !origemPermitida(origin, request.headers.get('Referer'))) {
    return respostaJson({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const auth = await authContext(request, env).catch(() => null);
  if (!auth) return respostaJson({ erro: 'nao_autenticado', erros: [] }, 401, origin);
  const ip = ipDoPedido(request);
  if (limitado(`get-uid:${auth.uid}`, LIMITES.getUid) || limitado(`get-ip:${ip}`, LIMITES.getIp)) {
    return respostaJson({ erro: 'demasiados_pedidos', erros: [] }, 429, origin);
  }

  const url = new URL(request.url);
  const gabineteId = String(url.searchParams.get('gabinete') || '').trim();
  const empresaId = String(url.searchParams.get('empresa') || '').trim();
  if (!ID_RE.test(gabineteId) || !ID_RE.test(empresaId) || gabineteId === 'shared' || empresaId === 'shared') {
    return respostaJson({ erro: 'identificador_invalido', erros: [] }, 400, origin);
  }
  const desdeRaw = url.searchParams.get('desde');
  let desde: number | null = null;
  if (desdeRaw !== null && desdeRaw !== '') {
    if (!/^\d{1,15}$/.test(desdeRaw)) {
      return respostaJson({ erro: 'validacao', erros: ['desde inválido.'] }, 400, origin);
    }
    desde = Number(desdeRaw);
  }

  const db = dbDados(env);
  if (!db) return respostaJson({ erro: 'servico_contabilidade_indisponivel', erros: [] }, 503, origin);
  try {
    // Conta técnica só acede ao gabinete indicado no claim (o do seu perfil).
    if (auth.claims.employeeOnly === true && String(auth.claims.gabineteId || '') !== gabineteId) {
      return respostaJson({ erro: 'sem_permissao_contabilidade', erros: [] }, 403, origin);
    }
    const meta = await loadGabinete(env, gabineteId);
    if (!podeVerContabilidade(meta, auth.uid)) {
      return respostaJson({ erro: 'sem_permissao_contabilidade', erros: [] }, 403, origin);
    }
    const estado = await lerContabilidadeD1(db, gabineteId, empresaId, desde);
    return respostaJson(estado, 200, origin);
  } catch (error) {
    if (error instanceof ContabError) {
      return respostaJson({ erro: error.codigo, erros: error.erros ?? [] }, error.status, origin);
    }
    if (error instanceof AccessError) {
      return respostaJson({ erro: error.codigo, erros: [] }, error.status, origin);
    }
    return respostaJson({ erro: 'falha_servidor', erros: [] }, 500, origin);
  }
};

// ── POST /api/contabilidade ──────────────────────────────────────────────────

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return jsonResponse({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const ip = ipDoPedido(request);
  if (limitado(`post-ip:${ip}`, LIMITES.postIp)) {
    return jsonResponse({ erro: 'demasiados_pedidos' }, 429, origin);
  }
  try {
    const auth = await authContext(request, env);
    if (!auth) return jsonResponse({ erro: 'nao_autenticado' }, 401, origin);
    if (limitado(`post-uid:${auth.uid}`, LIMITES.postUid)) {
      return jsonResponse({ erro: 'demasiados_pedidos' }, 429, origin);
    }

    const texto = await request.text();
    if (texto.length > MAX_BODY_BYTES) return jsonResponse({ erro: 'pedido_demasiado_grande' }, 413, origin);
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(texto);
      body = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return jsonResponse({ erro: 'json_invalido' }, 400, origin);
    }

    // Se outra operação alterou a config entretanto, a guarda de `rev` falha
    // sem escrever nada; recarrega-se o estado e repete-se (máximo 3 tentativas).
    let contab: Awaited<ReturnType<typeof executarAcaoContabilidade>> | null = null;
    let ultimoConflito: ConflitoRevD1 | null = null;
    for (let tentativa = 0; tentativa < 3 && !contab; tentativa++) {
      try {
        contab = await executarAcaoContabilidade(env, auth, body);
      } catch (error) {
        if (error instanceof ConflitoRevD1) {
          ultimoConflito = error;
          if (tentativa === 2) break;
          continue;
        }
        throw error;
      }
    }
    if (!contab) {
      if (ultimoConflito) {
        return jsonResponse({ erro: 'conflito_concorrencia', erros: [] }, 409, origin);
      }
      throw new Error('Contabilidade sem resposta após tentativas');
    }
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
