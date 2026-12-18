import React from 'react';
import { AlertTriangle, Calculator } from 'lucide-react';
import { getMissingFields } from '../lib/simRequired';
import type { SimView } from '../lib/simSummary';

interface Props {
  view: SimView;
  state: unknown;
  /** Compatibilidade (já não há botão Simular). */
  simulated?: boolean;
  onSimulate?: () => void;
}

export function RequiredMark() {
  return <span className="text-red-500 ml-1" aria-hidden="true">*</span>;
}

/** Estado em direto: sem botão "Simular" — só diz o que falta ou confirma
 *  que os resultados estão a atualizar automaticamente. */
export function SimGateBar({ view, state }: Props) {
  const missing = getMissingFields(view, state);
  if (missing.length === 0) {
    return (
      <p className="flex items-center gap-1.5 text-[11.5px] font-[700] text-emerald-700">
        <Calculator className="h-3.5 w-3.5 shrink-0" /> Resultados em direto — atualizam-se a cada alteração.
      </p>
    );
  }
  return (
    <div className="flex items-start gap-2 rounded-[10px] border border-amber-200 bg-amber-50 px-3 py-2.5 text-amber-900" role="status">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
      <div className="text-[12px] font-[600] leading-snug">
        Faltam dados obrigatórios: {missing.join(' · ')}.
        <span className="block text-[11px] font-[500] text-amber-800 mt-0.5">
          Preenche os campos assinalados com <span className="text-red-500">*</span> — o resultado aparece automaticamente.
        </span>
      </div>
    </div>
  );
}

/** Rede de segurança para os passos de resultado: se faltar um campo
 *  obrigatório (ex.: estado antigo importado), explica em vez de mostrar
 *  números inválidos. */
export function SimGatePlaceholder({ view, state }: { view: SimView; state: unknown; simulated?: boolean }) {
  const missing = getMissingFields(view, state);
  if (missing.length === 0) return null;
  return (
    <div className="flex items-start gap-2 rounded-[12px] border border-amber-200 bg-amber-50 p-4 text-amber-900" role="status">
      <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
      <div className="text-[13px] font-[600] leading-snug">
        Faltam dados obrigatórios: {missing.join(' · ')}.
        <span className="block mt-1 font-[500] text-amber-800">
          Completa os campos assinalados com <span className="text-red-500">*</span> para veres os resultados em direto.
        </span>
      </div>
    </div>
  );
}
