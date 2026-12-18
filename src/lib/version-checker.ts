/**
 * Version Checker: mantém todos os computadores na build mais recente.
 *
 * Estratégia:
 * - A build sabe qual é o seu próprio commit (__APP_BUILD_ID__, injetado no
 *   build) e compara-o com /version.json (sem cache) a cada 15-30s, ao ganhar
 *   foco, ao voltar à aba, ao recuperar rede e ao restaurar do histórico.
 * - Quando há uma versão nova e não há edições de documento por guardar,
 *   recarrega sozinha com troca de URL (_r) — um refresh real, sem cache, em
 *   todos os computadores, sem ninguém carregar em botões.
 * - Se houver edições por guardar, mostra o modal centrado com "Atualizar
 *   agora" (manual e funcional) e não interrompe o trabalho.
 * - Guarda em sessionStorage a última tentativa automática: se o browser
 *   continuar a servir a build antiga após uma tentativa recente, pára e
 *   mostra o botão manual em vez de entrar num ciclo de recargas.
 * - "Continuar por agora" dispensa aquela versão específica; o próximo
 *   deploy volta a avisar (ou a atualizar sozinho se não houver edições).
 */

declare const __APP_BUILD_ID__: string | undefined;

export interface VersionCheckConfig {
  pollIntervalMs?: number; // default 30000
  onUpdateAvailable?: () => void;
  checkUnsavedEdits?: () => boolean; // true se houver edições por guardar
}

/** Resultado da comparação entre a build aberta e a versão do servidor. */
export type AcaoVersao = 'nada' | 'auto' | 'avisar' | 'ignorar';

export interface TentativaAutoReload {
  destino: string;
  quando: number;
}

const AUTO_RELOAD_KEY = 'estudo360:versao:auto-reload';
export const AUTO_RELOAD_JANELA_MS = 60_000;

let lastVersion: string | null = null;
let lastNotifiedVersion: string | null = null;
let dismissedVersion: string | null = null;
let recarregando = false;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let updateAvailableCallback: (() => void) | null = null;
let checkUnsavedEditsFn: (() => boolean) | null = null;
let focusHandler: (() => void) | null = null;
let visHandler: (() => void) | null = null;
let unloadHandler: (() => void) | null = null;
let onlineHandler: (() => void) | null = null;
let pageshowHandler: (() => void) | null = null;

/** Build ID injetado pelo Vite no bundle; null em dev/testes node. */
export function buildIdEmbutido(): string | null {
  try {
    return typeof __APP_BUILD_ID__ === 'string' && __APP_BUILD_ID__.trim() !== ''
      ? __APP_BUILD_ID__
      : null;
  } catch {
    return null;
  }
}

/** Decide o que fazer perante a versão que o servidor está a servir. */
export function decidirAcaoVersao(args: {
  versaoServidor: string;
  versaoConhecida: string | null;
  temEdicoesPorGuardar: boolean;
  autoRecargaPermitida: boolean;
  dispensada: boolean;
}): AcaoVersao {
  const { versaoServidor, versaoConhecida, temEdicoesPorGuardar, autoRecargaPermitida, dispensada } = args;
  if (!versaoServidor || !versaoConhecida) return 'nada';
  if (versaoServidor === versaoConhecida) return 'nada';
  if (dispensada) return 'ignorar';
  if (temEdicoesPorGuardar) return 'avisar';
  if (!autoRecargaPermitida) return 'avisar';
  return 'auto';
}

/**
 * Evita ciclos: uma tentativa automática para o mesmo destino só volta a ser
 * permitida depois da janela de segurança.
 */
export function podeAutoRecarregar(
  tentativa: TentativaAutoReload | null,
  destino: string,
  agora: number,
  janelaMs: number = AUTO_RELOAD_JANELA_MS,
): boolean {
  if (!tentativa) return true;
  if (tentativa.destino !== destino) return true;
  return agora - tentativa.quando >= janelaMs;
}

function lerTentativaAutoReload(): TentativaAutoReload | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    const raw = sessionStorage.getItem(AUTO_RELOAD_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<TentativaAutoReload> | null;
    if (j && typeof j.destino === 'string' && typeof j.quando === 'number') {
      return { destino: j.destino, quando: j.quando };
    }
  } catch { /* storage indisponível */ }
  return null;
}

function gravarTentativaAutoReload(tentativa: TentativaAutoReload): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify(tentativa));
  } catch { /* sem storage: a janela vira só memória de página */ }
}

export function initVersionChecker(config: VersionCheckConfig = {}) {
  const {
    pollIntervalMs = 30000,
    onUpdateAvailable,
    checkUnsavedEdits,
  } = config;

  stopVersionChecker();
  lastVersion = null;
  lastNotifiedVersion = null;
  dismissedVersion = null;
  recarregando = false;

  updateAvailableCallback = onUpdateAvailable || null;
  checkUnsavedEditsFn = checkUnsavedEdits || null;

  // Primeira verificação já na abertura.
  fetchAndCheckVersion();

  pollTimer = setInterval(() => {
    fetchAndCheckVersion();
  }, pollIntervalMs);

  // Verifica também quando o utilizador volta à aba/rede e quando a aba é
  // escondida (se não houver edições por guardar, atualiza em segundo plano).
  focusHandler = () => fetchAndCheckVersion();
  visHandler = () => fetchAndCheckVersion();
  onlineHandler = () => fetchAndCheckVersion();
  pageshowHandler = () => fetchAndCheckVersion();
  unloadHandler = () => { if (pollTimer) clearInterval(pollTimer); };

  window.addEventListener('focus', focusHandler);
  document.addEventListener('visibilitychange', visHandler);
  window.addEventListener('online', onlineHandler);
  window.addEventListener('pageshow', pageshowHandler);
  window.addEventListener('beforeunload', unloadHandler);
}

async function fetchAndCheckVersion() {
  // Em dev não existe /version.json (o Vite devolve o index.html) — skip.
  if (import.meta.env.DEV || recarregando) return;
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
    // Segunda verificação: entretanto já começou um reload manual/automático.
    if (recarregando) return;
    const versaoServidor = String(data.buildId);

    const embutida = buildIdEmbutido();
    const versaoConhecida = embutida ?? lastVersion;
    if (!versaoConhecida) {
      // Fallback sem build embutida (não deve acontecer em produção):
      // primeira leitura só regista a versão.
      lastVersion = versaoServidor;
      return;
    }

    const agora = Date.now();
    const acao = decidirAcaoVersao({
      versaoServidor,
      versaoConhecida,
      temEdicoesPorGuardar: !!(checkUnsavedEditsFn && checkUnsavedEditsFn()),
      autoRecargaPermitida: podeAutoRecarregar(lerTentativaAutoReload(), versaoServidor, agora),
      dispensada: dismissedVersion === versaoServidor,
    });

    if (acao === 'nada') {
      if (versaoServidor === versaoConhecida) {
        lastNotifiedVersion = null;
        lastVersion = versaoServidor;
      }
      return;
    }
    if (acao === 'ignorar') return;

    if (acao === 'auto') {
      gravarTentativaAutoReload({ destino: versaoServidor, quando: agora });
      hardReload();
      return;
    }

    // 'avisar': há edições por guardar ou já tentámos recarregar há pouco.
    // Mostra o modal uma vez por versão; o botão manual recarrega com _r.
    if (lastNotifiedVersion !== versaoServidor) {
      lastNotifiedVersion = versaoServidor;
      updateAvailableCallback?.();
    }
  } catch (error) {
    if (import.meta.env.DEV) console.error('[Version Checker] Error checking version:', error);
  }
}

/** O utilizador escolheu "Continuar por agora": não repetir o aviso desta versão. */
export function dismissUpdate(): void {
  if (lastNotifiedVersion) dismissedVersion = lastNotifiedVersion;
}

export function stopVersionChecker() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (focusHandler) { window.removeEventListener('focus', focusHandler); focusHandler = null; }
  if (visHandler) { document.removeEventListener('visibilitychange', visHandler); visHandler = null; }
  if (onlineHandler) { window.removeEventListener('online', onlineHandler); onlineHandler = null; }
  if (pageshowHandler) { window.removeEventListener('pageshow', pageshowHandler); pageshowHandler = null; }
  if (unloadHandler) { window.removeEventListener('beforeunload', unloadHandler); unloadHandler = null; }
}

/**
 * URL para recarregar de facto: um URL exatamente igual é um no-op no Chrome
 * (sobretudo com navegação por hash) — foi por isso que o botão "Atualizar
 * agora" não fazia nada. O parâmetro `_r` torna o URL diferente (e salta
 * caches do index.html), mantendo o hash da rota e os restantes parâmetros.
 */
export function urlParaRecarregar(href: string, agora: number = Date.now()): string {
  const u = new URL(href);
  u.searchParams.set('_r', String(agora));
  return u.toString();
}

export function hardReload(): void {
  recarregando = true;
  try { window.dispatchEvent(new CustomEvent('estudo360:flush-audit')); } catch { /* sem queue */ }
  try {
    window.location.replace(urlParaRecarregar(window.location.href));
    return;
  } catch {
    try {
      window.location.reload();
      return;
    } catch { /* último recurso */ }
  }
  recarregando = false;
}

export function manualReload(): void {
  hardReload();
}
