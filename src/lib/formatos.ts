/**
 * Formatação PT-PT partilhada pelos simuladores e relatórios PDF.
 * Percentagens com vírgula decimal e 1–2 casas: 0,07 → «7,0%».
 */
export function formatarPercentagem(fracao: number): string {
  const valor = (Number.isFinite(fracao) ? fracao : 0) * 100;
  return `${new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  }).format(valor)}%`;
}
