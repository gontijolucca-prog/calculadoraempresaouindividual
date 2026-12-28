/**
 * /api/perfil-tecnico — perfil do próprio colaborador técnico.
 *
 *   GET /api/perfil-tecnico   Authorization: Bearer <idToken de conta técnica>
 *     → 200 { ok:true, perfil: EmployeeAccessProfile | null }
 *
 * Mesma forma que `lerPerfilTecnico`/`subscreverPerfilTecnico` de
 * `src/lib/equipaAcesso.ts`: { credentialId, gabineteId, nome, email, role,
 * status:'active'|'revoked'|'error', createdAt, updatedAt }. Devolve também o
 * perfil revogado (status 'revoked') para o cliente mostrar o estado; nunca
 * aceita uid do pedido — é sempre o uid do token. Contas normais → 403.
 */
import { autenticarBearer, claimsTecnicos } from '../_idToken';
import { dbDados, parseJson } from '../_d1';
import {
  type PagesFunction, respostaJson, respostaErro, respostaMetodoNaoPermitido,
  tratarOptions, origemLeituraOk, criarLimitador,
} from '../_apiF3';

const METODOS = 'GET, OPTIONS';
const PERMITIDOS = ['GET', 'OPTIONS'];
const rate = criarLimitador();

export const onRequestGet: PagesFunction = async ({ request, env }) => {
  const origin = request.headers.get('Origin');
  if (!origemLeituraOk(request)) return respostaErro('origem_nao_autorizada', 403, origin, METODOS);
  const user = await autenticarBearer(request, env);
  if (!user) return respostaErro('nao_autenticado', 401, origin, METODOS);
  if (!rate.permitido(`get:${user.uid}`, 120)) return respostaErro('demasiados_pedidos', 429, origin, METODOS);
  const claims = claimsTecnicos(user);
  if (!claims.employeeOnly || !claims.credentialId || !claims.gabineteId) {
    return respostaErro('sem_permissao', 403, origin, METODOS);
  }
  const db = dbDados(env);
  if (!db) return respostaErro('servico_indisponivel', 503, origin, METODOS);
  try {
    const row = await db
      .prepare('SELECT uid, credential_id, gabinete_id, nome, email, role, status, created_at, updated_at, data FROM employee_profiles WHERE uid = ?')
      .bind(user.uid)
      .first<{
        uid?: string; credential_id?: string | null; gabinete_id?: string | null;
        nome?: string | null; email?: string | null; role?: string | null; status?: string | null;
        created_at?: number | null; updated_at?: number | null; data?: string | null;
      }>();
    if (!row) return respostaJson({ ok: true, perfil: null }, 200, origin, METODOS);
    const extra = parseJson<Record<string, unknown>>(row.data, {});
    const statusRaw = row.status ?? extra.status;
    const status = statusRaw === 'revoked' ? 'revoked' : statusRaw === 'error' ? 'error' : 'active';
    const perfil = {
      credentialId: String(row.credential_id ?? extra.credentialId ?? ''),
      gabineteId: String(row.gabinete_id ?? extra.gabineteId ?? ''),
      nome: String(row.nome ?? extra.nome ?? ''),
      email: String(row.email ?? extra.email ?? ''),
      role: String(row.role ?? extra.role ?? ''),
      status,
      createdAt: Number(row.created_at ?? extra.createdAt ?? 0) || 0,
      updatedAt: Number(row.updated_at ?? extra.updatedAt ?? 0) || 0,
    };
    return respostaJson({ ok: true, perfil }, 200, origin, METODOS);
  } catch {
    return respostaErro('falha_ao_ler', 500, origin, METODOS);
  }
};

export const onRequestOptions: PagesFunction = async ({ request }) => tratarOptions(request, METODOS);

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  return respostaMetodoNaoPermitido(PERMITIDOS, ctx.request.headers.get('Origin'));
};
