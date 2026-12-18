import React from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Calculator } from 'lucide-react';
import { SimulatorPrintButton } from '../SimulatorPrint';
import type { SimView } from '../lib/simSummary';
import { getMissingFields } from '../lib/simRequired';

interface Props {
  title: string;
  subtitle?: string;
  view: SimView;
  state: unknown;
  /** Compatibilidade: os simuladores calculam em direto; já não há botão Simular. */
  simulated?: boolean;
  ready: boolean;
  onSimulate?: () => void;
  onBack?: () => void;
  inputs: React.ReactNode;
  results: React.ReactNode;
}

/**
 * Layout em direto dos simuladores (como Custos Diferidos):
 * o formulário está sempre visível e os resultados calculam-se e atualizam-se
 * a cada alteração, sem botão "Simular". Em ecrãs grandes ficam lado a lado
 * (resultados fixos com scroll próprio); em ecrãs pequenos ficam empilhados.
 * Enquanto faltarem campos obrigatórios, mostra exatamente o que falta.
 */
export function SimTwoStep({ title, subtitle, view, state, ready, inputs, results }: Props) {
  const missing = getMissingFields(view, state);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, ease: [0.32, 0.72, 0, 1] }}
      className="min-h-full bg-[#F5F7FA] py-6 px-4 sm:px-6"
    >
      <div className="max-w-[1280px] mx-auto">
        <header className="text-center mb-5">
          <h1 className="text-[28px] md:text-[32px] font-[800] tracking-tight text-[#0F172A]">{title}</h1>
          {subtitle && (
            <p className="text-[14px] font-[500] text-[#64748B] mt-1.5 max-w-[560px] mx-auto leading-relaxed">{subtitle}</p>
          )}
          <p className="text-[12px] font-[700] text-emerald-700 mt-2">
            Resultados em direto — atualizam-se automaticamente à medida que preenches.
          </p>
          <p className="text-[11px] font-[700] uppercase tracking-wide text-[#64748B] mt-2">
            Campos com <span className="text-red-500">*</span> são obrigatórios
          </p>
        </header>

        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,430px)_minmax(0,1fr)] xl:items-start">
          <section
            data-print="form"
            className="bg-white rounded-[24px] border border-[#E2E8F0] shadow-sm p-5 sm:p-7"
          >
            <div className="space-y-6">{inputs}</div>
            {!ready && missing.length > 0 && (
              <div className="mt-6 flex items-start gap-2 rounded-[12px] border border-amber-200 bg-amber-50 px-3 py-3 text-amber-900" role="status">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="text-[12px] font-[600] leading-snug">
                  Faltam dados obrigatórios: {missing.join(' · ')}.
                  <span className="block text-[11px] font-[500] text-amber-800 mt-0.5">
                    Preenche os campos assinalados com <span className="text-red-500">*</span> — o resultado aparece automaticamente.
                  </span>
                </div>
              </div>
            )}
          </section>

          <section aria-label={`Resultados em direto — ${title}`} className="min-w-0 xl:sticky xl:top-4 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="text-[18px] font-[800] tracking-tight text-[#0F172A]">Resultados em direto</h2>
              {ready && <SimulatorPrintButton />}
            </div>
            {ready ? (
              <div data-sim-results data-sim-title={title} className="space-y-5">
                {results}
              </div>
            ) : (
              <div className="rounded-[20px] border border-dashed border-[#CBD5E1] bg-white p-6 sm:p-8 text-center">
                <div className="inline-flex rounded-full border border-slate-200 bg-[#F8FAFC] p-3 mb-3">
                  <Calculator className="h-6 w-6 text-slate-400" />
                </div>
                <p className="text-[14px] font-[700] text-slate-700">
                  O resultado aparece aqui automaticamente.
                </p>
                <p className="mt-1 text-[12px] font-[500] text-slate-500">
                  Preenche os campos obrigatórios assinalados com <span className="text-red-500">*</span> e os números atualizam-se a cada alteração.
                </p>
                {missing.length > 0 && (
                  <p className="mt-3 text-[11.5px] font-[700] text-amber-700">Em falta: {missing.join(' · ')}</p>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </motion.div>
  );
}
