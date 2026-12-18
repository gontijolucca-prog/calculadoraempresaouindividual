// Auto-atualização: decisões sem browser (auto vs avisar vs ignorar) e
// proteção contra ciclos de recarga.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTO_RELOAD_JANELA_MS,
  buildIdEmbutido,
  decidirAcaoVersao,
  podeAutoRecarregar,
} from './version-checker';

const base = {
  versaoServidor: 'novo123',
  versaoConhecida: 'antigo1',
  temEdicoesPorGuardar: false,
  autoRecargaPermitida: true,
  dispensada: false,
};

describe('decidirAcaoVersao', () => {
  it('sem versão nova não faz nada', () => {
    assert.equal(decidirAcaoVersao({ ...base, versaoServidor: 'antigo1' }), 'nada');
    assert.equal(decidirAcaoVersao({ ...base, versaoConhecida: null }), 'nada');
  });

  it('versão nova sem edições recarrega sozinha', () => {
    assert.equal(decidirAcaoVersao(base), 'auto');
  });

  it('com edições por guardar avisa e espera pelo botão', () => {
    assert.equal(decidirAcaoVersao({ ...base, temEdicoesPorGuardar: true }), 'avisar');
  });

  it('se a recarga automática já falhou recentemente avisa em vez de repetir', () => {
    assert.equal(decidirAcaoVersao({ ...base, autoRecargaPermitida: false }), 'avisar');
  });

  it('"Continuar por agora" dispensa aquela versão', () => {
    assert.equal(decidirAcaoVersao({ ...base, dispensada: true }), 'ignorar');
    assert.equal(decidirAcaoVersao({ ...base, dispensada: true, temEdicoesPorGuardar: true }), 'ignorar');
  });
});

describe('podeAutoRecarregar', () => {
  it('primeira tentativa é permitida', () => {
    assert.equal(podeAutoRecarregar(null, 'novo', 1000), true);
  });

  it('destino diferente é permitido', () => {
    assert.equal(podeAutoRecarregar({ destino: 'A', quando: 1000 }, 'B', 2000), true);
  });

  it('mesmo destino dentro da janela é bloqueado (evita ciclo)', () => {
    assert.equal(podeAutoRecarregar({ destino: 'A', quando: 1000 }, 'A', 1000 + AUTO_RELOAD_JANELA_MS - 1), false);
  });

  it('mesmo destino depois da janela volta a ser permitido', () => {
    assert.equal(podeAutoRecarregar({ destino: 'A', quando: 1000 }, 'A', 1000 + AUTO_RELOAD_JANELA_MS), true);
  });
});

describe('buildIdEmbutido', () => {
  it('fora do build (node/testes) não rebenta e devolve null', () => {
    assert.equal(buildIdEmbutido(), null);
  });
});
