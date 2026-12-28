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
import {
  readCache, writeCache, colPath, newId, notificarAtualizacaoLocal, queueSet, queueRemove, safeDeleteDoc, fetchAll, getGabineteOfficeId,
} from './gabineteInfra';
import { backendEmCache, enviarOps, lerBackend, type BackendNome } from './dataClient';
import { assinarColecao } from './syncEngine';
import type {
  GabineteCliente, Tarefa, ObrigacaoTipo, ObrigacaoEstado,
  ContactoGabinete, AlertaGabinete, OcorrenciaGabinete,
} from './gabineteTipos';
import { getObrigacoesAtivas } from './gabineteTipos';
export {
  GABINETE_SHARED_ID, getGabineteOfficeId, getGabineteOfficeIdOrShared,
  setGabineteOfficeId, migrateGabineteSharedToUser, queueSet, queueRemove, flushOutbox, fetchAll,
} from './gabineteInfra';
export * from './gabineteTipos';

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

// ─── Auditoria de dados (G1/G2/G3) ────────────────────────────────────────────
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
/**
 * Aplica várias obrigações de uma vez: 1 leitura + 1 escrita da cache local
 * e 1 aviso à UI (o caminho antigo fazia isso por registo, com redesenho
 * completo da grelha a cada um). A Firestore continua em segundo plano,
 * um setDoc por registo alterado.
 */
export function aplicarObrigacoesLote(lote: { upserts?: Obrigacao[]; apagarIds?: string[] }): void {
  const upserts = lote.upserts ?? [];
  const apagar = new Set(lote.apagarIds ?? []);
  if (!upserts.length && !apagar.size) return;
  const agora = Date.now();
  const porId = new Map<string, Obrigacao>();
  for (const o of upserts) porId.set(o.id, stamp({ ...o }));
  const vistos = new Set<string>();
  const next = listObrigacoesCache().map(r => {
    if (apagar.has(r.id)) {
      vistos.add(r.id);
      const del = stamp({ ...r, deletedAt: r.deletedAt ?? agora });
      queueSet(colPath('obrigacoes'), r.id, del);
      return del;
    }
    const up = porId.get(r.id);
    if (!up) return r;
    vistos.add(r.id);
    queueSet(colPath('obrigacoes'), r.id, up);
    return up;
  });
  for (const [id, up] of porId) {
    if (vistos.has(id) || apagar.has(id)) continue;
    next.push(up);
    queueSet(colPath('obrigacoes'), id, up);
  }
  saveObrigacoesCache(next);
  notificarAtualizacaoLocal('obrigacoes');
}

/** Várias tarefas de uma vez: 1 leitura + 1 escrita da cache, 1 aviso à UI. */
export function aplicarTarefasLote(upserts: Tarefa[]): void {
  if (!upserts.length) return;
  const porId = new Map<string, Tarefa>();
  for (const t of upserts) porId.set(t.id, stamp({ ...t }));
  const vistos = new Set<string>();
  const next = listTarefasCache().map(r => {
    const up = porId.get(r.id);
    if (!up) return r;
    vistos.add(r.id);
    queueSet(colPath('tarefas'), r.id, up);
    return up;
  });
  for (const [id, up] of porId) {
    if (vistos.has(id)) continue;
    next.unshift(up);
    queueSet(colPath('tarefas'), id, up);
  }
  saveTarefasCache(next);
  notificarAtualizacaoLocal('tarefas');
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
    const apagar: Promise<unknown> = (async () => {
      const gid = getGabineteOfficeId();
      const backend = await lerBackend(gid);
      if (backend === 'd1') {
        await enviarOps(gid, [{ kind: 'delete', col: 'colaboradores', id }]);
        return;
      }
      const { deleteDoc, doc } = await import('firebase/firestore');
      const { db } = await import('./firebase');
      await deleteDoc(doc(db, colPath('colaboradores'), id));
    })();
    // Sem prazo, o SDK pode ficar à espera de rede e a UI fica presa.
    await Promise.race([
      apagar,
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
    const consultar: Promise<boolean> = (async () => {
      const gid = getGabineteOfficeId();
      const backend = await lerBackend(gid);
      if (backend === 'd1') {
        const lista = await fetchAll<Colaborador>('colaboradores');
        return lista.some((c) => c.id === id);
      }
      const [{ getDoc, doc }, { db }] = await Promise.all([import('firebase/firestore'), import('./firebase')]);
      const snap = await getDoc(doc(db, colPath('colaboradores'), id));
      return !!snap && snap.exists();
    })();
    const r = await Promise.race([
      consultar,
      new Promise<null>((res) => setTimeout(() => res(null), 4000)),
    ]);
    return r === true;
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
    const gid = getGabineteOfficeId();
    const iniciarD1 = (): Unsubscribe => assinarColecao<Record<string, unknown>>(col, (items) => {
      const mapped = items.map((it) => {
        const data = it as unknown;
        return mapFn ? mapFn(data) : (data as T);
      });
      cb(mapped);
    });
    const iniciarFirestore = (): Unsubscribe => {
      // tenta live (caminho Firestore intacto)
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
    const emCache = backendEmCache(gid);
    if (emCache === 'd1') return iniciarD1();
    // emite cache imediatamente (sem flash vazio)
    try { cb(readCache<T>(col, [])); } catch {}
    if (emCache === 'firestore') return iniciarFirestore();
    let cancelado = false;
    let unsub: Unsubscribe = () => {};
    void lerBackend(gid)
      .then((backend: BackendNome) => { if (!cancelado) unsub = backend === 'd1' ? iniciarD1() : iniciarFirestore(); })
      .catch(() => { if (!cancelado) unsub = iniciarFirestore(); });
    return () => { cancelado = true; try { unsub(); } catch {} };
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
  // Coleção legada assuntosGeral não existe na API D1: em D1 não há nada a migrar.
  try {
    const gid = getGabineteOfficeId();
    if ((await lerBackend(gid)) === 'd1') return 0;
  } catch { /* segue caminho Firestore */ }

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
