/**
 * Recolha mínima de erros do cliente.
 * Sem terceiros: grava em `erros` (serviço), com limite por IP.
 * Nunca recebe dados de clientes: só mensagem, stack, URL e user-agent.
 *   POST /api/erros → grava (chamado pelo main.tsx)
 *   GET  /api/erros → lista recentes (header x-admin-secret = AI_ADMIN_SECRET)
 */
import { patchFirestoreDoc, firestoreList } from '../_firebaseAdmin';
import { adminAutorizado, ID_DOC_RE } from '../_adminAuth';

type Env = Record<string, unknown>;
const ORIGENS = new Set(['https://estudo360.pt', 'https://www.estudo360.pt', 'http://localhost:3000', 'http://127.0.0.1:3000']);
const HITS = new Map<string, number[]>();

function limitado(ip: string): boolean {
  const agora = Date.now();
  const janela = (HITS.get(ip) || []).filter((t) => agora - t < 10 * 60 * 1000);
  janela.push(agora);
  HITS.set(ip, janela);
  if (HITS.size > 500) HITS.clear();
  return janela.length > 20;
}

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (!ORIGENS.has(String(origin))) return new Response(null, { status: 403 });
  const ip = request.headers.get('CF-Connecting-IP') || 'sem-ip';
  if (limitado(ip)) return new Response(null, { status: 429 });

  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return new Response(null, { status: 400 }); }

  const corta = (v: unknown, n: number) => String(v ?? '').slice(0, n);
  const msg = corta(body.msg, 300);
  if (!msg) return new Response(null, { status: 400 });

  const id = `err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await patchFirestoreDoc(env, `erros/${id}`, {
    msg,
    stack: corta(body.stack, 2000),
    url: corta(body.url, 300),
    ua: corta(request.headers.get('User-Agent'), 300),
    build: corta(body.build, 20),
    createdAt: Date.now(),
  }).catch(() => {});
  return new Response(null, { status: 204 });
}

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

/** Leitura para a equipa (mesma chave dos tickets): os erros acumulados
 *  deixam de ser invisíveis — GET /api/erros com x-admin-secret.
 *  PATCH /api/erros {id,resolvido} → marca/desmarca como feito. */
export async function onRequestGet({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  try {
    const docs = await firestoreList(env, 'erros');
    const erros = docs
      .map((d) => ({
        id: d.path.split('/').pop() || d.path,
        msg: String(d.data.msg ?? ''),
        stack: String(d.data.stack ?? '').slice(0, 1000),
        url: String(d.data.url ?? ''),
        build: String(d.data.build ?? ''),
        resolvido: d.data.resolvido === true,
        createdAt: typeof d.data.createdAt === 'number' ? d.data.createdAt : null,
      }))
      .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
      .slice(0, 100);
    return json({ erros });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return json({ error: 'limite_temporario', message: 'O Firestore está temporariamente limitado (429). Tente novamente mais tarde.' }, 429);
    }
    return json({ error: 'Falha a ler os erros: ' + msg }, 500);
  }
}

export async function onRequestPatch({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return json({ error: 'JSON inválido.' }, 400); }
  const id = String(body.id ?? '').trim();
  if (!ID_DOC_RE.test(id) || typeof body.resolvido !== 'boolean') {
    return json({ error: 'Envie {id, resolvido} com resolvido verdadeiro/falso.' }, 400);
  }
  try {
    await patchFirestoreDoc(env, `erros/${id}`, { resolvido: body.resolvido });
    return json({ ok: true, id, resolvido: body.resolvido });
  } catch (e) {
    return json({ error: 'Falha a atualizar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}
