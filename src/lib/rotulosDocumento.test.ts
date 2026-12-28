// Rótulos legíveis em documentos (nunca slugs internos). Correr: node --import tsx src/lib/rotulosDocumento.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  rotuloTipoEntidade, rotuloRegimeContabilidade, rotuloAtividadePrincipal,
  rotuloEstadoCivil, rotuloLocalizacao, rotuloTipoSubsidio, rotuloFonteRetencao,
} from './rotulosDocumento';

describe('rotulosDocumento — enquadramento', () => {
  it('tipo de entidade humanizado', () => {
    assert.equal(rotuloTipoEntidade('eni'), 'ENI');
    assert.equal(rotuloTipoEntidade('lda'), 'Lda.');
    assert.equal(rotuloTipoEntidade('LDA'), 'Lda.');
    assert.equal(rotuloTipoEntidade('unipessoal'), 'Unipessoal Lda.');
    assert.equal(rotuloTipoEntidade('sa'), 'SA');
    assert.equal(rotuloTipoEntidade('socio_unico'), 'Sócio Único');
    assert.equal(rotuloTipoEntidade(undefined), 'Por definir');
    assert.equal(rotuloTipoEntidade(''), 'Por definir');
  });
  it('regime de contabilidade humanizado', () => {
    assert.equal(rotuloRegimeContabilidade('simplificado'), 'Simplificado');
    assert.equal(rotuloRegimeContabilidade('organizada'), 'Organizada');
    assert.equal(rotuloRegimeContabilidade('transparencia_fiscal'), 'Transparência fiscal');
    assert.equal(rotuloRegimeContabilidade('nao_residente'), 'Não residente');
    assert.equal(rotuloRegimeContabilidade('retgs'), 'RETGS');
    assert.equal(rotuloRegimeContabilidade(undefined), 'Por definir');
  });
  it('atividade principal humanizada (com cedilha e acentos)', () => {
    assert.equal(rotuloAtividadePrincipal('servicos'), 'Serviços');
    assert.equal(rotuloAtividadePrincipal('bens'), 'Bens');
    assert.equal(rotuloAtividadePrincipal('servicos_listados'), 'Serviços — art. 151.º');
    assert.equal(rotuloAtividadePrincipal('servicos_outros'), 'Outros serviços');
    assert.equal(rotuloAtividadePrincipal('vendas_restauracao'), 'Vendas e restauração');
    assert.equal(rotuloAtividadePrincipal('mining_cripto'), 'Cripto-mineração');
    assert.equal(rotuloAtividadePrincipal(undefined), 'Por definir');
  });
  it('valor desconhecido é humanizado, nunca sai em slug', () => {
    assert.equal(rotuloAtividadePrincipal('servicos_especiais'), 'Servicos especiais');
    assert.equal(rotuloTipoEntidade('sociedade_anónima'), 'Sociedade anónima');
  });
});

describe('rotulosDocumento — parâmetros de salário', () => {
  it('estado civil, localização e tipo de subsídio', () => {
    assert.equal(rotuloEstadoCivil('solteiro'), 'Solteiro / Não casado');
    assert.equal(rotuloEstadoCivil('casado_1titular'), 'Casado — 1 titular');
    assert.equal(rotuloEstadoCivil('casado_2titulares'), 'Casado — 2 titulares');
    assert.equal(rotuloLocalizacao('continente'), 'Continente');
    assert.equal(rotuloLocalizacao('madeira'), 'Madeira');
    assert.equal(rotuloLocalizacao('acores'), 'Açores');
    assert.equal(rotuloTipoSubsidio('cartao'), 'cartão eletrónico');
    assert.equal(rotuloTipoSubsidio('dinheiro'), 'dinheiro / transferência');
  });
});

describe('rotulosDocumento — fonte oficial das tabelas de retenção 2026', () => {
  it('cada região tem o seu despacho; ausente/desconhecida cai no Continente', () => {
    assert.equal(rotuloFonteRetencao('continente'), 'Despacho SEAF de 05/01/2026');
    assert.equal(rotuloFonteRetencao('madeira'), 'Despacho n.º 19/2026 (AT-RAM)');
    assert.equal(rotuloFonteRetencao('acores'), 'Despacho n.º 1179/2026');
    assert.equal(rotuloFonteRetencao(undefined), 'Despacho SEAF de 05/01/2026');
    assert.equal(rotuloFonteRetencao(''), 'Despacho SEAF de 05/01/2026');
    assert.equal(rotuloFonteRetencao('xpto'), 'Despacho SEAF de 05/01/2026');
    assert.equal(rotuloFonteRetencao('ACORES'), 'Despacho n.º 1179/2026');
  });
});
