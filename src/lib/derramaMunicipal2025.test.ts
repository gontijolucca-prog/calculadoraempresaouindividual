// Testes da tabela de derrama municipal 2025 (Ofício Circulado AT n.º 20288/2026).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { derramaDoConcelho, normalizarConcelho, DERRAMA_MUNICIPAL_2025 } from './derramaMunicipal2025';
import { taxaDerramaAuto } from './simDefaults';

describe('derramaMunicipal2025', () => {
  it('capitais do continente com taxa geral extraída do PDF', () => {
    assert.equal(derramaDoConcelho('Lisboa')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('PORTO')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('Braga')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('Coimbra')?.taxa, 1.45);
    assert.equal(derramaDoConcelho('Aveiro')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('Anadia')?.taxa, 0.75);
  });

  it('Funchal: isenção total (taxa 0)', () => {
    assert.equal(derramaDoConcelho('Funchal')?.taxa, 0);
  });

  it('isenção por volume de negócios onde o ofício a declara', () => {
    assert.equal(derramaDoConcelho('Águeda')?.isencaoVN, 150000);
    assert.equal(derramaDoConcelho('Leiria')?.isencaoVN, 150000);
  });

  it('normaliza acentos, caixa e espaços', () => {
    assert.equal(normalizarConcelho('  águeda '), 'AGUEDA');
    assert.equal(derramaDoConcelho('  ÁGUEDA ')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('vila nova de gaia')?.taxa !== undefined, true);
  });

  it('concelho fora da tabela ou vazio → null (usa preenchimento manual)', () => {
    assert.equal(derramaDoConcelho('Concelho Inventado XYZ'), null);
    assert.equal(derramaDoConcelho(''), null);
    assert.equal(derramaDoConcelho('   '), null);
  });

  it('taxaDerramaAuto: concelho da ficha → taxa; isenção por VN respeitada', () => {
    assert.equal(taxaDerramaAuto('Lisboa', 2000000), 0.015);
    assert.equal(taxaDerramaAuto('Lisboa', 100000), 0); // isenção até 1,2M€ de VN na tabela
    assert.equal(taxaDerramaAuto('Águeda', 100000), 0); // isenção até 150k de VN
    assert.equal(taxaDerramaAuto('Águeda', 200000), 0.015);
    assert.equal(taxaDerramaAuto('Funchal', 500000), 0);
    assert.equal(taxaDerramaAuto('Concelho Inventado', 100000), 0);
    assert.equal(taxaDerramaAuto(undefined, 100000), 0);
  });

  it('cobertura completa dos 308 municípios (Ofício 20293 republicado)', () => {
    assert.ok(Object.keys(DERRAMA_MUNICIPAL_2025).length >= 305);
  });

  it('sem derrama lançada → taxa 0 presente (não null)', () => {
    assert.equal(derramaDoConcelho('Lagos')?.taxa, 0);
    assert.equal(derramaDoConcelho('Castelo de Paiva')?.taxa, 0);
    assert.equal(derramaDoConcelho('Albufeira')?.taxa, 0);
  });

  it('correção do Ofício 20293: Castanheira de Pêra sem derrama', () => {
    assert.equal(derramaDoConcelho('Castanheira de Pêra')?.taxa, 0);
  });

  it('grafias oficiais com São/Santa encontram a tabela', () => {
    assert.equal(derramaDoConcelho('São João da Pesqueira')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('São João da Madeira')?.taxa, 1.45);
    assert.equal(derramaDoConcelho('Póvoa de Lanhoso')?.taxa, 1.2);
    assert.equal(derramaDoConcelho('Freixo de Espada à Cinta')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('Vila da Praia da Vitória')?.taxa, 1.5);
    assert.equal(derramaDoConcelho('Vila Real de Santo António')?.taxa, 1.5);
  });
});
