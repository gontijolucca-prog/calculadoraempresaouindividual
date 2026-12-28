/**
 * Recolha mínima de erros do cliente.
 * Armazenamento principal: Cloudflare D1 (binding TICKETS_DB ou DATA_DB),
 * tabela `erros` — independente da quota do Firestore. Se não houver binding
 * D1 (ex.: dev local), mantém o fallback antigo no Firestore (`erros`).
 * Nunca recebe dados de clientes: só mensagem, stack, URL e user-agent.
 *   POST   /api/erros → grava (chamado pelo main.tsx)
 *   GET    /api/erros → lista recentes (x-admin-secret = AI_ADMIN_SECRET / link / password, ou Bearer admin)
 *   PATCH  /api/erros {id,resolvido} → marca/desmarca como feito
 *   DELETE /api/erros?id=… → apaga (administração)
 */
import { patchFirestoreDoc, deleteFirestoreDoc, firestoreList } from '../_firebaseAdmin';
import { adminAutorizado, ID_DOC_RE } from '../_adminAuth';
import {
  apagarErroDb,
  atualizarResolvidoErroDb,
  dbErrosDe,
  erroParaResposta,
  garantirTabelaErros,
  inserirErroDb,
  listarErrosDb,
  migrarErrosFirestoreParaDb,
  novoIdErro,
} from '../_errosDb';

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

  const id = novoIdErro();
  const erro = {
    id,
    msg,
    stack: corta(body.stack, 2000),
    url: corta(body.url, 300),
    ua: corta(request.headers.get('User-Agent'), 300),
    build: corta(body.build, 20),
    createdAt: Date.now(),
    resolvido: false,
  };

  const db = dbErrosDe(env);
  if (db) {
    try {
      await garantirTabelaErros(db);
      await inserirErroDb(db, erro);
    } catch {
      /* recolha de erros nunca falha o cliente */
    }
  } else {
    await patchFirestoreDoc(env, `erros/${id}`, {
      msg: erro.msg,
      stack: erro.stack,
      url: erro.url,
      ua: erro.ua,
      build: erro.build,
      createdAt: erro.createdAt,
    }).catch(() => {});
  }
  return new Response(null, { status: 204 });
}

const json = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

async function gate(request: Request, env: Env): Promise<Response | null> {
  const a = await adminAutorizado(request, env);
  if (a === 'nao-configurado') return json({ error: 'Acesso administrativo não configurado no servidor.' }, 503);
  if (a === 'limitado') return json({ error: 'demasiadas_tentativas', message: 'Demasiadas tentativas falhadas. Tente novamente dentro de um minuto.' }, 429);
  if (a === 'nao') return json({ error: 'Não autorizado.' }, 401);
  return null;
}

/** Leitura para a equipa (mesma chave dos tickets): os erros acumulados
 *  deixam de ser invisíveis — GET /api/erros com x-admin-secret.
 *  PATCH /api/erros {id,resolvido} → marca/desmarca como feito. */
export async function onRequestGet({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const negado = await gate(request, env);
  if (negado) return negado;

  // Caminho principal: D1 (sem quota do Firestore).
  const db = dbErrosDe(env);
  if (db) {
    try {
      await garantirTabelaErros(db);
      // Migra uma vez os erros antigos do Firestore (com cooldown se a quota estiver esgotada).
      await migrarErrosFirestoreParaDb(env, db);
      const erros = (await listarErrosDb(db, 100)).map(erroParaResposta);
      return json({ erros });
    } catch (e) {
      return json({ error: 'Falha a ler os erros: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
  }

  // Fallback antigo (sem binding D1): Firestore.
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
  const negado = await gate(request, env);
  if (negado) return negado;
  let body: Record<string, unknown>;
  try { body = (await request.json()) as Record<string, unknown>; } catch { return json({ error: 'JSON inválido.' }, 400); }
  const id = String(body.id ?? '').trim();
  if (!ID_DOC_RE.test(id) || typeof body.resolvido !== 'boolean') {
    return json({ error: 'Envie {id, resolvido} com resolvido verdadeiro/falso.' }, 400);
  }
  try {
    const db = dbErrosDe(env);
    if (db) {
      await garantirTabelaErros(db);
      const ok = await atualizarResolvidoErroDb(db, id, body.resolvido);
      if (!ok) return json({ error: 'Erro não encontrado.' }, 404);
      return json({ ok: true, id, resolvido: body.resolvido });
    }
    await patchFirestoreDoc(env, `erros/${id}`, { resolvido: body.resolvido });
    return json({ ok: true, id, resolvido: body.resolvido });
  } catch (e) {
    return json({ error: 'Falha a atualizar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}

export async function onRequestDelete({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const negado = await gate(request, env);
  if (negado) return negado;
  const id = String(new URL(request.url).searchParams.get('id') ?? '').trim();
  if (!ID_DOC_RE.test(id)) return json({ error: 'Envie ?id=… com o identificador do erro.' }, 400);
  try {
    const db = dbErrosDe(env);
    if (db) {
      await garantirTabelaErros(db);
      await apagarErroDb(db, id);
      return json({ ok: true, id });
    }
    await deleteFirestoreDoc(env, `erros/${id}`);
    return json({ ok: true, id });
  } catch (e) {
    return json({ error: 'Falha a apagar: ' + (e instanceof Error ? e.message : String(e)) }, 500);
  }
}
