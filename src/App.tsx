import React, { useMemo, useCallback, useState, useEffect, useRef, lazy, Suspense } from 'react';
import { Loader2, Save, Calculator, ArrowLeft, AlertTriangle, LogOut } from 'lucide-react';
import { useAuth } from './lib/auth';
import ErrorBoundary from './ErrorBoundary';
import ClientProfile, { defaultProfile } from './ClientProfile';
import { UpdateNotification } from './components/UpdateNotification';
import { NovidadesModal } from './components/NovidadesModal';
import { ultimaNovidade, foiOculta } from './data/novidades';
import { useUnsavedEdits } from './hooks/useUnsavedEdits';
import { initVersionChecker, stopVersionChecker } from './lib/version-checker';
import { logAudit, flushAuditQueue } from './lib/audit';
import { toast } from './lib/toast';
import { ToastHost } from './components/ToastHost';
const LegalInfo = lazy(() => import('./LegalInfo'));
import PropostaView from './PropostaView';
import CustosDiferidosSimulator from './CustosDiferidosSimulator';
import PropostaEditor from './PropostaEditor';
import type { DeckDoc } from './lib/deck/types';
import type { DeckCliente } from './lib/deck/build';
import LandingPage from './LandingPage';
import AuthView from './AuthView';
import EmpresasList from './EmpresasList';
import ClientHub from './ClientHub';
import ExportarRelatorio from './ExportarRelatorio';
import type { AppMode } from './ModeSelector';
import {
  getCurrentEmpresaId,
  setCurrentEmpresaId,
  getEmpresa,
  syncProfileIntoEmpresa,
  migrateLegacyProfileIfNeeded,
  upsertEmpresa,
  newId as newEmpresaId,
  syncEmpresasFromFirestore,
  subscribeEmpresasLive,
  saveEmpresasToFirestore,
  listEmpresas,
  saveEmpresas,
  getEmpresasStamp,
  deleteEmpresa,
  addSimulacao,
  upsertAutoSimulacao,
  SAFT_REPARSE_REV,
} from './lib/empresas';
import { empresasUnicas } from './lib/empresasDedupe';
import { nifAgrupavel } from './lib/nif';
import { normalizarNome } from './lib/mapaClientes';
import type { SimulationRecord, EmpresaRecord } from './lib/empresas';
import type { DiagnosticoState } from './DiagnosticoAutonomia';
import type { ImoveisState } from './ImoveisEmpresa';
import type { IMTState } from './IMTSimulator';
import type { SalarioState } from './SalarioLiquidoSimulator';
import { defaultIRSState, type IRSState } from './lib/irs';
import type { TicketSimulatorState } from './TicketSimulator';
import {
  getInitialTaxState, getInitialVehicleState, getInitialTicketState, getInitialSSState, taxaDerramaAuto,
} from './lib/simDefaults';
import type { ClientProfile as ClientProfileType } from './ClientProfile';
import { ThemeProvider } from './ThemeContext';
import { MotionProvider, PageTransition } from './AnimatedPage';
import { parseSAFT, decodeSaftText, normalizeXmlEncodingToUtf8, type SAFTParseResult } from './lib/saft';
import { prepararEmpresaSAFT, LOTE_SAFT_XML_BUDGET, type SaftLoteResumo } from './lib/saftLote';
import { migrarEmpresasParaGabinete, listClientesCache, sincronizarFichaGabinete, deleteCliente } from './lib/gabinete';
import { ehFichaOrfa } from './lib/mapaClientes';
import { enforceProfileRules } from './lib/profileRules';
import { DOC_TYPES, downloadAsWord } from './lib/wordDocs';
import { raiFromPrevisão } from './lib/previsaCalc';
import GuiaSistema from './components/GuiaSistema';
import GuiaSugestao from './components/GuiaSugestao';
import MiniDock from './components/MiniDock';
import type { ViewKey } from './lib/guias';
import { marcarGuiaDesativado } from './lib/guias';
import { LAYOUTS } from './Layouts';
import { can, deriveRole, tabsGabinete } from './lib/permissions';
import type { GabineteRole } from './lib/gabinetes';
import { loadFromStorage, saveToStorage, clearStorage } from './lib/storage';
import { loadOfficeSettings, saveOfficeSettings, type OfficeSettings } from './lib/officeSettings';
import { applyAccent } from './lib/accent';
import CommandPalette from './components/CommandPalette';
import { loadHonorariosConfig, saveHonorariosConfig, type HonorariosConfig } from './lib/honorarios';

// Code-split heavy simulators — keeps the initial bundle small.
const TaxSimulator = lazy(() => import('./TaxSimulator'));
const VehicleSimulator = lazy(() => import('./VehicleSimulator'));
const TicketSimulator = lazy(() => import('./TicketSimulator'));
const SelfEmployedSSSimulator = lazy(() => import('./SelfEmployedSSSimulator'));
const DiagnosticoAutonomia = lazy(() => import('./DiagnosticoAutonomia'));
const ImoveisEmpresa = lazy(() => import('./ImoveisEmpresa'));
const IMTSimulator = lazy(() => import('./IMTSimulator'));
const SalarioLiquidoSimulator = lazy(() => import('./SalarioLiquidoSimulator'));
const IRSSimulator = lazy(() => import('./IRSSimulator'));
const PreviSaSimulator = lazy(() => import('./PreviSaSimulator'));
const AquisicaoSimulator = lazy(() => import('./AquisicaoSimulator'));
import { defaultAquisicaoState, seedAquisicaoFromProfile, type AquisicaoState } from './lib/aquisicaoState';
import { defaultCustosState, type CustosState } from './lib/custosState';
const OfficeSettingsView = lazy(() => import('./OfficeSettingsView'));
const Gabinete = lazy(() => import('./Gabinete'));
const GabineteSelector = lazy(() => import('./GabineteSelector'));
import { defaultPreviSaState } from './previSaState';
import type { PreviSaState } from './previSaState';
import { SIM_LABELS, isSimView, summarizeSimulacao, simHasData, detailSimulacao, type SimView } from './lib/simSummary';
import { resultSimulacao } from './lib/simResults';
import { requestOpenPackage, requestFlowToggle } from './lib/profileIntent';
import { SimulacaoSaveProvider, type SimSaveCtx } from './SimulacaoSave';
import { SimulatorPrintProvider } from './SimulatorPrint';
import { setByPath } from './ai/actions';
import type { BotBridge, BotApi } from './ai/AIContabilista';
import SuggestionsAdmin from './ai/SuggestionsAdmin';
const SimulacoesHistory = lazy(() => import('./SimulacoesHistory'));
const AIContabilista = lazy(() => import('./ai/AIContabilista'));

// ── Rotas no URL (voltar/avançar do browser) ────────────────────────────────
// O URL é um espelho do estado: #/empresas, #/gabinete/mapa-controlo,
// #/cliente/<idEmpresa>/<vista>. Sem isto, Back saía da app e era impossível
// voltar a uma etapa anterior.
const GAB_TABS_ROTA = new Set(['dashboard','mapa-controlo','mapa-rh','visao-geral','equipa','tarefas','cofre','gallery','agenda','obrigacoes','lixeira']);

function hashDaVista(view: string, tab: string, empresaId: string | null): string {
  if (view === 'gabinete') return `#/gabinete${tab ? '/' + tab : ''}`;
  if (view === 'empresas' || view === 'office-settings' || view === 'legal') return `#/${view}`;
  if (empresaId) return `#/cliente/${empresaId}/${view}`;
  return `#/${view}`;
}

function lerHash(hash: string): { view?: string; tab?: string; empresaId?: string } {
  const partes = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (partes[0] === 'gabinete') {
    return { view: 'gabinete', tab: GAB_TABS_ROTA.has(partes[1]) ? partes[1] : undefined };
  }
  if (partes[0] === 'cliente' && partes[1]) {
    return { empresaId: partes[1], view: partes[2] };
  }
  return partes[0] ? { view: partes[0] } : {};
}

type ViewType =
  | 'profile' | 'tax' | 'vehicle' | 'ticket' | 'selfss'
  | 'diagnostico' | 'imoveis' | 'imt' | 'salario' | 'irs' | 'legal'
  | 'previsa' | 'aquisicao' | 'custos' | 'office-settings' | 'empresas' | 'historico' | 'exportar' | 'hub'
  | 'gabinete' | 'proposta';

// Default landing view when the user picks a mode.
const DEFAULT_VIEW_BY_MODE: Record<AppMode, ViewType> = {
  'novo-cliente': 'profile',
  empresa: 'empresas',
};

const VIEW_TITLES: Record<ViewType, string> = {
  gabinete: 'Gabinete',
  empresas: 'Lista de Empresas',
  profile: 'Perfil do Cliente',
  tax: 'Simulador Fiscal',
  vehicle: 'Simulador de Viaturas',
  ticket: 'Tickets de Refeição',
  selfss: 'SS de Independente',
  diagnostico: 'Diagnóstico de Autonomia',
  imoveis: 'Imóveis na Empresa',
  imt: 'Simulador IMT',
  salario: 'Salário Líquido',
  irs: 'Simulador de IRS',
  legal: 'Base Legal & Referências',
  previsa: 'Simulador Previsão',
  aquisicao: 'Aquisição de viatura',
  custos: 'Custos Diferidos',
  'office-settings': 'Definições do Escritório',
  'proposta': 'Fazer Proposta',
  historico: 'Histórico de Simulações',
  exportar: 'Relatórios',
  hub: 'Menu do Cliente',
};

/**
 * Migração legada: a antiga view "Ficha" foi fundida no Perfil do Cliente.
 * Lê o `fichaState` antigo do localStorage (se existir), faz merge dos campos
 * de diagnóstico para o `clientProfile`, persiste e remove a chave legada.
 * Idempotente — se já não houver ficha antiga, devolve o perfil intacto.
 */
/**
 * Garante que um perfil (vindo do localStorage, de uma empresa guardada ou da
 * cloud) tem TODOS os objetos aninhados que a aplicação assume existirem. Perfis
 * legados podiam não trazer `custos`, `contabilidade`, `societaria`, etc., e a
 * vista de Perfil rebentava com "Cannot read properties of undefined" ao ler, p.
 * ex., `profile.custos.mercadorias`. Preenche o que faltar a partir do default.
 */
export function normalizeProfile(p?: Partial<ClientProfileType> | null): ClientProfileType {
  const b = (p ?? {}) as ClientProfileType;
  const vd = (b.viaturasDiag ?? {}) as ClientProfileType['viaturasDiag'];
  return {
    ...defaultProfile,
    ...b,
    custos:         { ...defaultProfile.custos,         ...(b.custos ?? {}) },
    investimento:   { ...defaultProfile.investimento,   ...(b.investimento ?? {}) },
    viaturasDiag:   { ...defaultProfile.viaturasDiag,   ...vd, tipo: { ...defaultProfile.viaturasDiag.tipo, ...(vd?.tipo ?? {}) } },
    societaria:     { ...defaultProfile.societaria,     ...(b.societaria ?? {}) },
    contabilidade:  { ...defaultProfile.contabilidade,  ...(b.contabilidade ?? {}) },
    distribuicao:   { ...defaultProfile.distribuicao,   ...(b.distribuicao ?? {}) },
    fiscalAtual:    { ...defaultProfile.fiscalAtual,    ...(b.fiscalAtual ?? {}) },
    objetivos:      { ...defaultProfile.objetivos,      ...(b.objetivos ?? {}) },
    intencoes:      { ...defaultProfile.intencoes,      ...(b.intencoes ?? {}) },
    documentos:     { ...defaultProfile.documentos,     ...(b.documentos ?? {}) },
    analiseInterna: { ...defaultProfile.analiseInterna, ...(b.analiseInterna ?? {}) },
  };
}

function loadProfileWithFichaMerge(): ClientProfileType {
  const loaded = normalizeProfile(loadFromStorage('clientProfile', defaultProfile));
  if (typeof window === 'undefined' || !window.localStorage) return loaded;
  try {
    // Lê a ficha; se a chave nova estiver vazia, recupera da antiga (pré-rebrand)
    // para o utilizador não perder a ficha guardada.
    const raw = window.localStorage.getItem('estudo360:v1:fichaState')
      || window.localStorage.getItem('recofatima:v1:fichaState');
    if (!raw) return loaded;
    const parsed = JSON.parse(raw);
    const f = parsed?.data;
    if (!f) {
      window.localStorage.removeItem('estudo360:v1:fichaState');
      window.localStorage.removeItem('recofatima:v1:fichaState');
      return loaded;
    }
    const merged: ClientProfileType = {
      ...loaded,
      custos:          f.custos          ?? loaded.custos,
      investimento:    f.investimento    ?? loaded.investimento,
      viaturasDiag:    f.viaturas        ?? loaded.viaturasDiag,
      societaria:      f.societaria      ?? loaded.societaria,
      distribuicao:    f.distribuicao    ?? loaded.distribuicao,
      fiscalAtual:     f.fiscalAtual     ?? loaded.fiscalAtual,
      objetivos:       f.objetivos       ?? loaded.objetivos,
      intencoes:       f.intencoes       ?? loaded.intencoes,
      documentos:      f.documentos      ?? loaded.documentos,
      analiseInterna:  f.analiseInterna  ?? loaded.analiseInterna,
    };
    saveToStorage('clientProfile', merged);
    window.localStorage.removeItem('estudo360:v1:fichaState');
    window.localStorage.removeItem('recofatima:v1:fichaState');
    return merged;
  } catch {
    return loaded;
  }
}

interface TaxSimulatorState {
  profSit: string; currentInc: number; age: number; isMainAct: boolean;
  monthlyNeed: number; isServices: boolean; b2b: boolean; rev: number;
  isSeasonal: boolean; invEquip: number; invLic: number; invWorks: number;
  invFundo: number; fixedMo: number; varYr: number; accMoLda: number;
  accMoEni: number; anosAtividade: number; transparenciaFiscal: boolean;
  taxaDerramaMunicipal?: number;
}

interface VehicleSimulatorState {
  category: 'comercial' | 'passageiros'; engineType: string; price: number;
  ivaRegime: string; activity: string; maintenanceCost: number;
  insuranceCost: number; fuelCost: number; exemptTA: boolean; phevCompliant: boolean;
  agravamentoTA?: boolean;
}


interface SSState {
  income: number; regime: 'general' | 'simplified';
  tipoRendimento: 'servicos' | 'bens'; primeiroAno: boolean;
}

// Estados iniciais dos simuladores (Tax/Vehicle/Ticket/SS) vivem em
// src/lib/simDefaults.ts — partilhados com a vista "Exportar documentos" para
// não divergirem. Os restantes (Diagnóstico/Imóveis/IMT/Salário) ficam aqui.

/** Semeia a identidade da Previsão a partir da ficha — só preenche campos
 *  VAZIOS (NIF, designação, VN, concelho), nunca sobrescreve o editado à mão. */
const previsaComIdentidade = (baseSt: PreviSaState, p: ClientProfileType): PreviSaState => ({
  ...baseSt,
  nif: baseSt.nif || p.nif || '',
  designacao: baseSt.designacao || p.nomeCliente || '',
  volumeNegocios: baseSt.volumeNegocios > 0 ? baseSt.volumeNegocios : p.faturaçaoAnualPrevista || 0,
  concelho: baseSt.concelho || p.localidade || '',
});

const getInitialDiagnosticoState = (p: ClientProfileType, tax: TaxSimulatorState): DiagnosticoState => {
  // Balanço da contabilidade (SAF-T/perfil) preenche os pilares financeiros —
  // não voltar a pedir o que a app já sabe. Pilar 5 (operacional) fica manual.
  const k = (p.contabilidade ?? {}) as Partial<ClientProfileType['contabilidade']>;
  const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const ativoCorrente = n(k.inventarios) + n(k.clientes) + n(k.estadoOutrosAtivo) + n(k.outrosAtivosCorrentes) + n(k.caixaDepositos);
  const ativoTotal = ativoCorrente + n(k.ativoFixoTangivel) + n(k.ativoIntangivel) + n(k.investimentosFinanceiros);
  const passivoCorrente = n(k.fornecedores) + n(k.estadoOutrosPassivo) + n(k.outrosPassivos);
  const passivoTotal = passivoCorrente + n(k.financiamentosObtidos) + n(k.provisoes);
  const capitaisProprios = n(k.capitalRealizado) + n(k.reservasResultadosTransitados) + n(k.resultadoLiquido) + n(k.outrasVariacoesCapital);
  const rl = n(k.resultadoLiquido);
  return {
    capitaisProprios, ativoTotal, passivoTotal,
    ativoCorrente, passivoCorrente, disponibilidades: n(k.caixaDepositos),
    custoFixoMensal: tax.fixedMo || 0, resultadoLiquido: rl,
    volumeNegocios: p.faturaçaoAnualPrevista || 0,
    ebitda: rl < 0 ? 'negativo' : 'positivo',
    faturacaoMaiorCliente: n(k.vendasMaiorCliente),
    financiamentoExterno: n(k.financiamentosObtidos),
    // "Total de fontes de financiamento" inclui externos + capital dos sócios.
    totalFinanciamento: n(k.financiamentosObtidos) + n(k.capitalRealizado),
    processosDefinidos: false, softwareGestao: false, equipaAutonoma: false,
    baixaDependenciaGerente: false, controlFinanceiro: false,
  };
};

const getInitialImoveisState = (_p: ClientProfileType): ImoveisState => ({
  valorImovel: 0, tipoUso: 'comercial', temApoiosPT2030: false,
  horizonteInvestimento: 'longo', precisaLiquidezMensal: false,
  precisaReforcoCE: false, tipoAtividade: 'geral',
});

const getInitialIMTState = (p: ClientProfileType): IMTState => ({
  valor: 0, tipo: 'hpp', localizacao: 'continente',
  primeiraHabitacao: true, idadeComprador: p.idade || 0,
});

const getInitialSalarioState = (p: ClientProfileType): SalarioState => ({
  salarioBruto: 0,
  estadoCivil: p.estadoCivil === 'casado' ? 'casado_1titular' : 'solteiro',
  nrDependentes: p.nrDependentes || 0, localizacao: 'continente',
  duodecimos: false, subsidioAlimentacaoDiario: p.valorTicket || 0,
  tipoSubsidio: p.valorTicket && p.valorTicket > 0 ? 'cartao' : 'dinheiro', diasSubsidio: 22,
  irsJovem: p.beneficioJovem && (p.idade || 0) <= 35,
  anosAtividade: p.inicioAtividade > 0 ? Math.max(0, new Date().getFullYear() - p.inicioAtividade) : 0,
  idade: p.idade || 0,
  taxaSeguroTrabalho: 1.0,
  deficiente: false,
});

// IRS (Modelo 3) — pré-preenche o que o Perfil já sabe, sem inventar rendimentos.
// Casado / união de facto → tributação conjunta com 2 sujeitos passivos (o
// quociente familiar só fica correto com os dois no agregado). Rendimentos a 0.
const getInitialIRSState = (p: ClientProfileType): IRSState => {
  const base = defaultIRSState();
  const conjunto = p.estadoCivil === 'casado' || p.estadoCivil === 'uniao_facto';
  // Anos completos de atividade para o escalonamento do IRS Jovem (0 = sem benefício).
  const irsJovemAno = p.beneficioJovem && (p.idade || 0) <= 35 && p.inicioAtividade > 0
    ? Math.max(0, new Date().getFullYear() - p.inicioAtividade) : 0;
  const spA = { ...base.agregado[0], irsJovemAno };
  return {
    ...base,
    cenario: conjunto ? 'conjunto' : 'individual',
    dependentes: p.nrDependentes || 0,
    agregado: conjunto
      ? [
          spA,
          { relacao: 'Sujeito Passivo B', nome: '', rendTrabalho: 0, contribuicoes: 0, retencao: 0, atividade: 0, coefAtividade: 0.75, irsJovemAno: 0, pagamentosConta: 0 },
        ]
      : [spA],
  };
};

// Collapsible section for the Ver SAFT modal
function SaftSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  return (
    <div className="border border-slate-200 rounded-[10px] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2.5 bg-slate-50 hover:bg-slate-100 transition-colors text-left gap-2"
      >
        <span className="text-[11px] font-[700] text-[#0F172A] uppercase tracking-[0.5px]">{title}</span>
        <span className="text-[10px] font-[600] text-slate-400 ml-auto mr-2">{count}</span>
        <svg viewBox="0 0 16 16" className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} fill="none">
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && <div className="px-3 py-1">{children}</div>}
    </div>
  );
}

// Inline fallback while a lazy chunk loads
function ViewLoading() {
  return (
    <div role="status" aria-live="polite" className="h-full flex items-center justify-center bg-[#F5F7FA]">
      <div className="flex flex-col items-center gap-3">
        <Loader2 className="w-8 h-8 text-[var(--accent)] animate-spin" aria-hidden="true" />
        <p className="text-[12px] font-[600] text-[#94A3B8]">A carregar…</p>
      </div>
    </div>
  );
}

// Funcionalidade D: os simuladores são por-cliente. Sem empresa selecionada,
// um simulador mostra este ecrã em vez de cálculos órfãos (que não poderiam ser
// guardados no histórico de ninguém).
function NoEmpresaGate({ onGo }: { onGo: () => void }) {
  return (
    <div className="h-full flex items-center justify-center bg-[#F5F7FA] px-6">
      <div className="text-center max-w-sm">
        <div className="w-16 h-16 rounded-full bg-[var(--accent)]/10 flex items-center justify-center mx-auto mb-4">
          <Loader2 className="w-7 h-7 text-[var(--accent)]" aria-hidden="true" style={{ animation: 'none' }} />
        </div>
        <h2 className="text-[18px] font-[800] text-[#0F172A]">Escolha primeiro um cliente</h2>
        <p className="text-[13px] text-[#64748B] font-[500] mt-2 leading-relaxed">
          Os simuladores trabalham sempre sobre uma empresa, para que cada simulação
          fique guardada no histórico do cliente certo.
        </p>
        <button
          type="button"
          onClick={onGo}
          className="mt-5 inline-flex items-center gap-2 px-5 py-3 rounded-[12px] text-[14px] font-[800] text-white bg-gradient-to-r from-[var(--accent)] to-[var(--accent-strong)] hover:brightness-105 active:scale-[0.98] transition-all shadow-lg shadow-[var(--accent)]/30"
        >
          Ir para a Lista de Empresas
        </button>
      </div>
    </div>
  );
}

function EmployeeAccessBlocked({ email, revoked, onLogout }: { email: string; revoked: boolean; onLogout: () => Promise<void> }) {
  return (
    <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center px-4">
      <div className="w-full max-w-[480px] rounded-2xl border border-[#E2E8F0] bg-white p-7 shadow-sm">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <h1 className="mt-5 text-[22px] font-[800] text-[#0F172A]">
          {revoked ? 'O acesso a este gabinete foi removido' : 'Não foi possível abrir este acesso'}
        </h1>
        <p className="mt-2 text-[13.5px] leading-relaxed text-[#64748B]">
          {revoked
            ? 'A conta continua válida, mas o dono ou um administrador removeu a ligação a este gabinete. Se deve continuar a trabalhar aqui, peça um novo acesso.'
            : 'A ligação entre esta conta e o gabinete não está disponível. Saia e tente novamente; se continuar, peça ao dono do gabinete para repor o acesso.'}
        </p>
        {email && <p className="mt-3 rounded-lg bg-[#F8FAFC] px-3 py-2 text-[12px] font-[600] text-[#475569]">{email}</p>}
        <button
          type="button"
          onClick={() => void onLogout()}
          className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-4 py-3 text-[13px] font-[700] text-white hover:bg-[#162a41]"
        >
          <LogOut className="h-4 w-4" /> Sair desta conta
        </button>
      </div>
    </div>
  );
}

function AppContent() {
  const { user, loading: authLoading, accessLoading, employeeProfile, accountEmail, logout } = useAuth();
  // DEV local (= `npm run dev`): entra direto, sem login. Só mostra o ecrã de
  // entrada com `?login` (para testar o AuthView). Produção intocada.
  const isTestBypass = typeof window !== 'undefined' && import.meta.env.DEV
    && !new URLSearchParams(window.location.search).has('login');
  const isAdminBypass = user?.email === 'admin@estudo360.pt';
  const isAuthenticated = !!user || isTestBypass;
  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  // Mode is persisted: ao atualizar a página o utilizador continua no mesmo contexto.
  // Default = 'empresa' (CRM): após login vai directo para a Lista de Empresas. O
  // selector "Como queres trabalhar hoje?" foi removido do fluxo.
  const [mode, setMode] = useState<AppMode>(() => {
    const m = loadFromStorage<AppMode | null>('mode', null);
    return m === 'novo-cliente' || m === 'empresa' ? m : 'empresa';
  });
  // Auto-atualização: aviso "nova versão disponível" + deteção de edições por guardar.
  const [versionUpdate, setVersionUpdate] = useState(false);
  // Painel "O que mudou": abre em CADA carregamento da app autenticada, salvo
  // quando esta versão foi dispensada neste computador ("não mostrar novamente").
  const [novidadesAberto, setNovidadesAberto] = useState(false);
  useEffect(() => {
    if (!isAuthenticated) return;
    try {
      if (!foiOculta(ultimaNovidade().id)) setNovidadesAberto(true);
    } catch { /* dados em falta — não bloquear a app */ }
  }, [isAuthenticated]);
  const getHasUnsavedEdits = useUnsavedEdits();
  const [view, setView] = useState<ViewType>(() => {
    // Restaura a vista onde o utilizador estava (refresh / auto-update não o
    // devem mandar de volta à Lista de Empresas). Valida contra a lista de
    // vistas conhecidas — um id estranho no storage cai no default do modo.
    const saved = loadFromStorage<ViewType | null>('lastView', null);
    if (saved && saved in VIEW_TITLES) return saved;
    const m = loadFromStorage<AppMode | null>('mode', null);
    const initialMode: AppMode = m === 'novo-cliente' || m === 'empresa' ? m : 'empresa';
    return DEFAULT_VIEW_BY_MODE[initialMode];
  });
  const [prevView, setPrevView] = useState<ViewType>('profile');
  // Editor de proposta aberto (null = lista). Vive no App para sobreviver a
  // mudanças de vista sem perder o deck em edição.
  const [propostaEdit, setPropostaEdit] = useState<{ deck: DeckDoc; cliente: DeckCliente | null; autoAi: boolean } | null>(null);
  // Gabinete: tab ativa dentro do dropdown da sidebar
  const VALID_GAB_TABS = new Set(['dashboard','mapa-controlo','mapa-rh','visao-geral','equipa','tarefas','cofre','gallery','agenda','obrigacoes','lixeira']);
  const [gabineteTab, setGabineteTab] = useState<string>(() => {
    const raw = loadFromStorage<string>('gabineteTab', 'dashboard') || 'dashboard';
    return VALID_GAB_TABS.has(raw) ? raw : 'gallery';
  });
  useEffect(() => { if (VALID_GAB_TABS.has(gabineteTab)) saveToStorage('gabineteTab', gabineteTab); else saveToStorage('gabineteTab', 'gallery'); }, [gabineteTab]);

  // Cargo no gabinete ativo — decide que tabs do Gabinete aparecem no menu.
  // Enquanto não se sabe, mostram-se só as tabs mínimas (nunca todas por omissão).
  const [gabRole, setGabRole] = useState<GabineteRole | null>(null);
  useEffect(() => {
    let vivo = true;
    const atualizar = async () => {
      try {
        const { getActiveGabineteId, getGabineteMeta } = await import('./lib/gabinetes');
        const { auth } = await import('./lib/firebase');
        const id = getActiveGabineteId();
        if (!id) { if (vivo) setGabRole(null); return; }
        const meta = await getGabineteMeta(id).catch(() => null);
        if (vivo) setGabRole(deriveRole(meta, auth.currentUser?.uid ?? null));
      } catch { if (vivo) setGabRole(null); }
    };
    void atualizar();
    // O login/entrada no gabinete pode terminar depois do primeiro render.
    const timer = window.setInterval(atualizar, 1500);
    const parar = window.setTimeout(() => window.clearInterval(timer), 15000);
    const onSwitch = () => { void atualizar(); };
    window.addEventListener('estudo360:gabinete-switch', onSwitch);
    return () => { vivo = false; window.clearInterval(timer); window.clearTimeout(parar); window.removeEventListener('estudo360:gabinete-switch', onSwitch); };
  }, [view]);
  const gabTabsPermitidos = useMemo(() => tabsGabinete(gabRole ?? 'estagiaria'), [gabRole]);
  // Bump para forçar refresh da Lista de Empresas após mutações (criar/eliminar/SAFT).
  const [empresasRefresh, setEmpresasRefresh] = useState(0);
  const [currentEmpresaId, setCurrentEmpresaIdState] = useState<string | null>(() => getCurrentEmpresaId());

  // ── Histórico: URL ↔ estado (botões voltar/avançar do browser) ────────────
  const ultimoPop = useRef(0);
  const rotaInicial = useRef(true);
  const deepLinkAplicado = useRef(false);

  // 1.º arranque autenticado: se o URL já traz uma rota, ela manda (deep link).
  useEffect(() => {
    if (!isAuthenticated || deepLinkAplicado.current) return;
    deepLinkAplicado.current = true;
    const r = lerHash(window.location.hash);
    if (!r.view && !r.empresaId) return;
    if (r.empresaId) {
      const emp = getEmpresa(r.empresaId);
      if (emp) {
        setCurrentEmpresaId(r.empresaId);
        setCurrentEmpresaIdState(r.empresaId);
        loadEmpresaIntoState(emp);
      }
    }
    if (r.tab && GAB_TABS_ROTA.has(r.tab)) setGabineteTab(r.tab);
    if (r.view && r.view in VIEW_TITLES) setView(r.view as ViewType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  // Cada navegação escreve uma entrada no histórico (a primeira substitui).
  useEffect(() => {
    if (!isAuthenticated) return;
    if (Date.now() - ultimoPop.current < 350) return; // veio de um popstate
    // Vista interna de sugestões (#ai-sugestoes): não é uma rota da app.
    if (window.location.hash === '#ai-sugestoes') { rotaInicial.current = false; return; }
    const nova = hashDaVista(view, gabineteTab, currentEmpresaId);
    if (window.location.hash === nova) { rotaInicial.current = false; return; }
    if (rotaInicial.current) {
      window.history.replaceState({ rota: nova }, '', nova);
      rotaInicial.current = false;
    } else {
      window.history.pushState({ rota: nova }, '', nova);
    }
  }, [view, gabineteTab, currentEmpresaId, isAuthenticated]);

  // Botões do browser: aplica a rota do URL ao estado.
  useEffect(() => {
    const onPop = () => {
      ultimoPop.current = Date.now();
      const r = lerHash(window.location.hash);
      if (r.empresaId) {
        const emp = getEmpresa(r.empresaId);
        if (emp && getCurrentEmpresaId() !== r.empresaId) {
          setCurrentEmpresaId(r.empresaId);
          setCurrentEmpresaIdState(r.empresaId);
          loadEmpresaIntoState(emp);
        }
      }
      if (r.tab && GAB_TABS_ROTA.has(r.tab)) setGabineteTab(r.tab);
      if (r.view && r.view in VIEW_TITLES) setView(r.view as ViewType);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [legalAnchor, setLegalAnchor] = useState<string | null>(null);
  const [saftModal, setSaftModal] = useState<{
    open: boolean;
    filled: string[];
    empty: string[];
    warnings: string[];
  } | null>(null);
  const [saftData, setSaftData] = useState<SAFTParseResult | null>(null);
  const [showSaftViewer, setShowSaftViewer] = useState(false);
  // —— Multi-gabinete: gabinete ativo (hooks têm de estar ANTES de qualquer early return) ——
  const [gabineteNonce, setGabineteNonce] = useState(0);
  useEffect(() => {
    const onSwitch = () => {
      setGabineteNonce(n => n + 1);
      setEmpresasRefresh(n => n + 1);
    };
    window.addEventListener('estudo360:gabinete-switch', onSwitch as any);
    return () => window.removeEventListener('estudo360:gabinete-switch', onSwitch as any);
  }, []);
  // Ouve mudanças de auth para limpar/actualizar nonce
  useEffect(() => {
    setGabineteNonce(n => n + 1);
  }, [user?.uid]);
  // Regresso do OAuth TOConline (?code=&state=): troca pelo token, busca
  // clientes e deixa o rascunho pronto a abrir na Lista de Empresas.
  useEffect(() => {
    (async () => {
      const q = new URLSearchParams(window.location.search);
      const code = q.get('code');
      const state = q.get('state');
      const err = q.get('error');
      const errDesc = q.get('error_description');
      if (err) {
        console.warn('[toc] erro do TOConline:', err, errDesc);
        try { window.history.replaceState({}, '', window.location.pathname); } catch {}
        const { requestTocOpen, saveTocError } = await import('./lib/toconline');
        saveTocError({ error: err, detail: errDesc });
        requestTocOpen(); // já dispara o evento (com repetições) para a lista abrir o modal
        setMode('empresa'); setView('empresas');
        return;
      }
      if (!code) return;
      try {
        const { getTocConfig, pendingState, setTocPending, exchangeTocCode, fetchTocCustomers, saveTocDraft, requestTocOpen, saveTocError, clearTocError } = await import('./lib/toconline');
        // O TOConline devolve APENAS ?code= (ver Location na doc oficial) — o
        // `state` só aparece se o serviço dele o ecoar. Não bloquear por isso.
        const expected = pendingState();
        if (state && expected && state !== expected) {
          console.warn('[toc] state diferente do esperado (continuo na mesma)', { expected, got: state });
        }
        setTocPending(false);
        const cfg = getTocConfig();
        if (!cfg) {
          saveTocError({ error: 'sem_config' });
          try { window.history.replaceState({}, '', window.location.pathname); } catch {}
          requestTocOpen(); setMode('empresa'); setView('empresas');
          return;
        }
        await exchangeTocCode(cfg, code);
        const items = await fetchTocCustomers(cfg);
        saveTocDraft(items);
        clearTocError();
        requestTocOpen(); // dispara evento com repetições — abre o modal na lista
        window.history.replaceState({}, '', window.location.pathname);
        setMode('empresa');
        setView('empresas');
      } catch (e: any) {
        console.warn('[toc] callback falhou:', e);
        try { const { saveTocError } = await import('./lib/toconline'); saveTocError({ error: e?.message || String(e) }); } catch {}
        try { window.history.replaceState({}, '', window.location.pathname); } catch {}
        try { const { requestTocOpen } = await import('./lib/toconline'); requestTocOpen(); setMode('empresa'); setView('empresas'); } catch {}
      }
    })();
  }, []);
  const [previSaState, setPreviSaState] = useState<PreviSaState>(() => {
    // Arranca com o Previsão da empresa ativa (se houver) — senão, limpo.
    const empId = getCurrentEmpresaId();
    const emp = empId ? getEmpresa(empId) : null;
    const bruto = { ...defaultPreviSaState(), ...(emp?.previsa ?? {}) };
    return emp ? previsaComIdentidade(bruto, normalizeProfile(emp.profile)) : bruto;
  });
  // Carrega o perfil persistido. O perfil é o único estado de longa duração — guarda
  // o trabalho do consultor entre sessões. A antiga `fichaState` foi fundida aqui
  // via migração (loadProfileWithFichaMerge).
  const [clientProfile, setClientProfile] = useState<ClientProfileType>(() => {
    const legacy = loadProfileWithFichaMerge();
    migrateLegacyProfileIfNeeded(legacy);
    const empId = getCurrentEmpresaId();
    if (empId) {
      const emp = getEmpresa(empId);
      if (emp) return normalizeProfile(emp.profile);
    }
    return legacy;
  });
  // Estado inicial dos simuladores: arranca com o que está GUARDADO na empresa
  // ativa (emp.sims) — tal como o previSaState/clientProfile acima. Sem isto, o
  // efeito de persistência no mount sobreporia os dados guardados com defaults
  // vazios (perda de dados ao recarregar). Senão houver dados guardados, semeia
  // do perfil (getInitial*).
  const initSims = (() => {
    const id = getCurrentEmpresaId();
    const emp = id ? getEmpresa(id) : null;
    return (emp?.sims ?? {}) as Record<string, unknown>;
  })();
  const [taxState, setTaxState] = useState<TaxSimulatorState>(() => (initSims.tax as TaxSimulatorState) ?? getInitialTaxState(clientProfile));
  const [vehicleState, setVehicleState] = useState<VehicleSimulatorState>(() => (initSims.vehicle as VehicleSimulatorState) ?? getInitialVehicleState(clientProfile));
  const [aquisicaoState, setAquisicaoState] = useState<AquisicaoState>(() => ({ ...defaultAquisicaoState, ...seedAquisicaoFromProfile(clientProfile), ...((initSims.aquisicao as Partial<AquisicaoState>) || {}) }));
  const [custosState, setCustosState] = useState<CustosState>(() => ({ ...defaultCustosState(), ...((initSims.custos as Partial<CustosState>) || {}) }));
  const [ticketState, setTicketState] = useState<TicketSimulatorState>(() => (initSims.ticket as TicketSimulatorState) ?? getInitialTicketState(clientProfile));
  const [ssState, setSSState] = useState<SSState>(() => (initSims.selfss as SSState) ?? getInitialSSState(clientProfile));
  const [diagnosticoState, setDiagnosticoState] = useState<DiagnosticoState>(() => (initSims.diagnostico as DiagnosticoState) ?? getInitialDiagnosticoState(clientProfile, (initSims.tax as TaxSimulatorState) ?? getInitialTaxState(clientProfile)));
  const [imoveisState, setImoveisState] = useState<ImoveisState>(() => (initSims.imoveis as ImoveisState) ?? getInitialImoveisState(clientProfile));
  const [imtState, setImtState] = useState<IMTState>(() => (initSims.imt as IMTState) ?? getInitialIMTState(clientProfile));
  const [salarioState, setSalarioState] = useState<SalarioState>(() => (initSims.salario as SalarioState) ?? getInitialSalarioState(clientProfile));
  // IRS é por-cliente (carregado de emp.sims.irs ao selecionar a empresa) —
  // já NÃO usa uma chave global em localStorage, que fazia os dados de IRS
  // "vazarem" entre empresas.
  const [irsState, setIrsState] = useState<IRSState>(() => (initSims.irs as IRSState) ?? getInitialIRSState(clientProfile));

  // Funcionalidade D — guardar simulações no histórico do cliente.
  // `justSavedSim` é o feedback transitório do botão flutuante; `lastResumoRef`
  // guarda o último resumo-resultado publicado pelo simulador ativo (se algum),
  // que tem prioridade sobre o resumo derivado do estado. `reportResumo` tem
  // identidade estável (useRef) para o hook useReportResumo não disparar a cada
  // render do simulador.
  const [justSavedSim, setJustSavedSim] = useState(false);
  const lastResumoRef = useRef<string>('');
  // API do bot (para o guia avisar quando o tour termina)
  const botApiRef = useRef<BotApi | null>(null);
  // Pedido de visita guiada vindo do AI Contabilista (nonce novo = iniciar).
  const [tourRequest, setTourRequest] = useState<{ view: ViewKey; nonce: number } | null>(null);

  // ── Importação de empresas (só DEV): se existir public/import-empresas.json e o
  // registry local estiver vazio, semeia as empresas (ex: dados exportados do live).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    if (loadFromStorage<boolean>('importFeito', false)) return;
    fetch('/import-empresas.json')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: unknown) => {
        const list = Array.isArray((data as { list?: unknown })?.list)
          ? (data as { list: EmpresaRecord[] }).list
          : [];
        if (list.length > 0 && listEmpresas().length === 0) {
          saveEmpresas(list);
          // Carrega o estado completo da empresa importada (perfil + simuladores),
          // senão o sidebar mostra "Cliente sem nome" até ao próximo reload.
          selectEmpresa(list[0].id);
          saveToStorage('importFeito', true);
          setEmpresasRefresh((n) => n + 1);
        }
      })
      .catch(() => { /* sem ficheiro → nada a importar */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const reportResumo = useRef((r: string) => { lastResumoRef.current = r; }).current;

  // Definições do escritório (branding + honorários). Persistidas em localStorage —
  // não pertencem ao cliente ativo, são definições de licenciado.
  const [officeSettings, setOfficeSettings] = useState<OfficeSettings>(() => loadOfficeSettings());
  const [honorariosConfig, setHonorariosConfig] = useState<HonorariosConfig>(() => loadHonorariosConfig());

  // Auto-save em localStorage — debounce implícito via React batching.
  useEffect(() => { saveToStorage('clientProfile', clientProfile); }, [clientProfile]);
  useEffect(() => { saveToStorage('mode', mode); }, [mode]);
  useEffect(() => { saveToStorage('lastView', view); }, [view]);
  useEffect(() => { saveOfficeSettings(officeSettings); }, [officeSettings]);
  // Accent do escritório em todo o site (botões, links, gráficos, estados).
  useEffect(() => { applyAccent(officeSettings.corPrimaria); }, [officeSettings.corPrimaria]);
  useEffect(() => { saveHonorariosConfig(honorariosConfig); }, [honorariosConfig]);
  // Branding, IBAN e honorários são definições de cada gabinete. Ao trocar,
  // recarrega o conjunto do novo tenant em vez de manter o anterior em memória.
  useEffect(() => {
    setOfficeSettings(loadOfficeSettings());
    setHonorariosConfig(loadHonorariosConfig());
  }, [gabineteNonce]);

  // Mudança de projeto Firebase: tokens antigos são inválidos no novo. Força
  // um único logout para todos entrarem de novo (passwords preservadas).
  useEffect(() => {
    try {
      const CHAVE = 'estudo360:firebase-project';
      if (localStorage.getItem(CHAVE) === 'estudo360-app') return;
      localStorage.setItem(CHAVE, 'estudo360-app');
      void import('./lib/firebase').then(({ auth }) => auth.signOut()).catch(() => {});
    } catch { /* storage bloqueado */ }
  }, []);

  // Revogações que ficaram pendentes (quota/rede) são repetidas sozinhas.
  useEffect(() => {
    const correr = () => { void import('./lib/gabinetes').then((m) => Promise.all([m.processarRevogacoesPendentes(), m.processarCargosPendentes()])).catch(() => {}); };
    const t = window.setTimeout(correr, 4000);
    const id = window.setInterval(correr, 60000);
    window.addEventListener('online', correr);
    return () => { window.clearTimeout(t); window.clearInterval(id); window.removeEventListener('online', correr); };
  }, []);

  // Auto-atualização: arranca o version-checker uma vez. Quando uma nova versão
  // é publicada, mostra o aviso e — se não houver edição de documento por guardar
  // — recarrega sozinho (senão fica o botão "Recarregar agora"). Assim ninguém
  // fica preso numa versão antiga. getHasUnsavedEdits tem identidade estável.
  useEffect(() => {
    const onFlushAudit = () => {
      try { void flushAuditQueue(); } catch {}
      try { if (user?.uid && (listEmpresas().length > 0 || getEmpresasStamp() !== 0)) void saveEmpresasToFirestore(officeSettings.nif, listEmpresas()); } catch {}
    };
    const onPageHide = () => { try { void flushAuditQueue(); } catch {}; try { if (user?.uid) void saveEmpresasToFirestore(officeSettings.nif, listEmpresas()); } catch {} };
    window.addEventListener('estudo360:flush-audit', onFlushAudit as any);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onPageHide(); });
    return () => { window.removeEventListener('estudo360:flush-audit', onFlushAudit as any); window.removeEventListener('pagehide', onPageHide); window.removeEventListener('beforeunload', onPageHide); };
  }, [user?.uid, officeSettings.nif]);
  useEffect(() => {
    initVersionChecker({
      pollIntervalMs: 15000,
      onUpdateAvailable: () => setVersionUpdate(true),
      checkUnsavedEdits: () => getHasUnsavedEdits(),
    });
    return () => stopVersionChecker();
  }, [getHasUnsavedEdits]);
  // Sincroniza alterações do perfil para a empresa atual no registry.
  useEffect(() => {
    if (!currentEmpresaId) return;
    const emp = getEmpresa(currentEmpresaId);
    if (!emp) return;
    // Sem isto, o snapshot → estado novo → sync → stamp → novo snapshot fazia
    // um loop de escrita (~2 gravações/2,5 s) que queimava a quota.
    if (JSON.stringify(normalizeProfile(emp.profile)) === JSON.stringify(clientProfile || {})) return;
    const atualizada = syncProfileIntoEmpresa(currentEmpresaId, clientProfile);
    // A ficha do gabinete espelha o nome/NIF da empresa: sem isto ficavam duas
    // versões do mesmo cliente (Ficha 360 com o nome antigo).
    if (atualizada) void sincronizarFichaGabinete(atualizada).catch(() => {});
  }, [clientProfile, currentEmpresaId]);

  // Persiste o estado do Previsão na empresa atual (espelha o sync do perfil).
  // DEPOIS do sync do perfil de propósito: quando ambos mudam (ex.: abrir
  // empresa), este corre a seguir, lê a empresa já com o perfil novo e só
  // acrescenta `previsa` — sem sobrepor a escrita do perfil.
  useEffect(() => {
    if (!currentEmpresaId) return;
    const emp = getEmpresa(currentEmpresaId);
    if (!emp) return;
    if (JSON.stringify({ ...defaultPreviSaState(), ...(emp.previsa || {}) }) === JSON.stringify(previSaState || {})) return;
    upsertEmpresa({ ...emp, previsa: previSaState });
  }, [previSaState, currentEmpresaId]);

  // Persiste o estado de TODOS os simuladores na empresa atual (debounced 400ms
  // para não fazer stamp thrashing a cada keypress).
  useEffect(() => {
    if (!currentEmpresaId) return;
    const t = window.setTimeout(() => {
      const emp = getEmpresa(currentEmpresaId);
      if (!emp) return;
      const simsPayload = {
        tax: taxState, vehicle: vehicleState, ticket: ticketState, selfss: ssState,
        diagnostico: diagnosticoState, imoveis: imoveisState, imt: imtState,
        salario: salarioState, irs: irsState, aquisicao: aquisicaoState, custos: custosState,
      };
      // Se o snapshot acabou de trazer exatamente estes simuladores, não voltar
      // a gravar: era mais uma via do ciclo snapshot→stamp→snapshot.
      const simsAtuais = (emp.sims ?? {}) as Record<string, unknown>;
      const mudou = Object.entries(simsPayload).some(([k, v]) =>
        JSON.stringify(simsAtuais[k]) !== JSON.stringify(v));
      if (!mudou) return;
      upsertEmpresa({ ...emp, sims: simsPayload });
    }, 400);
    return () => window.clearTimeout(t);
  }, [taxState, vehicleState, ticketState, ssState, diagnosticoState, imoveisState, imtState, salarioState, irsState, aquisicaoState, custosState, currentEmpresaId]);

  // Auto-guarda no histórico do cliente a simulação ativa (quando tem dados),
  // ~1,2s após a última edição. Mantém UM só registo automático por simulador
  // (dedup em upsertAutoSimulacao) — por isso já não há botão "Guardar".
  useEffect(() => {
    if (!currentEmpresaId || !isSimView(view)) return; // narrows `view` para SimView
    const byView: Record<SimView, unknown> = {
      tax: taxState, vehicle: vehicleState, ticket: ticketState, selfss: ssState,
      diagnostico: diagnosticoState, imoveis: imoveisState, imt: imtState,
      salario: salarioState, irs: irsState, previsa: previSaState,
      aquisicao: aquisicaoState, custos: custosState,
    };
    const state = byView[view];
    if (!simHasData(view, state)) return;
    const chave = `${currentEmpresaId}|${view}|${JSON.stringify(state)}`;
    if (autoSimKeyRef.current === chave) return;
    const t = window.setTimeout(() => {
      autoSimKeyRef.current = chave;
      logAudit('save_simulacao', view, { empresaId: currentEmpresaId, tipo: view } as any, currentEmpresaId);
      upsertAutoSimulacao(currentEmpresaId, {
        tipo: view,
        label: SIM_LABELS[view],
        resumo: summarizeSimulacao(view, state),
        state,
        // Resultados calculados primeiro (r:true), depois os inputs-chave.
        detalhes: [
          ...resultSimulacao(view, state, clientProfile).map(d => ({ ...d, r: true })),
          ...detailSimulacao(view, state),
        ],
      });
      setEmpresasRefresh(n => n + 1);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [currentEmpresaId, view, taxState, vehicleState, ticketState, ssState, diagnosticoState, imoveisState, imtState, salarioState, irsState, previSaState]);
  // Prova de auditoria dos inputs de perfil (nome/NIF/volume) — 2s debounced, leve
  useEffect(() => {
    if (!currentEmpresaId || !clientProfile?.nomeCliente) return;
    const t = window.setTimeout(() => {
      logAudit('edit_perfil', clientProfile.nomeCliente?.slice(0,60) || 'perfil', { nif: clientProfile.nif?.slice(0,9) || '', empresaId: currentEmpresaId } as any, currentEmpresaId);
    }, 2000);
    return () => window.clearTimeout(t);
  }, [currentEmpresaId, clientProfile.nomeCliente, clientProfile.nif, clientProfile.faturaçaoAnualPrevista]);

  // ── Persistência permanente em Firestore (por CONTA) ───────────────────────
  // Isolamento total: cada uid tem o seu doc empresas/{uid} e gabinete/{uid}/*.
  // O doc legado 'shared' é migrado uma vez para o uid na primeira autenticação.
  useEffect(() => {
    if (!isAuthenticated) return;
    lastCloudStampRef.current = 0;
    let cancelled = false;
    (async () => {
      const merged = await syncEmpresasFromFirestore(officeSettings.nif);
      if (cancelled) return;
      setEmpresasRefresh(n => n + 1);
      // O cliente ativo também é namespaced por gabinete.
      const scopedCurrentId = getCurrentEmpresaId();
      if (scopedCurrentId) {
        const emp = merged.find(e => e.id === scopedCurrentId);
        if (emp) loadEmpresaIntoState(emp);
        setCurrentEmpresaIdState(emp ? scopedCurrentId : null);
        if (!emp) {
          setCurrentEmpresaId(null);
          setClientProfile({ ...defaultProfile });
          setPreviSaState(defaultPreviSaState());
        }
      } else if (currentEmpresaId && !merged.some(e => e.id === currentEmpresaId)) {
        setCurrentEmpresaIdState(null);
        setClientProfile({ ...defaultProfile });
        setPreviSaState(defaultPreviSaState());
      }
    })();
    return () => { cancelled = true; };
    // Intencionalmente apenas no início de sessão (não a cada mudança de office.nif
    // para evitar sync infinitos quando a UI das definições do escritório está aberta).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, gabineteNonce]);

  // Empurra alterações ao registry para Firestore com debounce de 2s.
  useEffect(() => {
    if (!isAuthenticated) return;
    const stamp = getEmpresasStamp();
    // Só grava se houve uma alteração local desde a última gravação. Sem isto,
    // cada snapshot remoto (mesmo igual) agendava outra gravação para sempre.
    if (stamp === lastCloudStampRef.current) return;
    const t = setTimeout(() => {
      // Dispositivo recém-chegado SEM dados não empurra lista vazia — evita
      // limpar a cloud (e os outros computadores) antes do primeiro pull.
      if (listEmpresas().length === 0 && getEmpresasStamp() === 0) return;
      lastCloudStampRef.current = stamp;
      saveEmpresasToFirestore(officeSettings.nif, listEmpresas(), stamp).catch(() => { lastCloudStampRef.current = 0; });
    }, 2000);
    return () => clearTimeout(t);
  }, [isAuthenticated, clientProfile, previSaState, currentEmpresaId, empresasRefresh, officeSettings.nif, gabineteNonce]);

  // Listener LIVE do registry na cloud: quando OUTRO computador cria/edita/
  // elimina uma empresa, este adota a lista na hora — sem refresh. É isto que
  // torna a lista de clientes igual em todos os computadores em tempo real.
  // (currentEmpresaId lido via ref para não ressuscitar a subscrição a cada
  // troca de cliente.)
  const autoSimKeyRef = useRef<string>('');
  const lastCloudStampRef = useRef(0);
  const currentEmpresaIdRef = useRef(currentEmpresaId);
  currentEmpresaIdRef.current = currentEmpresaId;
  useEffect(() => {
    if (!isAuthenticated) return;
    const unsub = subscribeEmpresasLive(officeSettings.nif, (list) => {
      setEmpresasRefresh(n => n + 1);
      const empId = currentEmpresaIdRef.current;
      if (empId) {
        const emp = list.find(e => e.id === empId);
        if (emp) loadEmpresaIntoState(emp);
        else if (list.length > 0) {
          // Ativo apagado noutro dispositivo — limpa o estado em vez de deixar
          // a sidebar presa em “Cliente sem nome”.
          setCurrentEmpresaId(null);
          setCurrentEmpresaIdState(null);
          setClientProfile({ ...defaultProfile });
          setPreviSaState(defaultPreviSaState());
        }
      }
    });
    return unsub;
    // officeSettings.nif é irrelevante na prática (doc por uid); não
    // ressuscitar a subscrição quando as definições mudam.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, gabineteNonce]);

  // Cross-fill: Diagnóstico vai buscar dados ao Previsão quando ainda está vazio
  useEffect(() => {
    if (!currentEmpresaId) return;
    if (previSaState.volumeNegocios > 0 && diagnosticoState.volumeNegocios === 0) {
      setDiagnosticoState(prev => ({ ...prev, volumeNegocios: previSaState.volumeNegocios }));
    }
  }, [previSaState.volumeNegocios, currentEmpresaId]);

  // Cross-fill: perfil alimenta Previsão/Tax/Diagnóstico quando ainda vazios
  useEffect(() => {
    if (!currentEmpresaId) return;
    const vol = clientProfile.faturaçaoAnualPrevista;
    if (vol > 0) {
      if (previSaState.volumeNegocios === 0) setPreviSaState(prev => ({ ...prev, volumeNegocios: vol }));
      if (taxState.rev === 0) setTaxState(prev => ({ ...prev, rev: vol }));
      if (diagnosticoState.volumeNegocios === 0) setDiagnosticoState(prev => ({ ...prev, volumeNegocios: vol }));
    }
  }, [clientProfile.faturaçaoAnualPrevista, currentEmpresaId]);

  // Dropdown "Relatórios" da sidebar: documento a pré-selecionar na vista.
  const [relatorioDocPreselect, setRelatorioDocPreselect] = useState<string | null>(null);
  const openRelatorios = (docId: string) => { setRelatorioDocPreselect(docId); setView('exportar'); };

  // Intro removida a pedido — simuladores entram direto sem ecrã "Vais precisar de"

  // Aviso visível quando a sincronização cloud falha (antes falhava em silêncio
  // e os computadores divergiam sem ninguém saber). Limpa ao primeiro sucesso.
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  useEffect(() => {
    const onSync = (ev: Event) => {
      const d = (ev as CustomEvent).detail as { ok: boolean; reason?: string } | undefined;
      setCloudSyncError(d?.ok ? null : (d?.reason || 'erro desconhecido'));
    };
    window.addEventListener('estudo360:cloud-sync', onSync);
    return () => window.removeEventListener('estudo360:cloud-sync', onSync);
  }, []);

  // Sync document.title with the active view (helps history & screen readers).
  // Antes de autenticar (landing/auth) mantém o título de marca.
  useEffect(() => {
    document.title = isAuthenticated
      ? `${VIEW_TITLES[view]} · Estudo 360`
      : 'Estudo 360 · Análise. Estratégia. Decisão.';
  }, [view, isAuthenticated]);

  useEffect(() => {
    // O shell com sidebar faz scroll em #main-scroll; as vistas antigas usam
    // #main-content. Limpar os dois é barato e evita ficar a meio da página.
    document.getElementById('main-scroll')?.scrollTo({ top: 0 });
    const main = document.getElementById('main-content');
    if (main) main.scrollTop = 0;
  }, [view]);

  // Close the SAFT modal with Escape
  useEffect(() => {
    if (!saftModal?.open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSaftModal(null); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [saftModal?.open]);

  // Close the SAFT viewer with Escape
  useEffect(() => {
    if (!showSaftViewer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowSaftViewer(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showSaftViewer]);

  // Input escondido que o AI Contabilista aciona para importar um SAF-T. O alvo
  // (criar cliente novo, ou substituir/importar no cliente ativo) é guardado num
  // ref antes de abrir o seletor de ficheiro. Estes refs têm de viver ANTES do
  // return condicional do login — hooks depois dele mudam a contagem entre
  // renders e crasham a app (React #310).
  // Ao trocar de conta, limpa estado sensível em memória para não fazer flash de dados do user anterior
  const prevUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = user?.uid || null;
    if (prevUidRef.current && prevUidRef.current !== uid) {
      setCurrentEmpresaIdState(null);
      setClientProfile({ ...defaultProfile });
      setPreviSaState(defaultPreviSaState());
      setEmpresasRefresh(n => n + 1);
    }
    prevUidRef.current = uid;
  }, [user?.uid]);

  const botSaftInputRef = useRef<HTMLInputElement>(null);
  const botSaftTargetRef = useRef<'novo' | 'empresa'>('novo');

  // Pesquisa global (⌘K / Ctrl+K). Fecha com Esc; não abre enquanto escreve
  // num campo, para não sequestrar o atalho de quem está a preencher dados.
  const [paletteAberta, setPaletteAberta] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const alvo = e.target as HTMLElement | null;
      const aEscrever = !!alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.tagName === 'SELECT' || alvo.isContentEditable);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteAberta((v) => !v);
        return;
      }
      if (e.key === '/' && !aEscrever && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setPaletteAberta(true);
      }
    };
    const onOpenSearch = () => setPaletteAberta(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('estudo360:open-search', onOpenSearch);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('estudo360:open-search', onOpenSearch);
    };
  }, []);

  // ── Gate de autenticação seguro ──────────────────────────────────────────
  if (authLoading || accessLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F5F7FA]">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-8 h-8 text-[var(--accent)] animate-spin" />
          <p className="text-[13px] font-[600] text-[#64748B]">A verificar sessão…</p>
        </div>
      </div>
    );
  }
  if (!isAuthenticated) {
    if (showAuth) return <AuthView initialMode={authMode} onBack={() => setShowAuth(false)} />;
    return <LandingPage onEnter={() => { setAuthMode('login'); setShowAuth(true); }} onCreateAccount={() => { setAuthMode('signup'); setShowAuth(true); }} />;
  }

  if (employeeProfile && employeeProfile.status !== 'active') {
    return (
      <EmployeeAccessBlocked
        email={accountEmail}
        revoked={employeeProfile.status === 'revoked'}
        onLogout={logout}
      />
    );
  }


  // —— Gate multi-gabinete: pergunta SEMPRE em que gabinete trabalhar ——
  {
    let _activeGabineteId: string | null = null;
    try {
      const uid = user?.uid;
      const v = uid ? localStorage.getItem('estudo360:v1:gabinete:activeId:' + uid) : null;
      if (v) { try { const parsed = JSON.parse(v); if (parsed?.data) _activeGabineteId = String(parsed.data); } catch {} }
      if (!_activeGabineteId) {
        const g = localStorage.getItem('estudo360:v1:gabinete:activeId');
        if (g) { try { const parsed = JSON.parse(g); if (parsed?.data) _activeGabineteId = String(parsed.data); } catch {} }
      }
      if (!_activeGabineteId) {
        const leg = localStorage.getItem('estudo360:v1:gabinete:officeId');
        if (leg) { try { const parsed = JSON.parse(leg); if (parsed?.data) _activeGabineteId = String(parsed.data); } catch {} }
      }
    } catch {}
    const _needsChoice = isAuthenticated && !employeeProfile && !_activeGabineteId;
    if (_needsChoice) {
      return (
        <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-[#F5F7FA]"><Loader2 className="w-8 h-8 text-[var(--accent)] animate-spin" /></div>}>
          <GabineteSelector
            key={gabineteNonce}
            onChosen={() => {
              setGabineteNonce(n => n + 1);
              setEmpresasRefresh(n => n + 1);
            }}
          />
          {/* "O que mudou" aparece à entrada, mesmo antes de escolher o gabinete. */}
          <NovidadesModal
            open={novidadesAberto}
            onFechar={() => setNovidadesAberto(false)}
            onIrParaVista={(vista) => {
              if (vista in VIEW_TITLES) setView(vista as ViewType);
              setNovidadesAberto(false);
            }}
          />
        </Suspense>
      );
    }
  }

  // O selector "Como queres trabalhar hoje?" foi removido: após login vai-se directo
  // para a sidebar no modo `empresa` (Lista de Empresas). O utilizador troca de modo
  // via o pill no topo da sidebar.
  const backToModeSelection = () => {
    setMode('empresa');
    setView('empresas');
  };

  // Trocar de modo directamente a partir da sidebar. "Novo Cliente" é sempre um
  // rascunho LIMPO e não ligado a nenhuma empresa — só entra na lista quando se
  // carrega em "Guardar cliente". Por isso, ao entrar nesse modo, esvaziamos o
  // perfil/Previsão e largamos a empresa ativa.
  const selectMode = (m: AppMode) => {
    setMode(m);
    if (m === 'novo-cliente') {
      setCurrentEmpresaId(null);
      setCurrentEmpresaIdState(null);
      setClientProfile({ ...defaultProfile });
      setPreviSaState(defaultPreviSaState());
    }
    setView(DEFAULT_VIEW_BY_MODE[m]);
  };

  // Seleciona o cliente ativo (perfil + Previsão) sem mudar de vista.
  const selectEmpresa = (id: string): boolean => {
    const emp = getEmpresa(id);
    if (!emp) return false;
    setCurrentEmpresaId(id);
    setCurrentEmpresaIdState(id);
    // Carrega o estado COMPLETO desta empresa (perfil + simuladores + Previsão).
    // Cada cliente tem o seu — não há herança do cliente anterior.
    loadEmpresaIntoState(emp);
    return true;
  };

  const openEmpresa = (id: string) => {
    if (selectEmpresa(id)) setView('profile');
  };

  // Navegação por cliente: usada pelos dropdowns dos cartões na Lista de Empresas.
  // Seleciona o cliente e abre directamente a vista pedida (perfil, simulador,
  // histórico…). Para "Pacote cliente" e "Vista detalhada", regista a intenção
  // que o ClientProfile consome ao montar.
  const navigateClient = (empId: string, view: string, opts?: { openPackage?: boolean; toggleFlow?: boolean; skipIntro?: boolean }) => {
    if (!selectEmpresa(empId)) return;
    setMode('empresa');
    if (view === 'gabinete') setGabineteTab('visao-geral');
    if (opts?.openPackage) requestOpenPackage();
    if (opts?.toggleFlow) requestFlowToggle();
    setView(view as ViewType);
  };

  // Clique no cartão da Lista: seleciona o cliente para trabalhar e FICA na lista
  // (o dropdown do cartão mostra o histórico; perfil/simuladores via sidebar).
  const selectEmpresaParaTrabalhar = (empId: string) => {
    if (!selectEmpresa(empId)) return;
    setMode('empresa');
  };

  // Restauro de simulação a partir do dropdown da Lista de Empresas: seleciona
  // o cliente (carrega o estado dele) e só depois aplica o snapshot + navega.
  const restoreSimulacaoCliente = (empId: string, rec: SimulationRecord) => {
    if (!selectEmpresa(empId)) return;
    setMode('empresa');
    restoreSimulacao(rec);
  };

  /** Eliminação AUTORITATIVA: remove do localStorage E propaga já ao Firestore.
   *  Sem isto, o merge de arranque (união por id) ressuscitava a empresa apagada
   *  a partir da cloud ("Hydra"). Também limpa o currentEmpresaId em memória. */
  const handleDeleteEmpresa = async (id: string) => {
    logAudit('delete_empresa', id, undefined, id);
    deleteEmpresa(id);
    // A ficha do gabinete ficava para trás e continuava a aparecer nos mapas
    // (RH, Controlo) mesmo sem o cliente na Lista. Vai para a Lixeira (reversível).
    // Mesma regra dos mapas: nunca apagar uma ficha que ainda pode religar-se
    // por NIF a outra empresa do registo.
    const empresas = listEmpresas();
    const ids = new Set(empresas.map(e => e.id));
    const nifs = new Set(empresas.map(e => nifAgrupavel(e.nif)).filter((n): n is string => !!n));
    for (const c of listClientesCache()) {
      if (c.empresaId === id && ehFichaOrfa(c, ids, nifs)) {
        try { await deleteCliente(c.id); } catch { /* segue para a próxima */ }
      }
    }
    if (currentEmpresaId === id) {
      setCurrentEmpresaIdState(null);
      setClientProfile({ ...defaultProfile });
    }
    setEmpresasRefresh(n => n + 1);
    // Propaga a lista já reduzida — síncrono o suficiente para o próximo arranque
    // ler o Firestore sem a empresa apagada.
    saveEmpresasToFirestore(officeSettings.nif, listEmpresas()).catch(() => {});
  };

  // "Inserir à mão": NÃO cria já a empresa. Abre um rascunho limpo no modo
  // "Novo Cliente" para o utilizador preencher; só entra na lista ao "Guardar".
  // Importação em lote do TOConline: cria registos e não descarta clientes sem
  // NIF (ficam com NIF vazio; o utilizador completa depois na ficha).
  const handleImportTOCOnline = (drafts: import('./lib/toconline').TocCustomerDraft[]) => {
    const existentes = new Set(listEmpresas().map(e => nifAgrupavel(e.nif) ?? '').filter(Boolean));
    const nomes = new Set(listEmpresas().map(e => normalizarNome(e.nome)).filter(Boolean));
    const now = Date.now();
    let n = 0;
    for (const d of drafts) {
      const nif = nifAgrupavel(d.nif) ?? '';
      const nomeLc = normalizarNome(d.nome);
      if (nif && existentes.has(nif)) continue;
      if (!nif && (!nomeLc || nomes.has(nomeLc))) continue;
      if (nif) existentes.add(nif); else nomes.add(nomeLc);
      const id = newEmpresaId();
      const profile = {
        ...defaultProfile,
        nomeCliente: d.nome || 'Cliente sem nome',
        nif,
        email: d.email || '',
        telefone: d.telefone || '',
        morada: d.morada || '',
        localidade: d.localidade || '',
        codigoPostal: d.codigoPostal || '',
        // Isenção de IVA do TOConline → regime "isento"; caso contrário mantém-se o padrão.
        ...(d.isencaoIva ? { regimeIva: 'isento' as const } : {}),
      };
      upsertEmpresa({
        id,
        nome: profile.nomeCliente,
        nif,
        createdAt: now,
        updatedAt: now,
        profile,
        // O que não cabe no perfil fica guardado no registo do cliente.
        toc: {
          id: d.tocId,
          website: d.website,
          telefone2: d.telefone2,
          regiao: d.regiao,
          pais: d.pais,
          contacto: d.contacto,
          observacoes: d.observacoes,
          observacoesInternas: d.observacoesInternas,
          isencaoIva: d.isencaoIva,
          naoClienteFinal: d.naoClienteFinal,
          ativo: d.ativo,
          saftImportId: d.saftImportId,
          taxCountryRegion: d.taxCountryRegion,
          emails: d.emails,
          moradasExtra: d.moradasExtra,
          prazoPagamento: d.prazoPagamento,
          moeda: d.moeda,
          mecanismoPagamento: d.mecanismoPagamento,
          isencaoCodigo: d.isencaoCodigo,
          isencaoLegislacao: d.isencaoLegislacao,
          isencaoTexto: d.isencaoTexto,
          raw: d.raw,
          importadoEm: now,
        },
      });
      logAudit('import_toconline', profile.nomeCliente, {
        nif, temMorada: !!d.morada, temEmail: !!d.email, temTelefone: !!d.telefone, tocId: d.tocId,
      }, id);
      n++;
    }
    // Espelha no gabinete (migração por NIF já evita duplicados)
    void migrarEmpresasParaGabinete(listEmpresas().map(e => ({ id: e.id, nome: e.nome, nif: e.nif, profile: e.profile })));
    setEmpresasRefresh(x => x + 1);
    return n;
  };

  // Importação em lote de SAF-Ts: um ficheiro → uma empresa (dedupe por NIF).
  // O XML em bruto só fica guardado até um orçamento por lote — o localStorage
  // tem ~5MB e um lote grande encheria o registry; os dados importados ficam
  // sempre, o que não couber é reportado no resumo.
  const handleImportSAFTLote = async (
    files: File[],
    onProgress?: (feitos: number, total: number) => void,
  ): Promise<SaftLoteResumo> => {
    const existentes = new Set(listEmpresas().map(e => nifAgrupavel(e.nif) ?? '').filter(Boolean));
    const nomesExistentes = new Set(listEmpresas().map(e => normalizarNome(e.nome)).filter(Boolean));
    const resumo: SaftLoteResumo = { criadas: [], repetidas: [], erros: [] };
    let orcamento = LOTE_SAFT_XML_BUDGET;
    let feitos = 0;
    for (const file of files) {
      try {
        const text = decodeSaftText(await file.arrayBuffer());
        const result = parseSAFT(text);
        const d = prepararEmpresaSAFT({
          id: newEmpresaId(),
          fileName: file.name,
          text,
          result,
          existentes,
          nomesExistentes,
          now: Date.now(),
          orcamentoXml: orcamento,
          baseProfile: defaultProfile,
          basePrevisão: defaultPreviSaState(),
        });
        if (d.tipo === 'criada') {
          upsertEmpresa(d.empresa);
          // O saveToStorage falha em silêncio quando o armazenamento enche —
          // confirma que ficou mesmo gravada. Se não coube, tenta sem o XML em
          // bruto (os dados do perfil são o essencial e ocupam muito menos).
          let gravada = listEmpresas().some(e => e.id === d.empresa.id);
          let xmlGuardado = d.xmlGuardado;
          if (!gravada && d.empresa.saftXml) {
            const {
              saftXml: _saftXml, saftFileName: _saftFileName, saftImportedAt: _saftImportedAt,
              saftReprocessadoEm: _saftReprocessadoEm, saftReparseRev: _saftReparseRev,
              ...semXml
            } = d.empresa;
            upsertEmpresa(semXml);
            gravada = listEmpresas().some(e => e.id === d.empresa.id);
            if (gravada) xmlGuardado = false;
          }
          if (!gravada) {
            resumo.erros.push({ fileName: file.name, erro: 'Sem espaço no armazenamento do navegador — não foi possível guardar.' });
          } else {
            if (d.nif) { const nn = nifAgrupavel(d.nif); if (nn) existentes.add(nn); }
            else { const nn2 = normalizarNome(d.nome); if (nn2) nomesExistentes.add(nn2); }
            if (xmlGuardado) orcamento -= new TextEncoder().encode(text).length;
            logAudit('import_saft', file.name, { empresa: d.nome, saftWarnings: result.warnings?.length ?? 0 }, d.empresa.id);
            resumo.criadas.push({ id: d.empresa.id, nome: d.nome, nif: d.nif, xmlGuardado });
          }
        } else if (d.tipo === 'repetida') {
          resumo.repetidas.push({ fileName: file.name, nome: d.nome, nif: d.nif });
        } else {
          resumo.erros.push({ fileName: file.name, erro: d.erro });
        }
      } catch (err) {
        resumo.erros.push({ fileName: file.name, erro: err instanceof Error ? err.message : 'Erro ao processar o SAF-T.' });
      }
      feitos++;
      onProgress?.(feitos, files.length);
    }
    if (resumo.criadas.length > 0) {
      // Espelha no gabinete (migração por NIF já evita duplicados); a cloud é
      // empurrada pelo efeito com debounce que observa empresasRefresh.
      void migrarEmpresasParaGabinete(listEmpresas().map(e => ({ id: e.id, nome: e.nome, nif: e.nif, profile: e.profile })));
      setEmpresasRefresh(x => x + 1);
    }
    return resumo;
  };

  const handleNovaEmpresaManual = () => {
    setCurrentEmpresaId(null);
    setCurrentEmpresaIdState(null);
    // Rascunho limpo: perfil e simuladores do zero, sem herdar o cliente anterior.
    seedFreshFromProfile({ ...defaultProfile });
    setMode('novo-cliente');
    setView('profile');
  };

  // "Guardar cliente": cria a empresa a partir do rascunho preenchido, adiciona-a
  // à lista e abre-a no modo Empresa. O modo "Novo Cliente" volta a abrir limpo
  // na próxima vez (selectMode).
  const handleSaveNewClient = () => {
    const id = newEmpresaId();
    const now = Date.now();
    logAudit('create_empresa', clientProfile.nomeCliente?.trim() || 'Cliente sem nome', { nif: clientProfile.nif?.trim() || '', criadoEm: now }, id);
    upsertEmpresa({
      id,
      nome: clientProfile.nomeCliente?.trim() || 'Cliente sem nome',
      nif: clientProfile.nif?.trim() || '',
      createdAt: now,
      updatedAt: now,
      profile: clientProfile,
      previsa: previSaState,
    });
    setCurrentEmpresaId(id);
    setCurrentEmpresaIdState(id);
    setMode('empresa');
    setView('profile');
    setEmpresasRefresh(n => n + 1);
  };

  const handleEmpresaSAFT = (file: File, empId: string) => {
    setCurrentEmpresaId(empId);
    setCurrentEmpresaIdState(empId);
    handleSAFTUpload(file);
  };

  /** Fluxo: cria empresa nova vazia, define como ativa, importa SAFT (preenche o perfil
   *  e leva à vista Perfil via handleSAFTUpload). O useEffect de sync grava os dados
   *  do SAFT na empresa recém-criada. */
  const handleNovaEmpresaFromSAFT = (file: File) => {
    // Lê e valida ANTES de criar a empresa: um SAF-T ilegível não pode deixar
    // um registo "Empresa sem nome" na carteira.
    const reader = new FileReader();
    reader.onload = () => {
      let valido = false;
      try {
        const result = parseSAFT(decodeSaftText(reader.result as ArrayBuffer));
        valido = Object.keys(result.profile).length > 0;
        if (!valido) {
          setSaftModal({ open: true, filled: [], empty: result.empty ?? [], warnings: ['Nenhum campo reconhecido foi encontrado no ficheiro SAF-T.'] });
        }
      } catch (err) {
        setSaftModal({ open: true, filled: [], empty: [], warnings: [err instanceof Error ? err.message : 'Erro ao processar o ficheiro SAF-T.'] });
      }
      if (!valido) return;

      const id = newEmpresaId();
      upsertEmpresa({
        id,
        nome: '',
        nif: '',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        profile: { ...defaultProfile },
      });
      setCurrentEmpresaId(id);
      setCurrentEmpresaIdState(id);
      setEmpresasRefresh(n => n + 1);
      handleSAFTUpload(file);
    };
    reader.onerror = () => setSaftModal({ open: true, filled: [], empty: [], warnings: ['Não foi possível ler o ficheiro.'] });
    reader.readAsArrayBuffer(file);
  };

  const openLegal = () => { setPrevView(view); setLegalAnchor(null); setView('legal'); };
  const closeLegal = () => setView(prevView);

  const handleSAFTUpload = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        // Descodifica respeitando o encoding declarado no XML (UTF-8 nos SAF-T
        // recentes, Windows-1252 nos antigos) — evita acentos corrompidos como
        // "Atlântico" → "AtlÃ¢ntico".
        const text = decodeSaftText(reader.result as ArrayBuffer);
        const result = parseSAFT(text);

        if (Object.keys(result.profile).length === 0) {
          setSaftModal({ open: true, filled: [], empty: result.empty ?? [], warnings: ['Nenhum campo reconhecido foi encontrado no ficheiro SAF-T.'] });
          return;
        }

        // Reset all fields to default (empty) before applying SAFT data.
        // Semeia o estado do zero a partir do perfil do SAF-T — os simuladores
        // deste cliente não herdam dados de nenhuma importação anterior.
        const newProfile = { ...defaultProfile, ...result.profile };
        // Dados do Balanço/contabilidade extraídos do SAF-T (classes 1–5/8) —
        // preenchem o que faltava nos documentos (Balanço, imposto, caixa).
        if (result.contabilidade && Object.keys(result.contabilidade).length > 0) {
          newProfile.contabilidade = { ...defaultProfile.contabilidade, ...result.contabilidade };
        }
        // Saldos de abertura (= fecho do ano anterior) — coluna do ano anterior
        // do Balanço e posição inicial das Alterações no Capital Próprio.
        if (result.contabilidadeAbertura && Object.keys(result.contabilidadeAbertura).length > 0) {
          newProfile.contabilidadeAbertura = result.contabilidadeAbertura;
        }
        seedFreshFromProfile(newProfile);
        setView('profile');
        setSaftData(result);
        // Previsão parte de um estado LIMPO + o que o SAF-T preencheu — evita
        // herdar dados de uma empresa importada antes. Guarda-se também na empresa
        // (abaixo) para persistir e sincronizar como os outros dados do cliente.
        const newPrevisão: PreviSaState = { ...defaultPreviSaState(), ...(result.previsa ?? {}) };
        setPreviSaState(newPrevisão);

        // Guarda o SAF-T em bruto na empresa atual para poder re-exportá-lo
        // depois. Usa o id da storage (o state pode estar stale neste callback
        // assíncrono do FileReader). syncProfileIntoEmpresa espalha ...emp, por
        // isso o saftXml sobrevive às escritas seguintes do perfil.
        const empId = getCurrentEmpresaId();
        if (empId) {
          const emp = getEmpresa(empId);
          // Guarda já com a declaração normalizada a UTF-8: o texto é Unicode e
          // a re-exportação (Blob) escreve bytes UTF-8 — declaração e bytes têm
          // de coincidir para o ficheiro reimportar bem.
          // saftReprocessadoEm/Rev: este import já derivou tudo (fluxos, abertura,
          // vendas) — marca como processado na revisão atual para o re-parse
          // silencioso do Exportar não correr (e para um REimport não ficar
          // bloqueado por uma marca antiga).
          logAudit('import_saft', file.name, { empresa: emp?.nome, saftWarnings: ((result as any)?.warnings?.length ?? 0) }, empId);
          if (emp) {
            const xmlBytes = new TextEncoder().encode(text).length;
            // SAF-Ts grandes (faturação anual) não cabem no armazenamento do
            // browser: guarda-se tudo menos o XML em bruto, com aviso — em vez
            // de falhar em silêncio e perder a importação.
            const cabeXml = xmlBytes <= 1_200_000;
            const base = { ...emp, saftFileName: file.name, saftImportedAt: Date.now(), saftReprocessadoEm: Date.now(), saftReparseRev: SAFT_REPARSE_REV, previsa: newPrevisão };
            if (cabeXml) {
              upsertEmpresa({ ...base, saftXml: normalizeXmlEncodingToUtf8(text) });
              if (!getEmpresa(empId)) {
                const { saftFileName: _f, saftImportedAt: _i, saftReprocessadoEm: _p, saftReparseRev: _r, ...semXml } = base;
                upsertEmpresa(semXml);
              }
            } else {
              const { saftFileName: _f, saftImportedAt: _i, saftReprocessadoEm: _p, saftReparseRev: _r, ...semXml } = base;
              upsertEmpresa(semXml);
            }
            if (!cabeXml) {
              setSaftModal({ open: true, filled: result.filled ?? [], empty: result.empty ?? [], warnings: [...(result.warnings ?? []), 'Ficheiro demasiado grande para guardar no navegador — os dados foram importados, mas o XML original não ficou guardado.'] });
            }
          }
        }

        // Em vez do resumo modal, abre logo o visualizador "Dados extraídos do
        // SAF-T" (mostra campos preenchidos, vazios e avisos). saftData já está
        // definido acima, por isso o visualizador tem o que mostrar.
        setShowSaftViewer(true);
      } catch (err) {
        setSaftModal({
          open: true,
          filled: [],
          empty: [],
          warnings: [err instanceof Error ? err.message : 'Erro ao processar o ficheiro SAF-T.'],
        });
      }
    };
    reader.onerror = () => setSaftModal({ open: true, filled: [], empty: [], warnings: ['Não foi possível ler o ficheiro.'] });
    // Lê os bytes em bruto; decodeSaftText() escolhe o charset pelo declarado no XML.
    reader.readAsArrayBuffer(file);
  };
  const handleLogout = async () => {
    try { const { setCofrePassphrase } = await import('./lib/cofreCrypto'); setCofrePassphrase(null); } catch {}
    try { clearStorage('empresas'); clearStorage('empresasUpdatedAt'); clearStorage('currentEmpresaId'); } catch {}
    await logout();
    setMode('empresa');
    setView('empresas');
    clearStorage('mode');
  };
  // Deep-link from Ficha → Legal at a given anchor.
  // The anchor is passed via state; LegalInfo handles the scroll on mount via useEffect,
  // which avoids the previous race condition with setTimeout(50).
  const openLegalAt = (anchor: string) => {
    setPrevView(view);
    setLegalAnchor(anchor);
    setView('legal');
  };

  const updateProfileWithSimulatorSync = (rawProfile: ClientProfileType) => {
    // Guarda-rede central: impõe as regras fiscais duras (regime de IVA e de
    // contabilidade derivados da faturação) antes de qualquer escrita. Vale para
    // o formulário, o wizard e o preenchimento feito pelo AI Contabilista —
    // impossível guardar uma combinação ilegal (ex.: isento a faturar > 15.000€).
    const newProfile = enforceProfileRules(rawProfile);
    setClientProfile(newProfile);
    setTaxState(prev => ({
      ...prev,
      age: newProfile.idade,
      isMainAct: newProfile.tipoEntidade !== 'eni',
      isServices: newProfile.atividadePrincipal === 'servicos',
      rev: newProfile.faturaçaoAnualPrevista,
      isSeasonal: newProfile.isSazonal,
      anosAtividade: Math.max(0, new Date().getFullYear() - newProfile.inicioAtividade),
      transparenciaFiscal: newProfile.regimeContabilidade === 'transparencia_fiscal',
      nrSocios: newProfile.societaria?.numeroSocios && newProfile.societaria.numeroSocios > 0 ? newProfile.societaria.numeroSocios : 1,
      atividadeArt151: newProfile.atividadePrincipal === 'servicos_listados',
      taxaDerramaMunicipal: prev.taxaDerramaMunicipal && prev.taxaDerramaMunicipal > 0
        ? prev.taxaDerramaMunicipal
        : taxaDerramaAuto(newProfile.localidade, newProfile.faturaçaoAnualPrevista || 0),
    }));
    setTicketState(prev => ({ ...prev, employees: newProfile.nrFuncionarios, ticketValue: newProfile.valorTicket }));
    setSSState(prev => ({
      ...prev, income: newProfile.rendimentoMensalEni,
      regime: newProfile.regimeSs === 'general' ? 'general' : 'simplified',
      tipoRendimento: newProfile.tipoRendimentoSs,
      primeiroAno: newProfile.inicioAtividade > 0 && newProfile.inicioAtividade >= new Date().getFullYear(),
    }));
    setDiagnosticoState(prev => ({ ...prev, volumeNegocios: newProfile.faturaçaoAnualPrevista }));
    setSalarioState(prev => ({
      ...prev,
      estadoCivil: newProfile.estadoCivil === 'casado' ? 'casado_1titular' : 'solteiro',
      nrDependentes: newProfile.nrDependentes,
      irsJovem: newProfile.beneficioJovem && newProfile.idade <= 35,
      idade: newProfile.idade,
      anosAtividade: Math.max(0, new Date().getFullYear() - newProfile.inicioAtividade),
      subsidioAlimentacaoDiario: prev.subsidioAlimentacaoDiario > 0 ? prev.subsidioAlimentacaoDiario : newProfile.valorTicket || 0,
    }));
    // IRS (Modelo 3): agregado familiar e IRS Jovem vêm da ficha — preencher uma
    // vez no perfil chega para os dois lados (dependentes, 2.º titular, anos jovem).
    setIrsState(prev => {
      const conjunto = newProfile.estadoCivil === 'casado' || newProfile.estadoCivil === 'uniao_facto';
      const irsJovemAno = newProfile.beneficioJovem && newProfile.idade <= 35 && newProfile.inicioAtividade > 0
        ? Math.max(0, new Date().getFullYear() - newProfile.inicioAtividade) : 0;
      let agregado = prev.agregado.map((sp, i) => (i === 0 ? { ...sp, irsJovemAno } : sp));
      if (conjunto && agregado.length < 2) {
        agregado = [...agregado, { relacao: 'Sujeito Passivo B', nome: '', rendTrabalho: 0, contribuicoes: 0, retencao: 0, atividade: 0, coefAtividade: 0.75, irsJovemAno: 0, pagamentosConta: 0 }];
      }
      return { ...prev, cenario: conjunto ? 'conjunto' : 'individual', dependentes: newProfile.nrDependentes, agregado };
    });
    // Previsão: identidade em falta (NIF/designação/VN/concelho) preenche da ficha.
    setPreviSaState(prev => previsaComIdentidade(prev, newProfile));
    setImtState(prev => ({ ...prev, idadeComprador: newProfile.idade }));
    setAquisicaoState(prev => ({ ...prev, regimeTributario: newProfile.tipoEntidade === 'eni' ? 'irs' : 'irc' }));
  };

  // Carrega o estado COMPLETO de uma empresa (perfil + todos os simuladores +
  // Previsão) a partir do seu registo. Cada cliente tem o SEU estado: ao trocar
  // de empresa carrega-se o que ficou guardado nessa empresa, ou — se ainda não
  // tiver dados de um simulador — semeia-se a partir do perfil DESSA empresa.
  // Nunca se herda o estado do cliente anterior (dados não-transversais entre
  // empresas). Dentro da mesma empresa mantêm-se transversais (derivam do perfil).
  function loadEmpresaIntoState(emp: EmpresaRecord) {
    const sims = (emp.sims ?? {}) as Record<string, unknown>;
    // Normaliza o perfil da empresa: perfis legados/cloud podem não trazer todos
    // os objetos aninhados (custos, contabilidade, …) e a vista de Perfil rebenta.
    const profile = normalizeProfile(emp.profile);
    const tax = (sims.tax as TaxSimulatorState) ?? getInitialTaxState(profile);
    const previsaForInit = previsaComIdentidade({ ...defaultPreviSaState(), ...(emp.previsa ?? {}) }, profile);
    setClientProfile(profile);
    setTaxState(tax);
    setVehicleState((sims.vehicle as VehicleSimulatorState) ?? getInitialVehicleState(profile));
    setTicketState((sims.ticket as TicketSimulatorState) ?? getInitialTicketState(profile));
    setSSState((sims.selfss as SSState) ?? getInitialSSState(profile));
    const simsDiag = sims.diagnostico as DiagnosticoState | undefined;
    if (simsDiag) {
      setDiagnosticoState(simsDiag);
    } else {
      const diag = getInitialDiagnosticoState(profile, tax);
      if (previsaForInit.volumeNegocios > 0) diag.volumeNegocios = previsaForInit.volumeNegocios;
      // Se o diagnóstico ainda vem vazio mas o Previsão já tem RAI, usa-o como proxy de resultado
      if (diag.resultadoLiquido === 0) {
        const rai = previsaForInit.useRaiCalc
            ? raiFromPrevisão(previsaForInit)
            : previsaForInit.c701_rai;
        if (rai !== 0) diag.resultadoLiquido = rai;
      }
      setDiagnosticoState(diag);
    }
    setImoveisState((sims.imoveis as ImoveisState) ?? getInitialImoveisState(profile));
    setImtState((sims.imt as IMTState) ?? getInitialIMTState(profile));
    setSalarioState((sims.salario as SalarioState) ?? getInitialSalarioState(profile));
    setIrsState((sims.irs as IRSState) ?? getInitialIRSState(profile));
    // A aquisição também é por cliente: sem isto, ao trocar de empresa ficava
    // o estado da anterior (e era gravado na empresa nova pelo efeito de sync).
    setAquisicaoState({ ...defaultAquisicaoState, ...seedAquisicaoFromProfile(profile), ...((sims.aquisicao as Partial<AquisicaoState>) || {}) });
    setCustosState({ ...defaultCustosState(), ...((sims.custos as Partial<CustosState>) || {}) });
    setPreviSaState(previsaForInit);
    // Reconstrói os dados do SAF-T deste cliente a partir do XML guardado, para
    // que o botão "Ver dados do SAF-T" esteja SEMPRE disponível em clientes que
    // já têm SAF-T associado (não só na sessão em que foi importado).
    if (emp.saftXml) {
      try { setSaftData(parseSAFT(emp.saftXml)); }
      catch { setSaftData(null); }
    } else {
      setSaftData(null);
    }
  };

  // Semeia o estado a partir de um perfil "do zero" (cliente novo manual ou
  // import de SAF-T): perfil + todos os simuladores re-semeados a partir do
  // perfil, sem herdar nada do cliente anterior. Como os getInitial* já não têm
  // dados fantasma, os simuladores partem vazios e só ganham o que vem do perfil.
  const seedFreshFromProfile = (profile: ClientProfileType) => {
    setClientProfile(profile);
    setTaxState(getInitialTaxState(profile));
    setVehicleState(getInitialVehicleState(profile));
    setTicketState(getInitialTicketState(profile));
    setSSState(getInitialSSState(profile));
    setDiagnosticoState(getInitialDiagnosticoState(profile, getInitialTaxState(profile)));
    setImoveisState(getInitialImoveisState(profile));
    setImtState(getInitialIMTState(profile));
    setSalarioState(getInitialSalarioState(profile));
    setIrsState(getInitialIRSState(profile));
    // Cliente novo parte sem a aquisição do cliente anterior.
    setAquisicaoState({ ...defaultAquisicaoState, ...seedAquisicaoFromProfile(profile) });
    setCustosState({ ...defaultCustosState() });
    setPreviSaState(previsaComIdentidade(defaultPreviSaState(), profile));
    setSaftData(null); // cliente novo / sem SAF-T ainda (o import define-o a seguir)
  };

  const handleTaxStateChange = (newState: TaxSimulatorState) => {
    setTaxState(newState);
    setClientProfile(prev => ({
      ...prev,
      idade: newState.age,
      atividadePrincipal: newState.isServices
        ? (prev.atividadePrincipal === 'servicos_outros' || prev.atividadePrincipal === 'servicos_listados' ? prev.atividadePrincipal : 'servicos')
        : (prev.atividadePrincipal === 'vendas_restauracao' || prev.atividadePrincipal === 'bens' ? prev.atividadePrincipal : 'bens'),
      faturaçaoAnualPrevista: newState.rev,
      isSazonal: newState.isSeasonal,
      regimeContabilidade: newState.transparenciaFiscal
        ? 'transparencia_fiscal'
        : prev.regimeContabilidade === 'transparencia_fiscal' ? 'organizada' : prev.regimeContabilidade,
    }));
    setDiagnosticoState(prev => ({ ...prev, custoFixoMensal: newState.fixedMo, volumeNegocios: newState.rev }));
    if (newState.rev > 0) setPreviSaState(prev => prev.volumeNegocios === newState.rev ? prev : { ...prev, volumeNegocios: newState.rev });
  };

  const handleTicketStateChange = (newState: TicketSimulatorState) => {
    setTicketState(newState);
    setClientProfile(prev => ({ ...prev, nrFuncionarios: newState.employees, valorTicket: newState.ticketValue }));
  };

  const handleSSStateChange = (newState: SSState) => {
    setSSState(newState);
    setClientProfile(prev => ({ ...prev, rendimentoMensalEni: newState.income, regimeSs: 'simplified', tipoRendimentoSs: newState.tipoRendimento }));
  };

  // Handlers que cruzam dados para não obrigar a reintroduzir a mesma info
  const handleDiagnosticoStateChange = (newState: DiagnosticoState) => {
    setDiagnosticoState(newState);
    // Se o diagnóstico já tem volume e o perfil ainda não, alimenta o perfil
    if (newState.volumeNegocios > 0) {
      setClientProfile(prev => prev.faturaçaoAnualPrevista > 0 ? prev : { ...prev, faturaçaoAnualPrevista: newState.volumeNegocios });
      setPreviSaState(prev => prev.volumeNegocios > 0 ? prev : { ...prev, volumeNegocios: newState.volumeNegocios });
    }
  };
  const handleImoveisStateChange = (newState: ImoveisState) => setImoveisState(newState);
  const handleIMTStateChange = (newState: IMTState) => {
    setImtState(newState);
    if (newState.idadeComprador > 0) setClientProfile(prev => prev.idade === newState.idadeComprador ? prev : { ...prev, idade: newState.idadeComprador });
  };
  const handleSalarioStateChange = (newState: SalarioState) => {
    setSalarioState(newState);
    setClientProfile(prev => {
      let changed = false;
      const next: ClientProfileType = { ...prev };
      if (newState.nrDependentes !== prev.nrDependentes) { next.nrDependentes = newState.nrDependentes; changed = true; }
      const civil = newState.estadoCivil === 'casado_1titular' || newState.estadoCivil === 'casado_2titulares' ? 'casado' : 'solteiro';
      if (civil !== prev.estadoCivil) { (next as any).estadoCivil = civil; changed = true; }
      return changed ? next : prev;
    });
  };
  const handleIRSStateChange = (newState: IRSState) => setIrsState(newState);
  const handleVehicleStateChange = (newState: VehicleSimulatorState) => setVehicleState(newState);
  const handlePreviSaStateChange = (newState: PreviSaState) => {
    setPreviSaState(newState);
    if (newState.volumeNegocios > 0) {
      setClientProfile(prev => prev.faturaçaoAnualPrevista === newState.volumeNegocios ? prev : { ...prev, faturaçaoAnualPrevista: newState.volumeNegocios });
      setTaxState(prev => prev.rev === newState.volumeNegocios ? prev : { ...prev, rev: newState.volumeNegocios });
      setDiagnosticoState(prev => prev.volumeNegocios === newState.volumeNegocios ? prev : { ...prev, volumeNegocios: newState.volumeNegocios });
    }
  };

  // ── Funcionalidade D: guardar / restaurar simulações por cliente ──────────
  // Todos os simuladores são controlados a partir daqui, por isso o estado de
  // cada um já vive no App — basta fotografá-lo. As chaves coincidem com o
  // `tipo` do SimulationRecord (= a view do simulador).
  const simStateByView: Record<SimView, unknown> = {
    tax: taxState, vehicle: vehicleState, ticket: ticketState, selfss: ssState,
    diagnostico: diagnosticoState, imoveis: imoveisState, imt: imtState,
    salario: salarioState, irs: irsState, previsa: previSaState,
    aquisicao: aquisicaoState, custos: custosState,
  };

  const saveSimulacao = () => {
    if (!currentEmpresaId || !isSimView(view)) return;
    const state = simStateByView[view];
    const resumo = lastResumoRef.current || summarizeSimulacao(view, state);
    const rec = addSimulacao(currentEmpresaId, { tipo: view, label: SIM_LABELS[view], resumo, state });
    if (!rec) return;
    setEmpresasRefresh(n => n + 1); // dispara o push debounced para Firestore
    setJustSavedSim(true);
    window.setTimeout(() => setJustSavedSim(false), 1800);
  };

  const restoreSimulacao = (rec: SimulationRecord) => {
    const setters: Partial<Record<SimView, (s: any) => void>> = {
      tax: setTaxState, vehicle: setVehicleState, ticket: setTicketState, selfss: setSSState,
      diagnostico: setDiagnosticoState, imoveis: setImoveisState, imt: setImtState,
      salario: setSalarioState, irs: setIrsState, previsa: setPreviSaState,
      aquisicao: setAquisicaoState, custos: setCustosState,
    };
    if (!isSimView(rec.tipo)) return;
    const setter = setters[rec.tipo];
    if (setter && rec.state != null) setter(rec.state);
    lastResumoRef.current = ''; // a próxima gravação recalcula o resumo
    setView(rec.tipo);
  };

  const simSaveCtx: SimSaveCtx = {
    enabled: !!currentEmpresaId && isSimView(view),
    justSaved: justSavedSim,
    save: saveSimulacao,
    reportResumo,
  };
  const printView: SimView | null = isSimView(view) ? view : null;
  const printState = printView ? simStateByView[printView] : null;

  // Current simulator content
  // Funcionalidade D: simuladores são por-cliente — sem empresa ativa mostram o gate.
  const simGate = <NoEmpresaGate onGo={() => { setMode('empresa'); setView('empresas'); }} />;

  // Rascunho de cliente novo (modo "Novo Cliente", a preencher, ainda sem empresa).
  // Mostra a barra "Guardar cliente" em baixo — tanto no perfil como na pré-visualização
  // do enquadramento fiscal (para o utilizador poder ver o simulador e voltar/guardar).
  const draftNewClient = mode === 'novo-cliente' && !currentEmpresaId && (view === 'profile' || view === 'tax');

  // ── Bridge para o AI Contabilista ─────────────────────────────────────────
  // Dá ao bot poderes de navegação + preenchimento de campos, e um contexto
  // ANONIMIZADO (sem NIF/nomes/valores — RGPD) para enviar ao modelo.
  const fillSimSetters: Record<string, React.Dispatch<React.SetStateAction<any>>> = {
    tax: setTaxState, vehicle: setVehicleState, ticket: setTicketState, selfss: setSSState,
    diagnostico: setDiagnosticoState, imoveis: setImoveisState, imt: setImtState,
    salario: setSalarioState, irs: setIrsState, previsa: setPreviSaState,
    aquisicao: setAquisicaoState, custos: setCustosState,
  };
  const botBridge: BotBridge = {
    currentUser: officeSettings.nome?.trim() || undefined,
    currentView: VIEW_TITLES[view],
    startTour: (v) => setTourRequest({ view: v as ViewKey, nonce: Date.now() }),
    setTourDisabled: (v) => marcarGuiaDesativado(v as ViewKey),
    tourActive: () => !!tourRequest,
    navigate: (v) => {
      // Tabs do gabinete usam a mesma chave dos guias ('gab-tarefas' → tab 'tarefas').
      if (v.startsWith('gab-')) {
        setView('gabinete');
        setGabineteTab(v.slice(4));
        return;
      }
      setView(v as ViewType);
    },
    setMode: (m) => { if (m === 'novo-cliente') handleNovaEmpresaManual(); else selectMode('empresa'); },
    openSaftUpload: (mode = 'novo') => {
      // Para "empresa" é preciso um cliente ativo. Lê da lib (síncrono) e não do
      // estado React: o chip do bot seleciona o cliente e abre o seletor no MESMO
      // clique, antes de o estado re-renderizar.
      if (mode === 'empresa' && !getCurrentEmpresaId()) return { ok: false, reason: 'sem-cliente' };
      botSaftTargetRef.current = mode;
      botSaftInputRef.current?.click();
      return { ok: true };
    },
    listDownloadableDocs: () => [
      { id: 'previsa', label: 'Previsão (Modelo 22)' },
      ...DOC_TYPES.map((d) => ({ id: d.id, label: d.label })),
    ],
    downloadDoc: async (docId) => {
      // Lê o cliente ativo da lib — fresco mesmo se acabou de ser selecionado.
      const empId = getCurrentEmpresaId();
      const emp = empId ? getEmpresa(empId) : null;
      if (!emp) return { ok: false, reason: 'sem-cliente' };
      try {
        if (docId === 'previsa') {
          { const { downloadPrevisãoPdf } = await import('./lib/previsaPdf'); await downloadPrevisãoPdf(previSaState, emp.nome || emp.profile?.nomeCliente || '', officeSettings); }
          return { ok: true, label: 'Previsão (PDF Modelo 22)' };
        }
        const def = DOC_TYPES.find((d) => d.id === docId);
        if (!def) return { ok: false, reason: 'desconhecido' };
        downloadAsWord(def.build(emp, officeSettings), def.filename(emp));
        return { ok: true, label: def.label };
      } catch (e) {
        console.error('Falha ao gerar documento para download:', e);
        return { ok: false, reason: 'erro' };
      }
    },
    applyFill: (target, fields) => {
      if (target === 'profile') {
        let np = clientProfile;
        for (const f of fields) np = setByPath(np, f.path, f.value);
        updateProfileWithSimulatorSync(np);
        setView('profile');
      } else {
        const setter = fillSimSetters[target];
        if (!setter) return;
        setter((prev: any) => { let n = prev; for (const f of fields) n = setByPath(n, f.path, f.value); return n; });
        setView(target as ViewType);
      }
    },
    listClients: () => empresasUnicas(listEmpresas()).map((e) => ({ id: e.id, name: e.nome || 'Sem nome' })),
    selectClient: (name) => {
      const q = name.trim().toLowerCase();
      if (!q) return { ok: false };
      const all = empresasUnicas(listEmpresas());
      const hit = all.find((e) => (e.nome || '').toLowerCase() === q)
        ?? all.find((e) => (e.nome || '').toLowerCase().includes(q));
      if (!hit) return { ok: false };
      selectEmpresa(hit.id);
      setMode('empresa');
      return { ok: true, name: hit.nome || 'Sem nome' };
    },
    getContext: () => {
      const p = clientProfile;
      const yn = (b: boolean) => (b ? 'preenchido' : 'vazio');
      const activeName = currentEmpresaId ? (getEmpresa(currentEmpresaId)?.nome || 'Sem nome') : null;
      const all = listEmpresas();
      const lines = [
        `Modo de trabalho: ${mode === 'empresa' ? 'Empresa (CRM, lista de clientes)' : 'Novo Cliente (rascunho)'}`,
        `Vista aberta: ${VIEW_TITLES[view]}`,
        `Cliente ativo: ${activeName ? `"${activeName}"` : 'nenhum — os simuladores e os documentos precisam de um cliente ativo'}`,
        `Nº de clientes guardados: ${all.length}`,
        // Privacidade: os nomes NÃO saem daqui. O AI (incl. Kilo free, que pode
        // registar pedidos) só precisa de saber quantos são.
        all.length ? 'Clientes guardados: nomes não enviados (privacidade).' : 'Ainda não há clientes guardados.',
        `Definições do escritório: ${officeSettings.nome?.trim() ? 'preenchidas' : 'por preencher (nome/NIF/IBAN)'}`,
      ];
      if (currentEmpresaId) {
        lines.push(
          'Estado do perfil do cliente (sem revelar valores):',
          `- Faturação anual prevista: ${yn((p.faturaçaoAnualPrevista || 0) > 0)}`,
          `- Nº de funcionários: ${yn((p.nrFuncionarios || 0) > 0)}`,
          `- Atividade principal: ${p.atividadePrincipal || 'por definir'}`,
          `- Tipo de entidade: ${p.tipoEntidade || 'por definir'}`,
        );
      }
      return lines.join('\n');
    },
  };

  const content = (
    <main id="main-content" tabIndex={-1} data-view={view}>
    <ErrorBoundary>
    <Suspense fallback={<ViewLoading />}>
      <PageTransition pageKey={view}>
        {/* Intro removida — entrada direta */}
        {view === 'hub' && (currentEmpresaId
          ? <ClientHub
              clientName={clientProfile.nomeCliente?.trim() || 'Cliente sem nome'}
              onNavigate={(v, opts) => navigateClient(currentEmpresaId, v, opts)}
            />
          : simGate)}
        {view === 'empresas' && (
          <EmpresasList
            refreshKey={empresasRefresh}
            currentEmpresaId={currentEmpresaId}
            onNavigate={navigateClient}
            onSelect={selectEmpresaParaTrabalhar}
            onRestoreSimulacao={restoreSimulacaoCliente}
            onHistoricoChanged={() => setEmpresasRefresh(n => n + 1)}
            onNovaEmpresaManual={handleNovaEmpresaManual}
            onNovaEmpresaFromSAFT={handleNovaEmpresaFromSAFT}
            onSAFTUpload={handleEmpresaSAFT}
            onVerSAFT={(empId) => {
              const emp = getEmpresa(empId);
              if (!emp?.saftXml) return;
              try { setSaftData(parseSAFT(emp.saftXml)); setShowSaftViewer(true); }
              catch { toast('Não consegui ler o SAF-T guardado deste cliente.', 'erro'); }
            }}
            onDeleteEmpresa={handleDeleteEmpresa}
            canDelete={can(gabRole, 'apagar') || can(gabRole, 'purgar')}
            onImportTOCOnline={handleImportTOCOnline}
            onImportSAFTLote={handleImportSAFTLote}
            onAfterMerge={() => {
              const id = getCurrentEmpresaId();
              if (id !== currentEmpresaId) setCurrentEmpresaIdState(id);
              setEmpresasRefresh(n => n + 1);
            }}
          />
        )}
        {view === 'profile' && ((currentEmpresaId || mode === 'novo-cliente') ? (
          <ClientProfile profile={clientProfile} onChange={updateProfileWithSimulatorSync}
            taxState={taxState} vehicleState={vehicleState} ticketState={ticketState} ssState={ssState}
            office={officeSettings} honorarios={honorariosConfig}
            onGoToOfficeSettings={() => setView('office-settings')} />
        ) : simGate)}
        {view === 'tax' && ((currentEmpresaId || mode === 'novo-cliente')
          ? <TaxSimulator initialState={taxState} onStateChange={handleTaxStateChange} profile={clientProfile} />
          : simGate)}
        {view === 'vehicle' && (currentEmpresaId
          ? <VehicleSimulator initialState={vehicleState} onStateChange={handleVehicleStateChange} />
          : simGate)}
        {view === 'aquisicao' && (currentEmpresaId
          ? <AquisicaoSimulator initialState={aquisicaoState} onStateChange={setAquisicaoState} cliente={clientProfile.nomeCliente} nif={clientProfile.nif} />
          : simGate)}
        {view === 'ticket' && (currentEmpresaId
          ? <TicketSimulator initialState={ticketState} onStateChange={handleTicketStateChange} profile={clientProfile} />
          : simGate)}
        {view === 'selfss' && (currentEmpresaId
          ? <SelfEmployedSSSimulator initialState={ssState} onStateChange={handleSSStateChange} />
          : simGate)}
        {view === 'diagnostico' && (currentEmpresaId
          ? <DiagnosticoAutonomia initialState={diagnosticoState} onStateChange={handleDiagnosticoStateChange} />
          : simGate)}
        {view === 'imoveis' && (currentEmpresaId
          ? <ImoveisEmpresa initialState={imoveisState} onStateChange={handleImoveisStateChange} profile={clientProfile} />
          : simGate)}
        {view === 'imt' && (currentEmpresaId
          ? <IMTSimulator initialState={imtState} onStateChange={handleIMTStateChange} />
          : simGate)}
        {view === 'salario' && (currentEmpresaId
          ? <SalarioLiquidoSimulator initialState={salarioState} onStateChange={handleSalarioStateChange} />
          : simGate)}
        {view === 'irs' && (currentEmpresaId
          ? <IRSSimulator initialState={irsState} onStateChange={handleIRSStateChange} />
          : simGate)}
        {view === 'custos' && (currentEmpresaId
          ? <CustosDiferidosSimulator initialState={custosState} onStateChange={setCustosState} />
          : simGate)}
        {view === 'previsa' && (currentEmpresaId
          ? <PreviSaSimulator initialState={previSaState} onStateChange={handlePreviSaStateChange} />
          : simGate)}
        {view === 'historico' && (
          <SimulacoesHistory
            empresaId={currentEmpresaId}
            empresaNome={clientProfile.nomeCliente || ''}
            onRestore={restoreSimulacao}
            onChanged={() => setEmpresasRefresh(n => n + 1)}
            refreshKey={empresasRefresh}
          />
        )}
        {view === 'exportar' && (
          <ExportarRelatorio office={officeSettings} honorarios={honorariosConfig} currentEmpresaId={currentEmpresaId} initialDocId={relatorioDocPreselect} onOpenPrevisão={(empId) => navigateClient(empId, 'previsa')} onGoToOfficeSettings={() => setView('office-settings')} />
        )}
        {view === 'legal' && (
          <Suspense fallback={<ViewLoading />}>
            <LegalInfo onBack={closeLegal} clientProfile={clientProfile} vehicleState={vehicleState} ticketState={ticketState} initialAnchor={legalAnchor} />
          </Suspense>
        )}
        {view === 'gabinete' && (
          <Suspense fallback={<div className="p-8 text-center text-zinc-500">A carregar Gabinete…</div>}>
            <Gabinete tab={gabineteTab as any} onTabChange={setGabineteTab} onStartTour={(v) => setTourRequest({ view: v, nonce: Date.now() })} activeEmpresaId={currentEmpresaId} activeEmpresaNome={currentEmpresaId ? (getEmpresa(currentEmpresaId)?.nome || null) : null} onGoEmpresas={()=>setView('empresas')} onSelectEmpresa={(id) => {
              // A ficha do gabinete pode ter id ≠ da empresa: resolve pelo empresaId
              // e carrega o estado COMPLETO do cliente (perfil + simuladores) — sem
              // isto a sidebar e os simuladores ficavam com o cliente anterior.
              let empresaId = id;
              try {
                const gc = listClientesCache().find(c => c.id === id || c.empresaId === id);
                if (gc?.empresaId) empresaId = gc.empresaId;
              } catch {}
              if (!selectEmpresa(empresaId)) {
                setCurrentEmpresaId(id);
                setCurrentEmpresaIdState(id);
              }
            }} />
          </Suspense>
        )}
        {view === 'office-settings' && (
          <OfficeSettingsView
            office={officeSettings}
            onOfficeChange={setOfficeSettings}
            honorarios={honorariosConfig}
            onHonorariosChange={setHonorariosConfig}
          />
        )}
        {view === 'proposta' && (
          propostaEdit ? (
            <PropostaEditor
              deck={propostaEdit.deck}
              cliente={propostaEdit.cliente}
              autoAi={propostaEdit.autoAi}
              office={officeSettings}
              honorarios={honorariosConfig}
              onBack={() => setPropostaEdit(null)}
            />
          ) : (
            <PropostaView
              office={officeSettings}
              honorarios={honorariosConfig}
              onOpen={(deck, cliente, autoAi) => setPropostaEdit({ deck, cliente, autoAi })}
              onGoToOfficeSettings={() => setView('office-settings')}
            />
          )
        )}
      </PageTransition>
      {/* Folga no fim do scroll para a barra fixa "Guardar cliente" não tapar
          os últimos campos do formulário. */}
      {draftNewClient && <div aria-hidden style={{ height: 96 }} />}
    </Suspense>
    </ErrorBoundary>
    </main>
  );




  const CurrentLayout = LAYOUTS[0].component;

  return (
    <SimulacaoSaveProvider value={simSaveCtx}>
    <SimulatorPrintProvider value={{ view: printView, state: printState, profile: clientProfile, office: officeSettings }}>
    <div className="h-screen flex flex-col overflow-hidden">

      {/* Skip link for keyboard users */}
      <a href="#main-content" className="skip-link">Saltar para conteúdo principal</a>


      {/* ── SAF-T import result modal ── */}
      {saftModal?.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="saft-modal-title"
          className="fixed inset-0 z-[1000] flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label="Fechar diálogo"
            onClick={() => setSaftModal(null)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
          />
          <div className="relative bg-white rounded-[28px] shadow-2xl max-w-lg w-full overflow-hidden max-h-[85vh] flex flex-col">
            {/* Accent bar */}
            <div className="h-1.5 bg-gradient-to-r from-emerald-400 to-emerald-500 w-full" />
            <div className="p-8 flex flex-col gap-4 overflow-y-auto">
              {/* Header */}
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-emerald-50 border-2 border-emerald-100 flex items-center justify-center shrink-0">
                  <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" aria-hidden="true">
                    <path d="M5 12l5 5L20 7" stroke="#059669" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </div>
                <div>
                  <h2 id="saft-modal-title" className="text-[20px] font-[800] text-[#0F172A] leading-tight">
                    Dados importados do SAF-T
                  </h2>
                  <p className="text-[13px] text-[#64748B] font-[500]">
                    {saftModal.filled.length} campo{saftModal.filled.length !== 1 ? 's' : ''} preenchido{saftModal.filled.length !== 1 ? 's' : ''} automaticamente
                  </p>
                </div>
              </div>

              {/* Filled fields */}
              {saftModal.filled.length > 0 && (
                <div className="bg-emerald-50 border border-emerald-100 rounded-[12px] p-4">
                  <h3 className="text-[12px] font-[700] uppercase tracking-[0.5px] text-emerald-700 mb-2">✓ Preenchidos pelo SAF-T</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {saftModal.filled.map((f) => (
                      <span key={f} className="text-[11px] font-[600] bg-white text-emerald-700 px-2 py-1 rounded-[6px] border border-emerald-200">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty fields */}
              {saftModal.empty.length > 0 && (
                <div className="bg-slate-50 border border-slate-100 rounded-[12px] p-4">
                  <h3 className="text-[12px] font-[700] uppercase tracking-[0.5px] text-slate-500 mb-2">○ Não preenchidos (SAFT não continha estes dados)</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {saftModal.empty.map((f) => (
                      <span key={f} className="text-[11px] font-[500] bg-white text-slate-500 px-2 py-1 rounded-[6px] border border-slate-200">
                        {f}
                      </span>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-2 font-[500]">
                    Estes campos foram deixados em vazio. Preencha manualmente no Perfil do Cliente.
                  </p>
                </div>
              )}

              {/* Warnings */}
              {saftModal.warnings.length > 0 && (
                <div className="bg-amber-50 border border-amber-100 rounded-[12px] p-4">
                  <h3 className="text-[12px] font-[700] uppercase tracking-[0.5px] text-amber-700 mb-2">⚠ Avisos</h3>
                  <ul className="space-y-1">
                    {saftModal.warnings.map((w, i) => (
                      <li key={i} className="text-[12px] text-amber-800 font-[500]">{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Actions */}
              <div className="flex gap-3 w-full pt-2">
                <button
                  type="button"
                  onClick={() => setSaftModal(null)}
                  className="flex-1 py-3 rounded-[12px] text-[14px] font-[700] bg-[#F1F5F9] text-[#64748B] hover:bg-[#E2E8F0] transition-all"
                >
                  Fechar
                </button>
                <button
                  type="button"
                  onClick={() => { setSaftModal(null); setView('profile'); }}
                  className="flex-1 py-3 rounded-[12px] text-[14px] font-[700] bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.98] transition-all shadow-lg shadow-emerald-600/30"
                >
                  Ver Perfil
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Ver SAFT modal ── */}
      {showSaftViewer && saftData && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="saft-viewer-title"
          className="fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6"
        >
          <button
            type="button"
            aria-label="Fechar"
            onClick={() => setShowSaftViewer(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-sm cursor-default"
          />
          <div className="relative bg-white rounded-[24px] shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden">
            {/* Accent bar */}
            <div className="h-1.5 bg-gradient-to-r from-[var(--accent)] to-[#0B1D2D] w-full shrink-0" />

            {/* Header */}
            <div className="px-6 pt-5 pb-4 flex items-center justify-between shrink-0 border-b border-slate-100">
              <div>
                <h2 id="saft-viewer-title" className="text-[18px] font-[800] text-[#0F172A] leading-tight">
                  Dados extraídos do SAF-T
                </h2>
                <p className="text-[12px] text-[#64748B] font-[500] mt-0.5">
                  {saftData.details.length} campos · {Array.from(new Set(saftData.details.map(d => d.group))).length} secções
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSaftViewer(false)}
                aria-label="Fechar"
                className="w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
              >
                <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" aria-hidden="true">
                  <path d="M3 3l10 10M13 3L3 13" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
                </svg>
              </button>
            </div>

            {/* Scrollable content */}
            <div className="flex-1 overflow-y-auto px-6 py-4 flex flex-col gap-3">

              {/* Warnings */}
              {saftData.warnings.length > 0 && (
                <div className="bg-amber-50 border border-amber-100 rounded-[12px] p-4">
                  <h3 className="text-[11px] font-[700] uppercase tracking-[0.5px] text-amber-700 mb-2">Avisos</h3>
                  <ul className="space-y-1.5">
                    {saftData.warnings.map((w, i) => (
                      <li key={i} className="text-[12px] text-amber-800 font-[500] leading-snug">{w}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Grouped details — all SAF-T data */}
              {(() => {
                const groups: string[] = Array.from(new Set(saftData.details.map(d => d.group)));
                return groups.map(group => {
                  const items = saftData.details.filter(d => d.group === group);
                  return (
                    <div key={group}>
                    <SaftSection title={group} count={items.length}>
                      {items.map((d, i) => (
                        <div key={i} className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-3 py-1.5 border-b border-slate-50 last:border-0">
                          <span className="text-[11px] font-[600] text-[var(--accent)] sm:shrink-0 sm:w-[150px] leading-snug">{d.label}</span>
                          <span className="text-[12px] font-[500] text-[#0F172A] leading-snug break-words min-w-0">{d.value}</span>
                        </div>
                      ))}
                    </SaftSection>
                    </div>
                  );
                });
              })()}

              {/* Empty profile fields */}
              {saftData.empty.length > 0 && (
                <div className="bg-slate-50 border border-slate-100 rounded-[12px] p-4">
                  <h3 className="text-[11px] font-[700] uppercase tracking-[0.5px] text-slate-500 mb-2">
                    Campos do perfil não preenchidos pelo SAF-T
                  </h3>
                  <div className="flex flex-wrap gap-1.5">
                    {saftData.empty.map((f) => (
                      <span key={f} className="text-[11px] font-[500] bg-white text-slate-400 px-2 py-0.5 rounded-[6px] border border-slate-200">
                        {f}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-6 pb-5 pt-3 shrink-0 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowSaftViewer(false)}
                className="w-full py-3 rounded-[12px] text-[14px] font-[700] bg-[#F1F5F9] text-[#64748B] hover:bg-[#E2E8F0] transition-all"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Layout fills remaining height (skip link target lives on <main> inside) ── */}
      <div className="flex-1 overflow-hidden">
        <CurrentLayout
          view={view}
          setView={setView as (v: ViewType) => void}
          prevView={prevView}
          openLegal={openLegal}
          onSAFTUpload={handleSAFTUpload}
          onLogout={handleLogout}
          hasSaftData={saftData !== null}
          onOpenSaftViewer={() => setShowSaftViewer(true)}
          mode={mode}
          onBackToModeSelection={backToModeSelection}
          onSelectMode={selectMode}
          onOpenRelatorios={openRelatorios}
          activeClientName={currentEmpresaId ? (clientProfile.nomeCliente?.trim() || 'Cliente sem nome') : ''}
          currentEmpresaId={currentEmpresaId}
          onNavigateClient={navigateClient}
          gabTabsPermitidos={gabTabsPermitidos}
          gabineteTab={gabineteTab}
          onGabineteTab={setGabineteTab}
        >
          {content}
        </CurrentLayout>
      </div>

      {/* As simulações guardam-se automaticamente no histórico do cliente
          (~1,2s após editar). Sem botão manual — ver auto-save effect acima. */}

      {/* Aviso de nova versão (auto-atualização) — recarrega sozinho se não houver
          edições de documento por guardar; caso contrário mostra botão manual. */}
      {cloudSyncError && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[90] max-w-lg w-[calc(100%-2rem)] bg-red-600 text-white rounded-[12px] shadow-lg px-4 py-3 flex items-start gap-3">
          <span className="text-[16px] leading-none mt-0.5">⚠</span>
          <div className="text-[13px] font-[600] leading-snug">
            A sincronização com a cloud falhou — as alterações estão guardadas <u>só neste computador</u>.
            <div className="mt-1 text-[11px] font-[400] text-white/80 break-words">{cloudSyncError.slice(0, 180)}</div>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => { void import('./lib/gabinete').then((m) => m.flushOutbox()).catch(() => {}); }} className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-[700] text-white hover:bg-white/25">Tentar agora</button>
              <button type="button" onClick={() => { if (!confirm('Limpar a fila de sincronização? As alterações pendentes que ainda não chegaram ao servidor perdem-se.')) return; void import('./lib/sync').then((m) => m.clearOutbox()).catch(() => {}); setCloudSyncError(null); }} className="rounded-lg bg-white/15 px-2.5 py-1 text-[11px] font-[700] text-white hover:bg-white/25">Limpar fila</button>
            </div>
          </div>
          <button type="button" onClick={() => setCloudSyncError(null)} className="ml-auto text-white/80 hover:text-white text-[16px] leading-none" aria-label="Fechar aviso">×</button>
        </div>
      )}
      <UpdateNotification
        show={versionUpdate}
        hasUnsavedEdits={getHasUnsavedEdits()}
        onDismiss={() => setVersionUpdate(false)}
      />
      {/* Painel "O que mudou" — sempre em cada carregamento; só fecha no botão. */}
      <NovidadesModal
        open={novidadesAberto && isAuthenticated}
        onFechar={() => setNovidadesAberto(false)}
        onIrParaVista={(vista) => {
          if (vista in VIEW_TITLES) setView(vista as ViewType);
          setNovidadesAberto(false);
        }}
      />

      {/* Barra "Guardar cliente" — só no rascunho de cliente novo (modo Novo Cliente). */}
      {draftNewClient && (
        <div className="fixed bottom-0 right-0 left-0 md:left-64 z-[70] no-print border-t border-slate-200 bg-white/95 backdrop-blur-sm px-4 sm:px-6 py-3 flex flex-col-reverse sm:flex-row sm:items-center gap-3 shadow-[0_-8px_24px_-12px_rgba(15,23,42,0.25)]">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-[800] text-[#0F172A] leading-tight truncate">
              {clientProfile.nomeCliente?.trim() || 'Novo cliente'}
            </div>
            <div className="text-[11px] font-[600] text-[#64748B] leading-tight">
              {view === 'tax'
                ? 'Pré-visualização do enquadramento fiscal deste cliente · guarda para manter.'
                : 'Ainda não guardado · preenche e carrega em guardar para adicionar à lista.'}
            </div>
          </div>
          {/* Botões juntos numa linha também no mobile (antes empilhavam e a
              barra ficava com ~200px de altura, tapando meio ecrã). */}
          <div className="flex items-center gap-2 shrink-0 min-w-0">
            {/* Ver o simulador fiscal já preenchido com os dados deste cliente novo
                (sem ter de o guardar primeiro). Alterna com o regresso ao perfil. */}
            <button
              type="button"
              onClick={() => setView(view === 'tax' ? 'profile' : 'tax')}
              className="min-w-0 inline-flex items-center gap-1.5 px-3 py-2.5 rounded-[12px] text-[12.5px] sm:text-[14px] sm:px-4 font-[700] text-[var(--accent)] bg-[var(--accent)]/10 hover:bg-[var(--accent)]/15 active:scale-[0.98] transition-all"
            >
              {view === 'tax'
                ? <><ArrowLeft className="w-4 h-4 shrink-0" strokeWidth={2.5} /> <span className="truncate">Voltar ao perfil</span></>
                : <><Calculator className="w-4 h-4 shrink-0" strokeWidth={2.5} /> <span className="truncate">Ver enquadramento</span></>}
            </button>
            <button
              type="button"
              onClick={handleSaveNewClient}
              className="inline-flex items-center gap-1.5 px-3 sm:px-5 py-2.5 rounded-[12px] text-[12.5px] sm:text-[14px] font-[800] text-white active:scale-[0.98] transition-all whitespace-nowrap"
              style={{
                background: 'linear-gradient(135deg, var(--accent) 0%, var(--accent-strong) 100%)',
                boxShadow: '0 0 0 1px rgba(6,119,255,0.35), 0 8px 22px -8px rgba(6,119,255,0.6)',
              }}
            >
              <Save className="w-4 h-4 shrink-0" strokeWidth={2.5} /> Guardar cliente
            </button>
          </div>
        </div>
      )}
      {/* Input escondido acionado pelo AI Contabilista para importar SAF-T de cliente novo */}
      <input
        ref={botSaftInputRef}
        type="file"
        accept=".xml,text/xml,application/xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (botSaftTargetRef.current === 'empresa' && currentEmpresaId) handleEmpresaSAFT(f, currentEmpresaId);
            else handleNovaEmpresaFromSAFT(f);
          }
          e.target.value = '';
        }}
      />
      {/* Mini dock: bola 50% com estrelas — abre AI + Guia */}
      <style>{`.hidden-dock-triggers [aria-label="Abrir o AI Contabilista"], .hidden-dock-triggers [aria-label="Aprender esta página — guia"]{display:none !important}`}</style>
      <MiniDock lift={draftNewClient} showGuia={true} onAi={()=> (document.querySelector('[aria-label="Abrir o AI Contabilista"]') as HTMLButtonElement|null)?.click()} onGuia={()=> (document.querySelector('[aria-label="Aprender esta página — guia"]') as HTMLButtonElement|null)?.click()} />
      <div className="hidden-dock-triggers">
      <Suspense fallback={null}>
        <AIContabilista ref={botApiRef} bridge={botBridge} liftBottom={draftNewClient} view={view} viewTitle={VIEW_TITLES[view]} />
      </Suspense>
      {view !== 'gabinete' && (
        <GuiaSugestao view={view as ViewKey} lift={draftNewClient} onStart={(v) => setTourRequest({ view: v, nonce: Date.now() })} />
      )}
      </div>

      {/* Visitas guiadas — motor de tour (iniciadas pela sugestão da página ou pelo bot a pedido) */}
      <GuiaSistema
        view={view as ViewKey}
        iniciar={tourRequest}
        onEnd={(_v) => {
          // Pergunta suave (1×/sessão): se o guia falhou em algum sítio, há onde reportar.
          try {
            if (!sessionStorage.getItem('estudo360:ajuda:pos-guia')) {
              sessionStorage.setItem('estudo360:ajuda:pos-guia', '1');
              toast('O guia ajudou? Se algo não funcionou como esperado, pode reportar o problema no AI Contabilista.', 'info');
            }
          } catch { /* noop */ }
        }}
      />

      <CommandPalette
        aberto={paletteAberta}
        onFechar={() => setPaletteAberta(false)}
        role={gabRole}
        onAbrirEmpresa={(id, vista) => {
          if (selectEmpresa(id)) { if (vista) navigateClient(id, vista); }
        }}
        onAbrirGabinete={(tab) => { setView('gabinete'); setGabineteTab(tab); }}
        onMudarVista={(v) => setView(v as ViewType)}
      />

      <ToastHost />

      {/* Disclaimer legal — sempre visível enquanto logged in */}
      <div className="border-t border-slate-200 bg-slate-50/80 px-4 py-1.5 text-[10px] text-slate-500 text-center leading-tight flex-shrink-0">
        Cálculos indicativos — confirme com o seu TOC. 
        <span className="hidden sm:inline"> Base legal: CIRS/CIRC/CIVA OE 2026.</span>
      </div>
    </div>
    </SimulatorPrintProvider>
    </SimulacaoSaveProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <MotionProvider>
        <AppContent />
        {/* Vista escondida das sugestões recolhidas pelo bot (#ai-sugestoes) */}
        <SuggestionsAdmin />
      </MotionProvider>
    </ThemeProvider>
  );
}
