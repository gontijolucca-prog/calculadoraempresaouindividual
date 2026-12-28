import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, bodySize, clienteDe, contactItems, cx, folio, itemsOf, splitLastWord } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'Quem somos',
  bullets: 'O que está incluído',
  stats: 'Em números',
  pricing: 'Investimento',
  timeline: 'Passo a passo',
  contact: 'Próximo passo',
};

function AmTitle({ title }: { title: string }) {
  const { head, last } = splitLastWord(title);
  return (
    <>
      {head ? `${head} ` : ''}
      <span className="am-key">
        {last}
        <svg className="am-underline" viewBox="0 0 200 12" preserveAspectRatio="none" aria-hidden>
          <path d="M3 8 C 42 2, 92 11, 197 4" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" />
        </svg>
      </span>
    </>
  );
}

/** 05 · À Mesa — humanista caloroso. */
export function AMesa({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['a-mesa'];
  const t = deriveBrand(ctx.brand.corPrimaria, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
  const h = t.hue;
  const secundaria = h !== null && h >= 60 && h <= 160 ? '#A8492F' : '#5C6847';
  const style = {
    '--brand': t.brand, '--brand-ink': t.brandInk, '--on-brand': t.onBrand, '--brand-soft': t.brandSoft, '--sec': secundaria,
  } as CSSProperties;
  const { brand, index, total, data } = ctx;
  const num = index + 1;
  const items = itemsOf(card);
  const kind = card.kind;
  const bcl = `am-body am-body-${bodySize(card)}`;

  if (kind === 'cover') {
    return (
      <div className="dt-slide t-am am-cover deck-card" data-deck-template="a-mesa" style={style}>
        <div className="am-blob am-blob-a" aria-hidden />
        <div className="am-cover-top">
          <span className="am-logo-card"><BrandLogo brand={brand} /></span>
        </div>
        <div className="am-cover-copy">
          <h1 className="am-cover-title"><AmTitle title={card.title || 'Proposta de Serviços'} /></h1>
          {card.subtitle && <p className="am-cover-sub">{card.subtitle}</p>}
        </div>
        <div className="am-arch">
          <span className="am-arch-label">Para</span>
          <div className="am-arch-name">{clienteDe(ctx)}</div>
          <div className="am-arch-date">{card.body || data}</div>
          <span className="am-arch-folio">{folio(1)} / {folio(total)}</span>
        </div>
        <div className="am-cover-by">Proposta preparada por <b>{brand.nome}</b></div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-am am-contact deck-card" data-deck-template="a-mesa" style={style}>
        <div className="am-blob am-blob-b" aria-hidden />
        <div className="am-contact-card">
          <span className="am-pill">Próximo passo</span>
          <h2 className="am-contact-title"><AmTitle title={card.title || 'Vamos começar?'} /></h2>
          {card.subtitle && <p className="am-contact-sub">{card.subtitle}</p>}
          <span className="am-btn">{brand.email || 'Responder a esta proposta'} <span className="am-btn-circle" aria-hidden>→</span></span>
          <div className="am-contact-grid">
            {cItems.map((it, i) => (
              <div key={i}>
                <span className="am-contact-label">{it.label}</span>
                <span className="am-contact-val">{it.value || '—'}</span>
                {it.note && <span className="am-contact-note">{it.note}</span>}
              </div>
            ))}
          </div>
          {card.body && <p className="am-contact-body">{card.body}</p>}
        </div>
        <footer className="am-foot am-foot-abs">
          <span className="am-foot-logo"><BrandLogo brand={brand} /></span>
          <span>Feito com cuidado em {brand.localidade || 'Portugal'}</span>
          <span className="am-page">{num}</span>
        </footer>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="am-card am-card-arch">
        {card.body && <p className={cx(bcl, 'am-section-body')}>{card.body}</p>}
        {items.length > 0 && (
          <div className="am-checks">
            {items.slice(0, 5).map((it, i) => (
              <div className="am-check" key={i}>
                <span className="am-check-mark" aria-hidden>✓</span>
                <div>
                  <b>{it.label}</b>
                  {(it.note || it.value) && <span>{it.value || it.note}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <div className="am-menu" data-n={items.length}>
        {items.map((it, i) => (
          <div className="am-menu-item" key={i}>
            <div className="am-menu-line">
              <span className="am-menu-label">{it.label}</span>
              <span className="am-menu-dots" aria-hidden />
              <span className="am-menu-val">{it.value || ''}</span>
            </div>
            {it.note && <div className="am-menu-note">{it.note}</div>}
          </div>
        ))}
        {card.body && <p className={cx(bcl, 'am-after')}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'stats') {
    content = (
      <>
        <div className="am-stats" data-n={Math.min(items.length, 4)}>
          {items.slice(0, 4).map((it, i) => (
            <div className="am-stat" key={i}>
              <div className="am-stat-val">{it.value || '—'}</div>
              <div className="am-stat-label">{it.label}</div>
              {it.note && <div className="am-stat-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx(bcl, 'am-after')}>{card.body}</p>}
      </>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="am-receipt-wrap">
        <div className="am-receipt" data-n={items.length}>
          {items.map((it, i) => (
            <div className="am-receipt-row" key={i}>
              <div>
                <span className="am-receipt-label">{it.label}</span>
                {it.note && <span className="am-receipt-note">{it.note}</span>}
              </div>
              <span className="am-receipt-val">{it.value || '—'}</span>
            </div>
          ))}
          {card.subtitle && (
            <div className="am-total">
              <span className="am-total-label">Total</span>
              <span className="am-total-val">{card.subtitle}</span>
            </div>
          )}
          {card.body && <p className={cx(bcl, 'am-receipt-body')}>{card.body}</p>}
        </div>
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <div className="am-steps-wrap">
        <div className="am-steps" data-n={items.length}>
          {items.map((it, i) => (
            <div className="am-step" key={i}>
              <span className="am-step-num">{folio(i + 1)}</span>
              {it.label && <div className="am-step-label">{it.label}</div>}
              {it.value && <div className="am-step-val">{it.value}</div>}
              {it.note && <div className="am-step-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx(bcl, 'am-after')}>{card.body}</p>}
      </div>
    );
  }

  return (
    <div className={cx('dt-slide t-am deck-card', `am-${kind}`)} data-deck-template="a-mesa" style={style}>
      <div className="am-blob am-blob-b" aria-hidden />
      <div className="am-shell">
        <header className="am-head">
          <span className="am-pill">{KICKER[kind] || 'Proposta'}</span>
          {card.title && <h2 className="am-h1"><AmTitle title={card.title} /></h2>}
          {kind !== 'pricing' && card.subtitle && <p className="am-sub">{card.subtitle}</p>}
        </header>
        <div className="am-content">{content}</div>
        <footer className="am-foot">
          <span className="am-foot-logo"><BrandLogo brand={brand} /></span>
          <span>Feito com cuidado em {brand.localidade || 'Portugal'}</span>
          <span className="am-page">{num}</span>
        </footer>
      </div>
    </div>
  );
}
