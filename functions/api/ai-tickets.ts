/**
 * Feedback reportado no AI Contabilista: problemas E sugestões de melhoria.
 * É gravado pelo cliente em `ai_suggestions` (tipo='problema'|'sugestao');
 * este endpoint serve para a equipa de dev o ler/atualizar sem abrir a app:
 *   GET    /api/ai-tickets[?tipo=problema|sugestao] → lista (mais recentes primeiro)
 *   PATCH  /api/ai-tickets {id,status} → muda o estado (novo|visto|feito)
 *   DELETE /api/ai-tickets?id=… → apaga permanentemente o ticket
 * Autenticação: header `x-admin-secret` = AI_ADMIN_SECRET ou TICKETS_LINK_TOKEN
 * (chave do link público, ver _adminAuth.ts). Sem secret → 503 (fail closed).
 */
import { firestoreList, patchFirestoreDoc, deleteFirestoreDoc } from '../_firebaseAdmin';
import { autorizado, ID_DOC_RE } from '../_adminAuth';

type Env = Record<string, unknown>;

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

export interface TicketMap {
  id: string;
  tipo: 'problema' | 'sugestao';
  title: string;
  detail: string;
  area: string | null;
  autor: string | null;
  vista: string | null;
  createdAt: number | null;
  status: string;
  anexos: Array<{ nome: string; tipo: string; tamanho: number | null; dataUrl: string }>;
}

/** Mapeia um documento `ai_suggestions` para ticket. Puro/testável.
 *  Docs antigos sem `tipo` contam como sugestão (era o comportamento original). */
export function mapearTicket(d: { path: string; data: Record<string, unknown> }): TicketMap {
  return {
    id: d.path.split('/').pop() || d.path,
    tipo: d.data.tipo === 'problema' ? 'problema' : 'sugestao',
    title: String(d.data.title ?? ''),
    detail: String(d.data.detail ?? ''),
    area: d.data.area ? String(d.data.area) : null,
    autor: d.data.autor ? String(d.data.autor) : null,
    vista: d.data.vista ? String(d.data.vista) : null,
    createdAt: typeof d.data.createdAt === 'number' ? d.data.createdAt : null,
    status: String(d.data.status ?? 'novo'),
    anexos: Array.isArray(d.data.anexos)
      ? (d.data.anexos as Array<Record<string, unknown>>).slice(0, 3).map((a) => ({
          nome: String(a?.nome ?? 'anexo'),
          tipo: String(a?.tipo ?? ''),
          tamanho: typeof a?.tamanho === 'number' ? a.tamanho : null,
          dataUrl: String(a?.dataUrl ?? ''),
        }))
      : [],
  };
}

export async function onRequestGet({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = autorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'AI_ADMIN_SECRET não configurado no servidor.' }, 503);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  try {
    // Feedback completo: problemas E sugestões. `?tipo=problema|sugestao` filtra.
    const filtro = new URL(request.url).searchParams.get('tipo');
    const docs = await firestoreList(env, 'ai_suggestions');
    const tickets = docs
      .map(mapearTicket)
      .filter((t) => filtro === 'problema' || filtro === 'sugestao' ? t.tipo === filtro : true)
      .sort((x, y) => (y.createdAt ?? 0) - (x.createdAt ?? 0))
      .slice(0, 200);
    return json({ tickets });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return json({ error: 'limite_temporario', message: 'O Firestore está temporariamente limitado (429). Tente novamente mais tarde.' }, 429);
    }
    return json({ error: 'Falha a ler os tickets: ' + msg }, 500);
  }
}

const STATUS_VALIDOS = new Set(['novo', 'visto', 'feito']);

export async function onRequestPatch({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = autorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'AI_ADMIN_SECRET não configurado no servidor.' }, 503);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return json({ error: 'JSON inválido.' }, 400); }
  const id = String(body.id ?? '').trim();
  const status = String(body.status ?? '').trim();
  if (!ID_DOC_RE.test(id) || !STATUS_VALIDOS.has(status)) return json({ error: 'Envie {id, status} com status novo|visto|feito.' }, 400);
  try {
    await patchFirestoreDoc(env, `ai_suggestions/${id}`, { status });
    return json({ ok: true, id, status });
  } catch (e) {
    return json({ error: 'Falha a atualizar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}

export async function onRequestDelete({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = autorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'AI_ADMIN_SECRET não configurado no servidor.' }, 503);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  const id = String(new URL(request.url).searchParams.get('id') ?? '').trim();
  if (!ID_DOC_RE.test(id)) return json({ error: 'Envie ?id=… com o identificador do ticket.' }, 400);
  try {
    await deleteFirestoreDoc(env, `ai_suggestions/${id}`);
    return json({ ok: true, id });
  } catch (e) {
    return json({ error: 'Falha a apagar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}
