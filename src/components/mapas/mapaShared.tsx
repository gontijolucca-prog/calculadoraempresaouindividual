import React from 'react';
import { imprimirElemento } from '../../lib/printElement';
import { loadOfficeSettings } from '../../lib/officeSettings';
import { listObrigacoesCache, deleteObrigacao, type ObrigacaoTipo } from '../../lib/gabinete';
import { obterObrigacoesCelula, type CellKey } from '../../lib/mapaCelulas';

export function CampoFiltro({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-[0.8px] text-zinc-500">{label}</span>
      {children}
    </div>
  );
}

export const simboloStatus = (s: 'concluido'|'nao_concluido'|'sem_dados') => (s === 'concluido' ? '✓' : s === 'nao_concluido' ? '✕' : '—');

/**
 * Imprime só o mapa/quadro onde o botão vive.
 * O contentor da vista tem `data-print-scope`; o cartão do mapa tem
 * `data-print-map`. Assim o papel leva a tabela e não a app inteira.
 */

export function imprimirMapa(ev: React.MouseEvent<HTMLButtonElement>, titulo: string): void {
  const scope = ev.currentTarget.closest('[data-print-scope]');
  const alvo = (scope?.querySelector('[data-print-map]') as HTMLElement | null)
    ?? document.querySelector<HTMLElement>('[data-print-map]');
  imprimirElemento(alvo, titulo, { paisagem: true });
}

export function escritorioPdf() {
  const o = loadOfficeSettings();
  return { nome: o.nome, corPrimaria: o.corPrimaria, logoDataUrl: o.logoDataUrl };
}

/** Duplicados antigos da mesma célula: mantém só o que o clique atualiza. */

export async function limparDuplicadosCelula(
  key: CellKey, tipos: readonly ObrigacaoTipo[],
  legado: Map<string, string> | undefined, manterId: string,
): Promise<void> {
  // A lista da UI já vem sem duplicados (LWW na leitura); para limpar é preciso
  // ver os registos crus, senão o perdedor ficava escondido para sempre.
  const todos = listObrigacoesCache();
  const dups = obterObrigacoesCelula(todos, key, tipos, legado).filter(o => o.id !== manterId);
  for (const d of dups) {
    try { await deleteObrigacao(d.id); } catch {}
  }
}
