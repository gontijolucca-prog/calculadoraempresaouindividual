// Autenticação da página escondida de feedback (#ai-sugestoes).
// Módulo sem React nem Firebase: a lógica testa-se em Node com mocks.
//
// Credenciais aceites pelo servidor (/api/ai-tickets e /api/erros), por ordem:
//  1. ?k=<chave> do link público          -> header x-admin-secret
//  2. password guardada neste dispositivo -> header x-admin-secret
//  3. Firebase ID token de conta admin    -> header Authorization: Bearer
//  (sem nenhuma destas -> ecrã de password)

import { CHAVE_CACHE } from './adminCache';

export const CHAVE_PASSWORD = 'estudo360:ai-sugestoes:password:v1';

export interface Armazenamento {
  getItem(chave: string): string | null;
  setItem(chave: string, valor: string): void;
  removeItem(chave: string): void;
}

export interface UtilizadorAuth {
  uid?: string;
  email?: string | null;
  getIdToken(): Promise<string>;
}

export interface AuthAdmin {
  currentUser: UtilizadorAuth | null;
  authStateReady?: () => Promise<void>;
}

export type OrigemCredencial = 'link' | 'password' | 'firebase' | 'nenhuma';

export interface Credencial {
  headers: Record<string, string>;
  origem: OrigemCredencial;
  email?: string | null;
}

/** Armazenamentos disponíveis: localStorage e, se existir, sessionStorage. */
export function armazenamentos(): Armazenamento[] {
  const out: Armazenamento[] = [];
  try { if (typeof localStorage !== 'undefined' && localStorage) out.push(localStorage); } catch { /* bloqueado */ }
  try { if (typeof sessionStorage !== 'undefined' && sessionStorage) out.push(sessionStorage); } catch { /* bloqueado */ }
  return out;
}

export function lerPasswordGuardada(stores: Armazenamento[] = armazenamentos()): string | null {
  for (const s of stores) {
    try {
      const v = s.getItem(CHAVE_PASSWORD);
      if (v) return v;
    } catch { /* continua para o próximo */ }
  }
  return null;
}

/** Guarda a password no primeiro armazenamento que aceitar. */
export function guardarPassword(password: string, stores: Armazenamento[] = armazenamentos()): boolean {
  if (!password) return false;
  for (const s of stores) {
    try {
      s.setItem(CHAVE_PASSWORD, password);
      return true;
    } catch { /* quota/privado: tenta o seguinte */ }
  }
  return false;
}

export function apagarPassword(stores: Armazenamento[] = armazenamentos()): void {
  for (const s of stores) {
    try { s.removeItem(CHAVE_PASSWORD); } catch { /* ignora */ }
  }
}

/** Botão «Sair»: esquece a password E a lista de tickets guardadas no dispositivo. */
export function esquecerAcessoLocal(stores: Armazenamento[] = armazenamentos()): void {
  for (const s of stores) {
    try { s.removeItem(CHAVE_PASSWORD); } catch { /* ignora */ }
    try { s.removeItem(CHAVE_CACHE); } catch { /* ignora */ }
  }
}

/**
 * Espera que o Firebase restaure a sessão (authStateReady), com limite de tempo
 * para a página nunca ficar presa se o SDK não responder.
 */
export async function esperarAuth(auth: AuthAdmin | null | undefined, timeoutMs = 4000): Promise<void> {
  if (!auth || typeof auth.authStateReady !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      auth.authStateReady().catch(() => {}),
      new Promise<void>((resolve) => { timer = setTimeout(resolve, timeoutMs); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/**
 * Escolhe o cabeçalho de autenticação a enviar à API.
 * Com `aguardarAuth: true` espera primeiro pela restauração da sessão Firebase
 * (era o bug: numa página standalone currentUser ainda era null -> 401).
 */
export async function cabecalhoAdmin(
  chaveLink: string | null,
  opts: { auth?: AuthAdmin | null; passwordGuardada?: string | null; aguardarAuth?: boolean; timeoutMs?: number } = {},
): Promise<Credencial> {
  if (chaveLink) return { headers: { 'x-admin-secret': chaveLink }, origem: 'link' };
  if (opts.passwordGuardada) {
    return { headers: { 'x-admin-secret': opts.passwordGuardada }, origem: 'password' };
  }
  const auth = opts.auth ?? null;
  if (opts.aguardarAuth) await esperarAuth(auth, opts.timeoutMs);
  if (auth?.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken();
      if (token) {
        return { headers: { Authorization: `Bearer ${token}` }, origem: 'firebase', email: auth.currentUser.email ?? null };
      }
    } catch { /* sessão inválida/expirada */ }
  }
  return { headers: {}, origem: 'nenhuma' };
}

export type ResultadoResposta = 'ok' | 'sem-acesso' | 'limite' | 'erro-servidor';

/** 401/403 = sem acesso; 429 = limite; resto = erro do servidor. Só o estado HTTP conta. */
export function classificarResposta(status: number): ResultadoResposta {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 401 || status === 403) return 'sem-acesso';
  if (status === 429) return 'limite';
  return 'erro-servidor';
}

export type TipoGate = 'inicial' | 'password-errada' | 'sem-permissao' | 'link-invalido' | 'limite';

/** Texto de apoio mostrado no ecrã de password. */
export function mensagemGate(tipo: TipoGate | null, email?: string | null): string {
  switch (tipo) {
    case 'password-errada':
      return 'Password errada. Tente novamente.';
    case 'limite':
      return 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.';
    case 'sem-permissao':
      return `A conta${email ? ` ${email}` : ''} não tem permissão de administração. Introduza a password de acesso.`;
    case 'link-invalido':
      return 'A chave do link não foi aceite. Introduza a password de acesso ou abra o link completo (com ?k=…).';
    default:
      return 'Introduza a password de acesso para ver o feedback da app neste dispositivo.';
  }
}
