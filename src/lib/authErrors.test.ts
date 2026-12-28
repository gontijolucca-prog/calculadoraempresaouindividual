import test from 'node:test';
import assert from 'node:assert/strict';
import { mapAuthError, authErrorKey } from './authErrors';

// Regressão: o EquipaAcessoError traz o código em `.codigo` e a mensagem já em
// português; o AuthView só lia `.code || .message`, pelo que credenciais erradas
// caíam no texto genérico "Ocorreu um erro. Tente novamente.".
test('EquipaAcessoError: credenciais_invalidas -> mensagem específica', () => {
  const err = Object.assign(new Error('Email ou password incorretos.'), { codigo: 'credenciais_invalidas' });
  assert.equal(mapAuthError(authErrorKey(err)), 'Email ou password incorretos.');
});

test('EquipaAcessoError: demasiadas_tentativas -> mensagem específica', () => {
  const err = Object.assign(new Error('Demasiadas tentativas'), { codigo: 'demasiadas_tentativas' });
  assert.equal(mapAuthError(authErrorKey(err)), 'Demasiadas tentativas. Aguarde um minuto e tente novamente.');
});

test('EquipaAcessoError: serviço indisponível -> mensagem específica', () => {
  const err = Object.assign(new Error('Serviço em baixo'), { codigo: 'servico_acessos_indisponivel' });
  assert.equal(mapAuthError(authErrorKey(err)), 'O serviço de acessos está temporariamente indisponível. Tente novamente.');
});

test('Erro do Firebase (code) continua mapeado', () => {
  assert.equal(mapAuthError(authErrorKey({ code: 'auth/invalid-credential' })), 'Email ou password incorretos.');
  assert.equal(mapAuthError(authErrorKey({ code: 'auth/email-already-in-use' })), 'Já existe conta com este email. Tente entrar.');
});

test('Erro desconhecido / vazio -> mensagem genérica', () => {
  assert.equal(authErrorKey(null), '');
  assert.equal(authErrorKey({}), '');
  assert.equal(mapAuthError(''), 'Ocorreu um erro. Tente novamente.');
  assert.equal(mapAuthError('qualquer_coisa'), 'Ocorreu um erro. Tente novamente.');
});
