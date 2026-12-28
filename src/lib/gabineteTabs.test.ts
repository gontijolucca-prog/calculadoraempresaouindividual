import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TABS_GABINETE_VALIDAS, TABS_GABINETE_OCULTAS, TAB_GABINETE_FALLBACK,
  tabGabineteVisivel, normalizarTabGabinete, destinoGabinete, tabGabineteDaRota,
} from './gabineteTabs';

describe('gabineteTabs — abas ocultas', () => {
  it('as 3 abas removidas estão ocultas e as restantes visíveis', () => {
    assert.deepEqual([...TABS_GABINETE_OCULTAS].sort(), ['obrigacoes', 'tarefas', 'visao-geral']);
    for (const oculta of ['visao-geral', 'tarefas', 'obrigacoes']) {
      assert.equal(tabGabineteVisivel(oculta), false, oculta);
    }
    for (const visivel of ['mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'equipa', 'agenda', 'cofre', 'lixeira', 'gallery']) {
      assert.equal(tabGabineteVisivel(visivel), true, visivel);
    }
    assert.equal(tabGabineteVisivel('nao-existe'), false);
    assert.equal(tabGabineteVisivel(null), false);
    assert.equal(tabGabineteVisivel(undefined), false);
  });

  it('o fallback é mapa-geral e é uma aba visível', () => {
    assert.equal(TAB_GABINETE_FALLBACK, 'mapa-geral');
    assert.equal(tabGabineteVisivel(TAB_GABINETE_FALLBACK), true);
  });

  it('normalizar: oculta → mapa-geral, válida fica, inválida → galeria', () => {
    assert.equal(normalizarTabGabinete('visao-geral'), 'mapa-geral');
    assert.equal(normalizarTabGabinete('tarefas'), 'mapa-geral');
    assert.equal(normalizarTabGabinete('obrigacoes'), 'mapa-geral');
    assert.equal(normalizarTabGabinete('agenda'), 'agenda');
    assert.equal(normalizarTabGabinete('dashboard'), 'dashboard');
    assert.equal(normalizarTabGabinete('gallery'), 'gallery');
    assert.equal(normalizarTabGabinete('lixo'), 'gallery');
    assert.equal(normalizarTabGabinete(undefined), 'gallery');
    // resultado nunca é uma aba oculta
    for (const t of TABS_GABINETE_VALIDAS) {
      assert.ok(!TABS_GABINETE_OCULTAS.includes(normalizarTabGabinete(t)));
    }
  });

  it('destino (menu/paleta/sino): oculta ou desconhecida cai em mapa-geral', () => {
    assert.equal(destinoGabinete('visao-geral'), 'mapa-geral');
    assert.equal(destinoGabinete('tarefas'), 'mapa-geral');
    assert.equal(destinoGabinete('obrigacoes'), 'mapa-geral');
    assert.equal(destinoGabinete('inexistente'), 'mapa-geral');
    assert.equal(destinoGabinete('agenda'), 'agenda');
    assert.equal(destinoGabinete('cofre'), 'cofre');
  });

  it('links antigos #/gabinete/... caem em mapa-geral; rota sem tab fica undefined', () => {
    assert.equal(tabGabineteDaRota('visao-geral'), 'mapa-geral');
    assert.equal(tabGabineteDaRota('tarefas'), 'mapa-geral');
    assert.equal(tabGabineteDaRota('obrigacoes'), 'mapa-geral');
    assert.equal(tabGabineteDaRota('mapa-rh'), 'mapa-rh');
    assert.equal(tabGabineteDaRota('agenda'), 'agenda');
    assert.equal(tabGabineteDaRota('coisa-que-nao-existe'), undefined);
    assert.equal(tabGabineteDaRota(undefined), undefined);
    assert.equal(tabGabineteDaRota(''), undefined);
  });
});
