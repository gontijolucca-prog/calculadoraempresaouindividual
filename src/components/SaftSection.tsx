import React from 'react';

// Secção colapsável do visualizador de dados SAF-T (movido do App).
export function SaftSection({ title, count, children }: { title: string; count: number; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(true);
  return (
    <div className="border border-slate-200 rounded-[10px] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between px-3 py-2.5 bg-slate-50 hover:bg-slate-100 transition-colors text-left gap-2"
      >
        <span className="text-[11px] font-[700] text-[#0F172A] uppercase tracking-[0.5px]">{title}</span>
        <span className="text-[10px] font-[600] text-slate-400 ml-auto mr-2">{count}</span>
        <svg viewBox="0 0 16 16" className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? '' : '-rotate-90'}`} fill="none">
          <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
      </button>
      {open && <div className="px-3 py-1">{children}</div>}
    </div>
  );
}
