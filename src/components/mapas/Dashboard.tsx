import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Search, Plus, CheckSquare, Calendar, Lock, Building2, Trash2, Eye, EyeOff, Copy, Shield, ArrowRight, Sparkles, ChevronLeft, ChevronRight, Clock, Briefcase, MessageSquare, X, Send, Archive, Share2, Pencil, ListChecks, Image as ImageIcon, ImagePlus, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { useGabineteClientes, useGabineteTarefas, useGabineteObrigacoes, useGabineteCofre, useGabineteContactosGeral, useGabineteAlertas, useGabineteOcorrencias, useGabineteDocumentos, useGabineteColaboradores, useRegistoEmpresas } from '../../lib/useGabinete';
import { fundirClientesFantasma, apagarFichasOrfas } from '../../lib/dedupeAcao';
import { marcarObrigacaoEmTodoLado, marcarTarefaEmTodoLado } from '../../lib/obrigacaoEstado';
import { estadosPorChave, chaveObrigacao, chaveDaCelula } from '../../lib/obrigacaoIdentidade';
import { migrarAssuntosParaTarefasV1, linkColaboradorPorEmail, upsertCliente, deleteCliente, restaurarGabineteItem, purgarGabineteItem, purgarClienteDefinitivo, flushOutbox } from '../../lib/gabinete';
import { filterActive } from '../../lib/gabineteSelectors';
import { diasNoMes, inicioSemanaSegunda, diaValidoNoMes, primeiroDiaDoMes, itensOcultosNoDia } from '../../lib/agendaCalendario';
import { can, deriveRole } from '../../lib/permissions';
import { getSyncSnapshot, subscribeSync, type SyncSnapshot } from '../../lib/sync';
import { mesPermitidoNaCelula } from '../../lib/mapaCelulas';
import { mesclarTarefa } from '../../lib/tarefaEdit';
import type { GabineteRole } from '../../lib/gabinetes';
import { auth } from '../../lib/firebase';
import {
  upsertTarefa, deleteTarefa, marcarTarefaFeita, newTarefaId,
  upsertObrigacao, deleteObrigacao, listObrigacoesCache,
  upsertCofre, deleteCofre, registarVistaCofre, newCofreId, listCofreVazias, purgeCofreVazias,
  OBRIGACOES_CATALOGO, OBRIGACOES_CATALOGO_DEFAULT, getCatalogo, setCatalogo, addCatalogoDef, deleteCatalogoDef, resetCatalogo, getQuadroVisiveis, setQuadroVisiveis, getObrigacoesAtivas, setObrigacoesAtivas,
  MAPA_CONTROLO_DEFAULT, MAPA_RH_DEFAULT, getMapaControloPilares, setMapaControloPilares, addMapaControloPilar, deleteMapaControloPilar, resetMapaControloPilares, getMapaControloVisiveis, setMapaControloVisiveis,
  getMapaRHPilares, setMapaRHPilares, addMapaRHPilar, deleteMapaRHPilar, resetMapaRHPilares, getMapaRHVisiveis, setMapaRHVisiveis,
  getPilaresCliente, setPilaresCliente, addPilarCliente, renamePilarCliente, togglePilarCliente, removePilarCliente, resetPilaresCliente,
  startGabineteMetaSync,
  type GabineteCliente, type Tarefa, type Obrigacao, type ObrigacaoTipo, type ObrigacaoEstado, type CofreEntrada, type ObrigacaoDef, type MapaPilarDef, type PilarCliente,
  type AlertaGabinete, type ContactoGabinete, type OcorrenciaGabinete, type GabineteDocumento, type LixeiraColKey,
} from '../../lib/gabinete';
import { listEmpresas } from '../../lib/empresas';
import { getActiveGabineteId, getGabineteMeta, clearActiveGabineteAndReload } from '../../lib/gabinetes';
import { logAudit } from '../../lib/audit';
import { toast as notificar } from '../../lib/toast';
import PilaresEditor from '../PilaresEditor';
import { obterObrigacaoCelula, obterObrigacoesCelula, estadoCelula, construirObrigacaoDaCelula, construirIndiceCelulas, chaveCelula, resolverPilarLegado, type CellKey } from '../../lib/mapaCelulas';
import { RelatorioPdf } from '../../lib/reportPdf';
import { loadOfficeSettings } from '../../lib/officeSettings';
import { imprimirElemento } from '../../lib/printElement';
// Cofre simples (sem cifra) — Firestore só visível pela própria conta (gabinete/{uid}/cofre/*)
import GuiaSugestao from '../GuiaSugestao';
import { gruposCofreDuplicadas } from '../../lib/cofreDedupe';
import { comprimirImagem, urlDaImagem, nomeFicheiroImagem, estimarGuardado, retirarImagemParaReciclagem, restaurarImagemDaReciclagem, purgarImagemDaReciclagem, contarImagensNaReciclagem, MAX_TOTAL_IMAGENS_BYTES, type ImagemComprimida } from '../../lib/cofreImagem';
import { clientesUnicos, filtrarClientesBase, nomeGestor, resolverClientesEmRegistos, unirObrigacoesAtivas, semRegistosApagados, fichasOrfas, filtrarPeloRegisto, idsForaDoRegisto } from '../../lib/mapaClientes';
import { nifAgrupavel } from '../../lib/nif';
import { alternarId, filtrarLinhasObrigacao } from '../../lib/obrigacoesUi';
import { rotuloAcesso, urlCurto } from '../../lib/cofreRotulos';
import { filtrarCofre } from '../../lib/cofreFiltro';
import type { ViewKey } from '../../lib/guias';
import { GabineteGallery, GABINET_FUNCTIONS, type GabTab, type GabineteTab } from '../../GabineteHub';
import VisaoGeralView from '../../VisaoGeralView';
import GabineteEquipa from '../../GabineteEquipa';

import { imprimirMapa, escritorioPdf, idsDuplicadosCelula, CampoFiltro, simboloStatus, CabecalhoFiltros } from './mapaShared';

export function Dashboard({ clientes, tarefas, obrigacoes, cofre, onGo, canEdit = true }: { clientes:GabineteCliente[]; tarefas:Tarefa[]; obrigacoes:Obrigacao[]; cofre:CofreEntrada[]; onGo:(t:GabTab)=>void; canEdit?: boolean }) {
  const colaboradores = useGabineteColaboradores();
  const meses = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'] as const;

  // —— Catálogo dinâmico persistente (localStorage + Firestore) ——
  const [catalogo, setCatalogoState] = useState<ObrigacaoDef[]>(() => getCatalogo());
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { items?: ObrigacaoDef[] } | undefined;
      if (d?.items) setCatalogoState(d.items as ObrigacaoDef[]);
      else setCatalogoState(getCatalogo());
    };
    window.addEventListener('estudo360:catalogo-updated', h as EventListener);
    return () => window.removeEventListener('estudo360:catalogo-updated', h as EventListener);
  }, []);
  type LinhaDef = { id: string; label: string; tipos: ObrigacaoTipo[]; fallback?: string };
  const linhasDef: LinhaDef[] = catalogo;
  // linhas ativas por cliente (checkboxes na ficha e no cabeçalho do cliente)
  const linhasDoCliente = (cli: GabineteCliente): LinhaDef[] => {
    const ativas = new Set(getObrigacoesAtivas(cli));
    return linhasDef.filter(l => ativas.has(l.id));
  };

  // —— Filtros (como na imagem) ——
  const [todosClientes, setTodosClientes] = useState(true);
  const [filtroClienteTexto, setFiltroClienteTexto] = useState('');
  const [gestorFiltro, setGestorFiltro] = useState<string>(''); // '' = todos
  const [ano, setAno] = useState<number>(new Date().getFullYear());
  const [todasObrigacoes, setTodasObrigacoes] = useState<boolean>(() => {
    const v = getQuadroVisiveis();
    return v === null;
  });
  const [filtroObrigacao, setFiltroObrigacao] = useState<string>(''); // id da linha (legado single)
  const [quadroVisiveis, setQuadroVisiveisState] = useState<string[] | null>(() => getQuadroVisiveis());
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { ids?: string[] | null } | undefined;
      setQuadroVisiveisState(d?.ids ?? getQuadroVisiveis());
      const v = d?.ids ?? getQuadroVisiveis();
      setTodasObrigacoes(v === null);
    };
    window.addEventListener('estudo360:quadro-visiveis-updated', h as EventListener);
    return () => window.removeEventListener('estudo360:quadro-visiveis-updated', h as EventListener);
  }, []);
  const [filtroEstado, setFiltroEstado] = useState<string>('');
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [filtroRegime, setFiltroRegime] = useState<string>('');
  const [filtroGrupo, setFiltroGrupo] = useState<string>('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [obrEditingId, setObrEditingId] = useState<string | null>(null);
  const [showGerir, setShowGerir] = useState(false);
  /** '' = global; id = gerir só as obrigações desse cliente */
  const [gerirCliente, setGerirCliente] = useState('');
  const [novaObrLabel, setNovaObrLabel] = useState('');
  const [novaObrCliLabel, setNovaObrCliLabel] = useState('');
  const showToast = (msg: string) => notificar(msg);
  const handleAddObr = async () => {
    if (!canEdit) { showToast('O seu cargo não permite gerir obrigações.'); return; }
    const v = novaObrLabel.trim();
    if (!v) { notificar('Escreve o nome da obrigação', 'erro'); return; }
    try { const def = await addCatalogoDef(v); setCatalogoState(getCatalogo()); setNovaObrLabel(''); showToast(`✓ “${def.label}” adicionada — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const handleDeleteObr = async (id: string) => {
    if (!canEdit) { showToast('O seu cargo não permite gerir obrigações.'); return; }
    const lab = catalogo.find(c=>c.id===id)?.label || id;
    const usos = obrigacoes.filter(o => !o.deletedAt && o.catalogoId === id).length;
    const aviso = usos
      ? `Apagar “${lab}”? ${usos} registo(s) já lançados deixam de aparecer no mapa (continuam em Obrigações).`
      : `Apagar “${lab}”?`;
    if (!confirm(aviso)) return;
    try { await deleteCatalogoDef(id); setCatalogoState(getCatalogo()); const vis = getQuadroVisiveis(); if (vis && !vis.includes(id)) {} showToast(`✓ “${lab}” apagada — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const toggleObrigacaoCliente = async (cli: GabineteCliente, defId: string) => {
    if (!canEdit) { showToast('O seu cargo não permite gerir obrigações.'); return; }
    const ativas = getObrigacoesAtivas(cli);
    const next = ativas.includes(defId) ? ativas.filter(id => id !== defId) : [...ativas, defId];
    try { await setObrigacoesAtivas(cli, next); showToast(`✓ ${cli.nome}: gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };

  // Auto-expandir no primeiro load quando há clientes. Era um useMemo com
  // setState dentro (efeito só na 1.ª render, antes dos clientes chegarem da
  // cloud) — o quadro abria todo fechado depois de cada refresh.
  useEffect(() => {
    setExpanded(prev => (prev.size > 0 || clientes.length === 0 ? prev : new Set(clientes.slice(0, 4).map(c => c.id))));
  }, [clientes]);

  const toggleCliente = (id: string) => {
    setExpanded(prev => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  };
  const expandirTodos = () => setExpanded(new Set(unicos.visiveis.map(c => c.id)));
  const colapsarTodos = () => setExpanded(new Set());

  const linhasFiltradas = useMemo(
    () => filtrarLinhasObrigacao(linhasDef, { filtroObrigacao, todas: todasObrigacoes, visiveis: quadroVisiveis }),
    [todasObrigacoes, quadroVisiveis, filtroObrigacao, linhasDef],
  );

  const grupos = useMemo(() => Array.from(new Set(clientes.flatMap(c=> (c.tags||[])))).sort(), [clientes]);

  type CellStatus = 'concluido' | 'nao_aplica' | 'sem_dados';
  // Legado (sem catalogoId): cada obrigação pertence a UMA linha — a mais
  // específica ENTRE AS ATIVAS do cliente. Sem isto, 'dossier' acendia várias
  // linhas; e se a linha escolhida não estivesse ativa no cliente, o registo
  // desaparecia do quadro.
  const legadoQuadroPorCliente = useMemo(() => {
    const out = new Map<string, Map<string, string>>();
    for (const cli of clientes) {
      const ativas = new Set(getObrigacoesAtivas(cli));
      const defs = catalogo.filter(c => ativas.has(c.id)).map(c => ({ id: c.id, label: c.label, tipos: c.tipos }));
      const base = defs.length ? defs : catalogo.map(c => ({ id: c.id, label: c.label, tipos: c.tipos }));
      out.set(cli.id, resolverPilarLegado(obrigacoes.filter(o => o.clienteId === cli.id), base));
    }
    return out;
  }, [obrigacoes, catalogo, clientes]);
  const legadoDoCliente = (cli: GabineteCliente) => legadoQuadroPorCliente.get(cli.id);
  const estadosChave = useMemo(() => estadosPorChave(obrigacoes), [obrigacoes]);
  // Índice célula→obrigação construído 1× por lista (antes: filtrava a lista inteira em cada célula).
  const indiceCelulas = useMemo(
    () => construirIndiceCelulas(obrigacoes, 'quadro', catalogo.map(c => ({ id: c.id, label: c.label, tipos: c.tipos })), legadoQuadroPorCliente),
    [obrigacoes, catalogo, legadoQuadroPorCliente],
  );
  const cellStatusOf = (cli: GabineteCliente, linha: LinhaDef, mes: number, anoNum: number): CellStatus => {
    const k = chaveDaCelula(cli.id, { id: linha.id, label: linha.label, tipos: linha.tipos }, anoNum, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    return estadoCelula(indiceCelulas.get(chaveCelula({ clienteId: cli.id, mapa: 'quadro', refId: linha.id, ano: anoNum, mes })));
  };
  const calcCellStatus = (cli: GabineteCliente, linha: LinhaDef, mes: number, anoNum: number): CellStatus =>
    cellStatusOf(cli, linha, mes, anoNum);

  // Filtragem de clientes — todos os filtros combinam (AND)
  const unicos = useMemo(() => clientesUnicos(clientes), [clientes]);
  const clientesFiltrados = useMemo(() => {
    let list = filtrarClientesBase(unicos.visiveis, {
      texto: todosClientes ? '' : filtroClienteTexto,
      gestorId: gestorFiltro || undefined,
      gestorNome: nomeGestor(colaboradores, gestorFiltro || undefined),
      grupo: filtroGrupo || undefined,
      regime: filtroRegime || undefined,
    });
    if (filtroEstado) {
      list = list.filter(c => {
        const visiveis = linhasFiltradas.filter(l => getObrigacoesAtivas(c).includes(l.id));
        for (const linha of visiveis) for (let m=1; m<=12; m++) if (calcCellStatus(c, linha, m, ano)===filtroEstado) return true;
        return false;
      });
    }
    return list;
  }, [unicos, todosClientes, filtroClienteTexto, gestorFiltro, colaboradores, filtroGrupo, filtroRegime, filtroEstado, linhasFiltradas, ano, obrigacoes]);

  const isEmptyGlobal = clientes.length === 0 && tarefas.length === 0 && obrigacoes.length === 0;
  const hasAlgumaObrigacao = obrigacoes.length > 0;

  const getCellStatus = (cli: GabineteCliente, linha: LinhaDef, mes: number, anoNum: number): CellStatus =>
    cellStatusOf(cli, linha, mes, anoNum);

  const [pendingCells, setPendingCells] = useState<Set<string>>(() => new Set());
  const toggleCell = async (cli: GabineteCliente, linha: LinhaDef, mes: number) => {
    if (!canEdit) { showToast('O seu cargo não permite editar obrigações.'); return; }
    if (!mesPermitidoNaCelula(linha, mes)) { showToast('Obrigação trimestral: registe em mar, jun, set ou dez.'); return; }
    const k = chaveCelula({ clienteId: cli.id, mapa: 'quadro', refId: linha.id, ano, mes });
    if (pendingCells.has(k)) return;
    const mm = String(mes).padStart(2, '0');
    const key: CellKey = { clienteId: cli.id, mapa: 'quadro', refId: linha.id, ano, mes };
    setPendingCells(prev => new Set(prev).add(k));
    try {
      const legado = legadoDoCliente(cli);
      const existing = obterObrigacaoCelula(obrigacoes, key, linha.tipos, legado);
      const payload = construirObrigacaoDaCelula(key, { id: linha.id, label: linha.label, tipos: linha.tipos }, { id: cli.id, nome: cli.nome }, existing);
      const apagarIds = idsDuplicadosCelula(key, linha.tipos, legado, payload.id);
      await marcarObrigacaoEmTodoLado(payload, payload.estado, { apagarIds });
      logAudit('save_obrigacao_celula', `${linha.label} ${mm}/${ano} — ${cli.nome}`, {
        mapa: 'quadro', refId: linha.id, ano, mes, antes: existing?.estado ?? null, depois: payload.estado,
      }, cli.id);
      showToast(`✓ ${linha.label} ${mm}/${ano} — gravado`);
    } catch (e) {
      notificar(`Não gravou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    } finally {
      setPendingCells(prev => { const n = new Set(prev); n.delete(k); return n; });
    }
  };

  const renderIcon = (s: CellStatus, withBg = false) => {
    if (s === 'concluido') return <span title="Concluído" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded ${withBg ? 'bg-emerald-600 text-white' : 'text-emerald-600 bg-emerald-50 border border-emerald-200'}`}>✓</span>;
    if (s === 'sem_dados') return <span title="Sem registo — clica para registar" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded ${withBg ? 'bg-white text-zinc-400 border border-zinc-300' : 'text-zinc-400 bg-white border border-zinc-200'}`}>—</span>;
    return <span title="Não se aplica" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded ${withBg ? 'bg-zinc-200 text-zinc-500' : 'text-zinc-500 bg-zinc-50 border border-zinc-300'}`}>⊘</span>;
  };


  const handleExportPdf = () => {
    const cab = ['Cliente', 'Obrigação', ...meses];
    const linhas: string[][] = [];
    for (const cli of clientesFiltrados) {
      const ativas = new Set(getObrigacoesAtivas(cli));
      for (const linha of linhasFiltradas.filter(l => ativas.has(l.id))) {
        linhas.push([cli.nome, linha.label, ...meses.map((_, i) => simboloStatus(getCellStatus(cli, linha, i + 1, ano)))]);
      }
    }
    const pdf = new RelatorioPdf({
      titulo: 'Quadro Resumo de Obrigações',
      subtitulo: `Ano ${ano} · ${linhas.length} linha(s) · ✓ concluído · ⊘ não se aplica · — sem registo`,
      escritorio: escritorioPdf(),
      paisagem: true,
      nomeFicheiro: `Quadro-Resumo-${ano}`,
    });
    pdf.matriz(cab, linhas);
    pdf.nota('Cada célula corresponde a uma obrigação do cliente naquele mês, registada no gabinete.');
    pdf.save();
  };

  const clienteGerir = gerirCliente ? unicos.visiveis.find(c => c.id === gerirCliente) ?? null : null;
  const showVazio = clientesFiltrados.length === 0;

  return (
    <div data-print-scope className="space-y-3 print:space-y-2">
      {/* Barra de filtros — todos combinam (AND), live sem Ok */}
      <div className="bg-white rounded-[10px] border border-zinc-300 shadow-sm overflow-hidden print:shadow-none">
        <div className="px-3 py-2 border-b border-zinc-200 bg-[#F8FAFC] flex items-center gap-2">
          <CabecalhoFiltros aberto={filtrosAbertos} onToggle={() => setFiltrosAbertos(v => !v)} ativos={[filtroClienteTexto, gestorFiltro, filtroGrupo, filtroEstado, filtroRegime, filtroObrigacao].filter(Boolean).length + (!todasObrigacoes ? 1 : 0) + (!todosClientes ? 1 : 0)} />
          {!filtrosAbertos && <span className="text-[11px] text-zinc-400">recolhidos — clica para abrir</span>}
        </div>
        <div className={filtrosAbertos ? '' : 'hidden'}>
        <div className="px-3 py-2.5 border-b border-zinc-200 bg-[#F8FAFC] grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 items-end">
          <CampoFiltro label="Clientes">
            <label className="inline-flex h-[34px] items-center gap-1.5 text-[13px] font-medium">
              <input type="checkbox" checked={todosClientes} onChange={e=>setTodosClientes(e.target.checked)} className="w-4 h-4 rounded border-zinc-400 text-zinc-600 focus:ring-zinc-300" />
              Todos
            </label>
          </CampoFiltro>
          <CampoFiltro label="Pesquisar cliente">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input value={filtroClienteTexto} onChange={e=>{ setFiltroClienteTexto(e.target.value); if(e.target.value) setTodosClientes(false); }} disabled={todosClientes} placeholder={todosClientes ? 'todos' : 'nome, NIF, email…'} className={`w-full min-w-0 pl-7 pr-2 py-1.5 rounded border text-sm ${todosClientes ? 'bg-zinc-100 border-zinc-200 text-zinc-400' : 'bg-white border-zinc-300'}`} />
            </div>
          </CampoFiltro>
          <CampoFiltro label="Gestor">
            <select value={gestorFiltro} onChange={e=>setGestorFiltro(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              {colaboradores.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Grupo">
            <select value={filtroGrupo} onChange={e=>setFiltroGrupo(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              {grupos.map(g=> <option key={g} value={g}>{g}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Ano">
            <div className="flex items-center gap-1.5">
              <input type="number" value={ano} onChange={e=>setAno(parseInt(e.target.value)|| new Date().getFullYear())} className="w-[78px] px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm" />
              {(filtroClienteTexto || gestorFiltro || filtroGrupo || filtroEstado || filtroRegime || filtroObrigacao || !todasObrigacoes || !todosClientes) && (
                <button onClick={()=>{ setFiltroClienteTexto(''); setGestorFiltro(''); setFiltroGrupo(''); setFiltroEstado(''); setFiltroRegime(''); setTodasObrigacoes(true); setQuadroVisiveisState(null); setTodosClientes(true); setFiltroObrigacao(''); }} className="px-2 py-1.5 rounded border border-zinc-300 bg-white text-zinc-700 text-xs hover:bg-zinc-50">Limpar</button>
              )}
            </div>
          </CampoFiltro>
        </div>
        <div className="px-3 py-2 border-b border-zinc-200 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 items-end">
          <CampoFiltro label="Obrigações">
            <label className="inline-flex h-[34px] items-center gap-1.5 text-[13px] font-medium">
              <input type="checkbox" checked={todasObrigacoes} onChange={e=>{ const v=e.target.checked; setTodasObrigacoes(v); if(v){ setFiltroObrigacao(''); setQuadroVisiveis(null); setQuadroVisiveisState(null); showToast('✓ Todas visíveis — gravado'); } else { const all=catalogo.map(c=>c.id); setQuadroVisiveis(all); setQuadroVisiveisState(all); showToast('✓ Filtro ativo — gravado'); } }} className="w-4 h-4 rounded border-zinc-400 text-zinc-600 focus:ring-zinc-300" />
              Todas
            </label>
          </CampoFiltro>
          <CampoFiltro label="Obrigação">
            <select value={filtroObrigacao} onChange={e=>{ const v=e.target.value; setFiltroObrigacao(v); if(v) setTodasObrigacoes(false); }} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todas)</option>
              {linhasDef.map(l=> <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Estado">
            <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="concluido">✓ Concluído</option>
              <option value="nao_aplica">⊘ Não se aplica</option>
            </select>
          </CampoFiltro>
          <CampoFiltro label="Regime IVA">
            <select value={filtroRegime} onChange={e=>setFiltroRegime(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="isencao53">Isenção 53</option>
              <option value="trimestral">Trimestral</option>
              <option value="mensal">Mensal</option>
            </select>
          </CampoFiltro>
          {canEdit && <button onClick={()=>setShowGerir(!showGerir)} className={`h-[34px] inline-flex items-center justify-center gap-1.5 px-3 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${showGerir ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-[var(--accent)] text-white border-[var(--accent)] hover:bg-blue-600'}`} title="Adicionar, apagar e escolher obrigações visíveis — grava permanente">
            <Plus className="w-3.5 h-3.5" /> Gerir obrigações
          </button>}
        </div>
        </div>
        {showGerir && (
          <div className="mx-3 mb-3 rounded-xl border border-zinc-300 bg-zinc-50 p-3 space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-zinc-900">Gerir obrigações do quadro</h4>
              <button onClick={()=>setShowGerir(false)} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500"><X className="w-4 h-4" /></button>
            </div>
            <CampoFiltro label="Aplica a" className="max-w-[340px]">
              <select value={gerirCliente} onChange={e=>setGerirCliente(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm">
                <option value="">Todas as empresas (global)</option>
                {unicos.visiveis.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </CampoFiltro>
            <div className="flex gap-2">
              <input required value={novaObrLabel} onChange={e=>setNovaObrLabel(e.target.value)} placeholder="Nova obrigação (ex: Modelo 30)" className="flex-1 px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400" onKeyDown={e=>{ if(e.key==='Enter') handleAddObr(); }} />
              <button onClick={handleAddObr} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:bg-blue-600">Adicionar</button>
              <button onClick={()=>{ if(confirm('Repor lista original (7 obrigações)?')){ resetCatalogo(); setCatalogoState(getCatalogo()); showToast('✓ Lista reposta — gravado'); } }} className="px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm font-medium hover:bg-zinc-100">Repor</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {catalogo.map(def => (
                <span key={def.id} className="inline-flex items-center gap-1.5 pl-3 pr-1 py-1 rounded-full border bg-white text-sm shadow-sm">
                  <span className="font-medium text-zinc-800">{def.label}</span>
                  <button onClick={()=>handleDeleteObr(def.id)} className="p-1 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600" title={`Apagar ${def.label}`}><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              ))}
            </div>
            <div className="pt-2 border-t border-zinc-200">
              <p className="text-xs font-semibold text-zinc-600 mb-1.5">
                {clienteGerir
                  ? `Obrigações de ${clienteGerir.nome} — cada empresa tem as suas`
                  : 'Visíveis no quadro (todas as empresas — clique para mostrar/esconder)'}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {catalogo.map(def => {
                  const active = clienteGerir
                    ? getObrigacoesAtivas(clienteGerir).includes(def.id)
                    : (todasObrigacoes ? true : (quadroVisiveis ? quadroVisiveis.includes(def.id) : true));
                  return (
                    <label key={def.id} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs cursor-pointer transition-colors ${active ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-zinc-200 text-zinc-400 line-through'}`}>
                      <input type="checkbox" checked={active} disabled={!clienteGerir && todasObrigacoes} onChange={()=>{
                        if (clienteGerir) {
                          const next = alternarId(getObrigacoesAtivas(clienteGerir), def.id);
                          void setObrigacoesAtivas(clienteGerir, next).then(()=> showToast(`✓ ${clienteGerir.nome}: gravado`)).catch(e=> notificar((e as Error).message, 'erro'));
                          return;
                        }
                        if (todasObrigacoes) return;
                        const cur = quadroVisiveis ? [...quadroVisiveis] : catalogo.map(c=>c.id);
                        const next = cur.includes(def.id) ? cur.filter(id=>id!==def.id) : [...cur, def.id];
                        setQuadroVisiveis(next); setQuadroVisiveisState(next); showToast('✓ Filtro gravado');
                      }} className="w-3.5 h-3.5 accent-emerald-600 disabled:opacity-50" />
                      {def.label}
                    </label>
                  );
                })}
              </div>
              <p className="text-[11px] text-zinc-500 mt-1.5">
                {clienteGerir
                  ? `${getObrigacoesAtivas(clienteGerir).length}/${catalogo.length} ativas nesta empresa — grava logo.`
                  : todasObrigacoes ? 'Todas estão visíveis. Desativa “Todas as Obrigações” para escolher.' : `${quadroVisiveis?.length ?? catalogo.length}/${catalogo.length} visíveis — cada alteração grava logo.`}
              </p>
            </div>
            <p className="text-[11px] text-zinc-500">Adicionar/apagar é permanente (localStorage + Firestore). Cada alteração confirma com “gravado”.</p>
          </div>
        )}
      </div>

      {/* Tabela — sem contorno: o fundo da página já delimita o quadro */}
      <div data-print-map data-guia="dashboard-mapa" className="bg-white rounded-[10px] overflow-hidden">
        <div className="overflow-auto max-h-[62vh] print:max-h-none print:overflow-visible">
          <table className="mapa-tabela w-full text-[13px] border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#4A4A4A] text-white text-[11px] tracking-wide">
                <th className="text-left font-semibold px-2 py-2 w-[280px] min-w-[220px] sticky left-0 bg-[#4A4A4A] z-20 border-r border-[#606060]">Cliente</th>
                {meses.map(m=> <th key={m} className="text-center font-semibold px-1 py-2 w-[56px] min-w-[48px] border-l border-[#606060]">{m}</th>)}
              </tr>
            </thead>
            <tbody>
              {showVazio ? (
                <tr><td colSpan={13} className="p-0">
                  {/* A tabela é mais larga que o telemóvel (13 colunas): o texto fica
                      preso à esquerda do viewport visível para não aparecer cortado. */}
                  <div className="sticky left-0 w-[calc(100vw-2rem)] max-w-full lg:static lg:w-full px-4 py-16 text-center">
                    <div className="text-zinc-500 text-sm">Nenhum cliente corresponde aos filtros.</div>
                    <div className="text-zinc-400 text-xs mt-1">Crie clientes na carteira ou limpe os filtros.</div>
                  </div>
                </td></tr>
              ) : clientesFiltrados.map(cli => {
                const isExpanded = expanded.has(cli.id);
                const ativasCli = getObrigacoesAtivas(cli);
                const linhasCli = linhasFiltradas.filter(l => ativasCli.includes(l.id));
                const editingObr = obrEditingId === cli.id;
                return (
                  <React.Fragment key={cli.id}>
                    <tr className="bg-[#ECECEC] border-t border-zinc-300">
                      <td className="px-1 py-1.5 sticky left-0 bg-[#ECECEC] z-[5] border-r border-zinc-300">
                        <div className="flex items-center gap-1.5">
                          <button onClick={()=>toggleCliente(cli.id)} className="inline-flex items-center gap-1.5 flex-1 min-w-0 text-left">
                            <span className="w-4 h-4 rounded-[3px] border border-zinc-400 bg-white flex items-center justify-center text-[11px] leading-none shrink-0">{isExpanded ? '−' : '+'}</span>
                            <span className="font-semibold text-[#0F172A] truncate">{cli.nome}</span>
                          </button>
                          <span className="text-[10px] text-zinc-500 shrink-0">{ativasCli.length}/{linhasDef.length}</span>
                          <button onClick={()=>setObrEditingId(editingObr ? null : cli.id)} title="Escolher obrigações deste cliente" className={`shrink-0 p-1 rounded hover:bg-zinc-300 ${editingObr ? 'bg-zinc-300' : ''}`}><ListChecks className="w-3.5 h-3.5 text-zinc-600" /></button>
                        </div>
                        {editingObr && (
                          <div className="mt-1.5 mb-1 bg-white rounded-lg border border-zinc-300 p-2">
                            <div className="flex flex-wrap gap-1.5">
                            {linhasDef.map(def => {
                              const on = ativasCli.includes(def.id);
                              return (
                                <span key={def.id} className={`inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full border text-[11px] transition-all duration-200 ${on ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-zinc-50 border-zinc-200 text-zinc-400'}`}>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input type="checkbox" checked={on} onChange={()=>toggleObrigacaoCliente(cli, def.id)} className="w-3.5 h-3.5 accent-emerald-600" />
                                    {def.label}
                                  </label>
                                  <button onClick={()=>handleDeleteObr(def.id)} title={`Apagar ${def.label} de todas as empresas`} className="p-0.5 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600"><Trash2 className="w-3 h-3" /></button>
                                </span>
                              );
                            })}
                            </div>
                            <div className="mt-2 flex gap-1.5">
                              <input value={novaObrCliLabel} onChange={e=>setNovaObrCliLabel(e.target.value)} placeholder="Nova obrigação (ex: Modelo 30)" className="flex-1 min-w-[160px] px-2 py-1.5 rounded-lg border border-zinc-300 bg-white text-[12px]" onKeyDown={e=>{ if(e.key==='Enter'){ if(!canEdit){ showToast('O seu cargo não permite gerir obrigações.'); return; } const v=novaObrCliLabel.trim(); if(v){ void addCatalogoDef(v).then(def=>{ setCatalogoState(getCatalogo()); setNovaObrCliLabel(''); showToast(`✓ “${def.label}” adicionada — gravado`); }).catch(err=> notificar((err as Error).message, 'erro')); } } }} />
                              <button onClick={()=>{ if(!canEdit){ showToast('O seu cargo não permite gerir obrigações.'); return; } const v=novaObrCliLabel.trim(); if(!v){notificar('Escreve o nome da obrigação', 'erro');return;} void addCatalogoDef(v).then(def=>{ setCatalogoState(getCatalogo()); setNovaObrCliLabel(''); showToast(`✓ “${def.label}” adicionada — gravado`); }).catch(err=> notificar((err as Error).message, 'erro')); }} className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-[12px] font-semibold">Adicionar</button>
                            </div>
                            <p className="text-[11px] text-zinc-500 mt-1.5">{ativasCli.length}/{linhasDef.length} ativas · o lixo apaga de todas as empresas</p>
                          </div>
                        )}
                      </td>
                      {meses.map((_, i)=> <td key={i} className="border-l border-zinc-200 bg-[#ECECEC]"></td>)}
                    </tr>
                    <AnimatePresence initial={false}>
                    {isExpanded && linhasCli.map(linha => (
                      <motion.tr key={linha.id} initial={{opacity:0, y:-6}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-6}} transition={{duration:0.28, ease:[0.4,0,0.2,1]}} className="border-t border-zinc-200 hover:bg-zinc-50/70">
                        <td className="px-2 py-1.5 pl-7 flex items-center gap-1.5 sticky left-0 bg-white z-[5] border-r border-zinc-200">
                          <span className="w-4 h-4 rounded-[3px] border border-zinc-300 bg-white flex items-center justify-center shrink-0">
                            <span className="w-2 h-2 rounded-[1px] bg-zinc-400 block" />
                          </span>
                          <span className="text-zinc-700 font-medium truncate">{linha.label}</span>
                        </td>
                        {meses.map((_, idx) => {
                          const mesNum = idx + 1;
                          const st = getCellStatus(cli, linha, mesNum, ano);
                          const cellBg = st==='concluido' ? 'bg-emerald-50' : st==='nao_aplica' ? 'bg-zinc-50' : '';
                          const permitido = mesPermitidoNaCelula(linha, mesNum);
                          return (
                            <td key={idx} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                              {permitido ? (
                                <button onClick={()=>toggleCell(cli, linha, mesNum)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1">
                                  {renderIcon(st, true)}
                                </button>
                              ) : (
                                <span className="inline-flex items-center justify-center py-1 text-zinc-300" title="Não se aplica — obrigação trimestral: só mar, jun, set e dez">⊘</span>
                              )}
                            </td>
                          );
                        })}
                      </motion.tr>
                    ))}
                    </AnimatePresence>
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Rodapé — botões + legenda (igual à imagem) */}
        <div data-print-toolbar className="flex flex-wrap items-center gap-2 px-3 py-2.5 bg-[#F1F1F1] border-t border-zinc-300 text-xs print:bg-white">
          <button onClick={e=>imprimirMapa(e,'Quadro Resumo de Obrigações')} className="px-3 py-1.5 rounded border border-zinc-400 bg-gradient-to-b from-white to-zinc-100 hover:from-zinc-50 hover:to-zinc-200 text-zinc-800 font-medium shadow-sm">Imprimir</button>

          <button onClick={handleExportPdf} className="px-3 py-1.5 rounded border border-[var(--accent)] bg-[var(--accent)] text-white font-medium shadow-sm hover:bg-blue-600">Exportar PDF</button>
          <button onClick={expandirTodos} className="px-3 py-1.5 rounded border border-zinc-400 bg-gradient-to-b from-white to-zinc-100 hover:from-zinc-50 hover:to-zinc-200 text-zinc-800 font-medium shadow-sm">Expandir todos</button>
          <button onClick={colapsarTodos} className="px-3 py-1.5 rounded border border-zinc-400 bg-gradient-to-b from-white to-zinc-100 hover:from-zinc-50 hover:to-zinc-200 text-zinc-800 font-medium shadow-sm">Colapsar todos</button>
          <div className="ml-auto flex flex-wrap items-center gap-4 text-[12px] text-zinc-700">
            <span className="inline-flex items-center gap-1.5"><span className="text-emerald-600 font-bold">✓</span> Concluído</span>
            <span className="inline-flex items-center gap-1.5"><span className="text-zinc-500 font-bold">⊘</span> Não se aplica</span>
            <span className="inline-flex items-center gap-1.5"><span className="text-zinc-400 font-bold">—</span> Sem registo</span>
          </div>
        </div>
      </div>

      {isEmptyGlobal && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 flex gap-2">
          <span className="font-bold">Sem dados:</span>
          <span>Cria o primeiro cliente para começar a preencher o quadro. As células mostram “—” até existir registo real; clicar numa célula cria a obrigação desse mês.</span>
        </div>
      )}
      <div className="text-[11px] text-zinc-500 px-1">
        Clica numa célula para alternar: — → ✓ → ⊘ → —. Cada clique grava logo. Filtros: cliente / gestor / ano / obrigação. O quadro guarda em Firestore e atualiza live para toda a equipa.
      </div>
    </div>
  );
}

// ─── Mapa de Controlo Contabilidade — 7 pilares por trimestre ──────────────
