import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Search, Plus, CheckSquare, Calendar, Lock, Building2, Trash2, Eye, EyeOff, Copy, Shield, ArrowRight, Sparkles, ChevronLeft, ChevronRight, Clock, Briefcase, MessageSquare, X, Send, Archive, Share2, Pencil, ListChecks, Image as ImageIcon, ImagePlus, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { useGabineteClientes, useGabineteTarefas, useGabineteObrigacoes, useGabineteCofre, useGabineteContactosGeral, useGabineteAlertas, useGabineteOcorrencias, useGabineteDocumentos, useGabineteColaboradores, useRegistoEmpresas } from './lib/useGabinete';
import { fundirClientesFantasma, apagarFichasOrfas } from './lib/dedupeAcao';
import { marcarObrigacaoEmTodoLado, marcarTarefaEmTodoLado } from './lib/obrigacaoEstado';
import { estadosPorChave, chaveObrigacao, chaveDaCelula } from './lib/obrigacaoIdentidade';
import { migrarAssuntosParaTarefasV1, linkColaboradorPorEmail, upsertCliente, deleteCliente, restaurarGabineteItem, purgarGabineteItem, purgarClienteDefinitivo, flushOutbox } from './lib/gabinete';
import { filterActive } from './lib/gabineteSelectors';
import { diasNoMes, inicioSemanaSegunda, diaValidoNoMes, primeiroDiaDoMes, itensOcultosNoDia, resumoDia } from './lib/agendaCalendario';
import { can, deriveRole } from './lib/permissions';
import { getSyncSnapshot, subscribeSync, type SyncSnapshot } from './lib/sync';
import { mesPermitidoNaCelula } from './lib/mapaCelulas';
import { prepararTarefa, ordenarTarefasPorHora } from './lib/tarefaEdit';
import { normalizarTabGabinete, TABS_GABINETE_VALIDAS } from './lib/gabineteTabs';
import { TarefaFormModal } from './components/TarefaFormModal';
import type { GabineteRole } from './lib/gabinetes';
import { auth } from './lib/firebase';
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
} from './lib/gabinete';
import { listEmpresas } from './lib/empresas';
import { getActiveGabineteId, getGabineteMeta, clearActiveGabineteAndReload } from './lib/gabinetes';
import { logAudit } from './lib/audit';
import { toast as notificar } from './lib/toast';
import PilaresEditor from './components/PilaresEditor';
import { Dashboard } from './components/mapas/Dashboard';
import { MapaControloView } from './components/mapas/MapaControloView';
import { MapaRHView } from './components/mapas/MapaRHView';
import { MapaGeralView } from './components/mapas/MapaGeralView';
import { obterObrigacaoCelula, obterObrigacoesCelula, estadoCelula, construirObrigacaoDaCelula, chaveCelula, resolverPilarLegado, type CellKey } from './lib/mapaCelulas';
import { RelatorioPdf } from './lib/reportPdf';
import { loadOfficeSettings } from './lib/officeSettings';
import { imprimirElemento } from './lib/printElement';
// Cofre simples (sem cifra) — Firestore só visível pela própria conta (gabinete/{uid}/cofre/*)
import GuiaSugestao from './components/GuiaSugestao';
import { gruposCofreDuplicadas } from './lib/cofreDedupe';
import { comprimirImagem, urlDaImagem, nomeFicheiroImagem, estimarGuardado, retirarImagemParaReciclagem, restaurarImagemDaReciclagem, purgarImagemDaReciclagem, contarImagensNaReciclagem, MAX_TOTAL_IMAGENS_BYTES, type ImagemComprimida } from './lib/cofreImagem';
import { clientesUnicos, filtrarClientesBase, nomeGestor, resolverClientesEmRegistos, unirObrigacoesAtivas, semRegistosApagados, fichasOrfas, filtrarPeloRegisto, idsForaDoRegisto } from './lib/mapaClientes';
import { nifAgrupavel } from './lib/nif';
import { alternarId, filtrarLinhasObrigacao } from './lib/obrigacoesUi';
import { rotuloAcesso, urlCurto } from './lib/cofreRotulos';
import { filtrarCofre } from './lib/cofreFiltro';
import type { ViewKey } from './lib/guias';
import { GabineteGallery, GABINET_FUNCTIONS, type GabTab, type GabineteTab } from './GabineteHub';
import VisaoGeralView from './VisaoGeralView';
import GabineteEquipa from './GabineteEquipa';

// Guia por tab interna visível do Gabinete (a sugestão muda conforme a tab ativa).
// As abas ocultas em gabineteTabs.ts não têm destino de guia visível.
const GAB_TAB_GUIA: Record<string, ViewKey> = {
  'mapa-geral': 'gab-mapa-geral',
  'mapa-controlo': 'gab-mapa-controlo',
  'mapa-rh': 'gab-mapa-rh',
  dashboard: 'gab-dashboard',
  'visao-geral': 'gab-visao-geral',
  equipa: 'gab-equipa',
  tarefas: 'gab-tarefas',
  cofre: 'gab-cofre',
  agenda: 'gab-agenda',
  obrigacoes: 'gab-obrigacoes',
  lixeira: 'gab-lixeira',
};

// ─── Layout ─────────────────────────────────────────────────────────────────

const VALID_GAB_TABS_SET = new Set<string>(TABS_GABINETE_VALIDAS);
export default function Gabinete({ tab: controlledTab, onTabChange, onStartTour, activeEmpresaId, activeEmpresaNome, onGoEmpresas, onSelectEmpresa }: { tab?: GabineteTab; onTabChange?: (t: GabineteTab) => void; onStartTour?: (v: ViewKey) => void; activeEmpresaId?: string | null; activeEmpresaNome?: string | null; onGoEmpresas?: () => void; onSelectEmpresa?: (id: string) => void }) {
  const [internalTab, setInternalTab] = useState<GabTab>('dashboard');
  // Âmbito dos mapas: por omissão TODOS os clientes (o filtro do cliente ativo
  // escondia os restantes e obrigava a trocar de empresa para ver o gabinete).
  const [ambitoMapas, setAmbitoMapas] = useState<'todos' | 'ativo'>('todos');
  const rawTab: GabineteTab = controlledTab ?? internalTab;
  // Aba oculta (ex.: link antigo) → mapa-geral; inválida → galeria.
  const tab: GabineteTab = (VALID_GAB_TABS_SET.has(rawTab) ? normalizarTabGabinete(rawTab) : 'gallery') as GabineteTab;
  const setTab = (onTabChange ?? setInternalTab) as (t: GabineteTab) => void;
  const activeFunction = tab === 'gallery' ? null : GABINET_FUNCTIONS.find((item) => item.id === tab);
  const clientesAll = useGabineteClientes();
  const tarefasAll = useGabineteTarefas();
  const obrigacoesAll = useGabineteObrigacoes();
  const cofre = useGabineteCofre();
  const contactosAll = useGabineteContactosGeral();
  const alertasAll = useGabineteAlertas();
  const ocorrenciasAll = useGabineteOcorrencias();
  const documentosAll = useGabineteDocumentos();
  // A Lista de Empresas manda: uma ficha do gabinete que já não está lá (empresa
  // apagada ou resto antigo) não aparece em mapas, listas nem contadores.
  // Fica só na Lixeira para poder ser limpa/recuperada.
  const refRegisto = useRegistoEmpresas();
  const foraDoRegisto = useMemo(() => idsForaDoRegisto(clientesAll, refRegisto), [clientesAll, refRegisto]);
  const foraDoRegistoDe = useCallback(
    <T extends { clienteId?: string }>(lista: T[]): T[] =>
      foraDoRegisto.size === 0 ? lista : lista.filter(x => !x.clienteId || !foraDoRegisto.has(x.clienteId)),
    [foraDoRegisto],
  );
  const clientes = useMemo(() => filtrarPeloRegisto(filterActive(clientesAll), refRegisto), [clientesAll, refRegisto]);
  // Uma só fonte de verdade para todos os menus: os mapas já colapsavam
  // duplicados, mas tarefas, cofre e agenda recebiam a lista crua.
  const unicosG = useMemo(() => clientesUnicos(clientes), [clientes]);
  const idUnico = unicosG.idUnico;
  const clientesVisiveis = unicosG.visiveis;
  const resolverId = useCallback((id?: string | null) => (id ? (idUnico.get(id) ?? id) : id), [idUnico]);
  // Fichas apagadas (Lixeira) não arrastam os seus registos: sem isto, as
  // tarefas/obrigações de um cliente apagado continuavam nas contagens e nas
  // listas, órfãs e sem forma de as alcançar.
  const idsApagados = useMemo(
    () => new Set(clientesAll.filter(c => c.deletedAt).map(c => c.id)),
    [clientesAll],
  );
  const semApagados = useCallback(
    <T extends { clienteId?: string }>(lista: T[]): T[] => semRegistosApagados(lista, idsApagados),
    [idsApagados],
  );
  // Registos guardados com o id de uma cópia passam a apontar para a ficha que
  // fica. Sem isto, esconder a cópia fazia as tarefas/obrigações dela
  // desaparecerem dos mapas até o utilizador fundir.
  const tarefasRaw = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(tarefasAll), idUnico))), [tarefasAll, idUnico, semApagados, foraDoRegistoDe]);
  const obrigacoesRaw = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(obrigacoesAll), idUnico))), [obrigacoesAll, idUnico, semApagados, foraDoRegistoDe]);
  const contactosAllAtivos = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(contactosAll), idUnico))), [contactosAll, idUnico, semApagados, foraDoRegistoDe]);
  const alertasAllAtivos = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(alertasAll), idUnico))), [alertasAll, idUnico, semApagados, foraDoRegistoDe]);
  const ocorrenciasAllAtivas = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(ocorrenciasAll), idUnico))), [ocorrenciasAll, idUnico, semApagados, foraDoRegistoDe]);
  const documentosAllAtivos = useMemo(() => foraDoRegistoDe(semApagados(resolverClientesEmRegistos(filterActive(documentosAll), idUnico))), [documentosAll, idUnico, semApagados, foraDoRegistoDe]);
  // `activeEmpresaId` é o id da empresa no registo; as coleções do gabinete
  // guardam o id da FICHA do cliente. Quando são diferentes (empresas migradas),
  // filtrar pelo id da empresa deixava agenda/tarefas/obrigações vazias.
  const activeClienteId = useMemo(() => {
    if (!activeEmpresaId) return null;
    const c = clientesAll.find(x => x.id === activeEmpresaId || x.empresaId === activeEmpresaId);
    return resolverId(c?.id ?? activeEmpresaId) ?? null;
  }, [activeEmpresaId, clientesAll, resolverId]);
  const tarefas = useMemo(() => activeClienteId ? tarefasRaw.filter(t => !t.clienteId || t.clienteId === activeClienteId) : tarefasRaw, [tarefasRaw, activeClienteId]);
  // O calendário fiscal nacional é transversal: continua visível mesmo com um
  // cliente escolhido, senão as linhas "Fiscal" da agenda desapareciam.
  const obrigacoes = useMemo(() => activeClienteId ? obrigacoesRaw.filter(o => o.origem === 'calendario_fiscal' || !o.clienteId || o.clienteId === activeClienteId) : obrigacoesRaw, [obrigacoesRaw, activeClienteId]);
  const contactosF = useMemo(() => activeClienteId ? contactosAllAtivos.filter(c => !c.clienteId || c.clienteId === activeClienteId) : contactosAllAtivos, [contactosAllAtivos, activeClienteId]);
  const alertasF = useMemo(() => activeClienteId ? alertasAllAtivos.filter(a => !a.clienteId || a.clienteId === activeClienteId) : alertasAllAtivos, [alertasAllAtivos, activeClienteId]);
  const ocorrenciasF = useMemo(() => activeClienteId ? ocorrenciasAllAtivas.filter(o => !o.clienteId || o.clienteId === activeClienteId) : ocorrenciasAllAtivas, [ocorrenciasAllAtivas, activeClienteId]);
  const documentosF = useMemo(() => activeClienteId ? documentosAllAtivos.filter(d => !d.clienteId || d.clienteId === activeClienteId) : documentosAllAtivos, [documentosAllAtivos, activeClienteId]);
  // Entradas do cofre guardadas com o id de uma cópia passam a apontar para a
  // ficha que fica — senão a mesma conta aparece duas vezes e o filtro falha.
  const cofreResolvido = useMemo(
    () => foraDoRegistoDe(semApagados(cofre.map(e => {
      const alvo = e.clienteId ? idUnico.get(e.clienteId) : undefined;
      return alvo ? { ...e, clienteId: alvo } : e;
    }))),
    [cofre, idUnico, semApagados, foraDoRegistoDe],
  );
  // Mapas: todos os clientes ou só o que está a trabalhar.
  const mapasComAmbito = tab === 'mapa-geral' || tab === 'dashboard' || tab === 'mapa-controlo' || tab === 'mapa-rh' || tab === 'obrigacoes';

  const soClienteAtivo = ambitoMapas === 'ativo' && !!activeClienteId;
  // Os mapas mostram as obrigações ativas de TODAS as cópias antes de fundir.
  const clientesMapasBase = useMemo(() => {
    const porManter = new Map<string, (typeof unicosG.grupos)[number]>(unicosG.grupos.map(g => [g.manter.id, g] as const));
    return clientesVisiveis.map(c => {
      const g = porManter.get(c.id);
      return g ? unirObrigacoesAtivas(c, g.apagar) : c;
    });
  }, [clientesVisiveis, unicosG]);
  const clientesMapas = useMemo(
    () => (soClienteAtivo ? clientesMapasBase.filter((c) => c.id === activeClienteId) : clientesMapasBase),
    [clientesMapasBase, soClienteAtivo, activeClienteId],
  );
  const tarefasMapas = soClienteAtivo ? tarefas : tarefasRaw;
  const obrigacoesMapas = soClienteAtivo ? obrigacoes : obrigacoesRaw;
  const colaboradores = useGabineteColaboradores();
  // Cargo do utilizador no gabinete ativo (dono = admin; membro sem role = contabilista).
  const [role, setRole] = useState<GabineteRole | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    const carregar = async () => {
      const id = getActiveGabineteId();
      const uid = auth.currentUser?.uid ?? null;
      const cacheKey = id && uid ? `estudo360:v1:gabRole:${id}:${uid}` : '';
      if (cacheKey) {
        try { const raw = localStorage.getItem(cacheKey); if (raw) setRole(JSON.parse(raw)?.data ?? raw as GabineteRole); } catch {}
      }
      for (let tentativa = 0; tentativa < 3; tentativa++) {
        try {
          const meta = id ? await getGabineteMeta(id) : null;
          if (cancelled) return;
          const r = deriveRole(meta, uid);
          setRole(r);
          if (cacheKey && r) { try { localStorage.setItem(cacheKey, JSON.stringify({ v: 1, data: r })); } catch {} }
          return;
        } catch {
          if (tentativa < 2) await new Promise((res) => setTimeout(res, 400 * (tentativa + 1)));
        }
      }
      if (!cancelled) setRole(null);
    };
    void carregar();
    const onSwitch = () => { setRole(null); void carregar(); };
    window.addEventListener('estudo360:gabinete-switch', onSwitch as EventListener);
    return () => { cancelled = true; window.removeEventListener('estudo360:gabinete-switch', onSwitch as EventListener); };
  }, []);
  // Até o cargo estar resolvido, assume o mínimo (nunca admin por omissão).
  // rolePronto distingue "ainda a carregar" de "sem cargo": sem isto, um admin
  // via "Sem permissão" durante ~1s ao recarregar numa vista restrita.
  const effectiveRole: GabineteRole = role ?? 'estagiaria';
  const rolePronto = role !== null;
  // Fusão automática de duplicados: sem botões, sem perguntas. Os grupos fortes
  // (NIF ou contacto em comum) fundem-se sozinhos na ficha mais completa; as
  // cópias vão para a Lixeira (reversível). Grupos só por nome ficam colapsados
  // na lista, sem fundir — confirmar à mão seria preciso e o utilizador não quer.
  const fusaoAutoRef = useRef<string>('');
  useEffect(() => {
    if (!can(effectiveRole, 'editar-clientes')) return;
    const fortes = unicosG.grupos.filter(g => !g.fraco);
    if (fortes.length === 0) return;
    const assinatura = fortes.map(g => `${g.manter.id}:${g.apagar.map(a => a.id).join(',')}`).join('|');
    if (fusaoAutoRef.current === assinatura) return;
    fusaoAutoRef.current = assinatura;
    (async () => {
      try {
        const r = await fundirClientesFantasma(fortes);
        if (r.apagadas > 0) {
          notificar(r.apagadas === 1
            ? '1 ficha repetida fundida automaticamente.'
            : `${r.apagadas} fichas repetidas fundidas automaticamente.`);
        }
      } catch {
        fusaoAutoRef.current = '';
      }
    })();
  }, [unicosG, effectiveRole]);
  // Indicador de sincronização — escritas locais primeiro, outbox com repetição.
  const [sync, setSync] = useState<SyncSnapshot>(() => getSyncSnapshot());
  React.useEffect(() => subscribeSync(() => setSync(getSyncSnapshot())), []);
  React.useEffect(() => {
    const retry = () => { if (getSyncSnapshot().queued > 0) flushOutbox().catch(()=>{}); };
    window.addEventListener('online', retry);
    const iv = window.setInterval(retry, 45000);
    retry();
    return () => { window.removeEventListener('online', retry); window.clearInterval(iv); };
  }, []);
  React.useEffect(() => { migrarAssuntosParaTarefasV1().catch(()=>{}); import('./lib/firebase').then(m=>{ const uid = m.auth?.currentUser?.uid; const email = m.auth?.currentUser?.email; if(uid && email) linkColaboradorPorEmail(email, uid).catch(()=>{}); }).catch(()=>{}); }, []);
  // Catálogos (obrigações/pilares) e filtros: leitura live do Firestore — sem isto
  // um pilar adicionado só existia no localStorage deste browser.
  React.useEffect(() => {
    let stop = startGabineteMetaSync();
    const onSwitch = () => { try { stop(); } catch {} stop = startGabineteMetaSync(); };
    window.addEventListener('estudo360:gabinete-switch', onSwitch as EventListener);
    return () => {
      window.removeEventListener('estudo360:gabinete-switch', onSwitch as EventListener);
      try { stop(); } catch {}
    };
  }, []);
  const clienteAtivo = useMemo(() => {
    if (!activeEmpresaId) return null;
    const gc = clientes.find(c => c.id === activeClienteId || c.empresaId === activeEmpresaId);
    if (gc) return gc;
    // Ainda só existe na Lista de Empresas — mostra os dados reais do record
    // enquanto a ficha do gabinete é criada (efeito abaixo).
    try {
      const er = listEmpresas().find(e => e.id === activeEmpresaId);
      if (er) {
        return {
          id: er.id, nome: er.nome || '—', nif: er.nif || '',
          estado: 'ativo' as const, empresaId: er.id,
          createdAt: er.createdAt || Date.now(), updatedAt: er.updatedAt || Date.now(),
        } as unknown as GabineteCliente;
      }
    } catch {}
    return null;
  }, [clientes, activeEmpresaId, activeClienteId]);

  // Cliente que só existe na Lista de Empresas: cria a ficha real no gabinete
  // (idempotente) para Visão Geral, tarefas e obrigações usarem o mesmo registo.
  React.useEffect(() => {
    if (!activeEmpresaId || !can(effectiveRole, 'editar-clientes')) return;
    if (clientesAll.some(c => c.id === activeEmpresaId || c.empresaId === activeEmpresaId)) return;
    const er = listEmpresas().find(e => e.id === activeEmpresaId);
    if (!er) return;
    const nif = nifAgrupavel(er.nif);
    const porNif = nif ? clientesAll.find(c => nifAgrupavel(c.nif) === nif) : undefined;
    if (porNif) {
      if (porNif.empresaId !== er.id) upsertCliente({ ...porNif, empresaId: er.id, updatedAt: Date.now() }).catch(() => {});
      return;
    }
    upsertCliente({
      id: er.id,
      nome: er.nome || 'Sem nome',
      nif: er.nif || '',
      tipoEntidade: 'LDA',
      regimeIva: 'trimestral',
      estado: 'ativo',
      empresaId: er.id,
      createdAt: er.createdAt || Date.now(),
      updatedAt: Date.now(),
    } as GabineteCliente).catch(() => {});
  }, [activeEmpresaId, clientesAll, effectiveRole]);

  // Por defeito, se o App não passar callback, navega para o dashboard (no-op)
  const startTour = (v: ViewKey) => onStartTour?.(v);
  const activeGabineteLabel = (() => {
    try { const v = getActiveGabineteId(); return v; } catch { return null; }
  })();
  const activeGabineteIdForHeader = activeGabineteLabel;
  const [activeGabineteNome, setActiveGabineteNome] = useState<string | null>(() => {
    try {
      const off = loadOfficeSettings();
      if (off?.nome?.trim()) return off.nome.trim();
    } catch {}
    return null;
  });
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const id = activeGabineteIdForHeader;
      if (!id) return;
      try {
        const meta = await getGabineteMeta(id);
        if (!cancelled && meta?.nome) setActiveGabineteNome(meta.nome);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [activeGabineteIdForHeader]);
  // Na galeria também há guia (antes não havia pill nenhuma: a vista 'gabinete'
  // está excluída no App e aqui guideView era null).
  const guideView = tab === 'gallery' ? 'gabinete' : GAB_TAB_GUIA[tab];
  const functionLabel = activeFunction?.label ?? 'Centro de operação';
  const functionDesc = activeFunction?.desc ?? 'Escolha uma função para começar';
  const goFunction = (target: GabTab) => setTab(target);

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-6 text-zinc-900">
      {/* Guia escondido — só acessível pela bola do AI Contabilista (MiniDock), em todas as páginas */}
      {guideView && <div className="hidden-dock-triggers"><GuiaSugestao view={guideView} onStart={startTour} /></div>}

      {activeEmpresaNome && (
        <div className="mx-auto max-w-[1400px] px-4 sm:px-6 pt-3">
          <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm flex items-center gap-2">
            <span className="font-semibold text-[var(--accent)]">A trabalhar: {activeEmpresaNome}</span>
            <span className="text-zinc-500">
              {mapasComAmbito && !soClienteAtivo
                ? '— os mapas mostram todos os clientes; agenda e tarefas continuam neste cliente.'
                : '— agenda, tarefas e obrigações filtradas para este cliente.'}
            </span>
          </div>
        </div>
      )}

      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-6">
        {mapasComAmbito && (
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-[800] uppercase tracking-[1.2px] text-zinc-500">Mostrar</span>
            <button
              type="button"
              onClick={() => setAmbitoMapas('todos')}
              aria-pressed={!soClienteAtivo}
              className={`px-3 py-1.5 rounded-full text-[12px] font-[700] border transition-colors ${!soClienteAtivo ? 'bg-[var(--accent)] text-white border-[var(--accent)]' : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'}`}
            >
              Todos os clientes ({clientesUnicos(clientes).visiveis.length})
            </button>
            <button
              type="button"
              onClick={() => setAmbitoMapas('ativo')}
              disabled={!activeClienteId}
              aria-pressed={soClienteAtivo}
              className={`px-3 py-1.5 rounded-full text-[12px] font-[700] border transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${soClienteAtivo ? 'bg-[var(--accent)] text-white border-[var(--accent)]' : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'}`}
            >
              {activeEmpresaNome || 'Cliente ativo'}
            </button>
          </div>
        )}
        {tab === 'gallery' && <GabineteGallery onOpen={goFunction} />}
        {tab !== 'gallery' && (
          <>
            {tab === 'visao-geral' && (!activeEmpresaId ? <EscolherCliente clientes={clientesVisiveis} onSelect={onSelectEmpresa} onGoEmpresas={onGoEmpresas} /> : <VisaoGeralView cliente={clienteAtivo} contactos={contactosF} alertas={alertasF} ocorrencias={ocorrenciasF} tarefas={tarefas} obrigacoes={obrigacoes} cofre={cofreResolvido} documentos={documentosF} colaboradores={colaboradores} role={effectiveRole} onGo={(tab)=>setTab(tab as GabineteTab)} onOpenCofre={()=>setTab('cofre')} />)}
            {tab === 'mapa-geral' && <MapaGeralView clientes={clientesMapas} obrigacoes={obrigacoesMapas} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'dashboard' && <Dashboard clientes={clientesMapas} tarefas={tarefasMapas} obrigacoes={obrigacoesMapas} cofre={cofreResolvido} onGo={goFunction} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'mapa-rh' && <MapaRHView clientes={clientesMapas} obrigacoes={obrigacoesMapas} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'mapa-controlo' && <MapaControloView clientes={clientesMapas} obrigacoes={obrigacoesMapas} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'tarefas' && (!activeEmpresaId ? <EscolherCliente clientes={clientesVisiveis} onSelect={onSelectEmpresa} onGoEmpresas={onGoEmpresas} /> : <TarefasView tarefas={tarefas} clientes={clientesVisiveis} obrigacoes={obrigacoes} activeEmpresaId={activeClienteId} activeEmpresaNome={activeEmpresaNome} canDelete={can(effectiveRole, 'apagar')} canGerirObrigacoes={can(effectiveRole, 'gerir-obrigacoes')} />)}
            {tab === 'equipa' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : ((can(effectiveRole, 'gerir-equipa') || can(effectiveRole, 'gerir-acessos')) ? <GabineteEquipa role={effectiveRole} /> : <SemPermissao titulo="Equipa" />))}
            {tab === 'agenda' && <AgendaView tarefas={tarefas} obrigacoes={obrigacoes} alertas={alertasF} clientes={clientesVisiveis} activeEmpresaId={activeClienteId} activeEmpresaNome={activeEmpresaNome} canDelete={can(effectiveRole, 'apagar')} />}
            {tab === 'obrigacoes' && <ObrigacoesView obrigacoes={obrigacoesMapas} clientes={clientesMapas} activeEmpresaId={soClienteAtivo ? activeClienteId : null} canGerirObrigacoes={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'lixeira' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : (can(effectiveRole, 'restaurar') ? <LixeiraView clientesAll={clientesAll} tarefasAll={tarefasAll} obrigacoesAll={obrigacoesAll} contactosAll={contactosAll} alertasAll={alertasAll} ocorrenciasAll={ocorrenciasAll} documentosAll={documentosAll} cofreAll={cofre} canPurgar={can(effectiveRole, 'purgar')} canVerCofre={can(effectiveRole, 'ver-cofre')} canLimparOrfas={can(effectiveRole, 'editar-clientes')} /> : <SemPermissao titulo="Lixeira" />))}
            {tab === 'cofre' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : (can(effectiveRole, 'ver-cofre') ? <CofreView cofre={cofreResolvido} clientes={clientes} canDelete={can(effectiveRole, 'apagar')} canEdit={can(effectiveRole, 'editar-cofre')} /> : <SemPermissao titulo="Cofre" />))}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
function Kpi({ label, value, sub, icon: Icon, tone = 'blue' }: { label:string; value:string|number; sub?:string; icon: React.ElementType; tone?: string }) {
  const tones: Record<string,string> = {
    blue: 'bg-blue-50 text-blue-600 border-blue-200',
    amber: 'bg-amber-50 text-amber-600 border-amber-200',
    emerald: 'bg-emerald-50 text-emerald-600 border-emerald-200',
    rose: 'bg-rose-50 text-rose-600 border-rose-200',
    zinc: 'bg-zinc-50 text-zinc-600 border-zinc-200',
  };
  return (
    <div className={`rounded-2xl border p-4 bg-white ${tones[tone] ?? tones.blue} border-current/20`}>
      <div className="flex items-start justify-between">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center border ${tones[tone]}`}>
          <Icon className="w-4 h-4" />
        </div>
        <span className="text-2xl font-bold text-zinc-900">{value}</span>
      </div>
      <div className="mt-3 text-sm font-medium text-zinc-900">{label}</div>
      {sub && <div className="text-xs text-zinc-500">{sub}</div>}
    </div>
  );
}

/** Campo de filtro com etiqueta por cima — evita textos sobrepostos nos mapas. */
function AgendaView({ tarefas, obrigacoes, alertas, clientes, activeEmpresaId, activeEmpresaNome, canDelete = true }: { tarefas: Tarefa[]; obrigacoes: Obrigacao[]; alertas: AlertaGabinete[]; clientes: GabineteCliente[]; activeEmpresaId?: string | null; activeEmpresaNome?: string | null; canDelete?: boolean }) {
  // Agenda com padding extra no mobile para não tapar com a pill

  const [cur, setCur] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [sel, setSel] = useState<number | null>(() => new Date().getDate());
  const [form, setForm] = useState<Partial<Tarefa>>({ tipo: 'tarefa', prioridade: 'media', estado: 'todo' });
  const [formAberto, setFormAberto] = useState(false);
  const anoCur = cur.getFullYear();
  const mesCur = cur.getMonth() + 1;
  const daysInMonth = diasNoMes(anoCur, mesCur);
  const startMon = inicioSemanaSegunda(anoCur, mesCur);
  // Mudar de mês mantém o dia só se ele existir; "Hoje" escolhe o dia real.
  const moverMes = (delta: number) => {
    const n = primeiroDiaDoMes(anoCur, mesCur, delta);
    setCur(n);
    setSel(s => diaValidoNoMes(s, n.getFullYear(), n.getMonth() + 1));
  };
  const irHoje = () => {
    const h = new Date();
    setCur(new Date(h.getFullYear(), h.getMonth(), 1));
    setSel(h.getDate());
  };
  const eventsByDay = useMemo(() => {
    const map: Record<number, { tarefas: Tarefa[]; obrs: Obrigacao[]; alertas: AlertaGabinete[] }> = {};
    const add = (d: number, t?: Tarefa, o?: Obrigacao, a?: AlertaGabinete) => {
      if (!map[d]) map[d] = { tarefas: [], obrs: [], alertas: [] };
      if (t) map[d].tarefas.push(t);
      if (o) map[d].obrs.push(o);
      if (a) map[d].alertas.push(a);
    };
    const y = cur.getFullYear(), m = cur.getMonth();
    tarefas.forEach(t => { if (!t.dataVencimento) return; const d = new Date(t.dataVencimento); if (d.getFullYear()===y && d.getMonth()===m) add(d.getDate(), t); });
    obrigacoes.forEach(o => { const d = new Date(o.vencimento); if (d.getFullYear()===y && d.getMonth()===m) add(d.getDate(), undefined, o); });
    alertas.forEach(a => { if (!a.vencimento || (a.estado ?? 'aberto') !== 'aberto') return; const d = new Date(a.vencimento); if (d.getFullYear()===y && d.getMonth()===m) add(d.getDate(), undefined, undefined, a); });
    // Tarefas do dia ordenadas pela hora (as sem hora ficam no fim).
    Object.values(map).forEach(ev => ev.tarefas.sort(ordenarTarefasPorHora));
    return map;
  }, [tarefas, obrigacoes, alertas, cur]);
  const selEvents = sel ? (eventsByDay[sel] || { tarefas: [], obrs: [], alertas: [] }) : { tarefas: [], obrs: [], alertas: [] };

  // Criar/editar/apagar tarefas e lembretes vive aqui (a tab Tarefas saiu da navegação).
  const abrirNova = () => {
    const base: Partial<Tarefa> = { tipo: 'tarefa', prioridade: 'media', estado: 'todo' };
    if (sel) base.dataVencimento = new Date(anoCur, mesCur - 1, sel).getTime();
    setForm(base);
    setFormAberto(true);
  };
  const abrirEdicao = (t: Tarefa) => { setForm({ ...t }); setFormAberto(true); };
  const fecharForm = () => { setFormAberto(false); setForm({ tipo: 'tarefa', prioridade: 'media', estado: 'todo' }); };
  const guardar = async () => {
    const original = form.id ? tarefas.find(t => t.id === form.id) : undefined;
    const r = prepararTarefa(form, { clientes, activeEmpresaId, activeEmpresaNome }, original, newTarefaId);
    if (!r.ok || !r.tarefa) { notificar(r.erro || 'Título obrigatório', 'erro'); return; }
    try {
      await upsertTarefa(r.tarefa);
      fecharForm();
      notificar('✓ Tarefa guardada');
    } catch (e) {
      notificar(`Não guardou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    }
  };
  const apagar = async (t: Tarefa) => {
    if (!confirm(`Apagar a tarefa “${t.titulo}”? Vai para a Lixeira e pode ser restaurada.`)) return;
    try {
      await deleteTarefa(t.id);
      notificar('✓ Tarefa apagada — está na Lixeira');
    } catch (e) {
      notificar(`Não apagou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    }
  };

  const weekDays = ['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
  const mesLabel = cur.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  const totalSel = selEvents.tarefas.length + selEvents.obrs.length + selEvents.alertas.length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 data-guia="agenda-mes" className="text-lg font-bold capitalize flex items-center gap-2"><Calendar className="w-5 h-5 text-[var(--accent)]" /> {mesLabel}</h2>
        <div className="flex flex-wrap gap-1 items-center">
          <button onClick={() => moverMes(-1)} aria-label="Mês anterior" className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50"><ChevronLeft className="w-4 h-4" /></button>
          <button onClick={irHoje} className="px-3 py-2 rounded-xl border border-zinc-200 bg-white text-sm hover:bg-zinc-50">Hoje</button>
          <button onClick={() => moverMes(1)} aria-label="Mês seguinte" className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50"><ChevronRight className="w-4 h-4" /></button>
          <button type="button" onClick={abrirNova} className="ml-1 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm font-medium flex items-center gap-2"><Plus className="w-4 h-4" /> Nova tarefa</button>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-zinc-200 p-4">
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-zinc-500 mb-2">{weekDays.map(w=> <div key={w} className="py-2">{w}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({length: startMon}).map((_,i)=> <div key={'e'+i} className="min-h-[84px]" />)}
            {Array.from({length: daysInMonth}).map((_,i)=> {
              const d = i+1;
              const ev = eventsByDay[d];
              const resumo = resumoDia(ev);
              const count = resumo.total;
              const ocultos = itensOcultosNoDia(ev);
              const isSel = sel===d;
              const hoje = new Date();
              const isToday = hoje.getFullYear()===anoCur && hoje.getMonth()+1===mesCur && hoje.getDate()===d;
              const resumoAria = count===0 ? 'sem itens' : [
                resumo.tarefas ? `${resumo.tarefas} tarefa${resumo.tarefas===1 ? '' : 's'}` : '',
                resumo.obrs ? `${resumo.obrs} obrigaç${resumo.obrs===1 ? 'ão' : 'ões'}` : '',
                resumo.alertas ? `${resumo.alertas} alerta${resumo.alertas===1 ? '' : 's'}` : '',
              ].filter(Boolean).join(', ');
              return (
                <button key={d} onClick={()=>setSel(d)} aria-label={`${d} de ${mesLabel} — ${resumoAria}`} aria-pressed={isSel} className={`min-h-[84px] rounded-xl border text-left p-2 flex flex-col gap-1 transition ${isSel ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow' : isToday ? 'bg-blue-50 border-blue-200' : 'bg-white border-zinc-200 hover:bg-zinc-50'}`}>
                  <span className={`text-sm font-bold ${isSel ? 'text-white' : isToday ? 'text-[var(--accent)]' : 'text-zinc-900'}`}>{d}</span>
                  {count>0 && (
                    <>
                      {/* Telemóvel: a coluna é estreita de mais para texto — mostra a contagem por tipo, sem cortar palavras. */}
                      <div className="flex flex-col items-start gap-0.5 sm:hidden" aria-hidden="true">
                        {resumo.tarefas>0 && <span className={`inline-flex items-center gap-0.5 rounded-full px-1 py-0.5 text-[10px] font-bold leading-none tabular-nums ${isSel ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}><span className={`w-1.5 h-1.5 rounded-full ${isSel ? 'bg-white' : 'bg-amber-500'}`} />{resumo.tarefas}</span>}
                        {resumo.obrs>0 && <span className={`inline-flex items-center gap-0.5 rounded-full px-1 py-0.5 text-[10px] font-bold leading-none tabular-nums ${isSel ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}><span className={`w-1.5 h-1.5 rounded-full ${isSel ? 'bg-white' : 'bg-emerald-600'}`} />{resumo.obrs}</span>}
                        {resumo.alertas>0 && <span className={`inline-flex items-center gap-0.5 rounded-full px-1 py-0.5 text-[10px] font-bold leading-none tabular-nums ${isSel ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'}`}><span className={`w-1.5 h-1.5 rounded-full ${isSel ? 'bg-white' : 'bg-rose-500'}`} />{resumo.alertas}</span>}
                      </div>
                      <div className="hidden sm:block space-y-0.5">
                        {ev.tarefas.slice(0,2).map(t=> <div key={t.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>{t.horaVencimento ? `${t.horaVencimento} ` : ''}{t.titulo.slice(0,18)}</div>)}
                        {ev.obrs.slice(0,2).map(o=> <div key={o.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>{o.tipo.toUpperCase()}</div>)}
                        {ev.alertas.slice(0,2).map(a=> <div key={a.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'}`}>{a.texto.slice(0,18)}</div>)}
                        {ocultos>0 && <div className={`text-[10px] ${isSel? 'text-white/70':'text-zinc-500'}`}>+{ocultos} mais</div>}
                      </div>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <h3 data-guia="agenda-dia" className="font-semibold flex items-center gap-2">{sel ? `${sel} de ${mesLabel}` : 'Seleciona um dia'} {sel && <span className="text-xs font-normal text-zinc-500">({totalSel} itens)</span>}</h3>
          {!sel ? <div className="py-12 text-center text-sm text-zinc-500">Clique num dia do calendário</div> : (totalSel===0 ? (
            <div className="py-10 text-center text-sm text-zinc-500 border-2 border-dashed border-zinc-200 rounded-xl mt-3">
              Nada para este dia.
              <div className="mt-3">
                <button type="button" onClick={abrirNova} className="px-3 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-700 hover:bg-zinc-50">Nova tarefa para {sel}/{mesCur}</button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 mt-3">
              {selEvents.tarefas.map(t=> (
                <div key={t.id} className="p-3 rounded-xl border border-zinc-200 hover:bg-zinc-50">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium flex items-center gap-2 flex-wrap">
                        {t.horaVencimento && <span className="text-[11px] font-[800] tabular-nums px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800">{t.horaVencimento}</span>}
                        <span className={t.estado === 'done' ? 'line-through text-zinc-400' : ''}>{t.titulo}</span>
                      </div>
                      {t.descricao && <div className="text-xs text-zinc-500 mt-0.5">{t.descricao}</div>}
                      <div className="text-xs text-zinc-500 mt-0.5">{t.clienteNome||'—'} • {t.tipo} • {t.prioridade} • {t.estado}</div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      {t.estado !== 'done' && <button type="button" onClick={() => void marcarTarefaEmTodoLado(t, true)} aria-label={`Marcar “${t.titulo}” como feito`} title="Marcar como feito" className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50"><CheckSquare className="w-4 h-4" /></button>}
                      <button type="button" onClick={() => abrirEdicao(t)} aria-label={`Editar “${t.titulo}”`} title="Editar tarefa" className="p-1.5 rounded-lg text-zinc-500 hover:bg-zinc-100"><Pencil className="w-4 h-4" /></button>
                      {canDelete && <button type="button" onClick={() => void apagar(t)} aria-label={`Apagar “${t.titulo}”`} title="Apagar tarefa" className="p-1.5 rounded-lg text-zinc-500 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="w-4 h-4" /></button>}
                    </div>
                  </div>
                </div>
              ))}
              {selEvents.obrs.map(o=> (
                <div key={o.id} className="p-3 rounded-xl border border-amber-200 bg-amber-50/50">
                  <div className="text-sm font-medium">{o.titulo}</div>
                  <div className="text-xs text-zinc-600">{o.clienteNome||'—'} • {o.tipo} • {o.estado}</div>
                </div>
              ))}
              {selEvents.alertas.map(a=> (
                <div key={a.id} className="p-3 rounded-xl border border-rose-200 bg-rose-50/50">
                  <div className="text-sm font-medium">{a.texto}</div>
                  <div className="text-xs text-zinc-600">{a.clienteNome||'—'} • alerta • {a.estado ?? 'aberto'}</div>
                </div>
              ))}
            </div>
          ))}
          <div className="mt-4 p-3 rounded-xl bg-zinc-50 border border-zinc-200">
            <div className="text-xs font-bold text-zinc-700 flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Legenda</div>
            <div className="text-xs text-zinc-600 mt-1 space-y-1"><div><span className="inline-block w-2 h-2 rounded-full bg-amber-400 mr-2" />Tarefas</div><div><span className="inline-block w-2 h-2 rounded-full bg-emerald-500 mr-2" />Obrigações fiscais</div><div><span className="inline-block w-2 h-2 rounded-full bg-rose-500 mr-2" />Alertas</div></div>
          </div>
        </div>
      </div>
      {formAberto && (
        <TarefaFormModal
          form={form}
          onChange={setForm}
          onSave={() => void guardar()}
          onClose={fecharForm}
          clientes={clientes}
          activeEmpresaId={activeEmpresaId}
        />
      )}
    </div>
  );
}

// ─── Tarefas (Lista) ──────────────────────────────────────────────────────────
function TarefasView({ tarefas, clientes, obrigacoes, activeEmpresaId, activeEmpresaNome, canDelete = true, canGerirObrigacoes = true }: { tarefas:Tarefa[]; clientes:GabineteCliente[]; obrigacoes:Obrigacao[]; activeEmpresaId?: string|null; activeEmpresaNome?: string|null; canDelete?: boolean; canGerirObrigacoes?: boolean }) {

  // Confirmação por alteração: apagar uma tarefa manda-a para a Lixeira, mas
  // nunca sem o utilizador saber qual está a apagar.
  const apagarTarefa = async (t: Tarefa) => {
    if (!confirm(`Apagar a tarefa “${t.titulo}”? Vai para a Lixeira e pode ser restaurada.`)) return;
    try {
      await deleteTarefa(t.id);
      notificar('✓ Tarefa apagada — está na Lixeira');
    } catch (e) {
      notificar(`Não apagou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    }
  };
  const [q, setQ] = useState('');
  const [filtroCli, setFiltroCli] = useState<string>('todos');
  const [filtroEstado, setFiltroEstado] = useState<string>('todos');
  const [filtroPrioridade, setFiltroPrioridade] = useState<string>('todos');
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState<Partial<Tarefa>>({ tipo:'tarefa', prioridade:'media', estado:'todo' });
  const [verArquivadas, setVerArquivadas] = useState(false);

  const arquivadas = useMemo(()=> tarefas.filter(t=> t.arquivada), [tarefas]);

  const obrigacoesMes = useMemo(()=> {
    const agora = new Date();
    return obrigacoes
      .filter(o=> o.origem === 'calendario_fiscal')
      .filter(o=> { const d = new Date(o.vencimento); return d.getMonth() === agora.getMonth() && d.getFullYear() === agora.getFullYear(); })
      .map(o=>({
        id: 'obr_' + o.id,
        fiscal: true as const,
        registo: o,
        titulo: o.titulo,
        estado: o.estado === 'entregue' ? 'done' : o.estado === 'atrasada' ? 'atrasada' : 'todo',
        clienteNome: o.clienteNome || 'Calendário fiscal',
        dataVencimento: o.vencimento,
        prioridade: 'media' as const,
      }));
  }, [obrigacoes]);

  const listaFiltrada = useMemo(()=> {
    const s=q.toLowerCase();
    let list = tarefas.filter(t=> {
      if (t.arquivada) return false;
      if (filtroCli!=='todos' && t.clienteId!==filtroCli) return false;
      if (filtroEstado!=='todos' && t.estado!==filtroEstado) return false;
      if (filtroPrioridade!=='todos' && t.prioridade!==filtroPrioridade) return false;
      if (s && !(t.titulo + ' ' + (t.clienteNome||'') + ' ' + (t.descricao||'')).toLowerCase().includes(s)) return false;
      return true;
    });
    // As obrigações fiscais entram como prioridade "média": um filtro de
    // prioridade específico (urgente/alta/baixa) tem de as esconder também.
    const fiscais = (filtroPrioridade === 'todos' || filtroPrioridade === 'media' ? obrigacoesMes : []).filter(o=> {
      if (filtroEstado!=='todos' && o.estado!==filtroEstado) return false;
      if (s && !o.titulo.toLowerCase().includes(s)) return false;
      if (filtroCli!=='todos' && o.registo.clienteId && o.registo.clienteId!==filtroCli) return false;
      return true;
    });
    const merged: any[] = [...list, ...fiscais];
    const prioOrder: Record<string,number> = { urgente:0, alta:1, media:2, baixa:3 };
    merged.sort((a,b)=>{
      const pa = prioOrder[(a.prioridade as string)||'media'] ?? 2;
      const pb = prioOrder[(b.prioridade as string)||'media'] ?? 2;
      if (pa!==pb) return pa-pb;
      const ea = (a.estado==='atrasada'?0:a.estado==='todo'?1:a.estado==='doing'?2:3);
      const eb = (b.estado==='atrasada'?0:b.estado==='todo'?1:b.estado==='doing'?2:3);
      if (ea!==eb) return ea-eb;
      return (a.dataVencimento||Infinity) - (b.dataVencimento||Infinity);
    });
    return merged;
  }, [tarefas,q,filtroCli,filtroEstado,filtroPrioridade,obrigacoesMes]);

  const handleSave = async () => {
    const original = form.id ? tarefas.find(t => t.id === form.id) : undefined;
    const r = prepararTarefa(form, { clientes, activeEmpresaId, activeEmpresaNome }, original, newTarefaId);
    if (!r.ok || !r.tarefa) { notificar(r.erro || 'Título obrigatório', 'erro'); return; }
    await upsertTarefa(r.tarefa);
    setShowNew(false); setForm({ tipo:'tarefa', prioridade:'media', estado:'todo' });
  };

  const mesLabel = new Intl.DateTimeFormat('pt-PT', { month: 'long', year: 'numeric' }).format(new Date());

  const estadoBadge = (estado:string)=>{
    if(estado==='done') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if(estado==='doing') return 'bg-blue-50 text-blue-700 border-blue-200';
    if(estado==='atrasada') return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
  };
  const prioBadge = (p:string)=>{
    if(p==='urgente') return 'bg-rose-600 text-white border-rose-600';
    if(p==='alta') return 'bg-amber-500 text-white border-amber-500';
    if(p==='media') return 'bg-zinc-100 text-zinc-700 border-zinc-200';
    return 'bg-white text-zinc-500 border-zinc-200';
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Pesquisar tarefa ou cliente..." className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm" />
        </div>
        <select value={activeEmpresaId || filtroCli} onChange={e=>setFiltroCli(e.target.value)} disabled={!!activeEmpresaId} className={`px-3 py-2.5 rounded-xl border text-sm ${activeEmpresaId ? "bg-zinc-100 text-zinc-500" : "bg-white border-zinc-200"}`}>
          <option value="todos">Todos clientes</option>
          {clientes.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm">
          <option value="todos">Todos estados</option>
          <option value="todo">A fazer</option>
          <option value="doing">Em curso</option>
          <option value="done">Feito</option>
          <option value="atrasada">Atrasada</option>
        </select>
        <select value={filtroPrioridade} onChange={e=>setFiltroPrioridade(e.target.value)} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm">
          <option value="todos">Todas prioridades</option>
          <option value="urgente">Urgente</option>
          <option value="alta">Alta</option>
          <option value="media">Média</option>
          <option value="baixa">Baixa</option>
        </select>
        <button onClick={()=>setVerArquivadas(v=>!v)} className={`px-3 py-2.5 rounded-xl border text-sm font-medium flex items-center gap-1.5 ${verArquivadas ? 'bg-[#0F172A] text-white border-[#0F172A]' : 'bg-white border-zinc-200 hover:bg-zinc-50'}`}>
          <Archive className="w-4 h-4" /> {verArquivadas ? 'Ver ativas' : `Arquivadas (${arquivadas.length})`}
        </button>
        <button onClick={()=>{ setForm({ tipo:'tarefa', prioridade:'media', estado:'todo' }); setShowNew(true); }} className="px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium flex items-center gap-2"><Plus className="w-4 h-4" /> Nova tarefa</button>
      </div>

      <div className="flex items-center gap-2 text-xs text-zinc-500 px-1">
        <Calendar className="w-3.5 h-3.5 text-[var(--accent)]" />
        <span><strong className="text-zinc-700 capitalize">{mesLabel}</strong> — {listaFiltrada.length} itens • ordenado por urgência e estado</span>
        <span className="ml-auto hidden sm:inline text-zinc-400">Filtros por cliente, estado e prioridade • clica para mudar estado</span>
      </div>

      {verArquivadas ? (
        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <div className="flex items-center justify-between mb-3">
            <h4 className="font-semibold text-sm flex items-center gap-2"><Archive className="w-4 h-4 text-zinc-400" /> Tarefas arquivadas</h4>
            <span className="text-xs px-2 py-1 rounded-full bg-zinc-100 border border-zinc-200">{arquivadas.length}</span>
          </div>
          {arquivadas.length === 0 ? <div className="py-10 text-center text-sm text-zinc-400 border-2 border-dashed border-zinc-200 rounded-xl">Nenhuma tarefa arquivada.</div> : (
            <div className="divide-y divide-zinc-100">
              {arquivadas.map(t=> (
                <div key={t.id} className="flex items-center gap-3 py-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium leading-tight truncate">{t.titulo}</div>
                    <div className="text-xs text-zinc-500 truncate">{t.clienteNome || '—'} • {t.dataVencimento ? new Date(t.dataVencimento).toLocaleDateString('pt-PT') : 'sem prazo'}</div>
                  </div>
                  <button onClick={()=>upsertTarefa({...t, arquivada:false})} className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs">Restaurar</button>
                  {canDelete && <button onClick={()=>apagarTarefa(t)} className="p-1.5 rounded-lg hover:bg-zinc-50 border border-transparent hover:border-zinc-200"><Trash2 className="w-3.5 h-3.5 text-zinc-500" /></button>}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div data-guia="tarefas-board" className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-zinc-50 text-zinc-600 text-xs"><tr><th className="text-left px-4 py-2.5 font-semibold">Tarefa</th><th className="text-left px-3 py-2.5 font-semibold">Cliente</th><th className="text-left px-3 py-2.5 font-semibold">Prioridade</th><th className="text-left px-3 py-2.5 font-semibold">Estado</th><th className="text-left px-3 py-2.5 font-semibold">Vencimento</th><th className="text-right px-4 py-2.5 font-semibold">Ação</th></tr></thead>
              <tbody className="divide-y divide-zinc-200">
                {listaFiltrada.length===0 ? <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-zinc-500">Nada para os filtros. Crie uma nova tarefa ou limpa filtros.</td></tr> :
                listaFiltrada.map((item:any)=> {
                  const isFiscal = 'fiscal' in item && item.fiscal;
                  const t = item as Tarefa;
                  if (isFiscal) {
                    const o = item.registo as any;
                    return (
                      <tr key={item.id} className="hover:bg-blue-50/40">
                        <td className="px-4 py-3">
                          <div className="font-medium leading-tight line-clamp-1 flex items-center gap-2"><span className="text-[10px] px-2 py-0.5 rounded-full bg-[var(--accent)] text-white font-bold uppercase">Fiscal</span> {item.titulo}</div>
                          <div className="text-xs text-zinc-500">{o.tipo}</div>
                        </td>
                        <td className="px-3 py-3 text-zinc-600 text-xs">{item.clienteNome}</td>
                        <td className="px-3 py-3"><span className="text-[11px] px-2 py-1 rounded-full border bg-zinc-100 text-zinc-600 border-zinc-200">—</span></td>
                        <td className="px-3 py-3"><span className={`text-[11px] px-2 py-1 rounded-full border ${estadoBadge(item.estado)}`}>{item.estado}</span></td>
                        <td className="px-3 py-3 text-xs text-zinc-600">{item.dataVencimento ? new Date(item.dataVencimento).toLocaleDateString('pt-PT') : '—'}</td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-1">
                            {canGerirObrigacoes && o.origem !== 'calendario_fiscal' && o.estado !== 'entregue' && <button onClick={()=>marcarObrigacaoEmTodoLado(o, 'entregue')} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">Entregue</button>}
                            {o.estado === 'entregue' && <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs">✓ Entregue</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  }
                  return (
                    <tr key={t.id} className="hover:bg-zinc-50">
                      <td className="px-4 py-3">
                        <div className="font-medium leading-tight line-clamp-1">{t.titulo}</div>
                        {t.descricao && <div className="text-xs text-zinc-500 line-clamp-1">{t.descricao}</div>}
                      </td>
                      <td className="px-3 py-3 text-zinc-600 text-xs max-w-[160px] truncate">{t.clienteNome || '—'}</td>
                      <td className="px-3 py-3"><span className={`text-[11px] px-2 py-1 rounded-full border ${prioBadge(t.prioridade)}`}>{t.prioridade}</span></td>
                      <td className="px-3 py-3"><span className={`text-[11px] px-2 py-1 rounded-full border ${estadoBadge(t.estado)}`}>{t.estado}</span></td>
                      <td className="px-3 py-3 text-xs text-zinc-600">{t.dataVencimento ? new Date(t.dataVencimento).toLocaleDateString('pt-PT') : '—'}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1">
                          {t.estado!=='done' && <button onClick={()=>marcarTarefaEmTodoLado(t, true)} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs">Feito</button>}
                          {t.estado==='done' && <button onClick={()=>upsertTarefa({...t, arquivada:true})} className="px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-xs flex items-center gap-1"><Archive className="w-3 h-3" /> Arquivar</button>}
                          {t.estado!=='todo' && t.estado!=='done' && <button onClick={()=>upsertTarefa({...t, estado:'todo'})} className="px-2 py-1 rounded-lg bg-white border border-zinc-200 text-xs">A fazer</button>}
                          {t.estado==='todo' && <button onClick={()=>upsertTarefa({...t, estado:'doing'})} className="px-2 py-1 rounded-lg bg-white border border-zinc-200 text-xs">Em curso</button>}
                          <button onClick={()=>{ setForm({...t}); setShowNew(true); }} className="p-1.5 rounded-lg hover:bg-zinc-100 border border-transparent hover:border-zinc-200"><Pencil className="w-3.5 h-3.5 text-zinc-500" /></button>
                          {canDelete && <button onClick={()=>apagarTarefa(t)} className="p-1.5 rounded-lg hover:bg-zinc-100 border border-transparent hover:border-zinc-200"><Trash2 className="w-3.5 h-3.5 text-zinc-500" /></button>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showNew && (
        <TarefaFormModal
          form={form}
          onChange={setForm}
          onSave={handleSave}
          onClose={() => { setShowNew(false); setForm({ tipo:'tarefa', prioridade:'media', estado:'todo' }); }}
          clientes={clientes}
          activeEmpresaId={activeEmpresaId}
        />
      )}
    </div>
  );
}

// ─── Obrigações ───────────────────────────────────────────────────────────────
function ObrigacoesView({ obrigacoes, clientes, activeEmpresaId, canGerirObrigacoes = true }: { obrigacoes:Obrigacao[]; clientes:GabineteCliente[]; activeEmpresaId?: string|null; canGerirObrigacoes?: boolean }) {
  // Data local, nunca toISOString: em Portugal (UTC+1) o dia 1 às 00:30 caía no mês anterior.
  const ymLocal = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const [mes, setMes] = useState(() => ymLocal(Date.now())); // YYYY-MM
  const [filtroCli, setFiltroCli] = useState('todos');
  // Com um cliente ativo, a página segue esse cliente mesmo que o filtro diga "todos".
  const filtroEfetivo = activeEmpresaId || filtroCli;
  const filtered = useMemo(()=> {
    return obrigacoes.filter(o=>{
      if (filtroEfetivo === 'fiscal' && o.origem !== 'calendario_fiscal') return false;
      if (filtroEfetivo !== 'todos' && filtroEfetivo !== 'fiscal' && o.clienteId !== filtroEfetivo) return false;
      const ym = ymLocal(o.vencimento);
      return ym===mes;
    }).sort((a,b)=>a.vencimento-b.vencimento);
  }, [obrigacoes,mes,filtroEfetivo]);
  // Estado efetivo: a obrigação marcada numa célula do mapa conta como feita
  // aqui (e a campainha também deixa de avisar).
  const estados = useMemo(() => estadosPorChave(obrigacoes), [obrigacoes]);
  const estadoDe = (o: Obrigacao): ObrigacaoEstado => {
    const k = chaveObrigacao(o);
    return (k && estados.get(k)) || o.estado;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-3 items-center">
        <input type="month" value={mes} onChange={e=>setMes(e.target.value)} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm" />
        <select value={filtroEfetivo} onChange={e=>setFiltroCli(e.target.value)} disabled={!!activeEmpresaId} className={`px-3 py-2.5 rounded-xl border text-sm ${activeEmpresaId ? "bg-zinc-100 text-zinc-500" : "bg-white border-zinc-200"}`}>
          <option value="todos">Todos clientes</option>
          <option value="fiscal">Calendário fiscal 2026</option>
          {clientes.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}
        </select>
        <span className="text-sm text-zinc-500">{filtered.length} vencimento(s) em {mes}</span>
      </div>
      <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-zinc-600"><tr><th className="text-left px-4 py-3">Vencimento</th><th className="text-left px-4 py-3">Obrigação</th><th className="text-left px-4 py-3">Cliente</th><th className="text-left px-4 py-3">Tipo</th><th className="text-left px-4 py-3">Estado</th><th className="text-right px-4 py-3">Ação</th></tr></thead>
            <tbody className="divide-y divide-zinc-200">
              {filtered.length===0 ? <tr><td colSpan={6} className="px-4 py-12 text-center text-zinc-500">Nada vence neste mês. O mapa regista o período; esta lista mostra o mês do vencimento.</td></tr> :
              filtered.map(o=> {
                const estado = estadoDe(o);
                return (
                <tr key={o.id} className="hover:bg-zinc-50">
                  <td className="px-4 py-3 whitespace-nowrap">{new Date(o.vencimento).toLocaleDateString('pt-PT')}</td>
                  <td className="px-4 py-3 font-medium">{o.titulo}</td>
                  <td className="px-4 py-3 text-zinc-600">{o.clienteNome}</td>
                  <td className="px-4 py-3"><span className="px-2 py-1 rounded-full bg-zinc-100 border border-zinc-200 text-xs">{o.tipo}</span></td>
                  <td className="px-4 py-3"><span className={`px-2 py-1 rounded-full text-xs border ${estado==='entregue' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : estado==='atrasada' ? 'bg-rose-50 text-rose-700 border-rose-200' : estado==='dispensada' ? 'bg-zinc-100 text-zinc-500 border-zinc-200' : estado==='nao_aplica' ? 'bg-zinc-200 text-zinc-500 border-zinc-300' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>{estado==='nao_aplica' ? '⊘ Não se aplica' : estado}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      {o.origem === 'calendario_fiscal'
                        ? <span className="px-2 py-1.5 rounded-lg bg-blue-50 border border-blue-100 text-blue-700 text-xs whitespace-nowrap">Referência</span>
                        : <>
                            {canGerirObrigacoes && estado!=='entregue' && <button onClick={()=>marcarObrigacaoEmTodoLado(o, 'entregue')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs">Entregue</button>}
                            {canGerirObrigacoes && estado!=='dispensada' && <button onClick={()=>marcarObrigacaoEmTodoLado(o, 'dispensada')} className="px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs">Dispensar</button>}
                          </>}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <p className="text-xs text-zinc-500">O calendário inclui as obrigações fiscais nacionais de 2026 importadas do ficheiro events (7).ics. As obrigações dos clientes são geradas automaticamente ao criar/editar a ficha. Tudo fica guardado em Firestore + IndexedDB e atualizado live.</p>
    </div>
  );
}

// ─── Cofre — estilo Chrome Password Manager ───────────────────────────────
/** Empresa do acesso (id manda; nome gravado é fallback). */
function empresaDoAcesso(e: CofreEntrada, clientes: GabineteCliente[]): string {
  const porId = e.clienteId ? clientes.find(c => c.id === e.clienteId)?.nome : undefined;
  return (porId || e.clienteNome || '').trim();
}

/** Campo de imagem do cofre — usado no formulário desktop e no telemóvel. */
function CofreImagemEditor({
  nova, previewUrl, existente, remover, aProcessar, onEscolher, onRemover, onRestaurar,
}: {
  nova: ImagemComprimida | null;
  previewUrl: string | null;
  existente?: { bytes?: number } | null;
  remover: boolean;
  aProcessar: boolean;
  onEscolher: (file: File) => void;
  onRemover: () => void;
  onRestaurar: () => void;
}) {
  const temGuardada = !!existente && !remover;
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold text-zinc-700">Imagem / mapa de códigos</label>
        <span className="text-[10px] font-semibold uppercase tracking-wide text-zinc-400">cifrada</span>
      </div>
      {previewUrl ? (
        <div className="mt-1.5 rounded-xl border border-zinc-200 bg-zinc-50 p-2">
          <img src={previewUrl} alt="Pré-visualização da imagem" className="mx-auto max-h-52 w-auto rounded-lg" />
          <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-zinc-500">
            <span>{nova ? `${Math.round(nova.bytes.length / 1024)} KB · ${nova.width}×${nova.height}` : ''}</span>
            <button type="button" onClick={onRemover} className="font-semibold text-rose-700 hover:underline">Remover</button>
          </div>
        </div>
      ) : temGuardada ? (
        <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 text-xs">
          <span className="inline-flex items-center gap-2 text-zinc-700">
            <ImageIcon className="w-4 h-4" /> Imagem guardada (cifrada){existente?.bytes ? ` · ${Math.round(existente.bytes / 1024)} KB` : ''}
          </span>
          <button type="button" onClick={onRemover} className="font-semibold text-rose-700 hover:underline">Remover</button>
        </div>
      ) : (
        <p className="mt-1 text-[11px] text-zinc-500">{remover ? 'A imagem será removida ao guardar.' : 'Sem imagem.'}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <label className={`inline-flex items-center gap-1.5 rounded-full border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold ${aProcessar ? 'pointer-events-none opacity-50' : 'cursor-pointer hover:bg-zinc-50'}`}>
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            disabled={aProcessar}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.currentTarget.value = '';
              if (f) onEscolher(f);
            }}
          />
          {aProcessar ? <Clock className="w-3.5 h-3.5" /> : <ImagePlus className="w-3.5 h-3.5" />}
          {aProcessar ? 'A preparar…' : (previewUrl || temGuardada ? 'Substituir imagem' : 'Escolher imagem')}
        </label>
        {remover && <button type="button" onClick={onRestaurar} className="text-xs font-semibold text-[#0B57D0]">Anular remoção</button>}
      </div>
      <p className="mt-1 text-[10.5px] leading-snug text-zinc-500">
        Fotografa o mapa de códigos do banco. A imagem é comprimida (máx. 300 KB) e cifrada com a passphrase do cofre.
      </p>
    </div>
  );
}

export 
function CofreView({ cofre, clientes, canDelete = true, canEdit = true }: { cofre:CofreEntrada[]; clientes:GabineteCliente[]; canDelete?: boolean; canEdit?: boolean }) {
  const [q, setQ] = useState('');
  const [filtroCliente, setFiltroCliente] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Partial<CofreEntrada & { secretPlain?: string }>>({ categoria:'AT' });
  const [showSecret, setShowSecret] = useState(false);
  const [plain, setPlain] = useState<string | null>(null);
  // Imagem do cofre (mapa de códigos): pré-visualização local e visualizador.
  const [imagemNova, setImagemNova] = useState<ImagemComprimida | null>(null);
  const [imagemPreviewUrl, setImagemPreviewUrl] = useState<string | null>(null);
  const [removerImagem, setRemoverImagem] = useState(false);
  const [aProcessarImagem, setAProcessarImagem] = useState(false);
  const [imagemModal, setImagemModal] = useState(false);
  const [imagemUrl, setImagemUrl] = useState<string | null>(null);
  const [imagemZoom, setImagemZoom] = useState(1);
  const [passTarget, setPassTarget] = useState<'password' | 'imagem' | 'imagem-guardar'>('password');
  // Ficheiro escolhido no painel (adicionar/substituir) à espera de passphrase.
  const [acaoImagemPendente, setAcaoImagemPendente] = useState<File | null>(null);
  const inputImagemDiretaRef = useRef<HTMLInputElement | null>(null);
  const [reciclagemAberta, setReciclagemAberta] = useState(false);
  const [aAbrirImagem, setAAbrirImagem] = useState(false);

  useEffect(() => {
    if (!imagemPreviewUrl) return;
    return () => URL.revokeObjectURL(imagemPreviewUrl);
  }, [imagemPreviewUrl]);
  useEffect(() => {
    if (!imagemUrl) return;
    return () => URL.revokeObjectURL(imagemUrl);
  }, [imagemUrl]);
  useEffect(() => {
    if (!imagemModal) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setImagemModal(false); setImagemUrl(null); setImagemZoom(1); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [imagemModal]);

  // Fichas repetidas do mesmo NIF (importações antigas) não entram no filtro:
  // o dropdown mostra a empresa uma só vez e resolve os ids fantasma para a ficha boa.
  const unicosCofre = useMemo(() => clientesUnicos(clientes), [clientes]);
  const idUnico = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of unicosCofre.grupos) {
      m.set(g.manter.id, g.manter.id);
      for (const a of g.apagar) m.set(a.id, g.manter.id);
    }
    return m;
  }, [unicosCofre]);

  const filtered = useMemo(
    () => filtrarCofre(cofre, {
      pesquisa: q,
      clienteId: filtroCliente || undefined,
      clienteNome: filtroCliente ? unicosCofre.visiveis.find(c => c.id === filtroCliente)?.nome : undefined,
      idUnico,
    }),
    [cofre, q, filtroCliente, idUnico, unicosCofre],
  );
  const clientesCofre = useMemo(
    () => unicosCofre.visiveis.map(c => [c.id, c.nome] as [string, string]),
    [unicosCofre],
  );
  const vaziasCount = useMemo(()=> listCofreVazias().length, [cofre]);
  // Duplicadas = mesmo cliente + mesmo serviço (categoria) + mesmo título.
  // A lista mostra sempre uma entrada por conta — as cópias escondem-se
  // sozinhas, sem botões nem perguntas.
  const gruposDup = useMemo(()=> gruposCofreDuplicadas(cofre, idUnico), [cofre, idUnico]);
  const idsDupCofre = useMemo(
    () => new Set(gruposDup.flatMap(g => g.apagar.map(e => e.id))),
    [gruposDup],
  );
  const filteredVisivel = useMemo(
    () => filtered.filter(e => !idsDupCofre.has(e.id)),
    [filtered, idsDupCofre],
  );
  const emTextoSimples = useMemo(
    () => cofre.filter((e) => !(e as unknown as { cipher?: unknown }).cipher && !!((e as unknown as { segredo?: string }).segredo || '').trim()),
    [cofre],
  );
  const [aCifrar, setACifrar] = useState(false);
  const cifrarAntigas = async () => {
    if (emTextoSimples.length === 0 || aCifrar) return;
    const { getCofrePassphrase, setCofrePassphrase, encryptSecret, decryptSecret, decryptBytes } = await import('./lib/cofreCrypto');
    let pass = getCofrePassphrase();
    if (!pass) {
      const criada = prompt('Passphrase para cifrar as entradas antigas (mínimo 6 caracteres). Guarde-a: sem ela não volta a ler estas passwords.');
      if (!criada || criada.length < 6) return;
      const repetida = prompt('Repita a passphrase para confirmar.');
      if (repetida !== criada) return notificar('As passphrases não coincidem — nada foi cifrado.', 'erro');
      pass = criada;
    }
    // Se já há entradas cifradas, a passphrase tem de ser a mesma; senão
    // re-cifrava tudo com uma chave diferente e o dono perdia o acesso.
    // Só depois de validar é que fica guardada na sessão.
    const comSenha = cofre.find((e) => (e as unknown as { cipher?: unknown }).cipher);
    const comImagem = cofre.find((e) => (e as unknown as { imagem?: { cipher?: unknown } }).imagem?.cipher);
    if (comSenha || comImagem) {
      try {
        if (comSenha) {
          await decryptSecret((comSenha as unknown as { cipher: never }).cipher, pass);
        } else if (comImagem) {
          await decryptBytes((comImagem as unknown as { imagem: { cipher: never } }).imagem.cipher, pass);
        }
      } catch {
        setCofrePassphrase(null);
        notificar('Passphrase diferente da usada no cofre. Operação cancelada para não tornar as entradas ilegíveis.', 'erro');
        return;
      }
    }
    setCofrePassphrase(pass);
    if (!confirm(`Cifrar ${emTextoSimples.length} entrada(s) antigas com esta passphrase?`)) return;
    setACifrar(true);
    let n = 0;
    try {
      for (const e of emTextoSimples) {
        const seg = ((e as unknown as { segredo?: string }).segredo || '').trim();
        if (!seg) continue;
        const cipher = await encryptSecret(seg, pass);
        await upsertCofre({ ...e, segredo: '', cipher } as unknown as CofreEntrada);
        n++;
      }
      notificar(`${n} entrada(s) cifradas.`);
    } catch (err) {
      notificar('Falhou a cifrar: ' + String(err), 'erro');
    } finally { setACifrar(false); }
  };
  const [purging, setPurging] = useState(false);

  // Fallback para a primeira entrada: voltar de "Novo" com "Cancelar" deixava o
  // painel preso em "Selecione uma password" apesar de haver acessos na lista.
  const selected = useMemo(()=> filteredVisivel.find(c=>c.id===selectedId) || filteredVisivel[0] || null, [filteredVisivel, selectedId]);

  React.useEffect(()=> {
    if (!editing && filteredVisivel.length && !filteredVisivel.some(c=>c.id===selectedId)) setSelectedId(filteredVisivel[0].id);
    if (filteredVisivel.length === 0 && selectedId) setSelectedId(null);
  }, [filteredVisivel, editing, selectedId]);

  React.useEffect(()=> {
    setPlain(null); setShowSecret(false);
    setImagemNova(null); setRemoverImagem(false); setImagemPreviewUrl(null);
    setImagemModal(false); setImagemUrl(null); setImagemZoom(1); setPassTarget('password');
  }, [selectedId]);

  const getSegredo = (e: CofreEntrada) => {
    const raw = (e as unknown as Record<string, unknown>).segredo as string | undefined;
    const s = (raw ?? '').trim();
    if (!s || s === '—' || s === '-' || s === '...') return '';
    return s;
  };
  // fallback para docs antigos que possam ter gravado noutro campo (password/secret)
  const getSegredoCompat = (e: CofreEntrada) => {
    const direct = getSegredo(e);
    if (direct) return direct;
    const o = e as unknown as Record<string, unknown>;
    for (const k of ['password','pass','secret','segredoPlain','valor']) {
      const v = (o[k] as string | undefined)?.trim();
      if (v && v !== '—' && v !== '-' && v !== '...') return v;
    }
    return '';
  };

  const handleCopy = async (text: string) => { try { await navigator.clipboard.writeText(text); } catch {} };

  const [passModal,setPassModal]=useState(false);
  const [passInput,setPassInput]=useState('');
  const handleReveal = async (cipherOverride?: import('./lib/cofreCrypto').CofreCipher) => {
    if (!selected) return;
    if (plain) { setPlain(null); return; }
    const cipher = cipherOverride || (selected as unknown as { cipher?: unknown }).cipher as import('./lib/cofreCrypto').CofreCipher | undefined;
    if (cipher?.ciphertext) {
      const { getCofrePassphrase, decryptSecret } = await import('./lib/cofreCrypto');
      let pass = getCofrePassphrase();
      if (!pass) { setPassTarget('password'); setPassModal(true); return; }
      try { const pt = await decryptSecret(cipher, pass!); setPlain(pt); registarVistaCofre(selected.id).catch(()=>{}); return; } catch {
        const { setCofrePassphrase } = await import('./lib/cofreCrypto');
        setCofrePassphrase(null); // permitir tentar outra sem recarregar
        notificar('Passphrase errada — tenta outra vez.', 'erro'); return;
      }
    }
    const seg = getSegredoCompat(selected);
    const hasLegacy = !!(selected as unknown as { cipher?: unknown }).cipher && !seg;
    if (hasLegacy) { notificar('Entrada antiga cifrada. Edita e volta a guardar a password.', 'erro'); return; }
    if (!seg) { notificar('Sem segredo guardado — clica em Editar e guarda a password.', 'erro'); return; }
    setPlain(seg);
    registarVistaCofre(selected.id).catch(()=>{});
  };

  const escolherImagem = async (file: File) => {
    setAProcessarImagem(true);
    try {
      const comp = await comprimirImagem(file);
      setImagemNova(comp);
      setRemoverImagem(false);
      setImagemPreviewUrl(urlDaImagem(comp.bytes));
    } catch (e) {
      notificar(e instanceof Error ? e.message : 'Não consegui preparar a imagem.', 'erro');
    } finally {
      setAProcessarImagem(false);
    }
  };

  const abrirImagem = async (passOverride?: string) => {
    const img = selected?.imagem;
    if (!img || aAbrirImagem) return;
    const { getCofrePassphrase, setCofrePassphrase, decryptBytes } = await import('./lib/cofreCrypto');
    const pass = passOverride || getCofrePassphrase();
    if (!pass) { setPassTarget('imagem'); setPassInput(''); setPassModal(true); return; }
    setAAbrirImagem(true);
    try {
      const bytes = await decryptBytes(img.cipher, pass);
      const url = urlDaImagem(bytes, img.mime);
      setImagemUrl((anterior) => {
        if (anterior) URL.revokeObjectURL(anterior);
        return url;
      });
      setImagemZoom(1);
      setImagemModal(true);
      if (passOverride) setCofrePassphrase(passOverride);
    } catch {
      setCofrePassphrase(null);
      notificar('Passphrase errada — tenta outra vez.', 'erro');
    } finally {
      setAAbrirImagem(false);
    }
  };

  const fecharImagem = () => {
    setImagemModal(false);
    setImagemUrl(null);
    setImagemZoom(1);
  };

  // Cabe mais uma imagem destas sem estourar a quota do browser?
  const cabeImagem = (bytesNovo: number, ignorarEntradaId?: string): boolean => {
    const guardado = (b?: number) => (b ? estimarGuardado(b) : 0);
    const total = cofre.reduce((n, e) => {
      if (e.id === ignorarEntradaId) return n;
      return n + guardado(e.imagem?.bytes);
    }, 0);
    return total + guardado(bytesNovo) <= estimarGuardado(MAX_TOTAL_IMAGENS_BYTES);
  };

  // A mesma passphrase tem de abrir o que já existe (password OU imagem).
  const validarPassParaGuardar = async (pass: string): Promise<boolean> => {
    const { decryptSecret, decryptBytes } = await import('./lib/cofreCrypto');
    const comPassword = cofre.find((e) => !!(e as unknown as { cipher?: { ciphertext?: string } }).cipher?.ciphertext);
    const comImagem = cofre.find((e) => !!((e as unknown as { imagem?: { cipher?: { ciphertext?: string } } }).imagem?.cipher?.ciphertext));
    if (!comPassword && !comImagem) return true;
    try {
      if (comPassword) await decryptSecret((comPassword as unknown as { cipher: never }).cipher, pass);
      else if (comImagem) await decryptBytes((comImagem as unknown as { imagem: { cipher: never } }).imagem.cipher, pass);
      return true;
    } catch {
      return false;
    }
  };

  // Guardar a imagem escolhida no painel, sem entrar em Editar.
  const guardarImagemDireta = async (comp: ImagemComprimida, pass: string) => {
    if (!selected || !canEdit) return;
    if (!cabeImagem(comp.bytes.length, selected.id)) {
      return notificar('O cofre já tem imagens suficientes para a quota do browser. Remove alguma antes de guardar outra.', 'erro');
    }
    setAProcessarImagem(true);
    try {
      const { setCofrePassphrase, encryptBytes } = await import('./lib/cofreCrypto');
      const imagemCipher = await encryptBytes(comp.bytes, pass);
      await upsertCofre({
        ...selected,
        imagem: {
          cipher: imagemCipher, mime: comp.mime, bytes: comp.bytes.length,
          width: comp.width, height: comp.height, nome: comp.nome, updatedAt: Date.now(),
        },
        updatedAt: Date.now(),
      } as unknown as CofreEntrada);
      setCofrePassphrase(pass);
      notificar('Imagem guardada (cifrada).');
    } catch (e) {
      notificar('Não foi possível guardar: ' + (e instanceof Error ? e.message : String(e)), 'erro');
    } finally {
      setAProcessarImagem(false);
      setAcaoImagemPendente(null);
    }
  };

  // Escolher fotografia no painel: comprime já; a passphrase só é pedida se
  // ainda não estiver desbloqueada (aí o ficheiro espera no passModal).
  const escolherImagemDireta = async (file: File) => {
    if (!selected || !canEdit) return;
    setAProcessarImagem(true);
    try {
      const comp = await comprimirImagem(file);
      const { getCofrePassphrase } = await import('./lib/cofreCrypto');
      const pass = getCofrePassphrase();
      if (pass) {
        if (!(await validarPassParaGuardar(pass))) {
          const { setCofrePassphrase } = await import('./lib/cofreCrypto');
          setCofrePassphrase(null);
          setAcaoImagemPendente(new File([file], file.name, { type: file.type }));
          setPassTarget('imagem-guardar'); setPassInput(''); setPassModal(true);
          return notificar('Passphrase diferente da usada no cofre. Escreve a correta para guardar.', 'erro');
        }
        await guardarImagemDireta(comp, pass);
      } else {
        // Sem redimensionar outra vez: guarda os bytes já comprimidos.
        const bytes = comp.bytes;
        const blob = new Blob([bytes as unknown as BlobPart], { type: comp.mime });
        setAcaoImagemPendente(new File([blob], comp.nome || 'mapa.jpg', { type: comp.mime }));
        setPassTarget('imagem-guardar'); setPassInput(''); setPassModal(true);
      }
    } catch (e) {
      notificar(e instanceof Error ? e.message : 'Não consegui preparar a imagem.', 'erro');
    } finally {
      setAProcessarImagem(false);
    }
  };

  // Eliminar no painel = mover para a reciclagem (reversível), sem Editar.
  const eliminarImagemDireta = async () => {
    if (!selected?.imagem || !canEdit) return;
    if (!confirm(`Mover a imagem de "${selected.titulo}" para a reciclagem? Podes restaurá-la depois.`)) return;
    try {
      await upsertCofre(retirarImagemParaReciclagem(selected as CofreEntrada) as unknown as CofreEntrada);
      notificar('Imagem movida para a reciclagem.');
    } catch (e) {
      notificar('Não foi possível mover: ' + (e instanceof Error ? e.message : String(e)), 'erro');
    }
  };

  const restaurarImagem = async (entradaId: string, indice: number) => {
    if (!canEdit) return notificar('O seu cargo não permite editar o cofre.', 'erro');
    const alvo = cofre.find(c => c.id === entradaId);
    if (!alvo) return;
    try {
      await upsertCofre(restaurarImagemDaReciclagem(alvo as CofreEntrada, indice) as unknown as CofreEntrada);
      notificar('Imagem restaurada.');
    } catch (e) {
      notificar('Não foi possível restaurar: ' + (e instanceof Error ? e.message : String(e)), 'erro');
    }
  };

  const purgarImagem = async (entradaId: string, indice: number) => {
    if (!canDelete) return notificar('Sem permissão para apagar.', 'erro');
    const alvo = cofre.find(c => c.id === entradaId);
    if (!alvo) return;
    if (!confirm('Apagar esta imagem definitivamente? Não há volta a dar.')) return;
    if (!confirm('Confirma: a imagem será apagada para sempre.')) return;
    try {
      await upsertCofre(purgarImagemDaReciclagem(alvo as CofreEntrada, indice) as unknown as CofreEntrada);
      notificar('Imagem apagada definitivamente.');
    } catch (e) {
      notificar('Não foi possível apagar: ' + (e instanceof Error ? e.message : String(e)), 'erro');
    }
  };

  const reciclagemCount = useMemo(() => contarImagensNaReciclagem(cofre), [cofre]);

  const handleShare = async () => {
    if (!selected) return;
    const seg = plain || '';
    const text = `${selected.username || selected.titulo}\n${selected.titulo}${selected.url ? ` (${selected.url})` : ''}\n${selected.notas || ''}${seg ? `\n${seg}` : ''}`;
    try {
      const nav = navigator as unknown as { share?: (d:{title:string;text:string})=>Promise<void> };
      if (nav.share) await nav.share({ title: selected.titulo, text });
      else await navigator.clipboard.writeText(text);
      notificar(seg ? 'Credenciais copiadas com a password. Trate como confidencial.' : 'Credenciais copiadas.');
    } catch {
      notificar('Não foi possível copiar. Selecione o texto e copie à mão.', 'erro');
    }
  };

  const startCreate = () => {
    if (!canEdit) return notificar('O seu cargo não permite editar o cofre.', 'erro');
    setForm({ categoria:'AT' }); setEditing(true); setSelectedId(null); setPlain(null);
    setImagemNova(null); setRemoverImagem(false); setImagemPreviewUrl(null); setPassTarget('password');
  };
  const startEdit = () => {
    if (!canEdit) return notificar('O seu cargo não permite editar o cofre.', 'erro');
    if (!selected) return;
    // Não pré-preencher a password: evita expor o segredo no DOM. Campo vazio
    // significa "manter a atual"; escrever substitui.
    setForm({ ...selected, secretPlain: '' } as any);
    setEditing(true);
    setPlain(null);
    setImagemNova(null); setRemoverImagem(false); setImagemPreviewUrl(null); setPassTarget('password');
  };
  const cancelEdit = () => {
    setEditing(false); setShowSecret(false);
    setImagemNova(null); setRemoverImagem(false); setImagemPreviewUrl(null);
    if (!selectedId) setForm({ categoria:'AT' });
  };
  const handleSave = async () => {
    if (!canEdit) return notificar('O seu cargo não permite editar o cofre.', 'erro');
    if (!form.titulo?.trim()) return notificar('Título é obrigatório', 'erro');

    const atual = (form as unknown as { segredo?: string }).segredo?.trim() || '';
    const novo = (form as unknown as { secretPlain?: string }).secretPlain?.trim() || '';
    const finalSeg = (novo || atual).trim();
    const cipherExistente = (form as unknown as { cipher?: CofreEntrada['cipher'] }).cipher;
    const imagemExistente = (form as unknown as { imagem?: CofreEntrada['imagem'] }).imagem;
    const imagemMantida = removerImagem ? undefined : imagemExistente;
    const temConteudo = !!finalSeg || !!cipherExistente || !!imagemMantida || !!imagemNova;
    if (!temConteudo) return notificar('Password ou imagem é obrigatória', 'erro');

    const { getCofrePassphrase, setCofrePassphrase, encryptSecret, encryptBytes, decryptSecret, decryptBytes } = await import('./lib/cofreCrypto');
    const precisaPass = !!finalSeg || !!imagemNova;
    let pass = getCofrePassphrase();

    if (precisaPass && !pass) {
      const criada = prompt('Passphrase do cofre (mínimo 6 caracteres). Sem ela, as passwords e imagens ficam cifradas e ninguém — nem o suporte — as consegue ler. Guarde-a bem: se a perder, perde o cofre.');
      if (!criada || criada.length < 6) return notificar('Passphrase obrigatória (mínimo 6 caracteres).', 'erro');
      const repetida = prompt('Repita a passphrase para confirmar (um erro aqui torna o cofre ilegível).');
      if (repetida !== criada) return notificar('As passphrases não coincidem — nada foi guardado.', 'erro');
      pass = criada;
    }

    if (precisaPass && pass) {
      // A mesma passphrase tem de abrir o que já existe (password OU imagem).
      const comPassword = cofre.find((e) => {
        const c = (e as unknown as { cipher?: { ciphertext?: string } }).cipher;
        return !!c?.ciphertext;
      });
      const comImagem = cofre.find((e) => {
        const c = (e as unknown as { imagem?: { cipher?: { ciphertext?: string } } }).imagem?.cipher;
        return !!c?.ciphertext;
      });
      try {
        if (comPassword) {
          await decryptSecret((comPassword as unknown as { cipher: never }).cipher, pass);
        } else if (comImagem) {
          await decryptBytes((comImagem as unknown as { imagem: { cipher: never } }).imagem.cipher, pass);
        }
      } catch {
        setCofrePassphrase(null);
        return notificar('Passphrase diferente da usada no cofre. Nada foi guardado.', 'erro');
      }
      setCofrePassphrase(pass);
    }

    if (imagemNova) {
      // A quota real é em base64 do ciphertext (~1,37×), não em bytes do JPEG.
      const guardado = (b?: number) => (b ? Math.ceil(b / 3) * 4 : 0);
      const totalAtual = cofre.reduce((n, e) => n + guardado((e as unknown as { imagem?: { bytes?: number } }).imagem?.bytes), 0)
        - guardado(imagemExistente?.bytes);
      if (totalAtual + guardado(imagemNova.bytes.length) > estimarGuardado(MAX_TOTAL_IMAGENS_BYTES)) {
        return notificar('O cofre já tem imagens suficientes para a quota do browser. Remove alguma antes de guardar outra.', 'erro');
      }
    }

    let cipher = cipherExistente;
    if (finalSeg) cipher = await encryptSecret(finalSeg, pass!);

    let imagem = imagemMantida;
    if (imagemNova) {
      const imagemCipher = await encryptBytes(imagemNova.bytes, pass!);
      imagem = {
        cipher: imagemCipher,
        mime: imagemNova.mime,
        bytes: imagemNova.bytes.length,
        width: imagemNova.width,
        height: imagemNova.height,
        updatedAt: Date.now(),
      };
    }

    const entry: CofreEntrada = {
      id: (form.id as string) || newCofreId(),
      titulo: form.titulo!.trim(),
      categoria: (form.categoria as CofreEntrada['categoria']) || 'OUTRO',
      clienteId: form.clienteId,
      clienteNome: clientes.find(c=>c.id===form.clienteId)?.nome,
      username: form.username?.trim(),
      url: form.url?.trim(),
      notas: form.notas?.trim(),
      segredo: '',
      ...(cipher ? { cipher } : {}),
      ...(imagem ? { imagem } : {}),
      createdAt: (form.createdAt as number) || Date.now(),
      updatedAt: Date.now(),
      createdBy: (form.createdBy as string) || 'local',
    } as CofreEntrada;

    try {
      await upsertCofre(entry);
      setEditing(false); setShowSecret(false); setSelectedId(entry.id); setForm({ categoria:'AT' });
      setImagemNova(null); setRemoverImagem(false); setImagemPreviewUrl(null);
    } catch (e) {
      notificar('Não foi possível guardar: ' + (e instanceof Error ? e.message : String(e)), 'erro');
    }
  };
  const handleDelete = async (id: string) => {
    if (!canDelete) return notificar('Sem permissão para apagar entradas do cofre.', 'erro');
    const alvo = cofre.find(c=>c.id===id);
    const nome = [alvo?.titulo, alvo?.clienteNome].filter(Boolean).join(' — ');
    if (!confirm(`Apagar ${nome ? `"${nome}"` : 'esta entrada'} do cofre?\n\nA password e a imagem deixam de estar guardadas. Esta ação não pode ser desfeita.`)) return;
    await deleteCofre(id);
    notificar('Entrada do cofre apagada.');
    if (selectedId === id) setSelectedId(filteredVisivel.find(c=>c.id!==id)?.id || null);
  };
  // vazio total
  if (cofre.length === 0 && !editing) {
    return (
      <div className="max-w-5xl mx-auto">
        <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden shadow-sm">
          <div className="px-4 py-3 border-b border-zinc-200 flex items-center gap-3 bg-zinc-50">
            <div className="relative flex-1 max-w-[360px]">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Pesquisar passwords ou imagens" className="w-full pl-9 pr-3 py-2 rounded-full border border-zinc-200 bg-white text-sm placeholder:text-zinc-400" />
            </div>
            <select value={filtroCliente} onChange={e=>setFiltroCliente(e.target.value)} className="px-3 py-2 rounded-full border border-zinc-200 bg-white text-sm max-w-[200px]">
              <option value="">Todos os clientes</option>
              {clientesCofre.map(([id,nome]) => <option key={id} value={id}>{nome}</option>)}
            </select>
            {canEdit && <button onClick={startCreate} className="ml-auto px-4 py-2 rounded-full bg-[var(--accent)] text-white text-sm font-medium flex items-center gap-2"><Plus className="w-4 h-4" /> Adicionar</button>}
          </div>
          <div className="py-16 text-center">
            <div className="w-12 h-12 rounded-full bg-zinc-100 flex items-center justify-center mx-auto"><Lock className="w-6 h-6 text-zinc-400" /></div>
            <h3 className="mt-3 font-semibold text-zinc-900">Cofre vazio</h3>
            <p className="mt-1 text-sm text-zinc-500 max-w-md mx-auto">Guarde acessos e mapas de códigos do gabinete — todos os colaboradores com acesso ao cofre veem.</p>
            {canEdit && <button onClick={startCreate} className="mt-4 px-5 py-2.5 rounded-xl bg-zinc-900 text-white text-sm font-medium">Guardar primeiro</button>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden flex flex-col min-h-[520px] max-h-[72vh]">
      <div className="px-3 sm:px-4 py-3 border-b border-zinc-200 bg-white flex flex-wrap items-center gap-3 gap-y-2 shrink-0">
        <div className="relative flex-1 max-w-[560px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={q} onChange={e=>setQ(e.target.value)} placeholder="Pesquisar passwords ou imagens" className="w-full pl-9 pr-3 py-2 rounded-full bg-zinc-100 border border-transparent focus:bg-white focus:border-zinc-300 focus:outline-none text-sm placeholder:text-zinc-500" />
        </div>
        <select value={filtroCliente} onChange={e=>setFiltroCliente(e.target.value)} className="px-3 py-2 rounded-full border border-zinc-200 bg-white text-sm max-w-[200px]">
          <option value="">Todos os clientes</option>
          {clientesCofre.map(([id,nome]) => <option key={id} value={id}>{nome}</option>)}
        </select>
        {emTextoSimples.length > 0 && !editing && (
          <button
            type="button"
            disabled={aCifrar}
            onClick={() => void cifrarAntigas()}
            className="inline-flex px-3 py-2 rounded-full border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
            title="Cifra com passphrase as entradas antigas guardadas em texto simples"
          >{aCifrar ? 'A cifrar…' : `Cifrar antigas (${emTextoSimples.length})`}</button>
        )}
        {vaziasCount > 0 && canDelete && !editing && (
          <button
            disabled={purging}
            onClick={async()=>{
              if (!confirm(`Apagar ${vaziasCount} acesso(s) vazios sem segredo? Esta ação não pode ser desfeita.`)) return;
              if (!confirm(`Confirme: ${vaziasCount} entradas vazias serão apagadas permanentemente.`)) return;
              setPurging(true);
              try { const n = await purgeCofreVazias(); notificar(`${n} entradas vazias apagadas.`); } catch (e) { notificar('Falha ao limpar: ' + String(e), 'erro'); } finally { setPurging(false); }
            }}
            className="inline-flex px-3 py-2 rounded-full border border-amber-300 bg-amber-50 text-amber-800 text-xs font-semibold hover:bg-amber-100 disabled:opacity-50"
            title="Apaga só entradas sem segredo e sem cipher"
            aria-label={purging ? 'A limpar vazias' : `Limpar ${vaziasCount} vazias`}
          ><Trash2 className="w-3.5 h-3.5 sm:mr-1" /><span className="hidden sm:inline">{purging ? 'A limpar...' : `Limpar ${vaziasCount} vazias`}</span></button>
        )}
        <input
          ref={inputImagemDiretaRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = '';
            if (f) void escolherImagemDireta(f);
          }}
        />
        <button
          type="button"
          onClick={() => setReciclagemAberta(true)}
          className="inline-flex px-3 py-2 rounded-full border border-zinc-300 bg-white text-zinc-700 text-xs font-semibold hover:bg-zinc-100"
          title="Imagens eliminadas — restaurar ou apagar definitivamente"
          aria-label={reciclagemCount > 0 ? `Reciclagem de imagens (${reciclagemCount})` : 'Reciclagem de imagens (vazia)'}
        ><Archive className="w-3.5 h-3.5 sm:mr-1" /><span className="hidden sm:inline">{reciclagemCount > 0 ? `Reciclagem (${reciclagemCount})` : 'Reciclagem'}</span></button>
        {canEdit && <button onClick={startCreate} className="hidden sm:inline-flex px-4 py-2 rounded-full bg-[#0B57D0] text-white text-sm font-medium hover:bg-[#0B4BBA]"><Plus className="w-4 h-4 mr-1.5" /> Adicionar</button>}
        {canEdit && <button onClick={startCreate} className="sm:hidden w-9 h-9 rounded-full bg-[#0B57D0] text-white flex items-center justify-center"><Plus className="w-4 h-4" /></button>}
      </div>

      <div className="flex flex-1 min-h-0">
        {/* Lista minimalista — só site */}
        <div className="w-full sm:w-[380px] border-r border-zinc-200 bg-white flex flex-col min-h-0">
          <div className="flex-1 overflow-auto">
            {filteredVisivel.length===0 ? (
              <div className="p-6 text-center text-sm text-zinc-500">Sem resultados para "{q}".</div>
            ) : filteredVisivel.map(entry => {
              const isSel = entry.id === selectedId && !editing;
              const isEditingThis = editing && form.id === entry.id;
              const empresa = rotuloAcesso(entry, clientes).empresa;
              return (
                <button
                  key={entry.id}
                  onClick={()=>{ setSelectedId(entry.id); setEditing(false); }}
                  className={`w-full text-left px-4 py-3 flex items-center justify-between gap-3 border-b border-zinc-100 last:border-0 hover:bg-zinc-50 ${isSel ? 'bg-[#E8F0FE]' : isEditingThis ? 'bg-amber-50' : ''}`}
                >
                  <span className="text-sm truncate">
                    {empresa && <><span className="font-semibold text-zinc-900">{empresa}</span><span className="text-zinc-400"> · </span></>}
                    <span className={empresa ? 'text-zinc-600' : 'text-zinc-800'}>{entry.titulo}</span>
                    {entry.imagem && <ImageIcon className="ml-1.5 inline-block h-3.5 w-3.5 align-[-2px] text-zinc-400" aria-label="Tem imagem" />}
                  </span>
                  <ChevronRight className={`w-4 h-4 shrink-0 ${isSel ? 'text-[#0B57D0]' : 'text-zinc-400'}`} />
                </button>
              );
            })}
          </div>
        </div>

        {/* Detalhe direita — card centrado como na mensagem anterior */}
        <div className="hidden sm:flex flex-1 bg-[#F8F9FA] flex-col min-h-0 overflow-auto p-6 items-center">
          {editing ? (
            <div className="w-full max-w-[560px] bg-white rounded-2xl border border-zinc-200 p-6 shadow-sm">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-semibold text-zinc-900">{form.id ? 'Editar acesso' : 'Novo acesso'}</h3>
                <button onClick={cancelEdit} className="p-2 rounded-full hover:bg-zinc-100"><X className="w-5 h-5 text-zinc-600" /></button>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Título *</label>
                  <input required value={form.titulo||''} onChange={e=>setForm({...form, titulo:e.target.value})} placeholder="ex: Portal das Finanças" className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <select value={form.categoria as string} onChange={e=>setForm({...form, categoria:e.target.value as any})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm"><option value="AT">AT</option><option value="SS">SS</option><option value="BANCO">Banco</option><option value="EMAIL">Email</option><option value="EFATURA">E-fatura</option><option value="OUTRO">Outro</option></select>
                  <select value={(form.clienteId as string)||''} onChange={e=>setForm({...form, clienteId:e.target.value||undefined})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm"><option value="">Sem cliente</option>{clientes.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
                </div>
                <div><label className="block text-xs font-semibold text-zinc-700 mb-1">Utilizador</label><input required value={form.username||''} onChange={e=>setForm({...form, username:e.target.value})} placeholder="NIF ou utilizador" className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm" /></div>
                <div><label className="block text-xs font-semibold text-zinc-700 mb-1">Site / URL</label><input value={form.url||''} onChange={e=>setForm({...form, url:e.target.value})} placeholder="https://..." className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm" /></div>
                <div>
                  <label className="block text-xs font-semibold text-zinc-700 mb-1">Password <span className="font-normal text-zinc-400">(opcional se guardar imagem)</span></label>
                  <div className="relative">
                    <input required={!form.id} value={(form as any).secretPlain||''} onChange={e=>setForm({...form, secretPlain:e.target.value} as any)} placeholder="••••••••" type={showSecret ? 'text' : 'password'} className="w-full pr-10 pl-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm font-mono" />
                    <button type="button" onClick={()=>setShowSecret(v=>!v)} className="absolute right-1 top-1/2 -translate-y-1/2 p-2 rounded-md hover:bg-zinc-100 text-zinc-500">{showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                  </div>
                </div>
                <div><label className="block text-xs font-semibold text-zinc-700 mb-1">Nota</label><textarea value={form.notas||''} onChange={e=>setForm({...form, notas:e.target.value})} placeholder="Notas (opcional)" rows={3} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm" /></div>
                <CofreImagemEditor
                  nova={imagemNova}
                  previewUrl={imagemPreviewUrl}
                  existente={(form as unknown as { imagem?: CofreEntrada['imagem'] }).imagem}
                  remover={removerImagem}
                  aProcessar={aProcessarImagem}
                  onEscolher={(f) => void escolherImagem(f)}
                  onRemover={() => { setImagemNova(null); setImagemPreviewUrl(null); setRemoverImagem(true); }}
                  onRestaurar={() => setRemoverImagem(false)}
                />
                <div className="flex justify-end gap-2 pt-2">
                  <button onClick={cancelEdit} className="px-5 py-2.5 rounded-full border border-zinc-300 bg-white text-sm font-medium">Cancelar</button>
                  <button onClick={handleSave} className="px-6 py-2.5 rounded-full bg-[#0B57D0] text-white text-sm font-medium">Guardar</button>
                </div>
              </div>
            </div>
          ) : !selected ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div className="w-16 h-16 rounded-full bg-white border border-zinc-200 flex items-center justify-center"><Lock className="w-7 h-7 text-zinc-400" /></div>
              <p className="mt-3 text-sm font-medium text-zinc-900">Selecione uma password</p>
              <p className="mt-1 text-sm text-zinc-500">Escolha na lista à esquerda.</p>
            </div>
          ) : (
            <div className="w-full max-w-[640px] bg-white rounded-2xl border border-zinc-200 shadow-sm overflow-hidden">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-4 p-5">
                <div>
                  <div className="text-[11px] font-semibold text-zinc-500 mb-1.5">Nome de utilizador</div>
                  <div className="bg-[#ECEEF1] rounded-full px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className={`text-sm truncate ${selected.username ? '' : 'text-zinc-400'}`}>{selected.username || 'Sem utilizador'}</span>
                    {selected.username && <button onClick={()=>handleCopy(selected.username!)} aria-label="Copiar utilizador" className="shrink-0 p-1 hover:bg-black/5 rounded-full"><Copy className="w-4 h-4 text-zinc-600" /></button>}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-zinc-500 mb-1.5">Site</div>
                  {selected.url
                    ? <a href={selected.url} target="_blank" rel="noreferrer" className="text-sm text-[#0B57D0] break-all block px-4 py-2.5 bg-[#ECEEF1] rounded-full truncate hover:underline" title={selected.url}>{urlCurto(selected.url)}</a>
                    : <div className="text-sm text-zinc-400 block px-4 py-2.5 bg-[#ECEEF1] rounded-full truncate">Sem site</div>}
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-zinc-500 mb-1.5">Palavra-passe</div>
                  <div className="bg-[#ECEEF1] rounded-full px-4 py-2.5 flex items-center justify-between gap-2">
                    <span className={`text-sm truncate ${plain ? 'font-mono tracking-widest' : (selected?.cipher || getSegredoCompat(selected)) ? 'font-mono tracking-widest' : 'text-zinc-400'}`}>{plain ? plain : (selected?.cipher || getSegredoCompat(selected)) ? '••••••••••••' : 'Sem password'}</span>
                    <span className="flex items-center gap-1 shrink-0">
                      <button onClick={() => { void handleReveal(); }} aria-label={plain ? 'Esconder password' : 'Mostrar password'} className="p-1 hover:bg-black/5 rounded-full">{plain ? <EyeOff className="w-4 h-4 text-zinc-600" /> : <Eye className="w-4 h-4 text-zinc-600" />}</button>
                      {plain && <button onClick={()=>handleCopy(plain)} aria-label="Copiar password" className="p-1 hover:bg-black/5 rounded-full"><Copy className="w-4 h-4 text-zinc-600" /></button>}
                    </span>
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold text-zinc-500 mb-1.5">Nota</div>
                  <div className={`rounded-full px-4 py-2.5 text-sm truncate ${selected.notas ? 'bg-[#ECEEF1]' : 'bg-[#ECEEF1] text-zinc-400 italic'}`}>{selected.notas || 'Nenhuma nota adicionada'}</div>
                </div>
                <div className="sm:col-span-2">
                  <div className="text-[11px] font-semibold text-zinc-500 mb-1.5">Mapa de códigos / imagem</div>
                  {selected.imagem ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={() => void abrirImagem()}
                        disabled={aAbrirImagem}
                        className="w-full flex items-center justify-between gap-2 rounded-xl border border-zinc-300 bg-[#ECEEF1] px-4 py-2.5 text-sm hover:bg-zinc-200 disabled:opacity-50"
                      >
                        <span className="inline-flex items-center gap-2 font-semibold text-zinc-800">
                          <ImageIcon className="w-4 h-4" /> {aAbrirImagem ? 'A abrir…' : 'Ver imagem cifrada'}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {Math.round((selected.imagem.bytes || 0) / 1024)} KB{selected.imagem.width ? ` · ${selected.imagem.width}×${selected.imagem.height}` : ''}
                        </span>
                      </button>
                      {canEdit && (
                        <div className="flex gap-2">
                          <button type="button" onClick={() => inputImagemDiretaRef.current?.click()} disabled={aProcessarImagem} className="flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-[#0B57D0] hover:bg-zinc-50 disabled:opacity-50">{aProcessarImagem ? 'A preparar…' : 'Substituir'}</button>
                          <button type="button" onClick={() => void eliminarImagemDireta()} className="flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50">Eliminar</button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-4 py-3 text-sm">
                      <p className="text-zinc-500 text-[13px]">Sem imagem.</p>
                      {canEdit && (
                        <button type="button" onClick={() => inputImagemDiretaRef.current?.click()} disabled={aProcessarImagem} className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-[#0B57D0] hover:bg-zinc-50 disabled:opacity-50">
                          <ImagePlus className="w-3.5 h-3.5" /> {aProcessarImagem ? 'A preparar…' : 'Adicionar imagem'}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
              {selected.clienteNome && <div className="px-5 pb-2 text-[11px] text-zinc-500">{selected.clienteNome} • {selected.categoria}</div>}
              <div className="border-t border-zinc-100 px-4 py-3 flex items-center justify-between">
                <div className="flex gap-2">
                  {canEdit && <button onClick={startEdit} className="px-5 py-2 rounded-full border border-zinc-300 text-sm font-semibold text-[#1A73E8] hover:bg-zinc-50">Editar</button>}
                  {canDelete && <button onClick={()=>handleDelete(selected.id)} className="px-5 py-2 rounded-full border border-zinc-300 text-sm font-semibold text-[#1A73E8] hover:bg-zinc-50">Eliminar</button>}
                </div>
                <button onClick={handleShare} className="px-5 py-2 rounded-full border border-zinc-300 text-sm font-semibold text-[#1A73E8] hover:bg-zinc-50 flex items-center gap-1.5"><Share2 className="w-3.5 h-3.5" />Partilhar</button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="sm:hidden border-t border-zinc-200 bg-white p-4">
        {editing ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between"><h3 className="font-semibold">{form.id ? 'Editar' : 'Novo'}</h3><button onClick={cancelEdit} className="p-2"><X className="w-5 h-5" /></button></div>
            <input required value={form.titulo||''} onChange={e=>setForm({...form, titulo:e.target.value})} placeholder="Título *" className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <select value={form.categoria as string} onChange={e=>setForm({...form, categoria:e.target.value as never})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm"><option value="AT">AT</option><option value="SS">SS</option><option value="BANCO">Banco</option><option value="EMAIL">Email</option><option value="EFATURA">E-fatura</option><option value="OUTRO">Outro</option></select>
              <select value={(form.clienteId as string)||''} onChange={e=>setForm({...form, clienteId:e.target.value||undefined})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm"><option value="">Sem cliente</option>{clientes.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
            </div>
            <input required value={form.username||''} onChange={e=>setForm({...form, username:e.target.value})} placeholder="Utilizador" className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 text-sm" />
            <input value={form.url||''} onChange={e=>setForm({...form, url:e.target.value})} placeholder="Site / URL" className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 text-sm" />
            <div className="relative"><input required={!form.id} value={(form as any).secretPlain||''} onChange={e=>setForm({...form, secretPlain:e.target.value} as any)} placeholder="Password (opcional com imagem)" type={showSecret?'text':'password'} className="w-full pr-10 pl-3 py-2.5 rounded-xl border border-zinc-300 text-sm font-mono" /><button onClick={()=>setShowSecret(v=>!v)} className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5">{showSecret ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button></div>
            <textarea value={form.notas||''} onChange={e=>setForm({...form, notas:e.target.value})} placeholder="Notas (opcional)" rows={2} className="w-full px-3 py-2.5 rounded-xl border border-zinc-300 text-sm" />
            <CofreImagemEditor
              nova={imagemNova}
              previewUrl={imagemPreviewUrl}
              existente={(form as unknown as { imagem?: CofreEntrada['imagem'] }).imagem}
              remover={removerImagem}
              aProcessar={aProcessarImagem}
              onEscolher={(f) => void escolherImagem(f)}
              onRemover={() => { setImagemNova(null); setImagemPreviewUrl(null); setRemoverImagem(true); }}
              onRestaurar={() => setRemoverImagem(false)}
            />
            <div className="flex gap-2"><button onClick={cancelEdit} className="flex-1 py-2.5 rounded-full border border-zinc-300">Cancelar</button><button onClick={handleSave} className="flex-1 py-2.5 rounded-full bg-[#0B57D0] text-white">Guardar</button></div>
          </div>
        ) : selected ? (
          <div className="space-y-3">
            <div className="font-semibold">{selected.titulo}</div>
            <div className="text-sm text-zinc-600">{selected.username || '—'}{selected.clienteNome ? ` · ${selected.clienteNome}` : ''}{selected.categoria ? ` · ${selected.categoria}` : ''}</div>
            {selected.url ? <a href={selected.url} target="_blank" rel="noreferrer" className="block truncate text-sm text-[#0B57D0] hover:underline" title={selected.url}>{selected.url}</a> : null}
            {selected.notas ? <div className="rounded-xl bg-zinc-100 px-3 py-2 text-sm text-zinc-700">{selected.notas}</div> : null}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-100 px-3 py-2">
              <span className={`truncate text-sm ${plain ? 'font-mono' : (selected?.cipher || getSegredoCompat(selected)) ? 'tracking-widest' : 'text-zinc-400'}`}>{plain || ((selected?.cipher || getSegredoCompat(selected)) ? '••••••••••' : 'Sem password')}</span>
              <span className="flex shrink-0 items-center gap-1">
                <button type="button" onClick={() => void handleReveal()} aria-label={plain ? 'Esconder password' : 'Mostrar password'} className="p-1.5 rounded-full hover:bg-black/5">
                  {plain ? <EyeOff className="w-4 h-4 text-zinc-600" /> : <Eye className="w-4 h-4 text-zinc-600" />}
                </button>
                {plain && (
                  <button type="button" onClick={() => void handleCopy(plain)} aria-label="Copiar password" className="p-1.5 rounded-full hover:bg-black/5">
                    <Copy className="w-4 h-4 text-zinc-600" />
                  </button>
                )}
              </span>
            </div>
            {selected.imagem ? (
              <div className="space-y-2">
                <button type="button" onClick={() => void abrirImagem()} disabled={aAbrirImagem} className="w-full flex items-center justify-center gap-2 rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm font-semibold text-[#0B57D0] disabled:opacity-50">
                  <ImageIcon className="w-4 h-4" /> {aAbrirImagem ? 'A abrir…' : 'Ver mapa de códigos'}
                </button>
                {canEdit && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => inputImagemDiretaRef.current?.click()} disabled={aProcessarImagem} className="flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-[#0B57D0] disabled:opacity-50">{aProcessarImagem ? 'A preparar…' : 'Substituir'}</button>
                    <button type="button" onClick={() => void eliminarImagemDireta()} className="flex-1 rounded-xl border border-zinc-300 bg-white px-3 py-2 text-xs font-semibold text-rose-700">Eliminar</button>
                  </div>
                )}
              </div>
            ) : (
              canEdit ? (
                <button type="button" onClick={() => inputImagemDiretaRef.current?.click()} disabled={aProcessarImagem} className="w-full flex items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 bg-white px-3 py-2.5 text-sm font-semibold text-[#0B57D0] disabled:opacity-50">
                  <ImagePlus className="w-4 h-4" /> {aProcessarImagem ? 'A preparar…' : 'Adicionar imagem'}
                </button>
              ) : null
            )}
            {!('cipher' in (selected as unknown as Record<string, unknown>)) && !!(selected as unknown as { segredo?: string }).segredo && (
              <div className="mt-2 text-[11px] font-[700] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                Guardada em texto simples (entrada antiga). Edite e guarde para cifrar com a passphrase.
              </div>
            )}
            <div className="flex gap-2">{canEdit && <button onClick={startEdit} className="flex-1 py-2 rounded-full bg-[#0B57D0] text-white text-sm">Editar</button>}{canDelete && <button onClick={()=>handleDelete(selected.id)} className="px-4 py-2 rounded-full border text-sm">Eliminar</button>}</div>
          </div>
        ) : null}
      </div>
      {imagemModal && imagemUrl && selected && (
        <div role="dialog" aria-modal="true" aria-label={`Mapa de códigos — ${selected.titulo}`} className="fixed inset-0 z-[60] flex flex-col bg-black/85">
          <div className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4 text-white">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{selected.titulo}</div>
              <div className="text-[11px] text-white/60">Imagem cifrada{selected.clienteNome ? ` · ${selected.clienteNome}` : ''}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={() => setImagemZoom(z => Math.max(1, +(z - 0.25).toFixed(2)))} aria-label="Reduzir" className="rounded-full bg-white/10 p-2 hover:bg-white/20"><ZoomOut className="h-4 w-4" /></button>
              <span className="w-11 text-center text-xs tabular-nums">{Math.round(imagemZoom * 100)}%</span>
              <button type="button" onClick={() => setImagemZoom(z => Math.min(4, +(z + 0.25).toFixed(2)))} aria-label="Ampliar" className="rounded-full bg-white/10 p-2 hover:bg-white/20"><ZoomIn className="h-4 w-4" /></button>
              <a href={imagemUrl} download={nomeFicheiroImagem(selected.titulo, selected.imagem?.mime)} aria-label="Descarregar imagem" className="rounded-full bg-white/10 p-2 hover:bg-white/20"><Download className="h-4 w-4" /></a>
              <button type="button" onClick={fecharImagem} aria-label="Fechar imagem" className="rounded-full bg-white/10 p-2 hover:bg-white/20"><X className="h-4 w-4" /></button>
            </div>
          </div>
          <div className="flex-1 overflow-auto p-3 sm:p-6">
            <img
              src={imagemUrl}
              alt={`Mapa de códigos — ${selected.titulo}`}
              style={{ width: `${imagemZoom * 100}%`, maxWidth: imagemZoom === 1 ? '100%' : 'none' }}
              className="mx-auto block h-auto rounded-lg bg-white shadow-2xl"
            />
          </div>
        </div>
      )}
      {reciclagemAberta && (
        <div role="dialog" aria-modal="true" aria-label="Reciclagem de imagens do cofre" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setReciclagemAberta(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl w-full max-w-md shadow-xl flex flex-col max-h-[85vh]">
            <div className="px-5 pt-5 pb-3 border-b border-zinc-100">
              <h3 className="font-semibold text-zinc-900">Reciclagem de imagens</h3>
              <p className="mt-1 text-xs text-zinc-600">Imagens eliminadas dos acessos. Restaurar repõe na entrada; apagar definitivo não tem volta.</p>
            </div>
            <div className="px-5 py-3 overflow-auto space-y-3">
              {reciclagemCount === 0 && (
                <p className="py-8 text-center text-sm text-zinc-500">Reciclagem vazia — nada para restaurar.</p>
              )}
              {cofre.filter(e => (e.imagemLixeira?.length ?? 0) > 0).map(e => (
                <div key={e.id} className="rounded-xl border border-zinc-200 p-3">
                  <div className="text-sm font-semibold text-zinc-900 truncate">{e.titulo}</div>
                  {e.clienteNome && <div className="text-[11px] text-zinc-500 truncate">{e.clienteNome}</div>}
                  <div className="mt-2 space-y-2">
                    {(e.imagemLixeira ?? []).map((img, i) => (
                      <div key={`${e.id}-${i}`} className="flex items-center justify-between gap-2 rounded-lg bg-zinc-50 border border-zinc-200 px-2.5 py-2">
                        <span className="min-w-0 text-xs text-zinc-600 truncate">
                          {Math.round((img.bytes || 0) / 1024)} KB
                          {img.eliminadaEm ? ` · ${new Date(img.eliminadaEm).toLocaleString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                        </span>
                        <span className="flex shrink-0 gap-1">
                          {canEdit && <button type="button" onClick={() => void restaurarImagem(e.id, i)} className="px-3 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700">Restaurar</button>}
                          {canDelete && <button type="button" onClick={() => void purgarImagem(e.id, i)} className="px-3 py-1.5 rounded-full bg-white border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50">Apagar</button>}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div className="px-5 py-4 border-t border-zinc-100 flex justify-end">
              <button onClick={() => setReciclagemAberta(false)} className="px-4 py-2 rounded-full border border-zinc-300 text-sm">Fechar</button>
            </div>
          </div>
        </div>
      )}
      {passModal && (
        <div role="dialog" aria-modal="true" aria-label="Desbloquear cofre" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setPassModal(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl p-6 w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <h3 className="font-semibold">{passTarget === 'password' ? 'Desbloquear cofre' : 'Desbloquear imagem'}</h3>
            <p className="text-xs text-zinc-600 mt-1">Sem esta passphrase ninguém lê. Se a perder, perde o cofre.</p>
            <input
              autoFocus
              type="password"
              value={passInput}
              onChange={e => setPassInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') document.getElementById('cofre-desbloquear')?.click(); }}
              placeholder="Passphrase"
              className="w-full mt-3 px-3 py-2.5 rounded-xl border text-sm"
            />
            <div className="flex justify-end gap-2 mt-4">
              <button onClick={() => setPassModal(false)} className="px-4 py-2 rounded-full border text-sm">Cancelar</button>
              <button
                id="cofre-desbloquear"
                onClick={async () => {
                  const { setCofrePassphrase, decryptSecret, decryptBytes } = await import('./lib/cofreCrypto');
                  try {
                    if (passTarget === 'imagem-guardar' && acaoImagemPendente) {
                      const ficheiro = acaoImagemPendente;
                      if (!(await validarPassParaGuardar(passInput))) { setCofrePassphrase(null); throw new Error('mau'); }
                      setCofrePassphrase(passInput);
                      setPassModal(false); setPassInput('');
                      const comp = await comprimirImagem(ficheiro);
                      await guardarImagemDireta(comp, passInput);
                    } else if (passTarget === 'imagem' && selected?.imagem?.cipher) {
                      await decryptBytes(selected.imagem.cipher, passInput);
                      setCofrePassphrase(passInput);
                      const pass = passInput;
                      setPassModal(false); setPassInput('');
                      await abrirImagem(pass);
                    } else if (selected?.cipher) {
                      const pt = await decryptSecret(selected.cipher, passInput);
                      setCofrePassphrase(passInput);
                      setPlain(pt);
                      setPassModal(false); setPassInput('');
                    } else {
                      setCofrePassphrase(passInput);
                      setPassModal(false); setPassInput('');
                    }
                  } catch {
                    setCofrePassphrase(null);
                    notificar('Passphrase errada. Tenta outra vez.', 'erro');
                  }
                }}
                className="px-4 py-2 rounded-full bg-[#0B57D0] text-white text-sm"
              >Desbloquear</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Sem permissão — cargo sem acesso a esta função ─────────────────────────
function EscolherCliente({ clientes, onSelect, onGoEmpresas }: { clientes: GabineteCliente[]; onSelect?: (id: string) => void; onGoEmpresas?: () => void }) {
  return (
    <div className="bg-white rounded-2xl border p-8 text-center">
      <p className="text-sm text-zinc-600">Escolha um cliente para continuar.</p>
      {clientes.length > 0 && onSelect ? (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {clientes.map(c => (
            <button key={c.id} onClick={() => onSelect(c.id)} className="px-4 py-2 rounded-xl border border-zinc-200 bg-white text-sm font-[600] text-[#0F172A] hover:bg-zinc-50">{c.nome}</button>
          ))}
        </div>
      ) : (
        <button onClick={() => onGoEmpresas?.()} className="mt-3 px-4 py-2 rounded-xl bg-[var(--accent)] text-white text-sm">Ir para Lista de Empresas</button>
      )}
    </div>
  );
}

function SemPermissao({ titulo }: { titulo: string }) {
  return (
    <div className="bg-white rounded-2xl border border-zinc-200 p-8 text-center">
      <Shield className="w-6 h-6 text-zinc-400 mx-auto" />
      <p className="mt-2 text-sm font-semibold text-zinc-700">{titulo} — sem permissão</p>
      <p className="text-xs text-zinc-500 mt-1">O seu cargo não dá acesso a esta área. Peça ao administrador do gabinete para lhe dar acesso.</p>
    </div>
  );
}

// ─── Lixeira — registos com deletedAt; restaurar (admin+contab.) / purgar (admin)
type LixeiraRegisto = { tipo: LixeiraColKey; id: string; titulo: string; clienteNome?: string; deletedAt: number };

function LixeiraView({ clientesAll, tarefasAll, obrigacoesAll, contactosAll, alertasAll, ocorrenciasAll, documentosAll, cofreAll, canPurgar, canVerCofre, canLimparOrfas }: {
  clientesAll: GabineteCliente[]; tarefasAll: Tarefa[]; obrigacoesAll: Obrigacao[]; contactosAll: ContactoGabinete[];
  alertasAll: AlertaGabinete[]; ocorrenciasAll: OcorrenciaGabinete[]; documentosAll: GabineteDocumento[]; cofreAll: CofreEntrada[];
  canPurgar: boolean; canVerCofre: boolean; canLimparOrfas: boolean;
}) {
  const [ocultos, setOcultos] = useState<Set<string>>(new Set());
  const esconder = (tipo: LixeiraColKey, id: string) => setOcultos(prev => { const n = new Set(prev); n.add(`${tipo}:${id}`); return n; });
  // Fichas órfãs: estão no gabinete (aparecem nos mapas) mas já não estão na
  // Lista de Empresas. Só conta quando o registo tem empresas — com a lista
  // ainda por sincronizar, tudo pareceria órfão.
  const [aLimparOrfas, setALimparOrfas] = useState(false);
  const orfasCount = useMemo(() => {
    const emp = listEmpresas();
    if (emp.length === 0) return 0;
    return fichasOrfas(
      clientesAll,
      new Set(emp.map(e => e.id)),
      new Set(emp.map(e => nifAgrupavel(e.nif)).filter((n): n is string => !!n)),
    ).length;
  }, [clientesAll]);

  const entradas: LixeiraRegisto[] = useMemo(() => {
    const list: LixeiraRegisto[] = [];
    for (const c of clientesAll) if (c.deletedAt) list.push({ tipo: 'clientes', id: c.id, titulo: c.nome, deletedAt: c.deletedAt });
    for (const t of tarefasAll) if (t.deletedAt) list.push({ tipo: 'tarefas', id: t.id, titulo: t.titulo, clienteNome: t.clienteNome, deletedAt: t.deletedAt });
    for (const o of obrigacoesAll) if (o.deletedAt) list.push({ tipo: 'obrigacoes', id: o.id, titulo: o.titulo, clienteNome: o.clienteNome, deletedAt: o.deletedAt });
    for (const c of contactosAll) if (c.deletedAt) list.push({ tipo: 'contactos', id: c.id, titulo: c.nome, clienteNome: c.clienteNome, deletedAt: c.deletedAt });
    for (const a of alertasAll) if (a.deletedAt) list.push({ tipo: 'alertas', id: a.id, titulo: a.texto, clienteNome: a.clienteNome, deletedAt: a.deletedAt });
    for (const o of ocorrenciasAll) if (o.deletedAt) list.push({ tipo: 'ocorrencias', id: o.id, titulo: o.descricao, clienteNome: o.clienteNome, deletedAt: o.deletedAt });
    for (const d of documentosAll) if (d.deletedAt) list.push({ tipo: 'documentos', id: d.id, titulo: d.nome, clienteNome: d.clienteNome, deletedAt: d.deletedAt });
    return list.filter(r => !ocultos.has(`${r.tipo}:${r.id}`)).sort((a, b) => b.deletedAt - a.deletedAt);
  }, [clientesAll, tarefasAll, obrigacoesAll, contactosAll, alertasAll, ocorrenciasAll, documentosAll, ocultos]);

  const restaurar = (r: LixeiraRegisto) => {
    restaurarGabineteItem(r.tipo, r.id);
    esconder(r.tipo, r.id);
  };
  const temCofre = (clienteId: string) => cofreAll.some(e => e.clienteId === clienteId);
  const purgar = async (r: LixeiraRegisto) => {
    // Apagar o cofre exige poder vê-lo (regra do servidor): sem isso, a purga
    // do cliente ficava a meio — tarefas fora, senhas órfãs dentro.
    if (r.tipo === 'clientes' && temCofre(r.id) && !canVerCofre) {
      notificar('Este cliente tem senhas no cofre e o seu cargo não as pode ver. Peça a um contabilista/admin para o apagar.', 'erro');
      return;
    }
    const aviso = r.tipo === 'clientes'
      ? `Apagar definitivamente “${r.titulo}” E todos os registos ligados a ele (tarefas, obrigações, senhas do cofre, documentos)? Não há volta a dar.`
      : `Apagar definitivamente “${r.titulo}”? Não há volta a dar.`;
    if (!confirm(aviso)) return;
    if (r.tipo === 'clientes') await purgarClienteDefinitivo(r.id);
    else await purgarGabineteItem(r.tipo, r.id);
    esconder(r.tipo, r.id);
  };

  const tipoLabel: Record<LixeiraColKey, string> = {
    clientes: 'Cliente', tarefas: 'Tarefa', obrigacoes: 'Obrigação', contactos: 'Contacto', alertas: 'Alerta', ocorrencias: 'Ocorrência', documentos: 'Documento',
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold flex items-center gap-2"><Trash2 className="w-5 h-5 text-zinc-500" /> Lixeira</h2>
          <p className="text-xs text-zinc-500 mt-0.5">O que apagas fica aqui — podes restaurar quando quiseres. Apagar definitivamente é só para admin.</p>
        </div>
        {canPurgar && entradas.length > 0 && (
          <button
            onClick={async () => {
              if (!confirm(`Esvaziar a lixeira (${entradas.length} registos)? Clientes apagados levam consigo os registos ligados. Não há volta a dar.`)) return;
              for (const r of entradas) {
                if (r.tipo === 'clientes') {
                  if (temCofre(r.id) && !canVerCofre) continue; // fica para quem vir o cofre
                  await purgarClienteDefinitivo(r.id);
                } else await purgarGabineteItem(r.tipo, r.id);
                esconder(r.tipo, r.id);
              }
            }}
            className="px-3 py-2 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 text-sm font-semibold hover:bg-rose-100"
          >
            Esvaziar lixeira
          </button>
        )}
        {canLimparOrfas && orfasCount > 0 && (
          <button
            onClick={async () => {
              if (!confirm(`Mover ${orfasCount} ficha(s) órfã(s) para a lixeira? São fichas que aparecem nos mapas mas já não estão na Lista de Empresas. Podes restaurar depois.`)) return;
              setALimparOrfas(true);
              try {
                const r = await apagarFichasOrfas();
                notificar(r.apagadas === 1 ? '1 ficha órfã movida para a lixeira.' : `${r.apagadas} fichas órfãs movidas para a lixeira.`);
              } catch (e) {
                notificar(`Falha ao limpar: ${e instanceof Error ? e.message : String(e)}`, 'erro');
              } finally {
                setALimparOrfas(false);
              }
            }}
            disabled={aLimparOrfas}
            className="px-3 py-2 rounded-xl border border-amber-200 bg-amber-50 text-amber-800 text-sm font-semibold hover:bg-amber-100 disabled:opacity-50"
          >
            {aLimparOrfas ? 'A limpar…' : `Limpar ${orfasCount} órfã(s)`}
          </button>
        )}
      </div>
      <div className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-zinc-50 text-zinc-600"><tr><th className="text-left px-4 py-3">Tipo</th><th className="text-left px-4 py-3">Registo</th><th className="text-left px-4 py-3">Cliente</th><th className="text-left px-4 py-3">Apagado</th><th className="text-right px-4 py-3">Ações</th></tr></thead>
            <tbody className="divide-y divide-zinc-200">
              {entradas.length === 0 ? <tr><td colSpan={5} className="px-4 py-12 text-center text-zinc-500">Lixeira vazia — nada apagado.</td></tr> : entradas.map(r => (
                <tr key={`${r.tipo}:${r.id}`} className="hover:bg-zinc-50">
                  <td className="px-4 py-3"><span className="px-2 py-1 rounded-full bg-zinc-100 border border-zinc-200 text-xs">{tipoLabel[r.tipo]}</span></td>
                  <td className="px-4 py-3 font-medium max-w-[320px] truncate">{r.titulo || r.id}</td>
                  <td className="px-4 py-3 text-zinc-600">{r.clienteNome || '—'}</td>
                  <td className="px-4 py-3 whitespace-nowrap text-zinc-500">{new Date(r.deletedAt).toLocaleString('pt-PT')}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => restaurar(r)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs">Restaurar</button>
                      {canPurgar && <button onClick={() => purgar(r)} className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 text-xs hover:bg-rose-50">Apagar definitivo</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
