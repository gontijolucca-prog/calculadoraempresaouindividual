// Cache local da última lista de tickets carregada COM credencial válida.
// Regras: só se lê depois de autenticado; em 401/403 ou sem credencial é
// apagada e nunca mostrada (não pode revelar tickets a não-admins).
import type { Suggestion } from './suggestions';

export const CHAVE_CACHE = 'estudo360:ai-sugestoes:cache:v1';

export interface CacheTickets {
  items: Suggestion[];
  savedAt: number;
}

type LeituraStorage = Pick<Storage, 'getItem'>;
type EscritaStorage = Pick<Storage, 'setItem'> & Partial<Pick<Storage, 'removeItem'>>;

function storageDaLeitura(storage?: LeituraStorage | null): LeituraStorage | null {
  if (storage !== undefined) return storage;
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

function storageDaEscrita(storage?: EscritaStorage | null): EscritaStorage | null {
  if (storage !== undefined) return storage;
  try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
}

export function lerCache(storage?: LeituraStorage | null): CacheTickets | null {
  const s = storageDaLeitura(storage);
  if (!s) return null;
  try {
    const raw = s.getItem(CHAVE_CACHE);
    if (!raw) return null;
    const j = JSON.parse(raw) as { items?: Suggestion[]; savedAt?: number };
    if (!Array.isArray(j.items)) return null;
    return { items: j.items, savedAt: Number(j.savedAt) || 0 };
  } catch {
    return null;
  }
}

export function guardarCache(items: Suggestion[], storage?: EscritaStorage | null): boolean {
  const s = storageDaEscrita(storage);
  if (!s) return false;
  try {
    s.setItem(CHAVE_CACHE, JSON.stringify({ items: items.slice(0, 100), savedAt: Date.now() }));
    return true;
  } catch {
    return false; /* quota do browser ou modo privado */
  }
}

export function limparCache(storage?: EscritaStorage | null): void {
  const s = storageDaEscrita(storage);
  if (!s) return;
  try { s.removeItem?.(CHAVE_CACHE); } catch { /* ignora */ }
}

/** " às HH:MM" quando há hora conhecida; vazio caso contrário. */
export function sufixoHoraCache(savedAt: number): string {
  if (!savedAt || !Number.isFinite(savedAt)) return '';
  try {
    const hora = new Date(savedAt).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
    return hora ? ` às ${hora}` : '';
  } catch {
    return '';
  }
}
