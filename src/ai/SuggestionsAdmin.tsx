import React, { useState, useEffect, useCallback, useRef } from 'react';
import { X, RefreshCw, Inbox, Eye, CheckCircle2, Cloud, HardDrive, Bug, Trash2, AlertTriangle, Loader2, LogOut } from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import type { Suggestion } from './suggestions';
import AdminPasswordGate from './AdminPasswordGate';
import {
  apagarPassword,
  cabecalhoAdmin,
  classificarResposta,
  esquecerAcessoLocal,
  guardarPassword,
  lerPasswordGuardada,
  type TipoGate,
} from './adminAuth';
import { guardarCache, lerCache, limparCache, sufixoHoraCache } from './adminCache';

// Cache local da última lista carregada com sucesso: se o serviço estiver
// temporariamente limitado (429) ou sem rede, a página mostra a última lista em
// vez de um ecrã vazio (os tickets não "desaparecem"). Só é usada depois de
// haver credencial válida; em 401/403 ou ao sair é apagada e nunca mostrada.

// Vista de administração ESCONDIDA das sugestões do AI Contabilista.
// Acede-se via #ai-sugestoes no URL (ex.: estudo360.pt/#ai-sugestoes). Não está
// na navegação — é para a equipa de dev / um contabilista verem o que o bot recolheu.
//
// Formas de entrar:
//  - link público com chave:  estudo360.pt/#ai-sugestoes?k=<chave>
//  - password de acesso (pedida uma vez, guardada no dispositivo)
//  - sessão Firebase de uma conta de administração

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

async function apiTickets(headers: Record<string, string>, method: string, path = '', body?: Record<string, unknown>): Promise<Response> {
  return fetch(`/api/ai-tickets${path}`, {
    method,
    headers: {
      ...headers,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function apiErros(headers: Record<string, string>, method: string, body?: Record<string, unknown>): Promise<Response> {
  return fetch('/api/erros', {
    method,
    headers: {
      ...headers,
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

type Falha = 'nenhuma' | 'sem-acesso' | 'limite' | 'rede' | 'servidor';
type Gate = 'a-verificar' | 'password' | 'ok';

const STATUS_META: Record<Suggestion['status'], { label: string; cls: string }> = {
  novo: { label: 'Novo', cls: 'bg-[var(--accent)]/10 text-[var(--accent)]' },
  visto: { label: 'Visto', cls: 'bg-amber-100 text-amber-700' },
  feito: { label: 'Feito', cls: 'bg-emerald-100 text-emerald-700' },
};

export default function SuggestionsAdmin() {
  const [active, setActive] = useState(() => lerLink().ativo);
  const [chave, setChave] = useState<string | null>(() => lerLink().chave);
  const [linkInvalido, setLinkInvalido] = useState(false);
  const [passwordGuardada, setPasswordGuardada] = useState<string | null>(() => lerPasswordGuardada());
  const [passwordInput, setPasswordInput] = useState('');
  const [aEntrar, setAEntrar] = useState(false);
  const [authPronto, setAuthPronto] = useState(false);
  const [utilizador, setUtilizador] = useState<{ uid: string; email: string | null } | null>(null);
  const [gate, setGate] = useState<Gate>('a-verificar');
  const [gateTipo, setGateTipo] = useState<TipoGate | null>(null);
  const [falha, setFalha] = useState<Falha>('nenhuma');
  const [items, setItems] = useState<Suggestion[]>([]);
  const [cloudOk, setCloudOk] = useState(true);
  const [loading, setLoading] = useState(false);
  const [filtro, setFiltro] = useState<'todos' | 'problema' | 'sugestao'>('todos');
  const [erros, setErros] = useState<ErroRegisto[] | null>(null);
  const [errosFalha, setErrosFalha] = useState<'nenhuma' | 'limite' | 'sem-acesso' | 'rede' | 'servidor'>('nenhuma');
  const [paraApagar, setParaApagar] = useState<Suggestion | null>(null);
  const [aApagar, setAApagar] = useState(false);
  const [erroApagar, setErroApagar] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erroAcao, setErroAcao] = useState<string | null>(null);

  const headersRef = useRef<Record<string, string>>({});
  const pedidoRef = useRef(0);

  // Espera que o Firebase restaure a sessão e reage a login/logout.
  useEffect(() => {
    let ativo = true;
    let dessub: (() => void) | undefined;
    try {
      dessub = onAuthStateChanged(auth, (u) => {
        if (!ativo) return;
        setUtilizador(u ? { uid: u.uid, email: u.email ?? null } : null);
        setAuthPronto(true);
      });
    } catch {
      setAuthPronto(true);
    }
    // Rede de segurança: se o SDK não responder, não prender a página.
    const timer = setTimeout(() => { if (ativo) setAuthPronto(true); }, 4000);
    try {
      auth.authStateReady?.()
        .then(() => { if (ativo) setAuthPronto(true); })
        .catch(() => { if (ativo) setAuthPronto(true); });
    } catch {
      if (ativo) setAuthPronto(true);
    }
    return () => {
      ativo = false;
      clearTimeout(timer);
      try { dessub?.(); } catch { /* ignora */ }
    };
  }, []);

  const refresh = useCallback(async () => {
    const link = lerLink();
    const chaveLink = link.chave;
    setChave(chaveLink);
    const pedido = ++pedidoRef.current;
    setLoading(true);

    // Credencial: ?k= do link > password guardada > Firebase ID token (só
    // depois de a sessão estar restaurada). Sem nenhuma -> ecrã de password.
    // Se a chave do link já foi recusada, passa a tentar-se a password.
    const chaveEfetiva = chaveLink && !linkInvalido ? chaveLink : null;
    const cred = await cabecalhoAdmin(chaveEfetiva, { auth, passwordGuardada });
    if (pedido !== pedidoRef.current) return;
    if (cred.origem === 'nenhuma') {
      // Sem credencial: nunca mostrar tickets guardados em cache.
      headersRef.current = {};
      limparCache();
      setGate('password');
      setGateTipo((prev) => (prev ? prev : chaveLink ? 'link-invalido' : 'inicial'));
      setItems([]);
      setErros(null);
      setAviso(null);
      setErroAcao(null);
      setCloudOk(false);
      setFalha('sem-acesso');
      setLoading(false);
      setAEntrar(false);
      return;
    }
    headersRef.current = cred.headers;

    try {
      const [rt, re] = await Promise.allSettled([
        apiTickets(cred.headers, 'GET'),
        apiErros(cred.headers, 'GET'),
      ]);
      if (pedido !== pedidoRef.current) return;

      if (rt.status === 'fulfilled') {
        const resp = rt.value;
        if (resp.ok) {
          const j = await resp.json().catch(() => ({}));
          const tickets = Array.isArray(j?.tickets) ? j.tickets : [];
          const mapped = tickets.map(ticketParaSuggestion);
          if (pedido !== pedidoRef.current) return;
          setItems(mapped);
          setCloudOk(true);
          setFalha('nenhuma');
          setAviso(null);
          setGate('ok');
          setGateTipo(null);
          setErroAcao(null);
          guardarCache(mapped);
        } else {
          const cls = classificarResposta(resp.status);
          if (cls === 'sem-acesso') {
            // 401/403: password errada, conta sem permissão ou chave inválida.
            // Limpa a cache para não revelar tickets a quem não está autorizado.
            limparCache();
            setErroAcao(null);
            if (cred.origem === 'password') {
              apagarPassword();
              setPasswordGuardada(null);
              setGateTipo('password-errada');
            } else if (cred.origem === 'firebase') {
              setGateTipo('sem-permissao');
            } else {
              setLinkInvalido(true);
              setGateTipo('link-invalido');
            }
            setGate('password');
            setItems([]);
            setErros(null);
            setAviso(null);
            setCloudOk(false);
            setFalha('sem-acesso');
            return;
          }
          // Password guardada que já não é aceite (ex.: 6.ª tentativa errada
          // seguida apanha o rate-limit 429): apagar e voltar ao ecrã de entrada
          // em vez de guardar uma password inválida no dispositivo.
          if (cred.origem === 'password') {
            apagarPassword();
            setPasswordGuardada(null);
            setErroAcao(null);
            setGateTipo(cls === 'limite' ? 'limite' : 'password-errada');
            setGate('password');
            setItems([]);
            setErros(null);
            setCloudOk(false);
            setFalha(cls === 'limite' ? 'limite' : 'sem-acesso');
            return;
          }
          setGate('ok');
          setCloudOk(false);
          setFalha(cls === 'limite' ? 'limite' : 'servidor');
          const cache = lerCache();
          if (cache && cache.items.length > 0) {
            const hora = sufixoHoraCache(cache.savedAt);
            setItems(cache.items);
            setAviso(cls === 'limite'
              ? `Leitura temporariamente limitada. A mostrar a última lista guardada neste dispositivo${hora} — os tickets não desapareceram.`
              : `Não foi possível atualizar agora. A mostrar a última lista guardada neste dispositivo${hora}.`);
          } else {
            setItems([]);
            setAviso(cls === 'limite'
              ? 'Leitura temporariamente limitada do serviço de tickets. Tente novamente dentro de alguns minutos.'
              : 'O serviço não conseguiu responder agora. Tente novamente dentro de momentos.');
          }
        }
      } else {
        // Falha de rede (fetch rejeitado): sem ligação, não é falta de acesso.
        if (pedido !== pedidoRef.current) return;
        setGate('ok');
        setCloudOk(false);
        setFalha('rede');
        const cache = lerCache();
        if (cache && cache.items.length > 0) {
          setItems(cache.items);
          setAviso(`Sem ligação ao serviço. A mostrar a última lista guardada neste dispositivo${sufixoHoraCache(cache.savedAt)}.`);
        } else {
          setItems([]);
          setAviso('Sem ligação ao serviço neste momento. Verifique a ligação à internet e tente novamente.');
        }
      }

      if (pedido !== pedidoRef.current) return;
      if (re.status === 'fulfilled' && re.value.ok) {
        const j = await re.value.json().catch(() => ({}));
        if (pedido !== pedidoRef.current) return;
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
        setErrosFalha('nenhuma');
      } else {
        setErros(null);
        if (re.status === 'rejected') {
          setErrosFalha('rede');
        } else {
          const clsErro = classificarResposta(re.value.status);
          setErrosFalha(clsErro === 'sem-acesso' ? 'sem-acesso' : clsErro === 'limite' ? 'limite' : 'servidor');
        }
      }
    } finally {
      if (pedido === pedidoRef.current) {
        setLoading(false);
        setAEntrar(false);
      }
    }
  }, [passwordGuardada, linkInvalido]);

  useEffect(() => {
    const onHash = () => {
      const link = lerLink();
      setActive(link.ativo);
      setChave(link.chave);
      setLinkInvalido(false);
    };
    window.addEventListener('hashchange', onHash);
    onHash();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Carrega quando a vista abre, quando o hash/sessão/password mudam.
  useEffect(() => {
    if (!active || !authPronto) return;
    void refresh();
  }, [active, authPronto, utilizador?.uid, chave, refresh]);

  useEffect(() => {
    if (!paraApagar) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !aApagar) { setParaApagar(null); setErroApagar(null); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [paraApagar, aApagar]);

  const submeterPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput || aEntrar) return;
    guardarPassword(passwordInput);
    setGateTipo(null);
    setGate('a-verificar');
    setAEntrar(true);
    setPasswordGuardada(passwordInput);
    setPasswordInput('');
  };

  const sair = () => {
    esquecerAcessoLocal();
    pedidoRef.current += 1;
    headersRef.current = {};
    setPasswordGuardada(null);
    setPasswordInput('');
    setItems([]);
    setErros(null);
    setAviso(null);
    setErroAcao(null);
    setFalha('nenhuma');
    setLoading(false);
    setAEntrar(false);
    setGate('password');
    setGateTipo('inicial');
  };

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
    try {
      const r = await apiTickets(headersRef.current, 'PATCH', '', { id: s.id, status: next });
      ok = r.ok;
    } catch { ok = false; }
    if (ok) {
      setErroAcao(null);
    } else {
      setErroAcao('Não foi possível guardar o novo estado do ticket. Verifique a ligação e tente novamente.');
      setItems((prev) => prev.map((x) => (x.id === s.id ? { ...x, status: s.status } : x)));
    }
  };

  const confirmarApagar = async () => {
    const alvo = paraApagar;
    if (!alvo?.id || aApagar) return;
    setAApagar(true);
    setErroApagar(null);
    let ok = false;
    try {
      const r = await apiTickets(headersRef.current, 'DELETE', `?id=${encodeURIComponent(alvo.id)}`);
      ok = r.ok;
    } catch { ok = false; }
    if (ok) {
      setItems((prev) => prev.filter((x) => x.id !== alvo.id));
      setErroAcao(null);
      setParaApagar(null);
    } else {
      setErroApagar('Não foi possível apagar o ticket. Verifique a ligação e a sessão de administração e tente novamente.');
    }
    setAApagar(false);
  };

  // Erro já resolvido: marca feito (persistido) e esbate o cartão.
  const cycleErro = async (e: ErroRegisto) => {
    const next = !e.resolvido;
    setErros((prev) => (prev ? prev.map((x) => (x.id === e.id ? { ...x, resolvido: next } : x)) : prev));
    const reverter = () => setErros((prev) => (prev ? prev.map((x) => (x.id === e.id ? { ...x, resolvido: !next } : x)) : prev));
    try {
      const r = await apiErros(headersRef.current, 'PATCH', { id: e.id, resolvido: next });
      if (r.ok) {
        setErroAcao(null);
      } else {
        setErroAcao('Não foi possível guardar o estado do erro. Verifique a ligação e tente novamente.');
        reverter();
      }
    } catch {
      setErroAcao('Não foi possível guardar o estado do erro. Verifique a ligação e tente novamente.');
      reverter();
    }
  };

  const novos = items.filter((i) => i.status === 'novo').length;
  const errosFeitos = erros?.filter((e) => e.resolvido).length ?? 0;
  const errosPendentes = (erros?.length ?? 0) - errosFeitos;
  const nProblemas = items.filter((i) => i.tipo === 'problema').length;
  const nSugestoes = items.length - nProblemas;
  const visiveis = filtro === 'todos' ? items : items.filter((i) => (i.tipo ?? 'sugestao') === filtro);

  const subtitulo = gate !== 'ok'
    ? (gate === 'a-verificar' ? 'A verificar sessão…' : 'Área reservada')
    : (!cloudOk && items.length === 0
      ? (falha === 'rede' ? 'Sem ligação ao serviço neste momento'
        : falha === 'limite' ? 'Leitura temporariamente limitada'
          : 'Serviço indisponível neste momento')
      : `${items.length} no total · ${novos} por ver · ${nProblemas} problema(s) · ${nSugestoes} sugestão(ões)`);

  return (
    <div className="no-print fixed inset-0 z-[200] bg-[#F5F7FA] flex flex-col">
      {/* Header */}
      <div className="shrink-0 px-5 py-4 flex items-center gap-3 text-white"
        style={{ background: 'linear-gradient(135deg, #0B1D2D 0%, var(--accent) 100%)' }}>
        <Inbox className="w-6 h-6" strokeWidth={2.2} />
        <div className="flex-1 min-w-0">
          <div className="text-[17px] font-[800] leading-tight">Feedback da app</div>
          <div className="text-[12px] font-[600] text-white/70">{subtitulo}</div>
        </div>
        {passwordGuardada && (
          <button type="button" onClick={sair} aria-label="Sair e apagar a password guardada" title="Sair (apagar a password deste dispositivo)"
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full text-[12px] font-[700] text-white/85 hover:text-white hover:bg-white/10 transition-colors">
            <LogOut className="w-4 h-4" strokeWidth={2.3} />
            Sair
          </button>
        )}
        {gate === 'ok' && (
          <button type="button" onClick={refresh} aria-label="Atualizar"
            className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors">
            <RefreshCw className={`w-4.5 h-4.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={2.3} style={{ width: 18, height: 18 }} />
          </button>
        )}
        <button type="button" onClick={close} aria-label="Fechar"
          className="w-9 h-9 rounded-full flex items-center justify-center text-white/80 hover:text-white hover:bg-white/10 transition-colors">
          <X className="w-5 h-5" strokeWidth={2.4} />
        </button>
      </div>

      {gate === 'a-verificar' ? (
        <div className="flex-1 flex items-center justify-center text-[#64748B]">
          <Loader2 className="w-6 h-6 animate-spin" />
          <span className="ml-2 text-[13px] font-[600]">A verificar sessão…</span>
        </div>
      ) : gate === 'password' ? (
        <AdminPasswordGate
          password={passwordInput}
          onChange={setPasswordInput}
          onSubmit={submeterPassword}
          aEntrar={aEntrar}
          tipo={gateTipo}
          email={utilizador?.email ?? null}
        />
      ) : (
      /* Lista */
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">
        <div className="max-w-3xl mx-auto space-y-3">
          {erroAcao && (
            <div role="alert" className="flex items-start gap-2 rounded-[12px] border border-red-200 bg-red-50 px-3.5 py-2.5 text-[12.5px] font-[600] text-red-700">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="flex-1">{erroAcao}</span>
              <button type="button" onClick={() => setErroAcao(null)} aria-label="Fechar aviso" className="text-red-500 hover:text-red-700">×</button>
            </div>
          )}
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
              ) : (
                <>
                  <Inbox className={`w-12 h-12 mx-auto mb-3 ${falha === 'rede' ? 'text-[#CBD5E1]' : 'text-amber-400'}`} strokeWidth={1.5} />
                  <p className="text-[15px] font-[700] text-[#475569]">
                    {falha === 'rede' ? 'Sem ligação ao serviço neste momento.' : falha === 'limite' ? 'Leitura temporariamente limitada.' : 'Não foi possível carregar agora.'}
                  </p>
                  <p className="text-[13px] font-[500] text-[#94A3B8] mt-1 max-w-md mx-auto leading-relaxed">{aviso}</p>
                </>
              )}
            </div>
          )}

          {visiveis.map((s, i) => {
            const meta = STATUS_META[s.status];
            const feito = s.status === 'feito';
            return (
              <div key={s.id ?? `local-${i}`} className={`rounded-[16px] border p-4 shadow-sm transition-colors ${feito ? 'bg-slate-50 border-slate-200 opacity-60' : 'bg-white border-slate-200'}`}>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-3">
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
                    <div className="flex sm:shrink-0 flex-wrap items-center gap-1.5">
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
                {errosFalha === 'limite'
                  ? 'Leitura temporariamente limitada dos erros (limite do serviço). Tente novamente dentro de alguns minutos.'
                  : errosFalha === 'rede'
                    ? 'Sem ligação para ler os erros agora.'
                    : errosFalha === 'servidor'
                      ? 'Não foi possível ler os erros agora.'
                      : chave
                        ? 'Sem acesso à lista de erros.'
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
      )}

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
