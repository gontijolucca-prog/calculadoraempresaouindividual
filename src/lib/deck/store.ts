/**
 * Persistência das propostas.
 *
 * Local-first: o deck é sempre gravado em localStorage e enviado para
 * `gabinete/{gabineteId}/propostas/{id}` pela outbox existente (que escolhe
 * Firestore ou `/api/db/ops` conforme o backend do gabinete). O link público
 * é a única operação que exige rede — publicar tem de ser imediato e confirmado.
 *
 * Backend D1 (`lerBackend`): decks via `fetchAll` (cache do syncEngine),
 * propostas públicas via `/api/public-propostas`. Backend Firestore: caminho
 * habitual, inalterado.
 */
import { collection, deleteDoc, doc, getDoc, getDocs, setDoc, Timestamp } from 'firebase/firestore';
import { auth, db } from '../firebase';
import { fetchAll, getGabineteOfficeId, queueRemove, queueSet } from '../gabinete';
import {
  lerBackend,
  obterPropostaPublicaApi,
  publicarPropostaApi,
  revogarPropostaApi,
  type BackendNome,
} from '../dataClient';
import { loadFromStorage, saveToStorage } from '../storage';
import type { OfficeSettings } from '../officeSettings';
import type { DeckDoc } from './types';
import type { DeckTemplateId } from './templates';
import { isTemplateId } from './templates';
import type { Finalidade } from './finalidades';
import { isFinalidade } from './finalidades';
import { expiryFromNow, isExpired, newSlug } from './share';
import { buildPublicPayload, type PublicDeck, type EscritorioPublico } from './publicPayload';

export type { PublicDeck, EscritorioPublico };
export { buildPublicPayload };

export interface DeckMeta {
  id: string;
  titulo: string;
  clienteNome?: string;
  updatedAt: number;
  slug?: string;
  expiresAt?: number;
  template?: DeckTemplateId;
  finalidade?: Finalidade;
}

const INDEX_KEY = 'deck:index';
const DECK_KEY = (id: string) => `deck:${id}`;
const COL = 'propostas';
const colPath = (gabineteId: string) => `gabinete/${gabineteId}/${COL}`;
const PUBLIC_COL = 'publicPropostas';
const SHARED_OFFICE_ID = 'shared';

function currentGabineteId(): string {
  return getGabineteOfficeId();
}

function currentUid(): string {
  return auth.currentUser?.uid || '';
}

async function backendDoGabinete(gid: string): Promise<BackendNome> {
  if (!gid || gid === SHARED_OFFICE_ID) return 'firestore';
  return lerBackend(gid);
}

// ─── Dependências Firestore (substituíveis nos testes) ────────────────────────

export type ResultadoPublicoFirestore =
  | { estado: 'ok'; deck: PublicDeck }
  | { estado: 'expirada' | 'indisponivel' | 'erro' };

/** Snapshot público no Firestore: `expiresAt` continua a ser Timestamp (clientes antigos). */
export type PublicDeckFirestore = Omit<PublicDeck, 'expiresAt'> & { expiresAt: Timestamp; ownerUid: string };

export interface DeckDeps {
  lerDeckFirestore: (gid: string, id: string) => Promise<DeckDoc | null>;
  listarDecksFirestore: (gid: string) => Promise<DeckDoc[]>;
  publicarFirestore: (slug: string, payload: PublicDeckFirestore) => Promise<void>;
  revogarFirestore: (slug: string) => Promise<void>;
  lerPublicoFirestore: (slug: string) => Promise<ResultadoPublicoFirestore>;
}

async function lerDeckFirestorePadrao(gid: string, id: string): Promise<DeckDoc | null> {
  const snap = await getDoc(doc(db, colPath(gid), id));
  if (!snap.exists()) return null;
  return snap.data() as DeckDoc;
}

async function listarDecksFirestorePadrao(gid: string): Promise<DeckDoc[]> {
  const snap = await getDocs(collection(db, colPath(gid)));
  const out: DeckDoc[] = [];
  snap.forEach((d) => { out.push({ ...(d.data() as DeckDoc), id: d.id }); });
  return out;
}

async function publicarFirestorePadrao(slug: string, payload: PublicDeckFirestore): Promise<void> {
  await setDoc(doc(db, PUBLIC_COL, slug), payload);
}

async function revogarFirestorePadrao(slug: string): Promise<void> {
  await deleteDoc(doc(db, PUBLIC_COL, slug));
}

async function lerPublicoFirestorePadrao(slug: string): Promise<ResultadoPublicoFirestore> {
  try {
    const snap = await getDoc(doc(db, PUBLIC_COL, slug));
    if (!snap.exists()) return { estado: 'indisponivel' };
    const deck = snap.data() as PublicDeck;
    if (isExpired(deck.expiresAt)) return { estado: 'expirada' };
    return { estado: 'ok', deck };
  } catch {
    return { estado: 'erro' };
  }
}

function depsDeckPadrao(): DeckDeps {
  return {
    lerDeckFirestore: lerDeckFirestorePadrao,
    listarDecksFirestore: listarDecksFirestorePadrao,
    publicarFirestore: publicarFirestorePadrao,
    revogarFirestore: revogarFirestorePadrao,
    lerPublicoFirestore: lerPublicoFirestorePadrao,
  };
}

let deckDeps: DeckDeps = depsDeckPadrao();

/** Substitui dependências Firestore (testes). `null` repõe as reais. */
export function configurarDeckDeps(parcial: Partial<DeckDeps> | null): void {
  deckDeps = parcial ? { ...depsDeckPadrao(), ...parcial } : depsDeckPadrao();
}

// ─── Metas locais ─────────────────────────────────────────────────────────────

export function listMetas(): DeckMeta[] {
  const list = loadFromStorage<DeckMeta[]>(INDEX_KEY, []);
  return Array.isArray(list) ? [...list].sort((a, b) => b.updatedAt - a.updatedAt) : [];
}

function writeMetas(list: DeckMeta[]): void {
  saveToStorage(INDEX_KEY, list.slice(0, 200));
}

function upsertMeta(deck: DeckDoc): void {
  const meta: DeckMeta = {
    id: deck.id,
    titulo: deck.titulo,
    ...(deck.clienteNome ? { clienteNome: deck.clienteNome } : {}),
    updatedAt: deck.updatedAt,
    ...(deck.slug ? { slug: deck.slug } : {}),
    ...(deck.expiresAt ? { expiresAt: deck.expiresAt } : {}),
    ...(isTemplateId(deck.template) ? { template: deck.template } : {}),
    ...(isFinalidade(deck.finalidade) ? { finalidade: deck.finalidade } : {}),
  };
  const rest = listMetas().filter((m) => m.id !== deck.id);
  writeMetas([meta, ...rest]);
}

export function loadDeckLocal(id: string): DeckDoc | null {
  const deck = loadFromStorage<DeckDoc | null>(DECK_KEY(id), null);
  return deck && deck.id ? deck : null;
}

/** Lê local primeiro e cai na cloud se a cache estiver vazia (Firestore ou D1). */
export async function loadDeck(id: string): Promise<DeckDoc | null> {
  const local = loadDeckLocal(id);
  if (local) return local;
  const gabineteId = currentGabineteId();
  try {
    let deck: DeckDoc | null = null;
    if ((await backendDoGabinete(gabineteId)) === 'd1') {
      const lista = await fetchAll<DeckDoc>(COL);
      const achado = Array.isArray(lista) ? lista.find((d) => d && String(d.id) === id) : null;
      deck = achado ? { ...achado, id } : null;
    } else {
      const remoto = await deckDeps.lerDeckFirestore(gabineteId, id);
      deck = remoto ? { ...remoto, id } : null;
    }
    if (!deck) return null;
    saveToStorage(DECK_KEY(id), deck);
    upsertMeta(deck);
    return deck;
  } catch {
    return null;
  }
}

/** Grava local + cloud (outbox). Devolve já — a UI não espera pela rede. */
export function saveDeck(deck: DeckDoc): DeckDoc {
  const next: DeckDoc = { ...deck, updatedAt: Date.now() };
  saveToStorage(DECK_KEY(next.id), next);
  upsertMeta(next);
  const gabineteId = next.gabineteId || currentGabineteId();
  queueSet(colPath(gabineteId), next.id, next);
  return next;
}

export function removeDeck(id: string): void {
  // Se a proposta tinha link público, apaga-o também — apagar a proposta não
  // pode deixar uma cópia pública viva durante 90 dias.
  const local = loadDeckLocal(id);
  if (local?.slug) void revokeDeck(local.slug).catch(() => {});
  writeMetas(listMetas().filter((m) => m.id !== id));
  saveToStorage(DECK_KEY(id), null);
  queueRemove(colPath(currentGabineteId()), id);
}

/** Junta as metas locais com as que existem na cloud (outros dispositivos). */
export async function syncMetas(): Promise<DeckMeta[]> {
  const local = listMetas();
  try {
    const gabineteId = currentGabineteId();
    let decks: DeckDoc[];
    if ((await backendDoGabinete(gabineteId)) === 'd1') {
      const lista = await fetchAll<DeckDoc>(COL);
      decks = Array.isArray(lista) ? lista : [];
    } else {
      decks = await deckDeps.listarDecksFirestore(gabineteId);
    }
    const byId = new Map(local.map((m) => [m.id, m]));
    for (const deck of decks) {
      if (!deck || !deck.id) continue;
      const meta: DeckMeta = {
        id: deck.id,
        titulo: deck.titulo || 'Proposta',
        ...(deck.clienteNome ? { clienteNome: deck.clienteNome } : {}),
        updatedAt: Number(deck.updatedAt) || Date.now(),
        ...(deck.slug ? { slug: deck.slug } : {}),
        ...(deck.expiresAt ? { expiresAt: Number(deck.expiresAt) } : {}),
        ...(isTemplateId(deck.template) ? { template: deck.template } : {}),
        ...(isFinalidade(deck.finalidade) ? { finalidade: deck.finalidade } : {}),
      };
      const prev = byId.get(deck.id);
      if (!prev || prev.updatedAt < meta.updatedAt) byId.set(deck.id, meta);
    }
    const merged = [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    writeMetas(merged);
    return merged;
  } catch {
    return local;
  }
}

// ─── Link público ─────────────────────────────────────────────────────────────

/**
 * Snapshot público para Firestore. `template`/`finalidade` são campos novos: as
 * regras antigas do Firestore têm lista fechada de chaves e rejeitam-nos.
 * `publishDeck` tenta primeiro o payload completo e, se as regras ainda não
 * tiverem sido actualizadas, repete sem esses campos (o link público continua
 * a funcionar com o fallback pelo `tema`). Ver docs/PROPOSTA-V2.md.
 */
export function publicPayload(
  deck: DeckDoc,
  office: OfficeSettings,
  expiresAt: number,
  opts: { legado?: boolean } = {},
): PublicDeckFirestore {
  return buildPublicPayload(deck, office, {
    slug: deck.slug || '',
    expiresAt: Timestamp.fromMillis(expiresAt),
    ownerUid: currentUid(),
    legado: opts.legado,
  }) as unknown as PublicDeckFirestore;
}

/** Payload para D1: `expiresAt` em ms (número) e sem `ownerUid` (vem do token). */
function publicPayloadD1(deck: DeckDoc, office: OfficeSettings, expiresAt: number): PublicDeck {
  const { ownerUid: _ownerUid, expiresAt: _expiresAt, ...resto } = publicPayload(deck, office, expiresAt);
  return { ...resto, expiresAt };
}

export interface PublishResult {
  slug: string;
  expiresAt: number;
}

/** Cria/substitui o snapshot público. Reutiliza o slug se a proposta já foi publicada. */
export async function publishDeck(deck: DeckDoc, office: OfficeSettings): Promise<PublishResult> {
  const uid = currentUid();
  if (!uid) throw new Error('Sessão expirada — entra de novo para publicar.');
  const slug = deck.slug || newSlug();
  const expiresAt = expiryFromNow();
  const gabineteId = deck.gabineteId || currentGabineteId();
  if ((await backendDoGabinete(gabineteId)) === 'd1') {
    const payload = publicPayloadD1({ ...deck, slug }, office, expiresAt);
    const resp = await publicarPropostaApi(slug, payload);
    if (!resp.ok) throw new Error('Não foi possível publicar a proposta.');
    return {
      slug: resp.slug || slug,
      expiresAt: typeof resp.expiresAt === 'number' && Number.isFinite(resp.expiresAt) ? resp.expiresAt : expiresAt,
    };
  }
  const payload = publicPayload({ ...deck, slug }, office, expiresAt);
  try {
    await deckDeps.publicarFirestore(slug, payload);
  } catch (e) {
    // Regras antigas (lista fechada de chaves) ainda sem template/finalidade:
    // publica na mesma o snapshot compatível em vez de falhar.
    const code = (e as { code?: string } | null)?.code || '';
    const semCamposNovos = code === 'permission-denied' || /permission|insufficient/i.test(String((e as Error)?.message || ''));
    if (!semCamposNovos) throw e;
    await setDoc(doc(db, PUBLIC_COL, slug), publicPayload({ ...deck, slug }, office, expiresAt, { legado: true }));
  }
  return { slug, expiresAt };
}

export async function revokeDeck(slug: string): Promise<void> {
  if ((await backendDoGabinete(currentGabineteId())) === 'd1') {
    await revogarPropostaApi(slug);
    return;
  }
  await deckDeps.revogarFirestore(slug);
}

export interface PublicLoad {
  deck: PublicDeck | null;
  reason?: 'expirada' | 'indisponivel';
}

async function lerPublicoD1(slug: string, motivoFalha: 'expirada' | 'indisponivel'): Promise<PublicLoad> {
  try {
    const resp = await obterPropostaPublicaApi<unknown>(slug);
    const bruto = resp.deck;
    let deck: PublicDeck | null = null;
    if (typeof bruto === 'string') {
      try { deck = JSON.parse(bruto) as PublicDeck; } catch { deck = null; }
    } else if (bruto && typeof bruto === 'object') {
      deck = bruto as PublicDeck;
    }
    if (resp.ok && deck && typeof deck === 'object') {
      if (isExpired(deck.expiresAt)) return { deck: null, reason: 'expirada' };
      return { deck };
    }
    return { deck: null, reason: resp.motivo === 'expirada' ? 'expirada' : 'indisponivel' };
  } catch {
    return { deck: null, reason: motivoFalha };
  }
}

/** Leitura anónima. Backend D1 → API pública; Firestore → regras atuais. */
export async function loadPublicDeck(slug: string): Promise<PublicLoad> {
  const backend = await lerBackend(null);
  if (backend === 'd1') return lerPublicoD1(slug, 'expirada');
  const r = await deckDeps.lerPublicoFirestore(slug);
  if (r.estado === 'ok') return { deck: r.deck };
  if (r.estado === 'expirada') return { deck: null, reason: 'expirada' };
  // Sem flag global D1 (ex.: canário por gabinete): a proposta pode ter sido
  // publicada em D1. Se a API também não a tiver, mantém a resposta do Firestore.
  return lerPublicoD1(slug, r.estado === 'indisponivel' ? 'indisponivel' : 'expirada');
}
