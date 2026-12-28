import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { grupoDaVista, nomeDaVista, TITULOS_VISTA, ETIQUETAS_GABINETE } from './contextoVista';
import { TABS_GABINETE_OCULTAS, TABS_GABINETE_VALIDAS } from './gabineteTabs';

describe('contextoVista — barra fina do topo', () => {
  it('dentro do gabinete mostra a tab ativa', () => {
    assert.equal(nomeDaVista('gabinete', 'mapa-rh'), 'Mapa RH');
    assert.equal(nomeDaVista('gabinete', 'dashboard'), 'Mapa Fiscal');
    assert.equal(nomeDaVista('gabinete', 'mapa-controlo'), 'Mapa de contabilidade');
  });

  it('gabinete sem tab cai no fallback Mapa Geral', () => {
    assert.equal(nomeDaVista('gabinete'), 'Mapa Geral');
    assert.equal(nomeDaVista('gabinete', 'tab-inexistente'), 'Mapa Geral');
  });

  it('abas removidas da navegação não têm etiqueta e caem em Mapa Geral', () => {
    for (const oculta of TABS_GABINETE_OCULTAS) {
      assert.equal(ETIQUETAS_GABINETE[oculta], undefined, oculta);
      assert.equal(nomeDaVista('gabinete', oculta), 'Mapa Geral', oculta);
    }
  });

  it('simuladores mostram o nome do simulador', () => {
    assert.equal(nomeDaVista('tax'), 'Fiscal');
    assert.equal(nomeDaVista('irs'), 'IRS');
    assert.equal(grupoDaVista('irs'), 'Simuladores');
  });

  it('vista desconhecida não rebenta', () => {
    assert.equal(nomeDaVista('nao-existe'), 'Estudo 360');
    assert.equal(grupoDaVista('nao-existe'), 'Estudo 360');
  });

  it('grupos por área', () => {
    assert.equal(grupoDaVista('gabinete'), 'Gabinete');
    assert.equal(grupoDaVista('empresas'), 'Carteira');
    assert.equal(grupoDaVista('office-settings'), 'Ferramentas');
    assert.equal(grupoDaVista('proposta'), 'Pacote cliente');
  });

  it('todas as tabs visíveis do gabinete têm etiqueta', () => {
    const tabs = TABS_GABINETE_VALIDAS.filter((t) => t !== 'gallery' && !TABS_GABINETE_OCULTAS.includes(t));
    assert.equal(tabs.length, 8);
    for (const t of tabs) assert.ok(ETIQUETAS_GABINETE[t], `sem etiqueta: ${t}`);
    // e não sobram etiquetas de abas escondidas
    assert.deepEqual(Object.keys(ETIQUETAS_GABINETE).sort(), [...tabs].sort());
  });

  it('todas as vistas com título têm nome não vazio', () => {
    for (const [k, v] of Object.entries(TITULOS_VISTA)) assert.ok(v && v.trim(), `título vazio: ${k}`);
  });
});
