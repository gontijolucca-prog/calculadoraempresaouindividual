import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, SplitTitle, bodySize, clienteDe, contactItems, cx, folio, itemsOf } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'Contexto',
  bullets: 'Em síntese',
  stats: 'Números',
  pricing: 'Investimento',
  timeline: 'Plano',
  contact: 'Convite',
};

/** 01 · Primeira Página — editorial, tipo revista. */
export function PrimeiraPagina({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['primeira-pagina'];
  const t = deriveBrand(ctx.brand.corPrimaria, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
  const style = {
    '--brand': t.brand, '--brand-ink': t.brandInk, '--on-brand': t.onBrand, '--brand-soft': t.brandSoft,
  } as CSSProperties;
  const { brand, index, total, data, ano } = ctx;
  const num = index + 1;
  const items = itemsOf(card);
  const kind = card.kind;
  const bcl = `pp-body pp-body-${bodySize(card)}`;

  if (kind === 'cover') {
    return (
      <div className="dt-slide t-pp deck-card pp-cover" data-deck-template="primeira-pagina" style={style}>
        <div className="pp-grain" aria-hidden />
        <div className="pp-cover-top">
          <BrandLogo brand={brand} className="pp-logo" />
          <span className="pp-cover-meta">PROPOSTA Nº {ano}/{folio(total)} · {data.toLocaleUpperCase('pt-PT')}</span>
        </div>
        <div className="pp-cover-hero">
          <h1 className="pp-cover-title"><SplitTitle title={card.title || 'Proposta de Serviços'} /></h1>
          {card.subtitle && <p className="pp-cover-sub">{card.subtitle}</p>}
        </div>
        <div className="pp-cover-rule" />
        <div className="pp-cover-bottom">
          <div>
            <span className="pp-label">Para</span>
            <div className="pp-cover-para">{clienteDe(ctx)}</div>
          </div>
          <div>
            <span className="pp-label">Por</span>
            <div className="pp-cover-por">{brand.nome}</div>
          </div>
          <div className="pp-cover-ref">
            {card.body && <span className="pp-cover-body">{card.body}</span>}
            <span className="pp-cover-folio">{folio(1)} / {folio(total)}</span>
          </div>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="pp-section">
        <div className="pp-main">
          {card.title && <h2 className="pp-h1"><SplitTitle title={card.title} /></h2>}
          {card.body && <p className={cx(bcl, 'pp-drop')}>{card.body}</p>}
        </div>
        {items.length > 0 && (
          <aside className="pp-marg">
            {items.slice(0, 4).map((it, i) => (
              <div className="pp-marg-item" key={i}>
                <div className="pp-marg-val">{it.value || it.label}</div>
                {it.value && <div className="pp-marg-label">{it.label}</div>}
                {it.note && <div className="pp-marg-note">{it.note}</div>}
              </div>
            ))}
          </aside>
        )}
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <>
        <div className="pp-heading">
          {card.title && <h2 className="pp-h1"><SplitTitle title={card.title} /></h2>}
          {card.subtitle && <p className="pp-sub">{card.subtitle}</p>}
        </div>
        <div className="pp-list" data-n={items.length}>
          {items.map((it, i) => (
            <div className="pp-row" key={i}>
              <span className="pp-row-num">{folio(i + 1)}</span>
              <div className="pp-row-main">
                <div className="pp-row-label">{it.label}</div>
                {it.note && <div className="pp-row-note">{it.note}</div>}
              </div>
              {it.value && <div className="pp-row-val">{it.value}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx(bcl, 'pp-after')}>{card.body}</p>}
      </>
    );
  } else if (kind === 'stats') {
    content = (
      <>
        <div className="pp-heading">
          {card.title && <h2 className="pp-h1"><SplitTitle title={card.title} /></h2>}
          {card.subtitle && <p className="pp-sub">{card.subtitle}</p>}
        </div>
        <div className="pp-stats" data-n={Math.min(items.length, 4)}>
          {items.slice(0, 4).map((it, i) => (
            <div className="pp-stat" key={i}>
              <div className="pp-stat-val">{it.value || '—'}</div>
              <div className="pp-stat-label">{it.label}</div>
              {it.note && <div className="pp-stat-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx(bcl, 'pp-after')}>{card.body}</p>}
      </>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="pp-pricing">
        <div className="pp-pricing-main">
          <div className="pp-heading">
            {card.title && <h2 className="pp-h1"><SplitTitle title={card.title} /></h2>}
          </div>
          <div className="pp-price-rows" data-n={items.length}>
            <div className="pp-price-head"><span>Serviço</span><span>Mensal</span></div>
            {items.map((it, i) => (
              <div className="pp-price-row" key={i}>
                <div>
                  <span className="pp-price-label">{it.label}</span>
                  {it.note && <span className="pp-price-note">{it.note}</span>}
                </div>
                <span className="pp-price-val">{it.value || '—'}</span>
              </div>
            ))}
          </div>
          {card.subtitle && (
            <div className="pp-total">
              <span className="pp-total-label">Total</span>
              <span className="pp-total-val">{card.subtitle}</span>
            </div>
          )}
        </div>
        {card.body && <aside className={cx(bcl, 'pp-notes', 'pp-pricing-side')}>{card.body}</aside>}
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <>
        <div className="pp-heading">
          {card.title && <h2 className="pp-h1"><SplitTitle title={card.title} /></h2>}
          {card.subtitle && <p className="pp-sub">{card.subtitle}</p>}
        </div>
        <div className="pp-timeline" data-n={items.length}>
          {items.map((it, i) => (
            <div className="pp-tl-row" key={i}>
              <div className="pp-tl-num">{folio(i + 1)}</div>
              <div className="pp-tl-body">
                {it.label && <div className="pp-tl-label">{it.label}</div>}
                {it.value && <div className="pp-tl-val">{it.value}</div>}
                {it.note && <div className="pp-tl-note">{it.note}</div>}
              </div>
            </div>
          ))}
        </div>
        {card.body && <p className={cx(bcl, 'pp-after')}>{card.body}</p>}
      </>
    );
  } else {
    const cItems = contactItems(card, brand);
    content = (
      <div className="pp-contact">
        <div className="pp-contact-left">
          {card.title && <h2 className="pp-contact-title"><SplitTitle title={card.title} /></h2>}
          {card.subtitle && <p className="pp-contact-sub">{card.subtitle}</p>}
          <span className="pp-btn">Responder a esta proposta <span aria-hidden>→</span></span>
          <div className="pp-sign">{brand.nome} · {data}</div>
        </div>
        <div className="pp-contact-right">
          {cItems.map((it, i) => (
            <div className="pp-contact-item" key={i}>
              <span className="pp-label">{it.label}</span>
              <span className="pp-contact-val">{it.value || it.note || '—'}</span>
              {it.value && it.note && <span className="pp-contact-note">{it.note}</span>}
            </div>
          ))}
          {!cItems.length && card.body && <p className={bcl}>{card.body}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className={cx('dt-slide t-pp deck-card', `pp-${kind}`)} data-deck-template="primeira-pagina" style={style}>
      <div className="pp-grain" aria-hidden />
      <div className="pp-shell">
        <header className="pp-head">
          <span className="pp-kicker">{KICKER[kind] || 'Proposta'}</span>
          <span className="pp-head-num">{folio(num)}</span>
        </header>
        <div className="pp-content">{content}</div>
        <footer className="pp-foot">
          <span>{brand.nome} · Proposta para {clienteDe(ctx)}</span>
          <span>página {num} de {total}</span>
        </footer>
      </div>
    </div>
  );
}
