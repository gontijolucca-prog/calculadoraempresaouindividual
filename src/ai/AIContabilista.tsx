import React, { useState, useRef, useEffect, useCallback, useImperativeHandle } from 'react';
import { X, Trash2, ChevronLeft, Home, PlayCircle, FileUp, Download, Lightbulb, Check, Bug, Paperclip } from 'lucide-react';
import { ARVORE, NO_RAIZ, type NoAjuda } from './arvoreAjuda';
import { GUIAS, type ViewKey, type Guia } from '../lib/guias';
import { registerSuggestion, registerTicketReport, flushLocalQueue, listMySuggestions, type AnexoSuggestion, type Suggestion } from './suggestions';
import { comprimirImagem, validarFicheiroImagem } from '../lib/cofreImagem';
import type { FillField } from './actions';
import { useHideOnScroll } from '../lib/useHideOnScroll';
import { useAuth } from '../lib/auth';

// Bridge fornecida pelo App: navegação, importação de SAF-T e downloads.
// (O bot já não chama nenhum modelo — não há dados a sair do browser.)
export interface BotBridge {
  getContext: () => string;
  /** Aceita vistas da app e também tabs do gabinete ('gab-…'). */
  navigate: (view: string) => void;
  setMode: (mode: 'empresa' | 'novo-cliente') => void;
  applyFill: (target: string, fields: FillField[]) => void;
  openSaftUpload?: (mode?: 'novo' | 'empresa') => { ok: boolean; reason?: string };
  listDownloadableDocs?: () => { id: string; label: string }[];
  listClients?: () => { id: string; name: string }[];
  selectClient?: (name: string) => { ok: boolean; name?: string };
  downloadDoc?: (docId: string) => Promise<{ ok: boolean; label?: string; reason?: string }>;
  currentUser?: string;
  currentView?: string;
  /** Chave do guia da página atual (para o prompt periódico oferecer o tutorial). */
  currentGuide?: string;
  /** Inicia a visita guiada da ferramenta indicada. */
  startTour?: (view: string) => void;
  setTourDisabled?: (view: string) => void;
  tourActive?: () => boolean;
}

/** API exposta pelo bot à app (ref). */
export interface BotApi {
  notifyTourEnd: (view: string) => void;
}

interface Passo {
  noId: string;
  /** Rótulo escolhido para chegar a este passo (mostrado como bolha do utilizador). */
  escolha?: string;
}

const ABRIU_KEY = 'estudo360:ajuda:abriu-sessao';

// ── Prompt periódico de feedback (com som) ───────────────────────────────────
// De tempo em tempo, o assistente pergunta se está tudo bem e oferece:
// sugerir melhoria, reportar problema ou ver o tutorial da página atual.
// Insistente por desenho (a pedido): primeiro aos 3 min, depois de 12 em
// 12 min, máx. 6 por sessão. "Agora não" adia 20 min; "Não perguntar mais"
// desliga de vez (persistente). Nunca interrompe com o painel aberto/tour a correr.
const CHECKIN_KEY = 'estudo360:ajuda:checkin';
const CHECKIN_SESSAO_KEY = 'estudo360:ajuda:checkin-sessao';
const CHECKIN_FIRST_MS = 3 * 60_000;
const CHECKIN_INTERVAL_MS = 12 * 60_000;
const CHECKIN_SNOOZE_MS = 20 * 60_000;
const CHECKIN_ACAO_MS = 30 * 60_000;
const CHECKIN_MAX_SESSAO = 6;

let audioCtx: AudioContext | null = null;
function obterAudio(): AudioContext | null {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    audioCtx ??= new AC();
    return audioCtx;
  } catch { return null; }
}
/** Desbloqueia o áudio DENTRO de um gesto do utilizador (política de autoplay
 *  dos browsers): criar/retomar o AudioContext fora de um gesto podia ficar
 *  suspenso e o alerta saía sem som. Um oscilador quase mudo de 20 ms serve. */
function desbloquearAudio() {
  try {
    const ctx = obterAudio();
    if (!ctx) return;
    void ctx.resume().catch(() => undefined);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    osc.connect(g); g.connect(ctx.destination);
    osc.start(); osc.stop(ctx.currentTime + 0.02);
  } catch { /* sem áudio */ }
}
/** Alerta sonoro curto (dois tons). Sem asset e sem biblioteca; falha em silêncio. */
function tocarAlertaSonoro() {
  try {
    const ctx = obterAudio();
    if (!ctx) return;
    void ctx.resume().catch(() => undefined);
    const t0 = ctx.currentTime;
    [880, 1318.5].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const inicio = t0 + i * 0.16;
      ganho.gain.setValueAtTime(0, inicio);
      ganho.gain.linearRampToValueAtTime(0.12, inicio + 0.03);
      ganho.gain.exponentialRampToValueAtTime(0.001, inicio + 0.28);
      osc.connect(ganho);
      ganho.connect(ctx.destination);
      osc.start(inicio);
      osc.stop(inicio + 0.3);
    });
    try { navigator.vibrate?.(120); } catch { /* sem vibração */ }
  } catch { /* áudio indisponível: o prompt aparece na mesma */ }
}

/** Uma folha pode ter várias ações; a UI mostra só as que fazem sentido. */
const PEDIU_PROBLEMA_KEY = 'estudo360:ajuda:pediu-problema-sessao';

const ESTADO_PEDIDO: Record<Suggestion['status'], { label: string; cls: string }> = {
  novo: { label: 'Novo', cls: 'bg-[var(--accent)]/10 text-[var(--accent)]' },
  visto: { label: 'Visto', cls: 'bg-amber-100 text-amber-700' },
  feito: { label: 'Feito', cls: 'bg-emerald-100 text-emerald-700' },
};

/** Pedidos do próprio utilizador com o estado dado pela equipa (regras: só os seus). */
function ListaMeusPedidos() {
  const [itens, setItens] = useState<Suggestion[] | null>(null);
  useEffect(() => {
    let vivo = true;
    listMySuggestions()
      .then((r) => { if (vivo) setItens(r); })
      .catch(() => { if (vivo) setItens([]); });
    return () => { vivo = false; };
  }, []);
  if (itens === null) {
    return <p className="text-[12px] font-[600] text-[#64748B]" role="status">A carregar os teus pedidos…</p>;
  }
  if (!itens.length) {
    return (
      <p className="text-[12px] font-[600] text-[#64748B] leading-relaxed">
        Ainda não enviaste pedidos. Usa “Sugerir melhoria” ou “Reportar problema” — eles aparecem aqui com o estado.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      {itens.map((s) => {
        const meta = ESTADO_PEDIDO[s.status];
        return (
          <div key={s.id ?? `${s.title}-${s.createdAt}`} className="rounded-[12px] border border-slate-200 bg-white px-3 py-2.5">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`text-[10px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full ${meta.cls}`}>{meta.label}</span>
              <span className={`text-[10px] font-[800] uppercase tracking-[0.4px] px-2 py-0.5 rounded-full ${s.tipo === 'problema' ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>{s.tipo === 'problema' ? 'Problema' : 'Sugestão'}</span>
              <span className="text-[10.5px] font-[600] text-[#94A3B8]">{s.createdAt ? new Date(s.createdAt).toLocaleDateString('pt-PT') : ''}</span>
            </div>
            <p className="text-[12.5px] font-[700] text-[#0F172A] leading-snug mt-1">{s.title}</p>
            {!!s.detail && <p className="text-[12px] font-[500] text-[#64748B] leading-relaxed mt-0.5 line-clamp-2">{s.detail}</p>}
          </div>
        );
      })}
    </div>
  );
}

function Folha({ no, bridge, onFechar, onReportProblem }: {
  no: NoAjuda; bridge: BotBridge; onFechar: () => void; onReportProblem?: () => void;
}) {
  const [estado, setEstado] = useState<string | null>(null);
  const [sugestao, setSugestao] = useState('');
  const [enviada, setEnviada] = useState<'cloud' | 'local' | null>(null);
  const [problema, setProblema] = useState('');
  const [problemaEnviado, setProblemaEnviado] = useState<'cloud' | 'local' | null>(null);
  const [anexos, setAnexos] = useState<AnexoSuggestion[]>([]);
  const [anexoErro, setAnexoErro] = useState<string | null>(null);
  const ficheiroRef = useRef<HTMLInputElement | null>(null);

  const escolherFicheiros = async (files: FileList | null) => {
    if (!files?.length) return;
    setAnexoErro(null);
    let lista = [...anexos];
    for (const file of Array.from(files)) {
      if (lista.length >= 3) { setAnexoErro('Máximo 3 anexos.'); break; }
      try {
        let anexo: AnexoSuggestion;
        if (file.type.startsWith('image/')) {
          const erro = validarFicheiroImagem(file);
          if (erro) throw new Error(erro);
          const comp = await comprimirImagem(file);
          let bin = '';
          for (let i = 0; i < comp.bytes.length; i += 0x8000) bin += String.fromCharCode(...comp.bytes.subarray(i, i + 0x8000));
          anexo = { nome: file.name, tipo: comp.mime, tamanho: comp.bytes.length, dataUrl: `data:${comp.mime};base64,${btoa(bin)}` };
        } else if (file.type === 'application/pdf') {
          if (file.size > 450_000) throw new Error(`“${file.name}” é demasiado grande para anexo (máx. ~450 KB).`);
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result));
            r.onerror = () => reject(new Error('Não consegui ler o ficheiro.'));
            r.readAsDataURL(file);
          });
          anexo = { nome: file.name, tipo: file.type, tamanho: file.size, dataUrl };
        } else {
          throw new Error(`“${file.name}”: só imagens ou PDF.`);
        }
        const total = lista.reduce((s, a) => s + a.dataUrl.length, 0);
        if (total + anexo.dataUrl.length > 800_000) { setAnexoErro('Conjunto de anexos demasiado grande. Tira um ou reduz o tamanho.'); continue; }
        lista = [...lista, anexo];
      } catch (e) {
        setAnexoErro(e instanceof Error ? e.message : 'Não consegui anexar o ficheiro.');
      }
    }
    setAnexos(lista);
  };

  const blocoAnexos = (
    <div className="flex flex-col gap-1.5">
      <input
        ref={ficheiroRef}
        type="file"
        accept="image/*,application/pdf"
        multiple
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => { void escolherFicheiros(e.target.files); e.target.value = ''; }}
      />
      {anexos.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {anexos.map((a, i) => (
            <span key={`${a.nome}-${i}`} className="inline-flex items-center gap-1.5 pl-2.5 pr-1 py-1 rounded-full bg-slate-100 border border-slate-200 text-[11.5px] font-[600] text-[#334155] max-w-full">
              <Paperclip className="w-3 h-3 shrink-0" /> <span className="truncate max-w-[180px]">{a.nome}</span>
              <button type="button" aria-label={`Remover ${a.nome}`} onClick={() => setAnexos((prev) => prev.filter((_, j) => j !== i))} className="p-0.5 rounded-full hover:bg-slate-200 text-slate-500">
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 flex-wrap">
        <button
          type="button"
          onClick={() => ficheiroRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[9px] text-[11.5px] font-[700] bg-white border border-slate-300 text-[#334155] hover:bg-slate-50 active:scale-[0.97] transition-all"
        >
          <Paperclip className="w-3.5 h-3.5" strokeWidth={2.4} /> Anexar print/PDF
        </button>
        <span className="text-[10.5px] text-[#94A3B8]">imagem ou PDF · máx. 3</span>
      </div>
      {anexoErro && <p className="text-[11.5px] font-[600] text-red-600" role="alert">{anexoErro}</p>}
    </div>
  );
  const [pediuProblema, setPediuProblema] = useState<boolean>(() => {
    try { return !!sessionStorage.getItem(PEDIU_PROBLEMA_KEY); } catch { return false; }
  });
  const docs = no.docs ? (bridge.listDownloadableDocs?.() ?? []) : [];

  const verNoEcra = () => {
    if (!no.destino) return;
    const { view, guia } = no.destino;
    onFechar();
    // Deixa o painel fechar e a vista montar antes de arrancar o tour.
    window.setTimeout(() => {
      bridge.navigate(view);
      if (guia) window.setTimeout(() => bridge.startTour?.(guia), 350);
    }, 120);
  };

  const abrirSaft = () => {
    const res = bridge.openSaftUpload?.(no.saft ?? 'novo');
    if (res && !res.ok) {
      setEstado(res.reason === 'sem-cliente'
        ? 'Escolha primeiro um cliente na Lista de Empresas e tente outra vez.'
        : 'Não consegui abrir o seletor de ficheiro. Tente outra vez.');
    }
  };

  const descarregar = async (id: string, label: string) => {
    setEstado('A preparar…');
    const res = await bridge.downloadDoc?.(id);
    setEstado(res?.ok
      ? `Descarregado: ${res.label ?? label}`
      : res?.reason === 'sem-permissao'
        ? 'O teu perfil não tem permissão para descarregar documentos.'
        : 'Não consegui gerar esse documento.');
  };

  const enviarProblema = async () => {
    const texto = problema.trim();
    if (!texto && !anexos.length) return;
    let contexto = '';
    try { contexto = bridge.getContext?.() ?? ''; } catch { /* contexto opcional */ }
    const res = await registerTicketReport({
      detail: texto || 'Problema reportado com anexo(s) pelo utilizador.',
      autor: bridge.currentUser,
      vista: bridge.currentView,
      contexto,
      anexos: anexos.length ? anexos : undefined,
    });
    setProblema('');
    setAnexos([]);
    setProblemaEnviado(res.cloud ? 'cloud' : 'local');
  };

  const pedirReporte = () => {
    try { sessionStorage.setItem(PEDIU_PROBLEMA_KEY, '1'); } catch { /* noop */ }
    setPediuProblema(true);
    onReportProblem?.();
  };

  const enviarSugestao = async () => {
    const texto = sugestao.trim();
    if (!texto && !anexos.length) return;
    const res = await registerSuggestion({
      title: (texto || 'Sugestão com anexo(s)').slice(0, 90),
      detail: texto || 'Sugestão enviada com anexo(s) pelo utilizador.',
      area: 'assistente',
      autor: bridge.currentUser,
      vista: bridge.currentView,
      anexos: anexos.length ? anexos : undefined,
    });
    setSugestao('');
    setAnexos([]);
    setEnviada(res.cloud ? 'cloud' : 'local');
  };

  return (
    <div className="flex flex-col gap-2">
      {no.id === 'meus-pedidos' && <ListaMeusPedidos />}
      {no.destino && (
        <button
          type="button"
          onClick={verNoEcra}
          className="inline-flex items-center justify-center gap-2 self-start px-3.5 py-2.5 rounded-[12px] text-[12.5px] font-[800] text-white active:scale-[0.98] transition-all"
          style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
        >
          <PlayCircle className="w-4 h-4" strokeWidth={2.4} /> Ver no ecrã
        </button>
      )}

      {no.saft && (
        <button
          type="button"
          onClick={abrirSaft}
          className="inline-flex items-center gap-2 self-start px-3.5 py-2.5 rounded-[12px] text-[12.5px] font-[800] bg-white border border-[var(--accent)]/40 text-[var(--accent)] hover:bg-[var(--accent)]/5 active:scale-[0.98] transition-all"
        >
          <FileUp className="w-4 h-4" strokeWidth={2.4} />
          {no.saft === 'empresa' ? 'Carregar SAF-T neste cliente' : 'Escolher ficheiro SAF-T'}
        </button>
      )}

      {no.docs && (
        <div className="flex flex-wrap gap-1.5">
          {docs.length === 0 && (
            <span className="text-[12px] text-[#64748B]">Selecione primeiro um cliente.</span>
          )}
          {docs.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => { void descarregar(d.id, d.label); }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-[var(--accent)]/30 text-[12px] font-[700] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white active:scale-[0.97] transition-all"
            >
              <Download className="w-3.5 h-3.5" strokeWidth={2.4} /> {d.label}
            </button>
          ))}
        </div>
      )}

      {no.sugestao && (
        enviada ? (
          <p className="flex items-center gap-1.5 text-[12px] font-[700] text-emerald-600">
            <Check className="w-4 h-4" strokeWidth={3} />
            {enviada === 'cloud'
              ? 'Obrigado — a sugestão foi enviada. Vê o estado dela em Problemas e dúvidas → “Os meus pedidos”.'
              : 'Guardada neste dispositivo. Vai seguir assim que houver ligação.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label htmlFor="ajuda-sugestao" className="text-[11.5px] font-[700] text-[#64748B]">
              A sua sugestão
            </label>
            <textarea
              id="ajuda-sugestao"
              value={sugestao}
              onChange={(e) => setSugestao(e.target.value)}
              rows={3}
              maxLength={800}
              placeholder="Ex.: queria exportar o mapa RH para Excel…"
              className="resize-none px-3 py-2.5 rounded-[10px] bg-white border border-slate-200 text-[13px] font-[500] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15 transition-all"
              style={{ fontSize: 16 }}
            />
            {blocoAnexos}
            <button
              type="button"
              onClick={() => { void enviarSugestao(); }}
              disabled={!sugestao.trim() && !anexos.length}
              className="self-start px-3.5 py-2 rounded-[10px] text-[12.5px] font-[800] text-white disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-all"
              style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
            >
              Enviar sugestão
            </button>
          </div>
        )
      )}

      {no.problema && (
        problemaEnviado ? (
          <p className="flex items-center gap-1.5 text-[12px] font-[700] text-emerald-600">
            <Check className="w-4 h-4" strokeWidth={3} />
            {problemaEnviado === 'cloud'
              ? 'Obrigado — o problema foi registado e vai ser analisado. Vê o estado em Problemas e dúvidas → “Os meus pedidos”.'
              : 'Guardado neste dispositivo. Vai seguir assim que houver ligação.'}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <label htmlFor="ajuda-problema" className="text-[11.5px] font-[700] text-[#64748B]">
              O que aconteceu?
            </label>
            <textarea
              id="ajuda-problema"
              value={problema}
              onChange={(e) => setProblema(e.target.value)}
              rows={4}
              maxLength={1500}
              placeholder="Ex.: estava no Mapa RH, cliquei em Salários de março e a página ficou em branco…"
              className="resize-none px-3 py-2.5 rounded-[10px] bg-white border border-slate-200 text-[13px] font-[500] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/15 transition-all"
              style={{ fontSize: 16 }}
            />
            {blocoAnexos}
            <button
              type="button"
              onClick={() => { void enviarProblema(); }}
              disabled={!problema.trim() && !anexos.length}
              className="self-start inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] text-[12.5px] font-[800] text-white disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.98] transition-all"
              style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
            >
              <Bug className="w-3.5 h-3.5" strokeWidth={2.6} /> Enviar relatório
            </button>
          </div>
        )
      )}

      {!no.problema && !no.sugestao && !pediuProblema && onReportProblem && (
        <div className="flex items-center gap-2 pt-1">
          <p className="text-[11.5px] font-[600] text-[#64748B] leading-snug">
            Não resolveu? Se encontrou um problema, pode reportá-lo aqui.
          </p>
          <button
            type="button"
            onClick={pedirReporte}
            className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9px] text-[11.5px] font-[800] bg-white border border-red-200 text-red-600 hover:bg-red-50 active:scale-[0.97] transition-all"
          >
            <Bug className="w-3.5 h-3.5" strokeWidth={2.6} /> Reportar
          </button>
        </div>
      )}

      {estado && <p className="text-[11.5px] font-[600] text-[#64748B]" role="status">{estado}</p>}
    </div>
  );
}

export default function AIContabilista({ ref, bridge, liftBottom = false }: {
  ref?: React.Ref<BotApi>;
  bridge: BotBridge;
  liftBottom?: boolean;
  view: string;
  viewTitle?: string;
}) {
  const { user, employeeProfile, accountEmail } = useAuth();
  const personName = employeeProfile?.nome || user?.displayName || accountEmail || user?.email || 'Utilizador';
  const personInitials = personName
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'U';

  const [open, setOpen] = useState(false);
  const scrollHidden = useHideOnScroll();
  const [caminho, setCaminho] = useState<Passo[]>([{ noId: NO_RAIZ }]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const opcoesRef = useRef<HTMLDivElement>(null);

  const noAtual = ARVORE[caminho[caminho.length - 1]?.noId ?? NO_RAIZ] ?? ARVORE[NO_RAIZ];
  const naRaiz = caminho.length <= 1;

  // Abre sozinho uma vez por sessão (pedido: a primeira interação é o chat a perguntar).
  useEffect(() => {
    try {
      if (!sessionStorage.getItem(ABRIU_KEY)) {
        sessionStorage.setItem(ABRIU_KEY, '1');
        setOpen(true);
      }
    } catch { /* modo privado — fica fechado */ }
  }, []);

  // Reports guardados localmente (offline/falha) seguem assim que possível:
  // ao montar e sempre que a ligação voltar.
  useEffect(() => {
    void flushLocalQueue().catch(() => 0);
    const onOnline = () => { void flushLocalQueue().catch(() => 0); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    // Foco na primeira opção: teclado não fica preso no vazio.
    const t = window.setTimeout(() => {
      opcoesRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }, 80);
    return () => window.clearTimeout(t);
  }, [open, caminho]);

  const escolher = useCallback((rotulo: string, proximo: string) => {
    setCaminho((c) => [...c, { noId: proximo, escolha: rotulo }]);
  }, []);

  const voltar = () => setCaminho((c) => (c.length > 1 ? c.slice(0, -1) : c));
  const inicio = () => setCaminho([{ noId: NO_RAIZ }]);

  const notifyTourEnd = useCallback((_v: string) => { /* silencioso */ }, []);
  useImperativeHandle(ref, () => ({ notifyTourEnd }), [notifyTourEnd]);

  const fechar = () => setOpen(false);

  // Primeira visita de sempre (localStorage): cartão de boas-vindas com o
  // tutorial da página atual — os tutoriais existiam mas ninguém os descobria.
  const [primeiraVez, setPrimeiraVez] = useState<boolean>(() => {
    try { return !localStorage.getItem('estudo360:ajuda:visitou'); } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem('estudo360:ajuda:visitou', '1'); } catch { /* noop */ }
  }, []);

  // ── Prompt periódico com som ──
  const [checkin, setCheckin] = useState(false);
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const openRef = useRef(open);
  openRef.current = open;
  const proximoCheckinRef = useRef(Number.POSITIVE_INFINITY);
  const interagiuRef = useRef(false);

  useEffect(() => {
    let estado: { snoozeUntil?: number; optOut?: boolean } = {};
    try { estado = JSON.parse(localStorage.getItem(CHECKIN_KEY) || '{}') as typeof estado; } catch { /* sem estado */ }
    if (estado.optOut) return;
    proximoCheckinRef.current = Math.max(Date.now() + CHECKIN_FIRST_MS, estado.snoozeUntil ?? 0);
    const marcarInteracao = () => { interagiuRef.current = true; desbloquearAudio(); };
    window.addEventListener('pointerdown', marcarInteracao, { once: true });
    window.addEventListener('keydown', marcarInteracao, { once: true });
    const timer = window.setInterval(() => {
      if (document.hidden || !interagiuRef.current) return;
      if (Date.now() < proximoCheckinRef.current) return;
      // Painel aberto ou tour a correr: adia 1 min, não interrompe.
      if (openRef.current || bridgeRef.current.tourActive?.()) {
        proximoCheckinRef.current = Date.now() + 60_000;
        return;
      }
      let conta = 0;
      try { conta = Number(sessionStorage.getItem(CHECKIN_SESSAO_KEY) || 0); } catch { /* modo privado */ }
      if (conta >= CHECKIN_MAX_SESSAO) { window.clearInterval(timer); return; }
      try { sessionStorage.setItem(CHECKIN_SESSAO_KEY, String(conta + 1)); } catch { /* noop */ }
      proximoCheckinRef.current = Date.now() + CHECKIN_INTERVAL_MS;
      setCheckin(true);
      tocarAlertaSonoro();
    }, 5000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', marcarInteracao);
      window.removeEventListener('keydown', marcarInteracao);
    };
  }, []);

  const adiarCheckin = (ms: number = CHECKIN_SNOOZE_MS) => {
    setCheckin(false);
    const ate = Date.now() + ms;
    proximoCheckinRef.current = ate;
    try {
      const est = JSON.parse(localStorage.getItem(CHECKIN_KEY) || '{}') as Record<string, unknown>;
      localStorage.setItem(CHECKIN_KEY, JSON.stringify({ ...est, snoozeUntil: ate }));
    } catch { /* noop */ }
  };

  const nuncaPerguntarMais = () => {
    setCheckin(false);
    proximoCheckinRef.current = Number.POSITIVE_INFINITY;
    try { localStorage.setItem(CHECKIN_KEY, JSON.stringify({ optOut: true })); } catch { /* noop */ }
  };

  const abrirComFeedback = (rotulo: string, proximo: string) => {
    adiarCheckin(CHECKIN_ACAO_MS);
    setOpen(true);
    escolher(rotulo, proximo);
  };

  const guiaAtual: Guia | undefined = bridge.currentGuide
    ? (GUIAS as Record<string, Guia | undefined>)[bridge.currentGuide]
    : undefined;

  const verTutorialAtual = () => {
    adiarCheckin(CHECKIN_ACAO_MS);
    if (bridge.currentGuide) bridge.startTour?.(bridge.currentGuide as ViewKey);
  };

  return (
    <>
      {/* Botão flutuante */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir o AI Contabilista"
          aria-hidden={scrollHidden}
          tabIndex={scrollHidden ? -1 : 0}
          className={`no-print fixed z-[90] right-5 lg:right-6 flex items-center gap-2.5 justify-center w-11 h-11 lg:w-auto lg:h-auto lg:py-3 lg:pl-3.5 lg:pr-4 py-0 rounded-full text-white font-[800] text-[14px] active:scale-[0.97] transition-all duration-200 ${liftBottom ? 'bottom-40 lg:bottom-24' : 'bottom-5 lg:bottom-6'} ${scrollHidden ? 'opacity-0 translate-y-3 pointer-events-none' : ''}`}
          style={{
            background: 'linear-gradient(135deg, var(--accent) 0%, #00C2FF 100%)',
            boxShadow: '0 8px 28px -8px rgba(6,119,255,0.65), 0 0 0 1px rgba(6,119,255,0.25)',
          }}
        >
          <span className="relative flex items-center justify-center w-8 h-8 rounded-full bg-white/20">
            <span className="text-[10px] font-[900] tracking-[0.3px]" aria-hidden>{personInitials}</span>
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#00FFA3] border-2 border-[var(--accent)]" />
          </span>
          <span className="hidden lg:inline">AI Contabilista</span>
        </button>
      )}

      {/* Painel */}
      {open && (
        <div className={`no-print fixed inset-0 z-[95] sm:inset-auto ${liftBottom ? 'sm:bottom-24' : 'sm:bottom-6'} sm:right-6 flex items-end sm:items-stretch justify-center sm:justify-end`}>
          <button
            type="button"
            aria-label="Fechar"
            onClick={fechar}
            className="sm:hidden absolute inset-0 bg-black/40 backdrop-blur-[2px]"
          />

          <div
            role="dialog"
            aria-label="Assistente do Estudo 360"
            className={`relative w-full sm:w-[400px] h-[88vh] sm:h-[640px] ${liftBottom ? 'sm:max-h-[calc(100vh-9rem)]' : 'sm:max-h-[calc(100vh-3rem)]'} bg-white rounded-t-[24px] sm:rounded-[24px] shadow-2xl flex flex-col overflow-hidden border border-slate-200`}
            style={{ boxShadow: '0 24px 60px -12px rgba(11,29,45,0.45)' }}
          >
            {/* Header */}
            <div className="shrink-0 px-4 py-3 flex items-center gap-3 text-white"
              style={{ background: 'linear-gradient(135deg, #0B1D2D 0%, var(--accent) 100%)' }}>
              <span className="relative flex items-center justify-center w-9 h-9 rounded-full bg-white/15 shrink-0">
                <span className="text-[11px] font-[900] tracking-[0.3px]" aria-hidden>{personInitials}</span>
                <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#00FFA3] border-2 border-[#0B1D2D]" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-[800] leading-tight">AI Contabilista</div>
                <div className="text-[11px] font-[600] text-white/70 leading-tight">Assistente do Estudo 360 · guia passo a passo</div>
              </div>
              {!naRaiz && (
                <button type="button" onClick={inicio} aria-label="Voltar ao início"
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors">
                  <Trash2 className="w-4 h-4" strokeWidth={2.2} />
                </button>
              )}
              <button type="button" onClick={fechar} aria-label="Fechar"
                className="w-8 h-8 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 transition-colors">
                <X className="w-4 h-4" strokeWidth={2.4} />
              </button>
            </div>

            {/* Conversa */}
            <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-3 bg-[#F5F7FA]">
              {primeiraVez && (
                <div className="relative rounded-[16px] border border-[var(--accent)]/40 bg-white p-3.5 pr-10 shadow-sm">
                  <button
                    type="button"
                    aria-label="Fechar boas-vindas"
                    onClick={() => setPrimeiraVez(false)}
                    className="absolute top-2 right-2 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    <X className="w-4 h-4" strokeWidth={2.4} />
                  </button>
                  <p className="text-[13.5px] font-[800] text-[#0F172A] leading-snug">Bem-vindo ao Estudo 360</p>
                  <p className="text-[12px] font-[500] text-[#64748B] leading-relaxed mt-0.5">
                    Primeira vez aqui? Vê o tutorial desta página passo a passo{guiaAtual ? ` (${guiaAtual.titulo})` : ''} — ou escolhe uma opção em baixo.
                  </p>
                  {guiaAtual && bridge.currentGuide && (
                    <button
                      type="button"
                      onClick={() => { setPrimeiraVez(false); verTutorialAtual(); }}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[9px] text-[12px] font-[800] text-white active:scale-[0.97] transition-all"
                      style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
                    >
                      <PlayCircle className="w-3.5 h-3.5" strokeWidth={2.6} /> Ver tutorial desta página
                    </button>
                  )}
                </div>
              )}
              {caminho.map((p, i) => {
                const no = ARVORE[p.noId];
                if (!no) return null;
                const ultimo = i === caminho.length - 1;
                return (
                  <div key={i} className="space-y-2">
                    {p.escolha && (
                      <div className="flex justify-end">
                        <div
                          className="max-w-[85%] rounded-[16px] rounded-br-[5px] px-3.5 py-2.5 text-[13px] font-[600] leading-snug text-white"
                          style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
                        >
                          {p.escolha}
                        </div>
                      </div>
                    )}
                    <div className="flex justify-start">
                      <div className="max-w-[88%] rounded-[16px] rounded-bl-[5px] px-3.5 py-2.5 text-[13.5px] font-[500] leading-relaxed text-[#0F172A] bg-white border border-slate-200">
                        {no.texto}
                      </div>
                    </div>

                    {ultimo && no.opcoes && (
                      <div ref={opcoesRef} className="flex flex-col gap-1.5 pt-0.5" role="group" aria-label="Escolha uma opção">
                        {no.opcoes.map((o) => (
                          <button
                            key={o.proximo}
                            type="button"
                            onClick={() => escolher(o.rotulo, o.proximo)}
                            className="text-left px-3.5 py-2.5 rounded-[12px] bg-white border border-slate-200 text-[13px] font-[700] text-[#0F172A] hover:border-[var(--accent)] hover:text-[var(--accent)] hover:bg-[var(--accent)]/[0.04] active:scale-[0.99] transition-all"
                          >
                            {o.rotulo}
                          </button>
                        ))}
                      </div>
                    )}

                    {ultimo && !no.opcoes && (
                      <div className="pl-0.5">
                        <Folha no={no} bridge={bridge} onFechar={fechar}
                          onReportProblem={() => escolher('Reportar um problema', 'problema')} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Navegação — sem caixa de texto: o caminho faz-se por escolhas */}
            <div className="shrink-0 border-t border-slate-200 bg-white px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={voltar}
                  disabled={naRaiz}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] text-[12.5px] font-[800] text-[#334155] bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={2.6} /> Voltar
                </button>
                <button
                  type="button"
                  onClick={inicio}
                  disabled={naRaiz}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-[10px] text-[12.5px] font-[700] text-[#64748B] hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Home className="w-3.5 h-3.5" strokeWidth={2.4} /> Início
                </button>
                <button
                  type="button"
                  onClick={() => escolher('Reportar um problema', 'problema')}
                  disabled={noAtual.id === 'problema'}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-red-600 bg-white border border-red-200 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Bug className="w-3.5 h-3.5" strokeWidth={2.6} /> <span className="hidden sm:inline">Reportar problema</span><span className="sm:hidden">Problema</span>
                </button>
                <button
                  type="button"
                  onClick={() => escolher('Sugerir uma melhoria', 'prob-sugerir')}
                  disabled={noAtual.id === 'prob-sugerir'}
                  className="inline-flex items-center gap-1 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-[var(--accent)] bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Lightbulb className="w-3.5 h-3.5" strokeWidth={2.6} /> <span className="hidden sm:inline">Sugerir melhoria</span><span className="sm:hidden">Sugestão</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5 mt-1.5 px-1">
                <Lightbulb className="w-3 h-3 text-[#94A3B8]" strokeWidth={2.2} />
                <p className="text-[10.5px] font-[500] text-[#94A3B8] leading-tight">
                  Guias da ferramenta — não substitui o contabilista.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Prompt periódico de feedback (com som) — persistente mas com saída */}
      {checkin && !open && (
        <div
          role="alertdialog"
          aria-label="Está tudo a correr bem?"
          className="no-print fixed z-[92] left-4 right-4 sm:right-auto sm:left-6 sm:w-[360px] bottom-24 lg:bottom-20 max-h-[calc(100dvh-108px)] overflow-y-auto bg-white rounded-[18px] border border-slate-200 shadow-[0_18px_50px_-12px_rgba(11,29,45,0.35)] p-4"
        >
          <button
            type="button"
            aria-label="Fechar e perguntar mais tarde"
            onClick={() => adiarCheckin()}
            className="absolute top-2.5 right-2.5 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={2.4} />
          </button>
          <p className="text-[14px] font-[800] text-[#0F172A] leading-snug pr-6">Está tudo a correr bem?</p>
          <p className="text-[12px] font-[500] text-[#64748B] leading-relaxed mt-1">
            Conte-nos o que melhorar, reporte um problema — ou veja o tutorial desta página.
          </p>
          <div className="grid grid-cols-2 gap-1.5 mt-3">
            <button
              type="button"
              onClick={() => abrirComFeedback('Sugerir uma melhoria', 'prob-sugerir')}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-white active:scale-[0.97] transition-all"
              style={{ background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)' }}
            >
              <Lightbulb className="w-3.5 h-3.5" strokeWidth={2.6} /> Sugerir melhoria
            </button>
            <button
              type="button"
              onClick={() => abrirComFeedback('Reportar um problema', 'problema')}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-red-600 bg-white border border-red-200 hover:bg-red-50 active:scale-[0.97] transition-all"
            >
              <Bug className="w-3.5 h-3.5" strokeWidth={2.6} /> Reportar problema
            </button>
            {guiaAtual && bridge.currentGuide && (
              <button
                type="button"
                onClick={verTutorialAtual}
                className="col-span-2 inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-[#334155] bg-[#F1F5F9] hover:bg-[#E2E8F0] active:scale-[0.98] transition-all"
              >
                <PlayCircle className="w-3.5 h-3.5" strokeWidth={2.6} /> Tutorial desta página: {guiaAtual.titulo}
              </button>
            )}
            <button
              type="button"
              onClick={() => adiarCheckin()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 active:scale-[0.97] transition-all"
            >
              <Check className="w-3.5 h-3.5" strokeWidth={2.6} /> Sim, tudo bem
            </button>
            <button
              type="button"
              onClick={() => adiarCheckin()}
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-[10px] text-[12px] font-[800] text-[#334155] bg-white border border-slate-200 hover:bg-slate-50 active:scale-[0.97] transition-all"
            >
              Agora não
            </button>
          </div>
          <button
            type="button"
            onClick={nuncaPerguntarMais}
            className="mt-2.5 text-[10.5px] font-[600] text-[#94A3B8] underline underline-offset-2 hover:text-[#64748B] transition-colors"
          >
            Não perguntar mais
          </button>
        </div>
      )}
    </>
  );
}
