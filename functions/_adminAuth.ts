/**
 * Autenticação partilhada dos endpoints de administração (tickets e erros).
 *
 * Aceita duas chaves: `AI_ADMIN_SECRET` (uso da equipa de desenvolvimento)
 * e `TICKETS_LINK_TOKEN` (chave do link público da página de tickets, para
 * abrir em qualquer dispositivo/dispositivo sem conta de administração).
 * Sem nenhuma configurada → fail closed (503).
 */
type Env = Record<string, unknown>;

export function segredosAdmin(env: Env): string[] {
  return [String(env.AI_ADMIN_SECRET || ''), String(env.TICKETS_LINK_TOKEN || '')].filter(Boolean);
}

export function autorizado(request: Request, env: Env): 'ok' | 'nao-configurado' | 'nao' {
  const segredos = segredosAdmin(env);
  if (!segredos.length) return 'nao-configurado';
  const given = request.headers.get('x-admin-secret') || request.headers.get('x-tickets-token') || '';
  return given && segredos.includes(given) ? 'ok' : 'nao';
}

/** Ids de documentos Firestore gerados pela app (alfanuméricos, `-`/`_`). */
export const ID_DOC_RE = /^[A-Za-z0-9_-]{1,128}$/;
