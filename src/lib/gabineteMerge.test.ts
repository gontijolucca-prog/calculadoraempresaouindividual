import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fundirFichas } from './gabineteMerge';

type Ficha = {
  id: string; nome?: string; nif?: string; email?: string; telefone?: string;
  empresaId?: string; createdAt?: number; tags?: string[]; gerentes?: string[];
  contactos?: string[]; situacaoAtual?: string[];
};

const f = (o: Partial<Ficha> & { id: string }): Ficha => ({ createdAt: 1, ...o });

describe('gabineteMerge — fusão de fichas', () => {
  it('preenche campos vazios com os das cópias', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm', nome: 'ACME', email: '' }),
      [f({ id: 'a', email: 'geral@acme.pt', telefone: '910000000' })],
    );
    assert.equal(r.email, 'geral@acme.pt');
    assert.equal(r.telefone, '910000000');
  });

  it('nunca sobrepõe um valor já preenchido', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm', nome: 'ACME', email: 'bom@acme.pt' }),
      [f({ id: 'a', email: 'antigo@acme.pt' })],
    );
    assert.equal(r.email, 'bom@acme.pt');
  });

  it('a primeira cópia não vazia ganha (ordem estável)', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm' }),
      [f({ id: 'a', telefone: '111' }), f({ id: 'b', telefone: '222' })],
    );
    assert.equal(r.telefone, '111');
  });

  it('une tags, projetos e gerentes sem repetir', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm', tags: ['VIP', 'Norte'], gerentes: ['Ana'] }),
      [f({ id: 'a', tags: ['VIP', 'Sul'], gerentes: ['Ana', 'Rui'] })],
    );
    assert.deepEqual([...r.tags!].sort(), ['Norte', 'Sul', 'VIP']);
    assert.deepEqual([...r.gerentes!].sort(), ['Ana', 'Rui']);
  });

  it('concatena contactos e situação (listas de itens)', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm', contactos: ['Ana — 910000000'] }),
      [f({ id: 'a', contactos: ['Rui — 920000000'] })],
    );
    assert.deepEqual(r.contactos, ['Ana — 910000000', 'Rui — 920000000']);
  });

  it('mantém o id da ficha que fica', () => {
    assert.equal(fundirFichas<Ficha>(f({ id: 'm' }), [f({ id: 'a' })]).id, 'm');
  });

  it('herda empresaId só quando está vazio', () => {
    assert.equal(fundirFichas<Ficha>(f({ id: 'm' }), [f({ id: 'a', empresaId: 'e1' })]).empresaId, 'e1');
    assert.equal(fundirFichas<Ficha>(f({ id: 'm', empresaId: 'e0' }), [f({ id: 'a', empresaId: 'e1' })]).empresaId, 'e0');
  });

  it('createdAt fica com o mais antigo (histórico real)', () => {
    const r = fundirFichas<Ficha>(
      f({ id: 'm', createdAt: 500 }),
      [f({ id: 'a', createdAt: 100 }), f({ id: 'b', createdAt: 900 })],
    );
    assert.equal(r.createdAt, 100);
  });

  it('sem cópias devolve a própria ficha', () => {
    const m = f({ id: 'm', nome: 'ACME', tags: ['X'] });
    const r = fundirFichas<Ficha>(m, []);
    assert.equal(r.nome, 'ACME');
    assert.deepEqual(r.tags, ['X']);
  });

  it('não muta a ficha original', () => {
    const m = f({ id: 'm', nome: 'ACME' });
    fundirFichas<Ficha>(m, [f({ id: 'a', email: 'x@y.pt' })]);
    assert.equal(m.email, undefined);
  });
});
