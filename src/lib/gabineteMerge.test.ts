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

describe('gabineteMerge — configuração por cliente', () => {
  type Cfg = {
    id: string;
    obrigacoesAtivas?: string[];
    mapas?: { controlo?: { id: string; labelShort: string }[]; rh?: { id: string; labelShort: string }[] };
  };

  it('une obrigações ativas quando as duas fichas têm lista', () => {
    const r = fundirFichas<Cfg>(
      { id: 'm', obrigacoesAtivas: ['iva'] },
      [{ id: 'a', obrigacoesAtivas: ['iva', 'ies'] }],
    );
    assert.deepEqual(r.obrigacoesAtivas, ['iva', 'ies']);
  });

  it('se uma ficha não tem lista, fica "todas" (não restringe)', () => {
    const r = fundirFichas<Cfg>(
      { id: 'm' },
      [{ id: 'a', obrigacoesAtivas: ['iva'] }],
    );
    assert.equal(r.obrigacoesAtivas, undefined);
  });

  it('se a ficha que fica tem lista e a outra não, fica "todas"', () => {
    const r = fundirFichas<Cfg>(
      { id: 'm', obrigacoesAtivas: ['iva'] },
      [{ id: 'a' }],
    );
    assert.equal(r.obrigacoesAtivas, undefined);
  });

  it('une pilares próprios sem repetir ids', () => {
    const r = fundirFichas<Cfg>(
      { id: 'm', mapas: { controlo: [{ id: 'vendas', labelShort: 'Vendas' }] } },
      [{ id: 'a', mapas: { controlo: [{ id: 'vendas', labelShort: 'Vendas' }, { id: 'compras', labelShort: 'Compras' }] } }],
    );
    assert.deepEqual(r.mapas?.controlo?.map(p => p.id), ['vendas', 'compras']);
  });

  it('sem configuração própria na ficha que fica, não adota a da cópia', () => {
    const r = fundirFichas<Cfg>(
      { id: 'm' },
      [{ id: 'a', mapas: { controlo: [{ id: 'vendas', labelShort: 'Vendas' }] } }],
    );
    assert.equal(r.mapas, undefined);
  });
});

describe('gabineteMerge — NIF em conflito', () => {
  type F = { id: string; nif?: string; orientacoes?: string; nifsAlternativos?: string[] };
  it('guarda os dois NIFs e deixa nota para confirmar', () => {
    const r = fundirFichas<F>(
      { id: 'a', nif: '518123456' },
      [{ id: 'b', nif: '518599744' }],
    );
    assert.deepEqual(r.nifsAlternativos, ['518123456', '518599744']);
    assert.equal(r.nif, '518123456');
    assert.ok((r.orientacoes || '').includes('518599744'));
    assert.ok((r.orientacoes || '').includes('Confirmar'));
  });

  it('com o mesmo NIF não cria nota', () => {
    const r = fundirFichas<F>({ id: 'a', nif: '518123456' }, [{ id: 'b', nif: '518123456' }]);
    assert.equal(r.nifsAlternativos, undefined);
    assert.equal(r.orientacoes, undefined);
  });

  it('não duplica a nota se a fusão for repetida', () => {
    const uma = fundirFichas<F>({ id: 'a', nif: '518123456', orientacoes: 'x' }, [{ id: 'b', nif: '518599744' }]);
    const duas = fundirFichas<F>(uma, [{ id: 'c', nif: '518123456' }]);
    const ocorrencias = (duas.orientacoes || '').split('NIF alternativo encontrado na fusão').length - 1;
    assert.equal(ocorrencias, 1);
  });
});
