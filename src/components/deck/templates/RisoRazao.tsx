import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, bodySize, clienteDe, contactItems, cx, folio, itemsOf, splitLastWord } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand, readableOn } from '../../../lib/deck/color';

function RrTitle({ title }: { title: string }) {
  const { head, last } = splitLastWord(title);
  return (
    <>
      {head ? `${head} ` : ''}
      <span className="rr-key">{last}</span>
    </>
  );
}

/** 07 · Riso & Razão — retro moderno risograph (duas tintas, grão, registo). */
export function RisoRazao({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['riso-razao'];
  const t = deriveBrand(ctx.brand.corPrimaria, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
  const h = t.hue;
  const inverter = h !== null && (h >= 300 || h <= 15);
  const ink1 = inverter ? '#1F49C8' : t.brand;
  const ink1Ink = inverter
    ? deriveBrand('#1F49C8', { fallback: '#1F49C8', surface: def.surface, mixWith: def.mixWith }).brandInk
    : t.brandInk;
  const ink2 = inverter ? t.brand : '#FF4F87';
  const ink2Text = readableOn(ink2, '#F3EBDD', '#17151A');
  const style = {
    '--ink1': ink1, '--ink1-ink': ink1Ink, '--ink2': ink2, '--ink2-text': ink2Text, '--brand': t.brand, '--brand-ink': ink1Ink,
  } as CSSProperties;
  const { brand, index, total, data, ano } = ctx;
  const num = index + 1;
  const items = itemsOf(card);
  const kind = card.kind;

  if (kind === 'cover') {
    return (
      <div className="dt-slide t-rr rr-cover deck-card" data-deck-template="riso-razao" style={style}>
        <div className="rr-grain" aria-hidden />
        <div className="rr-halftone" aria-hidden />
        <div className="rr-cover-top">
          <span className="rr-logo-tag"><BrandLogo brand={brand} /></span>
          <span className="rr-mono">PROPOSTA · {ano}</span>
        </div>
        <h1 className="rr-cover-title"><RrTitle title={card.title || 'Proposta de Serviços'} /></h1>
        {card.subtitle && <p className="rr-cover-sub">{card.subtitle}</p>}
        <div className="rr-stamp">PROPOSTA PARA {clienteDe(ctx).toLocaleUpperCase('pt-PT')}</div>
        <div className="rr-cover-bottom">
          <div className="rr-swatches">
            <span><i style={{ background: ink1 }} /><em>{ink1}</em></span>
            <span><i style={{ background: ink2 }} /><em>{ink2}</em></span>
            <span><i className="rr-overlap" /><em>sobreposição</em></span>
            <span><i style={{ background: '#17151A' }} /><em>#17151A</em></span>
          </div>
          <span className="rr-mono">EDIÇÃO ÚNICA · {(card.body || data).toLocaleUpperCase('pt-PT')}</span>
        </div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-rr rr-contact deck-card" data-deck-template="riso-razao" style={style}>
        <div className="rr-grain" aria-hidden />
        <div className="rr-shell">
          <div className="rr-coupon">
            <div className="rr-coupon-main">
              <span className="rr-mono rr-coupon-tag">CUPÃO · {folio(num)}/{folio(total)}</span>
              <h2 className="rr-coupon-title"><RrTitle title={card.title || 'Vamos a isto?'} /></h2>
              {card.subtitle && <p className="rr-coupon-sub">{card.subtitle}</p>}
              {card.body && <p className="rr-coupon-body">{card.body}</p>}
              <span className="rr-btn">Responder <span aria-hidden>→</span></span>
            </div>
            <div className="rr-coupon-side">
              {cItems.map((it, i) => (
                <div key={i}>
                  <span className="rr-mono rr-coupon-label">{it.label}</span>
                  <span className="rr-coupon-val">{it.value || '—'}</span>
                  {it.note && <span className="rr-coupon-note">{it.note}</span>}
                </div>
              ))}
              <span className="rr-mono rr-coupon-sign">{brand.nome}</span>
            </div>
          </div>
          <footer className="rr-foot">
            <span className="rr-mono">{brand.nome} · {clienteDe(ctx)} · {num}/{total}</span>
            <span className="rr-foot-swatch" aria-hidden><i /><i /><i /></span>
          </footer>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="rr-section">
        <div className="rr-block rr-section-main">
          {card.body && <p className={cx('rr-body', `rr-body-${bodySize(card)}`)}>{card.body}</p>}
          {items.length > 0 && (
            <div className="rr-section-list">
              {items.slice(0, 4).map((it, i) => (
                <div key={i}><b>{it.label}</b><span>{it.value || it.note}</span></div>
              ))}
            </div>
          )}
        </div>
        <div className="rr-section-side">
          <span className="rr-big-num">{folio(num)}</span>
          {card.subtitle && <span className="rr-mono rr-section-sub">{card.subtitle}</span>}
        </div>
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <>
        <div className="rr-zine" data-n={items.length}>
          {items.map((it, i) => (
            <div className="rr-zine-row" key={i}>
              <span className="rr-mono rr-zine-idx">{folio(i + 1)}</span>
              <div className="rr-zine-main">
                <div className="rr-zine-label">{it.label}</div>
                {it.note && <div className="rr-zine-note">{it.note}</div>}
              </div>
              {it.value && <span className="rr-mono rr-zine-val">{it.value}</span>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('rr-body rr-after', `rr-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  } else if (kind === 'stats') {
    content = (
      <>
        <div className="rr-stats" data-n={Math.min(items.length, 4)}>
          {items.slice(0, 4).map((it, i) => (
            <div className="rr-stat" key={i}>
              <div className="rr-stat-val">{it.value || '—'}</div>
              <div className="rr-mono rr-stat-label">{it.label}</div>
              {it.note && <div className="rr-stat-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('rr-body rr-after', `rr-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="rr-receipt-wrap">
        <div className="rr-receipt" data-n={items.length}>
          <div className="rr-receipt-head rr-mono"><span>RECIBO</span><span>MENSAL</span></div>
          {items.map((it, i) => (
            <div className="rr-receipt-row" key={i}>
              <div>
                <span className="rr-receipt-label">{it.label}</span>
                {it.note && <span className="rr-receipt-note">{it.note}</span>}
              </div>
              <span className="rr-mono rr-receipt-val">{it.value || '—'}</span>
            </div>
          ))}
          {card.subtitle && (
            <div className="rr-total">
              <span className="rr-total-label">TOTAL</span>
              <span className="rr-total-val">{card.subtitle}</span>
            </div>
          )}
        </div>
        {card.body && <p className={cx('rr-body rr-notes', `rr-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <>
        <div className="rr-ticket" data-n={items.length}>
          {items.map((it, i) => (
            <div className="rr-ticket-col" key={i}>
              <span className="rr-mono rr-ticket-idx">{folio(i + 1)}</span>
              {it.label && <div className="rr-mono rr-ticket-label">{it.label}</div>}
              {it.value && <div className="rr-ticket-val">{it.value}</div>}
              {it.note && <div className="rr-ticket-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('rr-body rr-after', `rr-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  }

  return (
    <div className={cx('dt-slide t-rr deck-card', `rr-${kind}`)} data-deck-template="riso-razao" style={style}>
      <div className="rr-grain" aria-hidden />
      <div className="rr-shell">
        <header className="rr-head">
          <span className="rr-sec-num">{folio(num)}</span>
          {card.title && <h2 className="rr-h1"><RrTitle title={card.title} /></h2>}
          {kind !== 'pricing' && card.subtitle && <span className="rr-kicker">{card.subtitle}</span>}
        </header>
        <div className="rr-content">{content}</div>
        <footer className="rr-foot">
          <span className="rr-mono">{brand.nome} · {clienteDe(ctx)} · {num}/{total}</span>
          <span className="rr-foot-swatch" aria-hidden><i /><i /><i /></span>
        </footer>
      </div>
    </div>
  );
}
