import React from 'react';
import type { CSSProperties } from 'react';
import type { TemplateProps } from './shared';
import { BrandLogo, bodySize, clienteDe, contactItems, cx, folio, itemsOf } from './shared';
import { DECK_TEMPLATES } from '../../../lib/deck/templates';
import { deriveBrand, hueOf } from '../../../lib/deck/color';

const KICKER: Record<string, string> = {
  section: 'MEMÓRIA DESCRITIVA',
  bullets: 'ESPECIFICAÇÕES',
  stats: 'COTAS',
  pricing: 'MAPA DE MEDIÇÕES',
  timeline: 'DIAGRAMA DE FASES',
  contact: 'APROVAÇÃO',
};

function Crosses() {
  return (
    <>
      <span className="cp-cross cp-cross-tl" aria-hidden />
      <span className="cp-cross cp-cross-tr" aria-hidden />
      <span className="cp-cross cp-cross-bl" aria-hidden />
      <span className="cp-cross cp-cross-br" aria-hidden />
    </>
  );
}

/** 04 · Caderno de Projeto — blueprint técnico. */
export function CadernoProjeto({ card, ctx }: TemplateProps) {
  const def = DECK_TEMPLATES['caderno-projeto'];
  const t = deriveBrand(ctx.brand.corPrimaria, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
  const h = t.hue;
  const alerta = h !== null && h >= 5 && h <= 45 ? '#0B3B5E' : '#B93D1B';
  const style = {
    '--brand': t.brand, '--brand-ink': t.brandInk, '--on-brand': t.onBrand, '--brand-soft': t.brandSoft, '--alert': alerta,
  } as CSSProperties;
  const { brand, index, total, data, ano } = ctx;
  const num = index + 1;
  const items = itemsOf(card);
  const kind = card.kind;

  if (kind === 'cover') {
    return (
      <div className="dt-slide t-cp cp-cover deck-card" data-deck-template="caderno-projeto" style={style}>
        <Crosses />
        <div className="cp-cover-top">
          <span className="cp-mono">ESTUDO PRÉVIO · PROPOSTA DE SERVIÇOS</span>
          <span className="cp-plate"><BrandLogo brand={brand} /></span>
        </div>
        <div className="cp-cover-body">
          <h1 className="cp-cover-title">{card.title || 'Proposta de Serviços'}</h1>
          {card.subtitle && <p className="cp-cover-sub">{card.subtitle}</p>}
          <div className="cp-dim cp-dim-cover">
            <span className="cp-dim-tick" aria-hidden />
            <span className="cp-mono">PARA {clienteDe(ctx).toLocaleUpperCase('pt-PT')}</span>
            <span className="cp-dim-tick" aria-hidden />
          </div>
        </div>
        <div className="cp-stamp" aria-hidden>
          <span>VÁLIDO ATÉ</span>
          <strong>{ctx.validade}</strong>
        </div>
        <div className="cp-titleblock">
          <div><span>CLIENTE</span><b>{clienteDe(ctx)}</b></div>
          <div><span>DATA</span><b>{card.body || data}</b></div>
          <div><span>REF.</span><b>PROP-{ano}-{folio(total)}</b></div>
          <div><span>REVISÃO</span><b>A</b></div>
          <div><span>PÁGINAS</span><b>{total}</b></div>
          <div><span>ESCALA</span><b>1:1</b></div>
          <div><span>AUTOR</span><b>{brand.nome}</b></div>
          <div><span>PRANCHA</span><b>00</b></div>
        </div>
        <div className="cp-cover-foot cp-mono">DESENHO TÉCNICO · {brand.nome.toLocaleUpperCase('pt-PT')} · {ano}</div>
      </div>
    );
  }

  if (kind === 'contact') {
    const cItems = contactItems(card, brand);
    return (
      <div className="dt-slide t-cp cp-contact deck-card" data-deck-template="caderno-projeto" style={style}>
        <Crosses />
        <div className="cp-shell">
          <header className="cp-head">
            <div className="cp-head-meta"><span className="cp-mono">PRANCHA {folio(num)} · APROVAÇÃO</span><span className="cp-mono">REV. A</span></div>
            <h2 className="cp-h1">{card.title || 'Aprovação'}</h2>
            <div className="cp-double-rule" aria-hidden />
          </header>
          <div className="cp-approve">
            <div className="cp-approve-box">
              <span className="cp-mono">ACEITE DO CLIENTE</span>
              <div className="cp-approve-line" />
              <span className="cp-mono cp-approve-small">ASSINATURA / DATA</span>
              <span className="cp-mono cp-approve-small">VALIDADE DA PROPOSTA: {ctx.validade}</span>
            </div>
            <div className="cp-approve-cta">
              {card.subtitle && <p className="cp-approve-sub">{card.subtitle}</p>}
              {card.body && <p className="cp-approve-body">{card.body}</p>}
              <div className="cp-approve-contacts">
                {cItems.map((it, i) => (
                  <div key={i}>
                    <span className="cp-mono cp-approve-label">{it.label}</span>
                    <span className="cp-approve-val">{it.value || '—'}</span>
                    {it.note && <span className="cp-approve-note">{it.note}</span>}
                  </div>
                ))}
              </div>
              <span className="cp-btn">Iniciar projeto <span aria-hidden>→</span></span>
            </div>
          </div>
          <footer className="cp-foot">
            <span>ESC. 1:1 · REV. A · {brand.nome} · {clienteDe(ctx)} · {folio(num)}/{folio(total)}</span>
            <span className="cp-foot-plate"><BrandLogo brand={brand} /></span>
          </footer>
        </div>
      </div>
    );
  }

  let content: React.ReactNode = null;
  if (kind === 'section') {
    content = (
      <div className="cp-section">
        <div className="cp-card cp-section-main">
          {card.body && <p className={cx('cp-body', `cp-body-${bodySize(card)}`)}>{card.body}</p>}
        </div>
        <div className="cp-card cp-ficha">
          <div className="cp-ficha-head"><span className="cp-mono">FICHA TÉCNICA</span><span className="cp-mono">{folio(num)}</span></div>
          {card.subtitle && <div className="cp-ficha-row"><span className="cp-mono">OBJETO</span><b>{card.subtitle}</b></div>}
          {items.map((it, i) => (
            <div className="cp-ficha-row" key={i}>
              <span className="cp-mono">{it.label.toLocaleUpperCase('pt-PT')}</span>
              <b>{it.value || it.note || '—'}</b>
            </div>
          ))}
          {!items.length && !card.subtitle && (
            <div className="cp-ficha-row"><span className="cp-mono">DOCUMENTO</span><b>Proposta de serviços</b></div>
          )}
        </div>
      </div>
    );
  } else if (kind === 'bullets') {
    content = (
      <>
        <div className="cp-fichas" data-n={items.length}>
          {items.map((it, i) => (
            <div className="cp-ficha-card" key={i}>
              <div className="cp-ficha-card-top">
                <span className="cp-ficha-idx cp-mono">{folio(i + 1)}</span>
                {it.value && <span className="cp-ficha-val cp-mono">{it.value}</span>}
              </div>
              <div className="cp-ficha-label">{it.label}</div>
              {it.note && <div className="cp-ficha-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('cp-body cp-after', `cp-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  } else if (kind === 'stats') {
    content = (
      <>
        <div className="cp-cotas" data-n={Math.min(items.length, 4)}>
          {items.slice(0, 4).map((it, i) => (
            <div className="cp-cota" key={i}>
              <div className="cp-cota-val">{it.value || '—'}</div>
              <div className="cp-cota-line" aria-hidden><span /><span /></div>
              <div className="cp-cota-label cp-mono">{it.label}</div>
              {it.note && <div className="cp-cota-note">{it.note}</div>}
            </div>
          ))}
        </div>
        {card.body && <p className={cx('cp-body cp-after', `cp-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  } else if (kind === 'pricing') {
    content = (
      <div className="cp-pricing">
        <div className="cp-measure">
          <div className="cp-measure-row cp-measure-head">
            <span className="cp-mono">Nº</span>
            <span className="cp-mono">DESCRIÇÃO</span>
            <span className="cp-mono cp-right">MENSAL</span>
          </div>
          {items.map((it, i) => (
            <div className="cp-measure-row" key={i}>
              <span className="cp-mono cp-measure-idx">{folio(i + 1)}</span>
              <div>
                <span className="cp-measure-label">{it.label}</span>
                {it.note && <span className="cp-measure-note">{it.note}</span>}
              </div>
              <span className="cp-measure-val cp-mono">{it.value || '—'}</span>
            </div>
          ))}
          <div className="cp-total-box">
            <span className="cp-mono">TOTAL MENSAL</span>
            <span className="cp-total-val">{card.subtitle}</span>
          </div>
        </div>
        {card.body && <p className={cx('cp-body cp-notes', `cp-body-${bodySize(card)}`)}>{card.body}</p>}
      </div>
    );
  } else if (kind === 'timeline') {
    content = (
      <>
        <div className="cp-gantt" data-n={items.length}>
          {items.map((it, i) => {
            const pct = Math.round(((i + 1) / Math.max(items.length, 1)) * 100);
            return (
              <div className="cp-gantt-row" key={i}>
                <div className="cp-gantt-head">
                  <span className="cp-gantt-num cp-mono">{folio(i + 1)}</span>
                  <span className="cp-gantt-label">{it.label}</span>
                  {it.value && <span className="cp-gantt-val">{it.value}</span>}
                </div>
                <div className="cp-gantt-track" aria-hidden>
                  <span className="cp-gantt-bar" style={{ width: `${Math.max(18, pct)}%` }} />
                </div>
                {it.note && <div className="cp-gantt-note">{it.note}</div>}
              </div>
            );
          })}
        </div>
        {card.body && <p className={cx('cp-body cp-after', `cp-body-${bodySize(card)}`)}>{card.body}</p>}
      </>
    );
  }

  return (
    <div className={cx('dt-slide t-cp deck-card', `cp-${kind}`)} data-deck-template="caderno-projeto" style={style}>
      <Crosses />
      <div className="cp-shell">
        <header className="cp-head">
          <div className="cp-head-meta">
            <span className="cp-mono">PRANCHA {folio(num)} · {KICKER[kind] || 'PROPOSTA'}</span>
            <span className="cp-mono">{brand.nome}</span>
          </div>
          {card.title && <h2 className="cp-h1">{card.title}</h2>}
          <div className="cp-double-rule" aria-hidden />
        </header>
        <div className="cp-content">{content}</div>
        <footer className="cp-foot">
          <span>ESC. 1:1 · REV. A · {brand.nome} · {clienteDe(ctx)} · {folio(num)}/{folio(total)}</span>
          <span className="cp-foot-plate"><BrandLogo brand={brand} /></span>
        </footer>
      </div>
    </div>
  );
}
