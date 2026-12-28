/**
 * /api/gabinetes/settings — definições do gabinete (tabela `gab_settings`).
 * Rota real Pages: functions/api/gabinetes/settings.ts → `/api/gabinetes/settings`
 * (é esta a rota que o cliente vai chamar, ver docs/MIGRACAO-D1.md §3.3/§4.2).
 *
 *   GET /api/gabinetes/settings?gabinete=<gid>&chave=pricing
 *     → { ok:true, gabinete, chave:'pricing', valor: object|null, updatedAt }
 *   PUT /api/gabinetes/settings?gabinete=<gid>&chave=pricing
 *     body { valor: object }  ou  body = object do pricing diretamente
 *     (também aceita gabinete/chave no corpo)
 *     → { ok:true, gabinete, chave:'pricing', valor, updatedAt }
 *
 * Só a chave `pricing` é aceite. Leitura: qualquer membro do gabinete.
 * Escrita: dono/papel `admin` ou cargo com `gerir-gabinete` (igual a `gabIsAdmin`
 * das regras atuais). O PUT faz merge com o valor existente (como o
 * `setDoc(..., { merge: true })` do cliente). Nunca aceita `pricing` de outro gabinete.
 */
import { autenticarBearer } from '../../_idToken';
import type { TokenVerificado } from '../../_idToken';
import { papelDoMembro, temPermissao, gabIsUser } from '../../_acessoD1';
import type { GabineteMeta } from '../../_acessoD1';
import { dbDados, ehObjetoPlano, parseJson } from '../../_d1';
import type { D1Like } from '../../_d1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, origemEscritaOk, criarLimitador, lerCorpoJson,
  contaTecnicaAutorizada, contaTecnicaPodeGabinete, metaParaAcesso, idGabineteValido,
} from '../../_apiF3';

const METODOS = 'GET, PUT, OPTIONS';
const PERMITIDOS = ['GET', 'PUT', 'OPTIONS'];
const CHAVE = 'pricing';
const MAX_BODY = 64_000;
const MAX_VALOR_CHARS = 32_000;

const rate = criarLimitador();

type ValorSettings = Record<string, unknown>;

function validarValor(raw: unknown): ValorSettings {
  if (!ehObjetoPlano(raw)) throw new ErroHttp(400, 'validacao');
  const chaves = Object.keys(raw);
  if (chaves.length > 64) throw new ErroHttp(400, 'validacao');
  const out: ValorSettings = {};
  for (const k of chaves) {
    const v = raw[k];
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new ErroHttp(400, 'validacao');
    } else if (typeof v === 'string') {
      if (v.length > 500) throw new ErroHttp(400, 'validacao');
    } else if (typeof v !== 'boolean' && v !== null) {
      throw new ErroHttp(400, 'validacao');
    }
    out[k] = v;
  }
  let json: string;
  try { json = JSON.stringify(out); } catch { throw new ErroHttp(400, 'validacao'); }
  if (json.length > MAX_VALOR_CHARS) throw new ErroHttp(400, 'validacao');
  return out;
}

function lerGabinete(raw: unknown): string {
  const gid = typeof raw === 'string' ? raw.trim() : '';
  if (!idGabineteValido(gid)) throw new ErroHttp(400, 'validacao');
  return gid;
}

function lerChave(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return CHAVE;
  if (typeof raw !== 'string' || raw.trim() !== CHAVE) throw new ErroHttp(400, 'validacao');
  return CHAVE;
}

async function carregarMetaMembro(db: D1Like, user: TokenVerificado, gid: string): Promise<GabineteMeta> {
  if (!contaTecnicaPodeGabinete(user, gid)) throw new ErroHttp(403, 'sem_permissao');
  const meta = await metaParaAcesso(db, gid, user.uid);
  if (!meta || !gabIsUser(meta, user.uid)) throw new ErroHttp(403, 'sem_permissao');
  return meta;
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`get:${user.uid}`, 60)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  try {
    const url = new URL(request.url);
    const gid = lerGabinete(url.searchParams.get('gabinete') ?? url.searchParams.get('gabineteId'));
    const chave = lerChave(url.searchParams.get('chave'));
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    await carregarMetaMembro(db, user, gid);
    const row = await db
      .prepare('SELECT valor, updated_at FROM gab_settings WHERE gabinete_id = ? AND chave = ?')
      .bind(gid, chave)
      .first<{ valor?: string; updated_at?: number }>();
    const valor = row ? parseJson<unknown>(row.valor, null) : null;
    return respostaJson({
      ok: true,
      gabinete: gid,
      chave,
      valor: ehObjetoPlano(valor) ? valor : null,
      updatedAt: row ? Number(row.updated_at) || 0 : 0,
    }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestPut: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`put:${user.uid}`, 30)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const corpo = await lerCorpoJson(request, MAX_BODY);
  if (!corpo.ok) return respostaErro(corpo.erro, corpo.status, origin, METODOS);
  try {
    const url = new URL(request.url);
    const body = corpo.body;
    const gid = lerGabinete(
      url.searchParams.get('gabinete') ?? url.searchParams.get('gabineteId')
      ?? (typeof body.gabinete === 'string' ? body.gabinete : body.gabineteId),
    );
    const chave = lerChave(url.searchParams.get('chave') ?? body.chave);
    let valorRaw: unknown = body.valor;
    if (valorRaw === undefined) {
      // Compatibilidade: corpo = objeto de pricing diretamente (sem `valor`).
      const { gabinete: _g, gabineteId: _gid, chave: _c, ...resto } = body;
      if (Object.keys(resto).length === 0) throw new ErroHttp(400, 'validacao');
      valorRaw = resto;
    }
    const novo = validarValor(valorRaw);
    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    const meta = await carregarMetaMembro(db, user, gid);
    const podeEscrever = papelDoMembro(meta, user.uid) === 'admin' || temPermissao(meta, user.uid, 'gerir-gabinete');
    if (!podeEscrever) return respostaErro('sem_permissao', 403, origin, METODOS);

    const existente = await db
      .prepare('SELECT valor, updated_at FROM gab_settings WHERE gabinete_id = ? AND chave = ?')
      .bind(gid, chave)
      .first<{ valor?: string; updated_at?: number }>();
    const anterior = existente ? parseJson<unknown>(existente.valor, {}) : {};
    const merged: ValorSettings = { ...(ehObjetoPlano(anterior) ? anterior : {}), ...novo };
    const agora = Date.now();
    await db
      .prepare('INSERT INTO gab_settings (gabinete_id, chave, valor, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(gabinete_id, chave) DO UPDATE SET valor = excluded.valor, updated_at = excluded.updated_at')
      .bind(gid, chave, JSON.stringify(merged), agora)
      .run();
    return respostaJson({ ok: true, gabinete: gid, chave, valor: merged, updatedAt: agora }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_guardar', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'PUT') return onRequestPut(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
