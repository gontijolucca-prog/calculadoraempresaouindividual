/**
 * Ajudantes partilhados dos endpoints de dados da fase F3 (D1 `DATA_DB`):
 * CORS/JSON/OPTIONS/405, rate limit best-effort por isolate, leitura de corpo,
 * validação de contas técnicas contra `employee_profiles` e carregamento da
 * meta do gabinete (com fallback legado `gabinete/{uid}`).
 *
 * Mantém o padrão de `_dbApi.ts`: o uid vem SEMPRE do token verificado
 * (`_idToken.ts`), nunca do corpo; erros são `{ erro: '<codigo>' }` sem
 * detalhes internos.
 */
import { ALLOWED_ORIGINS, corsHeaders, origemPermitida } from './_equipaAccess';
import { claimsTecnicos } from './_idToken';
import type { TokenVerificado } from './_idToken';
import type { D1Like } from './_d1';
import { carregarGabinete, metaLegadoDono, ID_DOC_RE } from './_acessoD1';
import type { GabineteMeta } from './_acessoD1';

export type PagesFunction = (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>;

/** Erro controlado dos handlers (convertido em `{ erro }` sem detalhes internos). */
export class ErroHttp extends Error {
  constructor(public readonly status: number, public readonly codigo: string) {
    super(codigo);
  }
}

/** Mesma lista de administradores de serviço de `_adminAuth.ts` / firestore.rules. */
export const ADMIN_APP_UIDS = new Set(['gmOnArlqP7bFm8xdZmopanDyzvx2']);
export const ADMIN_APP_EMAILS = new Set(['admin@estudo360.pt', 'lucca@estudo360.pt', 'gontijolucca@gmail.com']);

export function ehAdminApp(user: TokenVerificado): boolean {
  return ADMIN_APP_UIDS.has(user.uid) || ADMIN_APP_EMAILS.has(String(user.email || '').toLowerCase());
}

/** Cabeçalhos comuns. `metodos` é a lista completa, ex.: 'GET, POST, OPTIONS'. */
export function cabecalhosApi(origin: string | null, metodos: string): Record<string, string> {
  const permitido = !origin || ALLOWED_ORIGINS.includes(origin) || origemPermitida(origin, null);
  return {
    ...corsHeaders(permitido ? origin : null),
    'Access-Control-Allow-Methods': metodos,
    'Cache-Control': 'no-store',
  };
}

export function respostaJson(
  body: unknown,
  status: number,
  origin: string | null,
  metodos: string,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhosApi(origin, metodos), ...extra },
  });
}

export function respostaErro(
  erro: string,
  status: number,
  origin: string | null,
  metodos: string,
  extra: Record<string, string> = {},
): Response {
  return respostaJson({ erro }, status, origin, metodos, extra);
}

/** 405 com `Allow` — `permitidos` inclui OPTIONS (ex.: ['GET', 'OPTIONS']). */
export function respostaMetodoNaoPermitido(permitidos: string[], origin: string | null): Response {
  return new Response(JSON.stringify({ erro: 'metodo_nao_permitido' }), {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...cabecalhosApi(origin, permitidos.join(', ')),
      Allow: permitidos.join(', '),
    },
  });
}

export function tratarOptions(request: Request, metodos: string): Response {
  const origin = request.headers.get('Origin');
  return new Response(null, { status: 204, headers: cabecalhosApi(origin, metodos) });
}

/** Leitura: sem Origin (ex.: curl/VPS) passa; com Origin tem de ser permitida. */
export function origemLeituraOk(request: Request): boolean {
  const origin = request.headers.get('Origin');
  return !origin || origemPermitida(origin, request.headers.get('Referer'));
}

/** Escrita: exige Origin/Referer de uma origem permitida (como `_dbApi.tratarOps`). */
export function origemEscritaOk(request: Request): boolean {
  return origemPermitida(request.headers.get('Origin'), request.headers.get('Referer'));
}

export function ipDoPedido(request: Request): string {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'local';
}

// ── Rate limit best-effort por isolate (como feedback.ts/_dbApi.ts) ─────────

export interface Limitador {
  /** Regista a tentativa e devolve true se ainda está dentro do limite. */
  permitido(chave: string, max: number, janelaMs?: number): boolean;
}

const limpadores: Array<() => void> = [];

export function criarLimitador(): Limitador {
  const janelas = new Map<string, number[]>();
  limpadores.push(() => janelas.clear());
  return {
    permitido(chave: string, max: number, janelaMs = 60_000): boolean {
      const agora = Date.now();
      const recentes = (janelas.get(chave) || []).filter((t) => agora - t < janelaMs);
      recentes.push(agora);
      janelas.set(chave, recentes);
      if (janelas.size > 5000) janelas.clear();
      return recentes.length <= max;
    },
  };
}

/** Só para testes: limpa as janelas de rate limit de todos os endpoints F3. */
export function limparRateLimitsF3(): void {
  for (const limpar of limpadores) limpar();
}

// ── Corpo JSON ──────────────────────────────────────────────────────────────

export interface ResultadoCorpo {
  ok: boolean;
  body: Record<string, unknown>;
  status: number;
  erro: string;
}

export async function lerCorpoJson(request: Request, maxChars = 1_000_000): Promise<ResultadoCorpo> {
  const falha = (status: number, erro: string): ResultadoCorpo => ({ ok: false, body: {}, status, erro });
  let texto: string;
  try {
    texto = await request.text();
  } catch {
    return falha(400, 'validacao');
  }
  if (texto.length > maxChars) return falha(413, 'pedido_demasiado_grande');
  try {
    const parsed: unknown = JSON.parse(texto);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return falha(400, 'validacao');
    return { ok: true, body: parsed as Record<string, unknown>, status: 200, erro: '' };
  } catch {
    return falha(400, 'validacao');
  }
}

// ── Contas técnicas / gabinete ──────────────────────────────────────────────

/** Conta técnica: o perfil na D1 tem de estar ativo e bater certo com os claims do token. */
export async function contaTecnicaAutorizada(db: D1Like, user: TokenVerificado): Promise<boolean> {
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
export function contaTecnicaPodeGabinete(user: TokenVerificado, gid: string): boolean {
  const claims = claimsTecnicos(user);
  if (!claims.employeeOnly) return true;
  return claims.gabineteId === gid;
}

/** Meta do gabinete; fallback para o namespace legado `gabinete/{uid}` sem doc em `gabinetes`. */
export async function metaParaAcesso(db: D1Like, gid: string, uid: string): Promise<GabineteMeta | null> {
  const meta = await carregarGabinete(db, gid);
  if (meta) return meta;
  if (gid !== 'shared' && gid === uid && ID_DOC_RE.test(gid)) return metaLegadoDono(gid, uid);
  return null;
}

/** Gabinete id válido para parâmetros/rotas (não `shared`). */
export function idGabineteValido(v: unknown): v is string {
  return typeof v === 'string' && v !== 'shared' && ID_DOC_RE.test(v);
}

/** Forma pública (Firestore) da GabineteMeta: campos legados de `extra` no topo. */
export function metaPublica(meta: GabineteMeta): Record<string, unknown> {
  const base: Record<string, unknown> = {
    id: meta.id,
    nome: meta.nome,
    ownerUid: meta.ownerUid,
    ownerEmail: meta.ownerEmail,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    memberUids: [...meta.memberUids],
    members: Object.fromEntries(
      Object.entries(meta.members || {}).map(([uid, m]) => [uid, { role: m.role, addedAt: m.addedAt, email: m.email }]),
    ),
    customRoles: Object.fromEntries(
      Object.entries(meta.customRoles || {}).map(([id, c]) => [
        id,
        {
          nome: c.nome,
          permissoes: [...(c.permissoes || [])],
          ...(c.createdAt !== undefined ? { createdAt: c.createdAt } : {}),
          ...(c.createdBy !== undefined ? { createdBy: c.createdBy } : {}),
        },
      ]),
    ),
  };
  if (meta.nif !== null && meta.nif !== undefined && meta.nif !== '') base.nif = meta.nif;
  const legado: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta.extra || {})) {
    if (v !== undefined && !(k in base)) legado[k] = v;
  }
  return { ...legado, ...base };
}
