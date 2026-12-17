import React from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { imprimirElemento } from '../../lib/printElement';
import { loadOfficeSettings } from '../../lib/officeSettings';
import { listObrigacoesCache, aplicarObrigacoesLote, type ObrigacaoTipo } from '../../lib/gabinete';
import { obterObrigacoesCelula, type CellKey } from '../../lib/mapaCelulas';

export function CampoFiltro({ label, children, className = '' }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <span className="mb-0.5 block text-[10px] font-semibold uppercase tracking-[0.8px] text-zinc-500">{label}</span>
      {children}
    </div>
  );
}

export const simboloStatus = (s: 'concluido'|'nao_aplica'|'sem_dados') => (s === 'concluido' ? '✓' : s === 'nao_aplica' ? '⊘' : '—');

/**
 * Botão para recolher/expandir os filtros do mapa como dropdown.
 * `ativos` = nº de filtros preenchidos; aparece como selo mesmo recolhido.
 */
export function CabecalhoFiltros({ aberto, onToggle, ativos = 0 }: { aberto: boolean; onToggle: () => void; ativos?: number }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={aberto}
      className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-[12px] font-[700] text-zinc-700 transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
    >
      <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden />
      Filtros
      {ativos > 0 && (
        <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--accent)] px-1 py-px text-[10px] font-[800] leading-none text-white">
          {ativos}
        </span>
      )}
      <ChevronDown className={`h-3.5 w-3.5 transition-transform duration-200 ${aberto ? 'rotate-180' : ''}`} aria-hidden />
    </button>
  );
}

/**
 * Imprime só o mapa/quadro onde o botão vive.
 * O contentor da vista tem `data-print-scope`; o cartão do mapa tem
 * `data-print-map`. Assim o papel leva a tabela e não a app inteira.
 */

export function imprimirMapa(ev: React.MouseEvent<HTMLButtonElement>, titulo: string): void {
  const scope = ev.currentTarget.closest('[data-print-scope]');
  const alvo = (scope?.querySelector('[data-print-map]') as HTMLElement | null)
    ?? document.querySelector<HTMLElement>('[data-print-map]');
  imprimirElemento(alvo, titulo, { paisagem: true, cabecalhoEscritorio: true });
}

export function escritorioPdf() {
  const o = loadOfficeSettings();
  return { nome: o.nome, corPrimaria: o.corPrimaria, logoDataUrl: o.logoDataUrl };
}

/**
 * IDs dos duplicados antigos da mesma célula (todos menos `manterId`).
 * Só leitura — quem apaga é o lote de escrita do clique.
 */
export function idsDuplicadosCelula(
  key: CellKey, tipos: readonly ObrigacaoTipo[],
  legado: Map<string, string> | undefined, manterId: string,
): string[] {
  // A lista da UI já vem sem duplicados (LWW na leitura); para limpar é preciso
  // ver os registos crus, senão o perdedor ficava escondido para sempre.
  return obterObrigacoesCelula(listObrigacoesCache(), key, tipos, legado)
    .filter(o => o.id !== manterId)
    .map(o => o.id);
}

/** Duplicados antigos da mesma célula: mantém só o que o clique atualiza. */
export async function limparDuplicadosCelula(
  key: CellKey, tipos: readonly ObrigacaoTipo[],
  legado: Map<string, string> | undefined, manterId: string,
): Promise<void> {
  const dups = idsDuplicadosCelula(key, tipos, legado, manterId);
  if (dups.length) aplicarObrigacoesLote({ apagarIds: dups });
}
