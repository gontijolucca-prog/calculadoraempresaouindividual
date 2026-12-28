/**
 * POST /api/db/ops — lote atómico de escritas num gabinete (ver _dbApi.ts).
 * Rota real do Pages Functions: functions/api/db/ops.ts → /api/db/ops.
 * Outros métodos → 405 (Allow: POST, OPTIONS).
 */
import { tratarOps, tratarOptions, respostaMetodoNaoPermitido } from '../../_dbApi';
import type { PagesFunction } from '../../_dbApi';

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'POST') return tratarOps(ctx);
  if (metodo === 'OPTIONS') return tratarOptions(ctx.request, ctx.env);
  return respostaMetodoNaoPermitido(['POST', 'OPTIONS'], ctx.request.headers.get('Origin'), ctx.env);
};

export const onRequestPost = tratarOps;

export const onRequestOptions: PagesFunction = async ({ request, env }) => tratarOptions(request, env);
