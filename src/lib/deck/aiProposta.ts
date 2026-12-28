/**
 * Cliente do endpoint `/api/proposta-ia` (Cloudflare Function).
 *
 * Contrato REAL do servidor (functions/api/proposta-ia.ts):
 * POST com Bearer Firebase
 * `{ v:1, papel, finalidade, template, contexto, card?, instrucao? }`
 * → `{ ok:true, conteudo:{cards}|{titulo,subtitulo?,body?,itens?}, meta }`.
 *
 * Traduções que o cliente faz para o contrato do servidor:
 * - papel:   'gerar' → 'geral', 'reescrever_card' → 'card'
 * - finalidade: 'fecho_contas' → 'fecho'
 * - contexto: objeto PropostaContexto → string JSON (≤ 6000 chars)
 * - card:     compactado para ≤ 1200 chars (limite do servidor)
 * - resposta de secção (papel 'card') → card com o kind do card original
 *
 * Falha graciosa: 404/503/erro de rede/timeout/JSON inválido devolvem `null` e
 * o chamador cai no fallback determinístico. Nunca lança, nunca faz log do
 * contexto (sem PII).
 */
import type { DeckCard } from './types';
import type { Finalidade } from './finalidades';
import type { DeckTemplateId } from './templates';
import { CONTEXTO_MAX_CHARS, limitarContexto, type PropostaContexto } from './contexto';

export type PapelIA = 'gerar' | 'reescrever_card' | 'sugerir_titulos';
export type PapelServidor = 'geral' | 'card';
export type FinalidadeServidor = 'proposta' | 'fecho' | 'apresentacao';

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
/** Limites do servidor (functions/api/proposta-ia.ts). */
export const PROPOSTA_IA_MAX_CONTEXTO_CHARS = CONTEXTO_MAX_CHARS;
export const PROPOSTA_IA_MAX_CARD_CHARS = 1200;

const PAPEL_SERVIDOR: Record<PapelIA, PapelServidor> = {
  gerar: 'geral',
  reescrever_card: 'card',
  sugerir_titulos: 'geral',
};

const FINALIDADE_SERVIDOR: Record<Finalidade, FinalidadeServidor> = {
  proposta: 'proposta',
  fecho_contas: 'fecho',
  apresentacao: 'apresentacao',
};

export function papelServidor(papel: PapelIA | undefined): PapelServidor {
  return PAPEL_SERVIDOR[papel ?? 'gerar'] ?? 'geral';
}

export function finalidadeServidor(finalidade: Finalidade): FinalidadeServidor {
  return FINALIDADE_SERVIDOR[finalidade] ?? 'proposta';
}

/** Contexto tal como vai no corpo do pedido: string JSON dentro do limite do servidor. */
export function contextoParaServidor(contexto: PropostaContexto, finalidade: Finalidade): string {
  const base = limitarContexto(contexto) as unknown as Record<string, unknown>;
  return JSON.stringify({ ...base, finalidade: finalidadeServidor(finalidade) });
}

type ItemParaIA = { label: string; value?: string; note?: string };
export interface CardParaIA {
  id?: string;
  kind: DeckCard['kind'];
  title?: string;
  subtitle?: string;
  body?: string;
  items?: ItemParaIA[];
}

/**
 * O servidor rejeita `card` com mais de 1200 chars serializados. Cards reais
 * (ex.: preço com 8 serviços e notas) passam facilmente esse limite; aqui
 * reduz-se pela ordem menos destrutiva: notas → body → itens → subtítulo →
 * body → id → texto dos itens. Nunca devolve um card acima do limite.
 */
export function compactarCardParaIA(card: DeckCard): CardParaIA {
  const items: ItemParaIA[] = (card.items ?? []).map((it) => ({
    label: it.label,
    ...(it.value ? { value: it.value } : {}),
    ...(it.note ? { note: it.note } : {}),
  }));
  const base: CardParaIA = {
    ...(card.id ? { id: card.id } : {}),
    kind: card.kind,
    ...(card.title ? { title: card.title } : {}),
    ...(card.subtitle ? { subtitle: card.subtitle } : {}),
    ...(card.body ? { body: card.body } : {}),
    ...(items.length ? { items } : {}),
  };
  const cabe = (c: CardParaIA) => JSON.stringify(c).length <= PROPOSTA_IA_MAX_CARD_CHARS;
  if (cabe(base)) return base;

  // 1) sem as notas dos itens
  const semNotas: CardParaIA = { ...base };
  if (base.items) {
    const limpos = base.items.map(({ note: _note, ...rest }) => rest);
    if (limpos.length) semNotas.items = limpos; else delete semNotas.items;
  }
  if (cabe(semNotas)) return semNotas;

  // 2) body cortado ao que excede
  const passo2: CardParaIA = { ...semNotas };
  if (passo2.body) {
    const excesso = JSON.stringify(passo2).length - PROPOSTA_IA_MAX_CARD_CHARS;
    const novo = passo2.body.slice(0, Math.max(0, passo2.body.length - excesso)).trim();
    if (novo) passo2.body = novo; else delete passo2.body;
  }
  if (cabe(passo2)) return passo2;

  // 3) menos itens (mantém os primeiros)
  const passo3: CardParaIA = { ...passo2, ...(passo2.items ? { items: passo2.items.map((it) => ({ ...it })) } : {}) };
  while (passo3.items && passo3.items.length > 1 && !cabe(passo3)) passo3.items.pop();
  if (cabe(passo3)) return passo3;

  // 4) sem subtítulo, depois sem body, depois sem id
  const passo4: CardParaIA = { ...passo3 };
  delete passo4.subtitle;
  if (cabe(passo4)) return passo4;
  delete passo4.body;
  if (cabe(passo4)) return passo4;
  delete passo4.id;
  if (cabe(passo4)) return passo4;

  // 5) último recurso: encurtar o maior texto dos itens até caber
  const passo5: CardParaIA = { ...passo4 };
  for (let guard = 0; passo5.items && !cabe(passo5) && guard < 2000; guard++) {
    let alvo: ItemParaIA | null = null;
    let campo: 'label' | 'value' = 'label';
    let maior = 1;
    for (const it of passo5.items) {
      if (it.label.length > maior) { maior = it.label.length; alvo = it; campo = 'label'; }
      if (typeof it.value === 'string' && it.value.length > maior) { maior = it.value.length; alvo = it; campo = 'value'; }
    }
    if (!alvo) break;
    if (campo === 'label') alvo.label = alvo.label.slice(0, -1).trim() || '…';
    else if (alvo.value) alvo.value = alvo.value.slice(0, -1).trim();
  }
  if (passo5.items && !cabe(passo5)) {
    passo5.items = passo5.items.slice(0, 1).map((it) => ({ label: it.label.slice(0, 40) }));
  }
  return passo5;
}

function texto(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

/** Converte o bloco `{titulo, subtitulo, body, itens}` do servidor num card. */
export function cardDeSecao(raw: unknown, kind: DeckCard['kind']): unknown {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  const o = raw as Record<string, unknown>;
  if (typeof o.kind === 'string') return o;
  const title = texto(o.titulo) ?? texto(o.title);
  if (!title) return raw;
  const card: Record<string, unknown> = { kind, title };
  const subtitle = texto(o.subtitulo) ?? texto(o.subtitle);
  const body = texto(o.body) ?? texto(o.texto);
  const items = Array.isArray(o.itens) ? o.itens : Array.isArray(o.items) ? o.items : undefined;
  if (subtitle) card.subtitle = subtitle;
  if (body) card.body = body;
  if (items && items.length) card.items = items;
  return card;
}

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
    else if (texto(c.titulo) || texto(c.title)) cards = [c];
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
    const papel = papelServidor(req.papel);
    const body = {
      v: 1,
      papel,
      finalidade: finalidadeServidor(req.finalidade),
      template: req.template,
      contexto: contextoParaServidor(req.contexto, req.finalidade),
      ...(req.card ? { card: compactarCardParaIA(req.card) } : {}),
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
    const parsed = parsePropostaResposta(data);
    if (!parsed) return null;
    // O servidor responde às secções (papel 'card') em `{titulo,...}` sem kind;
    // o kind vem do card original que enviámos para reescrever.
    if (req.card && parsed.cards) {
      parsed.cards = parsed.cards.map((c) => cardDeSecao(c, req.card!.kind));
    }
    return parsed;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
