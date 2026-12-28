import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, bodySize, clienteDe, contactItems, cx, folio, itemsOf } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'Quem somos',
  bullets: 'O que fazemos',
  stats: 'Números',
  pricing: 'Investimento',
  timeline: 'Roteiro',
  contact: 'Próximo passo',
};

function Aurora({ soft = false }: { soft?: boolean }) {
  return (
    <div className={cx('hz-aurora', soft && 'hz-aurora-soft')} aria-hidden>
      <span className="hz-blob hz-blob-a" />
      <span className="hz-blob hz-blob-b" />
      <span className="hz-blob hz-blob-c" />
    </div>
  );
}

/** 06 · Horizonte — glass/aurora sóbrio + bento. */
export function Horizonte({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES.horizonte;
  const t = deriveBrand(ctx.brand.corPrimaria, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
  const style = {
    '--brand': t.brand, '--brand-ink': t.brandInk, '--on-brand': t.onBrand, '--brand-soft': t.brandSoft,
  } as CSSProperties;
  const { brand, index, total, data, ano } = ctx;
  const num = index + 1;
  const items = itemsOf(card);
  const kind = card.kind;

  if (kind === 'cover') {
    return (
      <div className="dt-slide t-hz hz-cover deck-card" data-deck-template="horizonte" style={style}>
        <Aurora />
        <div className="hz-cover-top">
          <span className="hz-logo-pill"><BrandLogo brand={brand} /></span>
          <span className="hz-cover-date">{data}</span>
        </div>
        <div className="hz-cover-card">
          <span className="hz-pill">Proposta</span>
          <h1 className="hz-cover-title">{card.title || 'Proposta de Serviços'}</h1>
          {card.subtitle && <p className="hz-cover-sub">{card.subtitle}</p>}
          <div className="hz-cover-tags">
            <span className="hz-tag hz-tag-brand">Para {clienteDe(ctx)}</span>
            <span className="hz-tag">{card.body || data}</span>
          </div>
        </div>
        <div className="hz-cover-mini">
          <div><span>Validade</span><b>{ctx.validade}</b></div>
          <div><span>Referência</span><b>{ano}/{folio(total)}</b></div>
          <div><span>Páginas</span><b>{total}</b></div>
        </div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-hz hz-contact-slide deck-card" data-deck-template="horizonte" style={style}>
        <Aurora />
        <div className="hz-shell">
          <div className="hz-bento hz-bento-contact">
            <div className="hz-cell hz-cta">
              <span className="hz-pill">Próximo passo</span>
              <h2 className="hz-cta-title">{card.title || 'Próximo passo'}</h2>
              {card.subtitle && <p className="hz-cta-sub">{card.subtitle}</p>}
              <div className="hz-cta-actions">
                <span className="hz-btn">{brand.email || 'Responder a esta proposta'} <span aria-hidden>→</span></span>
                {brand.website && <span className="hz-btn-ghost">{brand.website}</span>}
              </div>
              <div className="hz-cta-contacts">
                {cItems.map((it, i) => (
                  <div key={i}>
                    <span className="hz-cta-label">{it.label}</span>
                    <span className="hz-cta-val">{it.value || '—'}</span>
                    {it.note && <span className="hz-cta-note">{it.note}</span>}
                  </div>
                ))}
              </div>
              {card.body && <p className="hz-cta-body">{card.body}</p>}
            </div>
          </div>
          <footer className="hz-foot">
            <span className="hz-foot-logo"><BrandLogo brand={brand} /></span>
            <span className="hz-foot-text">{brand.nome} · Proposta para {clienteDe(ctx)}</span>
            <span className="hz-foot-folio">{num} / {total}</span>
          </footer>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <>
        <div className="hz-cell hz-cell-8 hz-hero">
          <span className="hz-eyebrow">{KICKER.section}</span>
          {card.title && <h2 className="hz-h1">{card.title}</h2>}
          {card.body && <p className={cx('hz-body', `hz-body-${bodySize(card)}`)}>{card.body}</p>}
        </div>
        <div className="hz-cell hz-cell-4 hz-side">
          <div className="hz-side-num">{folio(num)}</div>
          {card.subtitle && <p className="hz-side-sub">{card.subtitle}</p>}
          {items.length > 0 ? (
            <div className="hz-side-list">
              {items.slice(0, 4).map((it, i) => (
                <div key={i}><b>{it.label}</b><span>{it.value || it.note}</span></div>
              ))}
            </div>
          ) : (
            <span className="hz-side-dot" aria-hidden />
          )}
        </div>
      </>
    );
  } else if (kind === 'bullets') {
    content = (
      <>
        <div className="hz-cell hz-cell-full hz-head-cell">
          <span className="hz-eyebrow">{KICKER.bullets}</span>
          {card.title && <h2 className="hz-h1 hz-h1-sm">{card.title}</h2>}
          {card.subtitle && <p className="hz-sub">{card.subtitle}</p>}
        </div>
        <div className={cx('hz-items', items.length > 6 && 'hz-items-4')}>
          {items.map((it, i) => (
            <div className="hz-cell hz-item" key={i}>
              <span className="hz-item-ico" aria-hidden>{folio(i + 1)}</span>
              <div className="hz-item-label">{it.label}</div>
              {it.note && <div className="hz-item-note">{it.note}</div>}
              {it.value && <div className="hz-item-val">{it.value}</div>}
            </div>
          ))}
        </div>
        {card.body && (
          <div className="hz-cell hz-cell-full hz-body-cell">
            <p className={cx('hz-body', `hz-body-${bodySize(card)}`)}>{card.body}</p>
          </div>
        )}
      </>
    );
  } else if (kind === 'stats') {
    content = (
      <>
        <div className="hz-cell hz-cell-full hz-head-cell">
          <span className="hz-eyebrow">{KICKER.stats}</span>
          {card.title && <h2 className="hz-h1 hz-h1-sm">{card.title}</h2>}
          {card.subtitle && <p className="hz-sub">{card.subtitle}</p>}
        </div>
        <div className="hz-metrics" data-n={Math.min(items.length, 4)}>
          {items.slice(0, 4).map((it, i) => (
            <div className="hz-cell hz-metric" key={i}>
              <div className="hz-metric-label">{it.label}</div>
              <div className="hz-metric-val">{it.value || '—'}</div>
              {it.note && <span className="hz-metric-pill">{it.note}</span>}
              <span className="hz-metric-bar" aria-hidden><i style={{ width: `${72 - i * 12}%` }} /></span>
            </div>
          ))}
        </div>
        {card.body && (
          <div className="hz-cell hz-cell-full hz-body-cell">
            <p className={cx('hz-body', `hz-body-${bodySize(card)}`)}>{card.body}</p>
          </div>
        )}
      </>
    );
  } else if (kind === 'pricing') {
    content = (
      <>
        <div className="hz-cell hz-cell-5 hz-price-lead">
          <span className="hz-eyebrow">{KICKER.pricing}</span>
          {card.title && <h2 className="hz-h1 hz-h1-sm">{card.title}</h2>}
          {card.subtitle && <div className="hz-total-pill">{card.subtitle}</div>}
          {card.body && <p className={cx('hz-body hz-price-body', `hz-body-${bodySize(card)}`)}>{card.body}</p>}
        </div>
        <div className="hz-cell hz-cell-7 hz-price-list" data-n={items.length}>
          {items.map((it, i) => (
            <div className="hz-price-row" key={i}>
              <div>
                <span className="hz-price-label">{it.label}</span>
                {it.note && <span className="hz-price-note">{it.note}</span>}
              </div>
              <span className="hz-price-val">{it.value || '—'}</span>
            </div>
          ))}
        </div>
      </>
    );
  } else if (kind === 'timeline') {
    content = (
      <>
        <div className="hz-cell hz-cell-full hz-head-cell">
          <span className="hz-eyebrow">{KICKER.timeline}</span>
          {card.title && <h2 className="hz-h1 hz-h1-sm">{card.title}</h2>}
          {card.subtitle && <p className="hz-sub">{card.subtitle}</p>}
        </div>
        <div className="hz-steps" data-n={items.length}>
          {items.map((it, i) => (
            <div className="hz-cell hz-step" key={i}>
              <span className="hz-step-idx">{folio(i + 1)}</span>
              {it.label && <div className="hz-step-label">{it.label}</div>}
              {it.value && <div className="hz-step-val">{it.value}</div>}
              {it.note && <div className="hz-step-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && (
          <div className="hz-cell hz-cell-full hz-body-cell">
            <p className={cx('hz-body', `hz-body-${bodySize(card)}`)}>{card.body}</p>
          </div>
        )}
      </>
    );
  }

  return (
    <div className={cx('dt-slide t-hz deck-card', `hz-${kind}`)} data-deck-template="horizonte" style={style}>
      <Aurora soft />
      <div className="hz-shell">
        <div className="hz-bento">{content}</div>
        <footer className="hz-foot">
          <span className="hz-foot-logo"><BrandLogo brand={brand} /></span>
          <span className="hz-foot-text">{brand.nome} · Proposta para {clienteDe(ctx)}</span>
          <span className="hz-foot-folio">{num} / {total}</span>
        </footer>
      </div>
    </div>
  );
}
