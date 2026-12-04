import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Plus, Building2, FileUp, Trash2, ChevronDown, Search, FileText, Pencil, X, Download,
  History, RotateCcw,
  Calculator, Car, Ticket, User, BarChart2, Home, Building, Banknote, Receipt, TrendingUp,
  LayoutDashboard, UserCircle,
  Files, Loader2, CheckCircle, AlertTriangle, Layers, Info,
} from 'lucide-react';
import {
  listEmpresas, listSimulacoes, deleteSimulacao,
  type EmpresaRecord, type SimulationRecord,
} from './lib/empresas';
import { gruposDuplicadas, resumoFusao } from './lib/empresasDedupe';
import { limparDuplicadas } from './lib/dedupeAcao';
import { SIM_LABELS, type SimView } from './lib/simSummary';
import { cn } from './lib/utils';
import TOCOnlineImport from './components/TOCOnlineImport';
import { consumeTocOpen, type TocCustomerDraft } from './lib/toconline';
import type { SaftLoteResumo } from './lib/saftLote';

type NavOpts = { openPackage?: boolean; toggleFlow?: boolean };

// Ícone por tipo de simulação — usado no histórico dentro do cartão.
const TIPO_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  tax: Calculator, vehicle: Car, ticket: Ticket, selfss: User,
  diagnostico: BarChart2, imoveis: Home, imt: Building, salario: Banknote,
  irs: Receipt, previsa: TrendingUp,
};

const fmtDateHist = (ms: number) =>
  new Intl.DateTimeFormat('pt-PT', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ms));

interface Props {
  /** Seleciona o cliente e abre a vista pedida (Perfil, simulador, histórico…). */
  onNavigate: (empId: string, view: string, opts?: NavOpts) => void;
  /** Seleciona o cliente ativo SEM mudar de vista (clique no cartão). */
  onSelect: (empId: string) => void;
  /** "Inserir à mão": abre um rascunho limpo no modo Novo Cliente (a empresa só
   *  é criada quando o utilizador carrega em "Guardar cliente"). */
  onNovaEmpresaManual: () => void;
  onNovaEmpresaFromSAFT: (file: File) => void;
  onSAFTUpload: (file: File, empId: string) => void;
  onVerSAFT?: (empId: string) => void;
  onDeleteEmpresa: (empId: string) => void;
  /** Restaura uma simulação do histórico deste cliente (seleciona-o primeiro). */
  onRestoreSimulacao: (empId: string, rec: SimulationRecord) => void;
  /** Avisa o App que o histórico mudou (propagar ao Firestore). */
  onHistoricoChanged: () => void;
  /** Importa rascunhos vindos do TOConline; devolve quantos criou. */
  onImportTOCOnline?: (drafts: TocCustomerDraft[]) => number;
  /** Importa um lote de SAF-Ts (um ficheiro → uma empresa). Devolve o resumo. */
  onImportSAFTLote?: (files: File[], onProgress?: (feitos: number, total: number) => void) => Promise<SaftLoteResumo>;
  refreshKey?: number;
  /** Cliente ativo — cartão fica destacado. */
  currentEmpresaId?: string | null;
  /** O cargo atual pode apagar clientes. Falso esconde o botão Eliminar. */
  canDelete?: boolean;
  /** Chamado depois de fundir duplicadas (App re-sincroniza e revalida o cliente ativo). */
  onAfterMerge?: () => void;
}

export default function EmpresasList({ onNavigate, onSelect, onNovaEmpresaManual, onNovaEmpresaFromSAFT, onSAFTUpload, onVerSAFT, onDeleteEmpresa, onRestoreSimulacao, onHistoricoChanged, onImportTOCOnline, onImportSAFTLote, refreshKey, currentEmpresaId, canDelete = false, onAfterMerge }: Props) {
  const [empresas, setEmpresas] = useState<EmpresaRecord[]>(() => listEmpresas());
  const [query, setQuery] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<EmpresaRecord | null>(null);
  const [showNovaModal, setShowNovaModal] = useState(false);
  const [showTOC, setShowTOC] = useState(false);
  // Abre o modal do TOConline: (a) se o callback OAuth já deixou a flag, ou
  // (b) quando o callback terminar DEPOIS deste componente montar (evento).
  // Sem o evento havia corrida: a lista montava antes do fetch acabar e o
  // modal nunca abria — o utilizador via só a lista sem nada acontecer.
  useEffect(() => {
    if (consumeTocOpen()) setShowTOC(true);
    const onOpen = () => { consumeTocOpen(); setShowTOC(true); };
    window.addEventListener('estudo360:toc-open', onOpen);
    return () => window.removeEventListener('estudo360:toc-open', onOpen);
  }, []);
  // Acordeão: um cartão expandido de cada vez. Inicia sempre FECHADO.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const novaSaftInputRef = useRef<HTMLInputElement>(null);
  const loteSaftInputRef = useRef<HTMLInputElement>(null);
  // Progresso/resultado do "Importar lote de SAF-Ts" — null quando fechado.
  const [lote, setLote] = useState<{ fase: 'correr' | 'fim'; feitos: number; total: number; resumo?: SaftLoteResumo } | null>(null);

  useEffect(() => {
    setEmpresas(listEmpresas());
  }, [refreshKey]);

  // Close modal with Escape
  useEffect(() => {
    if (!showNovaModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNovaModal(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showNovaModal]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = [...empresas].sort((a, b) => b.updatedAt - a.updatedAt);
    if (!q) return sorted;
    return sorted.filter(e =>
      e.nome.toLowerCase().includes(q) || e.nif.includes(q)
    );
  }, [empresas, query]);

  const startNova = () => setShowNovaModal(true);

  // ── Duplicadas (mesmo NIF em registos separados) ──────────────────────────
  const duplicadas = useMemo(() => gruposDuplicadas(empresas), [empresas]);
  const totalApagar = duplicadas.reduce((s, g) => s + g.empresas.length - 1, 0);
  // Enquanto não fundir, a lista mostra só um cartão por cliente (o mais
  // recente, que é o escolhido por omissão no diálogo). Os restantes continuam
  // no diálogo "Empresas duplicadas" para revisão.
  const idsOcultosDup = useMemo(() => {
    const ocultos = new Set<string>();
    for (const g of duplicadas) {
      const manter = [...g.empresas].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      for (const e of g.empresas) if (e.id !== manter.id) ocultos.add(e.id);
    }
    return ocultos;
  }, [duplicadas]);
  const filteredVisiveis = useMemo(
    () => filtered.filter((e) => !idsOcultosDup.has(e.id)),
    [filtered, idsOcultosDup],
  );
  const [showDup, setShowDup] = useState(false);
  const [escolhasDup, setEscolhasDup] = useState<Record<string, string>>({});
  const [aLimparDup, setALimparDup] = useState(false);
  const [erroDup, setErroDup] = useState<string | null>(null);
  const [sucessoDup, setSucessoDup] = useState<string | null>(null);

  const abrirDuplicadas = () => {
    const inicial: Record<string, string> = {};
    for (const g of duplicadas) {
      // Por omissão fica a mais recente — a mesma que a sincronização elegia.
      inicial[g.chave] = [...g.empresas].sort((a, b) => b.updatedAt - a.updatedAt)[0].id;
    }
    setEscolhasDup(inicial);
    setErroDup(null);
    setShowDup(true);
  };

  const aplicarDuplicadas = async () => {
    if (aLimparDup) return;
    setALimparDup(true);
    setErroDup(null);
    try {
      const r = await limparDuplicadas(escolhasDup);
      setEmpresas(listEmpresas());
      setShowDup(false);
      setSucessoDup(
        `Limpeza feita: ${r.apagadas} ${r.apagadas === 1 ? 'registo duplicado removido' : 'registos duplicados removidos'}`
        + (r.fichasReapontadas ? ` · ${r.fichasReapontadas} ficha(s) do gabinete reapontada(s)` : '')
        + (r.registosMovidos ? ` · ${r.registosMovidos} registo(s) movido(s)` : '')
        + '.',
      );
      onAfterMerge?.();
    } catch {
      setErroDup('Não consegui concluir a limpeza. Podes repetir em segurança — a fusão não duplica dados.');
    } finally {
      setALimparDup(false);
    }
  };

  useEffect(() => {
    if (!showDup) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !aLimparDup) setShowDup(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showDup, aLimparDup]);

  const handleNovaManual = () => {
    // Não cria a empresa já — abre o rascunho no modo Novo Cliente. A empresa
    // entra na lista só quando o utilizador carregar em "Guardar cliente".
    setShowNovaModal(false);
    onNovaEmpresaManual();
  };

  const handleNovaFromSAFT = (file: File) => {
    setShowNovaModal(false);
    onNovaEmpresaFromSAFT(file);
  };

  const handleImportLote = (files: File[]) => {
    if (!onImportSAFTLote || files.length === 0) return;
    setShowNovaModal(false);
    setLote({ fase: 'correr', feitos: 0, total: files.length });
    void onImportSAFTLote(files, (feitos, total) => setLote(l => (l ? { ...l, feitos, total } : l)))
      .then(resumo => {
        setEmpresas(listEmpresas());
        setLote({ fase: 'fim', feitos: files.length, total: files.length, resumo });
      })
      .catch(err => {
        setEmpresas(listEmpresas());
        setLote({
          fase: 'fim', feitos: files.length, total: files.length,
          resumo: {
            criadas: [], repetidas: [],
            erros: files.map(f => ({ fileName: f.name, erro: err instanceof Error ? err.message : 'Falha inesperada na importação.' })),
          },
        });
      });
  };

  const handleDelete = (emp: EmpresaRecord) => {
    // Delega no App: remove localmente E propaga a eliminação ao Firestore
    // (autoritativo). Sem isto, o merge de arranque ressuscitava a empresa.
    onDeleteEmpresa(emp.id);
    setEmpresas(listEmpresas());
    setConfirmDelete(null);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className="min-h-full bg-[#F5F7FA] px-6 sm:px-10 py-8"
    >
      <div className="max-w-5xl mx-auto">

        <header className="flex flex-col gap-1 mb-6">
          <p className="text-[10px] font-[800] uppercase tracking-[2.5px] text-[#6B7280]">CRM · Carteira</p>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h1 className="text-[34px] sm:text-[40px] font-[800] text-[#0B1D2D] tracking-[-1px] leading-none">
              Lista de Empresas
            </h1>
            <div className="flex gap-2">
              {onImportTOCOnline && (
                <button
                  type="button"
                  onClick={() => setShowTOC(true)}
                  className="inline-flex items-center gap-2 bg-white border border-[#E2E8F0] text-[#0B1D2D] px-4 py-2.5 rounded-[10px] text-[13px] font-[700] hover:bg-zinc-50 active:scale-[0.98] transition-all"
                >
                  <Download className="w-4 h-4" /> Importar TOConline
                </button>
              )}
              <button
                type="button"
                onClick={startNova}
                className="inline-flex items-center gap-2 bg-[var(--accent)] text-white px-4 py-2.5 rounded-[10px] text-[13px] font-[700] hover:bg-[var(--accent-strong)] active:scale-[0.98] transition-all shadow-md shadow-[var(--accent)]/25"
              >
                <Plus className="w-4 h-4" /> Novo cliente
              </button>
            </div>
          </div>
          <p className="text-[13px] text-[#6B7280] font-[500] mt-1 max-w-xl">
            A sua carteira de clientes. Cada empresa tem perfil próprio, SAF-T associado
            e histórico de simulações — tudo sincronizado na nuvem, acessível em qualquer computador.
          </p>
        </header>

        {/* Limpeza de duplicadas — só aparece quando existem */}
        {sucessoDup && (
          <div role="status" className="mb-4 flex items-start gap-3 rounded-[14px] border border-emerald-200 bg-emerald-50 px-4 py-3">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <p className="text-[12.5px] font-[600] text-emerald-900 flex-1 leading-snug">{sucessoDup}</p>
            <button
              type="button"
              onClick={() => setSucessoDup(null)}
              aria-label="Fechar aviso"
              className="w-6 h-6 -mt-0.5 -mr-1 rounded-full flex items-center justify-center text-emerald-700 hover:bg-emerald-100 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {duplicadas.length > 0 && (
          <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-[14px] border border-amber-300 bg-amber-50 px-4 py-3">
            <Layers className="w-5 h-5 text-amber-600 shrink-0" />
            <div className="flex-1 min-w-[200px]">
              <p className="text-[13px] font-[800] text-amber-900">
                {duplicadas.reduce((s, g) => s + g.empresas.length, 0)} empresas duplicadas
              </p>
              <p className="text-[12px] font-[500] text-amber-800 leading-snug">
                O mesmo NIF está em registos separados — normalmente de importações repetidas do SAF-T.
              </p>
            </div>
            <button
              type="button"
              onClick={abrirDuplicadas}
              className="inline-flex items-center gap-2 bg-white border border-amber-300 text-amber-900 px-3.5 py-2 rounded-[10px] text-[12.5px] font-[800] hover:bg-amber-100 active:scale-[0.98] transition-all"
            >
              Rever e limpar
            </button>
          </div>
        )}

        {/* Search */}
        <div className="relative mb-5">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Procurar por nome ou NIF…"
            className="w-full pl-10 pr-4 py-3 bg-white border border-[#E5E9F0] rounded-[12px] text-[14px] font-[500] text-[#0B1D2D] placeholder:text-[#94A3B8] focus:border-[var(--accent)] outline-none transition-colors"
          />
        </div>

        {/* Lista */}
        {filteredVisiveis.length === 0 ? (
          <EmptyState onNova={startNova} hasQuery={query.length > 0} />
        ) : (
          <ul className="grid grid-cols-1 gap-3" role="list">
            {filteredVisiveis.map(emp => (
              <EmpresaCard
                key={emp.id}
                emp={emp}
                active={emp.id === currentEmpresaId}
                expanded={emp.id === expandedId}
                onToggle={() => setExpandedId(id => id === emp.id ? null : emp.id)}
                onNavigate={onNavigate}
                onSelect={onSelect}
                onRestore={(rec) => onRestoreSimulacao(emp.id, rec)}
                onHistoricoChanged={onHistoricoChanged}
                refreshKey={refreshKey}
                onUploadSaft={(file) => onSAFTUpload(file, emp.id)}
                onVerSaft={() => onVerSAFT?.(emp.id)}
                onAskDelete={canDelete ? () => { setConfirmDelete(emp); } : undefined}
              />
            ))}
          </ul>
        )}

        <p className="mt-8 text-[11px] text-[#64748B] font-[500]">
          {empresas.length - idsOcultosDup.size} empresa{empresas.length - idsOcultosDup.size === 1 ? '' : 's'} guardada{empresas.length - idsOcultosDup.size === 1 ? '' : 's'} · sincronizado na nuvem
        </p>
      </div>

      {/* Confirmação de eliminação — focus trap + Escape key */}
      {confirmDelete && (
        <DeleteConfirmModal
          name={confirmDelete.nome || 'esta empresa'}
          onConfirm={() => handleDelete(confirmDelete)}
          onCancel={() => setConfirmDelete(null)}
        />
      )}

      {/* Limpar duplicadas: pré-visualizar, escolher o registo que fica, fundir */}
      {showDup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dup-modal-title"
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6"
        >
          <button
            type="button"
            aria-label="Cancelar"
            onClick={() => { if (!aLimparDup) setShowDup(false); }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
          />
          <div className="relative bg-white rounded-[22px] shadow-2xl max-w-2xl w-full overflow-hidden max-h-[90vh] flex flex-col">
            <div className="h-1.5 bg-gradient-to-r from-amber-400 to-amber-600 w-full shrink-0" />
            <div className="p-6 flex flex-col min-h-0">
              <div className="flex items-start justify-between gap-3 mb-1">
                <h2 id="dup-modal-title" className="text-[22px] font-[800] text-[#0B1D2D] leading-tight">
                  Empresas duplicadas
                </h2>
                <button
                  type="button"
                  onClick={() => setShowDup(false)}
                  disabled={aLimparDup}
                  aria-label="Fechar"
                  className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#0B1D2D] hover:bg-[#F1F5F9] transition-colors disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#6B7280] font-[500] leading-relaxed">
                Nenhum dado se perde: o registo que fica herda o SAF-T, o histórico de simulações
                e os dados em falta. As tarefas, obrigações e documentos do gabinete passam para a ficha que fica.
                {duplicadas.some((g) => g.fraco) && (
                  <span className="block mt-1 font-[700] text-amber-700">
                    Há grupos sem NIF, só com o mesmo nome — confirma que são mesmo o mesmo cliente antes de fundir.
                  </span>
                )}
                {duplicadas.some((g) => g.conflitoNif) && (
                  <span className="block mt-1 font-[700] text-amber-700">
                    Há grupos com o mesmo nome mas NIFs diferentes: {[...new Set(duplicadas.filter(g => g.conflitoNif).flatMap(g => g.nifs || []))].join(' / ')}.
                    Confirma qual é o NIF correto depois de fundir.
                  </span>
                )}
              </p>

              <div className="mt-4 space-y-3 overflow-y-auto min-h-0 -mx-1 px-1">
                {duplicadas.map((g) => {
                  const manterId = escolhasDup[g.chave] ?? g.empresas[0].id;
                  const r = resumoFusao(g, manterId);
                  return (
                    <fieldset key={g.chave} className="rounded-[14px] border border-[#E2E8F0] p-3.5">
                      <legend className="px-1.5 text-[11px] font-[800] uppercase tracking-[1.5px] text-[#6B7280]">
                        {g.conflitoNif ? `NIF em conflito: ${(g.nifs || [g.nif]).join(' / ')}` : g.nif ? `NIF ${g.nif}` : 'Mesmo nome'} · {g.fraco ? 'possível duplicado — confirma' : 'escolhe o registo que fica'}
                      </legend>
                      <div className="space-y-2">
                        {g.empresas.map((e) => {
                          const sel = e.id === manterId;
                          return (
                            <label
                              key={e.id}
                              className={cn(
                                'flex gap-3 items-start rounded-[10px] border p-2.5 cursor-pointer transition-colors',
                                sel ? 'border-[var(--accent)] bg-[var(--accent)]/5' : 'border-[#E5E9F0] hover:bg-zinc-50',
                              )}
                            >
                              <input
                                type="radio"
                                name={`dup-${g.chave.replace(/[^a-zA-Z0-9_-]+/g, '-')}`}
                                checked={sel}
                                onChange={() => setEscolhasDup((c) => ({ ...c, [g.chave]: e.id }))}
                                className="mt-0.5 accent-[var(--accent)]"
                              />
                              <span className="flex-1 min-w-0">
                                <span className="block text-[13px] font-[800] text-[#0B1D2D] truncate">
                                  {e.nome || 'Sem nome'}
                                </span>
                                <span className="block text-[11.5px] font-[500] text-[#6B7280]">
                                  Atualizada {fmtDateHist(e.updatedAt)} · {e.simulacoes?.length ?? 0} simulações · {e.saftXml ? 'SAF-T guardado' : 'sem SAF-T'}
                                </span>
                              </span>
                              {sel && (
                                <span className="text-[10px] font-[800] uppercase tracking-[0.5px] text-[var(--accent)] shrink-0 mt-0.5">
                                  Fica
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                      <p className="mt-2 text-[11.5px] font-[600] text-[#64748B] leading-snug">
                        Resultado: {r.simulacoes} simulações · {r.temSaft ? 'SAF-T preservado' : 'sem SAF-T'}
                        {r.saftSoNosOutros ? ' (recuperado do duplicado)' : ''} · {r.apagadas} {r.apagadas === 1 ? 'registo apagado' : 'registos apagados'}
                      </p>
                    </fieldset>
                  );
                })}
              </div>

              {erroDup && (
                <p role="alert" className="mt-3 text-[12px] font-[700] text-red-700 bg-red-50 border border-red-200 rounded-[10px] px-3 py-2">
                  {erroDup}
                </p>
              )}

              <div className="mt-4 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setShowDup(false)}
                  disabled={aLimparDup}
                  className="px-4 py-2.5 rounded-[10px] text-[13px] font-[700] text-[#64748B] bg-white border border-[#E2E8F0] hover:bg-slate-50 transition-colors disabled:opacity-40"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={aplicarDuplicadas}
                  disabled={aLimparDup}
                  className="inline-flex items-center justify-center gap-2 bg-[var(--accent)] text-white px-4 py-2.5 rounded-[10px] text-[13px] font-[800] hover:bg-[var(--accent-strong)] active:scale-[0.98] transition-all shadow-md shadow-[var(--accent)]/25 disabled:opacity-60"
                >
                  {aLimparDup ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                  {aLimparDup ? 'A fundir…' : `Fundir e apagar ${totalApagar}`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Importar do TOConline (OAuth da conta do gabinete) */}
      {showTOC && onImportTOCOnline && (
        <TOCOnlineImport
          onClose={() => { setShowTOC(false); setEmpresas(listEmpresas()); }}
          onImport={(drafts) => { const n = onImportTOCOnline(drafts); setEmpresas(listEmpresas()); return n; }}
          existingNifs={new Set(empresas.map(e => (e.nif || '').replace(/\D/g, '')) )}
        />
      )}

      {/* Nova Empresa: escolher fluxo (SAFT vs manual) */}
      {showNovaModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="nova-modal-title"
          className="fixed inset-0 z-[1000] flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label="Cancelar"
            onClick={() => setShowNovaModal(false)}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
          />
          <div className="relative bg-white rounded-[22px] shadow-2xl max-w-xl w-full overflow-hidden">
            <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#00C2FF] w-full" />
            <div className="p-7">
              <div className="flex items-start justify-between mb-1">
                <h2 id="nova-modal-title" className="text-[22px] font-[800] text-[#0B1D2D] leading-tight">
                  Novo cliente
                </h2>
                <button
                  type="button"
                  onClick={() => setShowNovaModal(false)}
                  aria-label="Fechar"
                  className="w-8 h-8 -mt-1 -mr-1 rounded-full flex items-center justify-center text-[#6B7280] hover:text-[#0B1D2D] hover:bg-[#F1F5F9] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-[13px] text-[#6B7280] font-[500] mb-5">
                Como quer começar? Pode alterar tudo depois.
              </p>

              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => novaSaftInputRef.current?.click()}
                  className="order-2 text-left p-5 rounded-[14px] border-2 border-[#E5E9F0] hover:border-[var(--accent)] hover:bg-[var(--accent)]/4 transition-all group focus-visible:border-[var(--accent)]"
                >
                  <div className="w-10 h-10 rounded-[10px] bg-[var(--accent)]/12 text-[var(--accent)] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                    <FileText className="w-5 h-5" />
                  </div>
                  <div className="text-[15px] font-[800] text-[#0B1D2D]">Tenho o ficheiro SAF-T</div>
                  <p className="text-[12px] text-[#6B7280] font-[500] mt-1 leading-snug">
                    Importe o ficheiro do programa de contabilidade e preenchemos os dados por si.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={handleNovaManual}
                  className="order-1 text-left p-5 rounded-[14px] border-2 border-[#E5E9F0] hover:border-[#0B1D2D] hover:bg-[#0B1D2D]/4 transition-all group focus-visible:border-[#0B1D2D]"
                >
                  <div className="w-10 h-10 rounded-[10px] bg-[#0B1D2D]/10 text-[#0B1D2D] flex items-center justify-center mb-3 group-hover:scale-105 transition-transform">
                    <Pencil className="w-5 h-5" />
                  </div>
                  <div className="text-[15px] font-[800] text-[#0B1D2D]">Preencher à mão <span className="ml-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] text-emerald-700">mais simples</span></div>
                  <p className="text-[12px] text-[#6B7280] font-[500] mt-1 leading-snug">
                    Só precisa do nome e do NIF. O resto pode ficar para depois.
                  </p>
                </button>
              </div>

              {onImportSAFTLote && (
                <button
                  type="button"
                  onClick={() => loteSaftInputRef.current?.click()}
                  className="mt-3 w-full text-left p-5 rounded-[14px] border-2 border-dashed border-[#E5E9F0] hover:border-[var(--accent)] hover:bg-[var(--accent)]/4 transition-all group focus-visible:border-[var(--accent)] flex items-center gap-4"
                >
                  <div className="w-10 h-10 shrink-0 rounded-[10px] bg-[var(--accent)]/12 text-[var(--accent)] flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Files className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="text-[15px] font-[800] text-[#0B1D2D]">Importar lote de SAF-Ts</div>
                    <p className="text-[12px] text-[#6B7280] font-[500] mt-1 leading-snug">
                      Vários ficheiros de uma vez — uma empresa por ficheiro. NIFs já na carteira são ignorados.
                    </p>
                  </div>
                </button>
              )}

              <input
                ref={novaSaftInputRef}
                type="file"
                accept=".xml,application/xml,text/xml"
                className="hidden"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) handleNovaFromSAFT(file);
                  e.target.value = '';
                }}
              />
              <input
                ref={loteSaftInputRef}
                type="file"
                accept=".xml,application/xml,text/xml"
                multiple
                className="hidden"
                onChange={e => {
                  const files = Array.from(e.target.files ?? []) as File[];
                  e.target.value = '';
                  if (files.length) handleImportLote(files);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Lote de SAF-Ts: progresso e resultado */}
      {lote && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="lote-saft-title"
          className="fixed inset-0 z-[1100] flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label="Fechar"
            onClick={() => { if (lote.fase === 'fim') setLote(null); }}
            className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
          />
          <div className="relative bg-white rounded-[22px] shadow-2xl max-w-lg w-full overflow-hidden">
            <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#00C2FF] w-full" />
            <div className="p-7">
              <h2 id="lote-saft-title" className="text-[22px] font-[800] text-[#0B1D2D] leading-tight mb-1">
                {lote.fase === 'correr' ? 'A importar SAF-Ts…' : 'Lote de SAF-Ts importado'}
              </h2>

              {lote.fase === 'correr' ? (
                <div className="flex items-center gap-3 py-6">
                  <Loader2 className="w-5 h-5 text-[var(--accent)] animate-spin shrink-0" />
                  <p className="text-[14px] font-[700] text-[#0B1D2D]">
                    {lote.feitos} de {lote.total} ficheiro{lote.total === 1 ? '' : 's'} processado{lote.total === 1 ? '' : 's'}…
                  </p>
                </div>
              ) : (
                <>
                  <p className="text-[13px] text-[#6B7280] font-[600] mb-4">
                    {lote.resumo?.criadas.length ?? 0} criada{(lote.resumo?.criadas.length ?? 0) === 1 ? '' : 's'} ·{' '}
                    {lote.resumo?.repetidas.length ?? 0} ignorada{(lote.resumo?.repetidas.length ?? 0) === 1 ? '' : 's'} (já existiam) ·{' '}
                    {lote.resumo?.erros.length ?? 0} com erro
                  </p>

                  <div className="max-h-60 overflow-auto space-y-1.5 pr-1">
                    {lote.resumo?.criadas.map(c => (
                      <div key={c.id} className="flex items-start gap-2 text-[12px] font-[600] text-[#0B1D2D]">
                        <CheckCircle className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{c.nome}{c.nif ? ` — ${c.nif}` : ''}</span>
                      </div>
                    ))}
                    {lote.resumo?.repetidas.map((r, i) => (
                      <div key={`rep-${i}`} className="flex items-start gap-2 text-[12px] font-[600] text-[#8A6D1D]">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                        <span>{r.fileName} — já na carteira{r.nome ? ` (${r.nome})` : ''}</span>
                      </div>
                    ))}
                    {lote.resumo?.erros.map((e, i) => (
                      <div key={`err-${i}`} className="flex items-start gap-2 text-[12px] font-[600] text-[#B42318]">
                        <AlertTriangle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />
                        <span>{e.fileName} — {e.erro}</span>
                      </div>
                    ))}
                  </div>

                  {(() => {
                    const semXml = lote.resumo?.criadas.filter(c => !c.xmlGuardado).length ?? 0;
                    if (semXml === 0) return null;
                    return (
                      <p className="mt-4 text-[12px] font-[500] text-[#6B7280]">
                        {semXml} SAF-T{semXml === 1 ? '' : 's'} sem XML guardado no navegador (limite de armazenamento) — os dados importaram na mesma; o ficheiro pode ser adicionado no cartão da empresa.
                      </p>
                    );
                  })()}

                  <button
                    type="button"
                    onClick={() => setLote(null)}
                    className="mt-5 w-full bg-[var(--accent)] text-white py-3 rounded-[12px] text-[14px] font-[800] hover:bg-[var(--accent-strong)] active:scale-[0.99] transition-all"
                  >
                    Fechar
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}

interface EmpresaCardProps {
  emp: EmpresaRecord;
  active: boolean;
  expanded: boolean;
  onToggle: () => void;
  onNavigate: (empId: string, view: string, opts?: NavOpts) => void;
  /** Clique no corpo do cartão: seleciona o cliente e abre/fecha o histórico. */
  onSelect: (empId: string) => void;
  /** Restaura uma simulação do histórico deste cliente. */
  onRestore: (rec: SimulationRecord) => void;
  onHistoricoChanged: () => void;
  refreshKey?: number;
  onUploadSaft: (file: File) => void;
  onVerSaft?: () => void;
  onAskDelete?: () => void;
}

// Histórico de simulações do cliente — vive dentro do dropdown do cartão.
const CardHistorico: React.FC<{ empId: string; onRestore: (rec: SimulationRecord) => void; onChanged: () => void; refreshKey?: number }> = ({ empId, onRestore, onChanged, refreshKey }) => {
  const [tick, setTick] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const records = useMemo(() => listSimulacoes(empId), [empId, tick, refreshKey]);

  if (records.length === 0) {
    return (
      <p className="px-3 py-3 text-[12.5px] text-[#6B7280] font-[500]">
        Ainda não há simulações guardadas para este cliente — abre um simulador e a simulação fica guardada aqui automaticamente.
      </p>
    );
  }
  return (
    <div className="max-h-72 overflow-y-auto overscroll-contain pr-1 space-y-1">
      {records.map((rec) => {
        const Icon = TIPO_ICON[rec.tipo] ?? Calculator;
        const label = SIM_LABELS[rec.tipo as SimView] ?? rec.label ?? 'Simulação';
        const confirming = confirmId === rec.id;
        return (
          <div key={rec.id} className="flex items-center gap-2.5 px-3 py-2 rounded-[10px] hover:bg-[#F5F7FA] transition-colors">
            <div className="w-8 h-8 rounded-[8px] bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0">
              <Icon className="w-4 h-4 text-[var(--accent)]" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[13px] font-[800] text-[#0F172A] leading-tight">{label}</span>
                <span className="text-[10px] font-[700] uppercase tracking-[0.5px] text-slate-400">{fmtDateHist(rec.createdAt)}</span>
              </div>
              <p className="text-[12px] text-[#475569] font-[500] truncate">{rec.resumo}</p>
            </div>
            <button
              type="button"
              onClick={() => onRestore(rec)}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] text-[12px] font-[700] text-[var(--accent)] bg-[var(--accent)]/10 hover:bg-[var(--accent)]/15 active:scale-[0.97] transition-all shrink-0"
              title="Reabrir esta simulação no simulador"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Abrir</span>
            </button>
            {confirming ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => { deleteSimulacao(empId, rec.id); setConfirmId(null); setTick(n => n + 1); onChanged(); }}
                  autoFocus
                  className="px-2.5 py-1.5 rounded-[8px] text-[12px] font-[700] text-white bg-red-600 hover:bg-red-700 transition-all"
                  title="Confirmar eliminação"
                >
                  Confirmar?
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmId(null)}
                  className="px-1.5 py-1.5 rounded-[8px] text-[12px] font-[700] text-slate-500 hover:bg-slate-100 transition-colors"
                >
                  ✕
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmId(rec.id)}
                className="p-1.5 rounded-[8px] text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0"
                title="Eliminar simulação"
                aria-label="Eliminar simulação"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const EmpresaCard: React.FC<EmpresaCardProps> = ({ emp, active, expanded, onToggle, onNavigate, onSelect, onRestore, onHistoricoChanged, refreshKey, onUploadSaft, onVerSaft, onAskDelete }) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const updated = formatRelative(emp.updatedAt);
  const displayNome = emp.nome.trim() || 'Empresa sem nome';
  const initials = (displayNome.match(/\b\w/g) || []).slice(0, 2).join('').toUpperCase() || 'E';

  return (
    <li className={cn(
      'bg-white border rounded-[14px] transition-all',
      active
        ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/35 shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_12%,transparent),0_10px_34px_-8px_var(--accent)]'
        : 'border-[#E5E9F0] hover:border-[var(--accent)]/40 hover:shadow-md',
    )}>
      {/* No mobile empilha: linha do nome em cima, ações por baixo — antes os
          5 botões + nome partilhavam a mesma linha de 375px e sobrepunham-se. */}
      <div className="flex flex-col xl:flex-row xl:items-stretch">
        <button
          type="button"
          onClick={() => { onSelect(emp.id); onToggle(); }}
          title={active ? `${displayNome} (a trabalhar)` : `Trabalhar em ${displayNome}`}
          className="flex-1 flex items-center gap-4 text-left px-5 py-4 min-w-0"
        >
          <div className="w-11 h-11 rounded-[10px] bg-[var(--accent)]/10 text-[var(--accent)] font-[800] text-[14px] flex items-center justify-center shrink-0">
            {initials}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-[700] text-[#0B1D2D] truncate">
              {displayNome}
              {active && <span className="ml-2 align-middle text-[10px] font-[800] uppercase tracking-[0.5px] text-[var(--accent)] bg-[var(--accent)]/10 px-1.5 py-0.5 rounded-full">a trabalhar</span>}
            </div>
            <div className="text-[12px] text-[#6B7280] font-[500] mt-0.5 flex items-center gap-2 flex-wrap">
              <span>{emp.nif ? `NIF ${emp.nif}` : 'Sem NIF'}</span>
              <span aria-hidden="true">·</span>
              <span>Atualizado {updated}</span>
              {emp.saftFileName && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-600">
                    {emp.saftXml ? 'SAF-T associado' : 'SAF-T noutro dispositivo'}
                    {!emp.saftXml && (
                      <span className="group relative inline-flex">
                        <button
                          type="button"
                          aria-label="O que significa SAF-T noutro dispositivo?"
                          className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-emerald-300 text-[9px] font-bold leading-none text-emerald-700 hover:bg-white"
                          onClick={e => e.stopPropagation()}
                        >?</button>
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute bottom-full left-0 z-50 mb-1.5 w-[230px] rounded-lg bg-[#0B1D2D] px-3 py-2 text-[11px] font-normal normal-case leading-snug tracking-normal text-white opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
                        >
                          O ficheiro SAF-T fica guardado no computador onde foi importado. Esta ficha aparece
                          em todos os dispositivos, mas o ficheiro só abre nesse computador. Para o ter aqui,
                          importe-o de novo.
                        </span>
                      </span>
                    )}
                  </span>
                </>
              )}
            </div>
          </div>
        </button>
        <div className="flex items-center gap-1 px-4 pb-3 -mt-1 sm:py-0 sm:pb-0 sm:pr-3 sm:mt-0 flex-wrap">
          <button
            type="button"
            onClick={() => onNavigate(emp.id, 'hub')}
            title={`Abrir os simuladores de ${displayNome}`}
            aria-label={`Abrir os simuladores de ${displayNome}`}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] bg-[var(--accent)]/10 text-[var(--accent)] text-[12px] font-[700] whitespace-nowrap hover:bg-[var(--accent)] hover:text-white transition-colors"
          >
            <Calculator className="w-3.5 h-3.5" />
            <span>Simuladores</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(emp.id, 'gabinete')}
            title={`Abrir a visão geral de ${displayNome}`}
            aria-label={`Abrir a visão geral de ${displayNome}`}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] bg-[var(--accent)]/10 text-[var(--accent)] text-[12px] font-[700] whitespace-nowrap hover:bg-[var(--accent)] hover:text-white transition-colors"
          >
            <LayoutDashboard className="w-3.5 h-3.5" />
            <span>Visão geral</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate(emp.id, 'profile')}
            title={`Abrir o perfil de ${displayNome}`}
            aria-label={`Abrir o perfil de ${displayNome}`}
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] bg-[var(--accent)]/10 text-[var(--accent)] text-[12px] font-[700] whitespace-nowrap hover:bg-[var(--accent)] hover:text-white transition-colors"
          >
            <UserCircle className="w-3.5 h-3.5" />
            <span>Ficha do cliente</span>
          </button>
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={expanded}
            title="Mostrar histórico de simulações"
            aria-label={`Histórico de simulações de ${displayNome}`}
            className="p-2 rounded-[8px] text-[#6B7280] hover:text-[var(--accent)] hover:bg-[var(--accent)]/8 transition-colors"
          >
            <ChevronDown className={cn('w-4 h-4 transition-transform', expanded ? 'text-[var(--accent)]' : '-rotate-90')} />
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".xml,application/xml,text/xml"
            className="hidden"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) onUploadSaft(file);
              e.target.value = '';
            }}
          />
          {emp.saftXml ? (
            <button
              type="button"
              onClick={() => onVerSaft?.()}
              title={`Ler o SAF-T de ${displayNome}`}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] bg-emerald-50 text-emerald-700 text-[12px] font-[700] whitespace-nowrap hover:bg-emerald-600 hover:text-white transition-colors"
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>Ler SAF-T</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              title={`Importar SAF-T para ${displayNome}`}
              className="flex items-center gap-1.5 px-2.5 py-2 rounded-[8px] bg-slate-100 text-slate-600 text-[12px] font-[700] whitespace-nowrap hover:bg-[var(--accent)] hover:text-white transition-colors"
            >
              <FileUp className="w-3.5 h-3.5" />
              <span>Importar SAF-T</span>
            </button>
          )}
          {emp.saftXml && (
            <button
              type="button"
              onClick={() => {
                const blob = new Blob([emp.saftXml as string], { type: 'application/xml' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = emp.saftFileName || `SAFT_${(emp.nif || emp.nome || emp.id).replace(/\s+/g, '_')}.xml`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
              }}
              title="Exportar (descarregar) o SAF-T deste cliente"
              className="p-2 rounded-[8px] text-[#6B7280] hover:text-emerald-600 hover:bg-emerald-50 transition-colors"
              aria-label={`Exportar SAF-T de ${displayNome}`}
            >
              <Download className="w-4 h-4" />
            </button>
          )}
          {onAskDelete && (
          <button
            type="button"
            onClick={onAskDelete}
            title="Eliminar empresa"
            className="p-2 rounded-[8px] text-[#6B7280] hover:text-red-600 hover:bg-red-50 transition-colors"
            aria-label={`Eliminar ${displayNome}`}
          >
            <Trash2 className="w-4 h-4" />
          </button>
          )}
        </div>
      </div>

      {/* Dropdown do cliente = histórico de simulações (perfil abre no clique do cartão;
          simuladores ficam na sidebar depois de selecionar o cliente). */}
      {expanded && (
        <div className="border-t border-[#EEF2F7] px-3 py-2">
          <div className="flex items-center gap-2 px-3 pt-1 pb-2">
            <History className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="text-[10px] font-[800] uppercase tracking-[1px] text-[var(--accent)]">Histórico de simulações</span>
          </div>
          <CardHistorico empId={emp.id} onRestore={onRestore} onChanged={onHistoricoChanged} refreshKey={refreshKey} />
        </div>
      )}
    </li>
  );
};

function EmptyState({ onNova, hasQuery }: { onNova: () => void; hasQuery: boolean }) {
  if (hasQuery) {
    return (
      <div className="text-center py-16 px-4 bg-white border border-dashed border-[#E5E9F0] rounded-[16px]">
        <p className="text-[14px] text-[#6B7280] font-[500]">Nenhuma empresa corresponde à pesquisa.</p>
      </div>
    );
  }
  return (
    <div className="text-center py-16 px-6 bg-white border border-dashed border-[#E5E9F0] rounded-[16px]">
      <div className="w-14 h-14 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] flex items-center justify-center mx-auto mb-4">
        <Building2 className="w-6 h-6" />
      </div>
      <h2 className="text-[18px] font-[800] text-[#0B1D2D] mb-1">Ainda não tem clientes</h2>
      <p className="text-[13px] text-[#6B7280] font-[500] max-w-md mx-auto mb-5">
        Comece por criar o primeiro cliente. Depois pode importar o SAF-T e abrir as simulações.
      </p>
      <button
        type="button"
        onClick={onNova}
        className="inline-flex items-center gap-2 bg-[var(--accent)] text-white px-5 py-3 rounded-[10px] text-[13px] font-[700] hover:bg-[var(--accent-strong)] active:scale-[0.98] transition-all shadow-md shadow-[var(--accent)]/25"
      >
        <Plus className="w-4 h-4" /> Criar primeiro cliente
      </button>
    </div>
  );
}

function DeleteConfirmModal({ name, onConfirm, onCancel }: { name: string; onConfirm: () => void; onCancel: () => void }) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [texto, setTexto] = useState('');
  const podeEliminar = texto.trim().toLowerCase() === 'eliminar';
  useEffect(() => {
    cancelRef.current?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onCancel]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-titulo"
      aria-describedby="delete-descricao"
      className="fixed inset-0 z-[1000] flex items-center justify-center p-6"
    >
      <button
        type="button"
        aria-label="Cancelar"
        onClick={onCancel}
        className="absolute inset-0 bg-black/50 backdrop-blur-sm cursor-default"
      />
      <div className="relative bg-white rounded-[20px] shadow-2xl max-w-md w-full p-6">
        <h2 id="delete-titulo" className="text-[18px] font-[800] text-[#0B1D2D] mb-2">
          Eliminar {name}?
        </h2>
        <p id="delete-descricao" className="text-[13px] text-[#6B7280] font-[500] mb-3">
          Remove o perfil, as simulações e os documentos deste cliente <b>em todos os dispositivos da equipa</b>. Não vai para a Lixeira e não pode ser desfeito.
        </p>
        <label htmlFor="delete-confirmar" className="block text-[12px] font-[700] text-[#0B1D2D] mb-1.5">
          Escreva <span className="font-mono">eliminar</span> para confirmar
        </label>
        <input
          id="delete-confirmar"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          autoComplete="off"
          className="w-full mb-4 px-3 py-2.5 rounded-[10px] border border-[#E2E8F0] text-[13px] font-[600] text-[#0B1D2D] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]/30"
        />
        <div className="flex gap-3">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="flex-1 py-2.5 rounded-[10px] text-[13px] font-[700] bg-[#F1F5F9] text-[#0B1D2D] hover:bg-[#E2E8F0] transition-colors"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!podeEliminar}
            className="flex-1 py-2.5 rounded-[10px] text-[13px] font-[700] bg-red-600 text-white hover:bg-red-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Eliminar
          </button>
        </div>
      </div>
    </div>
  );
}

function formatRelative(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 0) return 'agora'; // future timestamp (clock skew)
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'agora';
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `há ${d} d`;
  return new Date(ts).toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
