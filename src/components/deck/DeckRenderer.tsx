/**
 * Renderer único do deck — editor, PDF impresso e página pública.
 *
 * 7 modelos visuais (src/components/deck/templates/*) escolhidos por
 * `template`; propostas antigas sem `template` caem no mapeamento pelo `tema`.
 * Cada slide tem 16:9 e usa `cqw` (1 cqw = 1% da largura), pelo que o mesmo
 * markup escala igual no editor, no telemóvel e em impressão.
 *
 * CSS: src/styles/deck-templates.css (importado em main.tsx — não aqui, para os
 * testes em Node renderizarem sem bundler).
 */
import React from 'react';
import type { DeckCard, DeckTheme } from '../../lib/deck/types';
import { resolveTemplateId, type DeckTemplateId } from '../../lib/deck/templates';
import type { DeckBrand, SlideCtx } from './templates/shared';
import { fmtDataCurta, fmtDataLonga, fmtValidade } from './templates/shared';
import { TemplateSlide } from './templates';

export type { DeckBrand };

interface ThemeColors {
  bg: string;
  fg: string;
  muted: string;
  soft: string;
  accent: string;
  onAccent: string;
}

/** Paleta legada (3 temas) — mantida para compatibilidade de imports. */
export function themeColors(tema: DeckTheme, brand: DeckBrand): ThemeColors {
  const accent = brand.corPrimaria || 'var(--accent)';
  if (tema === 'escuro') {
    return { bg: '#0B1220', fg: '#F8FAFC', muted: '#94A3B8', soft: 'rgba(255,255,255,0.06)', accent, onAccent: '#FFFFFF' };
  }
  if (tema === 'brand') {
    return { bg: accent, fg: '#FFFFFF', muted: 'rgba(255,255,255,0.78)', soft: 'rgba(255,255,255,0.14)', accent: '#FFFFFF', onAccent: accent };
  }
  return { bg: '#FFFFFF', fg: '#0F172A', muted: '#64748B', soft: '#F1F5F9', accent, onAccent: '#FFFFFF' };
}

export interface DeckCardViewProps {
  card: DeckCard;
  /** Tema antigo — só usado para resolver o template quando `template` falta. */
  tema?: DeckTheme;
  brand: DeckBrand;
  template?: DeckTemplateId;
  index?: number;
  total?: number;
  clienteNome?: string;
  /** Data longa (ex.: "28 de dezembro de 2026"). Default: hoje. */
  data?: string;
  /** Ano da proposta. Default: ano de hoje. */
  ano?: string;
  /** Validade (data curta). Default: hoje + 30 dias. */
  validade?: string;
}

function buildCtx(props: DeckCardViewProps, resolved: DeckTemplateId): SlideCtx {
  const now = Date.now();
  return {
    brand: props.brand,
    template: resolved,
    clienteNome: props.clienteNome,
    index: props.index ?? 0,
    total: props.total ?? 1,
    data: props.data ?? fmtDataLonga(now),
    ano: props.ano ?? String(new Date(now).getFullYear()),
    validade: props.validade ?? fmtDataCurta(now + 30 * 24 * 60 * 60 * 1000),
  };
}

export function DeckCardView(props: DeckCardViewProps) {
  const resolved = resolveTemplateId(props.template, props.tema);
  const ctx = buildCtx(props, resolved);
  return <TemplateSlide template={resolved} card={props.card} ctx={ctx} />;
}

export interface DeckCardsProps {
  cards: DeckCard[];
  tema?: DeckTheme;
  brand: DeckBrand;
  template?: DeckTemplateId;
  clienteNome?: string;
  className?: string;
  data?: string;
}

/** Todos os slides em sequência (editor, página pública). */
export function DeckCards({ cards, tema, brand, template, clienteNome, className = '', data }: DeckCardsProps) {
  const resolved = resolveTemplateId(template, tema);
  const now = Date.now();
  const ctxBase = {
    data: data ?? fmtDataLonga(now),
    ano: String(new Date(now).getFullYear()),
    validade: fmtValidade(now),
  };
  return (
    <div className={`deck-stack flex flex-col gap-5 ${className}`}>
      {cards.map((card, i) => (
        <div key={card.id} className="deck-slide-wrap">
          <DeckCardView
            card={card}
            tema={tema}
            brand={brand}
            template={resolved}
            index={i}
            total={cards.length}
            clienteNome={clienteNome}
            data={ctxBase.data}
            ano={ctxBase.ano}
            validade={ctxBase.validade}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * Raiz escondida no ecrã que a impressão mostra: um slide por página, sem
 * cortes. Usado pela página pública e pelo editor (botão "PDF do deck").
 */
export function DeckPrintRoot({ cards, tema, brand, template, clienteNome, data }: DeckCardsProps) {
  const resolved = resolveTemplateId(template, tema);
  const now = Date.now();
  const dataLonga = data ?? fmtDataLonga(now);
  const ano = String(new Date(now).getFullYear());
  const validade = fmtValidade(now);
  return (
    <div id="deck-print-root" style={{ display: 'none' }} aria-hidden="true">
      {cards.map((c, i) => (
        <div key={c.id} className="deck-page">
          <DeckCardView
            card={c}
            tema={tema}
            brand={brand}
            template={resolved}
            index={i}
            total={cards.length}
            clienteNome={clienteNome}
            data={dataLonga}
            ano={ano}
            validade={validade}
          />
        </div>
      ))}
    </div>
  );
}

/**
 * CSS de impressão: esconde a app, mostra só `#deck-print-root` e põe um slide
 * 16:9 por página (297 × 167,06 mm), com fundos/cores impressos e sem páginas
 * em branco. O `overflow: hidden` + altura exacta evita a folha extra por
 * arredondamento do Chromium.
 */
export function DeckPrintStyles() {
  return (
    <style>{`
      @media print {
        @page { size: 297mm 167.06mm; margin: 0; }
        html, body { background: #fff !important; }
        body { visibility: hidden !important; margin: 0 !important; padding: 0 !important; }
        #deck-print-root, #deck-print-root * { visibility: visible !important; }
        #deck-print-root {
          position: absolute; left: 0; top: 0; width: 297mm;
          display: block !important; margin: 0; padding: 0;
        }
        #deck-print-root .deck-page {
          width: 297mm; height: 167.06mm; margin: 0; padding: 0;
          overflow: hidden; position: relative;
          break-after: page; page-break-after: always;
          break-inside: avoid; page-break-inside: avoid;
        }
        #deck-print-root .deck-page:last-child { break-after: auto; page-break-after: auto; }
        #deck-print-root .deck-card {
          width: 100% !important; height: 100% !important;
          aspect-ratio: auto !important; max-width: none !important;
          border-radius: 0 !important; box-shadow: none !important;
        }
        #deck-print-root .deck-card *, .deck-print-exact * {
          -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important;
        }
        .no-print { display: none !important; }
        /* O contentor da página pública não pode ocupar 100vh em impressão:
           criava uma página em branco antes dos slides. */
        .deck-public-root { min-height: 0 !important; }
      }
    `}</style>
  );
}
