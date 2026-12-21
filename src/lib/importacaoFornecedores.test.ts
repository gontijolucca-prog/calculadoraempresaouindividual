import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mensagemErroImportacao } from './importacaoFornecedores';

const comCodigo = (codigo: string, mensagem?: string) =>
  Object.assign(new Error(codigo), { codigo, ...(mensagem ? { mensagem } : {}) });

describe('importação por API — mensagens de erro', () => {
  it('credenciais inválidas pedem para confirmar os dados copiados', () => {
    assert.match(mensagemErroImportacao(comCodigo('credenciais_invalidas')), /recusou as credenciais/i);
  });

  it('api não ativa explica o plano Max e Developers', () => {
    const m = mensagemErroImportacao(comCodigo('api_nao_ativa', 'API access module is not enabled'));
    assert.match(m, /API não está ativa/);
    assert.match(m, /plano Max/);
    assert.match(m, /Developers/);
  });

  it('conta InvoiceXpress inválida explica o formato', () => {
    assert.match(mensagemErroImportacao(comCodigo('conta_invalida')), /sem https:\/\//);
  });

  it('erro de rede e limite de pedidos têm mensagens próprias', () => {
    assert.match(mensagemErroImportacao(comCodigo('rede')), /ligação à Internet/);
    assert.match(mensagemErroImportacao(comCodigo('rate_limit')), /Aguarde um minuto/);
  });

  it('erro desconhecido mostra o código sem esconder o problema', () => {
    assert.match(mensagemErroImportacao(new Error('falha_x')), /falha_x/);
    assert.match(mensagemErroImportacao(undefined), /Não foi possível importar clientes/);
  });
});
