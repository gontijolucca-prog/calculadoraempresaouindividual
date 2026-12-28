import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deveLimparChaveNoLogout, chavesParaLimparNoLogout } from './logoutStorage';

describe('logoutStorage — o logout não apaga o branding do gabinete', () => {
  it('preserva officeSettings e honorariosConfig por gabinete (o bug do logo apagado)', () => {
    for (const k of [
      'estudo360:v1:gabinete:officeSettings:gab_A',
      'estudo360:v1:gabinete:honorariosConfig:gab_A',
      'estudo360:v1:gabinete:officeSettings:',
      'estudo360:v1:gabinete:honorariosConfig:123',
    ]) {
      assert.equal(deveLimparChaveNoLogout(k), false, k);
    }
  });

  it('preserva as chaves legadas de definições (sem gabinete)', () => {
    assert.equal(deveLimparChaveNoLogout('estudo360:v1:officeSettings'), false);
    assert.equal(deveLimparChaveNoLogout('estudo360:v1:honorariosConfig'), false);
  });

  it('continua a limpar as caches de dados do gabinete', () => {
    for (const k of [
      'estudo360:v1:gabinete:gab_A:clientes',
      'estudo360:v1:gabinete:gab_A:tarefas',
      'estudo360:v1:gabinete:gab_A:obrigacoes',
      'estudo360:v1:gabinete:gab_A:cofre',
      'estudo360:v1:gabinete:activeId:uid1',
      'estudo360:v1:gabinete:officeId',
    ]) {
      assert.equal(deveLimparChaveNoLogout(k), true, k);
    }
  });

  it('continua a limpar empresas, outbox, auditoria e pricing legado', () => {
    for (const k of [
      'estudo360:v1:empresas',
      'estudo360:v1:currentEmpresaId',
      'estudo360:v1:syncOutbox',
      'estudo360:v1:auditQueue',
      'recofa_pricing',
    ]) {
      assert.equal(deveLimparChaveNoLogout(k), true, k);
    }
  });

  it('não toca em chaves alheias nem vazias', () => {
    for (const k of ['', null, undefined, 'outra-app:chave', 'estudo360:v1:clientProfile', 'gabinete:officeSettings:gab_A']) {
      assert.equal(deveLimparChaveNoLogout(k), false, String(k));
    }
  });

  it('lista de chaves: mistura → só saem as de cache', () => {
    const todas = [
      'estudo360:v1:gabinete:officeSettings:gab_A',
      'estudo360:v1:gabinete:honorariosConfig:gab_A',
      'estudo360:v1:gabinete:gab_A:tarefas',
      'estudo360:v1:gabinete:gab_A:clientes',
      'estudo360:v1:empresas',
      'estudo360:v1:officeSettings',
      'estudo360:notif:lidas',
    ];
    assert.deepEqual(chavesParaLimparNoLogout(todas), [
      'estudo360:v1:gabinete:gab_A:tarefas',
      'estudo360:v1:gabinete:gab_A:clientes',
      'estudo360:v1:empresas',
    ]);
  });
});
