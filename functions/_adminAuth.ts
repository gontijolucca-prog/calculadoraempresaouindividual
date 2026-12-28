/**
 * Autenticação partilhada dos endpoints de administração (tickets e erros).
 *
 * Aceita:
 *  - `AI_ADMIN_SECRET` (uso da equipa de desenvolvimento)
 *  - `TICKETS_LINK_TOKEN` (chave do link público da página de tickets)
 *  - a password de acesso da página de feedback (`PASSWORD_ACESSO`, pedida uma
 *    única vez no ecrã de entrada e enviada no header x-admin-secret). É fraca
 *    por decisão explícita do dono; serve só para os endpoints de administração.
 *  - um Firebase ID token (Bearer) de uma conta de administração da app
 *    (para a vista #ai-sugestoes aberta sem chave, com sessão iniciada)
 *
 * Sem nenhum método válido → fail closed (503 se não há segredos configurados
 * e não foi enviada chave nenhuma; 401 se a chave/token não é válido).
 */
import { bearerToken, verifyFirebaseRequest } from './_auth';

type Env = Record<string, unknown>;

/** Limite de tentativas falhadas por IP (janela de 1 minuto). */
const MAX_FALHAS = 10;
const JANELA_FALHAS_MS = 60_000;
const FALHAS = new Map<string, number[]>();

function ipDoPedido(request: Request): string {
  return request.headers.get('CF-Connecting-IP')
    || (request.headers.get('x-forwarded-for') || '').split(',')[0]?.trim()
    || 'sem-ip';
}

function falhasRecentes(ip: string, agora = Date.now()): number[] {
  return (FALHAS.get(ip) || []).filter((t) => agora - t < JANELA_FALHAS_MS);
}

/** Só para testes: limpa o registo de tentativas falhadas. */
export function resetAdminRateLimit(): void { FALHAS.clear(); }

export type ResultadoAdmin = 'ok' | 'nao-configurado' | 'nao' | 'limitado';

/** Mesma lista de administradores de serviço usada nas regras do Firestore. */
const ADMIN_UIDS = new Set(['gmOnArlqP7bFm8xdZmopanDyzvx2']);
const ADMIN_EMAILS = new Set(['admin@estudo360.pt', 'lucca@estudo360.pt', 'gontijolucca@gmail.com']);

/** Password única de acesso à página de feedback (decisão explícita do dono). */
export const PASSWORD_ACESSO = 'lucca';

/** Comparação exata e em tempo constante (sem trim, sem maiúsculas/minúsculas). */
export function compararExato(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const ba = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ba.length ^ bb.length;
  const n = Math.max(ba.length, bb.length);
  for (let i = 0; i < n; i++) diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export function segredosAdmin(env: Env): string[] {
  return [String(env.AI_ADMIN_SECRET || ''), String(env.TICKETS_LINK_TOKEN || '')].filter(Boolean);
}

export function autorizado(request: Request, env: Env): 'ok' | 'nao-configurado' | 'nao' {
  const given = request.headers.get('x-admin-secret') || request.headers.get('x-tickets-token') || '';
  if (given && compararExato(given, PASSWORD_ACESSO)) return 'ok';
  const segredos = segredosAdmin(env);
  if (!segredos.length) return given ? 'nao' : 'nao-configurado';
  return given && segredos.some((s) => compararExato(given, s)) ? 'ok' : 'nao';
}

export async function adminAutorizado(request: Request, env: Env): Promise<ResultadoAdmin> {
  const ip = ipDoPedido(request);
  const porSegredo = autorizado(request, env);
  if (porSegredo === 'ok') { FALHAS.delete(ip); return 'ok'; }
  try {
    const user = await verifyFirebaseRequest(request, env);
    if (user && (ADMIN_UIDS.has(user.uid) || ADMIN_EMAILS.has((user.email || '').toLowerCase()))) {
      FALHAS.delete(ip);
      return 'ok';
    }
  } catch {
    /* token inválido ou Identity Toolkit indisponível: mantém o resultado do segredo */
  }
  // Só contam tentativas que trouxeram alguma credencial (chave ou Bearer).
  const tentou = !!(request.headers.get('x-admin-secret') || request.headers.get('x-tickets-token') || bearerToken(request));
  if (tentou) {
    const agora = Date.now();
    const recentes = falhasRecentes(ip, agora);
    recentes.push(agora);
    FALHAS.set(ip, recentes);
    if (FALHAS.size > 1000) {
      for (const k of [...FALHAS.keys()]) if (!falhasRecentes(k, agora).length) FALHAS.delete(k);
    }
    // 10 falhas por minuto → a 11.ª tentativa falhada é 429. Uma credencial
    // válida continua a entrar (não bloqueia o uso normal).
    if (recentes.length > MAX_FALHAS) return 'limitado';
  }
  return porSegredo;
}

/** Ids de documentos aceites pela app (alfanuméricos, `-`/`_`). */
export const ID_DOC_RE = /^[A-Za-z0-9_-]{1,128}$/;
