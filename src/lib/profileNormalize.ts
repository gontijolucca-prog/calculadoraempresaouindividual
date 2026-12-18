/**
 * Normalização e carregamento do perfil do cliente, com fusão da ficha legada.
 * Extraído do App — fonte única para arranque da app (antes duplicado à mão).
 */
import { defaultProfile } from './profileDefaults';
import type { ClientProfile } from '../ClientProfile';
import { loadFromStorage, saveToStorage } from './storage';

type ClientProfileType = ClientProfile;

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

export function loadProfileWithFichaMerge(): ClientProfileType {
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
