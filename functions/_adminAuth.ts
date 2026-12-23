/**
 * Autenticação partilhada dos endpoints de administração (tickets e erros).
 *
 * Aceita:
 *  - `AI_ADMIN_SECRET` (uso da equipa de desenvolvimento)
 *  - `TICKETS_LINK_TOKEN` (chave do link público da página de tickets)
 *  - um Firebase ID token (Bearer) de uma conta de administração da app
 *    (para a vista #ai-sugestoes aberta sem chave, com sessão iniciada)
 *
 * Sem nenhum método válido → fail closed (503 se não há segredos configurados;
 * 401 se há segredos mas a chave/token não é válido).
 */
import { verifyFirebaseRequest } from './_auth';

type Env = Record<string, unknown>;

/** Mesma lista de administradores de serviço usada nas regras do Firestore. */
const ADMIN_UIDS = new Set(['gmOnArlqP7bFm8xdZmopanDyzvx2']);
const ADMIN_EMAILS = new Set(['admin@estudo360.pt', 'lucca@estudo360.pt', 'gontijolucca@gmail.com']);

export function segredosAdmin(env: Env): string[] {
  return [String(env.AI_ADMIN_SECRET || ''), String(env.TICKETS_LINK_TOKEN || '')].filter(Boolean);
}

export function autorizado(request: Request, env: Env): 'ok' | 'nao-configurado' | 'nao' {
  const segredos = segredosAdmin(env);
  if (!segredos.length) return 'nao-configurado';
  const given = request.headers.get('x-admin-secret') || request.headers.get('x-tickets-token') || '';
  return given && segredos.includes(given) ? 'ok' : 'nao';
}

export async function adminAutorizado(request: Request, env: Env): Promise<'ok' | 'nao-configurado' | 'nao'> {
  const porSegredo = autorizado(request, env);
  if (porSegredo === 'ok') return 'ok';
  try {
    const user = await verifyFirebaseRequest(request, env);
    if (user && (ADMIN_UIDS.has(user.uid) || ADMIN_EMAILS.has((user.email || '').toLowerCase()))) return 'ok';
  } catch {
    /* token inválido ou Identity Toolkit indisponível: mantém o resultado do segredo */
  }
  return porSegredo;
}

/** Ids de documentos aceites pela app (alfanuméricos, `-`/`_`). */
export const ID_DOC_RE = /^[A-Za-z0-9_-]{1,128}$/;
