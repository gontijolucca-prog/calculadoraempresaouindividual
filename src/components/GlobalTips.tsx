import { useCallback, useEffect, useRef, useState } from 'react';
import { explainTipForText, explainDisabledFor, REQUIRED_TIP, GREYED_TIP } from '../lib/tipsDict';

/**
 * Explicações ao passar o rato / com o teclado, por todo o site.
 *
 * Sem tocar em cada componente: escuta hover e foco em delegação e resolve
 * a explicação por esta ordem —
 *   1. `data-tip` explícito no elemento (ou num ancestral próximo);
 *   2. elementos desativados/esbatidos (diz porque não dá para usar já);
 *   3. `title` já existente (mostrado no nosso cartão, sem o tooltip nativo
 *      duplicado — o title é retirado enquanto o cartão está aberto);
 *   4. dicionário de termos da app (lib/tipsDict) pelo texto/aria-label;
 *   5. campos com * (obrigatórios).
 *
 * O cartão é medido no DOM e encostado ao ecrã (nunca fora dele) — em ecrãs
 * pequenos encolhe para a largura útil e rola por dentro se for alto.
 * Elementos com o Tip "?" próprio são ignorados (data-tip-ignore): cada um
 * mostra a sua, sem duplicar.
 */

interface TipState {
  text: string;
  anchor: Element;
  x: number;
  y: number;
  w: number;
  visible: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(v, hi));
}

function collapsed(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function visibleText(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    const html = el as HTMLInputElement;
    const label = html.labels?.[0]?.textContent ?? '';
    const t = label || html.placeholder || '';
    const c = collapsed(t);
    return c.length <= 110 ? c : '';
  }
  const t = collapsed((el as HTMLElement).innerText ?? el.textContent ?? '');
  return t.length <= 110 ? t : '';
}

function labelText(el: Element): string {
  const aria = el.getAttribute('aria-label')?.trim() ?? '';
  if (aria) return aria;
  const v = visibleText(el);
  if (v) return v;
  const ph = (el as HTMLInputElement).placeholder;
  if (ph) return ph;
  return el.getAttribute('title')?.trim() ?? '';
}

function isDisabledEl(el: Element): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute('aria-disabled') === 'true';
}

function hasGreyClass(el: Element): boolean {
  const c = typeof el.className === 'string' ? el.className : '';
  // Só classes de opacidade SEM variante (ex.: `opacity-60`, não
  // `disabled:opacity-40` nem `group-hover:opacity-100`): um botão ativo com
  // `disabled:opacity-40` no className não é "esbatido" enquanto está ativo.
  const tokens = c.split(/\s+/);
  return tokens.includes('opacity-40') || tokens.includes('opacity-50') || tokens.includes('opacity-60');
}

function candidateAt(el: Element): { el: Element; text: string } | null {
  const tag = el.tagName.toLowerCase();
  const control =
    tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea' ||
    tag === 'label' || tag === 'th' || tag === 'td' || el.getAttribute('role') === 'button';
  const title = el.getAttribute('title')?.trim() ?? '';
  const aria = el.getAttribute('aria-label')?.trim() ?? '';
  const visible = visibleText(el);
  const label = labelText(el);
  const dict = explainTipForText(visible) ?? explainTipForText(aria) ?? explainTipForText(title);

  if (isDisabledEl(el)) {
    // Um controlo desativado explica PRIMEIRO porque não dá para usar agora
    // (ex.: "Ainda não dá para simular…"), não só o que faz quando ativo.
    const text = title.length > 8 ? title : explainDisabledFor(label);
    return { el, text };
  }
  if (title && (control || visible.length <= 110)) {
    return { el, text: dict ?? title };
  }
  if (dict && (control || visible.length <= 110)) {
    return { el, text: dict };
  }
  const effectiveLabel = visible || label;
  if (effectiveLabel.includes('*') && (tag === 'label' || control)) {
    return { el, text: REQUIRED_TIP };
  }
  if (hasGreyClass(el) && (control || visible.length <= 110)) {
    return { el, text: dict ?? GREYED_TIP };
  }
  if (!visible && aria && control) {
    return { el, text: aria };
  }
  return null;
}

function findExplanation(target: EventTarget | null): { el: Element; text: string } | null {
  if (!(target instanceof Element)) return null;
  if (target.closest('[data-tip-ignore], [data-global-tip-ignore], [role="tooltip"], #global-tip')) return null;

  const explicit = target.closest('[data-tip]');
  const explicitText = explicit?.getAttribute('data-tip')?.trim();
  if (explicit && explicitText) return { el: explicit, text: explicitText };

  let el: Element | null = target;
  for (let depth = 0; el && el !== document.body && depth < 8; depth++) {
    if (el.closest('[data-tip-ignore]')) return null;
    const found = candidateAt(el);
    if (found) return found;
    el = el.parentElement;
  }
  return null;
}

function place(anchorRect: DOMRect, vw: number, vh: number, w: number, h: number): { x: number; y: number } {
  const m = 8;
  const x = clamp(anchorRect.left + anchorRect.width / 2 - w / 2, m, vw - w - m);
  const abaixo = anchorRect.bottom + 10;
  const acima = anchorRect.top - h - 10;
  let y: number;
  if (abaixo + h <= vh - m) y = abaixo;
  else if (acima >= m) y = acima;
  else y = clamp(abaixo, m, vh - h - m);
  return { x, y };
}

export function GlobalTips() {
  const [tip, setTip] = useState<TipState | null>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<{ el: Element; text: string } | null>(null);
  const showTimer = useRef<number | undefined>(undefined);
  const savedTitle = useRef<{ el: Element; title: string } | null>(null);

  const restoreTitle = useCallback(() => {
    const saved = savedTitle.current;
    if (saved && saved.el.isConnected && !saved.el.hasAttribute('title')) {
      saved.el.setAttribute('title', saved.title);
    }
    savedTitle.current = null;
  }, []);

  const hide = useCallback(() => {
    window.clearTimeout(showTimer.current);
    restoreTitle();
    currentRef.current = null;
    setTip(null);
  }, [restoreTitle]);

  const show = useCallback((cand: { el: Element; text: string }) => {
    restoreTitle();
    if (cand.el.hasAttribute('title')) {
      savedTitle.current = { el: cand.el, title: cand.el.getAttribute('title') ?? '' };
      cand.el.removeAttribute('title');
    }
    const r = cand.el.getBoundingClientRect();
    const w = Math.min(300, window.innerWidth - 16);
    setTip({
      text: cand.text,
      anchor: cand.el,
      x: clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8),
      y: r.bottom + 10,
      w,
      visible: false,
    });
  }, [restoreTitle]);

  // Mede o cartão já renderizado e encosta-o ao ecrã com números reais.
  useEffect(() => {
    if (!tip || tip.visible) return;
    const card = tipRef.current;
    if (!card || !tip.anchor.isConnected) { hide(); return; }
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const r = tip.anchor.getBoundingClientRect();
    const p = place(r, window.innerWidth, window.innerHeight, w, h);
    setTip({ ...tip, x: p.x, y: p.y, w, visible: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tip?.text, tip?.anchor]);

  useEffect(() => {
    const onOver = (e: PointerEvent) => {
      const found = findExplanation(e.target);
      if (found && currentRef.current && found.el === currentRef.current.el) return;
      window.clearTimeout(showTimer.current);
      hide();
      if (!found) return;
      currentRef.current = found;
      showTimer.current = window.setTimeout(() => show(found), 220);
    };
    const onOut = (e: PointerEvent) => {
      const cur = currentRef.current;
      if (!cur) return;
      if (e.relatedTarget instanceof Node && cur.el.contains(e.relatedTarget)) return;
      hide();
    };
    const onFocusIn = (e: FocusEvent) => {
      const found = findExplanation(e.target);
      if (!found) return;
      currentRef.current = found;
      show(found);
    };
    const onFocusOut = (e: FocusEvent) => {
      const cur = currentRef.current;
      if (!cur) return;
      if (e.relatedTarget instanceof Node && cur.el.contains(e.relatedTarget)) return;
      hide();
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') hide(); };
    const onScrollOrResize = () => hide();
    // Clique/toque: fecha o cartão (sem isto podia ficar preso quando o
    // elemento desaparece ao navegar, sobretudo em telemóvel).
    const onDownOrClick = () => hide();

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDownOrClick, true);
    document.addEventListener('click', onDownOrClick, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDownOrClick, true);
      document.removeEventListener('click', onDownOrClick, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.clearTimeout(showTimer.current);
      restoreTitle();
    };
  }, [hide, show, restoreTitle]);

  // Tour guiado e o próprio Tip têm os seus cartões — nada de duplicar.
  if (!tip) return null;

  return (
    <div
      ref={tipRef}
      id="global-tip"
      role="tooltip"
      style={{
        position: 'fixed',
        left: tip.x,
        top: tip.y,
        width: tip.w,
        zIndex: 10000,
        visibility: tip.visible ? 'visible' : 'hidden',
        pointerEvents: 'none',
      }}
      className="max-h-[calc(100dvh-16px)] overflow-y-auto rounded-[10px] bg-[#0F172A] px-3 py-2.5 text-[12px] font-[500] leading-relaxed text-white shadow-2xl"
    >
      {tip.text}
    </div>
  );
}

export default GlobalTips;
