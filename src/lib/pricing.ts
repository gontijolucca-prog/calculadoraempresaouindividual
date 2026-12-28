import type { ClientProfile } from '../ClientProfile';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';
import { getActiveGabineteId } from './gabinetes';
import { guardarSettingApi, lerBackend, obterSettingApi } from './dataClient';

const META_DOC = 'pricing';
const LEGACY_STORAGE_KEY = 'recofa_pricing';

export interface PricingConfig {
  // Contabilidade mensal base (€/mês)
  contabilidadeEni: number;
  contabilidadeLda: number;
  contabilidadeSA: number;

  // Salários (€ por funcionário/mês)
  salarioPorFuncionario: number;

  // IVA (€ por declaração)
  ivaDeclaracaoTrimestral: number;
  ivaDeclaracaoMensal: number;

  // Declarações anuais (€/ano)
  irsAnualEni: number;
  ircAnualLda: number;
  daiIES: number;

  // Viaturas (€ por viatura/mês)
  gestaoPorViatura: number;

  // Tickets de refeição (€/mês fixo)
  processamentoTickets: number;

  // Serviços pontuais (€, valor único)
  constituicaoEmpresa: number;
  registoEni: number;

  // Consultoria (€/hora)
  consultoriaHora: number;
}

export interface ClientEstimate {
  baseMonthly: number;
  salarios: number;
  iva: number;
  anuaisAmortizados: number;
  viaturas: number;
  tickets: number;
  totalMensal: number;
  totalAnual: number;
  entityLabel: string;
}

function storageKey(): string {
  let gabineteId = '';
  try { gabineteId = getActiveGabineteId() || ''; } catch { /* sessão ainda a arrancar */ }
  return `gabinete:pricing:${gabineteId}`;
}

export function defaultPricing(): PricingConfig {
  return {
    contabilidadeEni: 80,
    contabilidadeLda: 150,
    contabilidadeSA: 300,
    salarioPorFuncionario: 20,
    ivaDeclaracaoTrimestral: 30,
    ivaDeclaracaoMensal: 50,
    irsAnualEni: 150,
    ircAnualLda: 300,
    daiIES: 100,
    gestaoPorViatura: 25,
    processamentoTickets: 20,
    constituicaoEmpresa: 500,
    registoEni: 150,
    consultoriaHora: 75,
  };
}

export function loadPricing(): PricingConfig {
  try {
    if (!getActiveGabineteId()) {
      try {
        const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        return raw ? { ...defaultPricing(), ...(JSON.parse(raw) as Partial<PricingConfig>) } : defaultPricing();
      } catch {
        return defaultPricing();
      }
    }
    const scoped = loadFromStorage<PricingConfig | null>(storageKey(), null);
    if (scoped) return { ...defaultPricing(), ...scoped };
    try {
      const raw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        let legado: Partial<PricingConfig> = {};
        try {
          legado = JSON.parse(raw) as Partial<PricingConfig>;
        } catch {
          localStorage.removeItem(LEGACY_STORAGE_KEY);
          return defaultPricing();
        }
        const migrado = { ...defaultPricing(), ...legado };
        saveToStorage(storageKey(), migrado);
        localStorage.removeItem(LEGACY_STORAGE_KEY);
        return migrado;
      }
    } catch {}
    return defaultPricing();
  } catch {
    return defaultPricing();
  }
}

export function savePricing(p: PricingConfig): void {
  if (!getActiveGabineteId()) {
    try { localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(p)); } catch {}
    return;
  }
  saveToStorage(storageKey(), p);
  try { localStorage.removeItem(LEGACY_STORAGE_KEY); } catch {}
}

// ─── Cloud (gabinetes/{gid}/settings/pricing) ─────────────────────────────────
// Backend firestore: getDoc/setDoc em `gabinetes/{gid}/settings/pricing` (como
// antes). Backend d1: GET/PUT `/api/gabinetes/settings?gabinete=&chave=pricing`.

export interface PricingDeps {
  lerFirestore: (gabineteId: string) => Promise<Record<string, unknown> | null>;
  gravarFirestore: (gabineteId: string, p: PricingConfig) => Promise<void>;
}

async function lerPricingFirestorePadrao(gabineteId: string): Promise<Record<string, unknown> | null> {
  const snap = await getDoc(doc(db, 'gabinetes', gabineteId, 'settings', META_DOC));
  if (!snap.exists()) return null;
  return snap.data() as Record<string, unknown>;
}

async function gravarPricingFirestorePadrao(gabineteId: string, p: PricingConfig): Promise<void> {
  await setDoc(doc(db, 'gabinetes', gabineteId, 'settings', META_DOC), p, { merge: true });
}

function depsPricingPadrao(): PricingDeps {
  return {
    lerFirestore: lerPricingFirestorePadrao,
    gravarFirestore: gravarPricingFirestorePadrao,
  };
}

let pricingDeps: PricingDeps = depsPricingPadrao();

/** Substitui dependências Firestore (testes). `null` repõe as reais. */
export function configurarPricingDeps(parcial: Partial<PricingDeps> | null): void {
  pricingDeps = parcial ? { ...depsPricingPadrao(), ...parcial } : depsPricingPadrao();
}

async function pricingEmD1(gabineteId: string): Promise<boolean> {
  if (!gabineteId || gabineteId === 'shared') return false;
  return (await lerBackend(gabineteId)) === 'd1';
}

export async function loadPricingFromFirestore(): Promise<PricingConfig | null> {
  const gabineteId = getActiveGabineteId();
  if (!gabineteId) return null;
  try {
    if (await pricingEmD1(gabineteId)) {
      const resp = await obterSettingApi<Partial<PricingConfig> | null>(gabineteId, META_DOC);
      if (resp.valor && typeof resp.valor === 'object' && !Array.isArray(resp.valor)) {
        return { ...defaultPricing(), ...resp.valor } as PricingConfig;
      }
      return null;
    }
    const data = await pricingDeps.lerFirestore(gabineteId);
    if (data) return { ...defaultPricing(), ...data } as PricingConfig;
    return null;
  } catch {
    return null;
  }
}

export async function savePricingToFirestore(p: PricingConfig): Promise<boolean> {
  const gabineteId = getActiveGabineteId();
  if (!gabineteId) return false;
  try {
    if (await pricingEmD1(gabineteId)) {
      const r = await guardarSettingApi(gabineteId, META_DOC, p);
      return r.ok;
    }
    await pricingDeps.gravarFirestore(gabineteId, p);
    return true;
  } catch {
    return false;
  }
}

export function calcClientEstimate(
  p: PricingConfig,
  profile: ClientProfile,
  vehicleState?: { price: number },
  ticketState?: { ticketValue: number }
): ClientEstimate {
  const isEni = profile.tipoEntidade === 'eni';
  const isSA = profile.tipoEntidade === 'sa';

  let baseMonthly: number;
  let entityLabel: string;
  if (isEni) {
    baseMonthly = p.contabilidadeEni;
    entityLabel = 'ENI / Trabalhador Independente';
  } else if (isSA) {
    baseMonthly = p.contabilidadeSA;
    entityLabel = 'Sociedade Anónima (SA)';
  } else {
    baseMonthly = p.contabilidadeLda;
    const labels: Record<string, string> = {
      lda: 'Lda.',
      unipessoal: 'Unipessoal Lda.',
      socio_unico: 'Sócio Único',
    };
    entityLabel = labels[profile.tipoEntidade] ?? 'Empresa';
  }

  const salarios = profile.nrFuncionarios * p.salarioPorFuncionario;

  let iva = 0;
  if (profile.regimeIva === 'normal_trimestral' || profile.regimeIva === 'pequenos_retalhistas') {
    iva = p.ivaDeclaracaoTrimestral / 3;
  } else if (profile.regimeIva === 'normal_mensal') {
    iva = p.ivaDeclaracaoMensal;
  }

  const anuaisAmortizados = isEni
    ? p.irsAnualEni / 12
    : (p.ircAnualLda + p.daiIES) / 12;

  const hasVehicle = vehicleState && vehicleState.price > 0;
  const viaturas = hasVehicle ? p.gestaoPorViatura : 0;

  const hasTickets =
    profile.nrFuncionarios > 0 &&
    ((ticketState && ticketState.ticketValue > 0) || profile.valorTicket > 0);
  const tickets = hasTickets ? p.processamentoTickets : 0;

  const totalMensal = baseMonthly + salarios + iva + anuaisAmortizados + viaturas + tickets;

  return {
    baseMonthly,
    salarios,
    iva,
    anuaisAmortizados,
    viaturas,
    tickets,
    totalMensal,
    totalAnual: totalMensal * 12,
    entityLabel,
  };
}
