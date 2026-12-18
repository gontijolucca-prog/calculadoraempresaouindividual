/**
 * Posição do cartão de um guia (GuiaSistema) dentro do viewport.
 *
 * Regra de ouro: o cartão e os botões Anterior/Seguinte NUNCA podem ficar fora
 * do ecrã — seja qual for o tamanho da janela, o tamanho do texto ou o alvo
 * estar momentaneamente fora do viewport (ex.: a meio de um scroll).
 */
export interface GuiaRect {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

export function clampGuia(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(v, Math.max(lo, hi)));
}

/** Escolhe abaixo do alvo, depois acima, e em qualquer caso encosta ao ecrã. */
export function tipPos(
  rect: GuiaRect,
  vw: number,
  vh: number,
  tipW: number,
  tipH: number,
): { x: number; y: number } {
  const m = 12;
  const x = clampGuia(rect.left + rect.width / 2 - tipW / 2, m, vw - tipW - m);
  const abaixo = rect.bottom + 14;
  const acima = rect.top - tipH - 14;
  let y: number;
  if (abaixo + tipH <= vh - m) y = abaixo;
  else if (acima >= m) y = acima;
  else y = abaixo;
  // Clamp SEMPRE (incluindo o ramo "abaixo": se o alvo estiver acima do
  // viewport, rect.bottom+14 é negativo e o cartão ficava fora do ecrã).
  y = clampGuia(y, m, vh - tipH - m);
  return { x, y };
}

/** Posição centrada (passo sem alvo ou ecrã muito pequeno). */
export function tipPosCentrado(vw: number, vh: number, tipW: number, tipH: number): { x: number; y: number } {
  const m = 12;
  return {
    x: clampGuia(vw / 2 - tipW / 2, m, vw - tipW - m),
    y: clampGuia(vh / 2 - tipH / 2, m, vh - tipH - m),
  };
}
