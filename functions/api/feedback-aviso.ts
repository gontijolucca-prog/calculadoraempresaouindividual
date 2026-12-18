/**
 * Aviso "chegou um ticket novo" — best-effort, nunca bloqueia o envio.
 * O cliente chama depois de gravar em `ai_suggestions`; esta Function
 * reencaminha para o webhook já configurado no Pages (FEEDBACK_WEBHOOK_URL
 * + FEEDBACK_TOKEN, o mesmo canal dos logs do chat) para a equipa receber
 * o alerta fora da app. Sem webhook configurado responde 204 na mesma.
 * Sem dados de clientes: só título/detalhe curto, autor, vista e n.º de anexos.
 */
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
  const title = corta(body.title, 200);
  if (!title) return new Response(null, { status: 400 });

  const webhook = String(env.FEEDBACK_WEBHOOK_URL || '').trim();
  if (!webhook) return new Response(null, { status: 204 });

  const token = String(env.FEEDBACK_TOKEN || '').trim();
  try {
    await fetch(webhook, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        kind: 'novo_ticket',
        tipo: body.tipo === 'problema' ? 'problema' : 'sugestao',
        title,
        detail: corta(body.detail, 600),
        autor: corta(body.autor, 100),
        vista: corta(body.vista, 60),
        anexos: Math.max(0, Math.min(3, Number(body.anexos) || 0)),
        at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch { /* best-effort: o ticket já está na cloud; o aviso é só um extra */ }
  return new Response(null, { status: 204 });
}
