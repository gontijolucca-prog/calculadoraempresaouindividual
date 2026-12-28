/**
 * Helpers partilhados pelos 7 templates visuais (sem CSS importado aqui para os
 * testes em Node conseguirem renderizar os componentes sem bundler).
 */
import React from 'react';
import type { DeckCard, DeckItem } from '../../../lib/deck/types';
import type { DeckTemplateId } from '../../../lib/deck/templates';

export interface DeckBrand {
  nome: string;
  corPrimaria: string;
  logoDataUrl?: string;
  email?: string;
  telefone?: string;
  website?: string;
  localidade?: string;
}

export interface SlideCtx {
  brand: DeckBrand;
  template: DeckTemplateId;
  clienteNome?: string;
  index: number;
  total: number;
  /** Data longa em pt-PT, ex.: "28 de dezembro de 2026". */
  data: string;
  ano: string;
  /** Data de validade da proposta (data + PRAZO_PROPOSTA_DIAS). */
  validade: string;
}

export interface TemplateProps {
  card: DeckCard;
  ctx: SlideCtx;
}

export function cx(...parts: (string | false | undefined | null)[]): string {
  return parts.filter(Boolean).join(' ');
}

export function fmtDataLonga(now = Date.now()): string {
  return new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(now));
}

export function fmtDataCurta(now = Date.now()): string {
  return new Intl.DateTimeFormat('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(now));
}

export function fmtValidade(now = Date.now(), dias = 30): string {
  return fmtDataCurta(now + dias * 24 * 60 * 60 * 1000);
}

export function itemsOf(card: DeckCard, max = 8): DeckItem[] {
  return (card.items ?? []).filter((i) => i && (i.label || i.value || i.note)).slice(0, max);
}

/** Comprimento do corpo → classes para baixar um degrau a escala sem cortar. */
export function bodySize(card: DeckCard): 'sm' | 'md' | 'lg' {
  const n = (card.body ?? '').length;
  if (n > 480) return 'lg';
  if (n > 260) return 'md';
  return 'sm';
}

export function splitLastWord(title: string): { head: string; last: string } {
  const words = (title || '').trim().split(/\s+/).filter(Boolean);
  if (words.length <= 1) return { head: '', last: words[0] || '' };
  return { head: words.slice(0, -1).join(' '), last: words[words.length - 1] };
}

export function initials(name: string): string {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  return parts.slice(0, 2).map((w) => w[0]?.toUpperCase() || '').join('');
}

/** Número de página com dois dígitos. */
export function folio(n: number): string {
  return String(n).padStart(2, '0');
}

/** Itens de contacto: usa os do card; se vazios, cai nos contactos reais do escritório. */
export function contactItems(card: DeckCard, brand: DeckBrand): DeckItem[] {
  const own = itemsOf(card, 5);
  if (own.length) return own;
  const out: DeckItem[] = [];
  const contacto = [brand.email, brand.telefone].filter(Boolean).join(' · ');
  if (contacto) out.push({ label: 'Contacto', value: contacto });
  if (brand.website) out.push({ label: 'Website', value: brand.website });
  return out.length ? out : [{ label: 'Escritório', value: brand.nome }];
}

export function webHref(value?: string): string | undefined {
  const v = (value || '').trim();
  if (!v) return undefined;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  if (/^www\.|^[a-z0-9-]+\.[a-z]{2,}/i.test(v)) return `https://${v}`;
  return undefined;
}

/** Logótipo (proporção natural) ou wordmark com o nome do escritório. */
export function BrandLogo({ brand, className }: { brand: DeckBrand; className?: string }) {
  if (brand.logoDataUrl) {
    return <img className={cx('dt-logo', className)} src={brand.logoDataUrl} alt={`Logótipo ${brand.nome}`} />;
  }
  return <span className={cx('dt-wordmark', className)}>{brand.nome}</span>;
}

/** Nome do cliente (ou fallback neutro). */
export function clienteDe(ctx: SlideCtx): string {
  return (ctx.clienteNome || '').trim() || 'o cliente';
}

/** Título com a última palavra destacada (usado em vários modelos). */
export function SplitTitle({ title, className, accentClass }: { title: string; className?: string; accentClass?: string }) {
  const { head, last } = splitLastWord(title);
  if (!last) return null;
  return (
    <span className={className}>
      {head ? `${head} ` : ''}
      <em className={cx('dt-accent-word', accentClass)}>{last}</em>
    </span>
  );
}
