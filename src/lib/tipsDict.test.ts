// Dicionário de tooltips: procura tolerante e textos sempre neutros.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  TIP_ENTRIES, normalizeTipText, explainTipForText, explainDisabledFor, REQUIRED_TIP,
} from './tipsDict';

describe('tipsDict — normalização e procura', () => {
  it('remove acentos e maiúsculas', () => {
    assert.equal(normalizeTipText('Segurança Social'), 'seguranca social');
    assert.equal(normalizeTipText('IVA   Dedutível'), 'iva dedutivel');
  });

  it('explica termos fiscais isolados', () => {
    assert.match(explainTipForText('IVA') ?? '', /Imposto/);
    assert.match(explainTipForText('Modelo 22') ?? '', /IRC/);
    assert.match(explainTipForText('passphrase') ?? '', /cofre/i);
  });

  it('casa por palavras dentro de um rótulo maior', () => {
    assert.match(explainTipForText('Valor de Aquisição (€)') ?? '', /Preço de compra/);
    assert.match(explainTipForText('Rendimento Mensal (€)') ?? '', /por mês/);
    assert.match(explainTipForText('Categoria do Veículo IVA') ?? '', /Imposto sobre o consumo/);
  });

  it('explica os símbolos dos mapas', () => {
    assert.match(explainTipForText('✓') ?? '', /feito/i);
    assert.match(explainTipForText('⊘') ?? '', /Não se aplica/);
    assert.match(explainTipForText('—') ?? '', /Ainda não foi marcado/);
  });

  it('termo desconhecido não inventa explicação', () => {
    assert.equal(explainTipForText('xyzabc desconhecido'), undefined);
    assert.equal(explainTipForText(''), undefined);
  });

  it('nenhuma explicação usa linguagem insultuosa', () => {
    for (const [, texto] of TIP_ENTRIES) {
      assert.ok(!/burro/i.test(texto), `texto com linguagem errada: ${texto}`);
    }
    for (const t of [REQUIRED_TIP]) {
      assert.ok(!/burro/i.test(t));
    }
  });
});

describe('tipsDict — elementos desativados', () => {
  it('Simular desativado aponta para os campos obrigatórios', () => {
    assert.match(explainDisabledFor('Simular'), /Ainda não dá para simular/);
  });

  it('Guardar/Adicionar desativados apontam para o *', () => {
    assert.match(explainDisabledFor('Guardar'), /assinalado com \*/);
    assert.match(explainDisabledFor('Adicionar'), /assinalado com \*/);
  });

  it('outro controlo desativado usa a frase genérica neutra', () => {
    assert.match(explainDisabledFor('Pré-visualização'), /Ainda não dá para usar/);
  });
});
