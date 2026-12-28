/**
 * Núcleo dos endpoints de dados dos gabinetes em Cloudflare D1 (binding DATA_DB).
 * Rotas reais (Cloudflare Pages Functions):
 *   GET  /api/db/snapshot  → functions/api/db/snapshot.ts
 *   POST /api/db/ops       → functions/api/db/ops.ts
 *   /api/db ou /api/db/<outra> → 404 (não existe ficheiro de rota); método errado → 405.
 *
 * Snapshot: sem `desde` devolve o snapshot completo paginado por (col, id) das
 * coleções permitidas (nunca contabilidade nem empresas), com `seq` global lido
 * UMA vez na 1.ª página e transportado no cursor opaco; com `desde=N` devolve o
 * feed `change_log` seq > N do gabinete, filtrado por permissão, com op:'delete'.
 * Página limitada por `limit` (1..500) E por MAX_BYTES_PAGINA_SNAPSHOT.
 * Resposta: { seq, docs:[{col,id,data,updatedAt,op}], hasMore, cursor?, reset? }.
 *
 * Ops: { gabineteId, ops:[{kind:'set'|'delete', col, id, data?}] } (máx. 50 ops / 2 MB).
 * Executa num `db.batch` atómico (upsert condicional por updated_at + change_log
 * via changes()>0). O `seq` devolvido é sempre o cursor GLOBAL (MAX(seq) de
 * change_log), o mesmo tipo de cursor do GET, e nunca recua.
 *
 * Contrato de erros: validação (400) e permissão (403) são all-or-nothing —
 * qualquer op inválida/sem permissão rejeita o lote inteiro e nada é gravado;
 * o cliente deve retirar essas ops da outbox. Erros internos (500/503) não
 * garantem escrita; reenviar é seguro (upserts idempotentes). A verificação de
 * lixeira é reavaliada dentro do próprio UPDATE (condição SQL atómica); se uma
 * alteração concorrente a bloquear, essa op não é escrita e a resposta é
 * 403 { erro:'sem_permissao', conflito:true, resultados } (as restantes ops do
 * lote podem já ter sido aplicadas).
 *
 * Autenticação: Firebase ID token verificado localmente (_idToken.ts). Contas
 * técnicas (`employeeOnly:true`) exigem `employee_profiles` com status 'active'
 * e credentialId/gabineteId iguais aos claims — revogação vale no pedido seguinte.
 * O uid vem SEMPRE do token; gabineteId do corpo só autoriza após podeLer/Escrever.
 *
 * Rate limit best-effort por isolate (por uid e por IP); as Rate Limiting rules
 * da Cloudflare são a camada durável.
 */
import { corsHeaders, origemPermitida } from './_equipaAccess';
import { autenticarBearer, claimsTecnicos } from './_idToken';
import type { TokenVerificado } from './_idToken';
import {
  dbDados, parseJson, ehObjetoPlano, d1Batch, updatedAtDoDoc,
  MAX_OPS_LOTE, MAX_BODY_OPS, LIMITE_PAGINA_PADRAO, MAX_BYTES_PAGINA_SNAPSHOT,
} from './_d1';
import type { D1Like, D1Stmt } from './_d1';
import {
  carregarGabinete, metaLegadoDono, gabIsUser, podeLer, podeEscrever, podeApagar,
  podeLixeira, isColRestrita, isLixeiraChange, podeEditarCol,
  colApiValida, idDocValido, isValidGabineteDoc, COLECOES_API, ID_DOC_RE,
} from './_acessoD1';
import type { GabineteMeta } from './_acessoD1';

export type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

interface DocSnapshot {
  col: string;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  op: 'set' | 'delete';
}

export const LIMITES_RATE = {
  getUid: 120, // por uid/min
  getIp: 600, // por IP/min
  postUid: 300, // por uid/min
  postIp: 600, // por IP/min
} as const;

type Env = Record<string, unknown>;

function cabecalhos(origin: string | null, env?: Env): Record<string, string> {
  const permitido = !origin || origemPermitida(origin, null, env);
  return {
    ...corsHeaders(permitido ? origin : null, env),
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Cache-Control': 'no-store',
  };
}

function respostaJson(body: unknown, status: number, origin: string | null, env?: Env, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhos(origin, env), ...extra },
  });
}

/** 405 com `Allow` — usado pelas rotas quando o método não é o da rota. */
export function respostaMetodoNaoPermitido(permitidos: string[], origin: string | null, env?: Env): Response {
  return respostaJson({ erro: 'metodo_nao_permitido' }, 405, origin, env, { Allow: permitidos.join(', ') });
}

export function tratarOptions(request: Request, env?: Env): Response {
  const origin = request.headers.get('Origin');
  return new Response(null, { status: 204, headers: cabecalhos(origin, env) });
}

// Rate-limit best-effort por isolate (como em feedback.ts).
const janelas = new Map<string, number[]>();
function limitado(chave: string, max: number): boolean {
  const agora = Date.now();
  const recentes = (janelas.get(chave) || []).filter((t) => agora - t < 60_000);
  recentes.push(agora);
  janelas.set(chave, recentes);
  if (janelas.size > 5000) janelas.clear();
  return recentes.length > max;
}

/** Só para testes: limpa as janelas de rate limit em memória. */
export function limparRateLimit(): void {
  janelas.clear();
}

function ipDoPedido(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || 'local';
}

async function metaParaAcesso(db: D1Like, gid: string, uid: string): Promise<GabineteMeta | null> {
  const meta = await carregarGabinete(db, gid);
  if (meta) return meta;
  if (gid !== 'shared' && gid === uid && ID_DOC_RE.test(gid)) return metaLegadoDono(gid, uid);
  return null;
}

/** Cursor global de sincronização: MAX(seq) de toda a change_log. */
async function lerSeqAtual(db: D1Like): Promise<number> {
  const r = await db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM change_log').first<{ seq?: number }>();
  return Number(r?.seq) || 0;
}

interface CursorSnapshot {
  c: string;
  i: string;
  s: number;
}

function codificarCursor(c: CursorSnapshot): string {
  return btoa(JSON.stringify(c)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function descodificarCursor(raw: string): CursorSnapshot | null {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)));
    if (!parsed || typeof parsed.c !== 'string' || typeof parsed.i !== 'string') return null;
    if (typeof parsed.s !== 'number' || !Number.isSafeInteger(parsed.s) || parsed.s < 0) return null;
    return { c: parsed.c, i: parsed.i, s: parsed.s };
  } catch {
    return null;
  }
}

function tamanhoAproximado(r: { col: unknown; id: unknown; data: unknown }): number {
  return String(r.data ?? '').length + String(r.col ?? '').length + String(r.id ?? '').length + 64;
}

/**
 * Snapshot completo paginado por (col, id) — só coleções que o uid pode ler.
 * O `seq` é lido UMA vez (1.ª página) e repetido nas páginas seguintes através
 * do cursor: alterações feitas durante a paginação entram no delta `desde=seq`.
 * A página é limitada por `limit` e por MAX_BYTES_PAGINA_SNAPSHOT (inclui sempre
 * pelo menos 1 documento para garantir progresso).
 */
async function snapshotCompleto(
  db: D1Like,
  meta: GabineteMeta,
  uid: string,
  limit: number,
  cursor: CursorSnapshot | null,
): Promise<{ seq: number; docs: DocSnapshot[]; hasMore: boolean; cursor: string | null }> {
  const cols = COLECOES_API.filter((c) => podeLer(meta, uid, c));
  // 1.ª página: seq lido ANTES dos docs. Páginas seguintes: o mesmo seq do cursor.
  const seq = cursor ? cursor.s : await lerSeqAtual(db);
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
  const page: typeof rows = [];
  let bytes = 0;
  let truncada = false;
  for (const r of rows) {
    if (page.length >= limit) { truncada = true; break; }
    const t = tamanhoAproximado(r);
    if (page.length > 0 && bytes + t > MAX_BYTES_PAGINA_SNAPSHOT) { truncada = true; break; }
    page.push(r);
    bytes += t;
  }
  const hasMore = truncada || rows.length > page.length;
  const docs: DocSnapshot[] = page.map((r) => ({
    col: String(r.col),
    id: String(r.id),
    data: parseJson<Record<string, unknown>>(r.data, {}),
    updatedAt: Number(r.updated_at) || 0,
    op: 'set' as const,
  }));
  const ultima = page[page.length - 1];
  const nextCursor = hasMore && ultima ? codificarCursor({ c: String(ultima.col), i: String(ultima.id), s: seq }) : null;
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
    // Cursor nunca recua: devolve pelo menos o piso e o seq global atual.
    return { seq: Math.max(desde, Number(piso.value), await lerSeqAtual(db)), docs: [], hasMore: false, reset: true };
  }
  const res = await db
    .prepare('SELECT seq, col, doc_id, op, updated_at FROM change_log WHERE gabinete_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
    .bind(meta.id, desde, limit + 1)
    .all<{ seq: number; col: string; doc_id: string; op: string; updated_at: number }>();
  const rows = res.results || [];
  if (!rows.length) return { seq: desde, docs: [], hasMore: false };

  const docs: DocSnapshot[] = [];
  let bytes = 0;
  let ultimoSeq = desde;
  let consumidos = 0;
  let parouPorBytes = false;
  for (const r of rows) {
    if (consumidos >= limit) break;
    const seqLinha = Math.max(desde, Number(r.seq) || desde);
    const col = String(r.col);
    if (col === 'bootstrap') {
      // Linha bootstrap (importação/restauro) obriga o cliente a recarregar o snapshot completo.
      return { seq: seqLinha, docs: [], hasMore: rows.length > consumidos + 1, reset: true };
    }
    if (!podeLer(meta, uid, col)) {
      // Linha não visível para este uid (ex.: cofre para estagiária): avança o cursor sem expor nada.
      ultimoSeq = seqLinha;
      consumidos++;
      continue;
    }
    const id = String(r.doc_id);
    if (String(r.op) === 'delete') {
      docs.push({ col, id, data: null, updatedAt: Number(r.updated_at) || 0, op: 'delete' });
      ultimoSeq = seqLinha;
      consumidos++;
      continue;
    }
    if (String(r.op) !== 'set') {
      ultimoSeq = seqLinha;
      consumidos++;
      continue;
    }
    const d = await db
      .prepare('SELECT data, updated_at FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?')
      .bind(meta.id, col, id)
      .first<{ data: string; updated_at: number }>();
    if (!d) {
      ultimoSeq = seqLinha;
      consumidos++;
      continue;
    }
    const t = tamanhoAproximado({ col, id, data: d.data });
    if (docs.length > 0 && bytes + t > MAX_BYTES_PAGINA_SNAPSHOT) {
      parouPorBytes = true;
      break; // esta linha e as seguintes ficam para o próximo poll (seq não avança)
    }
    docs.push({ col, id, data: parseJson<Record<string, unknown>>(d.data, {}), updatedAt: Number(d.updated_at) || 0, op: 'set' });
    bytes += t;
    ultimoSeq = seqLinha;
    consumidos++;
  }
  const hasMore = parouPorBytes || rows.length > consumidos;
  return { seq: Math.max(desde, ultimoSeq), docs, hasMore };
}

/** Conta técnica: o perfil na D1 tem de estar ativo e bater certo com os claims do token. */
async function contaTecnicaAutorizada(db: D1Like, user: TokenVerificado): Promise<boolean> {
  const claims = claimsTecnicos(user);
  if (!claims.employeeOnly) return true;
  if (!claims.credentialId || !claims.gabineteId) return false;
  const perfil = await db
    .prepare('SELECT uid, credential_id, gabinete_id, status FROM employee_profiles WHERE uid = ?')
    .bind(user.uid)
    .first<{ uid?: string; credential_id?: string | null; gabinete_id?: string | null; status?: string | null }>();
  if (!perfil) return false;
  return String(perfil.status || '') === 'active'
    && String(perfil.credential_id || '') === claims.credentialId
    && String(perfil.gabinete_id || '') === claims.gabineteId
    && String(perfil.uid || '') === user.uid;
}

/** Conta técnica só pode aceder ao gabinete indicado no claim (o do seu perfil). */
function contaTecnicaPodeGabinete(user: TokenVerificado, gid: string): boolean {
  const claims = claimsTecnicos(user);
  if (!claims.employeeOnly) return true;
  return claims.gabineteId === gid;
}

// ── GET /api/db/snapshot ────────────────────────────────────────────────────

export const tratarSnapshot: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (origin && !origemPermitida(origin, request.headers.get('Referer'), env)) {
    return respostaJson({ erro: 'origem_nao_autorizada' }, 403, origin, env);
  }
  const user: TokenVerificado | null = await autenticarBearer(request, env);
  if (!user) return respostaJson({ erro: 'nao_autenticado' }, 401, origin, env);
  const ip = ipDoPedido(request);
  if (limitado(`get:${user.uid}`, LIMITES_RATE.getUid) || limitado(`get-ip:${ip}`, LIMITES_RATE.getIp)) {
    return respostaJson({ erro: 'demasiados_pedidos' }, 429, origin, env);
  }

  const url = new URL(request.url);
  const gid = String(url.searchParams.get('gabinete') || '').trim();
  if (!gid || gid === 'shared' || !ID_DOC_RE.test(gid)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
  const desdeRaw = url.searchParams.get('desde');
  let desde: number | null = null;
  if (desdeRaw !== null && desdeRaw !== '') {
    if (!/^\d{1,15}$/.test(desdeRaw)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    desde = Number(desdeRaw);
  }
  const limitRaw = url.searchParams.get('limit');
  let limit = LIMITE_PAGINA_PADRAO;
  if (limitRaw !== null && limitRaw !== '') {
    if (!/^\d{1,4}$/.test(limitRaw)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    const n = Number(limitRaw);
    if (n < 1) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    limit = Math.min(n, LIMITE_PAGINA_PADRAO);
  }
  let cursor: CursorSnapshot | null = null;
  const cursorRaw = url.searchParams.get('cursor');
  if (cursorRaw && desde === null) {
    if (cursorRaw.length > 400) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    cursor = descodificarCursor(cursorRaw);
    if (!cursor) return respostaJson({ erro: 'validacao' }, 400, origin, env);
  }

  const db = dbDados(env);
  if (!db) return respostaJson({ erro: 'servico_indisponivel' }, 503, origin, env);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
    if (!contaTecnicaPodeGabinete(user, gid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
    if (desde !== null) {
      const r = await snapshotDelta(db, meta, user.uid, desde, limit);
      return respostaJson(r, 200, origin, env);
    }
    const r = await snapshotCompleto(db, meta, user.uid, limit, cursor);
    return respostaJson(r, 200, origin, env);
  } catch {
    return respostaJson({ erro: 'falha_ao_ler' }, 500, origin, env);
  }
};

// ── POST /api/db/ops ────────────────────────────────────────────────────────

interface OpNormalizada {
  kind: 'set' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
  updatedAt: number;
  /** Condição atómica de lixeira no UPDATE (utilizador sem podeLixeira a restaurar). */
  guardaLixeira: boolean;
}

/** Condição SQL (avaliada sobre a linha viva no momento do UPDATE) que impede restauros por quem não pode. */
export const GUARDA_LIXEIRA_SQL = "COALESCE(CAST(json_extract(gab_docs.data, '$.deletedAt') AS REAL), 0) <= 0";

export const tratarOps: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemPermitida(origin, request.headers.get('Referer'), env)) {
    return respostaJson({ erro: 'origem_nao_autorizada' }, 403, origin, env);
  }
  const user: TokenVerificado | null = await autenticarBearer(request, env);
  if (!user) return respostaJson({ erro: 'nao_autenticado' }, 401, origin, env);
  const ip = ipDoPedido(request);
  if (limitado(`post:${user.uid}`, LIMITES_RATE.postUid) || limitado(`post-ip:${ip}`, LIMITES_RATE.postIp)) {
    return respostaJson({ erro: 'demasiados_pedidos' }, 429, origin, env);
  }

  const texto = await request.text();
  if (texto.length > MAX_BODY_OPS) return respostaJson({ erro: 'pedido_demasiado_grande' }, 413, origin, env);
  let body: Record<string, unknown>;
  try {
    const parsed = JSON.parse(texto);
    if (!ehObjetoPlano(parsed)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    body = parsed;
  } catch {
    return respostaJson({ erro: 'validacao' }, 400, origin, env);
  }
  const gid = typeof body.gabineteId === 'string' ? body.gabineteId.trim() : '';
  if (!gid || gid === 'shared' || !ID_DOC_RE.test(gid)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
  const ops = body.ops;
  if (!Array.isArray(ops) || ops.length < 1 || ops.length > MAX_OPS_LOTE) {
    return respostaJson({ erro: 'validacao' }, 400, origin, env);
  }

  // 1. Validação estrutural de TODAS as ops (antes de tocar na base): erro → 400 e nada é escrito.
  const estruturais: Array<{ kind: 'set' | 'delete'; col: string; id: string; data?: Record<string, unknown>; updatedAt: number }> = [];
  for (const opRaw of ops) {
    if (!ehObjetoPlano(opRaw)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    const kind = opRaw.kind;
    const col = opRaw.col;
    const id = opRaw.id;
    if (kind !== 'set' && kind !== 'delete') return respostaJson({ erro: 'validacao' }, 400, origin, env);
    if (!colApiValida(col) || !idDocValido(id)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
    if (kind === 'set') {
      const data = opRaw.data;
      if (!ehObjetoPlano(data)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
      if (!isValidGabineteDoc(data, col)) return respostaJson({ erro: 'validacao' }, 400, origin, env);
      estruturais.push({ kind, col, id, data, updatedAt: updatedAtDoDoc(data) });
    } else {
      estruturais.push({ kind, col, id, updatedAt: Date.now() });
    }
  }

  const db = dbDados(env);
  if (!db) return respostaJson({ erro: 'servico_indisponivel' }, 503, origin, env);
  try {
    if (!(await contaTecnicaAutorizada(db, user))) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
    if (!contaTecnicaPodeGabinete(user, gid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
    const meta = await metaParaAcesso(db, gid, user.uid);
    if (!meta || !gabIsUser(meta, user.uid)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);

    // 2. Permissões. A parte que depende do documento atual (lixeira) é validada aqui E
    //    reavaliada atomicamente no UPDATE (GUARDA_LIXEIRA_SQL) para fechar o TOCTOU.
    const normalizadas: OpNormalizada[] = [];
    for (const op of estruturais) {
      if (op.kind === 'set') {
        const data = op.data as Record<string, unknown>;
        const restrita = isColRestrita(op.col);
        if (restrita) {
          if (!podeEditarCol(meta, user.uid, op.col)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
          normalizadas.push({ kind: 'set', col: op.col, id: op.id, data, updatedAt: op.updatedAt, guardaLixeira: false });
          continue;
        }
        const podeLixeiraUser = podeLixeira(meta, user.uid);
        // Criar/gravar diretamente num estado de lixeira é sempre proibido a quem não pode lixeira.
        if (!podeLixeiraUser && isLixeiraChange(null, data)) {
          return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
        }
        if (podeLixeiraUser) {
          normalizadas.push({ kind: 'set', col: op.col, id: op.id, data, updatedAt: op.updatedAt, guardaLixeira: false });
          continue;
        }
        // Sem podeLixeira: ler o estado atual só para dar 403 claro antes do lote; a
        // autorização efetiva contra corridas é a condição SQL no UPDATE.
        const atualRow = await db
          .prepare('SELECT data FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?')
          .bind(gid, op.col, op.id)
          .first<{ data: string }>();
        const antes = atualRow ? parseJson<Record<string, unknown> | null>(atualRow.data, {}) : null;
        if (antes !== null && !ehObjetoPlano(antes)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
        if (!podeEscrever(meta, user.uid, op.col, antes, data)) {
          return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
        }
        const restaura = !Object.prototype.hasOwnProperty.call(data, 'deletedAt') || Number(data.deletedAt) === 0;
        normalizadas.push({ kind: 'set', col: op.col, id: op.id, data, updatedAt: op.updatedAt, guardaLixeira: restaura });
      } else {
        if (!podeApagar(meta, user.uid, op.col)) return respostaJson({ erro: 'sem_permissao' }, 403, origin, env);
        normalizadas.push({ kind: 'delete', col: op.col, id: op.id, updatedAt: op.updatedAt, guardaLixeira: false });
      }
    }

    // 3. Lote atómico: upsert/delete + change_log condicional (changes() > 0).
    const stmts: D1Stmt[] = [];
    for (const op of normalizadas) {
      if (op.kind === 'set') {
        let sql =
          'INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ' +
          'ON CONFLICT(gabinete_id, col, id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at, updated_by=excluded.updated_by ' +
          'WHERE excluded.updated_at >= gab_docs.updated_at';
        if (op.guardaLixeira) sql += ` AND ${GUARDA_LIXEIRA_SQL}`;
        stmts.push(db.prepare(sql).bind(gid, op.col, op.id, JSON.stringify(op.data), op.updatedAt, user.uid));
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

    // 4. Classificar resultados; se a condição atómica de lixeira bloqueou alguma op
    //    (corrida entre a pré-validação e o lote), reportar 403 conflito.
    let bloqueadaPorLixeira = false;
    const resultados = [];
    for (let i = 0; i < normalizadas.length; i++) {
      const op = normalizadas[i];
      const changes = Number(resBatch[i * 2]?.meta?.changes ?? 0);
      let status: string;
      if (op.kind === 'set') {
        status = changes > 0 ? 'ok' : 'obsoleto';
        if (changes === 0 && op.guardaLixeira) {
          const vivo = await db
            .prepare('SELECT data FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?')
            .bind(gid, op.col, op.id)
            .first<{ data: string }>();
          const atual = vivo ? parseJson<Record<string, unknown> | null>(vivo.data, null) : null;
          if (ehObjetoPlano(atual) && Number(atual.deletedAt) > 0) {
            status = 'sem_permissao';
            bloqueadaPorLixeira = true;
          }
        }
      } else {
        status = changes > 0 ? 'ok' : 'sem_alteracao';
      }
      resultados.push({ col: op.col, id: op.id, status });
    }
    // Cursor GLOBAL (o mesmo tipo devolvido pelo GET), nunca o máximo só deste gabinete.
    const seq = await lerSeqAtual(db);
    if (bloqueadaPorLixeira) {
      return respostaJson({ erro: 'sem_permissao', conflito: true, seq, resultados }, 403, origin, env);
    }
    return respostaJson({ ok: true, seq, resultados }, 200, origin, env);
  } catch {
    return respostaJson({ erro: 'falha_ao_guardar' }, 500, origin, env);
  }
};
