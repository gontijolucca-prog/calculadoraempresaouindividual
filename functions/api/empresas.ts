/**
 * /api/empresas — carteira de clientes (empresas) por gabinete em D1.
 *
 *   GET  /api/empresas?gabinete=<gid>
 *     → { ok:true, list: EmpresaRecord[], updatedAt } montado dos chunks
 *       (`empresa_snapshots` + `empresa_chunks`); sem snapshot → lista vazia,
 *       updatedAt 0. Chunks lidos por idx ascendente; saftXml nunca vem daqui.
 *
 *   POST /api/empresas  { gabineteId, list, stamp? }
 *     → { ok:true, updatedAt, chunks, seq }
 *     Valida membro (`gabIsUser`, conta técnica restrita ao claim), limite
 *     5000 empresas, remove `saftXml` (igual a `stripSaftXmlForCloud` do
 *     cliente), divide em chunks de 20 (cada chunk ≤ 1 900 000 chars) e num
 *     único `db.batch` atómico: apaga os chunks antigos, insere os novos,
 *     upsert de `empresa_snapshots` (seq = último change_log do gabinete),
 *     insere `change_log` (`col='empresas'`, `doc_id=gabineteId`, `op='set'`).
 *     `stamp` omitido → agora. LWW pelo `stamp` como no cliente.
 *
 * Formatos compatíveis com src/lib/empresas.ts (`loadEmpresasFromFirestore` /
 * `saveEmpresasToFirestore`). Rate limit: 60/min leitura, 30/min escrita por uid.
 */
import { autenticarBearer } from '../_idToken';
import type { TokenVerificado } from '../_idToken';
import { gabIsUser } from '../_acessoD1';
import { dbDados, ehObjetoPlano, d1Batch, parseJson, timestampValido } from '../_d1';
import type { D1Like, D1Stmt } from '../_d1';
import {
  type PagesFunction, ErroHttp, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, origemEscritaOk, criarLimitador, lerCorpoJson,
  contaTecnicaAutorizada, contaTecnicaPodeGabinete, metaParaAcesso, idGabineteValido,
} from '../_apiF3';

const METODOS = 'GET, POST, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'OPTIONS'];
const LIMITE_LEITURA = 60;
const LIMITE_ESCRITA = 30;
export const CHUNK_SIZE_EMPRESAS = 20;
export const MAX_EMPRESAS = 5000;
/** Limite em bytes UTF-8 do JSON de cada chunk (abaixo do máximo de parâmetro do D1). */
export const LIMITE_CHUNK_BYTES = 1_900_000;
export const MAX_BODY_EMPRESAS = 12_000_000;

export type EmpresaCloud = Record<string, unknown>;

const rate = criarLimitador();

/** Cópia pura do `stripSaftXmlForCloud` do cliente: nunca envia `saftXml` (se truthy). */
export function stripSaftXmlForCloud(list: readonly EmpresaCloud[]): EmpresaCloud[] {
  return list.map((e) => {
    if (!e.saftXml) return e;
    const { saftXml: _omit, ...rest } = e;
    return rest;
  });
}

export function dividirEmChunks<T>(lista: readonly T[], tamanho = CHUNK_SIZE_EMPRESAS): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < lista.length; i += tamanho) out.push(lista.slice(i, i + tamanho));
  return out;
}

async function metaMembro(db: D1Like, user: TokenVerificado, gidRaw: unknown): Promise<string> {
  const gid = typeof gidRaw === 'string' ? gidRaw.trim() : '';
  if (!idGabineteValido(gid)) throw new ErroHttp(400, 'validacao');
  if (!contaTecnicaPodeGabinete(user, gid)) throw new ErroHttp(403, 'sem_permissao');
  const meta = await metaParaAcesso(db, gid, user.uid);
  if (!meta || !gabIsUser(meta, user.uid)) throw new ErroHttp(403, 'sem_permissao');
  return gid;
}

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`get:${user.uid}`, LIMITE_LEITURA)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const url = new URL(request.url);
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    const gid = await metaMembro(db, user, url.searchParams.get('gabinete') ?? url.searchParams.get('gabineteId'));
    const snap = await db
      .prepare('SELECT updated_at, chunks FROM empresa_snapshots WHERE gabinete_id = ?')
      .bind(gid)
      .first<{ updated_at?: number; chunks?: number }>();
    if (!snap) return respostaJson({ ok: true, list: [], updatedAt: 0 }, 200, origin, METODOS);
    const rows = await db
      .prepare('SELECT idx, list_json, updated_at FROM empresa_chunks WHERE gabinete_id = ? ORDER BY idx ASC')
      .bind(gid)
      .all<{ idx: number; list_json: string; updated_at: number }>();
    const list: unknown[] = [];
    for (const r of rows.results || []) {
      const parte = parseJson<unknown>(r.list_json, []);
      if (Array.isArray(parte)) list.push(...parte);
    }
    return respostaJson({ ok: true, list, updatedAt: Number(snap.updated_at) || 0 }, 200, origin, METODOS);
  } catch (e) {
    if (e instanceof ErroHttp) return respostaErro(e.codigo, e.status, origin, METODOS);
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemEscritaOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`post:${user.uid}`, LIMITE_ESCRITA)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const corpo = await lerCorpoJson(request, MAX_BODY_EMPRESAS);
  if (!corpo.ok) return respostaErro(corpo.erro, corpo.status, origin, METODOS);
  const body = corpo.body;
  try {
    const gidRaw = typeof body.gabineteId === 'string' ? body.gabineteId : body.gabinete;
    const gid = typeof gidRaw === 'string' ? gidRaw.trim() : '';
    if (!idGabineteValido(gid)) throw new ErroHttp(400, 'validacao');
    if (!Array.isArray(body.list)) throw new ErroHttp(400, 'validacao');
    if (body.list.length > MAX_EMPRESAS) throw new ErroHttp(400, 'validacao');
    const lista: EmpresaCloud[] = [];
    for (const item of body.list) {
      if (!ehObjetoPlano(item)) throw new ErroHttp(400, 'validacao');
      lista.push(item);
    }
    if (lista.length > 0) {
      const primeira = lista[0];
      if (!('nome' in primeira) && !('nif' in primeira) && !('profile' in primeira)) throw new ErroHttp(400, 'validacao');
    }
    let stamp: number;
    if (body.stamp === undefined || body.stamp === null) stamp = Date.now();
    else if (timestampValido(body.stamp)) stamp = Math.trunc(body.stamp);
    else throw new ErroHttp(400, 'validacao');

    // Um único batch atómico: se o lote falhar a meio, nada muda.
    const cloudList = stripSaftXmlForCloud(lista);
    const chunks = dividirEmChunks(cloudList, CHUNK_SIZE_EMPRESAS);
    const enc = new TextEncoder();
    const chunksJson: string[] = [];
    for (const c of chunks) {
      const json = JSON.stringify(c);
      if (json.length > LIMITE_CHUNK_BYTES || enc.encode(json).length > LIMITE_CHUNK_BYTES) {
        throw new ErroHttp(400, 'validacao');
      }
      chunksJson.push(json);
    }

    const db = dbDados(env);
    if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
    if (!(await contaTecnicaAutorizada(db, user))) return respostaErro('sem_permissao', 403, origin, METODOS);
    await metaMembro(db, user, gid);

    const stmts: D1Stmt[] = [db.prepare('DELETE FROM empresa_chunks WHERE gabinete_id = ?').bind(gid)];
    for (let i = 0; i < chunksJson.length; i++) {
      stmts.push(db.prepare('INSERT INTO empresa_chunks (gabinete_id, idx, list_json, updated_at) VALUES (?, ?, ?, ?)').bind(gid, i, chunksJson[i], stamp));
    }
    stmts.push(
      db.prepare("INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?, 'empresas', ?, 'set', ?)")
        .bind(gid, gid, stamp),
    );
    stmts.push(
      db.prepare('INSERT INTO empresa_snapshots (gabinete_id, updated_at, chunks, seq) VALUES (?, ?, ?, (SELECT COALESCE(MAX(seq), 0) FROM change_log WHERE gabinete_id = ?)) ON CONFLICT(gabinete_id) DO UPDATE SET updated_at = excluded.updated_at, chunks = excluded.chunks, seq = excluded.seq')
        .bind(gid, stamp, chunksJson.length, gid),
    );
    await d1Batch(db, stmts);
    const seqRow = await db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM change_log').first<{ seq?: number }>();
    return respostaJson({ ok: true, updatedAt: stamp, chunks: chunksJson.length, seq: Number(seqRow?.seq) || 0 }, 200, origin, METODOS);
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
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
