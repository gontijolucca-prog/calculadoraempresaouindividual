import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getPilaresCliente, MAPA_CONTROLO_DEFAULT, MAPA_RH_DEFAULT, type GabineteCliente, type PilarCliente } from './gabinete';

const cli = (mapas?: GabineteCliente['mapas']): GabineteCliente => ({
  id: 'c1', nome: 'Cliente Teste', nif: '', regimeIva: 'trimestral', tipoEntidade: 'LDA',
  createdAt: 1, updatedAt: 1, mapas,
} as GabineteCliente);

const pilar = (id: string, labelShort: string, ativo = true): PilarCliente =>
  ({ id, labelShort, labelFull: labelShort, tipos: ['outro'], ativo } as PilarCliente);

describe('getPilaresCliente — pilar novo do gabinete chega a todos', () => {
  it('cliente com lista própria curta recebe os globais em falta (caso “Encargos Mensais” no RH)', () => {
    const c = cli({ rh: [pilar('salarios', 'Salários')] });
    const r = getPilaresCliente(c, 'rh');
    assert.equal(r.length, MAPA_RH_DEFAULT.length);
    assert.deepEqual(r.map(p => p.id), MAPA_RH_DEFAULT.map(p => p.id));
    assert.equal(r.find(p => p.id === 'salarios')?.ativo, true);
  });

  it('pilar desligado pelo cliente não ressuscita nem duplica', () => {
    const c = cli({ rh: [pilar('salarios', 'Salários'), pilar('ticket', 'Ticket', false)] });
    const r = getPilaresCliente(c, 'rh');
    assert.equal(r.length, MAPA_RH_DEFAULT.length);
    assert.equal(r.filter(p => p.id === 'ticket').length, 1);
    assert.equal(r.find(p => p.id === 'ticket')?.ativo, false);
  });

  it('cliente sem lista própria usa o catálogo global todo', () => {
    const r = getPilaresCliente(cli(), 'rh');
    assert.equal(r.length, MAPA_RH_DEFAULT.length);
    assert.ok(r.every(p => p.ativo));
  });

  it('mapa de contabilidade: mesma fusão com os globais em falta', () => {
    const primeiro = MAPA_CONTROLO_DEFAULT[0];
    const c = cli({ controlo: [pilar(primeiro.id, primeiro.labelShort)] });
    const r = getPilaresCliente(c, 'controlo');
    assert.equal(r.length, MAPA_CONTROLO_DEFAULT.length);
    assert.deepEqual(r.map(p => p.id), MAPA_CONTROLO_DEFAULT.map(p => p.id));
  });

  it('pilar só desta empresa (fora do catálogo) é mantido no fim/na sua posição', () => {
    const c = cli({ rh: [pilar('salarios', 'Salários'), pilar('formacao_propria', 'Formação Própria')] });
    const r = getPilaresCliente(c, 'rh');
    assert.equal(r.length, MAPA_RH_DEFAULT.length + 1);
    assert.equal(r.find(p => p.id === 'formacao_propria')?.labelShort, 'Formação Própria');
  });
});

describe('removerPilaresDeCliente — apagar pilar global tira-o das listas próprias', () => {
  it('remove o pilar apagado da lista própria do cliente', async () => {
    const { removerPilaresDeCliente } = await import('./gabinete');
    const c = cli({ rh: [pilar('salarios', 'Salários'), pilar('encargos_mensais', 'Encargos Mensais')] });
    const r = removerPilaresDeCliente(c, 'rh', ['encargos_mensais']);
    assert.ok(r);
    assert.deepEqual(r!.mapas!.rh!.map(p => p.id), ['salarios']);
  });

  it('não toca em cliente sem lista própria nem em id ausente', async () => {
    const { removerPilaresDeCliente } = await import('./gabinete');
    assert.equal(removerPilaresDeCliente(cli(), 'rh', ['x']), null);
    const c = cli({ rh: [pilar('salarios', 'Salários')] });
    assert.equal(removerPilaresDeCliente(c, 'rh', ['inexistente']), null);
  });
});
