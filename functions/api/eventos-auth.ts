/**
 * /api/eventos-auth — registo de acessos (`auth_events`, D1 DATA_DB).
 *
 *   POST /api/eventos-auth   Bearer
 *     body { type:'signup'|'login', email?, at?, verified?, app?, uid? }
 *     - `uid` vem SEMPRE do token (se o corpo trouxer outro uid → 403);
 *     - `email` (≤254, omissão = email do token); `at` ms válido (omissão = agora);
 *       `verified` boolean opcional; `app` string ≤64 opcional;
 *     → 200 { ok:true, id }   (id = `auth_<uuid>`)
 *
 * Substitui o `addDoc('auth_events')` de `src/lib/auth.tsx` (fire-and-forget).
 * Outros métodos → 405. Rate limit: 30/min por uid.
 */
import { autenticarBearer } from '../_idToken';
import { dbDados, ehObjetoPlano, timestampValido } from '../_d1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemEscritaOk, criarLimitador, lerCorpoJson,
} from '../_apiF3';

const METODOS = 'POST, OPTIONS';
const PERMITIDOS = ['POST', 'OPTIONS'];
const MAX_BODY = 8_000;
const CHAVES = ['uid', 'email', 'type', 'at', 'verified', 'app'];

const rate = criarLimitador();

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
    for (const k of Object.keys(body)) if (!CHAVES.includes(k)) throw new ErroHttp(400, 'validacao');
    if (body.uid !== undefined && body.uid !== null) {
      if (typeof body.uid !== 'string') throw new ErroHttp(400, 'validacao');
      if (body.uid !== user.uid) throw new ErroHttp(403, 'sem_permissao');
    }
    if (body.type !== 'signup' && body.type !== 'login') throw new ErroHttp(400, 'validacao');
    let email: string;
    if (body.email === undefined || body.email === null) email = user.email || '';
    else if (typeof body.email === 'string' && body.email.length <= 254) email = body.email;
    else throw new ErroHttp(400, 'validacao');
    let at: number;
    if (body.at === undefined || body.at === null) at = Date.now();
    else if (timestampValido(body.at)) at = Math.trunc(body.at);
    else throw new ErroHttp(400, 'validacao');
    let verified: number | null = null;
    if (body.verified !== undefined && body.verified !== null) {
      if (typeof body.verified !== 'boolean') throw new ErroHttp(400, 'validacao');
      verified = body.verified ? 1 : 0;
    }
    let app: string | null = null;
    if (body.app !== undefined && body.app !== null) {
      if (typeof body.app !== 'string' || body.app.length > 64) throw new ErroHttp(400, 'validacao');
      app = body.app;
    }
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    const id = `auth_${crypto.randomUUID()}`;
    await db
      .prepare('INSERT INTO auth_events (id, uid, email, type, at, verified, app) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, user.uid, email, body.type, at, verified, app)
      .run();
    return respostaJson({ ok: true, id }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
