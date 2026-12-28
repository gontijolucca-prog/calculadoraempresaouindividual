/**
 * /api/public-propostas — snapshots públicos de propostas (link `/p/<slug>`).
 *
 *   GET /api/public-propostas?slug=<slug>   (público, rate limit 120/min por IP)
 *     → 200 { ok:true, deck }                     (deck.expiresAt/updatedAt em ms; sem ownerUid)
 *     → 200 { ok:false, motivo:'expirada'|'indisponivel' }
 *     Sempre com `Cache-Control: no-store`.
 *
 *   POST /api/public-propostas              (Bearer; rate limit 30/min por uid)
 *     body = snapshot público { slug?, titulo, cards, tema, clienteNome?, escritorio }
 *       (expiresAt/updatedAt/ownerUid do corpo são ignorados e recalculados)
 *     → 200 { ok:true, slug, expiresAt }
 *     `owner_uid` = uid do token; `expires_at` = agora + 90 dias; valida
 *     `isValidPublicDeck`; se o slug já pertencer a outro autor → 403.
 *
 *   DELETE /api/public-propostas?slug=<slug>  ou body { slug }  (Bearer)
 *     → 200 { ok:true, revogado:boolean }   (só o autor; 403 se for de outro)
 *
 * Compatível com `src/lib/deck/store.ts` e `src/lib/deck/types.ts`
 * (PublicDeck.expiresAt passa a número ms; `isExpired` já aceita).
 */
import { autenticarBearer } from '../_idToken';
import { dbDados, ehObjetoPlano, parseJson, timestampValido } from '../_d1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemEscritaOk, ipDoPedido, criarLimitador, lerCorpoJson,
} from '../_apiF3';

const METODOS = 'GET, POST, DELETE, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'DELETE', 'OPTIONS'];
export const SLUG_RE = /^[0-9A-Za-z]{6,64}$/;
export const SHARE_DIAS = 90;
export const SHARE_MS = SHARE_DIAS * 24 * 60 * 60 * 1000;
export const MAX_DECK_CHARS = 900_000;
const MAX_BODY_DECK = 1_000_000;
const CHAVES_DECK = ['slug', 'titulo', 'cards', 'tema', 'clienteNome', 'escritorio', 'expiresAt', 'updatedAt', 'ownerUid'];

const rate = criarLimitador();

/** Gera slug base62 com 18 caracteres (igual a `src/lib/deck/share.ts:newSlug`). */
export function novoSlugPublico(): string {
  const alfabeto = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += alfabeto[b % alfabeto.length];
  return out;
}

/** Espelho de `isPublicDeck` das firestore.rules (com expiresAt/updatedAt numéricos em ms). */
export function isValidPublicDeck(d: unknown, slug: string, uid: string): d is Record<string, unknown> {
  if (!ehObjetoPlano(d)) return false;
  if (!SLUG_RE.test(slug) || typeof uid !== 'string' || !uid) return false;
  for (const k of Object.keys(d)) if (!CHAVES_DECK.includes(k)) return false;
  if (typeof d.slug !== 'string' || d.slug !== slug) return false;
  if (typeof d.titulo !== 'string' || d.titulo.length < 1 || d.titulo.length >= 300) return false;
  if (!Array.isArray(d.cards) || d.cards.length < 1 || d.cards.length > 14) return false;
  if (!d.cards.every((c) => ehObjetoPlano(c))) return false;
  if (d.tema !== 'claro' && d.tema !== 'escuro' && d.tema !== 'brand') return false;
  if (!ehObjetoPlano(d.escritorio)) return false;
  if (d.clienteNome !== undefined && (typeof d.clienteNome !== 'string' || d.clienteNome.length > 200)) return false;
  if (!timestampValido(d.expiresAt)) return false;
  if (!timestampValido(d.updatedAt)) return false;
  if (typeof d.ownerUid !== 'string' || d.ownerUid !== uid) return false;
  try {
    return JSON.stringify(d).length <= MAX_DECK_CHARS;
  } catch {
    return false;
  }
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  const ip = ipDoPedido(request);
  if (!rate.permitido(`get:${ip}`, 120)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const url = new URL(request.url);
  const slug = url.searchParams.get('slug') || '';
  if (!SLUG_RE.test(slug)) return respostaErro('validacao', 400, origin, METODOS);
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    const row = await db
      .prepare('SELECT owner_uid, expires_at, updated_at, payload FROM public_propostas WHERE slug = ?')
      .bind(slug)
      .first<{ owner_uid?: string; expires_at?: number; updated_at?: number; payload?: string }>();
    if (!row) return respostaJson({ ok: false, motivo: 'indisponivel' }, 200, origin, METODOS);
    if ((Number(row.expires_at) || 0) <= Date.now()) return respostaJson({ ok: false, motivo: 'expirada' }, 200, origin, METODOS);
    const payload = parseJson<unknown>(row.payload, null);
    if (!ehObjetoPlano(payload)) return respostaJson({ ok: false, motivo: 'indisponivel' }, 200, origin, METODOS);
    const { ownerUid: _owner, ...resto } = payload;
    const deck: Record<string, unknown> = {
      ...resto,
      slug,
      expiresAt: Number(row.expires_at) || 0,
      updatedAt: Number(row.updated_at) || (Number(payload.updatedAt) || 0),
    };
    return respostaJson({ ok: true, deck }, 200, origin, METODOS);
  } catch {
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`post:${user.uid}`, 30)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const corpo = await lerCorpoJson(request, MAX_BODY_DECK);
  if (!corpo.ok) return respostaErro(corpo.erro, corpo.status, origin, METODOS);
  try {
    const body = corpo.body;
    for (const k of Object.keys(body)) if (!CHAVES_DECK.includes(k)) throw new ErroHttp(400, 'validacao');
    let slug: string;
    if (body.slug === undefined || body.slug === '') slug = novoSlugPublico();
    else if (typeof body.slug === 'string' && SLUG_RE.test(body.slug)) slug = body.slug;
    else throw new ErroHttp(400, 'validacao');

    const agora = Date.now();
    const expiresAt = agora + SHARE_MS;
    const deck: Record<string, unknown> = {
      slug,
      titulo: body.titulo,
      cards: body.cards,
      tema: body.tema,
      escritorio: body.escritorio,
      expiresAt,
      updatedAt: agora,
      ownerUid: user.uid,
    };
    if (body.clienteNome !== undefined) deck.clienteNome = body.clienteNome;
    if (!isValidPublicDeck(deck, slug, user.uid)) throw new ErroHttp(400, 'validacao');

    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    const existente = await db
      .prepare('SELECT owner_uid, expires_at, updated_at, payload FROM public_propostas WHERE slug = ?')
      .bind(slug)
      .first<{ owner_uid?: string }>();
    if (existente && String(existente.owner_uid || '') !== user.uid) throw new ErroHttp(403, 'sem_permissao');
    const res = await db
      .prepare('INSERT INTO public_propostas (slug, owner_uid, expires_at, updated_at, payload) VALUES (?, ?, ?, ?, ?) ON CONFLICT(slug) DO UPDATE SET owner_uid = excluded.owner_uid, expires_at = excluded.expires_at, updated_at = excluded.updated_at, payload = excluded.payload WHERE public_propostas.owner_uid = excluded.owner_uid')
      .bind(slug, user.uid, expiresAt, agora, JSON.stringify(deck))
      .run();
    if (Number(res.meta?.changes ?? 0) <= 0) throw new ErroHttp(403, 'sem_permissao');
    return respostaJson({ ok: true, slug, expiresAt }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestDelete: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`delete:${user.uid}`, 30)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  try {
    const url = new URL(request.url);
    let slug = url.searchParams.get('slug') || '';
    if (!slug) {
      let texto = '';
      try { texto = await request.text(); } catch { texto = ''; }
      if (texto.trim()) {
        if (texto.length > 10_000) throw new ErroHttp(400, 'validacao');
        let parsed: unknown;
        try { parsed = JSON.parse(texto); } catch { throw new ErroHttp(400, 'validacao'); }
        if (!ehObjetoPlano(parsed) || typeof parsed.slug !== 'string') throw new ErroHttp(400, 'validacao');
        slug = parsed.slug;
      }
    }
    if (!SLUG_RE.test(slug)) throw new ErroHttp(400, 'validacao');
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    const row = await db
      .prepare('SELECT owner_uid, expires_at, updated_at, payload FROM public_propostas WHERE slug = ?')
      .bind(slug)
      .first<{ owner_uid?: string }>();
    if (!row) return respostaJson({ ok: true, revogado: false }, 200, origin, METODOS);
    if (String(row.owner_uid || '') !== user.uid) throw new ErroHttp(403, 'sem_permissao');
    const res = await db
      .prepare('DELETE FROM public_propostas WHERE slug = ? AND owner_uid = ?')
      .bind(slug, user.uid)
      .run();
    return respostaJson({ ok: true, revogado: Number(res.meta?.changes ?? 0) > 0 }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'DELETE') return onRequestDelete(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
