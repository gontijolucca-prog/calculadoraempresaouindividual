/**
 * Version Checker: Polls for app updates and notifies user
 *
 * Strategy:
 * - Fetches /version.json on an interval + on focus/visible/online
 * - When a new build appears, shows the centered modal (UpdateNotification)
 *   with an Atualizar agora button — reloading is the user's choice now,
 *   never automatic over their work (pedido do Lucca, 2026-12-18)
 * - Hidden-tab exception: if the tab is hidden with a pending update and
 *   no unsaved edits, it reloads silently so returning lands on the new build
 * - No reload loops (version.json is immutable, index.html is revalidated)
 */

export interface VersionCheckConfig {
  pollIntervalMs?: number; // default 30000
  onUpdateAvailable?: () => void;
  checkUnsavedEdits?: () => boolean; // returns true if unsaved work exists
}

let lastVersion: string | null = null;
let pendingReload = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let updateAvailableCallback: (() => void) | null = null;
let checkUnsavedEditsFn: (() => boolean) | null = null;
let focusHandler: (() => void) | null = null;
let visHandler: (() => void) | null = null;
let unloadHandler: (() => void) | null = null;

export function initVersionChecker(config: VersionCheckConfig = {}) {
  const {
    pollIntervalMs = 30000,
    onUpdateAvailable,
    checkUnsavedEdits,
  } = config;

  updateAvailableCallback = onUpdateAvailable || null;
  checkUnsavedEditsFn = checkUnsavedEdits || null;

  // Initial version fetch
  fetchAndCheckVersion();

  // Poll on interval
  pollTimer = setInterval(() => {
    fetchAndCheckVersion();
  }, pollIntervalMs);

  // Also check when user returns to the tab. `focus` não dispara sempre (trocar
  // de separador, voltar de outra app no telemóvel), por isso ouvimos também
  // `visibilitychange` — garante que ninguém fica preso numa versão antiga só
  // porque o evento de foco não chegou a disparar.
  focusHandler = () => fetchAndCheckVersion();
  visHandler = () => {
    if (document.visibilityState === 'visible') { fetchAndCheckVersion(); return; }
    // Separador escondido com versão nova e sem edições por guardar: recarrega
    // já, para quando a pessoa voltar estar na versão certa sem pedir nada.
    if (pendingReload && (!checkUnsavedEditsFn || !checkUnsavedEditsFn())) {
      pendingReload = false;
      hardReload();
    }
  };
  unloadHandler = () => { if (pollTimer) clearInterval(pollTimer); };
  const onlineHandler = () => fetchAndCheckVersion();
  window.addEventListener('online', onlineHandler);
  window.addEventListener('pageshow', () => fetchAndCheckVersion());
  window.addEventListener('focus', focusHandler);
  document.addEventListener('visibilitychange', visHandler);
  window.addEventListener('beforeunload', unloadHandler);
}

async function fetchAndCheckVersion() {
  // Em dev não existe /version.json (o Vite devolve o index.html) — skip.
  if (import.meta.env.DEV) return;
  try {
    // Append cache-bust query to force fresh fetch from CF
    const response = await fetch('/version.json?t=' + Date.now(), {
      cache: 'no-cache',
    });

    if (!response.ok) {
      return;
    }

    // Pode vir HTML (proxy/CDN a devolver 200 com fallback) — nunca deixar rebentar o parse.
    let data: { buildId?: string; timestamp?: number };
    try { data = (await response.json()) as typeof data; } catch { return; }
    if (!data.buildId) return;
    const currentVersion = data.buildId;

    if (lastVersion === null) {
      // First check — just record it
      lastVersion = currentVersion;
      return;
    }

    if (currentVersion !== lastVersion) {
      pendingReload = true;

      // Só avisa: o modal centrado tem o botão Atualizar agora (manualReload).
      // Nada de reload automático por cima do utilizador. A exceção silenciosa
      // é o separador escondido (visHandler acima), onde ninguém está a trabalhar.
      updateAvailableCallback?.();

      lastVersion = currentVersion;
    }
  } catch (error) {
    if (import.meta.env.DEV) console.error('[Version Checker] Error checking version:', error);
  }
}

export function stopVersionChecker() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (focusHandler) { window.removeEventListener('focus', focusHandler); focusHandler = null; }
  if (visHandler) { document.removeEventListener('visibilitychange', visHandler); visHandler = null; }
  if (unloadHandler) { window.removeEventListener('beforeunload', unloadHandler); unloadHandler = null; }
}

/**
 * URL para recarregar de facto: um URL exatamente igual (location.replace(
 * location.href)) é um no-op no Chrome — foi por isso que o botão
 * "Atualizar agora" não fazia nada. O parâmetro `_r` torna o URL diferente
 * (e salta caches do index.html), mantendo o hash da rota e os restantes
 * parâmetros (ex.: convites/versões).
 */
export function urlParaRecarregar(href: string, agora: number = Date.now()): string {
  const u = new URL(href);
  u.searchParams.set('_r', String(agora));
  return u.toString();
}

export function hardReload(): void {
  try { window.dispatchEvent(new CustomEvent('estudo360:flush-audit')); } catch { /* sem queue */ }
  try {
    window.location.replace(urlParaRecarregar(window.location.href));
  } catch {
    try { window.location.reload(); } catch { /* último recurso */ }
  }
}

export function manualReload(): void {
  hardReload();
}
