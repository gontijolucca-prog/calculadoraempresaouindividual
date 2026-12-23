// Memória de sugestões do AI Contabilista.
// Os tickets vivem no armazenamento próprio de tickets (/api/feedback, D1 na
// Cloudflare) — independente do Firestore e da sua quota. Se a rede falhar,
// ficam em fila no localStorage; nada se perde e é reenviado depois.

import { auth } from '../lib/firebase';

export interface AnexoSuggestion {
  nome: string;
  tipo: string;          // mime (image/jpeg, application/pdf…)
  tamanho: number;       // bytes do ficheiro (imagem comprimida)
  dataUrl: string;       // conteúdo em base64
}

export interface Suggestion {
  id?: string;
  /** 'problema' = relatório de problema (ticket); 'sugestao' = melhoria pedida. */
  tipo?: 'sugestao' | 'problema';
  title: string;
  detail: string;
  area?: string;
  autor?: string;        // quem sugeriu (se conhecido)
  uid?: string;          // conta que enviou
  vista?: string;        // que vista estava aberta
  createdAt: number;
  status: 'novo' | 'visto' | 'feito';
  origem: 'cloud' | 'local';
  anexos?: AnexoSuggestion[];
}

const MAX_ANEXOS = 3;
const MAX_ANEXO_CHARS = 820_000;
const MAX_TOTAL_ANEXOS_CHARS = 800_000;

function saneAnxos(anexos?: AnexoSuggestion[]): AnexoSuggestion[] | undefined {
  if (!anexos?.length) return undefined;
  const out: AnexoSuggestion[] = [];
  let total = 0;
  for (const a of anexos.slice(0, MAX_ANEXOS)) {
    if (!a?.dataUrl || a.dataUrl.length > MAX_ANEXO_CHARS) continue;
    if (total + a.dataUrl.length > MAX_TOTAL_ANEXOS_CHARS) continue;
    total += a.dataUrl.length;
    out.push({
      nome: String(a.nome || 'anexo').slice(0, 120),
      tipo: String(a.tipo || '').slice(0, 60),
      tamanho: typeof a.tamanho === 'number' && a.tamanho > 0 ? Math.round(a.tamanho) : a.dataUrl.length,
      dataUrl: a.dataUrl,
    });
  }
  return out.length ? out : undefined;
}

const LOCAL_KEY = 'estudo360:ai_suggestions_queue';

function loadLocalQueue(): Suggestion[] {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    return raw ? (JSON.parse(raw) as Suggestion[]) : [];
  } catch {
    return [];
  }
}

function saveLocalQueue(list: Suggestion[]) {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(-200)));
  } catch {
    /* storage cheio — ignora */
  }
}

async function tokenSessao(): Promise<string> {
  const u = auth.currentUser;
  if (!u) throw new Error('sem_sessao');
  return u.getIdToken();
}

/** Avisa a equipa de que acabou de chegar um ticket (best-effort, nunca bloqueia):
 *  POST /api/feedback-aviso reencaminha para o webhook já configurado no Pages.
 *  Sem webhook, a Function responde 204 na mesma. */
function avisarNovoTicket(s: Suggestion): void {
  try {
    void fetch('/api/feedback-aviso', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        tipo: s.tipo ?? 'sugestao', title: s.title, detail: s.detail.slice(0, 600),
        autor: s.autor ?? '', vista: s.vista ?? '', anexos: s.anexos?.length ?? 0,
      }),
    }).catch(() => undefined);
  } catch { /* o aviso nunca pode partir o envio */ }
}

/** Escrita única na cloud (sem campos `undefined`). Preserva o `createdAt`
 *  original: vale para envios novos e para a fila local. */
async function writeCloud(base: Suggestion): Promise<void> {
  const doc: Record<string, unknown> = {
    tipo: base.tipo ?? 'sugestao', title: base.title, detail: base.detail, createdAt: base.createdAt, status: base.status,
  };
  if (base.area) doc.area = base.area;
  if (base.autor) doc.autor = base.autor;
  if (base.vista) doc.vista = base.vista;
  if (base.anexos?.length) doc.anexos = base.anexos;
  const token = await tokenSessao();
  const res = await fetch('/api/feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(doc),
  });
  if (!res.ok) throw new Error('falha_cloud_' + res.status);
  avisarNovoTicket(base);
}

let aEnviarFila = false;
/** Reenvia a fila local (reports feitos offline ou com a cloud indisponível).
 *  Chamado ao abrir o assistente, quando a ligação volta e na vista admin —
 *  sem isto, o "vai seguir assim que houver ligação" prometido na UI era mentira. */
export async function flushLocalQueue(): Promise<number> {
  if (aEnviarFila) return 0;
  const fila = loadLocalQueue();
  if (!fila.length) return 0;
  aEnviarFila = true;
  let enviados = 0;
  const restantes: Suggestion[] = [];
  try {
    for (const item of fila) {
      try {
        await writeCloud({ ...item, origem: 'cloud', anexos: saneAnxos(item.anexos) });
        enviados += 1;
      } catch {
        restantes.push(item);
      }
    }
    saveLocalQueue(restantes);
    return enviados;
  } finally {
    aEnviarFila = false;
  }
}

/** Regista uma sugestão. Devolve true se foi para a cloud, false se ficou local. */
export async function registerSuggestion(input: {
  title: string; detail: string; area?: string; autor?: string; vista?: string; tipo?: 'sugestao' | 'problema'; anexos?: AnexoSuggestion[];
}): Promise<{ cloud: boolean }> {
  const anexos = saneAnxos(input.anexos);
  const base: Suggestion = {
    tipo: input.tipo ?? 'sugestao',
    title: input.title.slice(0, 200),
    // O servidor aceita até 3000; o teto aqui deixa margem para o contexto prefixado.
    detail: input.detail.slice(0, 2500),
    area: input.area?.slice(0, 120),
    autor: input.autor?.slice(0, 180),
    uid: auth.currentUser?.uid?.slice(0, 128) || undefined,
    vista: input.vista?.slice(0, 60),
    createdAt: Date.now(),
    status: 'novo',
    origem: 'cloud',
    ...(anexos ? { anexos } : {}),
  };

  try {
    await writeCloud(base);
    return { cloud: true };
  } catch {
    // Fila local — reenviada automaticamente (ver flushLocalQueue).
    const q = loadLocalQueue();
    q.push({ ...base, origem: 'local' });
    saveLocalQueue(q);
    return { cloud: false };
  }
}

function apiParaSuggestion(t: Record<string, unknown>): Suggestion {
  return {
    id: typeof t.id === 'string' ? t.id : undefined,
    tipo: t.tipo === 'problema' ? 'problema' : 'sugestao',
    title: String(t.title ?? ''),
    detail: String(t.detail ?? ''),
    area: t.area ? String(t.area) : undefined,
    autor: t.autor ? String(t.autor) : undefined,
    vista: t.vista ? String(t.vista) : undefined,
    createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
    status: t.status === 'visto' || t.status === 'feito' ? t.status : 'novo',
    origem: 'cloud',
    anexos: Array.isArray(t.anexos)
      ? (t.anexos as Array<Record<string, unknown>>).slice(0, 3).map((a) => ({
          nome: String(a.nome ?? 'anexo'),
          tipo: String(a.tipo ?? ''),
          tamanho: typeof a.tamanho === 'number' ? a.tamanho : 0,
          dataUrl: String(a.dataUrl ?? ''),
        })).filter((a) => !!a.dataUrl)
      : undefined,
  };
}

/** Os pedidos DO utilizador atual, com estado — para ele ver o que a equipa fez. */
export async function listMySuggestions(): Promise<Suggestion[]> {
  try {
    const token = await tokenSessao();
    const res = await fetch('/api/feedback', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return [];
    const j = await res.json().catch(() => ({}));
    const tickets = Array.isArray(j?.tickets) ? j.tickets : [];
    return tickets
      .map((t: Record<string, unknown>) => apiParaSuggestion(t))
      .sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

/** Regista um relatório de problema (ticket) do chat. Mesmo destino das
 *  sugestões, com tipo='problema' — a equipa lê via GET /api/ai-tickets. */
export async function registerTicketReport(input: {
  detail: string; autor?: string; vista?: string; contexto?: string; anexos?: AnexoSuggestion[];
}): Promise<{ cloud: boolean }> {
  const detail = input.detail.trim();
  const primeiraLinha = detail.split('\n').map((l) => l.trim()).find(Boolean) ?? 'Problema reportado';
  // Contexto curto: a vista já vai no campo `vista`; não pode comer o texto do utilizador.
  const contexto = (input.contexto ?? '').trim().slice(0, 350);
  return registerSuggestion({
    tipo: 'problema',
    title: primeiraLinha.slice(0, 90),
    detail: (contexto ? `[Contexto: ${contexto}]\n` : '') + detail,
    area: 'problema',
    autor: input.autor,
    vista: input.vista,
    anexos: input.anexos,
  });
}
