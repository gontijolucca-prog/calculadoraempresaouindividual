import StatusOrb from './components/StatusOrb';
import React, { useState, useRef, useEffect } from 'react';
import {
  UserCircle, Calculator, Car, Ticket, User, BarChart2, Home, Building, Banknote, Info,
  ClipboardList, Upload, LogOut, Receipt,
  ChevronDown, ChevronRight, TrendingUp, Settings, UserPlus, Building2,
  Menu, X, Clock, Briefcase, ListOrdered, Package, History, FileDown, LayoutDashboard, LayoutGrid, Table2,
  CheckSquare, Calendar, Lock, Users, Presentation, ListChecks, Trash2, Scale, CalendarClock, BookOpen } from 'lucide-react';
import { requestOpenPackage, requestFlowToggle } from './lib/profileIntent';
import { cn } from './lib/utils';
import TopBarGlobal from './components/TopBarGlobal';
import { VerificacaoEmail } from './components/VerificacaoEmail';
import TopMenus, { type TopMenuGroup } from './components/TopMenus';
import type { AppMode } from './ModeSelector';
import { grupoDaVista, nomeDaVista, ETIQUETAS_GABINETE, TITULOS_VISTA } from './lib/contextoVista';
import { normalizarTabGabinete, tabGabineteVisivel, TAB_GABINETE_FALLBACK } from './lib/gabineteTabs';

type ViewType =
  | 'profile' | 'tax' | 'vehicle' | 'aquisicao' | 'ticket' | 'selfss'
  | 'diagnostico' | 'imoveis' | 'imt' | 'salario' | 'irs' | 'legal'
  | 'previsa' | 'custos' | 'office-settings' | 'empresas' | 'historico' | 'exportar' | 'hub'
  | 'gabinete' | 'proposta' | 'contabilidade';


// Títulos usados na barra de topo global (uma por vista).
const TOPBAR_TITLES: Partial<Record<ViewType, string>> = {
  empresas: 'Lista de Empresas', profile: 'Perfil do Cliente', tax: 'Fiscal', vehicle: 'Viaturas',
  aquisicao: 'Aquisição', ticket: 'Tickets', selfss: 'SS Independente', diagnostico: 'Diagnóstico',
  imoveis: 'Imóveis', imt: 'IMT', salario: 'Salário', irs: 'IRS', previsa: 'Previsão',
  legal: 'Base Legal', gabinete: 'Gabinete', proposta: 'Fazer Proposta', historico: 'Histórico', custos: 'Custos Diferidos',
  exportar: 'Exportar', hub: 'Simuladores', 'office-settings': 'Escritório',
  contabilidade: 'Contabilidade',
};

export interface LayoutProps {
  view: ViewType;
  setView: (v: ViewType) => void;
  prevView: ViewType;
  openLegal: () => void;
  onSAFTUpload?: (file: File) => void;
  onLogout?: () => void;
  hasSaftData?: boolean;
  onOpenSaftViewer?: () => void;
  mode: AppMode;
  onBackToModeSelection: () => void;
  onSelectMode: (m: AppMode) => void;
  /** Nome do cliente ativo — mostrado no indicador "A trabalhar em". */
  activeClientName?: string;
  /** Id do cliente ativo + navegação por cliente (a mesma função dos cartões).
   *  Permite mostrar o menu do cliente (Perfil, Pacote, Histórico, simuladores)
   *  por baixo do indicador "A trabalhar em". */
  currentEmpresaId?: string | null;
  onNavigateClient?: (empId: string, view: ViewType, opts?: NavOpts) => void;
  /** Abre a vista Relatórios com um documento pré-selecionado. */
  onOpenRelatorios?: (docId: string) => void;
  /** Tabs do Gabinete que este cargo pode ver (null = todas). */
  gabTabsPermitidos?: string[] | null;
  /** Relatórios/Proposta: só quem vê (ou edita) contabilidade. */
  podeExportar?: boolean;
  /** Definições do Escritório: só quem pode gerir o gabinete (admin). */
  podeGerirGabinete?: boolean;
  /** Tab ativa do Gabinete (quando view === 'gabinete') */
  gabineteTab?: string;
  onGabineteTab?: (tab: string) => void;
  children: React.ReactNode;
}

// Which simulator views are reachable from each mode (besides legal which is always open).
const VIEWS_BY_MODE: Record<AppMode, ViewType[]> = {
  'novo-cliente': ['profile'],
  empresa: ['gabinete', 'empresas', 'profile', 'historico', 'tax', 'vehicle', 'aquisicao', 'ticket', 'selfss', 'imoveis', 'imt', 'salario', 'irs', 'diagnostico', 'previsa', 'custos', 'contabilidade'],
};

const MODE_META: Record<AppMode, { label: string; Icon: typeof Building2; color: string; soft: string }> = {
  'novo-cliente': { label: 'Novo Cliente', Icon: UserPlus, color: '#B45309', soft: '#FEF3C7' },
  empresa:       { label: 'Empresas',      Icon: Building2, color: '#0B1D2D', soft: '#E2E8F0' },
};

// Ordem dos modos no seletor da sidebar.
const MODE_ORDER: AppMode[] = ['novo-cliente', 'empresa'];

const NAV_ITEMS = [
  { id: 'gabinete'   as ViewType, label: 'Gabinete',            Icon: LayoutDashboard, group: 'carteira' },
  { id: 'empresas'   as ViewType, label: 'Lista de Empresas', Icon: Briefcase,  group: 'carteira' },
  { id: 'profile'    as ViewType, label: 'Perfil',      Icon: UserCircle, group: 'profile' },
  { id: 'tax'        as ViewType, label: 'Fiscal',       Icon: Calculator, group: 'sim'     },
  { id: 'vehicle'    as ViewType, label: 'Viaturas',     Icon: Car,        group: 'sim'     },
  { id: 'aquisicao'  as ViewType, label: 'Aquisição',    Icon: Scale,      group: 'sim'     },
  { id: 'ticket'     as ViewType, label: 'Tickets',      Icon: Ticket,     group: 'sim'     },
  { id: 'selfss'     as ViewType, label: 'SS Indep.',    Icon: User,       group: 'sim'     },
  { id: 'diagnostico'as ViewType, label: 'Diagnóstico',  Icon: BarChart2,  group: 'sim'     },
  { id: 'imoveis'    as ViewType, label: 'Imóveis',      Icon: Home,       group: 'sim'     },
  { id: 'imt'        as ViewType, label: 'IMT',          Icon: Building,   group: 'sim'     },
  { id: 'salario'    as ViewType, label: 'Salário',      Icon: Banknote,   group: 'sim'     },
  { id: 'irs'        as ViewType, label: 'IRS',          Icon: Receipt,    group: 'sim'     },
  { id: 'previsa'    as ViewType, label: 'Previsão',      Icon: TrendingUp,     group: 'sim' },
  { id: 'custos'     as ViewType, label: 'Custos Diferidos', Icon: CalendarClock, group: 'sim' },
] as const;

/** Opções de navegação por cliente — mesma semântica dos cartões da Lista. */
type NavOpts = { openPackage?: boolean; toggleFlow?: boolean; skipIntro?: boolean };

// Os 10 simuladores vivem no dropdown do item "Simuladores" da sidebar.
// O "Perfil do Cliente" saiu da sidebar: abre-se a partir da Lista de
// Empresas (botão do cartão ou card da grid do cliente).
const SIM_MENU_SIDEBAR = NAV_ITEMS.filter((i) => i.group === 'sim');

const NAV_TIPS: Record<string, string> = {
  profile: 'Perfil do cliente em 6 passos: identificação, dados empresariais, fiscais & família, custos & investimento, viaturas/sócios/dívidas, objetivos & documentos. Alimenta todos os simuladores.',
  tax: 'Simulador fiscal: compara a carga de IRS/IRC entre ENI e Lda para a sua situação.',
  vehicle: 'Calcula o IVA recuperável na compra/manutenção de viaturas e a Tributação Autónoma sobre encargos.',
  aquisicao: 'Compara compra, crédito, leasing e renting (ALU) da mesma viatura: mensalidade, custo total, IVA e Tributação Autónoma.',
  ticket: 'Subsídio de alimentação em vales: isento de IRS e SS até ao limite legal. Calcula a poupança anual.',
  selfss: 'Segurança Social de Independente — contribuições à SS para trabalhadores independentes ou ENI.',
  diagnostico: 'Avalia a solidez da empresa em 5 pilares: autonomia financeira, tesouraria, rentabilidade, dependência e maturidade operacional.',
  imoveis: 'Guia de decisão: arrendar o imóvel à empresa vs. transferi-lo como entrada em espécie.',
  imt: 'Imposto Municipal sobre Transmissões: calcula o IMT e o Imposto de Selo na compra de imóveis.',
  salario: 'Calcula o salário líquido mensal de um trabalhador e o custo total para a empresa.',
  irs: 'Simulador de IRS anual (Modelo 3): rendimento coletável, escalões, IRS Jovem, deduções à coleta e benefício municipal — estima reembolso ou imposto a pagar.',
  previsa: 'Simulador Previsão — previsão de IRC (Modelo 22): apuramento Q07, matéria coletável Q09, tributações autónomas, PEC/PC e liquidação.',
  custos: 'Acréscimos e diferimentos: reparte um gasto ou proveito pelos anos do contrato e mostra o saldo diferido a 31 de dezembro.',
};

function Logo({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <img
      src="/logo.svg"
      alt=""
      className={`${className} object-contain select-none shrink-0 logo-orb`}
      draggable={false}
      aria-hidden="true"
    />
  );
}

const GAB_TABS = [
{ id: 'visao-geral', label: 'Visão geral', Icon: LayoutDashboard, desc: 'Ficha 360' },
{ id: 'mapa-geral', label: 'Mapa Geral', Icon: LayoutGrid, desc: 'Tabela por mês: Fiscal · Contabilidade · RH' },
{ id: 'dashboard', label: 'Mapa Fiscal', Icon: Calendar, desc: 'JAN-DEZ: ✓ Concluído · ⊘ Não se aplica · — Sem registo' },
{ id: 'mapa-controlo', label: 'Mapa de contabilidade', Icon: Table2, desc: '7 fases · JAN-DEZ colorido - Doc. Falta -> Balancete' },
{ id: 'mapa-rh', label: 'Mapa RH', Icon: Users, desc: '6 colunas RH - Salários, Ticket, IRS, DMR-AT/SS, Encargos' },
{ id: 'equipa', label: 'Equipa', Icon: Users, desc: 'Colaboradores' },
{ id: 'tarefas', label: 'Tarefas', Icon: CheckSquare, desc: 'Lista por urgência e estado' },
{ id: 'agenda', label: 'Agenda', Icon: Clock, desc: 'Tarefas, obrigações e alertas por dia' },
{ id: 'obrigacoes', label: 'Obrigações', Icon: ListChecks, desc: 'Entregas e prazos por cliente' },
{ id: 'cofre', label: 'Cofre', Icon: Lock, desc: 'Acessos protegidos' },
{ id: 'lixeira', label: 'Lixeira', Icon: Trash2, desc: 'Restaurar registos apagados' },
] as const;

/** Grupo de navegação de cada vista — para a barra fina de contexto. */
/**
 * Barra fina e fixa com o sítio onde o utilizador está: "Gabinete › Mapa RH".
 * Existe porque a app tem 20 vistas e mapas dentro do gabinete — sem isto
 * perdia-se o contexto ao fazer scroll.
 */
export function BarraContexto({ view, gabineteTab, activeClientName }: {
  view: ViewType; gabineteTab?: string; activeClientName?: string;
}) {
  const nome = nomeDaVista(view, gabineteTab);
  const grupo = grupoDaVista(view);
  return (
    <div
      data-contexto-barra
      className="sticky top-0 z-20 flex items-center gap-1.5 border-b border-zinc-200/80 bg-white/85 px-4 py-1.5 text-[11px] backdrop-blur md:px-6"
    >
      <span className="font-semibold uppercase tracking-[1.2px] text-zinc-400">{grupo}</span>
      <span className="text-zinc-300">/</span>
      <span className="font-semibold text-[#0B1D2D]">{nome}</span>
      {activeClientName && (
        <span className="ml-auto truncate rounded-full bg-[#E8F1FB] px-2.5 py-0.5 font-medium text-[#0B57D0]">
          {activeClientName}
        </span>
      )}
    </div>
  );
}

export function SidebarLayout({ view, setView, prevView, openLegal, onSAFTUpload, onLogout, hasSaftData, onOpenSaftViewer, mode, onSelectMode, activeClientName, currentEmpresaId, onNavigateClient, children , onOpenRelatorios, gabineteTab, onGabineteTab, gabTabsPermitidos, podeExportar = false, podeGerirGabinete = false }: LayoutProps) {
  const active = view === 'legal' ? prevView : view;
  const saftInputRef = useRef<HTMLInputElement>(null);

  // Gaveta no telemóvel. (Os menus do Cliente/Simuladores migraram para os
  // dropdowns dos cartões na Lista de Empresas.)
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawerOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const handleSAFTInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && onSAFTUpload) onSAFTUpload(file);
    e.target.value = '';
  };

  const go = (v: ViewType) => { setView(v); setDrawerOpen(false); };
  const runAction = (fn?: () => void) => { if (fn) fn(); setDrawerOpen(false); };

  // Dropdown "Simuladores" — inicia fechado; abre ao navegar para a grid ou um sim.
  const [simMenuOpen, setSimMenuOpen] = useState(false);
  const isSimActive = active === 'hub' || SIM_MENU_SIDEBAR.some((s) => s.id === active);
  useEffect(() => { if (active === 'hub' || SIM_MENU_SIDEBAR.some((s) => s.id === active)) setSimMenuOpen(true); }, [active]);
  // Dropdown "Relatórios" — também inicia fechado.
  const [relatoriosOpen, setRelatoriosOpen] = useState(false);
  // Dropdown "Gabinete" — inicia aberto quando estamos no gabinete
  const [gabineteOpen, setGabineteOpen] = useState(active === 'gabinete');
  useEffect(() => { if (active === 'gabinete') setGabineteOpen(true); }, [active]);
  // Auto-fechar desativado a pedido — dropdowns só fecham ao clicar na seta

  const [menuFeedback, setMenuFeedback] = useState<string>('');
  const feedbackTimer = useRef<number | null>(null);
  const sinalizarMenuAtivo = (btn: HTMLElement, label: string) => {
    const main = document.getElementById('main-scroll') || document.getElementById('main-content');
    if (main) {
      main.scrollTo({ top: 0, behavior: 'smooth' });
      main.classList.remove('app-refresh');
      void main.offsetWidth;
      main.classList.add('app-refresh');
    }
    document.body.classList.remove('menu-pulse');
    void document.body.offsetWidth;
    document.body.classList.add('menu-pulse');
    window.setTimeout(() => document.body.classList.remove('menu-pulse'), 1200);
    setMenuFeedback(`Já estás em «${label}»`);
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setMenuFeedback(''), 1600);
  };


  // Abas ocultas (TABS_GABINETE_OCULTAS) nunca entram no menu; um link antigo
  // para elas cai no fallback (mesma regra do App/Gabinete).
  const gabTabsVisiveis = (gabTabsPermitidos ? GAB_TABS.filter((x) => gabTabsPermitidos.includes(x.id)) : GAB_TABS)
    .filter((x) => tabGabineteVisivel(x.id));
  // A aba principal (Mapa Geral, salvo se restaurada outra como fallback) tem
  // destaque próprio; as restantes seguem em lista.
  const gabTabPrincipal = gabTabsVisiveis.find(t => t.id === TAB_GABINETE_FALLBACK) ?? gabTabsVisiveis[0];
  const goGabinete = (tab: string) => {
    onGabineteTab?.(normalizarTabGabinete(tab));
    if (active !== 'gabinete') setView('gabinete');
    setGabineteOpen(true);
    setDrawerOpen(false);
  };

  // Navega dentro do cliente ativo usando a MESMA função dos cartões da Lista
  // (seleciona empresa + dispara intenções pacote/vista + muda de vista), para
  // o menu da sidebar e o dropdown do cartão nunca divergirem.
  const goClient = (v: ViewType, opts?: NavOpts) => {
    if (currentEmpresaId && onNavigateClient) onNavigateClient(currentEmpresaId, v, opts);
    else go(v);
    setDrawerOpen(false);
  };

  // Item compacto do menu do cliente (mais denso que o NavItem principal — são
  // até 14 entradas aninhadas sob o indicador "A trabalhar em").
  const ClientNavItem: React.FC<{
    label: string; Icon: React.ComponentType<{ className?: string }>;
    onClick: () => void; current?: boolean; title?: string;
  }> = ({ label, Icon, onClick, current, title }) => (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'w-full flex items-center gap-2.5 px-3 py-[7px] rounded-[8px] text-[12.5px] font-[600] transition-colors text-left',
        current ? 'bg-[var(--accent)]/12 text-[var(--accent)]' : 'text-slate-500 hover:text-[#0F172A] hover:bg-slate-100'
      )}
    >
      <Icon className="w-[15px] h-[15px] shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  );

  const NavItem = ({ label, Icon, onClick, current, tone = 'default', title, chevronOpen }: {
    label: string; Icon: React.ComponentType<{ className?: string }>;
    onClick: () => void; current?: boolean; tone?: 'default' | 'danger'; title?: string;
    /** Definido = o item é um dropdown: mostra seta que roda quando aberto. */
    chevronOpen?: boolean;
  }) => (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-current={current ? 'page' : undefined}
      aria-expanded={chevronOpen === undefined ? undefined : chevronOpen}
      className={cn(
        'w-full flex items-center gap-3 px-3 py-2.5 rounded-[10px] text-[14px] font-[600] transition-colors text-left',
        current
          ? 'bg-[#0F172A] text-white shadow-sm'
          : tone === 'danger'
            ? 'text-slate-600 hover:text-red-700 hover:bg-red-50'
            : 'text-slate-600 hover:text-[#0F172A] hover:bg-slate-100'
      )}
    >
      <Icon className="w-[18px] h-[18px] shrink-0" />
      <span className="truncate flex-1">{label}</span>
      {chevronOpen !== undefined && (
        <ChevronRight className={cn('w-4 h-4 shrink-0 transition-transform', current ? 'text-white/60' : 'text-slate-400', chevronOpen && 'rotate-90')} aria-hidden="true" />
      )}
    </button>
  );

  const SectionLabel = ({ children }: { children: React.ReactNode }) => (
    <div className="px-3 pt-4 pb-1.5 text-[10px] font-[800] uppercase tracking-[1.5px] text-slate-400">{children}</div>
  );

  const sidebar = (
    <div className="h-full flex flex-col bg-white">
      <div className="px-4 pt-4 pb-3 border-b border-slate-100">
        <div className="flex items-center justify-between">
          <button type="button" onClick={() => { onSelectMode('empresa'); setDrawerOpen(false); }} className="flex items-center gap-2.5 rounded-[8px] hover:bg-slate-50 px-1 py-1 -mx-1 transition-colors" aria-label="Ir para a Lista de Empresas">
            <Logo className="w-9 h-9" />
            <div className="text-left leading-none">
              <div className="text-[14px] font-[800] text-[#0B1D2D] tracking-[-0.2px]">ESTUDO<span className="text-[var(--accent)]">360°</span></div>
              <div className="text-[9px] font-[600] text-[#6B7280] uppercase tracking-[2px] mt-[3px]">Análise · Estratégia · Decisão</div>
            </div>
          </button>
          <button type="button" onClick={() => setDrawerOpen(false)} className="md:hidden p-1.5 rounded-[8px] text-slate-400 hover:bg-slate-100" aria-label="Fechar menu">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      <nav
        aria-label="Navegação principal"
        className="flex-1 overflow-y-auto px-2 py-1 pb-16"
        onClickCapture={(e) => {
          const btn = (e.target as HTMLElement).closest('button');
          if (!btn || btn.getAttribute('aria-current') !== 'page') return;
          // Grupos com seta abrem/fecham o submenu; não são "já estou aqui".
          if (btn.hasAttribute('aria-expanded')) return;
          const label = (btn.innerText || '').trim().split('\n')[0] || 'esta área';
          sinalizarMenuAtivo(btn, label);
        }}
      >
        <SectionLabel>Carteira</SectionLabel>
            {/* Lista de Empresas / Trocar de Empresa: sempre a primeira opção e
                presa ao topo da navegação (sticky). */}
            <div className="sticky top-0 z-20 bg-white/95 backdrop-blur -mx-2 px-2 pt-1 pb-2">
            <div className={cn(activeClientName && "rounded-[12px] border border-[#E2E8F0] bg-[#F8FAFC] p-1")}>
              <NavItem label={activeClientName ? "Trocar de Empresa" : "Lista de Empresas"} Icon={Briefcase} onClick={() => { onSelectMode('empresa'); setDrawerOpen(false); }} current={active === 'empresas'} title={activeClientName ? "Trocar de cliente — volta à lista para escolher outro" : "Carteira de clientes — cada um abre o seu menu (perfil, simuladores, histórico). Aqui também adicionas novas empresas."} />
              {activeClientName && (
                <div className="mt-1">
                  <button
                    type="button"
                    onClick={() => { onSelectMode('empresa'); setDrawerOpen(false); }}
                    title="Ir para a Lista de Empresas"
                    className="group w-full flex items-center gap-2.5 px-3 py-2.5 rounded-[10px] text-left transition-all hover:brightness-[0.98] focus-visible:outline-none"
                    style={{
                      background: 'linear-gradient(135deg, rgba(225,29,72,0.09), rgba(225,29,72,0.03))',
                      boxShadow: 'inset 0 0 0 1px rgba(225,29,72,0.22)',
                    }}
                  >
                    <StatusOrb size={10} title="A trabalhar neste cliente" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[10px] font-[800] uppercase tracking-[1px] text-[#BE123C]">A trabalhar em</span>
                      <span className="block text-[13px] font-[700] text-[#0B1D2D] truncate">{activeClientName}</span>
                    </span>
                  </button>
                </div>
              )}
            </div>
            </div>
            <NavItem label="Gabinete" Icon={LayoutDashboard} onClick={() => {
              // Mantém-se o comportamento de dropdown: ao entrar no Gabinete
              // abre a galeria e o submenu; já dentro do Gabinete, o botão
              // continua a abrir/fechar as ferramentas sem mudar de função.
              if (active === 'gabinete') {
                setGabineteOpen(v => !v);
              } else {
                onGabineteTab?.(TAB_GABINETE_FALLBACK);
                go('gabinete');
                setGabineteOpen(true);
              }
            }} current={active === 'gabinete'} chevronOpen={gabineteOpen} title="Gabinete — abrir/fechar ferramentas e galeria de funções" />
            <div className={cn("grid transition-all duration-700 ease-in-out motion-reduce:transition-none", gabineteOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
              <div className="overflow-hidden">
              <div className="mt-0.5 ml-2.5 space-y-0.5 border-l-2 border-slate-200 pl-2">
                {(() => {
                  const qd = gabTabPrincipal;
                  return qd ? (
                    <button key={qd.id} type="button" onClick={() => goGabinete(qd.id)} title={qd.desc} aria-current={active==='gabinete' && gabineteTab===qd.id ? 'page' : undefined} className={`w-full flex items-center gap-2.5 px-3 py-[7px] rounded-[10px] text-[12.5px] font-[700] transition-colors text-left border ${active==='gabinete' && gabineteTab===qd.id ? 'bg-[#0F172A] text-white border-[#0F172A] shadow-sm' : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:border-slate-300'}`}>
                      <qd.Icon className="w-[15px] h-[15px] shrink-0" />
                      <span className="truncate">{qd.label}</span>
                    </button>
                  ) : null;
                })()}
                {gabTabsVisiveis.filter(t => t.id !== gabTabPrincipal?.id).map(t => (
                  <ClientNavItem key={t.id} label={t.label} Icon={t.Icon} onClick={() => goGabinete(t.id)} current={active==='gabinete' && gabineteTab===t.id} title={t.desc} />
                ))}
              </div>
              </div>
            </div>
            {/* Simuladores: abre a grid do cliente + dropdown só com os 10 simuladores.
                O Perfil do Cliente saiu da sidebar — abre-se na Lista de Empresas. */}
            <NavItem label="Contabilidade" Icon={BookOpen} onClick={() => go('contabilidade')} current={active === 'contabilidade'} title="Lançamentos, balancete, SAF-T (PT) e arquivo contabilístico" />
            <NavItem label="Simuladores" Icon={LayoutGrid} onClick={() => { if (isSimActive) setSimMenuOpen((v) => !v); else { goClient('hub'); setSimMenuOpen(true); } }} current={active === 'hub'} chevronOpen={simMenuOpen} title="Grelha de simuladores do cliente ativo" />
            <div className={cn("grid transition-all duration-700 ease-in-out motion-reduce:transition-none", simMenuOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
              <div className="overflow-hidden">
              <div className="mt-0.5 ml-2.5 pl-2 border-l-2 border-slate-200 space-y-0.5">
                {SIM_MENU_SIDEBAR.map((s) => (
                  <ClientNavItem
                    key={s.id}
                    label={s.label}
                    Icon={s.Icon}
                    onClick={() => goClient(s.id)}
                    current={active === s.id}
                    title={NAV_TIPS[s.id]}
                  />
                ))}
              </div>
              </div>
            </div>
            {/* Relatórios + Proposta: só para quem tem acesso à contabilidade
                (ver/editar). Sem isso o menu não promete o que a vista recusa. */}
            {podeExportar && (
              <>
                <NavItem label="Relatórios" Icon={FileDown} onClick={() => setRelatoriosOpen(v => !v)} current={active === 'exportar'} chevronOpen={relatoriosOpen} title="Demonstrações financeiras, documentos de encerramento de contas e pacote do cliente." />
                <div className={cn("grid transition-all duration-700 ease-in-out motion-reduce:transition-none", relatoriosOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}>
                  <div className="overflow-hidden">
                  <div className="mt-0.5 ml-2.5 pl-2 border-l-2 border-slate-200 space-y-0.5">
                    <p className="px-3 pt-2 pb-1 text-[10px] font-[800] uppercase tracking-[1.2px] text-slate-400">Processo de fecho</p>
                    <ClientNavItem label="Encerramento de contas" Icon={FileDown}
                      onClick={() => { onOpenRelatorios?.('acta'); setDrawerOpen(false); }}
                      title="Ata de Assembleia Geral, Previsão (Modelo 22) e Declaração de Responsabilidade." />
                    <ClientNavItem label="Demonstrações" Icon={FileDown}
                      onClick={() => { onOpenRelatorios?.('balanco'); setDrawerOpen(false); }}
                      title="Balanço, Demonstração de Resultados, Alterações no CP, Fluxos de Caixa e pacote completo." />
                    <p className="px-3 pt-3 pb-1 text-[10px] font-[800] uppercase tracking-[1.2px] text-slate-400">Pacote cliente</p>
                    <ClientNavItem label="Pacote do cliente" Icon={FileDown}
                      onClick={() => { onOpenRelatorios?.('proposta'); setDrawerOpen(false); }}
                      title="Capa, Proposta de Honorários e Contrato." />
                    <ClientNavItem label="Fazer proposta" Icon={Presentation}
                      onClick={() => { go('proposta'); }}
                      current={view === 'proposta'}
                      title="Texto da proposta a partir dos honorários; o documento imprime-se em Pacote do cliente" />
                  </div>
                  </div>
                </div>
              </>
            )}

        <SectionLabel>Ferramentas</SectionLabel>
        <NavItem label="Base Legal" Icon={Info} onClick={() => runAction(openLegal)} current={view === 'legal'} />
      </nav>

      <div className="border-t border-slate-100 px-2 py-2 space-y-0.5">
        {podeGerirGabinete && (
          <NavItem label="Definições do Escritório" Icon={Settings} onClick={() => go('office-settings')} current={view === 'office-settings'} />
        )}
        {onLogout && <NavItem label="Sair" Icon={LogOut} onClick={() => runAction(onLogout)} tone="danger" />}
      </div>

      <input ref={saftInputRef} type="file" accept=".xml,text/xml,application/xml" className="sr-only" aria-hidden="true" tabIndex={-1} onChange={handleSAFTInputChange} />
    </div>
  );

  const navGroupsTodos: TopMenuGroup[] = [
    {
      id: 'empresas', label: activeClientName ? 'Trocar de Empresa' : 'Empresas', current: active === 'empresas',
      highlight: !!activeClientName,
      items: [], onClick: () => { onSelectMode('empresa'); setDrawerOpen(false); },
    },
    {
      id: 'gabinete', label: 'Gabinete', current: active === 'gabinete', width: 'w-[620px]',
      items: gabTabsVisiveis.map((tab) => ({
        label: tab.label, desc: tab.desc, Icon: tab.Icon,
        current: active === 'gabinete' && gabineteTab === tab.id,
        onClick: () => goGabinete(tab.id),
      })),
    },
    {
      id: 'simuladores', label: 'Simuladores', current: active === 'hub' || SIM_MENU_SIDEBAR.some((s) => s.id === active), width: 'w-[640px]',
      items: SIM_MENU_SIDEBAR.map((s) => ({
        label: s.label, desc: NAV_TIPS[s.id], Icon: s.Icon, current: active === s.id,
        onClick: () => goClient(s.id),
      })),
    },
    {
      id: 'processo-fecho', label: 'Processo de fecho', align: 'right',
      items: [
        { label: 'Encerramento de contas', desc: 'Ata, Previsão e declaração de responsabilidade', Icon: FileDown, onClick: () => { onOpenRelatorios?.('acta'); setDrawerOpen(false); } },
        { label: 'Demonstrações', desc: 'Balanço, resultados, fluxos e pacote completo', Icon: FileDown, onClick: () => { onOpenRelatorios?.('balanco'); setDrawerOpen(false); } },
      ],
    },
    {
      id: 'pacote-cliente', label: 'Pacote cliente', align: 'right',
      items: [
        { label: 'Pacote do cliente', desc: 'Capa, proposta de honorários e contrato', Icon: FileDown, onClick: () => { onOpenRelatorios?.('proposta'); setDrawerOpen(false); } },
        { label: 'Fazer proposta', desc: 'Texto da proposta a partir dos honorários', Icon: Presentation, current: view === 'proposta', onClick: () => go('proposta') },
      ],
    },
    {
      id: 'ferramentas', label: 'Ferramentas', align: 'right',
      items: [
        { label: 'Contabilidade', desc: 'Lançamentos, balancete, SAF-T (PT) e arquivo', Icon: BookOpen, current: view === 'contabilidade', onClick: () => go('contabilidade') },
        { label: 'Base Legal', desc: 'Referências legais e cálculo', Icon: Info, current: view === 'legal', onClick: () => runAction(openLegal) },
        { label: 'Definições do Escritório', desc: 'Dados do gabinete e honorários', Icon: Settings, current: view === 'office-settings', onClick: () => go('office-settings') },
        ...(onLogout ? [{ label: 'Sair', desc: 'Terminar sessão', Icon: LogOut, onClick: () => runAction(onLogout) }] : []),
      ],
    },
  ];
  // Mesmo critério da sidebar: sem ver/editar contabilidade não aparecem os
  // menus de Relatórios/Proposta; sem gerir-gabinete não aparece o atalho às
  // Definições do Escritório (as vistas continuam protegidas por dentro).
  const navGroups: TopMenuGroup[] = navGroupsTodos
    .filter((g) => podeExportar || (g.id !== 'processo-fecho' && g.id !== 'pacote-cliente'))
    .map((g) => g.id === 'ferramentas' && !podeGerirGabinete
      ? { ...g, items: g.items.filter((it) => it.label !== 'Definições do Escritório') }
      : g);

  return (
    <div className="h-full w-full flex bg-[#F5F7FA]">
      <aside className={cn(
        'fixed inset-y-0 left-0 z-40 w-64 shrink-0 md:hidden transition-transform duration-200',
        drawerOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'
      )}>
        {sidebar}
      </aside>

      {drawerOpen && (
        <div className="fixed inset-0 z-30 bg-black/40 md:hidden" onClick={() => setDrawerOpen(false)} aria-hidden="true" />
      )}

      <div className="flex-1 flex flex-col min-w-0">
        <TopBarGlobal
          title={view === 'gabinete' ? 'Gabinete' : (TOPBAR_TITLES[view] || 'Estudo360')}
          subtitle={view === 'gabinete' ? (GAB_TABS.find((x) => x.id === gabineteTab)?.label || 'Centro de operação') : 'Estudo360 · análise e decisão'}
          onGo={(tab) => { onGabineteTab?.(tab); setView('gabinete' as ViewType); }}
          onOpenMenu={() => setDrawerOpen(true)}
          nav={<TopMenus groups={navGroups} />}
          activeClientName={activeClientName}
          onClientClick={() => { onSelectMode('empresa'); setDrawerOpen(false); }}
        />
        <VerificacaoEmail />
        {menuFeedback && (
          <div data-menu-feedback="1" role="status" aria-live="polite"
            className="pointer-events-none fixed left-1/2 top-16 z-40 -translate-x-1/2 rounded-full bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white shadow-lg">
            {menuFeedback}
          </div>
        )}
        <main id="main-scroll" tabIndex={-1} className="flex-1 overflow-y-auto pb-28">
          <BarraContexto view={view} gabineteTab={gabineteTab} activeClientName={activeClientName} />
          {children}
          <div aria-hidden className="h-20" />
        </main>
      </div>

    </div>
  );
}


export const LAYOUTS = [
  { id: 'sidebar', name: 'Top Bar Maroon', component: SidebarLayout },
] as const;
