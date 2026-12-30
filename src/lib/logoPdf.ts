import type { jsPDF } from 'jspdf';

/**
 * Dimensões (mm) do logótipo dentro de uma caixa maxW×maxH, mantendo a
 * proporção original. O jsPDF recebia sempre um quadrado fixo (11×11,
 * 13×13, 16×16) e os logótipos horizontais saíam achatados.
 */
export function dimensionarLogoPdf(
  larguraPx: number,
  alturaPx: number,
  maxW: number,
  maxH: number,
): { w: number; h: number } | null {
  if (!Number.isFinite(larguraPx) || !Number.isFinite(alturaPx)) return null;
  if (larguraPx <= 0 || alturaPx <= 0 || maxW <= 0 || maxH <= 0) return null;
  const escala = Math.min(maxW / larguraPx, maxH / alturaPx);
  return { w: larguraPx * escala, h: alturaPx * escala };
}

/**
 * Desenha o logótipo do escritório (data URL PNG/JPEG) em (x, y), pequeno e
 * sem deformar. Devolve a largura ocupada em mm (0 quando não desenhou — sem
 * logo, SVG ou formato inválido: o documento segue só com o nome).
 */
export function desenharLogoPdf(
  doc: jsPDF,
  logo: string | null | undefined,
  x: number,
  y: number,
  maxW: number,
  maxH: number,
): number {
  const src = String(logo || '');
  if (!src.startsWith('data:image') || src.includes('svg')) return 0;
  const formato = src.includes('image/jpeg') || src.includes('image/jpg') ? 'JPEG' : 'PNG';
  try {
    const props = doc.getImageProperties(src);
    const d = dimensionarLogoPdf(props.width, props.height, maxW, maxH);
    if (!d) return 0;
    doc.addImage(src, formato, x, y, d.w, d.h);
    return d.w;
  } catch {
    return 0;
  }
}
