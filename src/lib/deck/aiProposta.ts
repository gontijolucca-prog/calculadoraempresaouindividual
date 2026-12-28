/**
 * Cliente do endpoint `/api/proposta-ia` (Cloudflare Function, outro branch).
 *
 * Contrato: POST com Bearer Firebase
 * `{ v:1, papel, finalidade, template, contexto, card?, instrucao? }`
 * → `{ ok:true, conteudo:{cards}|{titulos}, meta }`.
 *
 * Falha graciosa: 404/503/erro de rede/timeout/JSON inválido devolvem `null` e
 * o chamador cai no fallback determinístico. Nunca lança, nunca faz log do
 * contexto (sem PII).
 */
import type { DeckCard } from './types';
import type { Finalidade } from './finalidades';
import type { DeckTemplateId } from './templates';
import type { PropostaContexto } from './contexto';

export type PapelIA = 'gerar' | 'reescrever_card' | 'sugerir_titulos';

export interface PropostaIARequest {
  papel?: PapelIA;
  finalidade: Finalidade;
  template: DeckTemplateId;
  contexto: PropostaContexto;
  card?: DeckCard;
  instrucao?: string;
}

export interface PropostaMeta {
  provider?: string;
  modelo?: string;
  finalidade?: string;
}

export interface PropostaResposta {
  /** Array cru de cards (a validação/reparação vive em plan.ts). */
  cards: unknown[] | null;
  titulos: string[];
  meta?: PropostaMeta;
}

export const PROPOSTA_IA_ENDPOINT = '/api/proposta-ia';
export const PROPOSTA_IA_TIMEOUT_MS = 60_000;

/** Lê a resposta do endpoint sem confiar na forma: devolve null se não servir. */
export function parsePropostaResposta(data: unknown): PropostaResposta | null {
  if (!data || typeof data !== 'object') return null;
  const root = data as Record<string, unknown>;
  if (root.ok === false) return null;
  const conteudo = root.conteudo;
  let cards: unknown[] | null = null;
  const titulos: string[] = [];

  if (Array.isArray(conteudo)) {
    cards = conteudo;
  } else if (conteudo && typeof conteudo === 'object') {
    const c = conteudo as Record<string, unknown>;
    if (Array.isArray(c.cards)) cards = c.cards;
    else if (c.card && typeof c.card === 'object') cards = [c.card];
    else if (typeof c.kind === 'string') cards = [c];
    if (Array.isArray(c.titulos)) {
      for (const t of c.titulos) {
        if (typeof t === 'string' && t.trim() && titulos.length < 6) titulos.push(t.trim().slice(0, 120));
      }
    }
  }
  if ((!cards || cards.length === 0) && titulos.length === 0) return null;

  const metaRaw = root.meta;
  let meta: PropostaMeta | undefined;
  if (metaRaw && typeof metaRaw === 'object') {
    const m = metaRaw as Record<string, unknown>;
    meta = {
      ...(typeof m.provider === 'string' ? { provider: m.provider.slice(0, 40) } : {}),
      ...(typeof m.modelo === 'string' ? { modelo: m.modelo.slice(0, 80) } : {}),
      ...(typeof m.finalidade === 'string' ? { finalidade: m.finalidade.slice(0, 30) } : {}),
    };
  }
  return { cards, titulos, ...(meta ? { meta } : {}) };
}

export interface RequestPropostaOpts {
  /** Injeção para testes. */
  fetchImpl?: typeof fetch;
  getToken?: () => Promise<string | null>;
  timeoutMs?: number;
  endpoint?: string;
}

async function defaultToken(): Promise<string | null> {
  try {
    const { auth } = await import('../firebase');
    return (await auth.currentUser?.getIdToken()) || null;
  } catch {
    return null;
  }
}

export async function requestPropostaIA(
  req: PropostaIARequest,
  opts: RequestPropostaOpts = {},
): Promise<PropostaResposta | null> {
  const fetchFn = opts.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : null);
  if (!fetchFn) return null;
  const token = await (opts.getToken ? opts.getToken() : defaultToken());
  if (!token) return null;

  const controller = new AbortController();
  const timeout = opts.timeoutMs ?? PROPOSTA_IA_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const papel: PapelIA = req.papel ?? 'gerar';
    const body = {
      v: 1,
      papel,
      finalidade: req.finalidade,
      template: req.template,
      contexto: req.contexto,
      ...(req.card ? { card: req.card } : {}),
      ...(req.instrucao ? { instrucao: req.instrucao.slice(0, 400) } : {}),
    };
    const res = await fetchFn(opts.endpoint ?? PROPOSTA_IA_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data: unknown = await res.json().catch(() => null);
    return parsePropostaResposta(data);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
