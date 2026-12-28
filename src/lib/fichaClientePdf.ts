import type { jsPDF } from 'jspdf';

/** Altura entre linhas (mm) das células do bloco "Escritório" da ficha do cliente. */
export const ALTURA_LINHA_ESCRITORIO = 3.4;

/**
 * Desenha uma lista de itens linha a linha, abrindo página nova sempre que o
 * item seguinte não cabe no espaço útil. `novaPagina` deve abrir a página e
 * devolver o novo cursor `y` (topo útil da página seguinte). Devolve o cursor
 * final. Fronteira: um item que termina exatamente no limite NÃO abre página.
 */
export function desenharEmPaginas<T>(opts: {
  itens: readonly T[];
  y: number;
  limite: number;
  altura: (item: T, indice: number) => number;
  novaPagina: () => number;
  desenhar: (item: T, indice: number, y: number) => void;
}): number {
  const { itens, limite, altura, novaPagina, desenhar } = opts;
  let y = opts.y;
  for (let i = 0; i < itens.length; i++) {
    const item = itens[i];
    const h = altura(item, i);
    if (y + h > limite) y = novaPagina();
    desenhar(item, i, y);
    y += h;
  }
  return y;
}

export interface LinhaEscritorioMedida {
  leftLines: string[];
  rightLines: string[];
  /** Altura total da linha (mm), já a contar todas as linhas de texto. */
  altura: number;
}

/**
 * Mede uma linha emparelhada (rótulo/valor à esquerda, rótulo/valor à direita)
 * do bloco "Escritório". Nunca trunca: quebra o valor em tantas linhas quantas
 * as necessárias na largura da coluna e devolve-as todas.
 */
export function medirLinhaEscritorio(
  doc: Pick<jsPDF, 'setFont' | 'setFontSize' | 'splitTextToSize'>,
  left: [string, string],
  right: [string, string] | undefined,
  colW: number,
  lineH = ALTURA_LINHA_ESCRITORIO,
): LinhaEscritorioMedida {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  const quebrar = (texto: string): string[] => {
    const linhas = doc.splitTextToSize(texto || '', colW) as string[];
    return linhas.length ? linhas : [''];
  };
  const leftLines = quebrar(left[1]);
  const rightLines = right ? quebrar(right[1]) : [];
  const nLinhas = Math.max(1, leftLines.length, rightLines.length);
  return {
    leftLines,
    rightLines,
    altura: 8 + (nLinhas - 1) * lineH,
  };
}
