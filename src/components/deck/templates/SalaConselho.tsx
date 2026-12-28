import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, SplitTitle, bodySize, clienteDe, contactItems, cx, folio, itemsOf } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'Parecer',
  bullets: 'Em análise',
  stats: 'Indicadores',
  pricing: 'Investimento',
  timeline: 'Marcos',
  contact: 'Próximo passo',
};

/** 03 · Sala de Conselho — financeiro escuro premium. */
export function SalaConselho({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['sala-conselho'];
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
      <div className="dt-slide t-sc sc-cover deck-card" data-deck-template="sala-conselho" style={style}>
        <div className="sc-glow" aria-hidden />
        <div className="sc-grain" aria-hidden />
        <div className="sc-cover-top">
          <span className="sc-plate"><BrandLogo brand={brand} /></span>
          <span className="sc-mono">PROPOSTA CONFIDENCIAL · {data.toLocaleUpperCase('pt-PT')}</span>
        </div>
        <div className="sc-cover-hero">
          <h1 className="sc-cover-title"><SplitTitle title={card.title || 'Proposta de Serviços'} /></h1>
          {card.subtitle && <p className="sc-cover-sub">{card.subtitle}</p>}
        </div>
        <svg className="sc-cover-curve" viewBox="0 0 400 160" fill="none" aria-hidden preserveAspectRatio="none">
          <path d="M4 150 C 90 150, 120 108, 180 96 S 300 74, 396 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          <circle cx="396" cy="10" r="4" fill="currentColor" />
        </svg>
        <div className="sc-cover-rule" aria-hidden />
        <div className="sc-cover-bottom">
          <dl className="sc-meta-list">
            <div><dt>Para</dt><dd>{clienteDe(ctx)}</dd></div>
            <div><dt>Por</dt><dd>{brand.nome}</dd></div>
            <div><dt>Data</dt><dd>{card.body || data}</dd></div>
            <div><dt>Ref.</dt><dd>{ano}/{folio(total)}</dd></div>
          </dl>
          <span className="sc-cover-folio">{folio(1)} / {folio(total)}</span>
        </div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-sc sc-contact-slide deck-card" data-deck-template="sala-conselho" style={style}>
        <div className="sc-glow" aria-hidden />
        <div className="sc-shell">
          <aside className="sc-rail"><span className="sc-rail-label">Próximo passo</span><span className="sc-rail-num">{folio(num)}</span></aside>
          <div className="sc-main">
            <div className="sc-cta">
              {card.title && <h2 className="sc-cta-title"><SplitTitle title={card.title} /></h2>}
              {card.subtitle && <p className="sc-cta-sub">{card.subtitle}</p>}
              <span className="sc-btn">{brand.website || 'Responder a esta proposta'} <span aria-hidden>→</span></span>
              <div className="sc-cta-contacts">
                {cItems.map((it, i) => (
                  <div key={i}>
                    <span className="sc-mono sc-cta-label">{it.label}</span>
                    <span className="sc-cta-val">{it.value || '—'}</span>
                    {it.note && <span className="sc-cta-note">{it.note}</span>}
                  </div>
                ))}
              </div>
              {card.body && <p className="sc-cta-body">{card.body}</p>}
            </div>
            <footer className="sc-foot">
              <span className="sc-foot-plate"><BrandLogo brand={brand} /></span>
              <span>Confidencial · {brand.nome} · {clienteDe(ctx)}</span>
              <span className="sc-foot-folio">{num} / {total}</span>
            </footer>
          </div>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="sc-parecer">
        {card.body && <p className={cx('sc-body', `sc-body-${bodySize(card)}`)}>{card.body}</p>}
        {items.length > 0 && (
          <div className="sc-list">
            {items.slice(0, 6).map((it, i) => (
              <div className="sc-list-row" key={i}>
                <span className="sc-mono sc-list-num">{folio(i + 1)}</span>
                <span className="sc-list-label">{it.label}</span>
                <span className="sc-list-val">{it.value || it.note || ''}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <>
        <div className="sc-cards" data-n={items.length}>
          {items.map((it, i) => (
            <div className="sc-card" key={i}>
              <div className="sc-card-top">
                <span className="sc-mono sc-card-num">{folio(i + 1)}</span>
                {it.value && <span className="sc-card-val">{it.value}</span>}
              </div>
              <div className="sc-card-label">{it.label}</div>
              {it.note && <div className="sc-card-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('sc-body sc-after', `sc-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  } else if (kind === 'stats') {
    content = (
      <div className="sc-kpis" data-n={Math.min(items.length, 4)}>
        {items.slice(0, 4).map((it, i) => (
          <div className="sc-kpi" key={i}>
            <span className="sc-mono sc-kpi-label">{it.label}</span>
            <div className={cx('sc-kpi-val', i === 0 && 'is-key')}>{it.value || '—'}</div>
            {it.note && <span className="sc-kpi-pill">{it.note}</span>}
          </div>
        ))}
        {card.body && <p className={cx('sc-body sc-kpi-body', `sc-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="sc-pricing">
        <div className="sc-price-rows" data-n={items.length}>
          {items.map((it, i) => (
            <div className="sc-price-row" key={i}>
              <div>
                <span className="sc-price-label">{it.label}</span>
                {it.note && <span className="sc-price-note">{it.note}</span>}
              </div>
              <span className="sc-price-val">{it.value || '—'}</span>
            </div>
          ))}
        </div>
        {card.subtitle && (
          <div className="sc-total">
            <span className="sc-mono sc-total-label">Total mensal</span>
            <span className="sc-total-val">{card.subtitle}</span>
          </div>
        )}
        {card.body && <p className={cx('sc-body sc-notes', `sc-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <>
        <div className="sc-track" data-n={items.length}>
          <div className="sc-track-line" aria-hidden />
          {items.map((it, i) => (
            <div className="sc-milestone" key={i}>
              <span className="sc-dot" aria-hidden />
              {it.label && <span className="sc-mono sc-ms-label">{it.label}</span>}
              {it.value && <div className="sc-ms-val">{it.value}</div>}
              {it.note && <div className="sc-ms-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('sc-body sc-after', `sc-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  }

  return (
    <div className={cx('dt-slide t-sc deck-card', `sc-${kind}`)} data-deck-template="sala-conselho" style={style}>
      <div className="sc-glow" aria-hidden />
      <div className="sc-grain" aria-hidden />
      <div className="sc-shell">
        <aside className="sc-rail">
          <span className="sc-rail-label">{KICKER[kind] || 'Proposta'}</span>
          <span className="sc-rail-num">{folio(num)}</span>
        </aside>
        <div className="sc-main">
          <header className="sc-head">
            {card.title && <h2 className="sc-h1"><SplitTitle title={card.title} /></h2>}
            {kind !== 'pricing' && card.subtitle && <p className="sc-sub">{card.subtitle}</p>}
          </header>
          <div className="sc-content">{content}</div>
          <footer className="sc-foot">
            <span className="sc-foot-plate"><BrandLogo brand={brand} /></span>
            <span>Confidencial · {brand.nome} · {clienteDe(ctx)}</span>
            <span className="sc-foot-folio">{num} / {total}</span>
          </footer>
        </div>
      </div>
    </div>
  );
}
