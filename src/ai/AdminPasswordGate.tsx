import React from 'react';
import { Lock, Loader2 } from 'lucide-react';
import { mensagemGate, type TipoGate } from './adminAuth';

interface Props {
  password: string;
  onChange: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  aEntrar: boolean;
  tipo: TipoGate | null;
  email?: string | null;
}

/** Ecrã de entrada por password da página de feedback (#ai-sugestoes). */
export default function AdminPasswordGate({ password, onChange, onSubmit, aEntrar, tipo, email }: Props) {
  const erro = tipo === 'password-errada' || tipo === 'sem-permissao' || tipo === 'link-invalido' || tipo === 'limite';
  return (
    <div className="flex-1 overflow-y-auto flex items-center justify-center px-4 py-10">
      <form onSubmit={onSubmit} className="w-full max-w-sm rounded-[18px] bg-white border border-slate-200 shadow-sm p-6">
        <span className="w-11 h-11 rounded-full bg-[var(--accent)]/10 text-[var(--accent)] flex items-center justify-center mb-3">
          <Lock className="w-5 h-5" strokeWidth={2.3} />
        </span>
        <h2 className="text-[18px] font-[800] text-[#0F172A] leading-tight">Área reservada</h2>
        <p className={`mt-1 text-[13px] font-[600] leading-relaxed ${erro ? 'text-red-700' : 'text-[#64748B]'}`} role={erro ? 'alert' : undefined}>
          {mensagemGate(tipo, email)}
        </p>
        <label htmlFor="ai-admin-password" className="block mt-4 mb-1 text-[12px] font-[800] text-[#334155]">
          Password
        </label>
        <input
          id="ai-admin-password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-[10px] border border-slate-300 bg-white px-3 py-2.5 text-[15px] font-[600] text-[#0F172A] outline-none focus:border-[var(--accent)]"
          placeholder="Password de acesso"
        />
        <button
          type="submit"
          disabled={aEntrar || !password}
          className="mt-4 w-full inline-flex items-center justify-center gap-2 rounded-[10px] bg-[#0B1D2D] text-white px-3.5 py-2.5 text-[13.5px] font-[800] hover:bg-[#12293f] disabled:opacity-50 transition-colors"
        >
          {aEntrar && <Loader2 className="w-4 h-4 animate-spin" />}
          {aEntrar ? 'A entrar…' : 'Entrar'}
        </button>
        <p className="mt-3 text-[11.5px] font-[500] text-[#94A3B8] leading-relaxed">
          A password fica guardada só neste dispositivo. Use «Sair» para a apagar.
        </p>
      </form>
    </div>
  );
}
