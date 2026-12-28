/**
 * Persistência simples em localStorage.
 * Usado para preservar `clientProfile` e `fichaState` entre refreshes — evita que o
 * consultor perca trabalho ao recarregar a página.
 *
 * Versionamento: bump SCHEMA_VERSION quando alterares estruturas de forma
 * incompatível — dados antigos são descartados em vez de causar TypeError.
 */

const STORAGE_PREFIX = 'estudo360:v1:';
// Prefixo antigo (antes do rebrand RECOFATIMA → Estudo 360). Lido como fallback
// e migrado para o novo, para quem já usava a app não perder o trabalho guardado.
const LEGACY_PREFIX = 'recofatima:v1:';
const SCHEMA_VERSION = 1;

interface Envelope<T> {
  v: number;
  data: T;
}

export function loadFromStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined' || !window.localStorage) return fallback;
  try {
    let raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    // Migração: se não há nada na chave nova, recupera da chave antiga
    // (pré-rebrand) e move-a para a nova, para o utilizador não perder dados.
    if (!raw) {
      const legacy = window.localStorage.getItem(LEGACY_PREFIX + key);
      if (legacy) {
        raw = legacy;
        window.localStorage.setItem(STORAGE_PREFIX + key, legacy);
        window.localStorage.removeItem(LEGACY_PREFIX + key);
      }
    }
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Envelope<T>;
    // `data` falsy (0, false, "") é um valor gravado legítimo — só falta quando
    // é undefined. Antes perdia-se silenciosamente para o fallback.
    if (!parsed || typeof parsed !== 'object' || parsed.v !== SCHEMA_VERSION || parsed.data === undefined) return fallback;
    return parsed.data;
  } catch {
    return fallback;
  }
}

export function saveToStorage<T>(key: string, value: T): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const envelope: Envelope<T> = { v: SCHEMA_VERSION, data: value };
    window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(envelope));
    return true;
  } catch {
    // Quota cheia ou modo privado — o chamador decide (o cofre mostra erro,
    // em vez de fingir que guardou e perder os dados ao recarregar).
    return false;
  }
}

/**
 * Grava só se o conteúdo serializado mudou. Evita reescrever caches grandes
 * (e disparar eventos `storage` noutras abas) quando o snapshot é igual.
 */
export function saveToStorageIfChanged<T>(key: string, value: T): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    const next = JSON.stringify({ v: SCHEMA_VERSION, data: value } satisfies Envelope<T>);
    const storageKey = STORAGE_PREFIX + key;
    if (window.localStorage.getItem(storageKey) === next) return true;
    window.localStorage.setItem(storageKey, next);
    return true;
  } catch {
    return false;
  }
}

export function clearStorage(key: string): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    /* noop */
  }
}

/**
 * Texto bruto gravado nessa chave (sem interpretar). Serve para caches que
 * comparam o valor actual com o que já foi parseado — se o texto não mudou,
 * não vale a pena voltar a chamar `JSON.parse`.
 */
export function peekStorage(key: string): string | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    return window.localStorage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}
