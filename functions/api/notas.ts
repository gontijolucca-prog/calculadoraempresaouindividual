/**
 * Notas da reunião — escrita sem conta (D1 `notas_reuniao`, binding DATA_DB).
 *
 * O dono do gabinete recebe um link com um marcador (`?m=…`); o marcador é o
 * segredo de leitura/escrita da página. Cada gravação cria uma linha nova
 * (append-only): nenhuma versão anterior é alterada ou apagada.
 *
 *   GET  /api/notas?m=<marcador>  → { ok:true, entries:[{id,text,createdAt}] } (até 20, mais recentes)
 *   POST /api/notas { texto, marcador? } → { ok:true, id } (limite 4000 chars, 40/h por IP)
 *
 * Contrato público mantido do Firestore (`updates`): mesmos códigos de erro
 * (`marcador_invalido`, `texto_vazio`, `texto_longo`, `json_invalido`,
 * `demasiadas_gravacoes`) e CORS só reflete origens conhecidas. Sem detalhes
 * internos nas respostas de erro.
 */
import { dbDados } from '../_d1';
import { criarLimitador } from '../_apiF3';

type Env = Record<string, unknown>;
type PagesFunction = (ctx: { request: Request; env: Env }) => Promise<Response>;

const ORIGENS = new Set([
  'https://estudo360.pt',
  'https://www.estudo360.pt',
  'https://estudo360.pages.dev',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3011',
  'http://localhost:3012',
  'http://127.0.0.1:3011',
  'http://127.0.0.1:3012',
]);

const METODOS = 'GET, POST, OPTIONS';
const PERMITIDOS = ['GET', 'POST', 'OPTIONS'];
const LIMITE_HORA = 40;
const rate = criarLimitador();

/** 64 hex chars. Rejeita cedo para não gastar hashing com lixo. */
export function chaveValida(chave: unknown): chave is string {
  return typeof chave === 'string' && /^[a-f0-9]{32,64}$/i.test(chave);
}

export async function sha256Hex(texto: string): Promise<string> {
  const data = new TextEncoder().encode(texto);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Comparação em tempo constante para não revelar o prefixo correto. */
export function iguaisSeguro(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function cabecalhos(origin: string | null): Record<string, string> {
  const permitido = origin && ORIGENS.has(origin) ? origin : null;
  return {
    ...(permitido ? { 'Access-Control-Allow-Origin': permitido } : {}),
    'Access-Control-Allow-Methods': METODOS,
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabecalhos(origin) },
  });
}

export async function onRequestOptions({ request }: { request: Request }): Promise<Response> {
  const origin = request.headers.get('Origin');
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': ORIGENS.has(String(origin)) ? String(origin) : 'https://estudo360.pt',
      'Access-Control-Allow-Methods': METODOS,
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
  });
}

export async function onRequestGet({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  const marcador = url.searchParams.get('m') || '';

  if (!/^[a-z0-9:_-]{4,64}$/.test(marcador)) return json({ erro: 'marcador_invalido' }, 400, origin);

  const db = dbDados(env);
  if (!db) return json({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    const res = await db
      .prepare("SELECT id, text, created_at FROM notas_reuniao WHERE marcador = ? AND TRIM(text) <> '' ORDER BY created_at DESC LIMIT ?")
      .bind(marcador, 20)
      .all<{ id: string; text: string; created_at: number }>();
    const entries = (res.results || []).map((r) => ({
      id: String(r.id || ''),
      text: String(r.text || ''),
      createdAt: Number(r.created_at) || 0,
    }));
    return json({ ok: true, entries }, 200, origin);
  } catch {
    return json({ erro: 'falha_ao_ler' }, 500, origin);
  }
}

export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const origin = request.headers.get('Origin');

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return json({ erro: 'json_invalido' }, 400, origin);
    body = parsed as Record<string, unknown>;
  } catch {
    return json({ erro: 'json_invalido' }, 400, origin);
  }

  const texto = typeof body.texto === 'string' ? body.texto.trim() : '';
  const marcador = typeof body.marcador === 'string' ? body.marcador : 'proximos:semana-03-11';

  if (!texto) return json({ erro: 'texto_vazio' }, 400, origin);
  if (texto.length > 4000) return json({ erro: 'texto_longo' }, 400, origin);
  if (!/^[a-z0-9:_-]{4,64}$/.test(marcador)) return json({ erro: 'marcador_invalido' }, 400, origin);

  const ip = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'sem-ip';
  if (!rate.permitido(`notas:${ip}`, LIMITE_HORA, 60 * 60 * 1000)) {
    return json({ erro: 'demasiadas_gravacoes' }, 429, origin);
  }

  const db = dbDados(env);
  if (!db) return json({ erro: 'servico_indisponivel' }, 503, origin);
  try {
    const id = `nota_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    await db
      .prepare('INSERT INTO notas_reuniao (id, marcador, text, created_at, autor, atualizado, aprovado) VALUES (?, ?, ?, ?, ?, 0, 0)')
      .bind(id, marcador, texto, Date.now(), marcador)
      .run();
    return json({ ok: true, id }, 200, origin);
  } catch {
    return json({ erro: 'falha_ao_guardar' }, 500, origin);
  }
}

export const onRequest: PagesFunction = async (ctx) => {
  const metodo = ctx.request.method.toUpperCase();
  if (metodo === 'GET') return onRequestGet(ctx);
  if (metodo === 'POST') return onRequestPost(ctx);
  if (metodo === 'OPTIONS') return onRequestOptions(ctx);
  const origin = ctx.request.headers.get('Origin');
  const permitido = origin && ORIGENS.has(origin) ? origin : null;
  return new Response(JSON.stringify({ erro: 'metodo_nao_permitido' }), {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...cabecalhos(permitido),
      Allow: PERMITIDOS.join(', '),
    },
  });
};
