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

/**
 * Euros pt-PT com 2 casas e separador de milhares explícito também nos
 * valores de 4 dígitos («1 600,00 €», não «1600,00 €»): em pt-PT o
 * agrupamento é mínimo de 2 dígitos, por isso `useGrouping: true` é obrigatório.
 */
export function formatarEuros(valor: number): string {
  return new Intl.NumberFormat('pt-PT', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: true,
  }).format(Number.isFinite(valor) ? valor : 0);
}

/** Número pt-PT com separador de milhares («330 539,00»). */
export function formatarNumero(valor: number, casas = 2): string {
  return new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
    useGrouping: true,
  }).format(Number.isFinite(valor) ? valor : 0);
}
