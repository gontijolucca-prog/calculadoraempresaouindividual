/**
 * POST /api/proposta-ia — geração de texto para o criador de propostas (Estudo 360).
 *
 * CONTRATO
 * --------
 * Pedido (JSON, corpo ≤ 32 KB):
 *   {
 *     "v"?: 1,
 *     "finalidade": "proposta" | "fecho" | "apresentacao",
 *     "template": string (1..40, ex.: "editorial"),
 *     "contexto": string (JSON serializado de PropostaContexto, ≤ 6000 chars),
 *     "papel"?: "capa" | "diagnostico" | "ambito" | "equipa" | "investimento"
 *               | "plano" | "contacto" | "card" | "geral"   (omissão = "geral"),
 *     "card"?: objeto (JSON serializado ≤ 1200 chars; obrigatório se papel="card"),
 *     "instrucao"?: string (≤ 500 chars)
 *   }
 *
 * `contexto` tem de ser um objeto JSON com chaves de topo da whitelist
 * (finalidade, escritorio, cliente, fecho, servicos, totais, limites, briefing).
 * Chaves proibidas em qualquer nível (nif, nipc, iban, email, telefone,
 * telemovel, morada, codigoPostal, saftXml, saft, password, token, apiKey,
 * secret, credenciais, contactos) são rejeitadas; NIF/IBAN escritos em texto
 * são mascarados antes de sair para o modelo.
 *
 * Resposta 200:
 *   {
 *     "ok": true,
 *     "conteudo": { "cards": [...] }                // papel = "geral"
 *               | { "titulo": "...", "subtitulo"?: "...",
 *                   "body"?: "...", "itens"?: [{ "label", "value"?, "note"? }] }
 *                                                   // restantes papéis (inclui "card")
 *     "meta": { "provider": "opencode-go" | "openrouter" | "omniroute",
 *               "modelo": "...", "finalidade": "...", "papel": "..." }
 *   }
 *   Cards: { id, kind: cover|section|bullets|stats|pricing|timeline|contact,
 *            title?, subtitle?, body?, items?: [{label, value?, note?}] }
 *   Todo o texto vem limpo (sem HTML nem markdown) e cortado aos limites de
 *   src/lib/deck/types.ts (3..8 cards, primeiro "cover").
 *
 * Erros: { "ok": false, "erro": "...", "detalhe"?: "..." }
 *   403 origem_nao_autorizada · 401 sem_sessao · 405 metodo_nao_permitido
 *   400 json_invalido | validacao · 413 payload_grande | contexto_grande
 *   429 rate_limit · 502 resposta_invalida (todos os modelos responderam 200
 *   mas com JSON/schema inválido) · 503 ia_indisponivel (sem chaves ou todas
 *   as tentativas falharam: HTTP, rede, timeout, vazio) · 500 erro_interno
 *
 * Cadeia de modelos: OpenCode Go (deepseek-v4.1-flash → muse-ember-1.1) →
 * OpenRouter (se OPENROUTER_API_KEY) → OmniRoute (se OMNIROUTE_URL +
 * OMNIROUTE_API_KEY). Timeout por tentativa 25 s, orçamento total 45 s.
 * Rate-limit best-effort em memória: 12/min por IP e 40/h por uid (por
 * isolate; KV/Durable Object fica como passo seguinte).
 */
import {
  PROPOSTA_MODELS,
  OPENROUTER_FALLBACK_MODELS,
  OMNIROUTE_MODELS,
} from '../_models';
import { verifyFirebaseRequest } from '../_auth';
import { mascararDados } from '../_privacidade';
import {
  construirPromptProposta,
  type FinalidadeProposta,
  type PapelProposta,
} from '../_propostaPrompts';

interface Env {
  OPENCODE_GO_KEY?: string;
  OPENROUTER_API_KEY?: string;
  OMNIROUTE_URL?: string;
  OMNIROUTE_API_KEY?: string;
  FIREBASE_API_KEY?: string;
  FIREBASE_AUTH_EMULATOR_HOST?: string;
}

const GO_ENDPOINT = 'https://opencode.ai/zen/go/v1/chat/completions';
const OPENROUTER_ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

const ALLOWED_HOST_SUFFIXES = ['estudo360.pt', 'estudo360.pages.dev', 'localhost', '127.0.0.1'];

// Limites de pedido (espelham o contrato do cliente).
const MAX_BODY_BYTES = 32 * 1024;
const MAX_CONTEXTO_CHARS = 6000;
const MAX_TEMPLATE_CHARS = 40;
const MAX_CARD_CHARS = 1200;
const MAX_INSTRUCAO_CHARS = 500;
const MAX_OUTPUT_TOKENS = 2400;
const TEMPERATURE = 0.5;

// Tempos.
const ATTEMPT_TIMEOUT_MS = 25_000;
const TOTAL_BUDGET_MS = 45_000;

// Rate-limit best-effort por isolate.
const IP_LIMITE = 12;
const IP_JANELA_MS = 60_000;
const UID_LIMITE = 40;
const UID_JANELA_MS = 3_600_000;
const ipHits = new Map<string, number[]>();
const uidHits = new Map<string, number[]>();

// Limites de saída (espelham src/lib/deck/types.ts).
const CARD_KINDS = ['cover', 'section', 'bullets', 'stats', 'pricing', 'timeline', 'contact'] as const;
type CardKind = (typeof CARD_KINDS)[number];
const MIN_CARDS = 3;
const MAX_CARDS = 8;
const MAX_TITLE = 90;
const MAX_SUBTITLE = 140;
const MAX_BODY = 700;
const MAX_ITEMS = 8;
const MAX_ITEM_LABEL = 90;
const MAX_ITEM_VALUE = 60;
const MAX_ITEM_NOTE = 160;

const FINALIDADES: readonly FinalidadeProposta[] = ['proposta', 'fecho', 'apresentacao'];
const PAPEIS: readonly PapelProposta[] = [
  'capa', 'diagnostico', 'ambito', 'equipa', 'investimento', 'plano', 'contacto', 'card', 'geral',
];
const CAMPOS_PEDIDO = new Set(['v', 'finalidade', 'template', 'contexto', 'papel', 'card', 'instrucao']);
const CHAVES_CONTEXTO = new Set([
  'finalidade', 'escritorio', 'cliente', 'fecho', 'servicos', 'totais', 'limites', 'briefing',
]);
const CHAVES_PROIBIDAS = new Set([
  'nif', 'nipc', 'iban', 'email', 'telefone', 'telemovel', 'morada', 'codigopostal',
  'saftxml', 'saft', 'password', 'passwd', 'token', 'apikey', 'secret', 'credenciais', 'contactos',
]);

interface DeckItemSaida {
  label: string;
  value?: string;
  note?: string;
}

interface CardSaida {
  id: string;
  kind: CardKind;
  title?: string;
  subtitle?: string;
  body?: string;
  items?: DeckItemSaida[];
}

interface SecaoSaida {
  titulo: string;
  subtitulo?: string;
  body?: string;
  itens?: DeckItemSaida[];
}

interface PedidoValido {
  finalidade: FinalidadeProposta;
  papel: PapelProposta;
  template: string;
  contexto: string;
  card?: string;
  instrucao?: string;
}

// Campos opcionais em vez de união discriminada: o tsconfig do projeto não
// tem strictNullChecks, por isso o narrowing por booleano não é fiável.
interface ResultadoPedido {
  pedido?: PedidoValido;
  status?: number;
  erro?: string;
  detalhe?: string;
}

interface ResultadoContexto {
  texto?: string;
  status?: number;
  erro?: string;
  detalhe?: string;
}

interface ResultadoCard {
  json?: string;
  detalhe?: string;
}

type MotivoFalha = 'http' | 'timeout' | 'rede' | 'vazio' | 'json' | 'schema';

interface ResultadoTentativa {
  ok: boolean;
  provider?: Provider;
  modelo?: string;
  conteudo?: Record<string, unknown>;
  ms?: number;
  bytes?: number;
  motivo?: MotivoFalha;
  status?: number;
}

type Provider = 'opencode-go' | 'openrouter' | 'omniroute';

interface Tentativa {
  provider: Provider;
  endpoint: string;
  chave: string;
  modelo: string;
  jsonMode: boolean;
  cabecalhosExtra?: Record<string, string>;
}

// ── Helpers de rede / CORS ─────────────────────────────────────────────────

function hostAllowed(value: string | null): boolean {
  if (!value) return false;
  try {
    const host = new URL(value).hostname;
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s));
  } catch {
    return false;
  }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const ok = hostAllowed(origin);
  return {
    'Access-Control-Allow-Origin': ok && origin ? origin : 'https://estudo360.pt',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(
  body: unknown,
  status: number,
  origin: string | null,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...corsHeaders(origin),
      ...extra,
    },
  });
}

function erro(
  status: number,
  codigo: string,
  origin: string | null,
  detalhe?: string,
  extra: Record<string, string> = {},
): Response {
  return json({ ok: false, erro: codigo, ...(detalhe ? { detalhe } : {}) }, status, origin, extra);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ── Limpeza de texto vindo do modelo ───────────────────────────────────────

/** Remove HTML, markdown e caracteres de controlo; colapsa espaços e corta ao limite. */
function limparTexto(valor: unknown, max: number): string {
  if (typeof valor !== 'string') return '';
  let s = valor.replace(/\r\n?/g, '\n');
  s = s.replace(/```[a-zA-Z0-9_-]*\s*/g, ' ').replace(/```/g, ' ');
  for (let i = 0; i < 4 && /<[^>]*>/.test(s); i++) s = s.replace(/<[^>]*>/g, ' ');
  s = s.replace(/[<>]/g, ' ');
  s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  s = s.replace(/\*\*|__|~~|`/g, '');
  s = s.replace(/(^|\s)#{1,6}\s+/g, '$1');
  s = s.replace(/(^|\n)\s*[-*•]\s+/g, '$1');
  s = s.replace(/\*+/g, ' ');
  s = s.replace(/[\u0000-\u001F\u007F]/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max).trim();
}

// ── Validação do contexto ──────────────────────────────────────────────────

function normalizarChave(chave: string): string {
  return chave
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function contemChaveProibida(valor: unknown): boolean {
  if (Array.isArray(valor)) return valor.some((v) => contemChaveProibida(v));
  if (!isRecord(valor)) return false;
  for (const [k, v] of Object.entries(valor)) {
    if (CHAVES_PROIBIDAS.has(normalizarChave(k))) return true;
    if (contemChaveProibida(v)) return true;
  }
  return false;
}

const RE_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

/** Mascara NIF/IBAN/email em todos os valores de texto, preservando a estrutura JSON. */
function mascararEstrutura(valor: unknown): unknown {
  if (typeof valor === 'string') return mascararDados(valor).replace(RE_EMAIL, '[EMAIL]');
  if (Array.isArray(valor)) return valor.map((v) => mascararEstrutura(v));
  if (isRecord(valor)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor)) out[k] = mascararEstrutura(v);
    return out;
  }
  return valor;
}

function validarContexto(raw: string): ResultadoContexto {
  if (raw.length > MAX_CONTEXTO_CHARS) {
    return { status: 413, erro: 'contexto_grande' };
  }
  if (!raw.trim()) return { status: 400, erro: 'validacao', detalhe: 'contexto_vazio' };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 400, erro: 'validacao', detalhe: 'contexto_json' };
  }
  if (!isRecord(parsed)) return { status: 400, erro: 'validacao', detalhe: 'contexto_objeto' };

  for (const chave of Object.keys(parsed)) {
    if (!CHAVES_CONTEXTO.has(chave)) {
      return { status: 400, erro: 'validacao', detalhe: 'contexto_chave' };
    }
  }
  if (contemChaveProibida(parsed)) {
    return { status: 400, erro: 'validacao', detalhe: 'contexto_proibido' };
  }

  const texto = JSON.stringify(mascararEstrutura(parsed));
  if (texto.length > MAX_CONTEXTO_CHARS) {
    return { status: 413, erro: 'contexto_grande' };
  }
  return { texto };
}

// ── Validação do card de entrada ───────────────────────────────────────────

function sanitizarValorCard(valor: unknown, profundidade = 0): unknown {
  if (profundidade > 5) return undefined;
  if (typeof valor === 'string') return limparTexto(valor, 800);
  if (Array.isArray(valor)) {
    return valor
      .slice(0, 20)
      .map((v) => sanitizarValorCard(v, profundidade + 1))
      .filter((v) => v !== undefined);
  }
  if (isRecord(valor)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor).slice(0, 30)) {
      if (CHAVES_PROIBIDAS.has(normalizarChave(k))) continue;
      const s = sanitizarValorCard(v, profundidade + 1);
      if (s !== undefined) out[k] = s;
    }
    return out;
  }
  if (typeof valor === 'number' || typeof valor === 'boolean' || valor === null) return valor;
  return undefined;
}

function validarCard(raw: unknown): ResultadoCard {
  if (!isRecord(raw)) return { detalhe: 'card_objeto' };
  let serializado: string;
  try {
    serializado = JSON.stringify(raw);
  } catch {
    return { detalhe: 'card_invalido' };
  }
  if (typeof serializado !== 'string') return { detalhe: 'card_invalido' };
  if (serializado.length > MAX_CARD_CHARS) return { detalhe: 'card_grande' };
  if (contemChaveProibida(raw)) return { detalhe: 'card_proibido' };

  const limpo = sanitizarValorCard(raw);
  if (!isRecord(limpo)) return { detalhe: 'card_invalido' };
  const final = JSON.stringify(mascararEstrutura(limpo));
  if (final.length > MAX_CARD_CHARS) return { detalhe: 'card_grande' };
  return { json: final };
}

// ── Validação do pedido ────────────────────────────────────────────────────

function validarPedido(corpo: unknown): ResultadoPedido {
  const falha = (detalhe: string, status = 400, erro = 'validacao'): ResultadoPedido => ({ status, erro, detalhe });
  if (!isRecord(corpo)) return falha('corpo');
  for (const chave of Object.keys(corpo)) {
    if (!CAMPOS_PEDIDO.has(chave)) return falha('campo_desconhecido');
  }
  if (corpo.v !== undefined && corpo.v !== 1) return falha('v');

  const finalidade = corpo.finalidade;
  if (typeof finalidade !== 'string' || !(FINALIDADES as readonly string[]).includes(finalidade)) {
    return falha('finalidade');
  }

  if (typeof corpo.template !== 'string') return falha('template');
  const template = corpo.template.trim();
  if (template.length < 1 || template.length > MAX_TEMPLATE_CHARS) return falha('template');
  if (/[\u0000-\u001F\u007F<>]/.test(template)) return falha('template');

  const papelRaw = corpo.papel;
  let papel: PapelProposta = 'geral';
  if (papelRaw !== undefined) {
    if (typeof papelRaw !== 'string' || !(PAPEIS as readonly string[]).includes(papelRaw)) {
      return falha('papel');
    }
    papel = papelRaw as PapelProposta;
  }

  if (typeof corpo.contexto !== 'string') return falha('contexto');
  if (corpo.contexto.length > MAX_CONTEXTO_CHARS) return falha('', 413, 'contexto_grande');
  const ctx = validarContexto(corpo.contexto);
  if (ctx.erro !== undefined) {
    return { status: ctx.status ?? 400, erro: ctx.erro, detalhe: ctx.detalhe };
  }

  let cardJson: string | undefined;
  if (corpo.card !== undefined) {
    const card = validarCard(corpo.card);
    if (card.json === undefined) return falha(card.detalhe ?? 'card_invalido');
    cardJson = card.json;
  }
  if (papel === 'card' && !cardJson) return falha('card_obrigatorio');

  let instrucao: string | undefined;
  if (corpo.instrucao !== undefined) {
    if (typeof corpo.instrucao !== 'string') return falha('instrucao');
    if (corpo.instrucao.length > MAX_INSTRUCAO_CHARS) return falha('instrucao_grande');
    const limpa = limparTexto(corpo.instrucao, MAX_INSTRUCAO_CHARS);
    if (limpa) instrucao = limpa;
  }

  return {
    pedido: {
      finalidade: finalidade as FinalidadeProposta,
      papel,
      template,
      contexto: ctx.texto ?? '',
      ...(cardJson ? { card: cardJson } : {}),
      ...(instrucao ? { instrucao } : {}),
    },
  };
}

// ── Rate limit ─────────────────────────────────────────────────────────────

function excedeuLimite(mapa: Map<string, number[]>, chave: string, limite: number, janelaMs: number): boolean {
  const agora = Date.now();
  const recentes = (mapa.get(chave) ?? []).filter((t) => agora - t < janelaMs);
  recentes.push(agora);
  mapa.set(chave, recentes);
  if (mapa.size > 5000) mapa.clear(); // teto de memória (best-effort)
  return recentes.length > limite;
}

/** Só para testes: limpa os contadores em memória. */
export function resetPropostaIaRateLimit(): void {
  ipHits.clear();
  uidHits.clear();
}

// ── Cadeia de modelos ──────────────────────────────────────────────────────

function construirTentativas(env: Env): Tentativa[] {
  const out: Tentativa[] = [];

  const goKey = (env.OPENCODE_GO_KEY || '').trim();
  if (goKey) {
    for (const modelo of PROPOSTA_MODELS) {
      out.push({ provider: 'opencode-go', endpoint: GO_ENDPOINT, chave: goKey, modelo, jsonMode: true });
    }
  }

  const orKey = (env.OPENROUTER_API_KEY || '').trim();
  if (orKey) {
    for (const modelo of OPENROUTER_FALLBACK_MODELS) {
      out.push({
        provider: 'openrouter',
        endpoint: OPENROUTER_ENDPOINT,
        chave: orKey,
        modelo,
        jsonMode: false,
        cabecalhosExtra: { 'HTTP-Referer': 'https://estudo360.pt', 'X-Title': 'Estudo 360 - Proposta' },
      });
    }
  }

  const omniUrl = (env.OMNIROUTE_URL || '').trim().replace(/\/+$/, '');
  const omniKey = (env.OMNIROUTE_API_KEY || '').trim();
  if (omniUrl && omniKey) {
    out.push({
      provider: 'omniroute',
      endpoint: `${omniUrl}/v1/chat/completions`,
      chave: omniKey,
      modelo: OMNIROUTE_MODELS[0] || 'auto',
      jsonMode: false,
    });
  }

  return out;
}

function conteudoMensagem(data: unknown): string {
  if (!isRecord(data)) return '';
  const choices = data.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const primeira = choices[0];
  if (!isRecord(primeira) || !isRecord(primeira.message)) return '';
  const msg = primeira.message;
  for (const campo of ['content', 'reasoning_content', 'reasoning']) {
    const valor = msg[campo];
    if (typeof valor === 'string' && valor.trim()) return valor.trim();
  }
  return '';
}

/** Extrai o objeto JSON da resposta, mesmo com texto ou cercas à volta. */
function extrairJson(texto: string): unknown {
  let s = texto.trim();
  const cerca = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (cerca) s = cerca[1].trim();
  if (!s.startsWith('{')) {
    const a = s.indexOf('{');
    const b = s.lastIndexOf('}');
    if (a === -1 || b <= a) return null;
    s = s.slice(a, b + 1);
  }
  try {
    return JSON.parse(s) as unknown;
  } catch {
    return null;
  }
}

// ── Validação / normalização da saída do modelo ────────────────────────────

function limparItens(raw: unknown): DeckItemSaida[] {
  if (!Array.isArray(raw)) return [];
  const out: DeckItemSaida[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const label = limparTexto(entry.label ?? entry.titulo, MAX_ITEM_LABEL);
    if (!label) continue;
    const value = limparTexto(entry.value ?? entry.valor, MAX_ITEM_VALUE);
    const note = limparTexto(entry.note ?? entry.nota, MAX_ITEM_NOTE);
    out.push({ label, ...(value ? { value } : {}), ...(note ? { note } : {}) });
    if (out.length >= MAX_ITEMS) break;
  }
  return out;
}

function novoIdCard(usados: Set<string>): string {
  let id = '';
  do {
    id = `c_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
  } while (usados.has(id));
  usados.add(id);
  return id;
}

function limparCard(raw: unknown, usados: Set<string>): CardSaida | null {
  if (!isRecord(raw)) return null;
  const kindRaw = raw.kind ?? raw.tipo;
  if (typeof kindRaw !== 'string' || !(CARD_KINDS as readonly string[]).includes(kindRaw)) return null;
  const kind = kindRaw as CardKind;

  const title = limparTexto(raw.title ?? raw.titulo, MAX_TITLE);
  const subtitle = limparTexto(raw.subtitle ?? raw.subtitulo, MAX_SUBTITLE);
  const body = limparTexto(raw.body ?? raw.texto, MAX_BODY);
  const items = limparItens(raw.items ?? raw.itens);

  if (kind === 'cover' && !title) return null;
  if (
    (kind === 'section' || kind === 'bullets' || kind === 'pricing' || kind === 'timeline' || kind === 'stats') &&
    !body && items.length === 0
  ) {
    return null;
  }
  if (!title && !subtitle && !body && items.length === 0) return null;

  const card: CardSaida = { id: novoIdCard(usados), kind };
  if (title) card.title = title;
  if (subtitle) card.subtitle = subtitle;
  if (body) card.body = body;
  if (items.length) card.items = items;
  return card;
}

function validarSaida(parsed: unknown, papel: PapelProposta): Record<string, unknown> | null {
  if (!isRecord(parsed)) return null;

  if (papel === 'geral') {
    if (!Array.isArray(parsed.cards)) return null;
    const usados = new Set<string>();
    const cards: CardSaida[] = [];
    for (const raw of parsed.cards.slice(0, MAX_CARDS + 4)) {
      const card = limparCard(raw, usados);
      if (card) cards.push(card);
      if (cards.length >= MAX_CARDS) break;
    }
    if (cards.length < MIN_CARDS) return null;
    if (cards[0].kind !== 'cover') return null;
    return { cards };
  }

  const titulo = limparTexto(parsed.titulo ?? parsed.title, MAX_TITLE);
  if (!titulo) return null;
  const subtitulo = limparTexto(parsed.subtitulo ?? parsed.subtitle, MAX_SUBTITLE);
  const body = limparTexto(parsed.body ?? parsed.texto ?? parsed.conteudo, MAX_BODY);
  const itens = limparItens(parsed.itens ?? parsed.items);
  if (!subtitulo && !body && itens.length === 0) return null;

  const bloco: SecaoSaida = { titulo };
  if (subtitulo) bloco.subtitulo = subtitulo;
  if (body) bloco.body = body;
  if (itens.length) bloco.itens = itens;
  return bloco as unknown as Record<string, unknown>;
}

// ── Chamada aos providers ──────────────────────────────────────────────────

async function chamarTentativa(
  t: Tentativa,
  system: string,
  user: string,
  sessao: string,
  papel: PapelProposta,
  timeoutMs: number,
): Promise<ResultadoTentativa> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const inicio = Date.now();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${t.chave}`,
    ...(t.provider === 'opencode-go' ? { 'x-opencode-session': sessao } : {}),
    ...(t.cabecalhosExtra ?? {}),
  };
  const corpo: Record<string, unknown> = {
    model: t.modelo,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    temperature: TEMPERATURE,
    max_tokens: MAX_OUTPUT_TOKENS,
    stream: false,
  };
  if (t.jsonMode) corpo.response_format = { type: 'json_object' };

  try {
    const res = await fetch(t.endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(corpo),
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.text().catch(() => '');
      const ms = Date.now() - inicio;
      console.log('[proposta-ia]', JSON.stringify({ estado: 'http', provider: t.provider, modelo: t.modelo, status: res.status, ms }));
      return { ok: false, motivo: 'http', status: res.status };
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      const ms = Date.now() - inicio;
      console.log('[proposta-ia]', JSON.stringify({ estado: 'json_invalido', provider: t.provider, modelo: t.modelo, ms }));
      return { ok: false, motivo: 'json' };
    }

    const texto = conteudoMensagem(data);
    if (!texto) {
      const ms = Date.now() - inicio;
      console.log('[proposta-ia]', JSON.stringify({ estado: 'vazio', provider: t.provider, modelo: t.modelo, ms }));
      return { ok: false, motivo: 'vazio' };
    }

    const parsed = extrairJson(texto);
    if (parsed === null) {
      const ms = Date.now() - inicio;
      console.log('[proposta-ia]', JSON.stringify({ estado: 'json_invalido', provider: t.provider, modelo: t.modelo, bytes: texto.length, ms }));
      return { ok: false, motivo: 'json' };
    }
    const conteudo = validarSaida(parsed, papel);
    if (!conteudo) {
      const ms = Date.now() - inicio;
      console.log('[proposta-ia]', JSON.stringify({ estado: 'schema_invalido', provider: t.provider, modelo: t.modelo, bytes: texto.length, ms }));
      return { ok: false, motivo: 'schema' };
    }

    const ms = Date.now() - inicio;
    console.log('[proposta-ia]', JSON.stringify({ estado: 'ok', provider: t.provider, modelo: t.modelo, bytes: JSON.stringify(conteudo).length, ms }));
    return { ok: true, provider: t.provider, modelo: t.modelo, conteudo, ms, bytes: JSON.stringify(conteudo).length };
  } catch {
    const ms = Date.now() - inicio;
    if (controller.signal.aborted) {
      console.log('[proposta-ia]', JSON.stringify({ estado: 'timeout', provider: t.provider, modelo: t.modelo, ms }));
      return { ok: false, motivo: 'timeout' };
    }
    console.log('[proposta-ia]', JSON.stringify({ estado: 'rede', provider: t.provider, modelo: t.modelo, ms }));
    return { ok: false, motivo: 'rede' };
  } finally {
    clearTimeout(timer);
  }
}

// ── Handlers HTTP ──────────────────────────────────────────────────────────

type Contexto = { request: Request; env: Env };

export const onRequestOptions = async ({ request }: { request: Request }): Promise<Response> =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });

export const onRequestPost = async (context: Contexto): Promise<Response> => {
  const { request, env } = context;
  const origin = request.headers.get('Origin');

  try {
    // 1) Origem
    if (origin && !hostAllowed(origin)) return erro(403, 'origem_nao_autorizada', origin);

    // 2) Sessão Firebase
    const utilizador = await verifyFirebaseRequest(request, env as unknown as Record<string, unknown>);
    if (!utilizador) return erro(401, 'sem_sessao', origin);

    // 3) Rate-limit best-effort: 12/min por IP e 40/h por uid
    const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
    if (excedeuLimite(ipHits, ip, IP_LIMITE, IP_JANELA_MS)) {
      return erro(429, 'rate_limit', origin, undefined, { 'Retry-After': '60' });
    }
    if (excedeuLimite(uidHits, utilizador.uid, UID_LIMITE, UID_JANELA_MS)) {
      return erro(429, 'rate_limit', origin);
    }

    // 4) Tamanho do corpo e JSON
    const tamanhoDeclarado = Number(request.headers.get('Content-Length') || '0');
    if (Number.isFinite(tamanhoDeclarado) && tamanhoDeclarado > MAX_BODY_BYTES) {
      return erro(413, 'payload_grande', origin);
    }
    const bruto = await request.text();
    if (new TextEncoder().encode(bruto).length > MAX_BODY_BYTES) {
      return erro(413, 'payload_grande', origin);
    }
    let corpo: unknown;
    try {
      corpo = JSON.parse(bruto) as unknown;
    } catch {
      return erro(400, 'json_invalido', origin);
    }

    // 5) Validação estrita
    const validado = validarPedido(corpo);
    if (validado.pedido === undefined) {
      return erro(validado.status ?? 400, validado.erro ?? 'validacao', origin, validado.detalhe);
    }
    const { finalidade, papel, template, contexto, card, instrucao } = validado.pedido;

    // 6) Providers configurados
    const tentativas = construirTentativas(env);
    if (tentativas.length === 0) return erro(503, 'ia_indisponivel', origin);

    // 7) Prompt (system vive no servidor; contexto já validado e mascarado)
    const { system, user } = construirPromptProposta({
      finalidade,
      papel,
      template,
      contexto,
      ...(card ? { card } : {}),
      ...(instrucao ? { instrucao } : {}),
    });
    const sessao = `estudo360-proposta-${crypto.randomUUID()}`;
    const prazoFinal = Date.now() + TOTAL_BUDGET_MS;

    // 8) Cadeia de modelos com fallback por tentativa
    let respostasInvalidas = 0;
    let outrasFalhas = 0;
    for (const t of tentativas) {
      const restante = prazoFinal - Date.now();
      if (restante <= 0) break;
      const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, restante);
      const resultado = await chamarTentativa(t, system, user, sessao, papel, timeoutMs);
      if (resultado.ok && resultado.provider && resultado.modelo && resultado.conteudo) {
        return json(
          {
            ok: true,
            conteudo: resultado.conteudo,
            meta: { provider: resultado.provider, modelo: resultado.modelo, finalidade, papel },
          },
          200,
          origin,
        );
      }
      if (resultado.motivo === 'json' || resultado.motivo === 'schema') respostasInvalidas++;
      else outrasFalhas++;
    }

    if (respostasInvalidas > 0 && outrasFalhas === 0) {
      return erro(502, 'resposta_invalida', origin);
    }
    return erro(503, 'ia_indisponivel', origin);
  } catch {
    return erro(500, 'erro_interno', origin);
  }
};

/** Catch-all para métodos diferentes de POST/OPTIONS → 405. */
export const onRequest = async (context: Contexto): Promise<Response> => {
  const metodo = context.request.method.toUpperCase();
  if (metodo === 'POST') return onRequestPost(context);
  if (metodo === 'OPTIONS') return onRequestOptions(context);
  return json(
    { ok: false, erro: 'metodo_nao_permitido' },
    405,
    context.request.headers.get('Origin'),
    { Allow: 'POST, OPTIONS' },
  );
};
