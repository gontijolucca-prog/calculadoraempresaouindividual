import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Search, Plus, CheckSquare, Calendar, Lock, Building2, Trash2, Eye, EyeOff, Copy, Shield, ArrowRight, Sparkles, ChevronLeft, ChevronRight, Clock, Briefcase, MessageSquare, X, Send, Archive, Share2, Pencil, ListChecks, Image as ImageIcon, ImagePlus, Download, ZoomIn, ZoomOut } from 'lucide-react';
import { useGabineteClientes, useGabineteTarefas, useGabineteObrigacoes, useGabineteCofre, useGabineteContactosGeral, useGabineteAlertas, useGabineteOcorrencias, useGabineteDocumentos, useGabineteColaboradores, useRegistoEmpresas } from './lib/useGabinete';
import { fundirClientesFantasma, apagarFichasOrfas } from './lib/dedupeAcao';
import { marcarObrigacaoEmTodoLado, marcarTarefaEmTodoLado } from './lib/obrigacaoEstado';
import { estadosPorChave, chaveObrigacao, chaveDaCelula } from './lib/obrigacaoIdentidade';
import { migrarAssuntosParaTarefasV1, linkColaboradorPorEmail, upsertCliente, deleteCliente, restaurarGabineteItem, purgarGabineteItem, purgarClienteDefinitivo, flushOutbox } from './lib/gabinete';
import { filterActive } from './lib/gabineteSelectors';
import { diasNoMes, inicioSemanaSegunda, diaValidoNoMes, primeiroDiaDoMes, itensOcultosNoDia } from './lib/agendaCalendario';
import { can, deriveRole } from './lib/permissions';
import { getSyncSnapshot, subscribeSync, type SyncSnapshot } from './lib/sync';
import { mesPermitidoNaCelula } from './lib/mapaCelulas';
import { mesclarTarefa } from './lib/tarefaEdit';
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
import { ToastHost } from './components/ToastHost';
import PilaresEditor from './components/PilaresEditor';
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

// Guia por tab interna do Gabinete (a sugestão muda conforme a tab ativa)
const GAB_TAB_GUIA: Record<string, ViewKey> = {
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

const VALID_GAB_TABS_SET = new Set<string>(['dashboard','mapa-controlo','mapa-rh','visao-geral','equipa','tarefas','cofre','gallery','agenda','obrigacoes','lixeira']);
export default function Gabinete({ tab: controlledTab, onTabChange, onStartTour, activeEmpresaId, activeEmpresaNome, onGoEmpresas, onSelectEmpresa }: { tab?: GabineteTab; onTabChange?: (t: GabineteTab) => void; onStartTour?: (v: ViewKey) => void; activeEmpresaId?: string | null; activeEmpresaNome?: string | null; onGoEmpresas?: () => void; onSelectEmpresa?: (id: string) => void }) {
  const [internalTab, setInternalTab] = useState<GabTab>('dashboard');
  // Âmbito dos mapas: por omissão TODOS os clientes (o filtro do cliente ativo
  // escondia os restantes e obrigava a trocar de empresa para ver o gabinete).
  const [ambitoMapas, setAmbitoMapas] = useState<'todos' | 'ativo'>('todos');
  const rawTab: GabineteTab = controlledTab ?? internalTab;
  const tab: GabineteTab = VALID_GAB_TABS_SET.has(rawTab) ? rawTab : 'gallery';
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
  const mapasComAmbito = tab === 'dashboard' || tab === 'mapa-controlo' || tab === 'mapa-rh' || tab === 'obrigacoes';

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
            {tab === 'dashboard' && <Dashboard clientes={clientesMapas} tarefas={tarefasMapas} obrigacoes={obrigacoesMapas} cofre={cofreResolvido} onGo={goFunction} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'mapa-rh' && <MapaRHView clientes={clientesMapas} obrigacoes={obrigacoesMapas} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'mapa-controlo' && <MapaControloView clientes={clientesMapas} obrigacoes={obrigacoesMapas} canEdit={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'tarefas' && (!activeEmpresaId ? <EscolherCliente clientes={clientesVisiveis} onSelect={onSelectEmpresa} onGoEmpresas={onGoEmpresas} /> : <TarefasView tarefas={tarefas} clientes={clientesVisiveis} obrigacoes={obrigacoes} activeEmpresaId={activeClienteId} activeEmpresaNome={activeEmpresaNome} canDelete={can(effectiveRole, 'apagar')} canGerirObrigacoes={can(effectiveRole, 'gerir-obrigacoes')} />)}
            {tab === 'equipa' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : ((can(effectiveRole, 'gerir-equipa') || can(effectiveRole, 'gerir-acessos')) ? <GabineteEquipa role={effectiveRole} /> : <SemPermissao titulo="Equipa" />))}
            {tab === 'agenda' && <AgendaView tarefas={tarefas} obrigacoes={obrigacoes} alertas={alertasF} clientes={clientesVisiveis} />}
            {tab === 'obrigacoes' && <ObrigacoesView obrigacoes={obrigacoesMapas} clientes={clientesMapas} activeEmpresaId={soClienteAtivo ? activeClienteId : null} canGerirObrigacoes={can(effectiveRole, 'gerir-obrigacoes')} />}
            {tab === 'lixeira' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : (can(effectiveRole, 'restaurar') ? <LixeiraView clientesAll={clientesAll} tarefasAll={tarefasAll} obrigacoesAll={obrigacoesAll} contactosAll={contactosAll} alertasAll={alertasAll} ocorrenciasAll={ocorrenciasAll} documentosAll={documentosAll} cofreAll={cofre} canPurgar={can(effectiveRole, 'purgar')} canVerCofre={can(effectiveRole, 'ver-cofre')} canLimparOrfas={can(effectiveRole, 'editar-clientes')} /> : <SemPermissao titulo="Lixeira" />))}
            {tab === 'cofre' && (!rolePronto ? <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-500">A verificar permissões…</div> : (can(effectiveRole, 'ver-cofre') ? <CofreView cofre={cofreResolvido} clientes={clientes} canDelete={can(effectiveRole, 'apagar')} canEdit={can(effectiveRole, 'editar-cofre')} /> : <SemPermissao titulo="Cofre" />))}
          </>
        )}
      </div>
      <ToastHost />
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
function CampoFiltro({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-[0.8px] text-zinc-500">{label}</span>
      {children}
    </div>
  );
}

const simboloStatus = (s: 'concluido'|'nao_concluido'|'sem_dados') => (s === 'concluido' ? '✓' : s === 'nao_concluido' ? '✕' : '—');

/**
 * Imprime só o mapa/quadro onde o botão vive.
 * O contentor da vista tem `data-print-scope`; o cartão do mapa tem
 * `data-print-map`. Assim o papel leva a tabela e não a app inteira.
 */
function imprimirMapa(ev: React.MouseEvent<HTMLButtonElement>, titulo: string): void {
  const scope = ev.currentTarget.closest('[data-print-scope]');
  const alvo = (scope?.querySelector('[data-print-map]') as HTMLElement | null)
    ?? document.querySelector<HTMLElement>('[data-print-map]');
  imprimirElemento(alvo, titulo, { paisagem: true });
}

function escritorioPdf() {
  const o = loadOfficeSettings();
  return { nome: o.nome, corPrimaria: o.corPrimaria, logoDataUrl: o.logoDataUrl };
}

/** Duplicados antigos da mesma célula: mantém só o que o clique atualiza. */
async function limparDuplicadosCelula(
  key: CellKey, tipos: readonly ObrigacaoTipo[],
  legado: Map<string, string> | undefined, manterId: string,
): Promise<void> {
  // A lista da UI já vem sem duplicados (LWW na leitura); para limpar é preciso
  // ver os registos crus, senão o perdedor ficava escondido para sempre.
  const todos = listObrigacoesCache();
  const dups = obterObrigacoesCelula(todos, key, tipos, legado).filter(o => o.id !== manterId);
  for (const d of dups) {
    try { await deleteObrigacao(d.id); } catch {}
  }
}

function Dashboard({ clientes, tarefas, obrigacoes, cofre, onGo, canEdit = true }: { clientes:GabineteCliente[]; tarefas:Tarefa[]; obrigacoes:Obrigacao[]; cofre:CofreEntrada[]; onGo:(t:GabTab)=>void; canEdit?: boolean }) {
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
    if (next.length === 0) { notificar('O cliente tem de ter pelo menos uma obrigação.', 'erro'); return; }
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

  type CellStatus = 'concluido' | 'nao_concluido' | 'sem_dados';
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
  const cellStatusOf = (cli: GabineteCliente, linha: LinhaDef, mes: number, anoNum: number): CellStatus => {
    const k = chaveDaCelula(cli.id, { id: linha.id, label: linha.label, tipos: linha.tipos }, anoNum, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    const o = obterObrigacaoCelula(
      obrigacoes,
      { clienteId: cli.id, mapa: 'quadro', refId: linha.id, ano: anoNum, mes },
      linha.tipos,
      legadoDoCliente(cli),
    );
    return estadoCelula(o);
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
      await upsertObrigacao(payload);
      await marcarObrigacaoEmTodoLado(payload, payload.estado);
      await limparDuplicadosCelula(key, linha.tipos, legado, payload.id);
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
    return <span title="Não Concluído" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] leading-none rounded ${withBg ? 'bg-red-600 text-white' : 'text-red-600 bg-red-50 border border-red-200'}`}>✕</span>;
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
      subtitulo: `Ano ${ano} · ${linhas.length} linha(s) · ✓ concluído · ✕ não concluído · — sem registo`,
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
              <option value="nao_concluido">✕ Não Concluído</option>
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
                          if (next.length === 0) { notificar('A empresa tem de ficar com pelo menos uma obrigação.', 'erro'); return; }
                          void setObrigacoesAtivas(clienteGerir, next).then(()=> showToast(`✓ ${clienteGerir.nome}: gravado`)).catch(e=> notificar((e as Error).message, 'erro'));
                          return;
                        }
                        if (todasObrigacoes) return;
                        const cur = quadroVisiveis ? [...quadroVisiveis] : catalogo.map(c=>c.id);
                        const next = cur.includes(def.id) ? cur.filter(id=>id!==def.id) : [...cur, def.id];
                        if (next.length===0) { notificar('Tem de ficar pelo menos uma visível', 'erro'); return; }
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
          <table className="w-full text-[13px] border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="bg-[#4A4A4A] text-white text-[11px] tracking-wide">
                <th className="text-left font-semibold px-2 py-2 w-[280px] min-w-[220px] sticky left-0 bg-[#4A4A4A] z-20 border-r border-[#606060]">Cliente</th>
                {meses.map(m=> <th key={m} className="text-center font-semibold px-1 py-2 w-[56px] min-w-[48px] border-l border-[#606060]">{m}</th>)}
              </tr>
            </thead>
            <tbody>
              {showVazio ? (
                <tr><td colSpan={13} className="px-4 py-16 text-center">
                  <div className="text-zinc-500 text-sm">Nenhum cliente corresponde aos filtros.</div>
                  <div className="text-zinc-400 text-xs mt-1">Crie clientes na carteira ou limpe os filtros.</div>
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
                          const cellBg = st==='concluido' ? 'bg-emerald-50' : st==='nao_concluido' ? 'bg-red-50' : '';
                          return (
                            <td key={idx} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                              <button onClick={()=>toggleCell(cli, linha, mesNum)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1">
                                {renderIcon(st, true)}
                              </button>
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
            <span className="inline-flex items-center gap-1.5"><span className="text-red-600 font-bold">✕</span> Não Concluído</span>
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
        Clica numa célula para alternar: — → ✓ → ✕ → —. Cada clique grava logo. Filtros: cliente / gestor / ano / obrigação. O quadro guarda em Firestore e atualiza live para toda a equipa.
      </div>
    </div>
  );
}

// ─── Mapa de Controlo Contabilidade — 7 pilares por trimestre ──────────────
function MapaControloView({ clientes, obrigacoes, canEdit = true }: { clientes:GabineteCliente[]; obrigacoes:Obrigacao[]; canEdit?: boolean }) {
  const colabs = useGabineteColaboradores();
  const meses = ['JAN','FEV','MAR','ABR','MAI','JUN','JUL','AGO','SET','OUT','NOV','DEZ'] as const;

  // Pilares dinâmicos persistentes (localStorage + Firestore) — editáveis
  type Pilar = { key: string; labelShort: string; labelFull: string; color: string; bgHeader: string; tipos: ObrigacaoTipo[] };
  const [pilaresRaw, setPilaresRaw] = useState<MapaPilarDef[]>(() => getMapaControloPilares());
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail as { items?: MapaPilarDef[] } | undefined;
      if (d?.items) setPilaresRaw(d.items as MapaPilarDef[]);
      else setPilaresRaw(getMapaControloPilares());
    };
    window.addEventListener('estudo360:mapa-controlo-updated', h as EventListener);
    return () => window.removeEventListener('estudo360:mapa-controlo-updated', h as EventListener);
  }, []);
  const pilares: Pilar[] = pilaresRaw.map(p => ({ key: p.id, labelShort: p.labelShort, labelFull: p.labelFull, color:'#374151', bgHeader:'bg-white', tipos: p.tipos }));
  const [showGerirMC, setShowGerirMC] = useState(false);
  const [showPilaresMC, setShowPilaresMC] = useState(false);
  const [novaMCLabel, setNovaMCLabel] = useState('');
  const [novaMCFull, setNovaMCFull] = useState('');
  const showToastMC = (m:string) => notificar(m);
  const handleAddMC = async () => { const s=novaMCLabel.trim(); if(!s){notificar('Escreve o nome curto', 'erro');return;} try{ const d=await addMapaControloPilar(s, novaMCFull.trim()||s); setPilaresRaw(getMapaControloPilares()); setNovaMCLabel(''); setNovaMCFull(''); showToastMC(`✓ “${d.labelShort}” adicionado — gravado`);}catch(e:unknown){notificar((e as Error).message, 'erro');} };
  const handleDelMC = async (id:string) => {
    const lab=pilaresRaw.find(p=>p.id===id)?.labelShort||id;
    const usos = obrigacoes.filter(o => !o.deletedAt && o.mapa === 'controlo' && o.pilarId === id).length;
    if(!confirm(usos ? `Apagar “${lab}”? ${usos} registo(s) deixam de aparecer neste mapa (continuam em Obrigações).` : `Apagar “${lab}”?`))return;
    try{ await deleteMapaControloPilar(id); setPilaresRaw(getMapaControloPilares()); showToastMC(`✓ “${lab}” apagado — gravado`);}catch(e:unknown){notificar((e as Error).message, 'erro');}
  };

  const [obrEditingIdMC, setObrEditingIdMC] = useState<string | null>(null);
  const [novaPilarCliMC, setNovaPilarCliMC] = useState('');
  const togglePilarCliMC = async (cli: GabineteCliente, id: string) => {
    if (!canEdit) { showToastMC('O seu cargo não permite gerir obrigações.'); return; }
    try { await togglePilarCliente(cli, 'controlo', id); showToastMC(`✓ ${cli.nome}: gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const addPilarCliMC = async (_cli: GabineteCliente) => {
    if (!canEdit) { showToastMC('O seu cargo não permite gerir obrigações.'); return; }
    const s = novaPilarCliMC.trim();
    if (!s) { notificar('Escreve o nome da obrigação', 'erro'); return; }
    try { await addMapaControloPilar(s, s); setNovaPilarCliMC(''); setPilaresRaw(getMapaControloPilares()); showToastMC(`✓ “${s}” adicionada a todas as empresas — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const delPilarCliMC = async (_cli: GabineteCliente, id: string, label: string) => {
    if (!canEdit) { showToastMC('O seu cargo não permite gerir obrigações.'); return; }
    if (!confirm(`Apagar “${label}” de todas as empresas? (os registos lançados continuam em Obrigações)`)) return;
    try { await deleteMapaControloPilar(id); setPilaresRaw(getMapaControloPilares()); showToastMC(`✓ “${label}” apagada — gravado`); } catch (e: unknown) { notificar((e as Error).message, 'erro'); }
  };
  const [ano, setAno] = useState<number>(new Date().getFullYear());
  const [trim, setTrim] = useState<string>(''); // '' = todos, '1'..'4'
  const [filtroCliente, setFiltroCliente] = useState('');
  const [gestor, setGestor] = useState<string>('');
  const [grupo, setGrupo] = useState<string>(''); // tag cliente
  const [filtroPilar, setFiltroPilar] = useState<string>(''); // tipo de tarefa = pilar
  const [filtroEstado, setFiltroEstado] = useState<string>(''); // '' todos | 'concluido' | 'nao_concluido'
  const [filtroRegime, setFiltroRegime] = useState<string>(''); // '' todos | 'isencao53'|'trimestral'|'mensal'
  const [mcVisiveis, setMcVisiveis] = useState<string[] | null>(() => getMapaControloVisiveis());
  useEffect(()=>{
    const h=(e:Event)=>{ const d=(e as CustomEvent).detail as { ids?: string[] | null }|undefined; setMcVisiveis(d?.ids ?? getMapaControloVisiveis()); };
    window.addEventListener('estudo360:mapa-controlo-visiveis-updated', h as EventListener);
    return ()=>window.removeEventListener('estudo360:mapa-controlo-visiveis-updated', h as EventListener);
  },[]);
  const pilaresVisiveis = (()=>{
    if (filtroPilar) return pilares.filter(p=>p.key===filtroPilar);
    if (mcVisiveis && mcVisiveis.length) return pilares.filter(p=> mcVisiveis.includes(p.key));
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

  type MapaStatus = 'concluido'|'nao_concluido'|'sem_dados';
  const pilaresDoCliente = (cli: GabineteCliente): Pilar[] =>
    getPilaresCliente(cli, 'controlo')
      .filter(p => p.ativo)
      .filter(p => !filtroPilar || p.id === filtroPilar)
      .filter(p => !(mcVisiveis && mcVisiveis.length) || mcVisiveis.includes(p.id))
      .map(p => ({ key: p.id, labelShort: p.labelShort, labelFull: p.labelFull, color: '#374151', bgHeader: 'bg-white', tipos: p.tipos }));

  const legadoDe = (cli: GabineteCliente): Map<string, string> =>
    resolverPilarLegado(
      obrigacoes.filter(o => o.clienteId === cli.id),
      // Atribuição estável: usa TODOS os pilares definidos, mesmo os escondidos
      // na UI. Esconder uma coluna não pode reatribuir o histórico a outra.
      getPilaresCliente(cli, 'controlo')
        .map(p => ({ id: p.id, label: p.labelShort, labelFull: p.labelFull, tipos: p.tipos })),
    );

  const estadosChave = useMemo(() => estadosPorChave(obrigacoes), [obrigacoes]);
  const getStatus = (cli:GabineteCliente, pilar:Pilar, mes:number, legado?: Map<string,string>): MapaStatus => {
    const k = chaveDaCelula(cli.id, { id: pilar.key, label: pilar.labelShort, labelFull: pilar.labelFull, tipos: pilar.tipos }, ano, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    const o = obterObrigacaoCelula(
      obrigacoes,
      { clienteId: cli.id, mapa: 'controlo', refId: pilar.key, ano, mes },
      pilar.tipos,
      legado ?? legadoDe(cli),
    );
    return estadoCelula(o);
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

  const [pendingMC, setPendingMC] = useState<Set<string>>(() => new Set());
  const toggleCell = async (cli:GabineteCliente, pilar:Pilar, mes:number) => {
    if (!canEdit) { showToastMC('O seu cargo não permite editar obrigações.'); return; }
    if (!mesPermitidoNaCelula({ id: pilar.key, labelShort: pilar.labelShort, labelFull: pilar.labelFull }, mes)) {
      showToastMC('Pilar trimestral: regista em mar, jun, set ou dez.'); return;
    }
    const key: CellKey = { clienteId: cli.id, mapa: 'controlo', refId: pilar.key, ano, mes };
    const k = chaveCelula(key);
    if (pendingMC.has(k)) return;
    const mm = String(mes).padStart(2, '0');
    setPendingMC(prev => new Set(prev).add(k));
    try {
      const legado = legadoDe(cli);
      const existing = obterObrigacaoCelula(obrigacoes, key, pilar.tipos, legado);
      const payload = construirObrigacaoDaCelula(key, { id: pilar.key, label: pilar.labelShort, labelFull: pilar.labelFull, tipos: pilar.tipos }, { id: cli.id, nome: cli.nome }, existing);
      await upsertObrigacao(payload);
      await marcarObrigacaoEmTodoLado(payload, payload.estado);
      await limparDuplicadosCelula(key, pilar.tipos, legado, payload.id);
      logAudit('save_obrigacao_celula', `${pilar.labelShort} ${mm}/${ano} — ${cli.nome}`, {
        mapa: 'controlo', pilarId: pilar.key, ano, mes, antes: existing?.estado ?? null, depois: payload.estado,
      }, cli.id);
      showToastMC(`✓ ${pilar.labelShort} ${mm}/${ano} — gravado`);
    } catch (e) {
      notificar(`Não gravou: ${e instanceof Error ? e.message : String(e)}`, 'erro');
    } finally {
      setPendingMC(prev => { const n = new Set(prev); n.delete(k); return n; });
    }
  };

  const renderIcon = (st:string, withBg=false) => {
    if(st==='concluido') return <span className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-emerald-600 text-white':'text-emerald-600 bg-emerald-50 border border-emerald-200'}`}>✓</span>;
    if(st==='sem_dados') return <span title="Sem registo — clica para registar" className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-white text-zinc-400 border border-zinc-300':'text-zinc-400 bg-white border border-zinc-200'}`}>—</span>;
    return <span className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-red-600 text-white':'text-red-600 bg-red-50 border border-red-200'}`}>✕</span>;
  };

  const exportCSV = () => {
    const rows:string[]=[]; const mesesVisiveis=visMeses.map(i=>meses[i]); const header=['Cliente','Nº','Pilar',...mesesVisiveis].join(';'); rows.push(header);
    for(const cli of clientesFiltrados){ for(const pi of pilaresDoCliente(cli)){ const cells=visMeses.map(mi=>{ const mes=mi+1; const st=getStatus(cli,pi,mes); const map:Record<MapaStatus,string>={concluido:'Concluído',nao_concluido:'Não Concluído',sem_dados:'—'}; return map[st]; }); rows.push([cli.nome, cli.nif||'', pi.labelFull, ...cells].join(';')); } }
    const csv=rows.join('\n'); const blob=new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8;'}); const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`Mapa_Controlo_${ano}${trim?'_T'+trim:''}.csv`; a.click(); URL.revokeObjectURL(url);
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
      titulo: 'Mapa de contabilidade',
      subtitulo: `Ano ${ano}${trim ? ` · T${trim}` : ''} · ${clientesFiltrados.length} cliente(s) · ${linhas.length} linha(s)`,
      escritorio: escritorioPdf(),
      paisagem: true,
      nomeFicheiro: `Mapa-Controlo-${ano}${trim ? `-T${trim}` : ''}`,
    });
    pdf.matriz(cab, linhas);
    pdf.nota('Cada célula guarda a obrigação do pilar no mês. ✓ concluído · ✕ não concluído · — sem registo.');
    pdf.save();
  };

  const grupos = Array.from(new Set(clientes.flatMap(c=> c.tags||[])));

  return (
    <div data-print-scope className="space-y-3">
      {/* Filtros — réplica imagem 2 (Nº Mapa, Ano, Trimestre, Cliente, Gestor, Grupo) + ano local */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm p-3 space-y-2.5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 items-end">
          <CampoFiltro label="Nº Mapa">
            <input value="5" readOnly className="w-full px-2 py-1.5 rounded border border-zinc-300 bg-zinc-50 text-sm text-center" />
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
            <button onClick={e=>imprimirMapa(e,'Mapa de contabilidade')} className="h-[34px] px-3 rounded border border-zinc-300 bg-white text-xs font-medium hover:bg-zinc-50">Imprimir</button>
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
          <CampoFiltro label="Tipo de tarefa" className="sm:col-span-1">
            <select value={filtroPilar} onChange={e=>setFiltroPilar(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm focus:ring-1 focus:ring-zinc-300 focus:border-zinc-400">
              <option value="">(todos os tipos)</option>
              {pilares.map(p=> <option key={p.key} value={p.key}>{p.labelFull}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Estado">
            <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="concluido">✓ Concluído</option>
              <option value="nao_concluido">✕ Não Concluído</option>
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
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-200 mt-2">
          {canEdit && <button onClick={()=>setShowPilaresMC(true)} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-300 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50" title="Escolher pilares por empresa (nomes e visibilidade) — grava permanente">Pilares por empresa</button>}
          {canEdit && <button onClick={()=>setShowGerirMC(!showGerirMC)} className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors shadow-sm ${showGerirMC ? 'bg-zinc-900 text-white border-zinc-900' : 'bg-[var(--accent)] text-white border-[var(--accent)] hover:bg-blue-600'}`} title="Adicionar, apagar e escolher pilares visíveis — grava permanente">
            <Plus className="w-3.5 h-3.5" /> Gerir pilares
          </button>}
          {mcVisiveis !== null && <span className="text-xs text-zinc-500 whitespace-nowrap">{mcVisiveis.length}/{pilares.length} visíveis</span>}
          {mcVisiveis === null && <span className="text-xs text-zinc-500 whitespace-nowrap">Todos visíveis</span>}
          <span className="ml-auto text-[11px] text-zinc-400 whitespace-nowrap">Cada alteração grava logo</span>
        </div>
        {showGerirMC && (
          <div className="rounded-xl border border-zinc-300 bg-zinc-50 p-3 space-y-3 animate-in fade-in duration-200">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-zinc-900">Gerir pilares — Mapa de Controlo</h4>
              <button onClick={()=>setShowGerirMC(false)} className="p-1.5 rounded-lg hover:bg-zinc-200 text-zinc-500"><X className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap gap-2">
              <input value={novaMCLabel} onChange={e=>setNovaMCLabel(e.target.value)} placeholder="Nome curto (ex: Tesouraria)" className="flex-1 min-w-[200px] max-w-[340px] px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm" />
              <input value={novaMCFull} onChange={e=>setNovaMCFull(e.target.value)} placeholder="Nome completo (opcional)" className="flex-1 min-w-[200px] max-w-[340px] px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm" />
              <button onClick={handleAddMC} className="px-4 py-2 rounded-lg bg-[var(--accent)] text-white text-sm font-semibold hover:bg-blue-600">Adicionar</button>
              <button onClick={()=>{ if(confirm('Repor pilares originais (7)?')){ void resetMapaControloPilares().then(()=> setPilaresRaw(getMapaControloPilares())); showToastMC('✓ Reposto — gravado'); } }} className="px-3 py-2 rounded-lg border border-zinc-300 bg-white text-sm">Repor</button>
            </div>
            <div className="flex flex-wrap gap-2">
              {pilaresRaw.map(def=>(
                <span key={def.id} className="inline-flex items-center gap-1.5 pl-3 pr-1 py-1 rounded-full border bg-white text-sm shadow-sm">
                  <span className="font-medium text-zinc-800">{def.labelShort}</span>
                  <button onClick={()=>handleDelMC(def.id)} className="p-1 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600" title={`Apagar ${def.labelShort}`}><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              ))}
            </div>
            <div className="pt-2 border-t border-zinc-200">
              <p className="text-xs font-semibold text-zinc-600 mb-1.5">Visíveis no mapa (filtro global)</p>
              <div className="flex flex-wrap gap-1.5">
                {pilares.map(p=>{
                  const isVis = mcVisiveis === null || mcVisiveis.includes(p.key);
                  return (
                    <label key={p.key} className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border text-xs cursor-pointer transition-colors ${isVis ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-white border-zinc-200 text-zinc-400 line-through'}`}>
                      <input type="checkbox" checked={isVis} onChange={()=>{
                        const cur = mcVisiveis ? [...mcVisiveis] : pilares.map(x=>x.key);
                        const next = cur.includes(p.key) ? cur.filter(id=>id!==p.key) : [...cur, p.key];
                        if(next.length===0){ notificar('Tem de ficar pelo menos um visível', 'erro'); return; }
                        if(next.length===pilares.length){ setMapaControloVisiveis(null); setMcVisiveis(null); showToastMC('✓ Todos visíveis — gravado'); }
                        else { setMapaControloVisiveis(next); setMcVisiveis(next); showToastMC('✓ Filtro gravado'); }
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
          <table className="w-full text-[13px] border-collapse">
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
                const pilaresCli = getPilaresCliente(cli, 'controlo');
                const ativasCli = pilaresCli.filter(p => p.ativo).length;
                const editingObr = obrEditingIdMC === cli.id;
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
                          <button onClick={()=>setObrEditingIdMC(editingObr ? null : cli.id)} title="Escolher obrigações deste cliente" className={`shrink-0 p-1 rounded hover:bg-zinc-300 ${editingObr ? 'bg-zinc-300' : ''}`}><ListChecks className="w-3.5 h-3.5 text-zinc-600" /></button>
                        </div>
                        {editingObr && (
                          <div className="mt-1.5 mb-1 bg-white rounded-lg border border-zinc-300 p-2">
                            <div className="flex flex-wrap gap-1.5">
                              {pilaresCli.map(p => (
                                <span key={p.id} className={`inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-full border text-[11px] transition-all duration-200 ${p.ativo ? 'bg-emerald-50 border-emerald-300 text-emerald-800' : 'bg-zinc-50 border-zinc-200 text-zinc-400'}`}>
                                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                    <input type="checkbox" checked={p.ativo} onChange={()=>togglePilarCliMC(cli, p.id)} className="w-3.5 h-3.5 accent-emerald-600" />
                                    {p.labelShort}
                                  </label>
                                  <button onClick={()=>delPilarCliMC(cli, p.id, p.labelShort)} title={`Apagar ${p.labelShort} de todas as empresas`} className="p-0.5 rounded-full hover:bg-red-50 text-zinc-400 hover:text-red-600"><Trash2 className="w-3 h-3" /></button>
                                </span>
                              ))}
                            </div>
                            <div className="mt-2 flex gap-1.5">
                              <input value={novaPilarCliMC} onChange={e=>setNovaPilarCliMC(e.target.value)} placeholder="Nova obrigação (ex: Tesouraria)" className="flex-1 min-w-[160px] px-2 py-1.5 rounded-lg border border-zinc-300 bg-white text-[12px]" onKeyDown={e=>{ if(e.key==='Enter') void addPilarCliMC(cli); }} />
                              <button onClick={()=>addPilarCliMC(cli)} className="px-2.5 py-1.5 rounded-lg bg-[var(--accent)] text-white text-[12px] font-semibold">Adicionar</button>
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
                          const cellBg = st==='concluido' ? 'bg-emerald-50' : st==='nao_concluido' ? 'bg-red-50' : '';
                          return (
                            <td key={mi} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                              <button onClick={()=>toggleCell(cli,pi,mes)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1">{renderIcon(st, true)}</button>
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
            <button onClick={e=>imprimirMapa(e,'Mapa de contabilidade')} className="px-3 py-1.5 rounded border border-zinc-400 bg-white">Imprimir</button>
            <button onClick={exportCSV} className="px-3 py-1.5 rounded border border-zinc-400 bg-white">Exportar CSV</button>
            <button onClick={exportPDF} className="px-3 py-1.5 rounded border border-[var(--accent)] bg-[var(--accent)] text-white">Exportar PDF</button>
            <button onClick={()=>{ const s=new Set<string>(); clientesFiltrados.forEach(c=>s.add(c.id)); setCollapsed(new Set()); }} className="hidden sm:inline-flex px-3 py-1.5 rounded border border-zinc-400 bg-white">Expandir todos</button>
            <button onClick={()=>setCollapsed(new Set(clientesFiltrados.map(c=>c.id)))} className="hidden sm:inline-flex px-3 py-1.5 rounded border border-zinc-400 bg-white">Colapsar todos</button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-zinc-700">
            <span className="inline-flex items-center gap-1.5"><span className="inline-flex w-5 h-5 items-center justify-center rounded bg-emerald-600 text-white font-bold text-[11px]">✓</span> Concluído</span>
            <span className="inline-flex items-center gap-1.5"><span className="inline-flex w-5 h-5 items-center justify-center rounded bg-red-600 text-white font-bold text-[11px]">✕</span> Não Concluído</span>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-zinc-500 px-1">Mapa de controlo por gabinete isolado: cada célula guarda uma obrigação (clica para alternar: — → ✓ → ✕ → —). Filtros por cliente, gestor, grupo e trimestre. Cores vivas por fase da contabilidade.</p>

      {showPilaresMC && (
        <PilaresEditor mapa="controlo" clientes={clientes} onClose={() => setShowPilaresMC(false)} onChanged={() => { setPilaresRaw(getMapaControloPilares()); }} />
      )}
    </div>
  );
}

function MapaRHView({ clientes, obrigacoes, canEdit = true }: { clientes:GabineteCliente[]; obrigacoes:Obrigacao[]; canEdit?: boolean }) {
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
  const [filtroEstado, setFiltroEstado] = useState<string>(''); // '' todos | 'concluido' | 'nao_concluido'
  const [filtroRegime, setFiltroRegime] = useState<string>(''); // '' todos | 'isencao53'|'trimestral'|'mensal'
  const [rhVisiveis, setRhVisiveis] = useState<string[] | null>(()=> getMapaRHVisiveis());
  useEffect(()=>{
    const h=(e:Event)=>{ const d=(e as CustomEvent).detail as { ids?: string[] | null }|undefined; setRhVisiveis(d?.ids ?? getMapaRHVisiveis()); };
    window.addEventListener('estudo360:mapa-rh-visiveis-updated', h as EventListener);
    return ()=>window.removeEventListener('estudo360:mapa-rh-visiveis-updated', h as EventListener);
  },[]);
  const pilaresVisiveis = (()=>{
    if (filtroPilar) return pilares.filter(p=>p.key===filtroPilar);
    if (rhVisiveis && rhVisiveis.length) return pilares.filter(p=> rhVisiveis.includes(p.key));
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

  type MapaStatus = 'concluido'|'nao_concluido'|'sem_dados';
  const pilaresDoCliente = (cli: GabineteCliente): Pilar[] =>
    getPilaresCliente(cli, 'rh')
      .filter(p => p.ativo)
      .filter(p => !filtroPilar || p.id === filtroPilar)
      .filter(p => !(rhVisiveis && rhVisiveis.length) || rhVisiveis.includes(p.id))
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
  const getStatus = (cli:GabineteCliente, pilar:Pilar, mes:number, legado?: Map<string,string>): MapaStatus => {
    const k = chaveDaCelula(cli.id, { id: pilar.key, label: pilar.labelShort, labelFull: pilar.labelFull, tipos: pilar.tipos }, ano, mes);
    if (k && estadosChave.get(k) === 'entregue') return 'concluido';
    const o = obterObrigacaoCelula(
      obrigacoes,
      { clienteId: cli.id, mapa: 'rh', refId: pilar.key, ano, mes },
      pilar.tipos,
      legado ?? legadoDe(cli),
    );
    return estadoCelula(o);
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
      await upsertObrigacao(payload);
      await marcarObrigacaoEmTodoLado(payload, payload.estado);
      await limparDuplicadosCelula(key, pilar.tipos, legado, payload.id);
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
    return <span className={`inline-flex w-6 h-6 items-center justify-center font-bold text-[13px] rounded ${withBg?'bg-red-600 text-white':'text-red-600 bg-red-50 border border-red-200'}`}>✕</span>;
  };

  const exportCSV = () => {
    const rows:string[]=[]; const mesesVisiveis=visMeses.map(i=>meses[i]); const header=['Cliente','Nº','Pilar',...mesesVisiveis].join(';'); rows.push(header);
    for(const cli of clientesFiltrados){ for(const pi of pilaresDoCliente(cli)){ const cells=visMeses.map(mi=>{ const mes=mi+1; const st=getStatus(cli,pi,mes); const map:Record<MapaStatus,string>={concluido:'Concluído',nao_concluido:'Não Concluído',sem_dados:'—'}; return map[st]; }); rows.push([cli.nome, cli.nif||'', pi.labelFull, ...cells].join(';')); } }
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
    pdf.nota('Cada célula guarda a obrigação do pilar no mês. ✓ concluído · ✕ não concluído · — sem registo.');
    pdf.save();
  };

  const grupos = Array.from(new Set(clientes.flatMap(c=> c.tags||[])));

  return (
    <div data-print-scope className="space-y-3">
      {/* Filtros — réplica imagem 2 (Nº Mapa, Ano, Trimestre, Cliente, Gestor, Grupo) + ano local */}
      <div className="bg-white rounded-xl border border-zinc-200 shadow-sm p-3 space-y-2.5">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6 items-end">
          <CampoFiltro label="Nº Mapa">
            <input value="5" readOnly className="w-full px-2 py-1.5 rounded border border-zinc-300 bg-zinc-50 text-sm text-center" />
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
          <CampoFiltro label="Tipo de tarefa" className="sm:col-span-1">
            <select value={filtroPilar} onChange={e=>setFiltroPilar(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm focus:ring-1 focus:ring-zinc-300 focus:border-zinc-400">
              <option value="">(todos os tipos)</option>
              {pilares.map(p=> <option key={p.key} value={p.key}>{p.labelFull}</option>)}
            </select>
          </CampoFiltro>
          <CampoFiltro label="Estado">
            <select value={filtroEstado} onChange={e=>setFiltroEstado(e.target.value)} className="w-full min-w-0 px-2 py-1.5 rounded border border-zinc-300 bg-white text-sm">
              <option value="">(todos)</option>
              <option value="concluido">✓ Concluído</option>
              <option value="nao_concluido">✕ Não Concluído</option>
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
                        if(next.length===0){ notificar('Tem de ficar pelo menos um visível', 'erro'); return; }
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
          <table className="w-full text-[13px] border-collapse">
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
                          const cellBg = st==='concluido' ? 'bg-emerald-50' : st==='nao_concluido' ? 'bg-red-50' : '';
                          return (
                            <td key={mi} className={`text-center border-l border-zinc-200 py-0.5 ${cellBg}`}>
                              <button onClick={()=>toggleCell(cli,pi,mes)} className="w-full h-full flex items-center justify-center hover:brightness-95 rounded py-1">{renderIcon(st, true)}</button>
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
            <span className="inline-flex items-center gap-1.5"><span className="inline-flex w-5 h-5 items-center justify-center rounded bg-red-600 text-white font-bold text-[11px]">✕</span> Não Concluído</span>
          </div>
        </div>
      </div>

      <p className="text-[11px] text-zinc-500 px-1">Mapa de controlo por gabinete isolado: cada célula guarda uma obrigação (clica para alternar: — → ✓ → ✕ → —). Filtros por cliente, gestor, grupo e trimestre. Cores vivas por fase da contabilidade.</p>

      {showPilaresRH && (
        <PilaresEditor mapa="rh" clientes={clientes} onClose={() => setShowPilaresRH(false)} onChanged={() => { setPilaresRaw(getMapaRHPilares()); }} />
      )}
    </div>
  );
}




// ─── Agenda — Fase 1 ────────────────────────────────────────────────────────
function AgendaView({ tarefas, obrigacoes, alertas, clientes }: { tarefas: Tarefa[]; obrigacoes: Obrigacao[]; alertas: AlertaGabinete[]; clientes: GabineteCliente[] }) {
  // Agenda com padding extra no mobile para não tapar com a pill

  const [cur, setCur] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [sel, setSel] = useState<number | null>(() => new Date().getDate());
  const anoCur = cur.getFullYear();
  const mesCur = cur.getMonth() + 1;
  const ym = `${anoCur}-${String(mesCur).padStart(2,'0')}`;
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
    return map;
  }, [tarefas, obrigacoes, alertas, cur]);
  const selEvents = sel ? (eventsByDay[sel] || { tarefas: [], obrs: [], alertas: [] }) : { tarefas: [], obrs: [], alertas: [] };
  const weekDays = ['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
  const mesLabel = cur.toLocaleDateString('pt-PT', { month: 'long', year: 'numeric' });
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 data-guia="agenda-mes" className="text-lg font-bold capitalize flex items-center gap-2"><Calendar className="w-5 h-5 text-[var(--accent)]" /> {mesLabel}</h2>
        <div className="flex gap-1">
          <button onClick={() => moverMes(-1)} aria-label="Mês anterior" className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50"><ChevronLeft className="w-4 h-4" /></button>
          <button onClick={irHoje} className="px-3 py-2 rounded-xl border border-zinc-200 bg-white text-sm hover:bg-zinc-50">Hoje</button>
          <button onClick={() => moverMes(1)} aria-label="Mês seguinte" className="p-2 rounded-xl border border-zinc-200 bg-white hover:bg-zinc-50"><ChevronRight className="w-4 h-4" /></button>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-2xl border border-zinc-200 p-4">
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-zinc-500 mb-2">{weekDays.map(w=> <div key={w} className="py-2">{w}</div>)}</div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({length: startMon}).map((_,i)=> <div key={'e'+i} className="h-[84px]" />)}
            {Array.from({length: daysInMonth}).map((_,i)=> {
              const d = i+1;
              const ev = eventsByDay[d];
              const count = ev ? ev.tarefas.length + ev.obrs.length + ev.alertas.length : 0;
              const ocultos = itensOcultosNoDia(ev);
              const isSel = sel===d;
              const hoje = new Date();
              const isToday = hoje.getFullYear()===anoCur && hoje.getMonth()+1===mesCur && hoje.getDate()===d;
              return (
                <button key={d} onClick={()=>setSel(d)} className={`h-[84px] rounded-xl border text-left p-2 flex flex-col gap-1 transition ${isSel ? 'bg-[var(--accent)] text-white border-[var(--accent)] shadow' : isToday ? 'bg-blue-50 border-blue-200' : 'bg-white border-zinc-200 hover:bg-zinc-50'}`}>
                  <span className={`text-sm font-bold ${isSel ? 'text-white' : isToday ? 'text-[var(--accent)]' : 'text-zinc-900'}`}>{d}</span>
                  {count>0 && (
                    <div className="space-y-0.5">
                      {ev.tarefas.slice(0,2).map(t=> <div key={t.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>{t.titulo.slice(0,18)}</div>)}
                      {ev.obrs.slice(0,2).map(o=> <div key={o.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-emerald-100 text-emerald-800'}`}>{o.tipo.toUpperCase()}</div>)}
                      {ev.alertas.slice(0,2).map(a=> <div key={a.id} className={`text-[10px] truncate px-1.5 py-0.5 rounded-full ${isSel ? 'bg-white/20 text-white' : 'bg-rose-100 text-rose-800'}`}>{a.texto.slice(0,18)}</div>)}
                      {ocultos>0 && <div className={`text-[10px] ${isSel? 'text-white/70':'text-zinc-500'}`}>+{ocultos} mais</div>}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <h3 data-guia="agenda-dia" className="font-semibold flex items-center gap-2">{sel ? `${sel} de ${mesLabel}` : 'Seleciona um dia'} {sel && <span className="text-xs font-normal text-zinc-500">({(selEvents.tarefas.length+selEvents.obrs.length+selEvents.alertas.length)} itens)</span>}</h3>
          {!sel ? <div className="py-12 text-center text-sm text-zinc-500">Clique num dia do calendário</div> : (selEvents.tarefas.length+selEvents.obrs.length+selEvents.alertas.length===0 ? <div className="py-12 text-center text-sm text-zinc-500 border-2 border-dashed border-zinc-200 rounded-xl mt-3">Nada para este dia. Cria uma tarefa para {sel}/{cur.getMonth()+1}</div> : (
            <div className="space-y-2 mt-3">
              {selEvents.tarefas.map(t=> (
                <div key={t.id} className="p-3 rounded-xl border border-zinc-200 hover:bg-zinc-50">
                  <div className="text-sm font-medium">{t.titulo}</div>
                  <div className="text-xs text-zinc-500">{t.clienteNome||'—'} • {t.prioridade} • {t.estado}</div>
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
  const dataInput = (ms?: number) => {
    if (!ms) return '';
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  // O input date devolve "AAAA-MM-DD": interpretar como meio-dia local evita
  // que a tarefa caia no dia anterior (UTC em Portugal é -1h no inverno).
  const msDeInputDate = (v: string): number | undefined => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (!m) return undefined;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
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
    if (!form.titulo?.trim()) return notificar('Título obrigatório', 'erro');
    const campos: Partial<Tarefa> = {
      titulo: form.titulo!.trim(),
      descricao: form.descricao?.trim(),
      tipo: (form.tipo as Tarefa['tipo']) || 'tarefa',
      estado: (form.estado as Tarefa['estado']) || 'todo',
      prioridade: (form.prioridade as Tarefa['prioridade']) || 'media',
      clienteId: (form.clienteId as string) || activeEmpresaId || undefined,
      clienteNome: clientes.find(c=>c.id=== (form.clienteId || activeEmpresaId))?.nome || activeEmpresaNome || undefined,
      dataVencimento: form.dataVencimento ? (typeof form.dataVencimento === 'number' ? form.dataVencimento : new Date(form.dataVencimento as unknown as string).getTime()) : undefined,
      updatedAt: Date.now(),
    };
    const original = form.id ? tarefas.find(t => t.id === form.id) : undefined;
    const t: Tarefa = original
      ? mesclarTarefa(original, campos)
      : {
          ...(campos as Omit<Tarefa, 'id' | 'createdAt' | 'updatedAt' | 'origem'>),
          id: newTarefaId(), origem: 'manual', createdAt: Date.now(), updatedAt: Date.now(),
        } as Tarefa;
    await upsertTarefa(t);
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
        <div className="fixed inset-0 z-30 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4" onClick={()=>setShowNew(false)}>
          <div className="w-full max-w-[560px] bg-white rounded-2xl p-6 border border-zinc-200 shadow-xl" onClick={e=>e.stopPropagation()}>
            <h3 className="font-semibold">{form.id ? 'Editar tarefa' : 'Nova tarefa'}</h3>
            <p className="text-sm text-zinc-500">Preenche os campos. Fica guardada no gabinete e aparece na lista.</p>
            <div className="grid grid-cols-1 gap-3 mt-4">
              <div>
                <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Título <span className="text-red-500">*</span></label>
                <input required value={form.titulo||''} onChange={e=>setForm({...form, titulo:e.target.value})} placeholder="ex: Pedir documentos em falta" className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm" />
              </div>
              <textarea value={form.descricao||''} onChange={e=>setForm({...form, descricao:e.target.value})} placeholder="Descrição (opcional)" rows={2} className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Cliente</label>
                  <select value={(form.clienteId as string) || activeEmpresaId || ''} onChange={e=>setForm({...form, clienteId:e.target.value||undefined})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm">
                    <option value="">Sem cliente (gabinete)</option>
                    {clientes.map(c=> <option key={c.id} value={c.id}>{c.nome}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-[700] uppercase tracking-[1px] text-zinc-500 mb-1">Vencimento</label>
                  <input type="date" value={dataInput(form.dataVencimento as unknown as number)} onChange={e=>setForm({...form, dataVencimento: e.target.value ? msDeInputDate(e.target.value) as unknown as typeof form.dataVencimento : undefined})} className="w-full px-3 py-2.5 rounded-xl border border-zinc-200 text-sm" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <select value={form.tipo} onChange={e=>setForm({...form, tipo:e.target.value as never})} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="tarefa">Tarefa</option><option value="obrigacao">Obrigação</option><option value="lembrete">Lembrete</option></select>
                <select value={form.prioridade} onChange={e=>setForm({...form, prioridade:e.target.value as never})} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="baixa">Baixa</option><option value="media">Média</option><option value="alta">Alta</option><option value="urgente">Urgente</option></select>
                <select value={form.estado} onChange={e=>setForm({...form, estado:e.target.value as never})} className="px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm"><option value="todo">A fazer</option><option value="doing">Em curso</option><option value="done">Feito</option><option value="atrasada">Atrasada</option></select>
              </div>
            </div>
            <div className="flex justify-end gap-2 mt-6"><button onClick={()=>{ setShowNew(false); setForm({ tipo:'tarefa', prioridade:'media', estado:'todo' }); }} className="px-4 py-2.5 rounded-xl border border-zinc-200 text-sm">Cancelar</button><button onClick={handleSave} className="px-4 py-2.5 rounded-xl bg-[var(--accent)] text-white text-sm font-medium">Guardar tarefa</button></div>
          </div>
        </div>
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
                  <td className="px-4 py-3"><span className={`px-2 py-1 rounded-full text-xs border ${estado==='entregue' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : estado==='atrasada' ? 'bg-rose-50 text-rose-700 border-rose-200' : estado==='dispensada' ? 'bg-zinc-100 text-zinc-500 border-zinc-200' : 'bg-amber-50 text-amber-700 border-amber-200'}`}>{estado}</span></td>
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
                    <span className={`text-sm truncate ${plain ? 'font-mono tracking-widest' : (selected.cipher || getSegredoCompat(selected)) ? 'font-mono tracking-widest' : 'text-zinc-400'}`}>{plain ? plain : (selected.cipher || getSegredoCompat(selected)) ? '••••••••••••' : 'Sem password'}</span>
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
              <span className={`truncate text-sm ${plain ? 'font-mono' : (selected.cipher || getSegredoCompat(selected)) ? 'tracking-widest' : 'text-zinc-400'}`}>{plain || ((selected.cipher || getSegredoCompat(selected)) ? '••••••••••' : 'Sem password')}</span>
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
          <div onClick={e => e.stopPropagation()} className="bg-white rounded-2xl p-6 w-full max-w-sm">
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
