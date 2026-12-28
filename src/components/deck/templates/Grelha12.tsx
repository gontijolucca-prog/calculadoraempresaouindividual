import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, SplitTitle, bodySize, clienteDe, contactItems, cx, folio, itemsOf } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'ESCRITÓRIO',
  bullets: 'ÂMBITO',
  stats: 'NÚMEROS',
  pricing: 'INVESTIMENTO',
  timeline: 'PLANO',
  contact: 'CONTACTO',
};

/** 02 · Grelha 12 — suíço tipográfico. */
export function Grelha12({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['grelha-12'];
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
      <div className="dt-slide t-g12 g12-cover deck-card" data-deck-template="grelha-12" style={style}>
        <div className="g12-grid" aria-hidden />
        <div className="g12-signal-bar" aria-hidden />
        <div className="g12-cover-top">
          <span className="g12-mono">PROPOSTA DE SERVIÇOS · {ano}</span>
          <span className="g12-logo-plate"><BrandLogo brand={brand} /></span>
        </div>
        <h1 className="g12-cover-title"><SplitTitle title={card.title || 'Proposta de Serviços'} /></h1>
        {card.subtitle && <p className="g12-cover-sub">{card.subtitle}</p>}
        <div className="g12-ghost" aria-hidden>01</div>
        <div className="g12-cover-bottom">
          <span className="g12-cover-arrow" aria-hidden>→</span>
          <dl className="g12-meta-list">
            <div><dt>Para</dt><dd>{clienteDe(ctx)}</dd></div>
            <div><dt>Por</dt><dd>{brand.nome}</dd></div>
            <div><dt>Data</dt><dd>{card.body || data}</dd></div>
            <div><dt>Ref.</dt><dd>{ano}/{folio(total)}</dd></div>
          </dl>
        </div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-g12 g12-contact deck-card" data-deck-template="grelha-12" style={style}>
        <div className="g12-contact-signal">
          <div className="g12-contact-top">
            <span className="g12-mono">{folio(num)} — CONTACTO</span>
            <span className="g12-logo-plate"><BrandLogo brand={brand} /></span>
          </div>
          <h2 className="g12-contact-title"><SplitTitle title={card.title || 'Próximo passo'} /></h2>
          {card.subtitle && <p className="g12-contact-sub">{card.subtitle}</p>}
          <div className="g12-contact-cols">
            {cItems.map((it, i) => (
              <div key={i}>
                <span className="g12-mono g12-contact-label">{it.label}</span>
                <span className="g12-contact-val">{it.value || '—'}</span>
                {it.note && <span className="g12-contact-note">{it.note}</span>}
              </div>
            ))}
          </div>
          {card.body && <p className="g12-contact-body">{card.body}</p>}
          <div className="g12-contact-bottom">
            <span className="g12-contact-btn">Responder <span aria-hidden>→</span></span>
            <span className="g12-mono">{brand.nome} — {num} / {total}</span>
          </div>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="g12-section">
        <div className="g12-section-main">
          {card.body && <p className={cx('g12-body', `g12-body-${bodySize(card)}`)}>{card.body}</p>}
          {items.length > 0 && (
            <div className="g12-dict g12-dict-2">
              {items.map((it, i) => (
                <div className="g12-entry" key={i}>
                  <span className="g12-entry-num">{folio(i + 1)}</span>
                  <div>
                    <div className="g12-term">{it.label}</div>
                    {it.note && <div className="g12-def">{it.note}</div>}
                    {it.value && <div className="g12-entry-val">{it.value}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="g12-section-ghost" aria-hidden>{folio(num)}</div>
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <div className="g12-bullets">
        {items.map((it, i) => (
          <div className="g12-entry g12-entry-grid" key={i}>
            <span className="g12-entry-num">{folio(i + 1)}</span>
            <div>
              <div className="g12-term">{it.label}</div>
              {it.note && <div className="g12-def">{it.note}</div>}
            </div>
            <div className="g12-entry-val">{it.value || ''}</div>
          </div>
        ))}
        {card.body && <p className={cx('g12-body g12-after', `g12-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'stats') {
    content = (
      <div className="g12-stats" data-n={Math.min(items.length, 4)}>
        {items.slice(0, 4).map((it, i) => (
          <div className="g12-stat" key={i}>
            <span className="g12-mono g12-stat-idx">{folio(i + 1)}</span>
            <div className="g12-stat-val">{it.value || '—'}</div>
            <div className="g12-stat-label">{it.label}</div>
            {it.note && <div className="g12-def">{it.note}</div>}
          </div>
        ))}
        {card.body && <p className={cx('g12-body g12-stat-body', `g12-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="g12-pricing">
        <div className="g12-price-table">
          <div className="g12-price-row g12-price-head">
            <span className="g12-mono">Nº</span><span className="g12-mono">SERVIÇO</span><span className="g12-mono g12-right">MENSAL</span>
          </div>
          {items.map((it, i) => (
            <div className="g12-price-row" key={i}>
              <span className="g12-mono g12-price-idx">{folio(i + 1)}</span>
              <div>
                <span className="g12-price-label">{it.label}</span>
                {it.note && <span className="g12-def g12-price-note">{it.note}</span>}
              </div>
              <span className="g12-price-val">{it.value || '—'}</span>
            </div>
          ))}
          <div className="g12-total">
            <span className="g12-mono">TOTAL</span>
            <span className="g12-total-val">{card.subtitle}</span>
          </div>
        </div>
        {card.body && <p className={cx('g12-body g12-price-body', `g12-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <div className="g12-seq" data-n={items.length}>
        {items.map((it, i) => (
          <div className="g12-seq-col" key={i}>
            <span className="g12-seq-idx">{folio(i + 1)}</span>
            {it.label && <span className="g12-mono g12-seq-label">{it.label}</span>}
            {it.value && <div className="g12-seq-val">{it.value}</div>}
            {it.note && <div className="g12-def">{it.note}</div>}
          </div>
        ))}
        {card.body && <p className={cx('g12-body g12-seq-body', `g12-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  }

  return (
    <div className={cx('dt-slide t-g12 deck-card', `g12-${kind}`)} data-deck-template="grelha-12" style={style}>
      <div className="g12-grid g12-grid-soft" aria-hidden />
      <div className="g12-topline" aria-hidden />
      <div className="g12-shell">
        <header className="g12-head">
          <div className="g12-eyebrow"><span className="g12-mono">{folio(num)} — {KICKER[kind] || 'PROPOSTA'}</span></div>
          {card.title && <h2 className="g12-h1"><SplitTitle title={card.title} /></h2>}
        </header>
        <div className="g12-rule" aria-hidden />
        <div className="g12-content">{content}</div>
        <footer className="g12-foot">
          <span>{brand.nome} — Proposta para {clienteDe(ctx)}</span>
          <span>{num} / {total}</span>
        </footer>
      </div>
    </div>
  );
}
