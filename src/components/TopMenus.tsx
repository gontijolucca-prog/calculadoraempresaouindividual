/**
 * Menus da barra de topo com dropdown em hover (desktop).
 * Inspirado em literaciafinanceira.pt: navegação horizontal, painel que abre
 * ao passar o rato, fecha com pequeno atraso e também funciona por teclado.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { cn } from '../lib/utils';

export interface TopMenuItem {
  label: string;
  desc?: string;
  Icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  current?: boolean;
  /** Cabeçalho de secção dentro do dropdown (não é clicável). */
  heading?: boolean;
}
export interface TopMenuGroup {
  id: string;
  label: string;
  items: TopMenuItem[];
  current?: boolean;
  /** Abre direto (sem dropdown). */
  onClick?: () => void;
  width?: string;
  /** Alinha o painel à direita do botão (menus junto ao bordo direito). */
  align?: 'left' | 'right';
  /** Destaque visual (contorno tracejado na cor de acento) para ação principal. */
  highlight?: boolean;
}

export default function TopMenus({ groups }: { groups: TopMenuGroup[] }) {
  const [aberto, setAberto] = useState<string | null>(null);
  const fecharTimer = useRef<number | null>(null);
  // Mede a posição real do botão e do viewport para o painel NUNCA sair do
  // ecrã (largura limitada, altura com scroll interno, acima se não couber
  // abaixo). Re-mede em resize/scroll (barra sticky pode deslocar-se).
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!aberto) return;
    const onMudanca = () => setTick((t) => t + 1);
    window.addEventListener('resize', onMudanca);
    window.addEventListener('scroll', onMudanca, true);
    return () => {
      window.removeEventListener('resize', onMudanca);
      window.removeEventListener('scroll', onMudanca, true);
    };
  }, [aberto]);

  const cancelarFecho = () => {
    if (fecharTimer.current) { window.clearTimeout(fecharTimer.current); fecharTimer.current = null; }
  };
  const abrir = (id: string) => { cancelarFecho(); setAberto(id); };
  const agendarFecho = () => {
    cancelarFecho();
    fecharTimer.current = window.setTimeout(() => setAberto(null), 180);
  };
  useEffect(() => () => cancelarFecho(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <nav aria-label="Menu principal" className="relative flex flex-wrap items-center gap-0.5">
      <button
        type="button"
        onClick={() => window.dispatchEvent(new CustomEvent('estudo360:open-search'))}
        title="Pesquisar (⌘K)"
        aria-label="Pesquisar em toda a aplicação"
        className="mr-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] font-semibold text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
      >
        <Search className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden lg:inline">Pesquisar</span>
        <kbd className="hidden rounded border border-slate-200 px-1 font-mono text-[9px] text-slate-400 lg:inline">⌘K</kbd>
      </button>
      {groups.map((g) => {
        const temFilhos = g.items.length > 0;
        const ativo = g.current || g.items.some((i) => i.current);
        const abertoAgora = aberto === g.id;
        // Posição responsiva do painel: absolute relativo a este grupo (o grupo
        // tem a altura do botão). Largura pedida limitada ao viewport; escolhe
        // abaixo ou acima conforme o espaço; maxHeight garante scroll interno.
        let painelStyle: React.CSSProperties | undefined;
        if (abertoAgora && temFilhos) {
          const host = groupRefs.current[g.id];
          const vr = host?.getBoundingClientRect();
          if (vr) {
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const pad = 8;
            const gap = 4;
            const wanted = Number((g.width || '').match(/\[(\d+)px\]/)?.[1] || 420);
            const w = Math.min(wanted, Math.max(160, vw - pad * 2));
            let leftV = g.align === 'right' ? vr.right - w : vr.left;
            leftV = Math.max(pad, Math.min(leftV, vw - w - pad));
            const spaceBelow = vh - vr.bottom - gap - pad;
            const spaceAbove = vr.top - gap - pad;
            const abaixo = spaceBelow >= 200 || spaceBelow >= spaceAbove;
            const maxH = Math.max(120, Math.min(abaixo ? spaceBelow : spaceAbove, vh - pad * 2));
            painelStyle = {
              position: 'absolute',
              left: Math.round(leftV - vr.left),
              width: Math.round(w),
              maxHeight: Math.round(maxH),
              ...(abaixo ? { top: `calc(100% + ${gap}px)` } : { bottom: `calc(100% + ${gap}px)` }),
            };
          }
        }
        return (
          <div
            key={g.id}
            ref={(el) => { groupRefs.current[g.id] = el; }}
            className="relative"
            onMouseEnter={() => { if (temFilhos) abrir(g.id); }}
            onMouseLeave={agendarFecho}
          >
            <button
              type="button"
              aria-haspopup={temFilhos ? 'menu' : undefined}
              aria-expanded={temFilhos ? abertoAgora : undefined}
              onClick={() => {
                if (!temFilhos) { g.onClick?.(); return; }
                setAberto(abertoAgora ? null : g.id);
              }}
              onFocus={() => { if (temFilhos) abrir(g.id); }}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-[700] transition-colors',
                g.highlight
                  ? `border-2 border-dashed border-[var(--accent)] font-[800] ${ativo ? 'bg-[#0F172A] text-white' : 'bg-[var(--accent)]/5 text-[var(--accent)] hover:bg-[var(--accent)]/10'}`
                  : ativo ? 'bg-[#0F172A] text-white' : 'text-slate-700 hover:bg-slate-100 hover:text-[#0F172A]',
              )}
            >
              {g.label}
              {temFilhos && <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', abertoAgora && 'rotate-180')} aria-hidden="true" />}
            </button>

            {temFilhos && abertoAgora && (
              <div
                role="menu"
                aria-label={g.label}
                onMouseEnter={cancelarFecho}
                onMouseLeave={agendarFecho}
                style={painelStyle}
                className="absolute z-50 max-w-[calc(100vw-16px)] overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_18px_50px_rgba(15,23,42,0.16)]"
              >
                <div className={cn('grid gap-1', g.items.length > 6 ? 'grid-cols-2' : 'grid-cols-1')}>
                  {g.items.map((item) => item.heading ? (
                    <div key={`h-${item.label}`} role="presentation" className="col-span-full px-3 pt-2 pb-1 text-[10px] font-[800] uppercase tracking-[1.2px] text-slate-400">
                      {item.label}
                    </div>
                  ) : (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      onClick={() => { setAberto(null); item.onClick(); }}
                      className={cn(
                        'flex items-start gap-2.5 rounded-xl px-3 py-2 text-left transition-colors',
                        item.current ? 'bg-[var(--accent)]/10' : 'hover:bg-slate-50',
                      )}
                    >
                      {item.Icon && (
                        <span className={cn('mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', item.current ? 'bg-[var(--accent)] text-white' : 'bg-slate-100 text-slate-600')}>
                          <item.Icon className="h-4 w-4" />
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className={cn('block truncate text-[13px] font-[700]', item.current ? 'text-[var(--accent)]' : 'text-[#0F172A]')}>{item.label}</span>
                        {item.desc && <span className="mt-0.5 block text-[11.5px] leading-snug text-slate-500">{item.desc}</span>}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
