/**
 * Gabinete — camada de gestão reliable + live.
 * Tudo fica sempre gravado: Firestore (live) + IndexedDB cache (offline) + localStorage fallback.
 * Coleções: gabinete/{officeId}/clientes | tarefas | obrigacoes | cofre | documentos | colaboradores
 */
import {
  collection, doc, setDoc, deleteDoc, getDoc, getDocs, writeBatch, onSnapshot,
  query, orderBy, where, serverTimestamp, Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, auth } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';
import { separarDependentes } from './lixeira';
import { nifAgrupavel } from './nif';
import { fundirFichas } from './gabineteMerge';
import { logAudit } from './audit';
import { beginWrite, endWrite, enqueueOp, listOps, dropOp, bumpTries, saveOps, clearSyncError, mergeQueueAfterFlush } from './sync';
import { tarefaFromAssunto, type AssuntoLegacy } from './gabineteSelectors';
import type { CofreCipher } from './cofreCrypto';
import { gruposCofreDuplicadas, type CofreGrupoDuplicado } from './cofreDedupe';
import { CALENDARIO_FISCAL_2026 } from './calendarioFiscal2026';

// ─── OfficeId (tenant) ───────────────────────────────────────────────────────
export const GABINETE_SHARED_ID = 'shared';
/** Retorna o gabineteId ativo (multi-gabinete) ou o uid legado.
 *  Lê de `gabinetes.ts:ACTIVE_KEY` (por utilizador). Fallback = uid para não quebrar
 *  quem ainda não tem gabinete ativo (legado gabinete/{uid}). */
export function getGabineteOfficeId(): string {
  const uid = auth.currentUser?.uid;
  // Sem sessão ativa não rebenta: usa o espaço partilhado (local) para a UI e os
  // caches continuarem a funcionar sem ErrorBoundary. As escritas em Firestore
  // falham em silêncio (regras) e o cache local mantém-se.
  if (!uid) return GABINETE_SHARED_ID;
  try {
    const v = loadFromStorage<string | null>('gabinete:activeId:' + uid, null)
           ?? loadFromStorage<string | null>('gabinete:activeId', null)
           ?? loadFromStorage<string | null>('gabinete:officeId', null);
    if (v && typeof v === 'string' && v.length >= 3) return v;
  } catch {}
  return uid;
}
/** Usado só na migração legada shared → uid/gabinete */
export function getGabineteOfficeIdOrShared(): string {
  const uid = auth.currentUser?.uid;
  if (uid) {
    try {
      const v = loadFromStorage<string | null>('gabinete:activeId:' + uid, null)
             ?? loadFromStorage<string | null>('gabinete:activeId', null)
             ?? loadFromStorage<string | null>('gabinete:officeId', null);
      if (v && typeof v === 'string' && v.length >= 3) return v;
    } catch {}
    return uid;
  }
  return (loadFromStorage<string>('gabinete:officeId', GABINETE_SHARED_ID) as string) || GABINETE_SHARED_ID;
}
export function setGabineteOfficeId(id: string) { saveToStorage('gabinete:officeId', id); }

/** Migra uma vez dados legados de gabinete/shared/* para gabinete/{uid}/* */
export async function migrateGabineteSharedToUser(): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const markerKey = `gabinete:migrated:${uid}`;
  if (loadFromStorage<boolean>(markerKey, false)) return;
  try {
    const cols = ['clientes','tarefas','obrigacoes','cofre','colaboradores','conversas','modelos','envios','tempos','actas'];
    for (const col of cols) {
      const snap = await getDocs(collection(db, `gabinete/${GABINETE_SHARED_ID}/${col}`)).catch(()=>null);
      if (!snap || snap.empty) continue;
      // Se o destino já tem dados, não sobrescreve
      const destSnap = await getDocs(collection(db, `gabinete/${uid}/${col}`)).catch(()=>null);
      if (destSnap && !destSnap.empty) continue;
      const batch = writeBatch(db);
      snap.forEach(d => {
        batch.set(doc(db, `gabinete/${uid}/${col}`, d.id), d.data(), { merge: true });
      });
      await batch.commit();
    }
    saveToStorage(markerKey, true);
  } catch (e) {
    console.warn('[gabinete] migração shared→uid falhou:', e);
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
}
function colPath(col: string): string {
  return `gabinete/${getGabineteOfficeId()}/${col}`;
}
function lsKey(col: string): string { return `gabinete:${getGabineteOfficeId()}:${col}`; }

function readCache<T>(col: string, fallback: T[]): T[] {
  return loadFromStorage<T[]>(lsKey(col), fallback) ?? fallback;
}
function writeCache<T>(col: string, data: T[]): boolean {
  return saveToStorage(lsKey(col), data);
}

/** Avisa a UI local (offline/sem snapshot) de que o cache mudou. */
function notificarAtualizacaoLocal(col: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('estudo360:gabinete-local-update', { detail: { col } }));
    }
  } catch {}
}

/** Remove campos `undefined` (o Firestore rejeita) e serializa valores limpos. */
function sanitizeForFirestore<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (v === undefined) continue;          // Firestore: unsupported field value: undefined
    // Sentinels do Firestore (deleteField/serverTimestamp) têm de passar intactos.
    const sentinel = v && typeof v === 'object' && typeof (v as { _methodName?: unknown })._methodName === 'string';
    out[k] = v === null ? null : (sentinel ? v : (typeof v === 'object' ? sanitizeForFirestore(v) : v));
  }
  return out as T;
}

async function safeSetDoc(path: string, id: string, data: unknown): Promise<void> {
  // Cache local primeiro (optimistic, offline-first)
  // Firestore depois (live)
  try {
    const payload = sanitizeForFirestore({ ...data as object, _updatedAt: Date.now(), _updatedAtServer: serverTimestamp() });
    await setDoc(doc(db, path, id), payload, { merge: true });
    window.dispatchEvent(new CustomEvent('estudo360:cloud-sync', { detail: { ok: true } }));
  } catch (e) {
    console.warn(`[gabinete] setDoc falhou ${path}/${id}:`, e);
    window.dispatchEvent(new CustomEvent('estudo360:cloud-sync', { detail: { ok: false, reason: String(e) } }));
    // Mesmo sem rede, o cache já tem o dado — o sync volta a tentar quando houver snapshot
    throw e;
  }
}
async function safeDeleteDoc(path: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, path, id));
    window.dispatchEvent(new CustomEvent('estudo360:cloud-sync', { detail: { ok: true } }));
  } catch (e) {
    console.warn(`[gabinete] deleteDoc falhou ${path}/${id}:`, e);
    window.dispatchEvent(new CustomEvent('estudo360:cloud-sync', { detail: { ok: false, reason: String(e) } }));
    throw e;
  }
}

/**
 * Escrita local-first: dispara para Firestore em background e devolve já.
 * Se o servidor rejeitar/falhar, a operação fica na outbox com repetição.
 */
/** Uma escrita que teve sucesso torna obsoletas as operações pendentes mais
 *  antigas para o mesmo documento — reenviá-las repunha dados velhos por cima
 *  do que acabou de ser gravado. */
function limparPendentesAnteriores(path: string, id: string, ate: number): void {
  const fila = listOps();
  if (fila.length === 0) return;
  const restantes = fila.filter((o) => !(o.path === path && o.docId === id && o.at <= ate));
  if (restantes.length !== fila.length) saveOps(restantes);
}
export function queueSet(path: string, id: string, data: unknown): void {
  beginWrite();
  const inicio = Date.now();
  const gid = getGabineteOfficeId();
  safeSetDoc(path, id, data)
    .then(() => { endWrite(); limparPendentesAnteriores(path, id, inicio); })
    .catch((e) => { endWrite(e); enqueueOp({ kind: 'set', path, docId: id, data, gabineteId: gid }); });
}
export function queueRemove(path: string, id: string): void {
  beginWrite();
  const inicio = Date.now();
  const gid = getGabineteOfficeId();
  safeDeleteDoc(path, id)
    .then(() => { endWrite(); limparPendentesAnteriores(path, id, inicio); })
    .catch((e) => { endWrite(e); enqueueOp({ kind: 'delete', path, docId: id, gabineteId: gid }); });
}

/** Repete as operações pendentes da outbox. Devolve quantas ficaram resolvidas. */
export async function flushOutbox(): Promise<number> {
  const ops = listOps();
  if (ops.length === 0) { clearSyncError(); return 0; }
  let remaining = ops;
  let done = 0;
  const ativo = getGabineteOfficeId();
  for (const op of ops) {
    // Operação de outro gabinete (offline → troca de gabinete → online):
    // fica na fila até voltar lá; escrever aqui poluiria outro gabinete.
    const opGabinete = (op as { gabineteId?: string }).gabineteId;
    if (opGabinete && opGabinete !== ativo) continue;
    beginWrite();
    try {
      if (op.kind === 'set') await safeSetDoc(op.path, op.docId, op.data);
      else await safeDeleteDoc(op.path, op.docId);
      remaining = dropOp(remaining, op.id);
      done++;
      endWrite();
    } catch (e) {
      const code = (e as { code?: string })?.code || '';
      if (code === 'permission-denied' || code === 'invalid-argument') {
        // Erro permanente: repetir a cada 45 s só queima quota. Descarta,
        // avisa e repõe a coleção a partir do servidor para a UI não mentir.
        remaining = dropOp(remaining, op.id);
        endWrite(`Escrita recusada pelo servidor (${code}); operação removida da fila.`);
        const col = op.path.split('/')[1];
        if (col) {
          try {
            await fetchAll(col);
            notificarAtualizacaoLocal(col);
          } catch { /* offline: fica o cache */ }
        }
      } else {
        remaining = bumpTries(remaining, op.id);
        endWrite(e);
      }
    }
  }
  remaining = mergeQueueAfterFlush(ops, listOps(), remaining);
  saveOps(remaining);
  if (remaining.length === 0) clearSyncError();
  return done;
}

// ─── Tipos ───────────────────────────────────────────────────────────────────

// ─── Contactos de Quadros ──────────────────────────────────────────────────
export interface ContactoQuadro {
  id: string;
  nome: string;
  cargo?: string; // ex: Gerente, TOC, Administrativo
  email?: string;
  telefone?: string;
  nif?: string;
  principal?: boolean;
}

// Cliente 360 — espelho leve do EmpresaRecord + gestão
export type ClienteEstado = 'ativo' | 'arquivado';
export type ClienteRegimeIva = 'isencao53' | 'trimestral' | 'mensal';
export type ClienteTipoEntidade = 'ENI' | 'LDA' | 'UNIPESSOAL' | 'OUTRO';
export interface GabineteCliente {
  id: string;
  nome: string;
  nif: string; // 9 dígitos
  email?: string;
  telefone?: string;
  tipoEntidade: ClienteTipoEntidade;
  regimeIva: ClienteRegimeIva;
  regimeContab?: 'simplificado' | 'organizada' | 'nao_aplicavel';
  territorio?: 'continente' | 'madeira' | 'acores';
  municipio?: string;
  caes?: string;
  caeDescricao?: string;
  /** CAE secundários (além do principal). Sem limite legal; a app sugere até 3. */
  caesSecundarios?: string[];
  regimeIrc?: 'geral' | 'simplificado' | 'transparencia';
  tipoSociedade?: string;
  gerentes?: string[];
  nrTrabalhadores?: number;
  inicioAtividade?: number;
  responsavelInterno?: { nome: string; initials: string };
  apoioAdministrativo?: { nome: string; initials: string };
  supervisor?: { nome: string; initials: string };
  orientacoes?: string;
  situacaoAtual?: { texto: string; cor: 'red' | 'green' | 'orange' }[];
  faturacaoAnual?: number;
  responsavelId?: string; // colaborador
  apoioId?: string;
  supervisorId?: string;
  estado: ClienteEstado;
  tags?: string[];
  empresaId?: string; // link para EmpresaRecord existente
  observacoes?: string;
  /** IUC e IMI deste cliente: cada veículo/prédio gera alertas anuais. */
  encargosAnuais?: EncargoAnual[];
  // Fase 1 — novos campos
  contactos?: ContactoQuadro[];
  alertas?: {
    iuc?: number; // ms timestamp do próximo vencimento
    imi?: number;
    seguros?: number;
    certidaoPermanente?: number;
  };
  projectos?: string[];
  avencaMensal?: number;
  avencaPeriodicidade?: 'mensal' | 'trimestral' | 'anual';
  /** Obrigações fiscais ativas deste cliente (ids do OBRIGACOES_CATALOGO). Ausente = todas. */
  obrigacoesAtivas?: string[];
  /** Pilares próprios dos mapas (copy-on-write do catálogo global). Ausente = usa o global. */
  mapas?: { controlo?: PilarCliente[]; rh?: PilarCliente[] };
  /** NIFs encontrados nas cópias fundidas (para confirmar qual é o correto). */
  nifsAlternativos?: string[];
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  deletedAt?: number;
}

// ——— Visão Geral — novas coleções por cliente ———
export interface ContactoGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  nome: string;
  cargo?: string;
  telefone?: string;
  email?: string;
  initials?: string;
  isGerente?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}
export interface AlertaGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  texto: string;
  vencimento?: number; // ms — prazo do alerta
  estado?: 'aberto' | 'resolvido'; // ausente em docs antigos = aberto
  resolvidoEm?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

/** Encargo anual do cliente (IUC por veículo, IMI por prédio). */
export interface EncargoAnual {
  id: string;
  tipo: 'iuc' | 'imi';
  /** Matrícula (IUC) ou identificação do prédio (IMI). */
  descricao: string;
  /** IUC: mês do aniversário da matrícula (1-12). */
  mesMatricula?: number;
  /** Valor anual estimado, em euros (decide as prestações de 2027/2028). */
  valor?: number;
  ativo?: boolean;
}
export interface OcorrenciaGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  data: number;
  autorNome: string;
  autorInitials: string;
  descricao: string;
  createdAt: number;
  deletedAt?: number;
}

// Tarefa / Obrigação
export type TarefaEstado = 'todo' | 'doing' | 'done' | 'atrasada';
export type TarefaTipo = 'tarefa' | 'obrigacao' | 'lembrete';
export type TarefaPrioridade = 'baixa' | 'media' | 'alta' | 'urgente';
export interface Tarefa {
  id: string;
  titulo: string;
  descricao?: string;
  tipo: TarefaTipo;
  estado: TarefaEstado;
  prioridade: TarefaPrioridade;
  clienteId?: string;
  clienteNome?: string;
  responsavelId?: string;
  responsavelNome?: string;
  dataVencimento?: number; // ms
  dataConclusao?: number;
  recorrencia?: 'unica' | 'mensal' | 'trimestral' | 'anual';
  origem: 'manual' | 'obrigacao_auto';
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  /** Tarefa concluída movida para o arquivo (desaparece do kanban). */
  arquivada?: boolean;
  // compat: campo antigo
  tags?: string[];
  deletedAt?: number;
}

// Obrigação fiscal — catálogo + instância por cliente/periodo
export type ObrigacaoEstado = 'pendente' | 'entregue' | 'atrasada' | 'dispensada';
export type ObrigacaoTipo = 'iva' | 'ppc' | 'ies' | 'modelo22' | 'ss' | 'retencao' | 'dossier' | 'outro';

// Catálogo único de obrigações fiscais do Quadro Resumo (PEC abolido — sem entrada 'pec').
// Usado pelo Quadro, pela ficha do cliente e pela geração automática — uma só fonte.
export interface ObrigacaoDef { id: string; label: string; tipos: ObrigacaoTipo[] }
export const OBRIGACOES_CATALOGO_DEFAULT: ObrigacaoDef[] = [
  { id: 'modelo44', label: 'Modelo 44', tipos: ['modelo22', 'dossier'] },
  { id: 'saft', label: 'Envio SAFT', tipos: ['dossier', 'outro'] },
  { id: 'iva', label: 'IVA', tipos: ['iva'] },
  { id: 'ies', label: 'IES', tipos: ['ies'] },
  { id: 'modelo10', label: 'Modelo 10', tipos: ['retencao'] },
  { id: 'dmr', label: 'DMR', tipos: ['retencao', 'ss'] },
  { id: 'ss', label: 'Segurança Social', tipos: ['ss'] },
];
// Compat: export legado mantém default para imports antigos; novo código usa getCatalogo()
export const OBRIGACOES_CATALOGO: ObrigacaoDef[] = OBRIGACOES_CATALOGO_DEFAULT;

// ─── Meta (catálogos + filtros) — persistência real + leitura live ───────────
// Estes 6 documentos gravavam em Firestore mas nunca eram lidos de volta: num
// browser novo (ou depois de limpar o cache) pilares e filtros desapareciam.
// Agora há subscrição live de `gabinete/{officeId}/meta/*` (ver startGabineteMetaSync).
export type MetaDocName =
  | 'catalogoObrigacoes' | 'catalogoMapaControlo' | 'catalogoMapaRH'
  | 'quadroVisiveis' | 'mapaControloVisiveis' | 'mapaRHVisiveis';

const META_EVENTOS: Record<MetaDocName, string> = {
  catalogoObrigacoes: 'estudo360:catalogo-updated',
  catalogoMapaControlo: 'estudo360:mapa-controlo-updated',
  catalogoMapaRH: 'estudo360:mapa-rh-updated',
  quadroVisiveis: 'estudo360:quadro-visiveis-updated',
  mapaControloVisiveis: 'estudo360:mapa-controlo-visiveis-updated',
  mapaRHVisiveis: 'estudo360:mapa-rh-visiveis-updated',
};
const META_DOCS = Object.keys(META_EVENTOS) as MetaDocName[];
const ehVisiveis = (n: MetaDocName) => n.endsWith('Visiveis');

function metaLsKey(n: MetaDocName): string {
  try { return `gabinete:${getGabineteOfficeId()}:${n}`; } catch { return `gabinete:shared:${n}`; }
}
function metaTsLsKey(n: MetaDocName): string { return `${metaLsKey(n)}:ts`; }

/** Lê o valor meta em localStorage (array; null = nunca gravado neste browser). */
function readMetaLs<T>(n: MetaDocName): T[] | null {
  try {
    const raw = localStorage.getItem(metaLsKey(n));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch { return null; }
}

function normalizeVisiveis(ids: unknown): string[] | null {
  if (!Array.isArray(ids)) return null;
  const clean = ids.filter((x): x is string => typeof x === 'string');
  return clean.length ? clean : null;
}

function dispatchMeta(n: MetaDocName, list: unknown[] | null): void {
  try {
    const detail = ehVisiveis(n) ? { ids: normalizeVisiveis(list) } : { items: list ?? [] };
    window.dispatchEvent(new CustomEvent(META_EVENTOS[n], { detail } as unknown as Event));
  } catch {}
}

/** Empurra um valor local para o Firestore (sem tocar em localStorage/eventos). */
function pushMeta(n: MetaDocName, list: unknown[]): void {
  try {
    const officeId = getGabineteOfficeId();
    const payload = ehVisiveis(n) ? { ids: list } : { items: list };
    setDoc(doc(db, `gabinete/${officeId}/meta`, n), { ...payload, updatedAt: Date.now(), _updatedAt: Date.now() } as unknown as Record<string, unknown>, { merge: true }).catch(()=>{});
  } catch {}
}

/** Grava meta nos 3 sítios: localStorage + Firestore + evento para a UI. */
export function writeMeta(n: MetaDocName, list: unknown[]): void {
  try {
    localStorage.setItem(metaLsKey(n), JSON.stringify(list));
    localStorage.setItem(metaTsLsKey(n), String(Date.now()));
  } catch {}
  dispatchMeta(n, list);
  pushMeta(n, list);
}

/** Liga a leitura live dos 6 docs meta. Devolve a função que desliga. */
export function startGabineteMetaSync(): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  for (const name of META_DOCS) {
    try {
      const ref = doc(db, `gabinete/${getGabineteOfficeId()}/meta`, name);
      const unsub = onSnapshot(ref, (snap) => {
        const data = snap.data() as { items?: unknown[]; ids?: unknown[]; _updatedAt?: number } | undefined;
        const local = readMetaLs<unknown>(name);
        // sem doc remoto: empurra o que existe localmente (nada se perde)
        if (!data) { if (local && local.length) pushMeta(name, local); return; }
        const incoming = ehVisiveis(name) ? data.ids : data.items;
        if (!Array.isArray(incoming)) return;
        if (JSON.stringify(incoming) === (local ? JSON.stringify(local) : null)) return;
        const localTs = Number(localStorage.getItem(metaTsLsKey(name)) || 0);
        const remoteTs = Number(data._updatedAt || 0);
        // remoto mais antigo do que uma alteração local ainda não sincronizada:
        // mantém o local e volta a empurrá-lo
        if (local && local.length && localTs && remoteTs && remoteTs < localTs) { pushMeta(name, local); return; }
        try {
          localStorage.setItem(metaLsKey(name), JSON.stringify(incoming));
          localStorage.setItem(metaTsLsKey(name), String(Math.max(localTs, remoteTs) || Date.now()));
        } catch {}
        dispatchMeta(name, incoming);
      }, (err) => console.warn(`[gabinete] meta ${name} onSnapshot:`, err));
      unsubs.push(unsub);
    } catch (e) {
      console.warn(`[gabinete] meta ${name} subscribe falhou:`, e);
    }
  }
  return () => { for (const u of unsubs) { try { u(); } catch {} } };
}

// ─── Catálogo persistente (localStorage + Firestore meta) ────────────────────
export function getCatalogo(): ObrigacaoDef[] {
  const parsed = readMetaLs<ObrigacaoDef>('catalogoObrigacoes');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown) => x && typeof (x as ObrigacaoDef).id === 'string' && typeof (x as ObrigacaoDef).label === 'string' && Array.isArray((x as ObrigacaoDef).tipos));
    if (valid.length) return valid;
  }
  return [...OBRIGACOES_CATALOGO_DEFAULT];
}
export function setCatalogo(list: ObrigacaoDef[]): void {
  const clean = list.filter(x => x && typeof x.id === 'string' && typeof x.label === 'string');
  writeMeta('catalogoObrigacoes', clean);
}
export async function addCatalogoDef(label: string): Promise<ObrigacaoDef> {
  const cleanLabel = label.trim();
  if (!cleanLabel) throw new Error('Nome vazio');
  if (cleanLabel.length > 40) throw new Error('Nome muito longo (máx 40)');
  const cur = getCatalogo();
  const slug = cleanLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,24) || `obr_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===slug)) throw new Error('Já existe obrigação com esse id');
  if (cur.some(c=>c.label.toLowerCase()===cleanLabel.toLowerCase())) throw new Error('Já existe obrigação com esse nome');
  const def: ObrigacaoDef = { id: slug, label: cleanLabel, tipos: ['outro'] as ObrigacaoTipo[] };
  const next = [...cur, def];
  setCatalogo(next);
  // Propaga aos clientes e ao filtro global: sem isto, um cliente com lista
  // explícita de obrigações nunca mostraria a linha nova no quadro.
  try {
    for (const cli of listClientesCache()) {
      const ativas = [...new Set([...getObrigacoesAtivas(cli), slug])];
      await upsertCliente({ ...cli, obrigacoesAtivas: ativas });
    }
  } catch {}
  try {
    const vis = getQuadroVisiveis();
    if (vis && !vis.includes(slug)) setQuadroVisiveis([...vis, slug]);
  } catch {}
  try { logAudit('add_catalogo', cleanLabel, { id: slug }); } catch {}
  return def;
}
export async function deleteCatalogoDef(id: string): Promise<void> {
  const cur = getCatalogo();
  if (cur.length <= 1) throw new Error('Tem de ficar pelo menos uma obrigação');
  const next = cur.filter(c=>c.id!==id);
  if (next.length===cur.length) throw new Error('Não encontrada');
  setCatalogo(next);
  try {
    const clientes = listClientesCache();
    for (const cli of clientes) {
      if (cli.obrigacoesAtivas?.includes(id)) {
        const cleaned = cli.obrigacoesAtivas.filter(x=>x!==id);
        const fallback = cleaned.length ? cleaned : next.map(x=>x.id);
        await upsertCliente({ ...cli, obrigacoesAtivas: fallback });
      }
    }
  } catch {}
  try { logAudit('delete_catalogo', id); } catch {}
}
export function resetCatalogo(): void { setCatalogo([...OBRIGACOES_CATALOGO_DEFAULT]); try { logAudit('reset_catalogo', `${OBRIGACOES_CATALOGO_DEFAULT.length} itens`); } catch {} }

// ─── Mapas — catálogos persistentes dos pilares ──────────────────────────────
export interface MapaPilarDef { id: string; labelShort: string; labelFull: string; tipos: ObrigacaoTipo[] }
/** Pilar no contexto de um cliente: pode ser desligado sem apagar. */
export interface PilarCliente extends MapaPilarDef { ativo: boolean }
export const MAPA_CONTROLO_DEFAULT: MapaPilarDef[] = [
  { id:'docfalta',  labelShort:'Gestão Doc.',  labelFull:'Gestão Doc. em Falta',     tipos:['dossier','outro'] },
  { id:'vendas',    labelShort:'Vendas',       labelFull:'Vendas/Recebimentos',      tipos:['iva','dossier'] },
  { id:'compras',   labelShort:'Compras',      labelFull:'Compras/Pagamentos',       tipos:['iva','dossier'] },
  { id:'salarios',  labelShort:'Salários',     labelFull:'Interface Salários',       tipos:['retencao','ss'] },
  { id:'aft',       labelShort:'AFT',          labelFull:'AFT - Aquisição/Alienação',tipos:['dossier','outro'] },
  { id:'banco',     labelShort:'Banco',        labelFull:'Rec. Bancária',            tipos:['dossier','outro'] },
  { id:'balancete', labelShort:'Balancete',    labelFull:'Verificação do Balancete Analítico', tipos:['ies','modelo22','dossier'] },
];
export const MAPA_RH_DEFAULT: MapaPilarDef[] = [
  { id:'salarios',   labelShort:'Salários',    labelFull:'Salários',                         tipos:['retencao','ss'] },
  { id:'ticket',     labelShort:'Ticket',      labelFull:'Carregamento Ticket',              tipos:['dossier','outro'] },
  { id:'irs_guia',   labelShort:'Guia IRS',    labelFull:'Guia de IRS/Retenções (Pessoal, indep, rendas)', tipos:['retencao','dossier'] },
  { id:'dmr_at',     labelShort:'DMR-AT',      labelFull:'DMR - AT',                         tipos:['retencao'] },
  { id:'dmr_ss',     labelShort:'DMR-SS',      labelFull:'DMR - SS',                         tipos:['ss'] },
  { id:'pagamentos', labelShort:'Pagamentos',  labelFull:'Pagamentos Encargos Mensais SS + Retenções', tipos:['ss','retencao'] },
];
export function getMapaControloPilares(): MapaPilarDef[] {
  const parsed = readMetaLs<MapaPilarDef>('catalogoMapaControlo');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown)=> x && typeof (x as MapaPilarDef).id==='string' && typeof (x as MapaPilarDef).labelShort==='string');
    if (valid.length) return valid;
  }
  return [...MAPA_CONTROLO_DEFAULT];
}
export function setMapaControloPilares(list: MapaPilarDef[]): void {
  const clean = list.filter(x=> x && typeof x.id==='string' && typeof x.labelShort==='string');
  writeMeta('catalogoMapaControlo', clean);
}
export async function addMapaControloPilar(labelShort: string, labelFull?: string): Promise<MapaPilarDef> {
  const s = labelShort.trim(); if (!s) throw new Error('Nome curto vazio'); if (s.length>28) throw new Error('Nome curto máx 28');
  const f = (labelFull?.trim() || s);
  const cur = getMapaControloPilares();
  const id = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22) || `pilar_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===id)) throw new Error('Já existe pilar com esse id');
  if (cur.some(c=>c.labelShort.toLowerCase()===s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: MapaPilarDef = { id, labelShort: s, labelFull: f, tipos: ['outro'] };
  setMapaControloPilares([...cur, def]);
  try { const vis = getMapaControloVisiveis(); if (vis && !vis.includes(def.id)) setMapaControloVisiveis([...vis, def.id]); } catch {}
  try { logAudit('add_mapa_controlo', s, { id }); } catch {}
  return def;
}
/** Remove pilares apagados da lista própria do cliente (se a tinha). Puro — não grava. */
export function removerPilaresDeCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh', ids: string[]): GabineteCliente | null {
  const propria = cli.mapas?.[mapa];
  if (!propria || !propria.length) return null;
  const set = new Set(ids);
  if (!propria.some(p => set.has(p.id))) return null;
  const next = propria.filter(p => !set.has(p.id));
  return { ...cli, mapas: { ...(cli.mapas || {}), [mapa]: next } };
}
async function limparPilaresDosClientes(mapa: 'controlo' | 'rh', ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    for (const cli of listClientesCache()) {
      const limpo = removerPilaresDeCliente(cli, mapa, ids);
      if (limpo) await upsertCliente(limpo);
    }
  } catch {}
}
export async function deleteMapaControloPilar(id: string): Promise<void> {
  const cur = getMapaControloPilares(); if (cur.length<=1) throw new Error('Tem de ficar pelo menos um pilar'); const next=cur.filter(c=>c.id!==id); if(next.length===cur.length) throw new Error('Não encontrado'); setMapaControloPilares(next);
  await limparPilaresDosClientes('controlo', [id]);
  try { logAudit('delete_mapa_controlo', id); } catch {}
}
export async function resetMapaControloPilares(): Promise<void> {
  const cur = getMapaControloPilares();
  const ids = new Set(MAPA_CONTROLO_DEFAULT.map(p => p.id));
  setMapaControloPilares([...MAPA_CONTROLO_DEFAULT]);
  await limparPilaresDosClientes('controlo', cur.map(p => p.id).filter(id => !ids.has(id)));
  try { logAudit('reset_mapa_controlo', `${MAPA_CONTROLO_DEFAULT.length} itens`); } catch {}
}
export function getMapaControloVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('mapaControloVisiveis')); }
export function setMapaControloVisiveis(ids: string[] | null): void { writeMeta('mapaControloVisiveis', ids && ids.length ? ids : []); }
export function getMapaRHVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('mapaRHVisiveis')); }
export function setMapaRHVisiveis(ids: string[] | null): void { writeMeta('mapaRHVisiveis', ids && ids.length ? ids : []); }
export function getMapaRHPilares(): MapaPilarDef[] {
  const parsed = readMetaLs<MapaPilarDef>('catalogoMapaRH');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown)=> x && typeof (x as MapaPilarDef).id==='string' && typeof (x as MapaPilarDef).labelShort==='string');
    if (valid.length) return valid;
  }
  return [...MAPA_RH_DEFAULT];
}
// ─── Pilares por cliente (mapas RH/Controlo) ─────────────────────────────────
// Cliente sem `mapas.<mapa>` usa o catálogo global. Ao editar pela primeira vez,
// copia o global para o cliente (copy-on-write) — os outros não mudam.
export function getPilaresCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh'): PilarCliente[] {
  const globais = mapa === 'controlo' ? getMapaControloPilares() : getMapaRHPilares();
  const visiveis = mapa === 'controlo' ? getMapaControloVisiveis() : getMapaRHVisiveis();
  const propria = cli.mapas?.[mapa];
  if (propria && propria.length) {
    const meus = propria.filter(p => p && typeof p.id === 'string' && typeof p.labelShort === 'string')
      .map(p => ({ ...p, ativo: p.ativo !== false }));
    // Pilar novo no gabinete TEM de aparecer em todos, mesmo nos clientes que
    // já têm lista própria (copy-on-write). Sem isto, adicionar um pilar ao
    // mapa nunca chegava a essas empresas. Os desligados continuam na lista
    // (removePilarCliente marca ativo:false nos globais) e não voltam.
    const ids = new Set(meus.map(p => p.id));
    const emFalta = globais.filter(g => !ids.has(g.id))
      .map(g => ({ ...g, ativo: visiveis === null || visiveis.includes(g.id) }));
    return [...meus, ...emFalta];
  }
  return globais.map(p => ({ ...p, ativo: visiveis === null || visiveis.includes(p.id) }));
}

export async function setPilaresCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', lista: PilarCliente[],
): Promise<GabineteCliente> {
  const clean = lista
    .filter(p => p && typeof p.id === 'string' && typeof p.labelShort === 'string' && p.labelShort.trim())
    .map(p => ({ ...p, labelShort: p.labelShort.trim(), labelFull: (p.labelFull || p.labelShort).trim() }));
  if (!clean.some(p => p.ativo)) throw new Error('O cliente tem de ter pelo menos um pilar ativo');
  const next = await upsertCliente({ ...cli, mapas: { ...(cli.mapas || {}), [mapa]: clean } });
  try { logAudit('save_pilares_cliente', `${cli.nome}: ${mapa} (${clean.filter(p=>p.ativo).length} ativos)`, { mapa, ids: clean.map(p=>p.id) }, cli.id); } catch {}
  return next;
}

function slugPilar(label: string, existentes: PilarCliente[]): string {
  const base = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22) || `pilar_${Date.now().toString(36)}`;
  let id = base; let n = 2;
  while (existentes.some(p => p.id === id)) id = `${base}_${n++}`;
  return id;
}

export async function addPilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', labelShort: string, labelFull?: string,
): Promise<GabineteCliente> {
  const s = labelShort.trim();
  if (!s) throw new Error('Nome curto vazio');
  if (s.length > 28) throw new Error('Nome curto máximo 28 caracteres');
  const cur = getPilaresCliente(cli, mapa);
  if (cur.some(p => p.labelShort.toLowerCase() === s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: PilarCliente = { id: slugPilar(s, cur), labelShort: s, labelFull: (labelFull?.trim() || s), tipos: ['outro'], ativo: true };
  return setPilaresCliente(cli, mapa, [...cur, def]);
}

export async function renamePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string, labelShort: string, labelFull?: string,
): Promise<GabineteCliente> {
  const s = labelShort.trim();
  if (!s) throw new Error('Nome curto vazio');
  if (s.length > 28) throw new Error('Nome curto máximo 28 caracteres');
  const cur = getPilaresCliente(cli, mapa);
  if (cur.some(p => p.id !== id && p.labelShort.toLowerCase() === s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  let achou = false;
  const next = cur.map(p => {
    if (p.id !== id) return p;
    achou = true;
    return { ...p, labelShort: s, labelFull: (labelFull?.trim() || s) };
  });
  if (!achou) throw new Error('Pilar não encontrado');
  return setPilaresCliente(cli, mapa, next);
}

export async function togglePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string,
): Promise<GabineteCliente> {
  const cur = getPilaresCliente(cli, mapa);
  const next = cur.map(p => (p.id === id ? { ...p, ativo: !(p.ativo !== false) } : p));
  return setPilaresCliente(cli, mapa, next);
}

export async function removePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string,
): Promise<GabineteCliente> {
  const cur = getPilaresCliente(cli, mapa);
  const globais = mapa === 'controlo' ? getMapaControloPilares() : getMapaRHPilares();
  if (globais.some(g => g.id === id)) {
    return setPilaresCliente(cli, mapa, cur.map(p => (p.id === id ? { ...p, ativo: false } : p)));
  }
  if (cur.length <= 1) throw new Error('Tem de ficar pelo menos um pilar');
  const next = cur.filter(p => p.id !== id);
  if (next.length === cur.length) throw new Error('Pilar não encontrado');
  return setPilaresCliente(cli, mapa, next);
}

export async function resetPilaresCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh'): Promise<GabineteCliente> {
  const next = { ...(cli.mapas || {}) };
  delete next[mapa];
  const saved = await upsertCliente({ ...cli, mapas: (Object.keys(next).length ? next : null) as never });
  try { logAudit('reset_pilares_cliente', `${cli.nome}: ${mapa} volta ao global`, { mapa }, cli.id); } catch {}
  return saved;
}

export function setMapaRHPilares(list: MapaPilarDef[]): void {
  const clean = list.filter(x=> x && typeof x.id==='string' && typeof x.labelShort==='string');
  writeMeta('catalogoMapaRH', clean);
}
export async function addMapaRHPilar(labelShort: string, labelFull?: string): Promise<MapaPilarDef> {
  const s = labelShort.trim(); if (!s) throw new Error('Nome curto vazio'); if (s.length>28) throw new Error('Nome curto máx 28');
  const f = (labelFull?.trim() || s);
  const cur = getMapaRHPilares();
  const id = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22) || `pilar_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===id)) throw new Error('Já existe pilar com esse id');
  if (cur.some(c=>c.labelShort.toLowerCase()===s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: MapaPilarDef = { id, labelShort: s, labelFull: f, tipos: ['outro'] };
  setMapaRHPilares([...cur, def]);
  try { const vis = getMapaRHVisiveis(); if (vis && !vis.includes(def.id)) setMapaRHVisiveis([...vis, def.id]); } catch {}
  try { logAudit('add_mapa_rh', s, { id }); } catch {}
  return def;
}
export async function deleteMapaRHPilar(id: string): Promise<void> {
  const cur = getMapaRHPilares(); if (cur.length<=1) throw new Error('Tem de ficar pelo menos um pilar'); const next=cur.filter(c=>c.id!==id); if(next.length===cur.length) throw new Error('Não encontrado'); setMapaRHPilares(next);
  await limparPilaresDosClientes('rh', [id]);
  try { logAudit('delete_mapa_rh', id); } catch {}
}
export async function resetMapaRHPilares(): Promise<void> {
  const cur = getMapaRHPilares();
  const ids = new Set(MAPA_RH_DEFAULT.map(p => p.id));
  setMapaRHPilares([...MAPA_RH_DEFAULT]);
  await limparPilaresDosClientes('rh', cur.map(p => p.id).filter(id => !ids.has(id)));
  try { logAudit('reset_mapa_rh', `${MAPA_RH_DEFAULT.length} itens`); } catch {}
}
// Filtro global do quadro (quais obrigações mostrar) — null = todas
export function getQuadroVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('quadroVisiveis')); }
export function setQuadroVisiveis(ids: string[] | null): void { writeMeta('quadroVisiveis', ids && ids.length ? ids : []); }
/** Obrigações ativas do cliente; clientes antigos (sem campo) têm todas. */
export function getObrigacoesAtivas(cli: GabineteCliente): string[] {
  const catalogo = getCatalogo();
  if (!cli.obrigacoesAtivas) return catalogo.map(o => o.id);
  const valid = new Set(catalogo.map(o => o.id));
  const filtradas = cli.obrigacoesAtivas.filter(id => valid.has(id));
  // Se o catálogo mudou e nenhuma sobrevive, mostrar todas em vez de uma
  // arbitrária — o quadro nunca fica vazio sem o utilizador pedir.
  return filtradas.length ? filtradas : catalogo.map(o => o.id);
}
export async function setObrigacoesAtivas(cli: GabineteCliente, ids: string[]): Promise<GabineteCliente> {
  const catalogo = getCatalogo();
  const valid = new Set(catalogo.map(o => o.id));
  const clean = [...new Set(ids)].filter(id => valid.has(id));
  if (clean.length===0) throw new Error('Tem de ficar pelo menos uma obrigação');
  const saved = await upsertCliente({ ...cli, obrigacoesAtivas: clean });
  try {
    logAudit('save_obrigacoes_cliente', cli.nome, {
      antes: cli.obrigacoesAtivas ?? null, depois: clean,
    }, cli.id);
  } catch {}
  return saved;
}
export interface Obrigacao {
  id: string;
  tipo: ObrigacaoTipo;
  titulo: string; // ex: "IVA Julho 2026"
  descricao?: string;
  clienteId: string;
  clienteNome?: string;
  periodo: string; // "2026-07" ou "2026"
  vencimento: number; // ms
  estado: ObrigacaoEstado;
  tarefaId?: string; // link para tarefa gerada
  /** Obrigações importadas do calendário anual nacional são referência
   *  transversal, não pertencem a um cliente específico. */
  origem?: 'cliente' | 'calendario_fiscal';
  /** Id da linha do Quadro Resumo a que esta célula pertence. */
  catalogoId?: string;
  /** Mapa a que a célula pertence (ausente = não é célula de mapa). */
  mapa?: 'controlo' | 'rh';
  /** Pilar do mapa a que a célula pertence. */
  pilarId?: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

// Cofre — zero-knowledge
export type CofreCategoria = 'AT' | 'SS' | 'BANCO' | 'EMAIL' | 'EFATURA' | 'OUTRO';
export interface CofreImagem {
  /** Imagem cifrada com a passphrase do cofre (AES-GCM). */
  cipher: CofreCipher;
  mime: string;
  /** Bytes da imagem comprimida (antes de cifrar). */
  bytes: number;
  width?: number;
  height?: number;
  nome?: string;
  updatedAt: number;
  /** Quando está na reciclagem: quando foi eliminada. Ausente = imagem ativa. */
  eliminadaEm?: number;
}

export interface CofreEntrada {
  id: string;
  titulo: string; // ex: "AT - Recofatima"
  categoria: CofreCategoria;
  clienteId?: string;
  clienteNome?: string;
  username?: string;
  url?: string;
  notas?: string;
  // segredo — guardado em claro, visível só pela sua conta (gabinete/{uid}/cofre/*)
  segredo?: string;
  // legado: entradas antigas cifradas (antes do cofre simples)
  cipher?: CofreCipher;
  /** Mapa de códigos/fotografia cifrada, consultável no cofre. */
  imagem?: CofreImagem;
  /** Reciclagem de imagens desta entrada: eliminar move para aqui em vez de
   *  apagar. Restaurar repõe; apagar definitivo remove. */
  imagemLixeira?: CofreImagem[];
  // audit sem expor segredo
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  lastViewedAt?: number;
  lastViewedBy?: string;
  viewCount?: number;
}

// Colaborador
export type ColaboradorRole = 'admin' | 'contabilista' | 'estagiaria' | `custom:${string}`;
export interface Colaborador {
  id: string; // uid ou local id
  nome: string;
  email: string;
  role: ColaboradorRole;
  cor?: string;
  avatar?: string;
  initials?: string;
  status?: 'pendente' | 'ativo' | 'convite_pendente';
  accessStatus?: 'preparing' | 'active' | 'revoked' | 'error';
  credentialId?: string;
  inviteSentAt?: number;
  linkedUid?: string;
  updatedAt?: number;
  createdAt: number;
}

// Documento meta (ficheiro vai para Storage)
export interface GabineteDocumento {
  id: string;
  clienteId: string;
  clienteNome?: string;
  nome: string;
  tipo: 'SAFT' | 'IES' | 'MODELO22' | 'CONTRATO' | 'OUTRO';
  storagePath?: string;
  tamanho?: number;
  versao?: number;
  dataUpload: number;
  uploadedBy?: string;
  deletedAt?: number;
}

// Histórico de Conversação — Fase 1
export type ConversaTipo = 'nota' | 'chamada' | 'reuniao' | 'email' | 'outro';
export interface Conversa {
  id: string;
  clienteId: string;
  clienteNome?: string;
  tipo: ConversaTipo;
  titulo: string;
  conteudo?: string;
  data: number; // quando aconteceu
  autor?: string;
  createdAt: number;
  updatedAt: number;
}

// ─── Auditoria SVAT (G1/G2/G3) ───────────────────────────────────────────────
// G3: carimbo de autor em cada escrita. G1: rasto em audit_events.
// G2: antes de apagar, grava-se retrato (sem segredos) — a eliminação deixa prova.
function actor(): string {
  try { return auth.currentUser?.email ?? auth.currentUser?.uid ?? 'local'; } catch { return 'local'; }
}
function stamp<T extends object>(o: T): T {
  return { ...o, updatedAt: Date.now(), updatedBy: actor() } as T;
}
function auditDelete(tipo: string, id: string, retrato: unknown, clienteId?: string): void {
  try {
    const safe = JSON.parse(JSON.stringify(retrato ?? { id }, (_k, v) =>
      /segredo|cipher|password|secret/i.test(_k) ? '[oculto]' : v));
    logAudit(tipo, id, safe, clienteId);
  } catch { try { logAudit(tipo, id); } catch {} }
}

// ─── CRUD — Clientes ─────────────────────────────────────────────────────────
export function listClientesCache(): GabineteCliente[] { return readCache<GabineteCliente>('clientes', []); }
export function saveClientesCache(list: GabineteCliente[]): void { writeCache('clientes', list); }

export async function upsertCliente(c: GabineteCliente): Promise<GabineteCliente> {
  const list = listClientesCache();
  const idx = list.findIndex(x => x.id === c.id);
  const next = stamp({ ...c });
  if (idx >= 0) list[idx] = next; else list.push(next);
  saveClientesCache(list);
  notificarAtualizacaoLocal('clientes');
  queueSet(colPath('clientes'), c.id, next);
  logAudit(idx >= 0 ? 'edit_cliente' : 'create_cliente', c.nome || c.id, { nif: (c.nif || '').slice(0, 9) }, c.id);
  return next;
}
export async function deleteCliente(id: string): Promise<void> {
  const alvo = listClientesCache().find(x => x.id === id);
  auditDelete('delete_cliente', id, alvo && { nome: alvo.nome, nif: alvo.nif }, id);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now(), updatedAt: Date.now() };
  const list = listClientesCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveClientesCache(list);
  queueSet(colPath('clientes'), id, next);
}
export function newClienteId(): string { return newId('cli'); }

/** Mantém a ficha do gabinete alinhada com a empresa do registo (nome/NIF).
 *  Sem isto, renomear uma empresa na carteira deixava a ficha do gabinete com o
 *  nome antigo — a Ficha 360 mostrava um cliente e o cabeçalho outro.
 *  Devolve true se mudou alguma coisa. */
export async function sincronizarFichaGabinete(emp: { id: string; nome?: string; nif?: string; profile?: { nrFuncionarios?: number } }): Promise<boolean> {
  if (!emp?.id) return false;
  const lista = listClientesCache().filter((c) => !c.deletedAt);
  const porEmpresa = lista.find((c) => c.empresaId === emp.id);
  const nif = nifAgrupavel(emp.nif);
  const semLink = nif ? lista.find((c) => !c.empresaId && nifAgrupavel(c.nif) === nif) : undefined;
  const cli = porEmpresa ?? semLink;
  if (!cli) return false;
  const nome = (emp.nome ?? '').trim() || cli.nome;
  // Trabalhadores: fonte única = perfil (nrFuncionarios). A ficha do gabinete
  // espelha esse valor em nrTrabalhadores — eram dois campos independentes e
  // divergiam (proposta dizia 6, a ficha 8).
  const nrTrab = typeof emp.profile?.nrFuncionarios === 'number' ? emp.profile.nrFuncionarios : cli.nrTrabalhadores;
  if (cli.nome === nome && cli.nif === (emp.nif ?? cli.nif) && cli.empresaId === emp.id && cli.nrTrabalhadores === nrTrab) return false;
  await upsertCliente({ ...cli, nome, nif: emp.nif || cli.nif, empresaId: emp.id, nrTrabalhadores: nrTrab });
  return true;
}

// ─── Fusão de fichas duplicadas (mesmo NIF) ─────────────────────────────────
// Uma ficha apagada levaria consigo tarefas, obrigações, documentos, cofre,
// conversas, tempos e atas. Antes de apagar, esses registos passam para a ficha
// que fica — nada se perde. As apagadas vão para a lixeira (soft delete).

type RegistoComCliente = { id: string; clienteId?: string; clienteNome?: string };

function moverRegistosDeCliente<T extends RegistoComCliente>(
  col: string,
  lista: T[],
  guardar: (l: T[]) => void,
  manterId: string,
  manterNome: string,
  ids: Set<string>,
): number {
  let movidos = 0;
  const next = lista.map((item) => {
    if (!item.clienteId || !ids.has(item.clienteId)) return item;
    movidos++;
    const upd = { ...item, clienteId: manterId, clienteNome: manterNome };
    queueSet(colPath(col), item.id, upd);
    return upd;
  });
  if (movidos) guardar(next);
  return movidos;
}

/** Funde as fichas `apagarIds` na ficha `manterId`: herda campos vazios, move
 *  todos os registos ligados e apaga as duplicadas para a lixeira.
 *  Devolve quantos registos foram movidos. */
export async function fundirClientesDuplicados(manterId: string, apagarIds: string[]): Promise<number> {
  const ids = new Set(apagarIds.filter((id) => id && id !== manterId));
  const clientes = listClientesCache();
  const manter = clientes.find((c) => c.id === manterId);
  if (!manter || !ids.size) return 0;

  const outros = clientes.filter((c) => ids.has(c.id));
  const merged = fundirFichas(manter, outros);
  logAudit('merge_cliente', (merged as GabineteCliente).nome || manterId, { absorvidos: [...ids] }, manterId);
  await upsertCliente(merged as GabineteCliente);

  const nomeFinal = (merged as GabineteCliente).nome || manter.nome;
  let movidos = 0;
  movidos += moverRegistosDeCliente('tarefas', listTarefasCache(), saveTarefasCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('obrigacoes', listObrigacoesCache(), saveObrigacoesCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('cofre', listCofreCache(), saveCofreCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('conversas', listConversasCache(), saveConversasCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('envios', listEnviosCache(), saveEnviosCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('tempos', listTemposCache(), saveTemposCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('actas', listActasCache(), saveActasCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('contactosGeral', listContactosCache(), saveContactosCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('alertasGeral', listAlertasCache(), saveAlertasCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('ocorrencias', listOcorrenciasCache(), saveOcorrenciasCache, manterId, nomeFinal, ids);
  movidos += moverRegistosDeCliente('documentos', listDocumentosGeralCache(), saveDocumentosGeralCache, manterId, nomeFinal, ids);

  for (const id of ids) await deleteCliente(id);
  notificarAtualizacaoLocal('clientes');
  return movidos;
}

// ─── CRUD — Tarefas ──────────────────────────────────────────────────────────
export function listTarefasCache(): Tarefa[] { return readCache<Tarefa>('tarefas', []); }
export function saveTarefasCache(list: Tarefa[]): void { writeCache('tarefas', list); }

export async function upsertTarefa(t: Tarefa): Promise<Tarefa> {
  const list = listTarefasCache();
  const idx = list.findIndex(x => x.id === t.id);
  const next = stamp({ ...t });
  // auto-atrasada
  if (next.estado !== 'done' && next.dataVencimento && next.dataVencimento < Date.now() - 1000 * 60 * 60 * 24) {
    // só marca atrasada se já passou 1 dia e não foi concluída
    // (mantém tipo mas estado visual passa a atrasada)
  }
  if (idx >= 0) list[idx] = next; else list.unshift(next);
  saveTarefasCache(list);
  notificarAtualizacaoLocal('tarefas');
  queueSet(colPath('tarefas'), t.id, next);
  logAudit('save_tarefa', t.titulo?.slice(0, 80) || t.id, { estado: (next as Tarefa).estado }, t.clienteId);
  return next;
}
export async function deleteTarefa(id: string): Promise<void> {
  const alvo = listTarefasCache().find(x => x.id === id);
  auditDelete('delete_tarefa', id, alvo && { titulo: alvo.titulo }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now(), updatedAt: Date.now() };
  const list = listTarefasCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveTarefasCache(list);
  queueSet(colPath('tarefas'), id, next);
}
export async function marcarTarefaFeita(id: string, done = true): Promise<void> {
  const list = listTarefasCache();
  const t = list.find(x => x.id === id);
  if (!t) return;
  await upsertTarefa({ ...t, estado: done ? 'done' : 'todo', dataConclusao: (done ? Date.now() : null) as never });
}
export function newTarefaId(): string { return newId('tar'); }

// ─── CRUD — Obrigações ───────────────────────────────────────────────────────
export function listObrigacoesCache(): Obrigacao[] { return readCache<Obrigacao>('obrigacoes', []); }
export function saveObrigacoesCache(list: Obrigacao[]): void { writeCache('obrigacoes', list); }
export async function upsertObrigacao(o: Obrigacao): Promise<Obrigacao> {
  const list = listObrigacoesCache();
  const idx = list.findIndex(x => x.id === o.id);
  const next = stamp({ ...o });
  if (idx >= 0) list[idx] = next; else list.push(next);
  saveObrigacoesCache(list);
  notificarAtualizacaoLocal('obrigacoes');
  queueSet(colPath('obrigacoes'), o.id, next);
  logAudit('save_obrigacao', o.titulo?.slice(0, 80) || o.id, { estado: (next as Obrigacao).estado }, o.clienteId);
  return next;
}
export async function deleteObrigacao(id: string): Promise<void> {
  const alvo = listObrigacoesCache().find(x => x.id === id);
  auditDelete('delete_obrigacao', id, alvo && { titulo: alvo.titulo }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now(), updatedAt: Date.now() };
  const list = listObrigacoesCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveObrigacoesCache(list);
  queueSet(colPath('obrigacoes'), id, next);
}
export function newObrigacaoId(): string { return newId('obr'); }

// ─── Calendário fiscal anual ─────────────────────────────────────────────────
// As obrigações do ficheiro ICS são referências nacionais/transversais: não
// pertencem a uma empresa e não devem ser confundidas com uma obrigação
// operacional gerada para um cliente. Ficam na mesma coleção para aparecerem
// na Agenda existente, mas com origem própria e sem ações "Entregue/Dispensar".
const CALENDARIO_FISCAL_CLIENTE_ID = '__calendario_fiscal_2026__';
const CALENDARIO_FISCAL_MARKER_ID = 'calendario-fiscal-2026';
const CALENDARIO_LOCAL_KEY = 'calendario-fiscal-2026-local';
const CALENDARIO_FISCAL_VERSION = 1;

/**
 * Semeia, uma vez, as 312 obrigações CF_ de 2026 no Gabinete. Os IDs são
 * determinísticos, por isso a operação é idempotente. O marker evita 312
 * escritas em cada arranque; a batch (312 + marker = 313 writes) cabe no
 * limite de 500 operações do Firestore.
 *
 * O cache local é preenchido primeiro para a Agenda funcionar offline. Se a
 * rede falhar, a próxima abertura tenta novamente até o marker ficar gravado.
 */
export async function seedCalendarioFiscal2026(): Promise<void> {
  const now = Date.now();
  const current = listObrigacoesCache();
  const currentIds = new Set(current.map((item) => item.id));
  const allRecords: (Obrigacao & { _updatedAt: number })[] = CALENDARIO_FISCAL_2026.map((event) => ({
    id: event.id,
    tipo: event.tipo,
    titulo: event.titulo,
    descricao: 'Referência do calendário fiscal nacional 2026.',
    clienteId: CALENDARIO_FISCAL_CLIENTE_ID,
    clienteNome: 'Calendário fiscal 2026',
    periodo: event.data.slice(0, 7),
    vencimento: (() => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(event.data);
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : new Date(`${event.data}T00:00:00`).getTime();
    })(),
    estado: 'pendente',
    origem: 'calendario_fiscal',
    createdAt: now,
    updatedAt: now,
    _updatedAt: now,
  }));
  // Guarda numa chave própria: o snapshot do Firestore substitui o cache da
  // coleção e apagava estes eventos locais a cada atualização.
  saveToStorage(CALENDARIO_LOCAL_KEY, allRecords);
  // Repor o vencimento corrigido (meio-dia local) nos que já existiam.
  const byId = new Map(allRecords.map((item) => [item.id, item]));
  let mudou = false;
  const atualizadas = current.map((item) => {
    const novo = byId.get(item.id);
    if (!novo || (item as { origem?: string }).origem !== 'calendario_fiscal') return item;
    if (item.vencimento === novo.vencimento && item.periodo === novo.periodo) return item;
    mudou = true;
    return { ...item, vencimento: novo.vencimento, periodo: novo.periodo };
  });
  const missing = allRecords.filter((item) => !currentIds.has(item.id));
  if (missing.length > 0 || mudou) saveObrigacoesCache([...atualizadas, ...missing]);
  // Referência nacional: fica SÓ no cache local. Antes eram 313 escritas por
  // gabinete (312 eventos + marcador), o que esgotava a quota gratuita do
  // Firestore e fazia falhar convites/colaboradores em silêncio.
}

/** Junta o calendário local (não gravado) aos registos vindos do Firestore. */
function comCalendarioLocal(items: Obrigacao[]): Obrigacao[] {
  const locais = loadFromStorage<Obrigacao[]>(CALENDARIO_LOCAL_KEY, []) ?? [];
  // O calendário local é a versão atual (datas corrigidas). Substitui os
  // registos de calendário antigos que já estejam no Firestore.
  const extras = locais.filter((o) => o.origem === 'calendario_fiscal');
  const baseSemCalendario = items.filter((o) => o.origem !== 'calendario_fiscal');
  // Se o utilizador marcou/dispensou/apagou uma referência no servidor, isso
  // vale mais do que o modelo estático: dispensar voltava a aparecer.
  const fundo = items.filter((o) => o.origem === 'calendario_fiscal');
  const finais = extras.map((e) => {
    const srv = fundo.find((s) => s.id === e.id);
    if (srv && ((srv.updatedAt || 0) > (e.updatedAt || 0) || srv.deletedAt || srv.estado === 'dispensada' || srv.estado === 'entregue')) return srv;
    return e;
  });
  return finais.length || baseSemCalendario.length !== items.length
    ? [...baseSemCalendario, ...finais]
    : items;
}

// ─── CRUD — Cofre ────────────────────────────────────────────────────────────
export function listCofreCache(): CofreEntrada[] { return readCache<CofreEntrada>('cofre', []); }
export function saveCofreCache(list: CofreEntrada[]): boolean { return writeCache('cofre', list); }
export async function upsertCofre(e: CofreEntrada): Promise<CofreEntrada> {
  const { getCofrePassphrase, encryptSecret } = await import('./cofreCrypto');
  const pass = getCofrePassphrase();
  let toSave: CofreEntrada = { ...e } as CofreEntrada;
  const plain = (e as unknown as { segredo?: string }).segredo?.trim();
  if (plain) {
    // Nunca gravar passwords em texto simples na coleção partilhada do gabinete.
    if (!pass) throw new Error('Cofre bloqueado: defina a passphrase antes de guardar a password.');
    const cipher = await encryptSecret(plain, pass);
    (toSave as unknown as Record<string,unknown>).segredo = '';
    (toSave as unknown as Record<string,unknown>).cipher = cipher;
  }
  if (e.imagem && !(e.imagem as { cipher?: { ciphertext?: string } }).cipher?.ciphertext) {
    throw new Error('Imagem do cofre sem cifra — não pode ser gravada.');
  }
  const list = listCofreCache();
  const idx = list.findIndex(x => x.id === e.id);
  const next = stamp({ ...toSave });
  // Limite do documento Firestore (1 MiB) com margem para os metadados.
  if (JSON.stringify(next).length > 950_000) {
    throw new Error('Entrada demasiado grande para guardar. Usa uma imagem mais pequena.');
  }
  if (idx >= 0) list[idx] = next; else list.unshift(next);
  if (!saveCofreCache(list)) {
    throw new Error('Não consegui guardar no browser (quota cheia). Apaga imagens antigas ou usa um browser com mais espaço — nada foi gravado.');
  }
  notificarAtualizacaoLocal('cofre');
  queueSet(colPath('cofre'), e.id, next);
  logAudit(idx >= 0 ? 'edit_cofre' : 'create_cofre', e.titulo || e.id, { categoria: (next as CofreEntrada).categoria }, e.clienteId);
  return next;
}
export async function deleteCofre(id: string): Promise<void> {
  const alvo = listCofreCache().find(x => x.id === id);
  auditDelete('delete_cofre', id, alvo && { titulo: alvo.titulo, categoria: alvo.categoria }, alvo?.clienteId);
  const list = listCofreCache().filter(x => x.id !== id);
  saveCofreCache(list);
  notificarAtualizacaoLocal('cofre');
  queueRemove(colPath('cofre'), id);
}
export async function registarVistaCofre(id: string): Promise<void> {
  const list = listCofreCache();
  const e = list.find(x => x.id === id);
  if (!e) return;
  const next: CofreEntrada = {
    ...e,
    lastViewedAt: Date.now(),
    lastViewedBy: auth.currentUser?.email ?? auth.currentUser?.uid ?? 'local',
    viewCount: (e.viewCount ?? 0) + 1,
    updatedAt: Date.now(),
  };
  // atualiza cache e Firestore sem re-cifrar
  const idx = list.findIndex(x => x.id === id);
  list[idx] = next;
  saveCofreCache(list);
  queueSet(colPath('cofre'), id, next);
}
export function newCofreId(): string { return newId('cof'); }

// ─── Cofre — limpeza de vazias (migração secret→segredo) ─────────────────────
function isCofreVazia(e: CofreEntrada): boolean {
  const o = e as unknown as Record<string, unknown>;
  const raw = (o.segredo as string | undefined)?.trim() ?? '';
  const vazia = !raw || raw === '—' || raw === '-' || raw === '...';
  if (!vazia) return false;
  // Docs antigos podem guardar a password noutro campo — nunca marcar como vazia.
  for (const k of ['password', 'pass', 'secret', 'segredoPlain', 'valor']) {
    const v = (o[k] as string | undefined)?.trim();
    if (v && v !== '—' && v !== '-' && v !== '...') return false;
  }
  // Uma entrada só com imagem (mapa de códigos sem password) não está vazia.
  // Uma entrada com reciclagem também não: a lixeira só se limpa na reciclagem.
  if (Array.isArray(o.imagemLixeira) && o.imagemLixeira.length > 0) return false;
  return !o.cipher && !o.imagem;
}
export function listCofreVazias(): CofreEntrada[] {
  return listCofreCache().filter(isCofreVazia);
}
export async function purgeCofreVazias(): Promise<number> {
  const vazias = listCofreVazias();
  if (vazias.length === 0) return 0;
  // atualiza cache primeiro (optimistic)
  const ids = new Set(vazias.map(v => v.id));
  saveCofreCache(listCofreCache().filter(c => !ids.has(c.id)));
  auditDelete('purge_cofre_vazias', `${vazias.length} entradas`, vazias.map(v => ({ id: v.id, titulo: v.titulo })));
  let ok = 0;
  for (const v of vazias) {
    try { await safeDeleteDoc(colPath('cofre'), v.id); ok++; } catch (e) { console.warn('[gabinete] purgeCofreVazias falhou', v.id, e); }
  }
  return ok;
}

// ─── Cofre — duplicadas (mesmo cliente + serviço + título) ───────────────────
/** Grupos de entradas repetidas; em cada grupo mantém-se sempre uma. */
export function listCofreDuplicadas(): CofreGrupoDuplicado[] {
  return gruposCofreDuplicadas(listCofreCache());
}

/** Apaga as entradas repetidas indicadas (auditado por entrada, como o apagar normal). */
export async function apagarCofreDuplicadas(ids: string[]): Promise<number> {
  let ok = 0;
  for (const id of ids) {
    try { await deleteCofre(id); ok++; } catch (e) { console.warn('[gabinete] apagarCofreDuplicadas falhou', id, e); }
  }
  return ok;
}

// ─── Colaboradores ───────────────────────────────────────────────────────────
const colaboradoresRemovidosLocal = new Set<string>();
export function listColaboradoresCache(): Colaborador[] { return readCache<Colaborador>('colaboradores', []); }
export function saveColaboradoresCache(list: Colaborador[]): void { writeCache('colaboradores', list); }
export function guardarColaboradorLocal(c: Colaborador): void {
  const list = listColaboradoresCache();
  const idx = list.findIndex((item) => item.id === c.id);
  const atual = {
    ...c,
    updatedAt: Date.now(),
    initials: c.initials || getColaboradorInitials(c.nome),
    status: c.status || 'ativo' as const,
  };
  if (idx >= 0) list[idx] = atual;
  else list.push(atual);
  colaboradoresRemovidosLocal.delete(c.id);
  saveColaboradoresCache(list);
  notificarAtualizacaoLocal('colaboradores');
}
export function removerColaboradorLocal(id: string): void {
  colaboradoresRemovidosLocal.add(id);
  saveColaboradoresCache(listColaboradoresCache().filter((item) => item.id !== id));
  notificarAtualizacaoLocal('colaboradores');
}
export async function upsertColaborador(c: Colaborador): Promise<void> {
  const list = listColaboradoresCache();
  const idx = list.findIndex(x => x.id === c.id);
  const now = Date.now();
  const withTs = { ...c, updatedAt: now, updatedBy: actor(), initials: c.initials || getColaboradorInitials(c.nome), status: c.status || 'ativo' as const };
  if (idx >= 0) list[idx] = withTs as Colaborador; else list.push(withTs as Colaborador);
  saveColaboradoresCache(list);
  // Cópia local imediata; o servidor é atualizado em segundo plano para a UI
  // nunca ficar à espera do Firestore.
  queueSet(colPath('colaboradores'), c.id, withTs);
  logAudit('save_colaborador', c.nome || c.id);
}
export async function deleteColaborador(id: string): Promise<void> {
  const alvo = listColaboradoresCache().find(x => x.id === id);
  auditDelete('delete_colaborador', id, alvo && { nome: alvo.nome });
  const list = listColaboradoresCache().filter(x => x.id !== id);
  saveColaboradoresCache(list);
  colaboradoresRemovidosLocal.add(id);
  // Tenta apagar já no servidor (para não reaparecer ao recarregar). Se falhar
  // (sem rede/quota), fica na fila de saída como antes.
  try {
    const { deleteDoc, doc } = await import('firebase/firestore');
    const { db } = await import('./firebase');
    // Sem prazo, o SDK pode ficar à espera de rede e a UI fica presa.
    await Promise.race([
      deleteDoc(doc(db, colPath('colaboradores'), id)),
      new Promise((_, rej) => setTimeout(() => rej(new Error('tempo esgotado')), 6000)),
    ]);
  } catch {
    queueRemove(colPath('colaboradores'), id);
  }
}
export function newColaboradorId(): string { return newId('col'); }

/** Confirma se o colaborador chegou ao servidor (para avisar quando a escrita falha). */
export async function colaboradorNoServidor(id: string): Promise<boolean> {
  try {
    const [{ getDoc, doc }, { db }] = await Promise.all([import('firebase/firestore'), import('./firebase')]);
    const snap = await Promise.race([
      getDoc(doc(db, colPath('colaboradores'), id)),
      new Promise<null>((res) => setTimeout(() => res(null), 4000)),
    ]);
    return !!snap && snap.exists();
  } catch { return false; }
}
export function getColaboradorInitials(nome: string): string {
  const parts = nome.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0,2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}
export async function linkColaboradorPorEmail(email: string, uid: string): Promise<void> {
  const lower = email.toLowerCase();
  const list = listColaboradoresCache();
  let changed = false;
  for (const c of list) {
    // Liga sempre o uid conhecido: sem isto, um colaborador ativo ficava sem
    // `linkedUid` e a remoção não conseguia tirá-lo de `memberUids`.
    if (c.email.toLowerCase() === lower && (!c.linkedUid || c.linkedUid !== uid)) {
      c.status = 'ativo';
      c.linkedUid = uid;
      c.updatedAt = Date.now();
      changed = true;
      queueSet(colPath('colaboradores'), c.id, c);
    }
  }
  if (changed) saveColaboradoresCache(list);
}

// ─── CRUD — Conversas (Histórico) — Fase 1 ────────────────────────────────────
export function listConversasCache(): Conversa[] { return readCache<Conversa>('conversas', []); }
export function saveConversasCache(list: Conversa[]): void { writeCache('conversas', list); }
export async function upsertConversa(c: Conversa): Promise<Conversa> {
  const list = listConversasCache();
  const idx = list.findIndex(x => x.id === c.id);
  const next = stamp({ ...c });
  if (idx >= 0) list[idx] = next; else list.unshift(next);
  saveConversasCache(list);
  queueSet(colPath('conversas'), c.id, next);
  logAudit('save_conversa', c.titulo?.slice(0, 80) || c.id, undefined, c.clienteId);
  return next;
}
export async function deleteConversa(id: string): Promise<void> {
  const alvo = listConversasCache().find(x => x.id === id);
  auditDelete('delete_conversa', id, alvo && { titulo: alvo.titulo }, alvo?.clienteId);
  const list = listConversasCache().filter(x => x.id !== id);
  saveConversasCache(list);
  queueRemove(colPath('conversas'), id);
}
export function newConversaId(): string { return newId('cnv'); }

// ─── Comunicação — Fase 2 ────────────────────────────────────────────────────
export type ModeloTipo = 'email' | 'sms' | 'carta';
export interface ModeloComunicacao {
  id: string;
  titulo: string;
  tipo: ModeloTipo;
  assunto?: string;
  corpo: string; // com variáveis {{cliente.nome}} {{nif}} etc
  categoria?: string;
  createdAt: number;
  updatedAt: number;
}
export interface EnvioComunicacao {
  id: string;
  clienteId: string;
  clienteNome?: string;
  modeloId?: string;
  tipo: ModeloTipo;
  destinatario: string;
  assunto?: string;
  corpo: string;
  data: number;
  estado: 'enviado' | 'pendente';
  autor?: string;
  createdAt: number;
}
export function listModelosCache(): ModeloComunicacao[] { return readCache<ModeloComunicacao>('modelos', []); }
export function saveModelosCache(list: ModeloComunicacao[]): void { writeCache('modelos', list); }
export async function upsertModelo(m: ModeloComunicacao): Promise<ModeloComunicacao> {
  const list = listModelosCache(); const idx=list.findIndex(x=>x.id===m.id); const next=stamp({...m}); if(idx>=0) list[idx]=next; else list.unshift(next); saveModelosCache(list); queueSet(colPath('modelos'), m.id, next); logAudit('save_modelo', m.titulo?.slice(0,80) || m.id);
  return next;
}
export async function deleteModelo(id:string):Promise<void>{ const alvo=listModelosCache().find(x=>(x as {id:string}).id===id); auditDelete('delete_modelo', id, alvo && { titulo: (alvo as {titulo?:string;nome?:string}).titulo ?? (alvo as {titulo?:string;nome?:string}).nome }); const list=listModelosCache().filter(x=>x.id!==id); saveModelosCache(list); queueRemove(colPath('modelos'), id); }
export function newModeloId():string{ return newId('mdl'); }
export function listEnviosCache(): EnvioComunicacao[] { return readCache<EnvioComunicacao>('envios', []); }
export function saveEnviosCache(list: EnvioComunicacao[]): void { writeCache('envios', list); }
export async function upsertEnvio(e: EnvioComunicacao): Promise<EnvioComunicacao> {
  const list=listEnviosCache(); const idx=list.findIndex(x=>x.id===e.id); const ee=stamp({...e}); if(idx>=0) list[idx]=ee; else list.unshift(ee); saveEnviosCache(list); queueSet(colPath('envios'), e.id, ee); logAudit('save_envio', e.assunto?.slice(0,80) || e.id, undefined, e.clienteId); return ee;
}
export function newEnvioId():string{ return newId('env'); }

// ─── Rentabilidade — Fase 3 ──────────────────────────────────────────────────
export interface Tempo {
  id: string;
  clienteId: string;
  clienteNome?: string;
  colaboradorId?: string;
  colaboradorNome?: string;
  data: number;
  minutos: number;
  descricao?: string;
  faturavel: boolean;
  valor?: number; // custo calculado
  createdAt: number;
  updatedAt: number;
}
export function listTemposCache(): Tempo[] { return readCache<Tempo>('tempos', []); }
export function saveTemposCache(list: Tempo[]): void { writeCache('tempos', list); }
export async function upsertTempo(t: Tempo): Promise<Tempo> {
  const list=listTemposCache(); const idx=list.findIndex(x=>x.id===t.id); const next=stamp({...t}); if(idx>=0) list[idx]=next; else list.unshift(next); saveTemposCache(list); queueSet(colPath('tempos'), t.id, next); logAudit('save_tempo', t.descricao?.slice(0,80) || t.id, undefined, t.clienteId); return next;
}
export async function deleteTempo(id:string):Promise<void>{ const alvo=listTemposCache().find(x=>(x as {id:string}).id===id); auditDelete('delete_tempo', id, alvo && { titulo: (alvo as {titulo?:string;nome?:string}).titulo ?? (alvo as {titulo?:string;nome?:string}).nome }); const list=listTemposCache().filter(x=>x.id!==id); saveTemposCache(list); queueRemove(colPath('tempos'), id); }
export function newTempoId():string{ return newId('tmp'); }

// ─── Actas & Guias — Fase 4 ──────────────────────────────────────────────────
export interface Acta {
  id: string;
  clienteId: string;
  clienteNome?: string;
  data: number;
  tipo: 'ordinaria' | 'extraordinaria' | 'outro';
  titulo: string;
  conteudo: string;
  createdAt: number;
  updatedAt: number;
}
export function listActasCache(): Acta[] { return readCache<Acta>('actas', []); }
export function saveActasCache(list: Acta[]): void { writeCache('actas', list); }
export async function upsertActa(a: Acta): Promise<Acta> {
  const list=listActasCache(); const idx=list.findIndex(x=>x.id===a.id); const next=stamp({...a}); if(idx>=0) list[idx]=next; else list.unshift(next); saveActasCache(list); queueSet(colPath('actas'), a.id, next); logAudit('save_acta', a.titulo?.slice(0,80) || a.id, undefined, a.clienteId); return next;
}
export async function deleteActa(id:string):Promise<void>{ const alvo=listActasCache().find(x=>(x as {id:string}).id===id); auditDelete('delete_acta', id, alvo && { titulo: (alvo as {titulo?:string;nome?:string}).titulo ?? (alvo as {titulo?:string;nome?:string}).nome }); const list=listActasCache().filter(x=>x.id!==id); saveActasCache(list); queueRemove(colPath('actas'), id); }
export function newActaId():string{ return newId('act'); }

// ——— CRUD — Visão Geral: Contactos/Alertas/Ocorrências/Documentos ———
export function listContactosCache(): ContactoGabinete[] { return readCache<ContactoGabinete>('contactosGeral', []); }
export function saveContactosCache(list: ContactoGabinete[]): void { writeCache('contactosGeral', list); }
export async function upsertContactoGabinete(c: ContactoGabinete): Promise<ContactoGabinete> {
  const list = listContactosCache(); const idx = list.findIndex(x=>x.id===c.id); const next=stamp({...c}); if(idx>=0) list[idx]=next; else list.unshift(next); saveContactosCache(list); queueSet(colPath('contactosGeral'), c.id, next); logAudit('save_contacto', c.nome?.slice(0,80) || c.id, undefined, c.clienteId); return next;
}
export async function deleteContactoGabinete(id: string): Promise<void> {
  const alvo = listContactosCache().find(x => x.id === id);
  auditDelete('delete_contacto', id, alvo && { nome: alvo.nome }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now(), updatedAt: Date.now() };
  const list = listContactosCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveContactosCache(list);
  queueSet(colPath('contactosGeral'), id, next);
}
export function newContactoGabineteId():string{ return newId('cgc'); }

export function listAlertasCache(): AlertaGabinete[] { return readCache<AlertaGabinete>('alertasGeral', []); }
export function saveAlertasCache(list: AlertaGabinete[]): void { writeCache('alertasGeral', list); }
export async function upsertAlertaGabinete(a: AlertaGabinete): Promise<AlertaGabinete> {
  const list=listAlertasCache(); const idx=list.findIndex(x=>x.id===a.id); const next=stamp({...a}); if(idx>=0) list[idx]=next; else list.unshift(next); saveAlertasCache(list); notificarAtualizacaoLocal('alertasGeral'); queueSet(colPath('alertasGeral'), a.id, next); logAudit('save_alerta', a.texto?.slice(0,80) || a.id, undefined, a.clienteId); return next;
}
export async function deleteAlertaGabinete(id: string): Promise<void> {
  const alvo = listAlertasCache().find(x => x.id === id);
  auditDelete('delete_alerta', id, alvo && { texto: alvo.texto }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now(), updatedAt: Date.now() };
  const list = listAlertasCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveAlertasCache(list);
  queueSet(colPath('alertasGeral'), id, next);
}
export function newAlertaGabineteId():string{ return newId('alt'); }

export function listOcorrenciasCache(): OcorrenciaGabinete[] { return readCache<OcorrenciaGabinete>('ocorrencias', []); }
export function saveOcorrenciasCache(list: OcorrenciaGabinete[]): void { writeCache('ocorrencias', list); }
export async function upsertOcorrencia(o: OcorrenciaGabinete): Promise<OcorrenciaGabinete> {
  const list=listOcorrenciasCache(); const idx=list.findIndex(x=>x.id===o.id); const oo=stamp({...o}); if(idx>=0) list[idx]=oo; else list.unshift(oo); saveOcorrenciasCache(list); queueSet(colPath('ocorrencias'), o.id, oo); logAudit('save_ocorrencia', o.descricao?.slice(0,80) || o.id, undefined, o.clienteId); return oo;
}
export async function deleteOcorrencia(id: string): Promise<void> {
  const alvo = listOcorrenciasCache().find(x => x.id === id);
  auditDelete('delete_ocorrencia', id, alvo && { descricao: alvo.descricao }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now() };
  const list = listOcorrenciasCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveOcorrenciasCache(list);
  queueSet(colPath('ocorrencias'), id, next);
}
export function newOcorrenciaId():string{ return newId('oco'); }

export function listDocumentosGeralCache(): GabineteDocumento[] { return readCache<GabineteDocumento>('documentos', []); }
export function saveDocumentosGeralCache(list: GabineteDocumento[]): void { writeCache('documentos', list); }
export async function upsertDocumentoGeral(d: GabineteDocumento): Promise<GabineteDocumento> {
  const list=listDocumentosGeralCache(); const idx=list.findIndex(x=>x.id===d.id); const dd=stamp({...d}); if(idx>=0) list[idx]=dd; else list.unshift(dd); saveDocumentosGeralCache(list); queueSet(colPath('documentos'), d.id, dd as unknown as Record<string,unknown>); logAudit('save_documento', d.nome?.slice(0,80) || d.id, undefined, d.clienteId); return dd;
}
export async function deleteDocumentoGeral(id: string): Promise<void> {
  const alvo = listDocumentosGeralCache().find(x => x.id === id);
  auditDelete('delete_documento', id, alvo && { nome: alvo.nome }, alvo?.clienteId);
  if (!alvo) return;
  const next = { ...alvo, deletedAt: Date.now() };
  const list = listDocumentosGeralCache();
  const idx = list.findIndex(x => x.id === id);
  if (idx >= 0) list[idx] = next;
  saveDocumentosGeralCache(list);
  queueSet(colPath('documentos'), id, next);
}
export function newDocumentoGeralId():string{ return newId('doc'); }

// Fase 3 — avença já no GabineteCliente acima

// ─── Alertas — helpers Fase 1 ────────────────────────────────────────────────
export function getAlertasVencidos(cli: GabineteCliente, diasAviso = 30): { tipo: keyof NonNullable<GabineteCliente['alertas']>; vencimento: number; dias: number }[] {
  if (!cli.alertas) return [];
  const now = Date.now();
  const out: { tipo: keyof NonNullable<GabineteCliente['alertas']>; vencimento: number; dias: number }[] = [];
  for (const [k, v] of Object.entries(cli.alertas) as [keyof NonNullable<GabineteCliente['alertas']>, number | undefined][]) {
    if (!v) continue;
    const dias = Math.ceil((v - now) / 86400000);
    if (dias <= diasAviso) out.push({ tipo: k, vencimento: v, dias });
  }
  return out.sort((a,b)=> a.vencimento - b.vencimento);
}

// ─── Subscriptions LIVE (onSnapshot) ─────────────────────────────────────────
// Cada subscribe tenta Firestore live; se falhar (offline/sem auth), devolve o cache
// e mantém o callback com o cache. Quando a rede voltar, o snapshot atualiza sozinho.

function makeSubscriber<T>(col: string, mapFn?: (d: unknown) => T) {
  return (cb: (items: T[]) => void): Unsubscribe => {
    // emite cache imediatamente (sem flash vazio)
    try { cb(readCache<T>(col, [])); } catch {}
    // tenta live
    try {
      const q = query(collection(db, colPath(col)), orderBy('_updatedAt', 'desc'));
      const unsub = onSnapshot(q, (snap) => {
        const items: T[] = [];
        snap.forEach(docSnap => {
          const data = docSnap.data() as T;
          // remove campo interno _updatedAtServer se vier
          items.push(mapFn ? mapFn(data) : data);
        });
        // Snapshot VAZIO vindo da cache local (offline/quota) não é verdade do
        // servidor: escrevê-lo apagava a cache e a coleção aparecia vazia até
        // voltar a rede. Só aceitamos vazio quando veio mesmo do servidor.
        if (snap.empty && snap.metadata?.fromCache) {
          const local = readCache<T>(col, []);
          if (local.length > 0) { cb(local); return; }
        }
        // O snapshot é a verdade do servidor, mas não pode apagar escritas que
        // ainda estão na outbox (quota/rede): funde-as por id antes de gravar.
        const pendentes = listOps().filter((op) => op.path === colPath(col));
        let finais = items;
        if (pendentes.length > 0) {
          const porId = new Map<string, T>();
          for (const it of items) {
            const id = (it as unknown as { id?: string }).id;
            if (id) porId.set(String(id), it);
          }
          for (const op of pendentes) {
            if (op.kind === 'delete') porId.delete(op.docId);
            else if (op.data) porId.set(op.docId, { ...(op.data as T), id: op.docId } as T);
          }
          finais = [...porId.values()];
        }
        writeCache(col, finais as unknown as T[]);
        cb(finais);
      }, (err) => {
        console.warn(`[gabinete] onSnapshot ${col} erro:`, err);
        // mantém cache
      });
      return unsub;
    } catch (e) {
      console.warn(`[gabinete] subscribe ${col} sem Firestore (offline/demo):`, e);
      return () => {};
    }
  };
}

export const subscribeClientes = makeSubscriber<GabineteCliente>('clientes');
export const subscribeTarefas = makeSubscriber<Tarefa>('tarefas');
const subscribeObrigacoesBase = makeSubscriber<Obrigacao>('obrigacoes');
export const subscribeObrigacoes = (cb: (items: Obrigacao[]) => void) =>
  subscribeObrigacoesBase((items) => cb(comCalendarioLocal(items)));
export const subscribeCofre = makeSubscriber<CofreEntrada>('cofre');
const subscribeColaboradoresBase = makeSubscriber<Colaborador>('colaboradores');
/**
 * O snapshot do Firestore é a verdade do servidor, mas quando uma escrita
 * falha (quota/rede) o colaborador acabado de criar só existe no cache e
 * desaparecia da lista. Aqui mantemos os pendentes locais e escondemos os
 * que foram removidos nesta sessão (mesmo que o delete ainda não tenha ido).
 */
export const subscribeColaboradores = (cb: (items: Colaborador[]) => void) =>
  subscribeColaboradoresBase((items) => {
    const mapa = new Map(items.map((c) => [c.id, c] as const));
    for (const c of listColaboradoresCache()) {
      if (!mapa.has(c.id)) mapa.set(c.id, c);
    }
    for (const id of colaboradoresRemovidosLocal) mapa.delete(id);
    cb([...mapa.values()]);
  });
export const subscribeContactosGeral = makeSubscriber<ContactoGabinete>('contactosGeral');
export const subscribeAlertasGeral = makeSubscriber<AlertaGabinete>('alertasGeral');
export const subscribeOcorrencias = makeSubscriber<OcorrenciaGabinete>('ocorrencias');
export const subscribeDocumentosGeral = makeSubscriber<GabineteDocumento>('documentos');
export const subscribeConversas = makeSubscriber<Conversa>('conversas');
export const subscribeModelos = makeSubscriber<ModeloComunicacao>('modelos');
export const subscribeEnvios = makeSubscriber<EnvioComunicacao>('envios');
export const subscribeTempos = makeSubscriber<Tempo>('tempos');
export const subscribeActas = makeSubscriber<Acta>('actas');

// Escrita genérica por coleção — usada pelo restauro de cópia de segurança.
// Mantém o caminho local-first (cache + outbox) das escritas normais.
export function guardarRegistoGabinete(col: string, id: string, data: Record<string, unknown>): void {
  queueSet(colPath(col), id, { ...data, id });
  const cache = readCache<Record<string, unknown>>(col, []);
  const idx = cache.findIndex((x) => x.id === id);
  const next = idx >= 0 ? cache.map((x) => (x.id === id ? { ...data, id } : x)) : [...cache, { ...data, id }];
  writeCache(col, next);
  notificarAtualizacaoLocal(col);
}

// One-shot fetch (para seed/migração)
export async function fetchAll<T>(col: string): Promise<T[]> {
  try {
    const snap = await getDocs(collection(db, colPath(col)));
    const items: T[] = [];
    // O id vive no nome do documento, não dentro dos dados — sem o carimbo,
    // o backup saía sem identificadores e o restauro recusava o ficheiro.
    snap.forEach(d => items.push({ ...(d.data() as Record<string, unknown>), id: d.id } as unknown as T));
    writeCache(col, items as unknown as T[]);
    return items;
  } catch {
    return readCache<T>(col, []);
  }
}

// ─── Lixeira — restaurar / purgar (soft-delete) ──────────────────────────────
// Todas as coleções operacionais guardam `deletedAt` em vez de apagar o doc.
// A Lixeira lista esses registos; restaurar volta a pôr `deletedAt` a undefined;
// purgar é o único delete definitivo (admin) e o cofre mantém delete direto.
export const LIXEIRA_COLS = {
  clientes: 'clientes',
  tarefas: 'tarefas',
  obrigacoes: 'obrigacoes',
  contactos: 'contactosGeral',
  alertas: 'alertasGeral',
  ocorrencias: 'ocorrencias',
  documentos: 'documentos',
} as const;
export type LixeiraColKey = keyof typeof LIXEIRA_COLS;

type LixeiraItem = { id: string; deletedAt?: number; clienteId?: string; updatedAt?: number };

export function restaurarGabineteItem(tipo: LixeiraColKey, id: string): void {
  const col = LIXEIRA_COLS[tipo];
  const list = readCache<LixeiraItem>(col, []);
  const idx = list.findIndex(x => x.id === id);
  if (idx < 0) return;
  // 0 em vez de undefined: o setDoc usa merge e campos undefined são ignorados,
  // por isso o deletedAt antigo ficaria no servidor e o registo nunca saía da lixeira.
  const next: LixeiraItem = { ...list[idx], deletedAt: 0, updatedAt: Date.now() };
  list[idx] = next;
  writeCache(col, list);
  queueSet(colPath(col), id, next);
  logAudit('restaurar_item', `${tipo}:${id}`, undefined, next.clienteId);
}

export async function purgarGabineteItem(tipo: LixeiraColKey, id: string): Promise<void> {
  const col = LIXEIRA_COLS[tipo];
  const list = readCache<LixeiraItem>(col, []).filter(x => x.id !== id);
  writeCache(col, list);
  queueRemove(colPath(col), id);
  logAudit('purgar_item', `${tipo}:${id}`);
}

/** Coleções que pertencem a um cliente e têm de sair com ele. */
export const COLS_DO_CLIENTE = [
  'tarefas', 'obrigacoes', 'cofre', 'conversas', 'envios', 'tempos', 'actas',
  'contactosGeral', 'alertasGeral', 'ocorrencias', 'documentos',
] as const;

/**
 * Apaga definitivamente um cliente E tudo o que aponta para ele.
 *
 * Sem isto, o "Apagar definitivo" deixava as senhas do cofre, tarefas e
 * obrigações órfãs — invisíveis na ficha mas ainda na base de dados.
 */
export async function purgarClienteDefinitivo(id: string): Promise<number> {
  let dependentes = 0;
  for (const col of COLS_DO_CLIENTE) {
    const lista = readCache<{ id: string; clienteId?: string }>(col, []);
    const { apagar, manter } = separarDependentes(lista, id);
    if (!apagar.length) continue;
    writeCache(col, manter);
    for (const item of apagar) queueRemove(colPath(col), item.id);
    dependentes += apagar.length;
  }
  await purgarGabineteItem('clientes', id);
  logAudit('purgar_cliente_completo', id, { dependentes });
  return dependentes;
}

// ─── Migração one-shot — Assuntos viram Tarefas ──────────────────────────────
// A entidade `assuntosGeral` foi substituída por Tarefas (com prazo/estado/
// responsável). Copia cada assunto sem tarefa espelho e apaga os docs antigos.
// Marker em `meta` torna a operação idempotente em todas as máquinas.
const ASSUNTOS_MIGRADOS_MARKER = 'assuntos-migrados-v1';

export async function migrarAssuntosParaTarefasV1(): Promise<number> {
  const metaCache = readCache<{ id: string }>('meta', []);
  if (metaCache.some(m => m.id === ASSUNTOS_MIGRADOS_MARKER)) return 0;

  let assuntos: AssuntoLegacy[] = [];
  try {
    const snap = await getDocs(collection(db, colPath('assuntosGeral')));
    snap.forEach(d => assuntos.push(d.data() as AssuntoLegacy));
  } catch {
    assuntos = readCache<AssuntoLegacy>('assuntosGeral', []);
  }

  const titulosExistentes = new Set(
    listTarefasCache().map(t => `${t.clienteId ?? ''}|${(t.titulo || '').trim().toLowerCase()}`),
  );
  let criados = 0;
  for (const a of assuntos) {
    if (!a?.id || !a.titulo?.trim() || !a.clienteId) continue;
    const chave = `${a.clienteId}|${a.titulo.trim().toLowerCase()}`;
    if (titulosExistentes.has(chave)) continue;
    titulosExistentes.add(chave);
    await upsertTarefa(tarefaFromAssunto(a, newTarefaId()));
    criados++;
  }

  for (const a of assuntos) {
    if (a?.id) queueRemove(colPath('assuntosGeral'), a.id);
  }
  writeCache('assuntosGeral', []);
  const marker = { id: ASSUNTOS_MIGRADOS_MARKER, migratedAt: Date.now(), count: assuntos.length };
  writeCache('meta', [...metaCache, marker]);
  queueSet(colPath('meta'), ASSUNTOS_MIGRADOS_MARKER, marker);
  return criados;
}

// ─── Gerador automático de obrigações fiscais ─────────────────────────────────
// Cria instâncias do ano com base no perfil do cliente (regime IVA, volume, território).
// Idempotente: não duplica se já existe mesmo (clienteId+tipo+periodo).
export function gerarObrigacoesParaCliente(cli: GabineteCliente, ano = new Date().getFullYear()): Obrigacao[] {
  const existentes = listObrigacoesCache();
  // Chave inclui a célula (catálogo/pilar) para não colidir quando o tipo é 'dossier'.
  const chaveObr = (o: Pick<Obrigacao, 'clienteId' | 'tipo' | 'periodo' | 'catalogoId' | 'mapa' | 'pilarId'>) =>
    `${o.clienteId}:${o.tipo}:${o.periodo}:${o.catalogoId || ''}:${o.mapa || ''}:${o.pilarId || ''}`;
  const jaExiste = new Set(existentes.map(chaveObr));
  const novas: Obrigacao[] = [];
  const push = (o: Omit<Obrigacao, 'id' | 'createdAt' | 'updatedAt'>) => {
    const k = chaveObr(o as Pick<Obrigacao, 'clienteId' | 'tipo' | 'periodo' | 'catalogoId' | 'mapa' | 'pilarId'>);
    if (jaExiste.has(k)) return;
    jaExiste.add(k);
    novas.push({ ...o, id: newObrigacaoId(), createdAt: Date.now(), updatedAt: Date.now() });
  };

  // Obrigações ativas na ficha do cliente (sincroniza Quadro, mapas e geração)
  const ativas = new Set(getObrigacoesAtivas(cli));
  // IVA
  if (ativas.has('iva') && cli.regimeIva === 'mensal') {
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      // IVA mensal: DP até dia 20 do 2.º mês seguinte ao período (CIVA art. 41.º).
      // Período jan (m=1) → venc. 20 mar: new Date(ano, m+1, 20) com m=1 dá março.
      const venc = new Date(ano, m + 1, 20).getTime();
      push({
        tipo: 'iva',
        titulo: `IVA ${mm}/${ano} — ${cli.nome}`,
        clienteId: cli.id,
        clienteNome: cli.nome,
        periodo: `${ano}-${mm}`,
        vencimento: venc,
        estado: venc < Date.now() ? 'atrasada' : 'pendente',
      });
    }
  } else if (ativas.has('iva') && cli.regimeIva === 'trimestral') {
    const trimestres = [3, 6, 9, 12]; // meses de fecho
    const vencMeses = [5, 8, 11, 2]; // venc 20 do 2º mês seguinte (março→maio, junho→agosto, set→nov, dez→fev ano+1)
    trimestres.forEach((mesFim, i) => {
      const mm = String(mesFim).padStart(2, '0');
      const vencMes = vencMeses[i];
      const vencAno = vencMes === 2 ? ano + 1 : ano;
      const venc = new Date(vencAno, vencMes - 1, 20).getTime();
      push({
        tipo: 'iva',
        titulo: `IVA T${i + 1} ${ano} — ${cli.nome}`,
        clienteId: cli.id,
        clienteNome: cli.nome,
        periodo: `${ano}-T${i + 1}`,
        vencimento: venc,
        estado: venc < Date.now() ? 'atrasada' : 'pendente',
      });
    });
  }
  // PEC (Pagamento Especial por Conta) abolido — sem geração de PPC.
  // Modelo 22 / IES (anuais) — só se ativos na ficha do cliente
  if (ativas.has('modelo44')) push({
    tipo: 'modelo22',
    titulo: `Modelo 22 ${ano - 1} — ${cli.nome}`,
    clienteId: cli.id,
    clienteNome: cli.nome,
    periodo: `${ano - 1}`,
    vencimento: new Date(ano, 4, 31).getTime(), // 31 maio
    estado: new Date(ano, 4, 31).getTime() < Date.now() ? 'atrasada' : 'pendente',
  });
  if (ativas.has('ies')) push({
    tipo: 'ies',
    titulo: `IES ${ano - 1} — ${cli.nome}`,
    clienteId: cli.id,
    clienteNome: cli.nome,
    periodo: `${ano - 1}`,
    vencimento: new Date(ano, 6, 15).getTime(), // 15 julho
    estado: new Date(ano, 6, 15).getTime() < Date.now() ? 'atrasada' : 'pendente',
  });

  // SAF-T de faturação (online): entrega até ao dia 5 do mês seguinte.
  if (ativas.has('saft')) {
    for (let m = 1; m <= 12; m++) {
      const mm = String(m).padStart(2, '0');
      const venc = new Date(ano, m, 5).getTime(); // m 0-index → mês seguinte, dia 5
      push({
        tipo: 'dossier',
        catalogoId: 'saft',
        titulo: `SAF-T Faturação ${mm}/${ano} — ${cli.nome}`,
        clienteId: cli.id,
        clienteNome: cli.nome,
        periodo: `${ano}-${mm}`,
        vencimento: venc,
        estado: venc < Date.now() ? 'atrasada' : 'pendente',
      });
    }
  }

  // Persiste as novas (cache + Firestore fire-and-forget)
  if (novas.length) {
    const all = [...existentes, ...novas];
    saveObrigacoesCache(all);
    novas.forEach(o => queueSet(colPath('obrigacoes'), o.id, o));
    // também cria tarefas espelho para cada obrigação
    novas.forEach(o => {
      const t: Tarefa = {
        id: newTarefaId(),
        titulo: o.titulo,
        tipo: 'obrigacao',
        estado: o.estado === 'atrasada' ? 'atrasada' : 'todo',
        prioridade: o.tipo === 'iva' ? 'alta' : 'media',
        clienteId: cli.id,
        clienteNome: cli.nome,
        dataVencimento: o.vencimento,
        origem: 'obrigacao_auto',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      // cache + firestore
      const tList = listTarefasCache();
      tList.unshift(t);
      saveTarefasCache(tList);
      queueSet(colPath('tarefas'), t.id, t);
    });
  }
  return novas;
}

// Mapeamento dos enums do perfil (EmpresaRecord) para os do GabineteCliente.
// Exportado para testes: eram estes os valores que ficavam sempre errados.
export function mapRegimeIvaCliente(ri?: string): GabineteCliente['regimeIva'] {
  return (ri === 'isento' || ri === 'isencao53') ? 'isencao53'
    : (ri === 'normal_mensal' || ri === 'mensal') ? 'mensal'
    : 'trimestral';
}
export function mapTipoEntidadeCliente(t?: string): GabineteCliente['tipoEntidade'] {
  const m: Record<string, GabineteCliente['tipoEntidade']> = {
    eni: 'ENI', lda: 'LDA', unipessoal: 'UNIPESSOAL', sa: 'OUTRO', socio_unico: 'OUTRO',
  };
  return m[String(t || '').toLowerCase()] || 'LDA';
}

// Migração: cada EmpresaRecord vira GabineteCliente (one-off, idempotente por NIF)
export async function migrarEmpresasParaGabinete(empresas: { id: string; nome: string; nif: string; empresaId?: string; profile?: { regimeIva?: string; tipoEntidade?: string; email?: string; telefone?: string; morada?: string; codigoPostal?: string; localidade?: string; cae?: string; caeDescricao?: string; inicioAtividade?: number; regimeContabilidade?: string; nrFuncionarios?: number } }[]): Promise<number> {
  const existentes = listClientesCache();
  const nifsExistentes = new Set(existentes.map(c => (c.nif || '').replace(/\D/g, '')));
  const empresaIds = new Set(existentes.map(c => c.empresaId).filter(Boolean) as string[]);
  let criados = 0;
  for (const e of empresas) {
    const nifDigits = (e.nif || '').replace(/\D/g, '');
    const empresaId = e.empresaId || e.id;
    if (empresaId && empresaIds.has(empresaId)) continue;
    if (nifDigits && nifsExistentes.has(nifDigits)) continue;
    const regimeIva = mapRegimeIvaCliente(e.profile?.regimeIva);
    const tipoEntidade = mapTipoEntidadeCliente(e.profile?.tipoEntidade);
    const cli: GabineteCliente = {
      id: newClienteId(),
      nome: e.nome || 'Sem nome',
      nif: e.nif || '',
      tipoEntidade,
      regimeIva,
      estado: 'ativo',
      empresaId,
      email: e.profile?.email,
      telefone: e.profile?.telefone,
      municipio: e.profile?.localidade,
      caes: e.profile?.cae,
      caeDescricao: e.profile?.caeDescricao,
      inicioAtividade: e.profile?.inicioAtividade,
      regimeContab: e.profile?.regimeContabilidade === 'simplificado' ? 'simplificado'
        : e.profile?.regimeContabilidade === 'organizada' ? 'organizada' : undefined,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    await upsertCliente(cli);
    criados++;
    if (nifDigits) nifsExistentes.add(nifDigits);
    if (empresaId) empresaIds.add(empresaId);
  }
  return criados;
}
