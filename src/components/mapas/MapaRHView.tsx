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

export function MapaRHView({ clientes, obrigacoes, canEdit = true }: { clientes:GabineteCliente[]; obrigacoes:Obrigacao[]; canEdit?: boolean }) {
  const colabs = useGabineteColaboradores();
  const meses = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'] as const;

  // Pilares dinâmicos persistentes — editáveis
  type Pilar = { key: string; labelShort: string; labelFull: string; color: string; bgHeader: string; tipos: ObrigacaoTipo[] };
  const [pilaresRaw, setPilaresRaw] = useState<MapaPilarDef[]>(() => getMapaRHPilares());
  useEffect(()=>{
    const h=(e:Event)=>{ const d=(e as CustomEvent).detail as { items?: MapaPilarDef[] }|undefined; if(d?.items) setPilaresRaw(d.items as MapaPilarDef[]); else setPilaresRaw(getMapaRHPilares()); };
    window.addEventListener('estudo360:mapa-rh-updated', h as EventListener);
    return ()=>window.removeEventListener('estudo360:mapa-rh-updated', h as EventListener);
  },[]);
  const pilares: Pilar[] = pilaresRaw.map(p=> ({ key:p.id, labelShort:p.labelShort, labelFull:p.labelFull, color:'#374151', bgHeader:'bg-white', tipos:p.tipos }));
  const [showGerirRH, setShowGerirRH] = useState(false);
  const [showPilaresRH, setShowPilaresRH] = useState(false);
  const [novaRHLabel, setNovaRHLabel] = useState('');
  const [novaRHFull, setNovaRHFull] = useState('');
  const showToastRH=(m:string)=> notificar(m);
  const handleAddRH=async()=>{ const s=novaRHLabel.trim(); if(!s){notificar('Escreve o nome curto', 'erro');return;} try{ const d=await addMapaRHPilar(s, novaRHFull.trim()||s); setPilaresRaw(getMapaRHPilares()); setNovaRHLabel(''); setNovaRHFull(''); showToastRH(`✓ “${d.labelShort}” adicionado — gravado`);}catch(e:unknown){notificar((e as Error).message, 'erro');} };
  const handleDelRH=async(id:string)=>{
    const lab=pilaresRaw.find(p=>p.id===id)?.labelShort||id;
    const usos = obrigacoes.filter(o => !o.deletedAt && o.mapa === 'rh' && o.pilarId === id).length;
    if(!confirm(usos ? `Apagar “${lab}”? ${usos} registo(s) deixam de aparecer neste mapa (continuam em Obrigações).` : `Apagar “${lab}”?`))return;
    try{ await deleteMapaRHPilar(id); setPilaresRaw(getMapaRHPilares()); showToastRH(`✓ “${lab}” apagado — gravado`);}catch(e:unknown){notificar((e as Error).message, 'erro');}
  };

  const [obrEditingIdRH, setObrEditingIdRH] = useState<string | null>(null);
  const [novaPilarCliRH, setNovaPilarCliRH] = useState('');
  const togglePilarCliRH = async (cli: GabineteCliente, id: string) => {
    if (!canEdit) { showToastRH('O seu cargo não permite gerir obrigações.'); return; }
    try { await togglePilarCliente(cli, 'rh', id); showToastRH(`✓ ${cli.nome}: gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const addPilarCliRH = async (_cli: GabineteCliente) => {
    if (!canEdit) { showToastRH('O seu cargo não permite gerir obrigações.'); return; }
    const s = novaPilarCliRH.trim();
    if (!s) { notificar('Escreve o nome da obrigação', 'erro'); return; }
    try { await addMapaRHPilar(s, s); setNovaPilarCliRH(''); setPilaresRaw(getMapaRHPilares()); showToastRH(`✓ “${s}” adicionada a todas as empresas — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const delPilarCliRH = async (_cli: GabineteCliente, id: string, label: string) => {
    if (!canEdit) { showToastRH('O seu cargo não permite gerir obrigações.'); return; }
    if (!confirm(`Apagar “${label}” de todas as empresas? (os registos lançados continuam em Obrigações)`)) return;
    try { await deleteMapaRHPilar(id); setPilaresRaw(getMapaRHPilares()); showToastRH(`✓ “${label}” apagada — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const [ano, setAno] = useState<number>(new Date().getFullYear());
  const [trim, setTrim] = useState<string>(''); // '' = todos, '1'..'4'
  const [filtroCliente, setFiltroCliente] = useState('');
  const [gestor, setGestor] = useState<string>('');
  const [grupo, setGrupo] = useState<string>(''); // tag cliente
  const [filtroPilar, setFiltroPilar] = useState<string>(''); // tipo de tarefa = pilar
  const [filtroEstado, setFiltroEstado] = useState<string>(''); // '' todos | 'concluido' | 'nao_aplica'
  const [filtrosAbertos, setFiltrosAbertos] = useState(false);
  const [filtroRegime, setFiltroRegime] = useState<string>(''); // '' todos | 'isencao53'|'trimestral'|'mensal'
  const [rhVisiveis, setRhVisiveis] = useState<string[] | null>(()=> getMapaRHVisiveis());
  useEffect(()=>{
    const h=(e:Event)=>{ const d=(e as CustomEvent).detail as { ids?: string[] | null }|undefined; setRhVisiveis(d?.ids ?? getMapaRHVisiveis()); };
    window.addEventListener('estudo360:mapa-rh-visiveis-updated', h as EventListener);
    return ()=>window.removeEventListener('estudo360:mapa-rh-visiveis-updated', h as EventListener);
  },[]);
  const pilaresVisiveis = (()=>{
    if (filtroPilar) return pilares.filter(p=>p.key===filtroPilar);
    if (rhVisiveis !== null) return pilares.filter(p=> rhVisiveis.includes(p.key));
    return pilares;
  })();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const toggle = (id: string) => setCollapsed(prev => { const n=new Set(prev); if(n.has(id)) n.delete(id); else n.add(id); return n; });

  const visMeses = (() => {
    if (!trim) return [0,1,2,3,4,5,6,7,8,9,10,11];
    const t = parseInt(trim,10);
    if (t>=1 && t<=4) { const start=(t-1)*3; return [start,start+1,start+2]; }
    return [0,1,2,3,4,5,6,7,8,9,10,11];
  })();

  type MapaStatus = 'concluido'|'nao_aplica'|'sem_dados';
  const pilaresDoCliente = (cli: GabineteCliente): Pilar[] =>
    getPilaresCliente(cli, 'rh')
      .filter(p => p.ativo)
      .filter(p => !filtroPilar || p.id === filtroPilar)
      .filter(p => rhVisiveis === null || rhVisiveis.includes(p.id))
      .map(p => ({ key: p.id, labelShort: p.labelShort, labelFull: p.labelFull, color: '#374151', bgHeader: 'bg-white', tipos: p.tipos }));

  const legadoDe = (cli: GabineteCliente): Map<string, string> =>
    resolverPilarLegado(
      obrigacoes.filter(o => o.clienteId === cli.id),
      // Atribuição estável: usa TODOS os pilares definidos, mesmo os escondidos
      // na UI. Esconder uma coluna não pode reatribuir o histórico a outra.
      getPilaresCliente(cli, 'rh')
        .map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })),
    );

  const estadosChave = useMemo(() => estadosPorChave(obrigacoes), [obrigacoes]);
  // Índice célula→obrigação construído 1× por lista (antes: filtrava a lista
  // inteira e resolvia o legado do cliente em cada célula da grelha).
  const legadoPorCliente = useMemo(() => {
    const m = new Map<string, Map<string, string>>();
    for (const cli of clientes) m.set(cli.id, legadoDe(cli));
    return m;
  }, [obrigacoes, clientes, pilaresRaw]);
  const indiceCelulas = useMemo(
    () => construirIndiceCelulas(obrigacoes, 'rh', [...pilaresRaw.map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos }))], legadoPorCliente),
    [obrigacoes, pilaresRaw, legadoPorCliente],
  );
  const getStatus = (cli:GabineteCliente, pilar:Pilar, mes:number): MapaStatus => {
    const k = chaveDaCelula(cli.id, { id: pilar.key, label: pilar.labelShort, labelFull: pilar.labelFull, tipos: pilar.tipos }, ano, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    return estadoCelula(indiceCelulas.get(chaveCelula({ clienteId: cli.id, mapa: 'rh', refId: pilar.key, ano, mes })));
  };

  const unicos = useMemo(() => clientesUnicos(clientes), [clientes]);
  const clientesFiltrados = (() => {
    let list = filtrarClientesBase(unicos.visiveis, {
      texto: filtroCliente,
      gestorId: gestor || undefined,
      gestorNome: nomeGestor(colabs, gestor || undefined),
      grupo: grupo || undefined,
      regime: filtroRegime || undefined,
    });
    if (filtroEstado) {
      list = list.filter(c => {
        for (const pi of pilaresDoCliente(c)) {
          for (const mi of visMeses) {
            const mes = mi + 1;
            if (getStatus(c, pi, mes) === filtroEstado) return true;
          }
        }
        return false;
      });
    }
    return list;
  })();

  const [pendingRH, setPendingRH] = useState<Set<string>>(() => new Set());
  const toggleCell = async (cli:GabineteCliente, pilar:Pilar, mes:number) => {
    if (!canEdit) { showToastRH('O seu cargo não permite editar obrigações.'); return; }
    if (!mesPermitidoNaCelula({ id: pilar.key, labelShort: pilar.labelShort, labelFull: pilar.labelFull }, mes)) {
      showToastRH('Pilar trimestral: regista em mar, jun, set ou dez.'); return;
    }
    const key: CellKey = { clienteId: cli.id, mapa: 'rh', refId: pilar.key, ano, mes };
    const k = chaveCelula(key);
    if (pendingRH.has(k)) return;
    const mm = String(mes).padStart(2, '0');
    setPendingRH(prev => new Set(prev).add(k));
    try {
      const legado = legadoDe(cli);
      const existing = obterObrigacaoCelula(obrigacoes, key, pilar.tipos, legado);
      const payload = construirObrigacaoDaCelula(key, { id: pilar.key, label: pilar.labelShort, labelFull: pilar.labelFull, tipos: pilar.tipos }, { id: cli.id, nome: cli.nome }, existing);
      const apagarIds = idsDuplicadosCelula(key, pilar.tipos, legado, payload.id);
      await marcarObrigacaoEmTodoLado(payload, payload.estado, { apagarIds });
      logAudit('save_obrigacao_celula', `${pilar.labelShort} ${mm}/${ano} — ${cli.nome}`, {
        mapa: 'rh', pilarId: pilar.key, ano, mes, antes: existing?.estado ?? null, depois: payload.estado,
      }, cli.id);
      showToastRH(`✓ ${pilar.labelShort} ${mm}/${ano} — gravado`);
    } catch (e) {
      notificar(`Não gravou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    } finally {
      setPendingRH(prev => { const n = new Set(prev); n.delete(k); return n; });
    }
  };

  const renderIcon = (st:string, withBg=false) => {
    if(st==='concluido') return <span className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-emerald-600 text-white':'text-emerald-600 bg-emerald-50 border border-emerald-200'}`}>✓</span>;
    if(st==='sem_dados') return <span title="Sem registo — clica para registar" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-white text-zinc-400 border border-zinc-300':'text-zinc-400 bg-white border border-zinc-200'}`}>—</span>;
    return <span title="Não se aplica" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-zinc-200 text-zinc-500':'text-zinc-500 bg-zinc-50 border border-zinc-300'}`}>⊘</span>;
  };

  const exportCSV = () => {
    const rows:string[]=[]; const mesesVisiveis=visMeses.map(i=>meses[i]); const header=['Cliente','Nº','Pilar',...mesesVisiveis].join(';'); rows.push(header);
    for(const cli of clientesFiltrados){ for(const pi of pilaresDoCliente(cli)){ const cells=visMeses.map(mi=>{ const mes=mi+1; const st=getStatus(cli,pi,mes); const map:Record<MapaStatus,string>={concluido:'Concluído',nao_aplica:'Não se aplica',sem_dados:'—'}; return map[st]; }); rows.push([cli.nome, cli.nif||'', pi.labelFull, ...cells].join(';')); } }
    const csv=rows.join('\n'); const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`Mapa_RH_${ano}${trim?'_T'+trim:''}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const exportPDF = () => {
    const cab = ['Cliente', 'Pilar', ...visMeses.map(i => meses[i])];
    const linhas: string[][] = [];
    for (const cli of clientesFiltrados) {
      for (const pi of pilaresDoCliente(cli)) {
        linhas.push([cli.nome, pi.labelFull, ...visMeses.map(mi => simboloStatus(getStatus(cli, pi, mi + 1)))]);
      }
    }
    const pdf = new RelatorioPdf({
      titulo: 'Mapa RH',
      subtitulo: `Ano ${ano}${trim ? ` · T${trim}` : ''} · ${clientesFiltrados.length} cliente(s) · ${linhas.length} linha(s)`,
      escritorio: escritorioPdf(),
      paisagem: true,
      nomeFicheiro: `Mapa-RH-${ano}${trim ? `-T${trim}` : ''}`,
    });
    pdf.matriz(cab, linhas);
    pdf.nota('Cada célula guarda a obrigação do pilar no mês. ✓ concluído · ⊘ não se aplica · — sem registo.');
    pdf.save();
  };

  const grupos = Array.from(new Set(clientes.flatMap(c=> c.tags||[])));

  return (
    <div data-print-scope className="space-y-3">
      {/* Filtros do Mapa RH — rótulos próprios do RH (Nº Mapa RH, Pilar de RH, Regime IVA do cliente) */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm p-3 space-y-2.5">
        <div className="flex items-center gap-2">
          <CabecalhoFiltros aberto={filtrosAbertos} onToggle={() => setFiltrosAbertos(v => !v)} ativos={[filtroCliente, gestor, grupo, trim, filtroPilar, filtroEstado, filtroRegime].filter(Boolean).length} />
          {!filtrosAbertos && <span className="text-[11px] text-zinc-400">recolhidos — clica para abrir</span>}
        </div>
        <div className={filtrosAbertos ? 'space-y-2.5' : 'hidden'}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 items-end">
          <CampoFiltro label="Nº Mapa RH">
            <input value="5" readOnly aria-label="Nº do Mapa RH" className="w-full px-2 py-1.5 rounded border border-zinc-300 bg-zinc-50 text-sm text-center" />
          </CampoFiltro>
          <CampoFiltro label="Ano">
            <select value={String(ano)} onChange={e=>setAno(parseInt(e.target.value)||new Date().getFullYear())} className="w-full px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              {[ano-2,ano-1,ano,ano+1,ano+2].map(a=> <option key={a} value={String(a)}>{a}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Trimestre">
            <select value={trim} onChange={e=>setTrim(e.target.value)} className="w-full px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">—</option>
              <option value="1">1º Trimestre</option><option value="2">2º Trimestre</option><option value="3">3º Trimestre</option><option value="4">4º Trimestre</option>
            </select>
          </CampoFiltro>
          <div className="col-span-2 flex items-end gap-1.5">
            <button onClick={e=>imprimirMapa(e,'Mapa RH')} className="h-[34px] px-3 rounded border border-zinc-300 bg-white text-xs font-medium hover:bg-zinc-50">Imprimir</button>
            <button onClick={exportCSV} className="h-[34px] px-3 rounded border border-zinc-300 bg-white text-xs font-medium hover:bg-zinc-50">Exportar CSV</button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 items-end">
          <CampoFiltro label="Pesquisar cliente">
            <input value={filtroCliente} onChange={e=>setFiltroCliente(e.target.value)} placeholder="nome ou NIF…" className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm" />
          </CampoFiltro>
          <CampoFiltro label="Gestor">
            <select value={gestor} onChange={e=>setGestor(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              {colabs.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Grupo">
            <select value={grupo} onChange={e=>setGrupo(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              {grupos.map(g=> <option key={g} value={g}>{g}</option>)}
            </select>
          </CampoFiltro>
          <div className="flex items-end">
            <button onClick={()=>{ setFiltroCliente(''); setGestor(''); setGrupo(''); setTrim(''); setFiltroPilar(''); setFiltroEstado(''); setFiltroRegime(''); }} className="h-[34px] w-full px-3 rounded border border-zinc-300 bg-white text-xs hover:bg-zinc-50">Limpar filtros</button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 items-end">
          <CampoFiltro label="Pilar de RH" className="sm:col-span-1">
            <select value={filtroPilar} onChange={e=>setFiltroPilar(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm focus:ring-1 focus:ring-zinc-300 focus:border-zinc-400">
              <option value="">(todos os pilares)</option>
              {pilares.map(p=> <option key={p.key} value={p.key}>{p.labelFull}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Estado">
            <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="concluido">✓ Concluído</option>
              <option value="nao_aplica">⊘ Não se aplica</option>
            </select>
          </CampoFiltro>
          <CampoFiltro label="Regime IVA do cliente">
            <select value={filtroRegime} onChange={e=>setFiltroRegime(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="isencao53">Isenção 53</option>
              <option value="trimestral">Trimestral</option>
              <option value="mensal">Mensal</option>
            </select>
          </CampoFiltro>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200 mt-2">
          {canEdit && <button onClick={()=>setShowPilaresRH(true)} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50" title="Escolher pilares por empresa (nomes e visibilidade) — grava permanente">Pilares por empresa</button>}
          {canEdit && <button onClick={()=>setShowGerirRH(!showGerirRH)} className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${showGerirRH ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-[var(--accent)] text-white border-[var(--accent)] hover:bg-blue-600'}`} title="Adicionar, apagar e escolher pilares visíveis — grava permanente">
            <Plus className="w-3.5 h-3.5" /> Gerir pilares
          </button>}
          {rhVisiveis !== null && <span className="text-xs text-zinc-500 whitespace-nowrap">{rhVisiveis.length}/{pilares.length} visíveis</span>}
          {rhVisiveis === null && <span className="text-xs text-zinc-500 whitespace-nowrap">Todos visíveis</span>}
          <span className="ml-auto text-[11px] text-zinc-400 whitespace-nowrap">Cada alteração grava logo</span>
        </div>
        </div>
        {showGerirRH && (
          <div className="rounded-xl border border-zinc-300 bg-zinc-50 p-3 space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-zinc-900">Gerir pilares — Mapa RH</h4>
              <button onClick={()=>setShowGerirRH(false)} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap gap-2">
              <input value={novaRHLabel} onChange={e=>setNovaRHLabel(e.target.value)} placeholder="Nome curto (ex: Formação)" className="flex-1 min-w-[200px] max-w-[340px] px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm" />
              <input value={novaRHFull} onChange={e=>setNovaRHFull(e.target.value)} placeholder="Nome completo (opcional)" className="flex-1 min-w-[200px] max-w-[340px] px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm" />
              <button onClick={handleAddRH} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:bg-blue-600">Adicionar</button>
              <button onClick={()=>{ if(confirm('Repor pilares originais (6)?')){ void resetMapaRHPilares().then(()=> setPilaresRaw(getMapaRHPilares())); showToastRH('✓ Reposto — gravado'); } }} className="px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm">Repor</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {pilaresRaw.map(def=>(
                <span key={def.id} className="inline-flex items-center gap-1.5 pl-3 pr-1 py-1 rounded-full border bg-white text-sm shadow-sm">
                  <span className="font-medium text-zinc-800">{def.labelShort}</span>
                  <button onClick={()=>handleDelRH(def.id)} className="p-1 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600" title={`Apagar ${def.labelShort}`}><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              ))}
            </div>
            <div className="pt-2 border-t border-zinc-200">
              <p className="text-xs font-semibold text-zinc-600 mb-1.5">Visíveis no mapa (filtro global)</p>
              <div className="flex flex-wrap gap-1.5">
                {pilares.map(p=>{
                  const isVis = rhVisiveis === null || rhVisiveis.includes(p.key);
                  return (
                    <label key={p.key} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs cursor-pointer transition-colors ${isVis ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-zinc-200 text-zinc-400 line-through'}`}>
                      <input type="checkbox" checked={isVis} onChange={()=>{
                        const cur = rhVisiveis ? [...rhVisiveis] : pilares.map(x=>x.key);
                        const next = cur.includes(p.key) ? cur.filter(id=>id!==p.key) : [...cur, p.key];
                        if(next.length===pilares.length){ setMapaRHVisiveis(null); setRhVisiveis(null); showToastRH('✓ Todos visíveis — gravado'); }
                        else { setMapaRHVisiveis(next); setRhVisiveis(next); showToastRH('✓ Filtro gravado'); }
                      }} className="w-3.5 h-3.5 accent-emerald-600" />
                      {p.labelShort}
                    </label>
                  );
                })}
              </div>
            </div>
            <p className="text-[11px] text-zinc-500">Adicionar/apagar é permanente (localStorage + Firestore). Cada alteração confirma com “gravado”.</p>
          </div>
        )}
      </div>



      {/* Tabela — estilo Quadro Resumo: colunas JAN-DEZ fixas, linhas por pilar (dropdown filtra) */}
      <div data-print-map className="bg-white rounded-[10px] border border-zinc-300 shadow-sm overflow-hidden">
        <div className="overflow-auto max-h-[62vh]">
          <table className="mapa-tabela w-full text-[13px] border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#4A4A4A] text-white text-[11px] tracking-wide">
                <th className="text-left font-semibold px-2 py-2 w-[280px] min-w-[220px] sticky left-0 bg-[#4A4A4A] z-20 border-r border-[#606060]">Cliente</th>
                {visMeses.map(mi=> <th key={meses[mi]} className="text-center font-semibold px-1 py-2 w-[56px] min-w-[48px] border-l border-[#606060]">{meses[mi]}</th>)}
              </tr>
            </thead>
            <tbody>
              {clientesFiltrados.length===0 ? (
                <tr><td colSpan={visMeses.length+1} className="px-4 py-12 text-center text-sm text-zinc-500">Sem clientes para os filtros. Crie clientes ou limpe os filtros.</td></tr>
              ) : clientesFiltrados.map((cli, idx)=> {
                const isExpanded = !collapsed.has(cli.id);
                const pilaresCli = getPilaresCliente(cli, 'rh');
                const ativasCli = pilaresCli.filter(p => p.ativo).length;
                const editingObr = obrEditingIdRH === cli.id;
                return (
                  <React.Fragment key={cli.id}>
                    <tr className="bg-[#ECECEC] border-t border-zinc-300">
                      <td className="px-1 py-1.5 sticky left-0 bg-[#ECECEC] z-[5] border-r border-zinc-300">
                        <div className="flex items-center gap-1.5">
                          <button onClick={()=>toggle(cli.id)} className="inline-flex items-center gap-1.5 flex-1 min-w-0 text-left transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]">
                            <span className="w-4 h-4 rounded-[3px] border border-zinc-400 bg-white flex items-center justify-center text-[11px] leading-none shrink-0">{isExpanded ? '−' : '+'}</span>
                            <span className="text-[11px] text-zinc-500">SW{String(idx+1).padStart(3,'0')}</span>
                            <span className="font-semibold text-[#0F172A] truncate">{cli.nome}</span>
                          </button>
                          <span className="text-[10px] text-zinc-500 shrink-0">{ativasCli}/{pilaresCli.length}</span>
                          <button onClick={()=>setObrEditingIdRH(editingObr ? null : cli.id)} title="Escolher obrigações deste cliente" className={`shrink-0 p-1 rounded hover:bg-zinc-300 ${editingObr ? 'bg-zinc-300' : ''}`}><ListChecks className="w-3.5 h-3.5 text-zinc-600" /></button>
                        </div>
                        {editingObr && (
                          <div className="mt-1.5 mb-1 bg-white rounded-lg border border-zinc-300 p-2">
                            <div className="flex flex-wrap gap-1.5">
                              {pilaresCli.map(p => (
                                <span key={p.id} className={`inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full border text-[11px] transition-all duration-200 ${p.ativo ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-zinc-50 border-zinc-200 text-zinc-400'}`}>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input type="checkbox" checked={p.ativo} onChange={()=>togglePilarCliRH(cli, p.id)} className="w-3.5 h-3.5 accent-emerald-600" />
                                    {p.labelShort}
                                  </label>
                                  <button onClick={()=>delPilarCliRH(cli, p.id, p.labelShort)} title={`Apagar ${p.labelShort} de todas as empresas`} className="p-0.5 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600"><Trash2 className="w-3 h-3" /></button>
                                </span>
                              ))}
                            </div>
                            <div className="mt-2 flex gap-1.5">
                              <input value={novaPilarCliRH} onChange={e=>setNovaPilarCliRH(e.target.value)} placeholder="Nova obrigação (ex: Tesouraria)" className="flex-1 min-w-[160px] px-2 py-1.5 rounded-lg border border-zinc-300 bg-white text-[12px]" onKeyDown={e=>{ if(e.key==='Enter') void addPilarCliRH(cli); }} />
                              <button onClick={()=>addPilarCliRH(cli)} className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-[12px] font-semibold">Adicionar</button>
                            </div>
                            <p className="text-[11px] text-zinc-500 mt-1.5">{ativasCli}/{pilaresCli.length} ativas · o lixo apaga de todas as empresas</p>
                          </div>
                        )}
                      </td>
                      {visMeses.map(mi=> <td key={mi} className="border-l border-zinc-200 bg-[#ECECEC]"></td>)}
                    </tr>
                    
                    <AnimatePresence initial={false}>
                    {isExpanded && pilaresDoCliente(cli).map(pi=> (
                      <motion.tr key={pi.key} initial={{opacity:0, y:-6}} animate={{opacity:1, y:0}} exit={{opacity:0, y:-6}} transition={{duration:0.28, ease:[0.4,0,0.2,1]}} className="border-t border-zinc-200 hover:bg-zinc-50/70 transition-all duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]">
                        <td className="px-2 py-1.5 pl-7 flex items-center gap-1.5 sticky left-0 bg-white z-[5] border-r border-zinc-200">
                          <span className="w-4 h-4 rounded-[3px] border flex items-center justify-center shrink-0" style={{borderColor: pi.color, background: pi.color+'18'}}><span className="w-2 h-2 rounded-[1px] block" style={{background: pi.color}} /></span>
                          <span className="font-medium truncate" style={{color: pi.color}}>{pi.labelShort}</span>
                        </td>
                        {visMeses.map(mi=> {
                          const mes=mi+1; const st=getStatus(cli,pi,mes);
                          const cellBg = st==='concluido' ? 'bg-emerald-50' : st==='nao_aplica' ? 'bg-zinc-50' : '';
                          return (
                            <td key={mi} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                              {mesPermitidoNaCelula({ id: pi.key, labelShort: pi.labelShort, labelFull: pi.labelFull }, mes) ? (
                                <button onClick={()=>toggleCell(cli,pi,mes)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1">{renderIcon(st, true)}</button>
                              ) : (
                                <span className="inline-flex items-center justify-center py-1 text-zinc-300" title="Não se aplica — pilar trimestral: só mar, jun, set e dez">⊘</span>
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
        <div data-print-toolbar className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-[#F1F1F1] border-t border-zinc-300 text-xs">
          <div className="flex gap-1.5">
            <button onClick={e=>imprimirMapa(e,'Mapa RH')} className="px-3 py-1.5 rounded border border-zinc-400 bg-white">Imprimir</button>
            <button onClick={exportCSV} className="px-3 py-1.5 rounded border border-zinc-400 bg-white">Exportar CSV</button>
            <button onClick={exportPDF} className="px-3 py-1.5 rounded border border-[var(--accent)] bg-[var(--accent)] text-white">Exportar PDF</button>
            <button onClick={()=>{ const s=new Set<string>(); clientesFiltrados.forEach(c=>s.add(c.id)); setCollapsed(new Set()); }} className="hidden sm:inline-flex px-3 py-1.5 rounded border border-zinc-400 bg-white">Expandir todos</button>
            <button onClick={()=>setCollapsed(new Set(clientesFiltrados.map(c=>c.id)))} className="hidden sm:inline-flex px-3 py-1.5 rounded border border-zinc-400 bg-white">Colapsar todos</button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-700">
            <span className="inline-flex items-center gap-1.5"><span className="inline-flex w-5 h-5 items-center justify-center rounded bg-emerald-600 text-white font-bold text-[11px]">✓</span> Concluído</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-flex w-5 h-5 items-center justify-center rounded bg-zinc-200 text-zinc-500 font-bold text-[11px]">⊘</span> Não se aplica</span>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-zinc-500 px-1">Mapa de RH por gabinete isolado: cada célula guarda o estado de uma obrigação de RH (clica para alternar: — → ✓ → ⊘ → —). Linhas por pilar de RH, colunas por mês. Filtros por cliente, gestor, grupo, trimestre e estado.</p>

      {showPilaresRH && (
        <PilaresEditor mapa="rh" clientes={clientes} onClose={() => setShowPilaresRH(false)} onChanged={() => { setPilaresRaw(getMapaRHPilares()); }} />
      )}
    </div>
  );
}




// ─── Agenda — Fase 1 ────────────────────────────────────────────────────────
