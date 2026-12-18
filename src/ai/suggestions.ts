// Memória de sugestões do AI Contabilista.
// Quando um utilizador pede uma melhoria ao Estudo 360, o bot regista-a aqui.
// Persiste em Firestore (coleção `ai_suggestions`) para a equipa de dev ler na
// vista de administração. Se a escrita na cloud falhar (ex.: regras ainda não
// publicadas, ou offline), guarda em fila no localStorage — nada se perde.

import {
  collection, addDoc, getDocs, query, orderBy, limit, doc, updateDoc,
} from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface AnexoSuggestion {
  nome: string;
  tipo: string;          // mime (image/jpeg, application/pdf…)
  tamanho: number;       // bytes do ficheiro (imagem comprimida)
  dataUrl: string;       // conteúdo em base64 (documento Firestore ≤ 1 MiB)
}

export interface Suggestion {
  id?: string;
  /** 'problema' = relatório de problema (ticket); 'sugestao' = melhoria pedida. */
  tipo?: 'sugestao' | 'problema';
  title: string;
  detail: string;
  area?: string;
  autor?: string;        // quem sugeriu (se conhecido)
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

/** Escrita única na cloud (sem campos `undefined` — o Firestore rejeita-os).
 *  Preserva o `createdAt` original: vale para envios novos e para a fila local. */
async function writeCloud(base: Suggestion): Promise<void> {
  const doc: Record<string, unknown> = {
    tipo: base.tipo ?? 'sugestao', title: base.title, detail: base.detail, createdAt: base.createdAt, status: base.status,
  };
  if (base.area) doc.area = base.area;
  if (base.autor) doc.autor = base.autor;
  if (base.vista) doc.vista = base.vista;
  if (base.anexos?.length) doc.anexos = base.anexos;
  await addDoc(collection(db, 'ai_suggestions'), doc);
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
    // Regras aceitam <3000; o teto aqui deixa margem para o contexto prefixado.
    detail: input.detail.slice(0, 2500),
    area: input.area?.slice(0, 120),
    autor: input.autor?.slice(0, 180),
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

/** Lê as sugestões (cloud + fila local) para a vista de administração.
 *  `cloudOk=false` significa que a leitura à cloud foi negada (as regras só
 *  deixam ler ao administrador do serviço) — a vista tem de o dizer, em vez de
 *  fingir que não há sugestões. */
export async function listSuggestions(): Promise<{ items: Suggestion[]; cloudOk: boolean }> {
  // Primeiro tenta enviar o que ficou pendente neste dispositivo.
  await flushLocalQueue().catch(() => 0);
  const local = loadLocalQueue();
  let cloud: Suggestion[] = [];
  let cloudOk = true;
  try {
    const snap = await getDocs(
      query(collection(db, 'ai_suggestions'), orderBy('createdAt', 'desc'), limit(200)),
    );
    cloud = snap.docs.map((d) => {
      const data = d.data() as any;
      return {
        id: d.id,
        tipo: data.tipo === 'problema' ? 'problema' : 'sugestao',
        title: data.title ?? '',
        detail: data.detail ?? '',
        area: data.area,
        autor: data.autor,
        vista: data.vista,
        createdAt: typeof data.createdAt === 'number' ? data.createdAt : 0,
        status: (data.status as Suggestion['status']) ?? 'novo',
        origem: 'cloud' as const,
        anexos: Array.isArray(data.anexos) ? saneAnxos(data.anexos as AnexoSuggestion[]) : undefined,
      };
    });
  } catch {
    cloud = [];
    cloudOk = false;
  }
  return { items: [...cloud, ...local].sort((a, b) => b.createdAt - a.createdAt), cloudOk };
}

/** Atualiza o estado de uma sugestão na cloud (novo → visto → feito). */
export async function setSuggestionStatus(id: string, status: Suggestion['status']): Promise<boolean> {
  try {
    await updateDoc(doc(db, 'ai_suggestions', id), { status });
    return true;
  } catch {
    return false;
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
