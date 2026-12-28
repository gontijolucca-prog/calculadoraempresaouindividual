/**
 * Cliente HTTP único para os endpoints de dados `/api/*` (fase F4 — D1).
 *
 * - `token()` usa `auth.currentUser.getIdToken()` e repete UMA vez com
 *   `forca=true` quando o servidor responde 401 (sessão caducada a meio).
 * - `apiGet/apiPost/apiPut/apiDelete` têm timeout de 12 s e normalizam os
 *   erros em `DataError { codigo, status }`; 403 → `'permission-denied'` e
 *   400 → `'invalid-argument'` para casarem com os códigos que a outbox já
 *   descarta.
 * - `lerBackend(gabineteId)` consulta `GET /api/backend?gabinete=` com cache
 *   em `sessionStorage` (TTL curto para permitir rollback sem rebuild) e
 *   fallback `firestore` (nunca ativa D1 sem a flag explícita).
 *
 * Testável em Node: as dependências (fetch, token, sessionStorage, relógio)
 * podem ser substituídas com `configurarDataClient` (usado só nos testes).
 */
import { auth, garantirFirestore } from './firebase';
import { withTimeout } from './withTimeout';

export type BackendNome = 'firestore' | 'd1';

export interface StorageLike {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
  readonly length?: number;
  key?(indice: number): string | null;
}

export interface DataClientDeps {
  fetch: typeof fetch;
  obterToken: (forcar: boolean) => Promise<string | null>;
  sessionStorage: StorageLike | null;
  timeoutMs: number;
  agora: () => number;
}

export class DataError extends Error {
  readonly codigo: string;
  /** Alias de `codigo` com o nome que a outbox existente consulta (`e.code`). */
  readonly code: string;
  readonly status: number;
  /** Código textual devolvido pelo servidor (ex.: `sem_permissao`), se existir. */
  readonly erro?: string;
  /** Corpo JSON da resposta de erro (ex.: `{ conflito:true, seq, resultados }`). */
  readonly corpo: Record<string, unknown> | null;

  constructor(codigo: string, status: number, erro?: string, corpo?: Record<string, unknown> | null, mensagem?: string) {
    super(mensagem || erro || codigo);
    this.name = 'DataError';
    this.codigo = codigo;
    this.code = codigo;
    this.status = status;
    this.erro = erro;
    this.corpo = corpo ?? null;
  }
}

const TIMEOUT_PADRAO_MS = 12_000;
const BACKEND_TTL_MS = 60_000;
export const CHAVE_CACHE_BACKEND_PREFIX = 'estudo360:v1:backend:';

const memoriaBackend = new Map<string, { backend: BackendNome; at: number }>();

function storageBrowser(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) return window.sessionStorage;
  } catch { /* sessão bloqueada */ }
  return null;
}

async function tokenFirebase(forcar: boolean): Promise<string | null> {
  try {
    const user = auth.currentUser;
    if (!user) return null;
    return await user.getIdToken(forcar);
  } catch {
    return null;
  }
}

function depsPadrao(): DataClientDeps {
  return {
    fetch: ((input: RequestInfo | URL, init?: RequestInit) => globalThis.fetch(input, init)) as typeof fetch,
    obterToken: tokenFirebase,
    sessionStorage: storageBrowser(),
    timeoutMs: TIMEOUT_PADRAO_MS,
    agora: () => Date.now(),
  };
}

let deps: DataClientDeps = depsPadrao();

/** Substitui dependências (testes). `null` repõe as dependências reais. */
export function configurarDataClient(parcial: Partial<DataClientDeps> | null): void {
  if (!parcial) {
    deps = depsPadrao();
    memoriaBackend.clear();
    return;
  }
  deps = { ...deps, ...parcial };
}

/** Token do utilizador atual. Lança `DataError('nao_autenticado', 401)` sem sessão. */
export async function token(forca = false): Promise<string> {
  let valor: string | null = null;
  try {
    valor = await deps.obterToken(forca);
  } catch {
    valor = null;
  }
  if (!valor) throw new DataError('nao_autenticado', 401);
  return valor;
}

function erroDeResposta(status: number, json: unknown): DataError {
  const corpo = json && typeof json === 'object' && !Array.isArray(json)
    ? json as Record<string, unknown>
    : null;
  const erroServidor = typeof corpo?.erro === 'string' ? corpo.erro : '';
  let codigo: string;
  if (status === 403) codigo = 'permission-denied';
  else if (status === 400) codigo = 'invalid-argument';
  else if (status === 401) codigo = 'nao_autenticado';
  else if (status === 404) codigo = erroServidor || 'nao_encontrado';
  else if (status === 429) codigo = erroServidor || 'demasiados_pedidos';
  else if (status >= 500) codigo = erroServidor || 'falha_servidor';
  else codigo = erroServidor || `http_${status}`;
  return new DataError(codigo, status, erroServidor || undefined, corpo);
}

function erroDeRede(erro: unknown): DataError {
  if (erro instanceof DataError) return erro;
  const nome = String((erro as { name?: string } | null)?.name || '');
  const msg = String((erro as { message?: string } | null)?.message || erro || '');
  if (nome === 'AbortError' || /tempo esgotado/i.test(msg)) return new DataError('tempo_esgotado', 0);
  return new DataError('sem_ligacao', 0, undefined, null, msg || undefined);
}

export interface PedidoOpts {
  /** `false` = pedido público (sem Bearer e sem repetição de 401). Por omissão true. */
  comSessao?: boolean;
  timeoutMs?: number;
}

async function executarFetch(
  metodo: string,
  caminho: string,
  headers: Record<string, string>,
  body: string | undefined,
  timeoutMs: number,
): Promise<Response> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => {
    try { controller?.abort(); } catch { /* já abortado */ }
  }, timeoutMs);
  try {
    return await withTimeout(
      deps.fetch(caminho, {
        method: metodo,
        headers,
        ...(body !== undefined ? { body } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      }),
      timeoutMs,
      'API',
    );
  } catch (e) {
    throw erroDeRede(e);
  } finally {
    clearTimeout(timer);
  }
}

async function pedido<T>(
  metodo: 'GET' | 'POST' | 'PUT' | 'DELETE',
  caminho: string,
  corpo?: unknown,
  opts: PedidoOpts = {},
): Promise<T> {
  const comSessao = opts.comSessao !== false;
  const timeoutMs = opts.timeoutMs ?? deps.timeoutMs;
  const headers: Record<string, string> = {};
  const body = corpo !== undefined ? JSON.stringify(corpo) : undefined;
  if (corpo !== undefined) headers['Content-Type'] = 'application/json';
  if (comSessao) headers.Authorization = `Bearer ${await token(false)}`;

  let res = await executarFetch(metodo, caminho, headers, body, timeoutMs);
  if (res.status === 401 && comSessao) {
    // Sessão caducada (>1 h com a aba aberta): renova o token e repete UMA vez.
    headers.Authorization = `Bearer ${await token(true)}`;
    res = await executarFetch(metodo, caminho, headers, body, timeoutMs);
  }

  const texto = await res.text().catch(() => '');
  let json: unknown = null;
  if (texto) {
    try { json = JSON.parse(texto); } catch { json = null; }
  }
  if (!res.ok) throw erroDeResposta(res.status, json);
  return (json ?? {}) as T;
}

export function apiGet<T>(caminho: string, opts: PedidoOpts = {}): Promise<T> {
  return pedido<T>('GET', caminho, undefined, opts);
}

export function apiPost<T>(caminho: string, corpo: unknown, opts: PedidoOpts = {}): Promise<T> {
  return pedido<T>('POST', caminho, corpo ?? {}, opts);
}

export function apiPut<T>(caminho: string, corpo: unknown, opts: PedidoOpts = {}): Promise<T> {
  return pedido<T>('PUT', caminho, corpo ?? {}, opts);
}

export function apiDelete<T>(caminho: string, corpo?: unknown, opts: PedidoOpts = {}): Promise<T> {
  return pedido<T>('DELETE', caminho, corpo, opts);
}

// ─── Interruptor de backend ───────────────────────────────────────────────────

interface CacheBackend {
  backend: BackendNome;
  at: number;
}

function chaveBackend(gid?: string | null): string {
  return `${CHAVE_CACHE_BACKEND_PREFIX}${gid || '*'}`;
}

function lerCacheBackend(chave: string): CacheBackend | null {
  const storage = deps.sessionStorage;
  if (storage) {
    try {
      const raw = storage.getItem(chave);
      if (raw) {
        const parsed = JSON.parse(raw) as { backend?: unknown; at?: unknown };
        if (parsed?.backend === 'd1' || parsed?.backend === 'firestore') {
          return { backend: parsed.backend, at: typeof parsed.at === 'number' ? parsed.at : 0 };
        }
      }
    } catch { /* cai para a memória */ }
  }
  return memoriaBackend.get(chave) ?? null;
}

function gravarCacheBackend(chave: string, backend: BackendNome, at: number): void {
  const valor: CacheBackend = { backend, at };
  const storage = deps.sessionStorage;
  if (storage) {
    try { storage.setItem(chave, JSON.stringify(valor)); return; } catch { /* quota/sessão bloqueada */ }
  }
  memoriaBackend.set(chave, valor);

}

function garantirFirestoreSeFirestore(backend: BackendNome): void {
  if (backend === 'd1') return;
  try { garantirFirestore(); } catch { /* sem Firestore: o chamador decide */ }
}

/**
 * Backend do gabinete (`'firestore'` por omissão).
 * Só devolve `'d1'` quando `GET /api/backend?gabinete=` responde exatamente `d1`.
 * Em erro de rede usa a última entrada em cache (mesmo expirada) ou `firestore`.
 */
export async function lerBackend(
  gabineteId?: string | null,
  opts?: { forcar?: boolean },
): Promise<BackendNome> {
  const chave = chaveBackend(gabineteId);
  const agora = deps.agora();
  const cache = lerCacheBackend(chave);
  if (!opts?.forcar && cache && agora - cache.at < BACKEND_TTL_MS) return cache.backend;
  // Offline com decisão anterior: não espera pelo timeout de rede (o Firestore offline continua imediato).
  if (cache && typeof navigator !== 'undefined' && navigator.onLine === false) return cache.backend;
  try {
    const query = gabineteId ? `?gabinete=${encodeURIComponent(gabineteId)}` : '';
    const resp = await apiGet<{ backend?: unknown }>(`/api/backend${query}`, { comSessao: false });
    const backend: BackendNome = resp?.backend === 'd1' ? 'd1' : 'firestore';
    gravarCacheBackend(chave, backend, deps.agora());
    garantirFirestoreSeFirestore(backend);
    return backend;
  } catch {
    if (cache) return cache.backend;
    return 'firestore';
  }
}

/** Última decisão em cache (síncrono, sem rede). `null` = ainda desconhecida. */
export function backendEmCache(gabineteId?: string | null): BackendNome | null {
  const direto = lerCacheBackend(chaveBackend(gabineteId));
  if (direto) return direto.backend;
  if (gabineteId) {
    const global = lerCacheBackend(chaveBackend(null));
    if (global) return global.backend;
  }
  return null;
}

export async function backendEhD1(gabineteId?: string | null): Promise<boolean> {
  if (!gabineteId || gabineteId === 'shared') return false;
  const emCache = backendEmCache(gabineteId);
  if (emCache) {
    // Cache fresco (60 s) evita pedidos repetidos; expirado volta a perguntar.
    const bruto = lerCacheBackend(chaveBackend(gabineteId));
    if (bruto && deps.agora() - bruto.at < BACKEND_TTL_MS) return emCache === 'd1';
  }
  return (await lerBackend(gabineteId)) === 'd1';
}

export function limparCacheBackend(gabineteId?: string | null): void {
  const storage = deps.sessionStorage;
  if (gabineteId !== undefined) {
    const chave = chaveBackend(gabineteId);
    try { storage?.removeItem(chave); } catch { /* noop */ }
    memoriaBackend.delete(chave);
    return;
  }
  memoriaBackend.clear();
  if (!storage) return;
  try {
    const remover: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key ? storage.key(i) : null;
      if (k && k.startsWith(CHAVE_CACHE_BACKEND_PREFIX)) remover.push(k);
    }
    for (const k of remover) storage.removeItem(k);
  } catch { /* noop */ }
}

// ─── Payload D1 (sem Firestore sentinels / undefined) ────────────────────────

/**
 * Limpa um valor para JSON D1: remove `undefined`, `_updatedAtServer` e
 * sentinels do Firestore (`serverTimestamp`, `deleteField`, … — objetos com
 * `_methodName`). Nunca vai `serverTimestamp` no corpo.
 */
export function limparPayloadD1(valor: unknown): unknown {
  if (Array.isArray(valor)) {
    return valor.map((v) => {
      const limpo = limparPayloadD1(v);
      return limpo === undefined ? null : limpo;
    });
  }
  if (valor && typeof valor === 'object') {
    const obj = valor as Record<string, unknown>;
    if (typeof obj._methodName === 'string') return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === '_updatedAtServer' || v === undefined) continue;
      const limpo = limparPayloadD1(v);
      if (limpo !== undefined) out[k] = limpo;
    }
    return out;
  }
  if (typeof valor === 'number' && !Number.isFinite(valor)) return null;
  if (typeof valor === 'function' || typeof valor === 'symbol') return undefined;
  return valor;
}

/** Documento pronto para `POST /api/db/ops` com `_updatedAt` numérico atual. */
export function prepararPayloadD1(data: unknown, agora = Date.now()): Record<string, unknown> {
  const limpo = limparPayloadD1(data);
  const base = limpo && typeof limpo === 'object' && !Array.isArray(limpo)
    ? limpo as Record<string, unknown>
    : {};
  return { ...base, _updatedAt: agora };
}

// ─── /api/db/snapshot e /api/db/ops ──────────────────────────────────────────

export interface SnapshotDoc {
  col: string;
  id: string;
  data: Record<string, unknown> | null;
  updatedAt: number;
  op: 'set' | 'delete';
}

export interface SnapshotResposta {
  seq: number;
  docs: SnapshotDoc[];
  hasMore: boolean;
  cursor?: string | null;
  reset?: boolean;
}

export interface SnapshotParams {
  gabinete: string;
  desde?: number | null;
  limit?: number;
  cursor?: string | null;
}

export function obterSnapshot(params: SnapshotParams): Promise<SnapshotResposta> {
  const q = new URLSearchParams();
  q.set('gabinete', params.gabinete);
  if (params.desde !== undefined && params.desde !== null) q.set('desde', String(params.desde));
  if (params.limit !== undefined) q.set('limit', String(params.limit));
  if (params.cursor) q.set('cursor', params.cursor);
  return apiGet<SnapshotResposta>(`/api/db/snapshot?${q.toString()}`);
}

export interface DbOp {
  kind: 'set' | 'delete';
  col: string;
  id: string;
  data?: Record<string, unknown>;
}

export interface DbOpResultado {
  col: string;
  id: string;
  status: string;
}

export interface OpsResposta {
  ok: true;
  seq: number;
  resultados: DbOpResultado[];
}

export function enviarOps(gabineteId: string, ops: DbOp[]): Promise<OpsResposta> {
  return apiPost<OpsResposta>('/api/db/ops', { gabineteId, ops });
}

// ─── /api/gabinetes ──────────────────────────────────────────────────────────

export interface GabineteMembroApi {
  role: string;
  addedAt: number;
  email: string;
}

export interface GabineteCustomRoleApi {
  nome: string;
  permissoes: string[];
  createdAt?: number;
  createdBy?: string;
}

export interface GabineteMetaApi {
  id: string;
  nome: string;
  nif?: string;
  ownerUid: string;
  ownerEmail: string;
  createdAt: number;
  updatedAt: number;
  memberUids: string[];
  members: Record<string, GabineteMembroApi>;
  customRoles?: Record<string, GabineteCustomRoleApi>;
  [chave: string]: unknown;
}

function normalizarGabineteMeta(raw: unknown): GabineteMetaApi | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const extra = r.extra && typeof r.extra === 'object' && !Array.isArray(r.extra)
    ? r.extra as Record<string, unknown>
    : {};
  const { extra: _extra, ...rest } = r;
  const meta = { ...extra, ...rest } as GabineteMetaApi;
  meta.id = typeof r.id === 'string' ? r.id : '';
  meta.nome = typeof r.nome === 'string' ? r.nome : '';
  meta.ownerUid = typeof r.ownerUid === 'string' ? r.ownerUid : '';
  meta.ownerEmail = typeof r.ownerEmail === 'string' ? r.ownerEmail : '';
  meta.createdAt = typeof r.createdAt === 'number' ? r.createdAt : 0;
  meta.updatedAt = typeof r.updatedAt === 'number' ? r.updatedAt : 0;
  meta.memberUids = Array.isArray(r.memberUids) ? r.memberUids.map(String) : [];
  meta.members = r.members && typeof r.members === 'object' && !Array.isArray(r.members)
    ? r.members as Record<string, GabineteMembroApi>
    : {};
  if (r.customRoles && typeof r.customRoles === 'object' && !Array.isArray(r.customRoles)) {
    meta.customRoles = r.customRoles as Record<string, GabineteCustomRoleApi>;
  } else {
    meta.customRoles = {};
  }
  if (meta.nif === null || meta.nif === undefined) delete meta.nif;
  return meta;
}

function extrairLista(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>;
    if (Array.isArray(o.gabinetes)) return o.gabinetes;
    if (Array.isArray(o.meus)) return o.meus;
  }
  return [];
}

export interface GabineteAcaoResposta {
  ok?: boolean;
  id?: string;
  gabinete?: GabineteMetaApi | null;
  [chave: string]: unknown;
}

function normalizarRespostaAcao(raw: unknown): GabineteAcaoResposta {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const gabinete = normalizarGabineteMeta(r.gabinete);
  const idBruto = typeof r.id === 'string' ? r.id : (typeof r.gabineteId === 'string' ? r.gabineteId : gabinete?.id);
  return { ...r, ...(idBruto ? { id: idBruto } : {}), ...(gabinete ? { gabinete } : {}) };
}

export async function listarGabinetes(): Promise<GabineteMetaApi[]> {
  const resp = await apiGet<unknown>('/api/gabinetes');
  return extrairLista(resp)
    .map(normalizarGabineteMeta)
    .filter((m): m is GabineteMetaApi => !!m && !!m.id);
}

export async function obterGabineteApi(id: string): Promise<GabineteMetaApi | null> {
  try {
    const resp = await apiGet<unknown>(`/api/gabinetes?id=${encodeURIComponent(id)}`);
    const bruto = resp && typeof resp === 'object' && !Array.isArray(resp) && 'gabinete' in (resp as Record<string, unknown>)
      ? (resp as Record<string, unknown>).gabinete
      : resp;
    return normalizarGabineteMeta(bruto);
  } catch (e) {
    if (e instanceof DataError && (e.status === 404 || e.status === 403)) return null;
    throw e;
  }
}

export function acaoGabinete(corpo: Record<string, unknown>): Promise<GabineteAcaoResposta> {
  return apiPost<unknown>('/api/gabinetes', corpo).then(normalizarRespostaAcao);
}

export function garantirDefaultGabineteApi(nome?: string): Promise<GabineteAcaoResposta> {
  return acaoGabinete({ action: 'garantir_default', ...(nome ? { nome } : {}) });
}

export function criarGabineteApi(dados: { id: string; nome: string; nif?: string }): Promise<GabineteAcaoResposta> {
  return acaoGabinete({
    action: 'criar',
    id: dados.id,
    nome: dados.nome,
    ...(dados.nif ? { nif: dados.nif } : {}),
  });
}

export function atualizarCargoGabineteApi(dados: {
  gabineteId: string; email: string; role: string; uid?: string;
}): Promise<GabineteAcaoResposta> {
  return acaoGabinete({
    action: 'atualizar_cargo',
    gabineteId: dados.gabineteId,
    email: dados.email,
    role: dados.role,
    ...(dados.uid ? { uid: dados.uid } : {}),
  });
}

export function removerMembroGabineteApi(dados: {
  gabineteId: string; email: string; uid?: string;
}): Promise<GabineteAcaoResposta> {
  return acaoGabinete({
    action: 'remover_membro',
    gabineteId: dados.gabineteId,
    email: dados.email,
    ...(dados.uid ? { uid: dados.uid } : {}),
  });
}

export function guardarCargosGabineteApi(dados: {
  gabineteId: string; customRoles: Record<string, GabineteCustomRoleApi>;
}): Promise<GabineteAcaoResposta> {
  return acaoGabinete({
    action: 'guardar_cargos',
    gabineteId: dados.gabineteId,
    customRoles: dados.customRoles,
  });
}

export function garantirMembrosGabineteApi(dados: {
  gabineteId: string; membros: Record<string, GabineteMembroApi>;
}): Promise<GabineteAcaoResposta> {
  return acaoGabinete({ action: 'garantir_membros', gabineteId: dados.gabineteId, membros: dados.membros });
}

// ─── /api/gabinetes/settings ─────────────────────────────────────────────────

export interface SettingResposta<T = unknown> {
  valor: T | null;
  updatedAt: number;
}

export async function obterSettingApi<T = unknown>(gabinete: string, chave: string): Promise<SettingResposta<T>> {
  const q = new URLSearchParams({ gabinete, chave });
  const resp = await apiGet<Record<string, unknown>>(`/api/gabinetes/settings?${q.toString()}`);
  const valor = resp && typeof resp === 'object' && 'valor' in resp
    ? (resp.valor as T | null)
    : (resp as unknown as T);
  return {
    valor: valor ?? null,
    updatedAt: typeof resp?.updatedAt === 'number' ? resp.updatedAt : 0,
  };
}

export function guardarSettingApi<T = unknown>(
  gabinete: string,
  chave: string,
  valor: T,
): Promise<{ ok: boolean; updatedAt?: number }> {
  const q = new URLSearchParams({ gabinete, chave });
  return apiPut<{ ok?: boolean; updatedAt?: number }>(`/api/gabinetes/settings?${q.toString()}`, { valor })
    .then((r) => ({ ok: r?.ok !== false, ...(typeof r?.updatedAt === 'number' ? { updatedAt: r.updatedAt } : {}) }));
}

// ─── /api/empresas ───────────────────────────────────────────────────────────

export interface EmpresasResposta<T = Record<string, unknown>> {
  list: T[];
  updatedAt: number;
}

export async function obterEmpresasApi<T = Record<string, unknown>>(gabinete: string): Promise<EmpresasResposta<T>> {
  const resp = await apiGet<{ list?: unknown; updatedAt?: unknown }>(`/api/empresas?gabinete=${encodeURIComponent(gabinete)}`);
  return {
    list: Array.isArray(resp?.list) ? resp.list as T[] : [],
    updatedAt: typeof resp?.updatedAt === 'number' ? resp.updatedAt : 0,
  };
}

export function guardarEmpresasApi<T = Record<string, unknown>>(
  gabineteId: string,
  list: T[],
  stamp: number,
): Promise<{ ok: boolean; updatedAt?: number }> {
  return apiPost<{ ok?: boolean; updatedAt?: number }>('/api/empresas', { gabineteId, list, stamp })
    .then((r) => ({ ok: r?.ok !== false, ...(typeof r?.updatedAt === 'number' ? { updatedAt: r.updatedAt } : {}) }));
}

// ─── /api/contabilidade ──────────────────────────────────────────────────────

export interface ContabilidadeRemotaResposta<TConfig = Record<string, unknown>> {
  config: TConfig | null;
  lancamentos: Array<Record<string, unknown>>;
  auditoria: Array<Record<string, unknown>>;
  fechos: Record<string, unknown>;
  rev: number;
  reset?: boolean | number;
}

export async function obterContabilidadeApi<TConfig = Record<string, unknown>>(
  gabinete: string,
  empresa: string,
  desde?: number | null,
): Promise<ContabilidadeRemotaResposta<TConfig>> {
  const q = new URLSearchParams({ gabinete, empresa });
  if (desde !== undefined && desde !== null) q.set('desde', String(desde));
  const r = await apiGet<Record<string, unknown>>(`/api/contabilidade?${q.toString()}`);
  return {
    config: (r?.config ?? null) as TConfig | null,
    lancamentos: Array.isArray(r?.lancamentos) ? r.lancamentos as Array<Record<string, unknown>> : [],
    auditoria: Array.isArray(r?.auditoria) ? r.auditoria as Array<Record<string, unknown>> : [],
    fechos: r?.fechos && typeof r.fechos === 'object' && !Array.isArray(r.fechos)
      ? r.fechos as Record<string, unknown>
      : {},
    rev: typeof r?.rev === 'number' ? r.rev : 0,
    ...(r?.reset !== undefined ? { reset: r.reset as boolean | number } : {}),
  };
}

export interface AcaoContabilidadeApiBody {
  gabineteId: string;
  empresaId: string;
  action: string;
  payload?: unknown;
  backup?: unknown;
}

export async function pedirAcaoContabilidadeApi<TContab = Record<string, unknown>>(
  body: AcaoContabilidadeApiBody,
): Promise<{ ok: true; contab: TContab }> {
  const resp = await apiPost<{ ok?: boolean; contab?: TContab }>('/api/contabilidade', body);
  if (!resp?.contab) throw new DataError('resposta_invalida', 500);
  return { ok: true, contab: resp.contab };
}

// ─── /api/perfil-tecnico ─────────────────────────────────────────────────────

export interface PerfilTecnicoApi {
  credentialId: string;
  gabineteId: string;
  nome: string;
  email: string;
  role: string;
  status: string;
  createdAt: number;
  updatedAt: number;
  [chave: string]: unknown;
}

export async function obterPerfilTecnicoApi(): Promise<PerfilTecnicoApi | null> {
  const resp = await apiGet<unknown>('/api/perfil-tecnico');
  if (!resp || typeof resp !== 'object' || Array.isArray(resp)) return null;
  const r = resp as Record<string, unknown>;
  const bruto = 'perfil' in r ? r.perfil : r;
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return null;
  const p = bruto as Record<string, unknown>;
  if (typeof p.credentialId !== 'string' && typeof p.credential_id !== 'string') return null;
  return {
    ...p,
    credentialId: String(p.credentialId ?? p.credential_id ?? ''),
    gabineteId: String(p.gabineteId ?? p.gabinete_id ?? ''),
    nome: String(p.nome ?? ''),
    email: String(p.email ?? ''),
    role: String(p.role ?? ''),
    status: String(p.status ?? ''),
    createdAt: typeof p.createdAt === 'number' ? p.createdAt : (typeof p.created_at === 'number' ? p.created_at : 0),
    updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : (typeof p.updated_at === 'number' ? p.updated_at : 0),
  };
}

// ─── /api/auditoria e /api/eventos-auth ──────────────────────────────────────

export interface EventoAuditoriaApi {
  id?: string;
  ts?: number;
  type: string;
  detail?: string;
  empresaId?: string;
  payload?: unknown;
  [chave: string]: unknown;
}

export interface AuditoriaPostResposta {
  ok: boolean;
  aceites?: number;
}

export async function enviarEventosAuditoriaApi(eventos: EventoAuditoriaApi[]): Promise<AuditoriaPostResposta> {
  const resp = await apiPost<{ ok?: boolean; aceites?: number }>('/api/auditoria', { eventos });
  return {
    ok: resp?.ok !== false,
    ...(typeof resp?.aceites === 'number' ? { aceites: resp.aceites } : {}),
  };
}

export async function listarEventosAuditoriaApi(params?: {
  uid?: string; desde?: number; limite?: number;
}): Promise<EventoAuditoriaApi[]> {
  const q = new URLSearchParams();
  if (params?.uid) q.set('uid', params.uid);
  if (params?.desde !== undefined) q.set('desde', String(params.desde));
  if (params?.limite !== undefined) q.set('limite', String(params.limite));
  const sufixo = q.toString() ? `?${q.toString()}` : '';
  const resp = await apiGet<unknown>(`/api/auditoria${sufixo}`);
  if (Array.isArray(resp)) return resp as EventoAuditoriaApi[];
  if (resp && typeof resp === 'object') {
    const r = resp as Record<string, unknown>;
    if (Array.isArray(r.eventos)) return r.eventos as EventoAuditoriaApi[];
    if (Array.isArray(r.items)) return r.items as EventoAuditoriaApi[];
  }
  return [];
}

export interface EventoAuthApi {
  type: string;
  at?: number;
  verified?: boolean;
  app?: string;
  [chave: string]: unknown;
}

export function enviarEventoAuthApi(evento: EventoAuthApi): Promise<{ ok: boolean }> {
  return apiPost<{ ok?: boolean }>('/api/eventos-auth', evento)
    .then((r) => ({ ok: r?.ok !== false }));
}

// ─── /api/public-propostas ───────────────────────────────────────────────────

export interface PropostaPublicaResposta<T = unknown> {
  ok: boolean;
  motivo?: 'expirada' | 'indisponivel';
  deck?: T;
  [chave: string]: unknown;
}

export async function obterPropostaPublicaApi<T = unknown>(slug: string): Promise<PropostaPublicaResposta<T>> {
  const resp = await apiGet<Record<string, unknown>>(
    `/api/public-propostas?slug=${encodeURIComponent(slug)}`,
    { comSessao: false },
  );
  const r = resp && typeof resp === 'object' ? resp : {};
  const motivo = r.motivo === 'expirada' || r.motivo === 'indisponivel' ? r.motivo : undefined;
  const deck = (r.deck ?? r.payload) as T | undefined;
  return {
    ...r,
    ok: r.ok === true,
    ...(motivo ? { motivo } : {}),
    ...(deck !== undefined ? { deck } : {}),
  };
}

export function publicarPropostaApi<T = unknown>(
  slug: string,
  deck: T,
): Promise<{ ok: boolean; slug?: string; expiresAt?: number }> {
  return apiPost<{ ok?: boolean; slug?: string; expiresAt?: number }>('/api/public-propostas', { slug, payload: deck })
    .then((r) => ({
      ok: r?.ok !== false,
      ...(typeof r?.slug === 'string' ? { slug: r.slug } : {}),
      ...(typeof r?.expiresAt === 'number' ? { expiresAt: r.expiresAt } : {}),
    }));
}

export function revogarPropostaApi(slug: string): Promise<{ ok: boolean }> {
  return apiDelete<{ ok?: boolean }>(`/api/public-propostas?slug=${encodeURIComponent(slug)}`)
    .then((r) => ({ ok: r?.ok !== false }));
}
