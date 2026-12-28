/**
 * Snapshot público da proposta (puro — testável sem Firestore).
 *
 * `template`/`finalidade` são campos novos e opcionais. As regras Firestore
 * antigas usam lista fechada de chaves e rejeitam-nos: `publishDeck` tenta o
 * payload completo e, se apanhar `permission-denied`, republica com
 * `legado: true` (sem os campos novos) para o link nunca deixar de funcionar.
 * Diff de regras necessário em docs/PROPOSTA-V2.md.
 */
import type { OfficeSettings } from '../officeSettings';
import type { DeckDoc, DeckTheme } from './types';
import type { DeckTemplateId } from './templates';
import { isTemplateId } from './templates';
import type { Finalidade } from './finalidades';
import { isFinalidade } from './finalidades';

export interface EscritorioPublico {
  nome: string;
  corPrimaria: string;
  logoDataUrl?: string;
  email?: string;
  telefone?: string;
  website?: string;
  morada?: string;
  codigoPostal?: string;
  localidade?: string;
}

export interface PublicDeck {
  slug: string;
  titulo: string;
  cards: DeckDoc['cards'];
  tema: DeckTheme;
  /** Modelo visual (novo). Ausente em snapshots antigos → fallback pelo tema. */
  template?: DeckTemplateId;
  finalidade?: Finalidade;
  clienteNome?: string;
  escritorio: EscritorioPublico;
  expiresAt: unknown;
  updatedAt: number;
}

export interface PublicDeckPayload extends PublicDeck {
  ownerUid: string;
}

export interface BuildPublicPayloadOpts {
  slug: string;
  expiresAt: unknown;
  ownerUid: string;
  /** true = omitir campos novos (regras antigas). */
  legado?: boolean;
  updatedAt?: number;
}

export function buildPublicPayload(deck: DeckDoc, office: OfficeSettings, opts: BuildPublicPayloadOpts): PublicDeckPayload {
  return {
    slug: opts.slug,
    titulo: deck.titulo,
    cards: deck.cards,
    tema: deck.tema,
    ...(!opts.legado && isTemplateId(deck.template) ? { template: deck.template } : {}),
    ...(!opts.legado && isFinalidade(deck.finalidade) ? { finalidade: deck.finalidade } : {}),
    ...(deck.clienteNome ? { clienteNome: deck.clienteNome } : {}),
    escritorio: {
      nome: office.nome || '',
      corPrimaria: office.corPrimaria || '#0677FF',
      ...(office.logoDataUrl ? { logoDataUrl: office.logoDataUrl } : {}),
      ...(office.email ? { email: office.email } : {}),
      ...(office.telefone ? { telefone: office.telefone } : {}),
      ...(office.website ? { website: office.website } : {}),
      ...(office.morada ? { morada: office.morada } : {}),
      ...(office.codigoPostal ? { codigoPostal: office.codigoPostal } : {}),
      ...(office.localidade ? { localidade: office.localidade } : {}),
    },
    expiresAt: opts.expiresAt,
    updatedAt: opts.updatedAt ?? Date.now(),
    ownerUid: opts.ownerUid,
  };
}
