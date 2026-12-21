/**
 * Marca do escritório nos documentos.
 *
 * Regra: o canto/identificação dos documentos mostra o LOGO do escritório
 * quando existe; sem logo, mostra o NOME do escritório — nunca a marca
 * genérica "360"/"Estudo 360". Se as Definições do Escritório ainda não
 * tiverem nome, usa-se o nome do gabinete ativo (cache local da meta).
 */
import { nomeGabineteEmCache } from './gabinetes';

/** Nome visível do escritório em documentos (nunca "Estudo 360"). */
export function nomeMarcaDocumento(
  office?: { nome?: string | null } | null,
  fallback = 'Escritório',
): string {
  const nome = String(office?.nome || '').trim();
  if (nome) return nome;
  const gab = nomeGabineteEmCache();
  if (gab) return gab;
  return fallback;
}

/** Há marca própria (logo ou nome) configurada nas Definições do Escritório? */
export function temMarcaPropria(
  office?: { nome?: string | null; logoDataUrl?: string | null } | null,
): boolean {
  return !!(office?.logoDataUrl?.trim() || office?.nome?.trim());
}
