/**
 * GET /api/db/snapshot — snapshot completo paginado ou delta por `desde` (ver _dbApi.ts).
 * Rota real do Pages Functions: functions/api/db/snapshot.ts → /api/db/snapshot.
 * Outros métodos → 405 (Allow: GET, OPTIONS).
 */
import { tratarSnapshot, tratarOptions, respostaMetodoNaoPermitido } from '../../_dbApi';
import type { PagesFunction } from '../../_dbApi';

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return tratarSnapshot(ctx);
  if (metodo === 'OPTIONS') return tratarOptions(ctx.request);
  return respostaMetodoNaoPermitido(['GET', 'OPTIONS'], ctx.request.headers.get('Origin'));
};

export const onRequestGet = tratarSnapshot;

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request);
