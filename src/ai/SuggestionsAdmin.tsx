import React, { useState, useEffect, useCallback } from 'react';
import { X, RefreshCw, Inbox, Eye, CheckCircle2, Cloud, HardDrive, Bug, Trash2, AlertTriangle, Loader2 } from 'lucide-react';

// Cache local da última lista carregada com sucesso: se o Firestore estiver
// temporariamente limitado (429), a página mostra a última lista em vez de um
// ecrã vazio (os tickets não "desaparecem").
const CACHE_KEY = 'estudo360:ai-sugestoes:cache:v1';

function lerCache(): { items: Suggestion[]; savedAt: number } | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { items?: Suggestion[]; savedAt?: number };
    if (!Array.isArray(j.items)) return null;
    return { items: j.items, savedAt: Number(j.savedAt) || 0 };
  } catch {
    return null;
  }
}

function guardarCache(items: Suggestion[]) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ items: items.slice(0, 100), savedAt: Date.now() }));
  } catch {
    /* quota do browser ou modo privado — ignora */
  }
}
import { collection, getDocs, query, orderBy, limit, doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { listSuggestions, setSuggestionStatus, deleteSuggestion, type Suggestion } from './suggestions';

// Vista de administração ESCONDIDA das sugestões do AI Contabilista.
// Acede-se via #ai-sugestoes no URL (ex.: estudo360.pt/#ai-sugestoes). Não está
// na navegação — é para a equipa de dev / um contabilista verem o que o bot recolheu.
//
// Link público (qualquer pessoa com o link, ex. no telemóvel):
//   estudo360.pt/#ai-sugestoes?k=<chave>
// Com a chave (?k=) a página fala com /api/ai-tickets e /api/erros pela
// TICKETS_LINK_TOKEN do servidor — sem exigir conta de administração.
// Sem chave, mantém-se o acesso direto ao Firestore (só administração).

const HASH_PREFIX = '#ai-sugestoes';

/** Lê o hash atual: ativo se a vista de tickets está aberta; chave = ?k= do link. */
function lerLink(): { ativo: boolean; chave: string | null } {
  if (typeof location === 'undefined') return { ativo: false, chave: null };
  const hash = location.hash || '';
  if (!hash.startsWith(HASH_PREFIX)) return { ativo: false, chave: null };
  const q = hash.indexOf('?');
  const chave = q >= 0 ? (new URLSearchParams(hash.slice(q + 1)).get('k') || '').slice(0, 200) || null : null;
  return { ativo: true, chave };
}

interface TicketApi {
  id: string;
  tipo?: string;
  title?: string;
  detail?: string;
  area?: string | null;
  autor?: string | null;
  vista?: string | null;
  createdAt?: number | null;
  status?: string;
  anexos?: Suggestion['anexos'];
}

function ticketParaSuggestion(t: TicketApi): Suggestion {
  const status = t.status === 'visto' || t.status === 'feito' || t.status === 'novo' ? t.status : 'novo';
  return {
    id: t.id,
    tipo: t.tipo === 'problema' ? 'problema' : 'sugestao',
    title: String(t.title ?? ''),
    detail: String(t.detail ?? ''),
    area: t.area ?? undefined,
    autor: t.autor ?? undefined,
    vista: t.vista ?? undefined,
    createdAt: typeof t.createdAt === 'number' ? t.createdAt : 0,
    status,
    origem: 'cloud',
    anexos: Array.isArray(t.anexos) ? t.anexos : undefined,
  };
}

async function apiTickets(chave: string, method: string, path = '', body?: Record<string, unknown>): Promise<Response> {
  return fetch(`/api/ai-tickets${path}`, {
    method,
    headers: {
      'x-admin-secret': chave,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function apiErros(chave: string, method: string, body?: Record<string, unknown>): Promise<Response> {
  return fetch('/api/erros', {
    method,
    headers: {
      'x-admin-secret': chave,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function fmtDate(ts: number): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface ErroRegisto { id: string; msg: string; url: string; build: string; createdAt: number; stack: string; resolvido?: boolean; }

const STATUS_META: Record<Suggestion['status'], { label: string; cls: string }> = {
  novo: { label: 'Novo', cls: 'bg-[var(--accent)]/10 text-[var(--accent)]' },
  visto: { label: 'Visto', cls: 'bg-amber-100 text-amber-700' },
  feito: { label: 'Feito', cls: 'bg-emerald-100 text-emerald-700' },
};

export default function SuggestionsAdmin() {
  const [active, setActive] = useState(() => lerLink().ativo);
  const [chave, setChave] = useState<string | null>(() => lerLink().chave);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [cloudOk, setCloudOk] = useState(true);
  const [loading, setLoading] = useState(false);
  const [filtro, setFiltro] = useState<'todos' | 'problema' | 'sugestao'>('todos');
  const [erros, setErros] = useState<ErroRegisto[] | null>(null);
  const [paraApagar, setParaApagar] = useState<Suggestion | null>(null);
  const [aApagar, setAApagar] = useState(false);
  const [erroApagar, setErroApagar] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const { chave: chaveLink } = lerLink();
    setChave(chaveLink);
    setLoading(true);
    // Modo link público: lê pela API com a chave do link (sem conta de admin).
    if (chaveLink) {
      try {
        const [rt, re] = await Promise.allSettled([
          apiTickets(chaveLink, 'GET'),
          apiErros(chaveLink, 'GET'),
        ]);
        if (rt.status === 'fulfilled' && rt.value.ok) {
          const j = await rt.value.json().catch(() => ({}));
          const tickets = Array.isArray(j?.tickets) ? j.tickets : [];
          const mapped = tickets.map(ticketParaSuggestion);
          setItems(mapped);
          setCloudOk(true);
          setAviso(null);
          guardarCache(mapped);
        } else {
          const status = rt.status === 'fulfilled' ? rt.value.status : 0;
          const corpo = rt.status === 'fulfilled' ? await rt.value.text().catch(() => '') : '';
          const limite = status === 429 || /limite_temporario|RESOURCE_EXHAUSTED|429/i.test(corpo);
          const cache = lerCache();
          setCloudOk(false);
          if (cache && cache.items.length > 0) {
            setItems(cache.items);
            setAviso(limite
              ? 'Leitura temporariamente limitada (Firestore 429). A mostrar a última lista guardada neste dispositivo — os tickets não desapareceram.'
              : 'Não foi possível atualizar agora. A mostrar a última lista guardada neste dispositivo.');
          } else {
            setItems([]);
            setAviso(limite
              ? 'Leitura temporariamente limitada (limite diário do Firestore, 429). Os tickets continuam guardados; tente novamente dentro de alguns minutos.'
              : null);
          }
        }
        if (re.status === 'fulfilled' && re.value.ok) {
          const j = await re.value.json().catch(() => ({}));
          const lista = Array.isArray(j?.erros) ? j.erros : [];
          setErros(lista.slice(0, 20).map((x: Record<string, unknown>) => ({
            id: String(x.id ?? ''),
            msg: String(x.msg ?? ''),
            url: String(x.url ?? ''),
            build: String(x.build ?? ''),
            createdAt: typeof x.createdAt === 'number' ? x.createdAt : 0,
            stack: String(x.stack ?? ''),
            resolvido: x.resolvido === true,
          })));
        } else {
          setErros(null);
        }
      } finally { setLoading(false); }
      return;
    }
    try {
      const res = await listSuggestions();
      setItems(res.items);
      setCloudOk(res.cloudOk);
      if (res.items.length > 0) guardarCache(res.items);
      if (res.cloudOk) setAviso(null);
      else if (res.items.length === 0) {
        const cache = lerCache();
        if (cache && cache.items.length > 0) {
          setItems(cache.items);
          setAviso('Leitura temporariamente limitada (Firestore 429). A mostrar a última lista guardada neste dispositivo — os tickets não desapareceram.');
        }
      }
    } catch {
      const cache = lerCache();
      setCloudOk(false);
      if (cache && cache.items.length > 0) {
        setItems(cache.items);
        setAviso('Não foi possível atualizar agora. A mostrar a última lista guardada neste dispositivo.');
      } else {
        setAviso('Leitura temporariamente limitada (Firestore). Tente novamente dentro de alguns minutos.');
      }
    } finally { setLoading(false); }
    // Erros automáticos da app (coleção `erros`): leitura só admin (regras).
    try {
      const snapE = await getDocs(query(collection(db, 'erros'), orderBy('createdAt', 'desc'), limit(20)));
      setErros(snapE.docs.map((d) => {
        const x = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          msg: String(x.msg ?? ''),
          url: String(x.url ?? ''),
          build: String(x.build ?? ''),
          createdAt: typeof x.createdAt === 'number' ? x.createdAt : 0,
          stack: String(x.stack ?? ''),
          resolvido: x.resolvido === true,
        };
      }));
    } catch { setErros(null); }
  }, []);

  useEffect(() => {
    const onHash = () => {
      const link = lerLink();
      setActive(link.ativo);
      setChave(link.chave);
      if (link.ativo) refresh();
    };
    window.addEventListener('hashchange', onHash);
    if (lerLink().ativo) refresh();
    return () => window.removeEventListener('hashchange', onHash);
  }, [refresh]);

  useEffect(() => {
    if (!paraApagar) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !aApagar) { setParaApagar(null); setErroApagar(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [paraApagar, aApagar]);

  if (!active) return null;

  const close = () => {
    history.replaceState(null, '', location.pathname + location.search);
    setActive(false);
    // Avisa o App para voltar a montar a aplicação (a vista é standalone).
    window.dispatchEvent(new Event('hashchange'));
  };

  const cycle = async (s: Suggestion) => {
    if (!s.id) return; // fila local não tem id de cloud
    const next: Suggestion['status'] = s.status === 'novo' ? 'visto' : s.status === 'visto' ? 'feito' : 'novo';
    setItems((prev) => prev.map((x) => (x.id === s.id ? { ...x, status: next } : x)));
    let ok = false;
    const chaveLink = lerLink().chave;
    try {
      if (chaveLink) {
        const r = await apiTickets(chaveLink, 'PATCH', '', { id: s.id, status: next });
        ok = r.ok;
      } else {
        ok = await setSuggestionStatus(s.id, next);
      }
    } catch { ok = false; }
    if (!ok) setItems((prev) => prev.map((x) => (x.id === s.id ? { ...x, status: s.status } : x)));
  };

  const confirmarApagar = async () => {
    const alvo = paraApagar;
    if (!alvo?.id || aApagar) return;
    setAApagar(true);
    setErroApagar(null);
    let ok = false;
    const chaveLink = lerLink().chave;
    try {
      if (chaveLink) {
        const r = await apiTickets(chaveLink, 'DELETE', `?id=${encodeURIComponent(alvo.id)}`);
        ok = r.ok;
      } else {
        ok = await deleteSuggestion(alvo.id);
      }
    } catch { ok = false; }
    if (ok) {
      setItems((prev) => prev.filter((x) => x.id !== alvo.id));
      setParaApagar(null);
    } else {
      setErroApagar('Não foi possível apagar o ticket. Verifique o link ou a sessão de administração e tente novamente.');
    }
    setAApagar(false);
  };

  // Erro já resolvido: marca feito (persistido) e esbate o cartão.
  const cycleErro = async (e: ErroRegisto) => {
    const next = !e.resolvido;
    setErros((prev) => (prev ? prev.map((x) => (x.id === e.id ? { ...x, resolvido: next } : x)) : prev));
    const reverter = () => setErros((prev) => (prev ? prev.map((x) => (x.id === e.id ? { ...x, resolvido: !next } : x)) : prev));
    const chaveLink = lerLink().chave;
    try {
      if (chaveLink) {
        const r = await apiErros(chaveLink, 'PATCH', { id: e.id, resolvido: next });
        if (!r.ok) reverter();
      } else {
        await updateDoc(doc(db, 'erros', e.id), { resolvido: next });
      }
    } catch {
      reverter();
    }
  };

  const novos = items.filter((i) => i.status === 'novo').length;
  const errosFeitos = erros?.filter((e) => e.resolvido).length ?? 0;
  const errosPendentes = (erros?.length ?? 0) - errosFeitos;
  const nProblemas = items.filter((i) => i.tipo === 'problema').length;
  const nSugestoes = items.length - nProblemas;
  const visiveis = filtro === 'todos' ? items : items.filter((i) => (i.tipo ?? 'sugestao') === filtro);

  return (
    <div className="no-print fixed inset-0 z-[200] bg-[#F5F7FA] flex flex-col">
      {/* Header */}
      <div className="shrink-0 px-5 py-4 flex items-center gap-3 text-white"
        style={{ background: 'linear-gradient(135deg, #0B1D2D 0%, var(--accent) 100%)' }}>
        <Inbox className="w-6 h-6" strokeWidth={2.2} />
        <div className="flex-1 min-w-0">
          <div className="text-[17px] font-[800] leading-tight">Feedback da app</div>
          <div className="text-[12px] font-[600] text-white/70">
            {!cloudOk && items.length === 0
              ? 'Sem ligação ao serviço neste momento'
              : `${items.length} no total · ${novos} por ver · ${nProblemas} problema(s) · ${nSugestoes} sugestão(ões)`}
          </div>
        </div>
        <button type="button" onClick={refresh} aria-label="Atualizar"
          className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors">
          <RefreshCw className={`w-4.5 h-4.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={2.3} style={{ width: 18, height: 18 }} />
        </button>
        <button type="button" onClick={close} aria-label="Fechar"
          className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors">
          <X className="w-5 h-5" strokeWidth={2.4} />
        </button>
      </div>

      {/* Lista */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-3xl mx-auto space-y-3">
          {aviso && items.length > 0 && (
            <div className="flex items-start gap-2 rounded-[12px] border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[12.5px] font-[600] text-amber-800">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{aviso}</span>
            </div>
          )}
          {items.length > 0 && (
            <div className="flex gap-1.5 flex-wrap" role="group" aria-label="Filtrar por tipo">
              {([['todos', `Tudo (${items.length})`], ['problema', `Problemas (${nProblemas})`], ['sugestao', `Sugestões (${nSugestoes})`]] as const).map(([v, rotulo]) => (
                <button key={v} type="button" onClick={() => setFiltro(v)}
                  aria-pressed={filtro === v}
                  className={`px-3 py-1.5 rounded-full text-[12px] font-[800] border transition-colors ${filtro === v ? 'bg-[#0B1D2D] text-white border-[#0B1D2D]' : 'bg-white text-[#334155] border-slate-200 hover:bg-slate-50'}`}>
                  {rotulo}
                </button>
              ))}
            </div>
          )}
          {items.length === 0 && !loading && (
            <div className="text-center py-20">
              {cloudOk ? (
                <>
                  <Inbox className="w-12 h-12 text-[#CBD5E1] mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-[15px] font-[700] text-[#64748B]">Ainda não há sugestões.</p>
                  <p className="text-[13px] font-[500] text-[#94A3B8] mt-1">
                    Quando alguém pedir uma melhoria ao bot, aparece aqui.
                  </p>
                </>
              ) : aviso ? (
                <>
                  <Inbox className="w-12 h-12 text-amber-400 mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-[15px] font-[700] text-[#475569]">Não foi possível carregar agora.</p>
                  <p className="text-[13px] font-[500] text-[#94A3B8] mt-1 max-w-md mx-auto leading-relaxed">{aviso}</p>
                </>
              ) : (
                <>
                  <Inbox className="w-12 h-12 text-amber-400 mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-[15px] font-[700] text-[#475569]">Sem acesso à lista de sugestões.</p>
                  <p className="text-[13px] font-[500] text-[#94A3B8] mt-1 max-w-md mx-auto leading-relaxed">
                    {chave
                      ? 'A chave do link não foi aceite. Abra o link completo (com ?k=…) ou entre com uma conta de administração.'
                      : 'O feedback é gravado, mas as regras de segurança só deixam lê-lo às contas de administração do serviço. Esta conta não tem essa permissão. Também pode abrir a página com o link público (?k=…) em qualquer dispositivo.'}
                  </p>
                </>
              )}
            </div>
          )}

          {visiveis.map((s, i) => {
            const meta = STATUS_META[s.status];
            const feito = s.status === 'feito';
            return (
              <div key={s.id ?? `local-${i}`} className={`rounded-[16px] border p-4 shadow-sm transition-colors ${feito ? 'bg-slate-50 border-slate-200 opacity-60' : 'bg-white border-slate-200'}`}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <span className={`text-[10.5px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full ${feito ? 'bg-slate-200 text-slate-600' : meta.cls}`}>{meta.label}</span>
                      {s.tipo === 'problema'
                        ? <span className="text-[10.5px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full bg-red-100 text-red-700">Problema</span>
                        : <span className="text-[10.5px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700">Sugestão</span>}
                      {s.area && <span className="text-[11px] font-[700] text-[var(--accent)] bg-[var(--accent)]/8 px-2 py-0.5 rounded-full">{s.area}</span>}
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-[600] text-[#94A3B8]">
                        {s.origem === 'cloud' ? <Cloud className="w-3 h-3" /> : <HardDrive className="w-3 h-3" />}
                        {s.origem === 'cloud' ? 'cloud' : 'local'}
                      </span>
                    </div>
                    <h3 className={`text-[15px] font-[800] leading-snug ${feito ? 'text-slate-500 line-through decoration-slate-400/60' : 'text-[#0F172A]'}`}>{s.title}</h3>
                    {s.detail && <p className={`text-[13px] font-[500] leading-relaxed mt-1 whitespace-pre-wrap ${feito ? 'text-slate-500' : 'text-[#475569]'}`}>{s.detail}</p>}
                    {!!s.anexos?.length && (
                      <div className="flex flex-wrap gap-2 mt-2">
                        {s.anexos.map((a, j) => (
                          <a key={`${a.nome}-${j}`} href={a.dataUrl} download={a.nome} className="block group" title={a.nome}>
                            {a.tipo.startsWith('image/') ? (
                              <img src={a.dataUrl} alt={a.nome} className="h-28 w-auto max-w-[220px] object-cover rounded-[10px] border border-slate-200 group-hover:border-[var(--accent)]/50" />
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-slate-100 border border-slate-200 text-[12px] font-[700] text-[#334155] group-hover:border-[var(--accent)]/50">
                                Descarregar {a.nome}
                              </span>
                            )}
                          </a>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center gap-3 mt-2 text-[11px] font-[600] text-[#94A3B8]">
                      <span>{fmtDate(s.createdAt)}</span>
                      {s.autor && <span>· {s.autor}</span>}
                      {s.vista && <span>· em {s.vista}</span>}
                    </div>
                  </div>
                  {s.id && (
                    <div className="shrink-0 flex items-center gap-1.5">
                      <button type="button" onClick={() => cycle(s)}
                        title="Alternar estado"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-[12px] font-[700] text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0] transition-colors">
                        {s.status === 'novo' ? <Eye className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                        {s.status === 'novo' ? 'Marcar visto' : s.status === 'visto' ? 'Marcar feito' : 'Reabrir'}
                      </button>
                      <button type="button"
                        onClick={() => { setErroApagar(null); setParaApagar(s); }}
                        aria-label={`Apagar ticket: ${s.title}`}
                        title="Apagar permanentemente"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9px] text-[12px] font-[700] text-red-600 bg-white border border-red-200 hover:bg-red-50 transition-colors">
                        <Trash2 className="w-3.5 h-3.5" /> Apagar
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Erros automáticos da app — antes ficavam invisíveis na coleção */}
          <div className="pt-3">
            <h3 className="flex items-center gap-2 text-[14px] font-[800] text-[#0F172A]">
              <Bug className="w-4 h-4 text-red-500" strokeWidth={2.4} />
              Erros recentes da app
              {erros !== null && (
                <span className="text-[11px] font-[700] text-[#94A3B8]">
                  ({erros.length}{errosPendentes > 0 ? ` · ${errosPendentes} por resolver` : erros.length > 0 ? ' · todos feitos' : ''})
                </span>
              )}
            </h3>
            {erros === null ? (
              <p className="text-[12px] font-[500] text-[#94A3B8] mt-1">
                {chave
                  ? (aviso ? 'Não foi possível ler os erros agora (limite temporário do serviço).' : 'Sem acesso à lista de erros.')
                  : 'Sem acesso à lista de erros nesta conta (só administração lê).'}
              </p>
            ) : erros.length === 0 ? (
              <p className="text-[12px] font-[500] text-[#64748B] mt-1">Sem erros registados — ótimo sinal.</p>
            ) : (
              <div className="space-y-2 mt-2">
                {erros.map((e) => {
                  const feito = e.resolvido === true;
                  return (
                    <div key={e.id} className={`rounded-[12px] border p-3 shadow-sm transition-colors ${feito ? 'bg-slate-50 border-slate-200 opacity-60' : 'bg-white border-slate-200'}`}>
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-0.5">
                            {feito && <span className="text-[10px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">Feito</span>}
                            <p className={`text-[12.5px] font-[700] leading-snug break-words ${feito ? 'text-slate-500' : 'text-[#0F172A]'}`}>{e.msg}</p>
                          </div>
                          <p className="text-[11px] font-[500] text-[#94A3B8] mt-1 break-words">{fmtDate(e.createdAt)}{e.url ? ` · ${e.url}` : ''}{e.build ? ` · build ${e.build}` : ''}</p>
                          {!!e.stack && <pre className={`mt-1.5 text-[10.5px] leading-relaxed whitespace-pre-wrap break-words max-h-32 overflow-hidden ${feito ? 'text-slate-400' : 'text-[#94A3B8]'}`}>{e.stack.slice(0, 600)}</pre>}
                        </div>
                        <button type="button" onClick={() => { void cycleErro(e); }}
                          title={feito ? 'Reabrir este erro' : 'Marcar como feito'}
                          className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9px] text-[11.5px] font-[700] transition-colors ${feito ? 'text-slate-600 bg-white border border-slate-200 hover:bg-slate-100' : 'text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0]'}`}>
                          {!feito && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {feito ? 'Reabrir' : 'Marcar feito'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {paraApagar && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="apagar-ticket-titulo">
          <button type="button" aria-label="Cancelar" onClick={() => { if (!aApagar) { setParaApagar(null); setErroApagar(null); } }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default" />
          <div className="relative w-full max-w-md rounded-[18px] bg-white shadow-2xl p-5">
            <div className="flex items-start gap-3">
              <span className="w-9 h-9 rounded-full bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4.5 h-4.5" style={{ width: 18, height: 18 }} strokeWidth={2.4} />
              </span>
              <div className="min-w-0 flex-1">
                <h3 id="apagar-ticket-titulo" className="text-[16px] font-[800] text-[#0F172A] leading-snug">Apagar ticket permanentemente?</h3>
                <p className="text-[12.5px] font-[500] text-[#64748B] leading-relaxed mt-1">
                  O ticket abaixo (incluindo anexos) é removido de vez. Esta ação não pode ser desfeita.
                </p>
                <p className="mt-2 rounded-[10px] bg-slate-50 border border-slate-200 px-3 py-2 text-[12.5px] font-[700] text-[#0F172A] break-words">
                  {paraApagar.title || '(sem título)'}
                </p>
                {erroApagar && (
                  <p role="alert" className="mt-2 rounded-[10px] bg-red-50 border border-red-200 px-3 py-2 text-[12px] font-[600] text-red-700">
                    {erroApagar}
                  </p>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-4">
              <button type="button" disabled={aApagar} onClick={() => { setParaApagar(null); setErroApagar(null); }}
                className="px-3.5 py-2 rounded-[10px] border border-slate-200 bg-white text-[12.5px] font-[700] text-[#334155] hover:bg-slate-50 disabled:opacity-50">
                Cancelar
              </button>
              <button type="button" disabled={aApagar} onClick={() => { void confirmarApagar(); }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-red-600 text-white text-[12.5px] font-[800] hover:bg-red-700 disabled:opacity-60">
                {aApagar ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                {aApagar ? 'A apagar…' : 'Apagar permanentemente'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
