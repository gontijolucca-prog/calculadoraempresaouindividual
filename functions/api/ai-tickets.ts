/**
 * Feedback reportado no AI Contabilista: problemas E sugestões de melhoria.
 *
 * Armazenamento principal: Cloudflare D1 (binding TICKETS_DB), independente do
 * Firestore. Se o binding não existir (ex.: dev local), mantém o fallback
 * antigo no Firestore (`ai_suggestions`).
 *
 *   GET    /api/ai-tickets[?tipo=problema|sugestao] → lista (mais recentes primeiro)
 *   PATCH  /api/ai-tickets {id,status}              → muda o estado (novo|visto|feito)
 *   DELETE /api/ai-tickets?id=…                     → apaga permanentemente
 *   POST   /api/ai-tickets {tickets:[…]}            → importação administrativa
 *
 * Autenticação: header `x-admin-secret` = AI_ADMIN_SECRET ou TICKETS_LINK_TOKEN;
 * ou Firebase ID token (Bearer) de uma conta de administração da app.
 * Sem autenticação válida → 503/401 (fail closed).
 */
import { firestoreList, patchFirestoreDoc, deleteFirestoreDoc } from '../_firebaseAdmin';
import { adminAutorizado, ID_DOC_RE } from '../_adminAuth';
import {
  atualizarStatusTicketDb,
  apagarTicketDb,
  dbDe,
  garantirTabela,
  inserirTicketDb,
  listarTicketsDb,
  migrarFirestoreParaDb,
  normalizarTicketEntrada,
  ticketParaResposta,
} from '../_ticketsDb';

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

/** Mapeia um documento `ai_suggestions` (Firestore) para ticket. Puro/testável.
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
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);

  // Caminho principal: D1 (sem quota do Firestore).
  const db = dbDe(env);
  if (db) {
    try {
      await garantirTabela(db);
      // Migra uma vez os tickets antigos do Firestore (quando a quota deixar ler).
      await migrarFirestoreParaDb(env, db);
      const filtro = new URL(request.url).searchParams.get('tipo');
      let tickets = await listarTicketsDb(db);
      if (filtro === 'problema' || filtro === 'sugestao') tickets = tickets.filter((t) => t.tipo === filtro);
      return json({ tickets: tickets.slice(0, 200).map(ticketParaResposta) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return json({ error: 'Falha a ler os tickets: ' + msg }, 500);
    }
  }

  // Fallback antigo (sem binding D1): Firestore.
  try {
    const filtro = new URL(request.url).searchParams.get('tipo');
    const docs = await firestoreList(env, 'ai_suggestions');
    const tickets = docs
      .map(mapearTicket)
      .filter((t) => (filtro === 'problema' || filtro === 'sugestao' ? t.tipo === filtro : true))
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
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return json({ error: 'JSON inválido.' }, 400); }
  const id = String(body.id ?? '').trim();
  const status = String(body.status ?? '').trim();
  if (!ID_DOC_RE.test(id) || !STATUS_VALIDOS.has(status)) return json({ error: 'Envie {id, status} com status novo|visto|feito.' }, 400);
  try {
    const db = dbDe(env);
    if (db) {
      await garantirTabela(db);
      const ok = await atualizarStatusTicketDb(db, id, status);
      if (!ok) return json({ error: 'Ticket não encontrado.' }, 404);
      return json({ ok: true, id, status });
    }
    await patchFirestoreDoc(env, `ai_suggestions/${id}`, { status });
    return json({ ok: true, id, status });
  } catch (e) {
    return json({ error: 'Falha a atualizar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}

export async function onRequestDelete({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  const id = String(new URL(request.url).searchParams.get('id') ?? '').trim();
  if (!ID_DOC_RE.test(id)) return json({ error: 'Envie ?id=… com o identificador do ticket.' }, 400);
  try {
    const db = dbDe(env);
    if (db) {
      await garantirTabela(db);
      await apagarTicketDb(db, id);
      return json({ ok: true, id });
    }
    await deleteFirestoreDoc(env, `ai_suggestions/${id}`);
    return json({ ok: true, id });
  } catch (e) {
    return json({ error: 'Falha a apagar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}

/** Importação administrativa: { tickets: [...] } (usada para semear o D1 a partir do backup). */
export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  const texto = await request.text();
  if (texto.length > 9_000_000) return json({ error: 'Pedido demasiado grande.' }, 413);
  let body: Record<string, unknown>;
  try { body = JSON.parse(texto) as Record<string, unknown>; } catch { return json({ error: 'JSON inválido.' }, 400); }
  const lista = Array.isArray(body?.tickets) ? (body.tickets as unknown[]) : null;
  if (!lista || !lista.length || lista.length > 500) return json({ error: 'Envie { tickets: [...] } com 1 a 500 tickets.' }, 400);
  const db = dbDe(env);
  if (!db) return json({ error: 'Armazenamento de tickets não configurado.' }, 503);
  try {
    await garantirTabela(db);
    let importados = 0;
    let existentes = 0;
    let erros = 0;
    for (const raw of lista) {
      const norm = normalizarTicketEntrada((raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, { admin: true });
      if (!norm.ok) { erros += 1; continue; }
      const inserido = await inserirTicketDb(db, norm.ticket, true);
      if (inserido) importados += 1;
      else existentes += 1;
    }
    return json({ ok: true, total: lista.length, importados, existentes, erros });
  } catch (e) {
    return json({ error: 'Falha a importar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}
