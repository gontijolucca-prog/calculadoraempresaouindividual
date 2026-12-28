import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { grupoDaVista, nomeDaVista, TITULOS_VISTA, ETIQUETAS_GABINETE } from './contextoVista';

describe('contextoVista — barra fina do topo', () => {
  it('dentro do gabinete mostra a tab ativa', () => {
    assert.equal(nomeDaVista('gabinete', 'mapa-rh'), 'Mapa RH');
    assert.equal(nomeDaVista('gabinete', 'dashboard'), 'Mapa Fiscal');
    assert.equal(nomeDaVista('gabinete', 'mapa-controlo'), 'Mapa de contabilidade');
  });

  it('gabinete sem tab cai em Visão geral', () => {
    assert.equal(nomeDaVista('gabinete'), 'Visão geral');
    assert.equal(nomeDaVista('gabinete', 'tab-inexistente'), 'Visão geral');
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

  it('todas as tabs do gabinete têm etiqueta', () => {
    const tabs = ['visao-geral', 'mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'equipa', 'tarefas', 'agenda', 'obrigacoes', 'cofre', 'lixeira'];
    for (const t of tabs) assert.ok(ETIQUETAS_GABINETE[t], `sem etiqueta: ${t}`);
  });

  it('todas as vistas com título têm nome não vazio', () => {
    for (const [k, v] of Object.entries(TITULOS_VISTA)) assert.ok(v && v.trim(), `título vazio: ${k}`);
  });
});
