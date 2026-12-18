// Geometria do cartão do guia: nunca pode sair do viewport.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tipPos, tipPosCentrado } from './guiaPos';

const rect = (top: number, bottom: number): { top: number; left: number; width: number; height: number; right: number; bottom: number } => ({
  top, bottom, left: 300, right: 600, width: 300, height: bottom - top,
});

const dentro = (p: { x: number; y: number }, vw: number, vh: number, w: number, h: number) =>
  p.x >= 0 && p.y >= 0 && p.x + w <= vw && p.y + h <= vh;

describe('guiaPos — cartão sempre dentro do ecrã', () => {
  const vw = 1024;
  const vh = 560;

  it('alvo acima do viewport (a meio de um scroll) → cartão encostado em cima, não negativo', () => {
    const p = tipPos(rect(-250, -40), vw, vh, 390, 320);
    assert.ok(p.y >= 12, `y=${p.y}`);
    assert.ok(dentro(p, vw, vh, 390, 320), JSON.stringify(p));
  });

  it('alvo abaixo do viewport → cartão encostado em baixo, dentro do ecrã', () => {
    const p = tipPos(rect(700, 800), vw, vh, 390, 320);
    assert.ok(p.y + 320 <= vh - 12, `y=${p.y}`);
    assert.ok(dentro(p, vw, vh, 390, 320), JSON.stringify(p));
  });

  it('alvo normal → prefere abaixo quando cabe, acima quando não cabe', () => {
    const abaixo = tipPos(rect(100, 140), vw, vh, 390, 200);
    assert.equal(abaixo.y, 154);
    const cima = tipPos(rect(400, 440), vw, vh, 390, 200);
    assert.equal(cima.y, 400 - 200 - 14);
  });

  it('ecrã muito baixo (ex.: 360px de altura) → continua dentro', () => {
    const p = tipPos(rect(50, 120), 800, 360, 390, 330);
    assert.ok(p.y >= 12 && p.y + 330 <= 360, JSON.stringify(p));
  });

  it('ecrã muito estreito (telemóvel 320px) → largura encolhe e centra dentro', () => {
    const w = Math.min(390, 320 - 24);
    const p = tipPos({ ...rect(100, 140), left: 20, right: 300, width: 280 }, 320, 640, w, 220);
    assert.ok(p.x >= 12 && p.x + w <= 320 - 12, JSON.stringify(p));
  });

  it('passo sem alvo → centrado dentro do ecrã', () => {
    const p = tipPosCentrado(1024, 400, 390, 320);
    assert.ok(dentro(p, 1024, 400, 390, 320), JSON.stringify(p));
  });
});
