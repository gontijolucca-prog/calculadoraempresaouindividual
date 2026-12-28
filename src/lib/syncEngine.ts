/**
 * Motor de sincronização do cliente em modo D1 (fase F4).
 *
 * - Polling por gabinete: `GET /api/db/snapshot` em ciclo até `hasMore=false`;
 *   `desde` guardado em `localStorage` (`estudo360:v1:dbseq:{gid}`). Sem
 *   `desde` faz snapshot completo paginado; com `desde` faz delta.
 * - Líder por browser: lock em `localStorage` + `BroadcastChannel('estudo360-db')`.
 *   Só o líder faz polling; as outras abas recebem o aviso de lote e relêem a
 *   cache partilhada (localStorage) para notificar a UI.
 * - Intervalo 5 s com aba visível / 30 s escondida; backoff 2 s → 60 s em erro;
 *   `reset:true` força snapshot completo.
 * - Funde as operações pendentes da outbox por cima do snapshot/delta (uma
 *   escrita em voo nunca é apagada pela leitura) — mesma lógica do
 *   `makeSubscriber` do Firestore.
 * - `kickSync()` é chamado depois de `flushOutbox()` ter sucesso.
 *
 * O motor é testável em Node: recebe dependências (fetch de snapshot, storage,
 * canal, timers, relógio) por injeção. O singleton de browser é criado só
 * quando uma função pública é chamada.
 */
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from './firebase';
import { loadFromStorage } from './storage';
import { listOps, type OutboxOp } from './sync';
import {
  backendEmCache,
  lerBackend,
  obterSnapshot,
  type BackendNome,
  type SnapshotDoc,
  type SnapshotResposta,
} from './dataClient';

export const CANAL_DB = 'estudo360-db';
export const INTERVALO_VISIVEL_MS = 5_000;
export const INTERVALO_OCULTO_MS = 30_000;
export const BACKOFF_INICIAL_MS = 2_000;
export const BACKOFF_MAX_MS = 60_000;
export const LOCK_TTL_MS = 45_000;
export const LIMITE_PAGINA = 500;

export const COLS_SYNC = [
  'actas', 'alertasGeral', 'clientes', 'cofre', 'colaboradores',
  'contactosGeral', 'conversas', 'documentos', 'envios', 'meta', 'modelos',
  'obrigacoes', 'ocorrencias', 'propostas', 'tarefas', 'tempos',
] as const;

const PREFIXO_LS = 'estudo360:v1:';

export interface StorageLike {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface CanalDb {
  enviar(msg: unknown): void;
  aoReceber(cb: (msg: unknown) => void): void;
  fechar(): void;
}

export interface AmbienteHandlers {
  aoTrocarVisibilidade: () => void;
  aoVoltarOnline: () => void;
  aoTrocarGabinete: (gid: string | null) => void;
  aoSairSessao: () => void;
}

export interface SyncEngineDeps {
  obterSnapshot: (params: {
    gabinete: string; desde?: number | null; limit?: number; cursor?: string | null;
  }) => Promise<SnapshotResposta>;
  listOps: () => OutboxOp[];
  gidAtual: () => string | null;
  storage: StorageLike | null;
  agora: () => number;
  agendar: (fn: () => void, ms: number) => unknown;
  cancelarAgendamento: (id: unknown) => void;
  criarCanal: () => CanalDb | null;
  aoNotificarLocal: (col: string) => void;
  visivel: () => boolean;
  anexarAmbiente?: (handlers: AmbienteHandlers) => () => void;
  idAleatorio?: () => string;
}

export interface EstadoSync {
  gabineteId: string | null;
  seq: number;
  desde: number | null;
  falhas: number;
  lider: boolean;
  ativo: boolean;
  proximoAtrasoMs: number;
}

export interface EventoEmpresasSync {
  seq: number;
  updatedAt: number;
}

interface LoteMsg {
  t: 'lote';
  de: string;
  gab: string;
  seq: number;
  cols: string[];
}

interface SaiMsg {
  t: 'sai';
  de: string;
  gab: string | null;
}

type MsgDb = LoteMsg | SaiMsg;

interface LockInfo {
  dono: string;
  exp: number;
}

// ─── Helpers puros (testados em unidade) ─────────────────────────────────────

export function chaveDesde(gid: string): string {
  return `estudo360:v1:dbseq:${gid}`;
}

export function calcularBackoffMs(falhas: number): number {
  if (!Number.isFinite(falhas) || falhas <= 0) return 0;
  const expoente = Math.min(20, Math.floor(falhas) - 1);
  return Math.min(BACKOFF_MAX_MS, BACKOFF_INICIAL_MS * (2 ** expoente));
}

export function proximoIntervaloMs(visivel: boolean, falhas: number): number {
  if (falhas > 0) return calcularBackoffMs(falhas);
  return visivel ? INTERVALO_VISIVEL_MS : INTERVALO_OCULTO_MS;
}

function idDoItem(item: unknown): string | null {
  if (!item || typeof item !== 'object') return null;
  const id = (item as { id?: unknown }).id;
  if (id === undefined || id === null) return null;
  return String(id);
}

/**
 * Aplica as operações pendentes da outbox (do mesmo gabinete/coleção) por cima
 * dos itens vindos do servidor. Devolve uma nova lista.
 */
export function mesclarPendentes<T extends { id?: string }>(
  items: T[],
  col: string,
  gid: string,
  ops: OutboxOp[],
): T[] {
  const caminho = `gabinete/${gid}/${col}`;
  const pendentes = ops.filter((op) => op.path === caminho);
  if (pendentes.length === 0) return items;
  const porId = new Map<string, T>();
  for (const it of items) {
    const id = idDoItem(it);
    if (id !== null) porId.set(id, it);
  }
  for (const op of pendentes) {
    if (op.kind === 'delete') {
      porId.delete(op.docId);
    } else if (op.data && typeof op.data === 'object') {
      porId.set(op.docId, { ...(op.data as object), id: op.docId } as T);
    }
  }
  return [...porId.values()];
}

function valorOrdenacao(item: unknown): number {
  if (!item || typeof item !== 'object') return 0;
  const o = item as Record<string, unknown>;
  const a = typeof o._updatedAt === 'number' && Number.isFinite(o._updatedAt) ? o._updatedAt : 0;
  const b = typeof o.updatedAt === 'number' && Number.isFinite(o.updatedAt) ? o.updatedAt : 0;
  const c = typeof o.data === 'number' && Number.isFinite(o.data) ? o.data : 0;
  return Math.max(a, b, c);
}

export function ordenarItens<T extends { id?: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const d = valorOrdenacao(b) - valorOrdenacao(a);
    if (d !== 0) return d;
    return String(a.id ?? '').localeCompare(String(b.id ?? ''));
  });
}

function eLote(msg: unknown): msg is LoteMsg {
  return !!msg && typeof msg === 'object' && (msg as { t?: unknown }).t === 'lote';
}
function eSai(msg: unknown): msg is SaiMsg {
  return !!msg && typeof msg === 'object' && (msg as { t?: unknown }).t === 'sai';
}

// ─── Motor ───────────────────────────────────────────────────────────────────

export class SyncEngine {
  private readonly deps: SyncEngineDeps;
  readonly tabId: string;
  private gid: string | null;
  private desde: number | null = null;
  private seq = 0;
  private falhas = 0;
  private lider = false;
  private iniciado = false;
  private encerrado = false;
  private timer: unknown = null;
  private pollando: Promise<boolean> | null = null;
  private ambienteLimpo: (() => void) | null = null;
  private canal: CanalDb | null = null;
  private memoria = new Map<string, string>();
  private subs = new Map<string, Set<(items: Record<string, unknown>[]) => void>>();
  private subsMeta = new Map<string, Set<(data: Record<string, unknown> | null) => void>>();
  private subsEmpresas = new Set<(ev: EventoEmpresasSync) => void>();

  constructor(deps: SyncEngineDeps) {
    this.deps = deps;
    this.tabId = deps.idAleatorio
      ? deps.idAleatorio()
      : `tab_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-4)}`;
    this.gid = deps.gidAtual() || null;
    if (this.gid) this.carregarEstado();
    // Canal aberto desde já: uma aba nova tem de receber lotes mesmo antes do 1.º poll.
    this.garantirCanal();
  }

  get gabineteId(): string | null {
    return this.gid;
  }

  // ── storage (envelope igual ao storage.ts para a cache; cru para dbseq/lock) ──

  private lsGet(chave: string): string | null {
    const st = this.deps.storage;
    if (st) {
      try {
        const v = st.getItem(PREFIXO_LS + chave);
        if (v !== null) return v;
      } catch { /* cai para memória */ }
    }
    return this.memoria.get(chave) ?? null;
  }

  private lsSet(chave: string, valor: string): void {
    const st = this.deps.storage;
    if (st) {
      try { st.setItem(PREFIXO_LS + chave, valor); return; } catch { /* cai para memória */ }
    }
    this.memoria.set(chave, valor);
  }

  private lsRemove(chave: string): void {
    const st = this.deps.storage;
    if (st) {
      try { st.removeItem(PREFIXO_LS + chave); } catch { /* noop */ }
    }
    this.memoria.delete(chave);
  }

  private lerCache(col: string): Record<string, unknown>[] {
    const gid = this.gid;
    if (!gid) return [];
    const raw = this.lsGet(`gabinete:${gid}:${col}`);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw) as { v?: unknown; data?: unknown };
      return Array.isArray(parsed?.data) ? parsed.data as Record<string, unknown>[] : [];
    } catch {
      return [];
    }
  }

  private gravarCache(col: string, items: Record<string, unknown>[]): void {
    const gid = this.gid;
    if (!gid) return;
    this.lsSet(`gabinete:${gid}:${col}`, JSON.stringify({ v: 1, data: items }));
  }

  private lerDesde(gid: string): number | null {
    const raw = this.lsGet(`dbseq:${gid}`);
    if (raw === null || raw === '') return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return null;
    return Math.trunc(n);
  }

  private gravarDesde(gid: string, seq: number): void {
    this.lsSet(`dbseq:${gid}`, String(Math.max(0, Math.trunc(seq))));
  }

  private carregarEstado(): void {
    if (!this.gid) { this.desde = null; this.seq = 0; return; }
    this.desde = this.lerDesde(this.gid);
    this.seq = this.desde ?? 0;
  }

  // ── lock / canal / timers ────────────────────────────────────────────────────

  private lerLock(gid: string): LockInfo | null {
    const raw = this.lsGet(`dblock:${gid}`);
    if (!raw) return null;
    try {
      const p = JSON.parse(raw) as { dono?: unknown; exp?: unknown };
      if (typeof p?.dono !== 'string' || typeof p?.exp !== 'number' || !Number.isFinite(p.exp)) return null;
      return { dono: p.dono, exp: p.exp };
    } catch { return null; }
  }

  private escreverLock(gid: string, agora: number): void {
    this.lsSet(`dblock:${gid}`, JSON.stringify({ dono: this.tabId, exp: agora + LOCK_TTL_MS }));
  }

  private liberarLock(gid: string): void {
    const lock = this.lerLock(gid);
    if (!lock || lock.dono === this.tabId) this.lsRemove(`dblock:${gid}`);
  }

  private tentarLiderar(gid: string, agora: number): boolean {
    const lock = this.lerLock(gid);
    if (lock && lock.dono !== this.tabId && lock.exp > agora) {
      // Empate raro de dois líderes: ganha o tabId lexicograficamente menor.
      if (this.lider && this.tabId < lock.dono) {
        this.escreverLock(gid, agora);
        return true;
      }
      this.lider = false;
      return false;
    }
    this.escreverLock(gid, agora);
    this.lider = true;
    return true;
  }

  private garantirCanal(): void {
    if (this.canal) return;
    try {
      const c = this.deps.criarCanal();
      if (!c) return;
      c.aoReceber((msg) => this.aoReceberMensagem(msg));
      this.canal = c;
    } catch {
      this.canal = null;
    }
  }

  private aoReceberMensagem(msg: unknown): void {
    if (eLote(msg)) { this.aoReceberLote(msg); return; }
    if (eSai(msg)) {
      if (msg.gab && msg.gab === this.gid && msg.de !== this.tabId) {
        this.lider = false;
        if (this.gid) void this.poll();
      }
    }
  }

  private aoReceberLote(msg: LoteMsg): void {
    if (!this.gid || msg.gab !== this.gid || msg.de === this.tabId) return;
    if (this.lider) {
      if (this.tabId < msg.de) this.escreverLock(msg.gab, this.deps.agora());
      else this.lider = false;
    }
    const seq = Number.isFinite(Number(msg.seq)) ? Number(msg.seq) : 0;
    if (seq > this.seq) this.seq = seq;
    const arm = this.lerDesde(msg.gab);
    if (arm !== null) {
      this.desde = this.desde === null ? arm : Math.max(this.desde, arm);
    }
    for (const col of Array.isArray(msg.cols) ? msg.cols : []) {
      if (typeof col !== 'string') continue;
      if (col === 'empresas') {
        this.notificarEmpresas({ seq, updatedAt: seq });
        try { this.deps.aoNotificarLocal('empresas'); } catch { /* noop */ }
        continue;
      }
      const itens = this.lerCache(col);
      this.notificarSubs(col, itens);
      if (col === 'meta') this.notificarMeta(itens);
    }
  }

  private notificarSubs(col: string, itens: Record<string, unknown>[]): void {
    const cbs = this.subs.get(col);
    if (cbs) {
      for (const cb of [...cbs]) {
        try { cb(itens); } catch { /* subscritor partido não para o motor */ }
      }
    }
    try { this.deps.aoNotificarLocal(col); } catch { /* noop */ }
  }

  private notificarMeta(itens: Record<string, unknown>[]): void {
    if (this.subsMeta.size === 0) return;
    const porId = new Map<string, Record<string, unknown>>();
    for (const it of itens) {
      const id = idDoItem(it);
      if (id !== null) porId.set(id, it);
    }
    for (const [nome, cbs] of this.subsMeta) {
      const item = porId.get(nome) ?? null;
      for (const cb of [...cbs]) {
        try { cb(item); } catch { /* noop */ }
      }
    }
  }

  private notificarEmpresas(ev: EventoEmpresasSync): void {
    for (const cb of [...this.subsEmpresas]) {
      try { cb(ev); } catch { /* noop */ }
    }
  }

  private programarProximo(ms?: number): void {
    if (!this.iniciado) return;
    if (this.timer !== null) {
      try { this.deps.cancelarAgendamento(this.timer); } catch { /* noop */ }
      this.timer = null;
    }
    const atraso = ms ?? proximoIntervaloMs(this.deps.visivel(), this.falhas);
    this.timer = this.deps.agendar(() => {
      this.timer = null;
      void this.ciclo();
    }, atraso);
  }

  private async ciclo(): Promise<void> {
    if (!this.iniciado) return;
    if (this.garantirGid()) {
      try { await this.poll(); } catch { /* poll já contabiliza falhas */ }
    }
    if (this.iniciado) this.programarProximo();
  }

  private garantirGid(): string | null {
    if (this.encerrado) return null;
    if (!this.gid) {
      const g = this.deps.gidAtual();
      if (g) {
        this.gid = g;
        this.carregarEstado();
      }
    }
    return this.gid;
  }

  // ── API pública do motor ─────────────────────────────────────────────────────

  iniciar(): void {
    if (this.iniciado) {
      if (this.timer === null && !this.pollando && this.garantirGid()) this.programarProximo(0);
      return;
    }
    this.encerrado = false;
    this.iniciado = true;
    this.garantirCanal();
    if (this.deps.anexarAmbiente) {
      try {
        this.ambienteLimpo = this.deps.anexarAmbiente({
          aoTrocarVisibilidade: () => {
            if (!this.iniciado) return;
            this.programarProximo();
          },
          aoVoltarOnline: () => {
            if (this.iniciado && this.garantirGid()) void this.kickSync();
          },
          aoTrocarGabinete: (gid) => {
            this.selecionarGabinete(gid);
          },
          aoSairSessao: () => this.aoSairSessao(),
        });
      } catch {
        this.ambienteLimpo = null;
      }
    }
    if (this.garantirGid()) this.programarProximo(0);
  }

  parar(): void {
    if (this.timer !== null) {
      try { this.deps.cancelarAgendamento(this.timer); } catch { /* noop */ }
      this.timer = null;
    }
    if (this.ambienteLimpo) {
      try { this.ambienteLimpo(); } catch { /* noop */ }
      this.ambienteLimpo = null;
    }
    if (this.gid) {
      this.liberarLock(this.gid);
      try { this.canal?.enviar({ t: 'sai', de: this.tabId, gab: this.gid } satisfies SaiMsg); } catch { /* noop */ }
    }
    if (this.canal) {
      try { this.canal.fechar(); } catch { /* noop */ }
      this.canal = null;
    }
    this.iniciado = false;
    this.lider = false;
  }

  /**
   * Reação ao evento `estudo360:gabinete-switch`: só continua em D1 se o novo
   * gabinete tiver backend `d1`; um gabinete `firestore` pára o motor D1.
   */
  private selecionarGabinete(gid: string | null): void {
    if (!gid) { this.trocarGabinete(null); return; }
    const emCache = backendEmCache(gid);
    if (emCache === 'd1') { this.trocarGabinete(gid); return; }
    if (emCache === 'firestore') { this.trocarGabinete(null); return; }
    void lerBackend(gid)
      .then((backend) => {
        if (backend === 'd1') this.trocarGabinete(gid);
        else this.trocarGabinete(null);
      })
      .catch(() => this.trocarGabinete(null));
  }

  /** Troca de gabinete (evento `estudo360:gabinete-switch` ou logout com null). */
  trocarGabinete(gid: string | null): void {
    const novo = gid || null;
    if (novo === this.gid) return;
    const anterior = this.gid;
    if (anterior) {
      this.liberarLock(anterior);
      try { this.canal?.enviar({ t: 'sai', de: this.tabId, gab: anterior } satisfies SaiMsg); } catch { /* noop */ }
    }
    if (this.timer !== null) {
      try { this.deps.cancelarAgendamento(this.timer); } catch { /* noop */ }
      this.timer = null;
    }
    this.gid = novo;
    this.lider = false;
    this.falhas = 0;
    this.seq = 0;
    this.desde = null;
    if (novo) {
      this.encerrado = false;
      this.carregarEstado();
    }
    if (this.iniciado && novo) this.programarProximo(0);
  }

  /** Logout/troca de conta: pára o motor e esquece o gabinete e subscritores. */
  sairDaSessao(): void {
    this.parar();
    this.encerrado = true;
    this.gid = null;
    this.desde = null;
    this.seq = 0;
    this.falhas = 0;
    this.lider = false;
    this.subs.clear();
    this.subsMeta.clear();
    this.subsEmpresas.clear();
  }

  private aoSairSessao(): void {
    this.sairDaSessao();
  }

  /** Backoff/intervalo que será usado no próximo agendamento. */
  proximoAtrasoMs(): number {
    return proximoIntervaloMs(this.deps.visivel(), this.falhas);
  }

  estado(): EstadoSync {
    return {
      gabineteId: this.gid,
      seq: this.seq,
      desde: this.desde,
      falhas: this.falhas,
      lider: this.lider,
      ativo: this.iniciado,
      proximoAtrasoMs: this.proximoAtrasoMs(),
    };
  }

  /** Um ciclo de sincronização (snapshot completo se não há `desde`; senão delta). */
  poll(): Promise<boolean> {
    if (this.pollando) return this.pollando;
    const gid = this.garantirGid();
    if (!gid) return Promise.resolve(false);
    let p: Promise<boolean>;
    p = this.executarPoll(gid).finally(() => {
      if (this.pollando === p) this.pollando = null;
    });
    this.pollando = p;
    return p;
  }

  private async executarPoll(gid: string): Promise<boolean> {
    this.garantirCanal();
    const agora = this.deps.agora();
    if (!this.tentarLiderar(gid, agora)) return false;
    try {
      if (this.desde === null) await this.sincronizarSnapshot(gid);
      else await this.sincronizarDelta(gid);
      this.falhas = 0;
      return true;
    } catch {
      if (this.gid === gid) this.falhas = Math.min(1000, this.falhas + 1);
      return false;
    }
  }

  private async sincronizarSnapshot(gid: string): Promise<void> {
    const todos: SnapshotDoc[] = [];
    let seq = 0;
    let cursor: string | null = null;
    for (let pagina = 0; pagina < 10_000; pagina++) {
      const r = await this.deps.obterSnapshot({
        gabinete: gid,
        limit: LIMITE_PAGINA,
        ...(cursor ? { cursor } : {}),
      });
      if (this.gid !== gid) return;
      if (pagina === 0) seq = Number.isFinite(Number(r.seq)) ? Number(r.seq) : 0;
      for (const d of r.docs || []) todos.push(d);
      if (!r.hasMore) break;
      const prox = r.cursor || null;
      if (!prox || prox === cursor) break;
      cursor = prox;
    }
    if (this.gid !== gid) return;
    const alteradas = this.aplicarSnapshotCompleto(gid, todos);
    this.gravarDesde(gid, seq);
    this.seq = Math.max(this.seq, seq);
    this.desde = seq;
    if (alteradas.length) {
      try { this.canal?.enviar({ t: 'lote', de: this.tabId, gab: gid, seq, cols: alteradas } satisfies LoteMsg); } catch { /* noop */ }
    }
  }

  private async sincronizarDelta(gid: string): Promise<void> {
    let desde = this.desde ?? 0;
    for (let pagina = 0; pagina < 10_000; pagina++) {
      const r = await this.deps.obterSnapshot({ gabinete: gid, desde, limit: LIMITE_PAGINA });
      if (this.gid !== gid) return;
      if (r.reset) {
        await this.sincronizarSnapshot(gid);
        return;
      }
      const docs = r.docs || [];
      const seqResp = Number.isFinite(Number(r.seq)) ? Math.max(desde, Number(r.seq)) : desde;
      const alteradas = this.aplicarDelta(gid, docs, seqResp);
      const avancou = seqResp > desde;
      if (avancou) {
        desde = seqResp;
        this.gravarDesde(gid, desde);
        this.desde = desde;
      }
      this.seq = Math.max(this.seq, desde);
      if (alteradas.length) {
        try { this.canal?.enviar({ t: 'lote', de: this.tabId, gab: gid, seq: desde, cols: alteradas } satisfies LoteMsg); } catch { /* noop */ }
      }
      if (!r.hasMore) break;
      // Sem progresso de cursor e sem docs: evita ciclo infinito se o servidor insistir.
      if (!avancou && docs.length === 0) break;
      if (!avancou && pagina > 0) break;
    }
  }

  private aplicarSnapshotCompleto(gid: string, todos: SnapshotDoc[]): string[] {
    const ops = this.deps.listOps();
    const mapas = new Map<string, Map<string, Record<string, unknown>>>();
    for (const col of COLS_SYNC) mapas.set(col, new Map());
    for (const d of todos) {
      if (!d || typeof d.col !== 'string' || typeof d.id !== 'string') continue;
      const col = d.col;
      const mapa = mapas.get(col);
      if (!mapa) continue;
      if (d.op === 'delete') continue;
      if (!d.data || typeof d.data !== 'object') continue;
      mapa.set(d.id, { ...d.data, id: d.id });
    }
    const alteradas: string[] = [];
    for (const col of COLS_SYNC) {
      const base = [...(mapas.get(col)?.values() ?? [])];
      const finais = ordenarItens(mesclarPendentes(base, col, gid, ops));
      const antigos = this.lerCache(col);
      const mudou = JSON.stringify(antigos) !== JSON.stringify(finais);
      if (mudou) this.gravarCache(col, finais);
      if (mudou) {
        alteradas.push(col);
        this.notificarSubs(col, finais);
      }
      if (col === 'meta') this.notificarMeta(finais);
    }
    return alteradas;
  }

  private aplicarDelta(gid: string, docs: SnapshotDoc[], seqAtual: number): string[] {
    const ops = this.deps.listOps();
    const porCol = new Map<string, SnapshotDoc[]>();
    const empresasDocs: SnapshotDoc[] = [];
    for (const d of docs) {
      if (!d || typeof d.col !== 'string' || typeof d.id !== 'string') continue;
      if (d.col === 'empresas') { empresasDocs.push(d); continue; }
      if (!(COLS_SYNC as readonly string[]).includes(d.col)) continue;
      const lista = porCol.get(d.col) ?? [];
      lista.push(d);
      porCol.set(d.col, lista);
    }
    const alteradas: string[] = [];
    for (const [col, lista] of porCol) {
      const atuais = this.lerCache(col);
      const mapa = new Map<string, Record<string, unknown>>();
      for (const it of atuais) {
        const id = idDoItem(it);
        if (id !== null) mapa.set(id, it);
      }
      for (const d of lista) {
        if (d.op === 'delete') mapa.delete(d.id);
        else if (d.data && typeof d.data === 'object') mapa.set(d.id, { ...d.data, id: d.id });
        else mapa.delete(d.id);
      }
      const finais = ordenarItens(mesclarPendentes([...mapa.values()], col, gid, ops));
      const mudou = JSON.stringify(atuais) !== JSON.stringify(finais);
      if (!mudou) continue;
      this.gravarCache(col, finais);
      alteradas.push(col);
      this.notificarSubs(col, finais);
      if (col === 'meta') this.notificarMeta(finais);
    }
    if (empresasDocs.length) {
      alteradas.push('empresas');
      this.notificarEmpresas({
        seq: seqAtual,
        updatedAt: Math.max(...empresasDocs.map((d) => Number(d.updatedAt) || 0)),
      });
    }
    return alteradas;
  }

  // ── Subscritores ─────────────────────────────────────────────────────────────

  assinarColecao<T>(col: string, cb: (items: T[]) => void): () => void {
    const conjunto = this.subs.get(col) ?? new Set<(items: Record<string, unknown>[]) => void>();
    const adaptado = (items: Record<string, unknown>[]) => cb(items as unknown as T[]);
    conjunto.add(adaptado);
    this.subs.set(col, conjunto);
    this.garantirGid();
    if (this.gid) {
      try { cb(this.lerCache(col) as unknown as T[]); } catch { /* noop */ }
    }
    return () => {
      conjunto.delete(adaptado);
      if (conjunto.size === 0) this.subs.delete(col);
    };
  }

  assinarMeta(nome: string, cb: (data: Record<string, unknown> | null) => void): () => void {
    const conjunto = this.subsMeta.get(nome) ?? new Set<(data: Record<string, unknown> | null) => void>();
    conjunto.add(cb);
    this.subsMeta.set(nome, conjunto);
    this.garantirGid();
    if (this.gid) {
      const item = this.lerCache('meta').find((m) => idDoItem(m) === nome) ?? null;
      if (item) {
        try { cb(item); } catch { /* noop */ }
      }
    }
    return () => {
      conjunto.delete(cb);
      if (conjunto.size === 0) this.subsMeta.delete(nome);
    };
  }

  assinarEmpresas(cb: (ev: EventoEmpresasSync) => void): () => void {
    this.subsEmpresas.add(cb);
    return () => { this.subsEmpresas.delete(cb); };
  }

  // ── Leitura / kick ───────────────────────────────────────────────────────────

  async fetchAll<T>(col: string): Promise<T[]> {
    try {
      if (this.garantirGid()) await this.poll();
    } catch { /* offline: devolve cache */ }
    return this.gid ? (this.lerCache(col) as unknown as T[]) : [];
  }

  async kickSync(): Promise<void> {
    if (!this.garantirGid()) return;
    if (this.iniciado && this.timer !== null) {
      try { this.deps.cancelarAgendamento(this.timer); } catch { /* noop */ }
      this.timer = null;
    }
    try { await this.poll(); } catch { /* noop */ }
    if (this.iniciado) this.programarProximo();
  }
}

// ─── Dependências de browser + singleton ─────────────────────────────────────

function storageBrowser(): StorageLike | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch { /* storage bloqueado */ }
  return null;
}

function gidAtualBrowser(): string | null {
  const uid = auth.currentUser?.uid;
  if (!uid) return null;
  try {
    const v = loadFromStorage<string | null>('gabinete:activeId:' + uid, null)
      ?? loadFromStorage<string | null>('gabinete:activeId', null)
      ?? loadFromStorage<string | null>('gabinete:officeId', null);
    if (v && typeof v === 'string' && v.length >= 3 && v !== 'shared') return v;
  } catch { /* storage bloqueado */ }
  return uid;
}

function criarCanalBrowser(): CanalDb | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  try {
    const bc = new BroadcastChannel(CANAL_DB);
    let ouvinte: ((msg: unknown) => void) | null = null;
    bc.onmessage = (ev: MessageEvent) => {
      if (ouvinte) {
        try { ouvinte(ev.data); } catch { /* noop */ }
      }
    };
    return {
      enviar: (msg) => { try { bc.postMessage(msg); } catch { /* noop */ } },
      aoReceber: (cb) => { ouvinte = cb; },
      fechar: () => { try { bc.close(); } catch { /* noop */ } },
    };
  } catch {
    return null;
  }
}

function notificarLocalBrowser(col: string): void {
  try {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent('estudo360:gabinete-local-update', { detail: { col } }));
    if (col === 'empresas') window.dispatchEvent(new CustomEvent('estudo360:empresas-updated'));
  } catch { /* noop */ }
}

function anexarAmbienteBrowser(handlers: AmbienteHandlers): () => void {
  if (typeof window === 'undefined') return () => {};
  const onOnline = () => handlers.aoVoltarOnline();
  const onSwitch = (ev: Event) => {
    const detalhe = (ev as CustomEvent<{ id?: string | null }>).detail;
    handlers.aoTrocarGabinete(detalhe?.id ?? null);
  };
  const onVis = () => handlers.aoTrocarVisibilidade();
  window.addEventListener('online', onOnline);
  window.addEventListener('estudo360:gabinete-switch', onSwitch as EventListener);
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
  let unsubAuth: (() => void) | null = null;
  try {
    let primeira = true;
    unsubAuth = onAuthStateChanged(auth, (u) => {
      if (primeira) { primeira = false; return; }
      if (!u) handlers.aoSairSessao();
    });
  } catch { unsubAuth = null; }
  return () => {
    try { window.removeEventListener('online', onOnline); } catch { /* noop */ }
    try { window.removeEventListener('estudo360:gabinete-switch', onSwitch as EventListener); } catch { /* noop */ }
    try { if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis); } catch { /* noop */ }
    try { unsubAuth?.(); } catch { /* noop */ }
  };
}

function depsBrowser(): SyncEngineDeps {
  return {
    obterSnapshot,
    listOps,
    gidAtual: gidAtualBrowser,
    storage: storageBrowser(),
    agora: () => Date.now(),
    agendar: (fn, ms) => setTimeout(fn, ms),
    cancelarAgendamento: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    criarCanal: criarCanalBrowser,
    aoNotificarLocal: notificarLocalBrowser,
    visivel: () => (typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'),
    anexarAmbiente: anexarAmbienteBrowser,
  };
}

let enginePadrao: SyncEngine | null = null;

export function obterSyncEngine(): SyncEngine {
  if (!enginePadrao) enginePadrao = new SyncEngine(depsBrowser());
  return enginePadrao;
}

/** Só para testes: fecha e esquece o singleton de browser. */
export function reiniciarSyncEnginePadrao(): void {
  try { enginePadrao?.parar(); } catch { /* noop */ }
  enginePadrao = null;
}

export function assinarColecao<T>(col: string, cb: (items: T[]) => void): () => void {
  const engine = obterSyncEngine();
  engine.iniciar();
  return engine.assinarColecao(col, cb);
}

export function assinarMeta(nome: string, cb: (data: Record<string, unknown> | null) => void): () => void {
  const engine = obterSyncEngine();
  engine.iniciar();
  return engine.assinarMeta(nome, cb);
}

export function assinarEmpresas(cb: (ev: EventoEmpresasSync) => void): () => void {
  const engine = obterSyncEngine();
  engine.iniciar();
  return engine.assinarEmpresas(cb);
}

export async function fetchAllSync<T>(col: string): Promise<T[]> {
  const engine = obterSyncEngine();
  engine.iniciar();
  return engine.fetchAll<T>(col);
}

export function kickSync(): void {
  const engine = obterSyncEngine();
  engine.iniciar();
  void engine.kickSync();
}

/** O gabinete está em D1 (decisão já em cache)? Útil para chamadores síncronos. */
export function estaEmD1(gid?: string | null): boolean {
  const alvo = gid ?? obterSyncEngine().gabineteId;
  return !!alvo && (backendEmCache(alvo) as BackendNome | null) === 'd1';
}
