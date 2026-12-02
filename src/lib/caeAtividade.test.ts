import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { etiquetaAtividade, sugerirAtividadeDeCae } from './caeAtividade';

describe('caeAtividade — art. 151.º (0,75)', () => {
  it('códigos de 4 dígitos do CIRS são atividades profissionais', () => {
    for (const c of ['1001', '7014', '9010']) {
      const s = sugerirAtividadeDeCae(c);
      assert.equal(s?.atividade, 'servicos_listados', c);
      assert.match(s!.motivo, /151/);
    }
  });

  it('aceita o código com espaços ou pontuação', () => {
    assert.equal(sugerirAtividadeDeCae(' 1001 ')?.atividade, 'servicos_listados');
  });
});

describe('caeAtividade — vendas/restauração (0,15)', () => {
  it('comércio, indústria, agricultura e restauração', () => {
    for (const c of ['47110', '10711', '01111', '56111', '55101', '35110']) {
      assert.equal(sugerirAtividadeDeCae(c)?.atividade, 'vendas_restauracao', c);
    }
  });

  it('o motivo indica a base legal', () => {
    const s = sugerirAtividadeDeCae('56111');
    assert.match(s!.motivo, /0,15/);
    assert.match(s!.motivo, /31/);
  });
});

describe('caeAtividade — sem sugestão quando não há base clara', () => {
  it('construção, transportes e serviços genéricos ficam sem sugestão', () => {
    for (const c of ['41200', '49410', '62020', '68200', '96020', '86210']) {
      assert.equal(sugerirAtividadeDeCae(c), null, c);
    }
  });

  it('código vazio ou inválido devolve null', () => {
    assert.equal(sugerirAtividadeDeCae(''), null);
    assert.equal(sugerirAtividadeDeCae(undefined), null);
    assert.equal(sugerirAtividadeDeCae('12'), null);
  });
});

describe('caeAtividade — etiquetas', () => {
  it('mostra o coeficiente de cada categoria', () => {
    assert.match(etiquetaAtividade('vendas_restauracao'), /0,15/);
    assert.match(etiquetaAtividade('servicos_listados'), /0,75/);
  });
});
