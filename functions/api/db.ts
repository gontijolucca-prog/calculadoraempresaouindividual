/**
 * /api/db — dados operacionais dos gabinetes em Cloudflare D1 (binding DATA_DB).
 *
 *   GET  /api/db/snapshot?gabinete=<gid>&desde=<seq>&limit=<1..500>&cursor=<opaco>
 *        Sem `desde`: snapshot completo paginado (só coleções permitidas ao uid;
 *        nunca contabilidade nem empresas). Com `desde=N`: feed `change_log`
 *        seq > N do gabinete, filtrado por permissão, com op:'delete'.
 *        Devolve { seq, docs:[{col,id,data,updatedAt,op}], hasMore, cursor?, reset? }.
 *
 *   POST /api/db/ops   { gabineteId, ops:[{kind:'set'|'delete', col, id, data?}] }
 *        Máx 50 ops / 2 MB. Valida cada op com _acessoD1 e executa num
 *        `db.batch` atómico (gab_docs + change_log via changes()>0).
 *        Devolve { ok:true, seq, resultados:[{col,id,status}] }.
 *        Erros permanentes: 403 {erro:'sem_permissao'} / 400 {erro:'validacao'}.
 *
 * Autenticação: Firebase ID token verificado localmente (_idToken.ts).
 * O uid vem SEMPRE do token; gabineteId do corpo só autoriza após podeLer/Escrever.
 */
import { ALLOWED_ORIGINS, corsHeaders, origemPermitida } from '../_equipaAccess';
import { autenticarBearer } from '../_idToken';
import type { TokenVerificado } from '../_idToken';
import {
  dbDados, parseJson, ehObjetoPlano, numeroFinito, d1Batch,
  MAX_OPS_LOTE, MAX_BODY_OPS, LIMITE_PAGINA_PADRAO,
} from '../_d1';
import type { D1Like, D1Stmt } from '../_d1';
import {
  carregarGabinete, metaLegadoDono, gabIsUser, podeLer, podeEscrever, podeApagar,
  colApiValida, idDocValido, isValidGabineteDoc, COLECOES_API, ID_DOC_RE,
} from '../_acessoD1';
import type { GabineteMeta } from '../_acessoD1';

type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

interface DocSnapshot {
  col: string;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  op: 'set' | 'delete';
}

const LIMITE_RATE_GET = 120; // por uid/min
const LIMITE_RATE_POST = 300; // por uid/min

function cabecalhos(origin: string | null): Record<string, string> {
  const permitido = !origin || ALLOWED_ORIGINS.includes(origin) || origemPermitida(origin, null);
  return {
    ...corsHeaders(permitido ? origin : null),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  };
}

function respostaJson(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhos(origin) },
  });
}

// Rate-limit best-effort por isolate (como em feedback.ts); Rate Limiting rules na Cloudflare é a camada durável.
const janelas = new Map<string, number[]>();
function limitado(chave: string, max: number): boolean {
  const agora = Date.now();
  const recentes = (janelas.get(chave) || []).filter((t) => agora - t < 60_000);
  recentes.push(agora);
  janelas.set(chave, recentes);
  if (janelas.size > 5000) janelas.clear();
  return recentes.length > max;
}

async function metaParaAcesso(db: D1Like, gid: string, uid: string): Promise<GabineteMeta | null> {
  const meta = await carregarGabinete(db, gid);
  if (meta) return meta;
  if (gid !== 'shared' && gid === uid && ID_DOC_RE.test(gid)) return metaLegadoDono(gid, uid);
  return null;
}

async function lerSeqAtual(db: D1Like): Promise<number> {
  const r = await db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM change_log').first<{ seq?: number }>();
  return Number(r?.seq) || 0;
}

function codificarCursor(c: { c: string; i: string }): string {
  return btoa(JSON.stringify(c)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function descodificarCursor(raw: string): { c: string; i: string } | null {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    if (!parsed || typeof parsed.c !== 'string' || typeof parsed.i !== 'string') return null;
    return { c: parsed.c, i: parsed.i };
  } catch {
    return null;
  }
}

/** Snapshot completo paginado por (col, id) — só coleções que o uid pode ler. */
async function snapshotCompleto(
  db: D1Like,
  meta: GabineteMeta,
  uid: string,
  limit: number,
  cursor: { c: string; i: string } | null,
): Promise<{ erro: 'cursor' } | { seq: number; docs: DocSnapshot[]; hasMore: boolean; cursor: string | null }> {
  const cols = COLECOES_API.filter((c) => podeLer(meta, uid, c));
  // seq lido ANTES dos docs: alterações posteriores entram no delta desde=seq.
  const seq = await lerSeqAtual(db);
  if (!cols.length) return { seq, docs: [], hasMore: false, cursor: null };
  const placeholders = cols.map(() => '?').join(',');
  let sql = `SELECT col, id, data, updated_at FROM gab_docs WHERE gabinete_id = ? AND col IN (${placeholders})`;
  const params: unknown[] = [meta.id, ...cols];
  if (cursor) {
    sql += ' AND (col > ? OR (col = ? AND id > ?))';
    params.push(cursor.c, cursor.c, cursor.i);
  }
  sql += ' ORDER BY col, id LIMIT ?';
  params.push(limit + 1);
  const res = await db.prepare(sql).bind(...params).all<{ col: string; id: string; data: string; updated_at: number }>();
  const rows = res.results || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const docs: DocSnapshot[] = page.map((r) => ({
    col: String(r.col),
    id: String(r.id),
    data: parseJson<Record<string, unknown>>(r.data, {}),
    updatedAt: Number(r.updated_at) || 0,
    op: 'set' as const,
  }));
  const ultima = page[page.length - 1];
  const nextCursor = hasMore && ultima ? codificarCursor({ c: String(ultima.col), i: String(ultima.id) }) : null;
  return { seq, docs, hasMore, cursor: nextCursor };
}

/** Feed incremental pelos changes do gabinete, filtrado por permissão. */
async function snapshotDelta(
  db: D1Like,
  meta: GabineteMeta,
  uid: string,
  desde: number,
  limit: number,
): Promise<{ seq: number; docs: DocSnapshot[]; hasMore: boolean; reset?: boolean }> {
  const piso = await db.prepare('SELECT value FROM meta WHERE key = ?').bind('sync_floor').first<{ value?: string }>();
  if (piso?.value !== undefined && piso?.value !== null && Number.isFinite(Number(piso.value)) && desde < Number(piso.value)) {
    return { seq: await lerSeqAtual(db), docs: [], hasMore: false, reset: true };
  }
  const res = await db
    .prepare('SELECT seq, col, doc_id, op, updated_at FROM change_log WHERE gabinete_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
    .bind(meta.id, desde, limit + 1)
    .all<{ seq: number; col: string; doc_id: string; op: string; updated_at: number }>();
  const rows = res.results || [];
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  if (!page.length) return { seq: desde, docs: [], hasMore: false };
  const ultimoSeq = Number(page[page.length - 1].seq) || desde;
  // Linha bootstrap (importação/restauro) obriga o cliente a recarregar o snapshot completo.
  if (page.some((r) => String(r.col) === 'bootstrap')) {
    return { seq: ultimoSeq, docs: [], hasMore, reset: true };
  }
  const docs: DocSnapshot[] = [];
  for (const r of page) {
    const col = String(r.col);
    const id = String(r.doc_id);
    if (!podeLer(meta, uid, col)) continue; // ex.: cofre para estagiária; empresas/contabilidade vivem noutros endpoints
    if (String(r.op) === 'delete') {
      docs.push({ col, id, data: null, updatedAt: Number(r.updated_at) || 0, op: 'delete' });
      continue;
    }
    if (String(r.op) !== 'set') continue;
    const d = await db
      .prepare('SELECT data, updated_at FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?')
      .bind(meta.id, col, id)
      .first<{ data: string; updated_at: number }>();
    if (!d) continue;
    docs.push({ col, id, data: parseJson<Record<string, unknown>>(d.data, {}), updatedAt: Number(d.updated_at) || 0, op: 'set' });
  }
  return { seq: ultimoSeq, docs, hasMore };
}

export const onRequestOptions: PagesFunction = async ({ request }) => {
  const origin = request.headers.get('Origin');
  return new Response(null, { status: 204, headers: cabecalhos(origin) });
};

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (origin && !origemPermitida(origin, request.headers.get('Referer'))) {
    return respostaJson({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const user: TokenVerificado | null = await autenticarBearer(request, env);
  if (!user) return respostaJson({ erro: 'nao_autenticado' }, 401, origin);
  if (limitado(`get:${user.uid}`, LIMITE_RATE_GET)) return respostaJson({ erro: 'demasiados_pedidos' }, 429, origin);

  const url = new URL(request.url);
  const gid = String(url.searchParams.get('gabinete') || '').trim();
  if (!gid || gid === 'shared' || !ID_DOC_RE.test(gid)) return respostaJson({ erro: 'validacao' }, 400, origin);
  const desdeRaw = url.searchParams.get('desde');
  let desde: number | null = null;
  if (desdeRaw !== null && desdeRaw !== '') {
    if (!/^\d{1,15}$/.test(desdeRaw)) return respostaJson({ erro: 'validacao' }, 400, origin);
    desde = Number(desdeRaw);
  }
  const limitRaw = url.searchParams.get('limit');
  let limit = LIMITE_PAGINA_PADRAO;
  if (limitRaw !== null && limitRaw !== '') {
    if (!/^\d{1,4}$/.test(limitRaw)) return respostaJson({ erro: 'validacao' }, 400, origin);
    const n = Number(limitRaw);
    if (n < 1) return respostaJson({ erro: 'validacao' }, 400, origin);
    limit = Math.min(n, LIMITE_PAGINA_PADRAO);
  }
  let cursor: { c: string; i: string } | null = null;
  const cursorRaw = url.searchParams.get('cursor');
  if (cursorRaw && desde === null) {
    if (cursorRaw.length > 400) return respostaJson({ erro: 'validacao' }, 400, origin);
    cursor = descodificarCursor(cursorRaw);
    if (!cursor) return respostaJson({ erro: 'validacao' }, 400, origin);
  }

  const db = dbDados(env);
  if (!db) return respostaJson({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin);
    if (desde !== null) {
      const r = await snapshotDelta(db, meta, user.uid, desde, limit);
      return respostaJson(r, 200, origin);
    }
    const r = await snapshotCompleto(db, meta, user.uid, limit, cursor);
    if ('erro' in r) return respostaJson({ erro: 'validacao' }, 400, origin);
    return respostaJson(r, 200, origin);
  } catch {
    return respostaJson({ erro: 'falha_ao_ler' }, 500, origin);
  }
};

interface OpNormalizada {
  kind: 'set' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
  updatedAt: number;
}

export const onRequestPost: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'))) {
    return respostaJson({ erro: 'origem_nao_autorizada' }, 403, origin);
  }
  const user: TokenVerificado | null = await autenticarBearer(request, env);
  if (!user) return respostaJson({ erro: 'nao_autenticado' }, 401, origin);
  if (limitado(`post:${user.uid}`, LIMITE_RATE_POST)) return respostaJson({ erro: 'demasiados_pedidos' }, 429, origin);

  const texto = await request.text();
  if (texto.length > MAX_BODY_OPS) return respostaJson({ erro: 'pedido_demasiado_grande' }, 413, origin);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(texto);
    if (!ehObjetoPlano(parsed)) return respostaJson({ erro: 'validacao' }, 400, origin);
    body = parsed;
  } catch {
    return respostaJson({ erro: 'validacao' }, 400, origin);
  }
  const gid = typeof body.gabineteId === 'string' ? body.gabineteId.trim() : '';
  if (!gid || gid === 'shared' || !ID_DOC_RE.test(gid)) return respostaJson({ erro: 'validacao' }, 400, origin);
  const ops = body.ops;
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPS_LOTE) {
    return respostaJson({ erro: 'validacao' }, 400, origin);
  }

  const db = dbDados(env);
  if (!db) return respostaJson({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin);

    const normalizadas: OpNormalizada[] = [];
    for (const opRaw of ops) {
      if (!ehObjetoPlano(opRaw)) return respostaJson({ erro: 'validacao' }, 400, origin);
      const kind = opRaw.kind;
      const col = opRaw.col;
      const id = opRaw.id;
      if (kind !== 'set' && kind !== 'delete') return respostaJson({ erro: 'validacao' }, 400, origin);
      if (!colApiValida(col) || !idDocValido(id)) return respostaJson({ erro: 'validacao' }, 400, origin);
      if (kind === 'set') {
        const data = opRaw.data;
        if (!ehObjetoPlano(data)) return respostaJson({ erro: 'validacao' }, 400, origin);
        if (!isValidGabineteDoc(data, col)) return respostaJson({ erro: 'validacao' }, 400, origin);
        const atualRow = await db
          .prepare('SELECT data FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?')
          .bind(gid, col, id)
          .first<{ data: string }>();
        const antes = atualRow ? parseJson<Record<string, unknown> | null>(atualRow.data, {}) : null;
        if (!podeEscrever(meta, user.uid, col, antes, data)) {
          return respostaJson({ erro: 'sem_permissao' }, 403, origin);
        }
        const updatedAt = numeroFinito(data._updatedAt) ?? numeroFinito(data.updatedAt) ?? Date.now();
        normalizadas.push({ kind: 'set', col, id, data, updatedAt });
      } else {
        if (!podeApagar(meta, user.uid, col)) return respostaJson({ erro: 'sem_permissao' }, 403, origin);
        normalizadas.push({ kind: 'delete', col, id, updatedAt: Date.now() });
      }
    }

    const stmts: D1Stmt[] = [];
    for (const op of normalizadas) {
      if (op.kind === 'set') {
        stmts.push(
          db
            .prepare(
              'INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ' +
              'ON CONFLICT(gabinete_id, col, id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at, updated_by=excluded.updated_by ' +
              'WHERE excluded.updated_at >= gab_docs.updated_at',
            )
            .bind(gid, op.col, op.id, JSON.stringify(op.data), op.updatedAt, user.uid),
        );
        stmts.push(
          db
            .prepare("INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, ?, ?, 'set', ? WHERE changes() > 0")
            .bind(gid, op.col, op.id, op.updatedAt),
        );
      } else {
        stmts.push(db.prepare('DELETE FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?').bind(gid, op.col, op.id));
        stmts.push(
          db
            .prepare("INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, ?, ?, 'delete', ? WHERE changes() > 0")
            .bind(gid, op.col, op.id, op.updatedAt),
        );
      }
    }
    const resBatch = await d1Batch(db, stmts);
    const resultados = normalizadas.map((op, i) => {
      const changes = Number(resBatch[i * 2]?.meta?.changes ?? 0);
      return {
        col: op.col,
        id: op.id,
        status: op.kind === 'set' ? (changes > 0 ? 'ok' : 'obsoleto') : (changes > 0 ? 'ok' : 'sem_alteracao'),
      };
    });
    const seqRow = await db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM change_log WHERE gabinete_id = ?').bind(gid).first<{ seq?: number }>();
    return respostaJson({ ok: true, seq: Number(seqRow?.seq) || 0, resultados }, 200, origin);
  } catch {
    return respostaJson({ erro: 'falha_ao_guardar' }, 500, origin);
  }
};
