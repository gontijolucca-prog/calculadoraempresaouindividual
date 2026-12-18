/**
 * Definições do Escritório de Contabilidade.
 *
 * Estes dados pertencem ao licenciado (escritório que comprou a ferramenta),
 * não ao cliente. Aparecem como cabeçalho/rodapé em todas as propostas, simulações
 * e contratos exportados — branding.
 *
 * Persistência: localStorage (mesma chave-prefix das outras settings).
 * Migração futura: Firestore por utilizador autenticado.
 */

import { clearStorage, loadFromStorage, saveToStorage } from './storage';
import { getActiveGabineteId } from './gabinetes';

export type EntidadeOutorgante = 'individual' | 'sociedade';

export interface OfficeSettings {
  /** Tipo de entidade — contabilista a título individual ou sociedade de contabilidade. */
  tipo: EntidadeOutorgante;

  /** Nome do contabilista (PF) ou Firma/Denominação social (PJ). */
  nome: string;

  /** NIF (PF) ou NIPC (PJ). 9 dígitos. */
  nif: string;

  /** Cédula profissional do CC responsável (ou Diretor Técnico se PJ). */
  cedulaProfissional: string;

  /** Nome do contabilista certificado responsável (relevante apenas se tipo='sociedade'). */
  contabilistaResponsavel: string;

  /** Nº inscrição na Ordem dos Contabilistas Certificados (sociedade). */
  numeroInscricaoOCC: string;

  /** Representante legal (gerente/administrador) — sociedade. */
  representanteLegal: string;

  /** Morada profissional / sede. */
  morada: string;
  codigoPostal: string;
  localidade: string;

  telefone: string;
  email: string;
  website: string;

  /** IBAN para receber honorários (mostrado em propostas e na minuta). */
  iban: string;

  /** Foro escolhido para resolução de litígios (Cláusula Nona). */
  foroComarca: string;

  /** Logo do escritório em base64 data URL (PNG, JPG ou SVG). */
  logoDataUrl: string;

  /** Cor primária do branding (hex). Usada em PDFs e cabeçalhos. */
  corPrimaria: string;

  /** Ano de fundação do escritório (para a apresentação/onboarding). */
  anoFundacao?: number;

  /** História do escritório — 2-4 frases na sua voz. Usada na abertura da proposta. */
  historia?: string;
}

export const defaultOfficeSettings: OfficeSettings = {
  tipo: 'individual',
  nome: '',
  nif: '',
  cedulaProfissional: '',
  contabilistaResponsavel: '',
  numeroInscricaoOCC: '',
  representanteLegal: '',
  morada: '',
  codigoPostal: '',
  localidade: '',
  telefone: '',
  email: '',
  website: '',
  iban: '',
  foroComarca: 'Lisboa',
  logoDataUrl: '',
  corPrimaria: '#0677FF',
  anoFundacao: undefined,
  historia: '',
};

const LEGACY_KEY = 'officeSettings';

function activeGabineteId(): string | null {
  try { return getActiveGabineteId(); } catch { return null; }
}
function storageKey(): string { return `gabinete:officeSettings:${activeGabineteId() || ''}`; }

let logoSvgEmMigracao = false;
/** Logos SVG guardados no passado são invisíveis nos PDFs jsPDF (só aceita
 *  raster). Rasteriza uma vez (canvas) e regrava como PNG; HTML continua a
 *  mostrar o original até a migração concluir. Silencioso em Node/testes. */
function migrarLogoSvg(s: OfficeSettings): void {
  if (logoSvgEmMigracao || typeof document === 'undefined') return;
  if (!s.logoDataUrl?.includes('image/svg')) return;
  logoSvgEmMigracao = true;
  void (async () => {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('svg'));
        i.src = s.logoDataUrl;
      });
      const iw = img.naturalWidth || 1024;
      const ih = img.naturalHeight || 1024;
      const scale = Math.min(1, 1024 / Math.max(iw, ih));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(iw * scale));
      canvas.height = Math.max(1, Math.round(ih * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const png = canvas.toDataURL('image/png');
      if (png.startsWith('data:image/png')) saveOfficeSettings({ ...s, logoDataUrl: png });
    } catch { /* mantém o SVG tal como está */ }
  })();
}

export function loadOfficeSettings(): OfficeSettings {
  const gabineteId = activeGabineteId();
  let merged: OfficeSettings;
  if (!gabineteId) {
    const legado = loadFromStorage<OfficeSettings | null>(LEGACY_KEY, null);
    merged = { ...defaultOfficeSettings, ...(legado || {}) } as OfficeSettings;
  } else {
    const key = storageKey();
    let s = loadFromStorage<OfficeSettings | null>(key, null);
    if (!s) {
      const legado = loadFromStorage<OfficeSettings | null>(LEGACY_KEY, null);
      if (legado) {
        s = legado;
        saveToStorage(key, legado);
        clearStorage(LEGACY_KEY);
      }
    }
    // Merge defaults para campos novos quando o storage antigo não tem o campo
    merged = { ...defaultOfficeSettings, ...(s || {}) } as OfficeSettings;
  }
  migrarLogoSvg(merged);
  return merged;
}

export function saveOfficeSettings(s: OfficeSettings): void {
  if (!activeGabineteId()) {
    saveToStorage(LEGACY_KEY, s);
    return;
  }
  saveToStorage(storageKey(), s);
  clearStorage(LEGACY_KEY);
}

/** Verifica se as definições mínimas estão preenchidas para emitir propostas/contratos. */
export function officeSettingsAreComplete(s: OfficeSettings): boolean {
  const baseRequired = !!s.nome && !!s.nif && !!s.cedulaProfissional && !!s.morada;
  if (s.tipo === 'sociedade') {
    return baseRequired && !!s.numeroInscricaoOCC && !!s.representanteLegal && !!s.contabilistaResponsavel;
  }
  return baseRequired;
}
