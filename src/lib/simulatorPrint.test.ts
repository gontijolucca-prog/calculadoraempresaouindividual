// Gate do botão «Descarregar PDF» (SimulatorPrintButton) e formatação de
// percentagens em pt-PT. O gate vive no próprio botão, por isso cobre o
// SimTwoStep e o FlowWizard ao mesmo tempo: sem dados mínimos não há botão.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SimulatorPrintProvider, SimulatorPrintButton, pct } from '../SimulatorPrint';

function html(view: string | null, state: unknown): string {
  return renderToStaticMarkup(createElement(
    SimulatorPrintProvider,
    { value: { view, state, profile: {}, office: {} } as any },
    createElement(SimulatorPrintButton),
  ));
}

describe('SimulatorPrintButton — sem dados prontos não há botão de PDF', () => {
  it('sem vista (fora do provider) não renderiza nada', () => {
    assert.equal(renderToStaticMarkup(createElement(SimulatorPrintButton)), '');
  });

  it('IMT com valor 0 não tem botão', () => {
    assert.equal(html('imt', { valor: 0, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: true, idadeComprador: 0 }), '');
  });

  it('IMT HPP + 1.ª habitação com idade por preencher não tem botão', () => {
    assert.equal(html('imt', { valor: 300000, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: true, idadeComprador: 0 }), '');
  });

  it('IMT pronto mostra «Descarregar PDF» (jovem e não jovem)', () => {
    assert.ok(html('imt', { valor: 300000, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: true, idadeComprador: 30 }).includes('Descarregar PDF'));
    assert.ok(html('imt', { valor: 200000, tipo: 'hpp', localizacao: 'continente', primeiraHabitacao: false, idadeComprador: 0 }).includes('Descarregar PDF'));
  });

  it('o gate também se aplica aos outros simuladores', () => {
    assert.equal(html('salario', { salarioBruto: 0 }), '');
    assert.ok(html('salario', { salarioBruto: 1500 }).includes('Descarregar PDF'));
    assert.equal(html('vehicle', { price: 0 }), '');
    assert.equal(html(null, {}), '');
  });
});

describe('pct — percentagens em pt-PT (vírgula decimal, 1 casa)', () => {
  it('usa vírgula e nunca ponto decimal', () => {
    assert.equal(pct(0.07), '7,0%');
    assert.equal(pct(0.08), '8,0%');
    assert.equal(pct(0.065), '6,5%');
    assert.equal(pct(0.075), '7,5%');
    assert.equal(pct(0), '0,0%');
    for (const v of [0.07, 0.08, 0.065, 0.075, 0.05, 0.06]) {
      assert.ok(!pct(v).includes('.'), `ponto decimal em ${pct(v)}`);
    }
  });
});
