import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CAE_REV4 } from '../data/caeRev4';
import { carregarArt151, carregarAtividades, carregarCae, etiquetaCae, filtrarCae, type CaeItem } from './cae';

const lista: CaeItem[] = CAE_REV4.map(([codigo, descricao]) => ({ codigo, descricao }));

describe('cae — dados oficiais (INE Rev.4)', () => {
  it('tem as ~913 subclasses da revisão 4', () => {
    assert.ok(CAE_REV4.length > 880, `só ${CAE_REV4.length} entradas`);
  });

  it('todos os códigos são 5 dígitos e as descrições não estão vazias', () => {
    for (const [codigo, descricao] of CAE_REV4) {
      assert.match(codigo, /^\d{5}$/);
      assert.ok(descricao.trim().length > 3, `descrição curta em ${codigo}`);
    }
  });

  it('não há códigos repetidos', () => {
    assert.equal(new Set(CAE_REV4.map(([c]) => c)).size, CAE_REV4.length);
  });

  it('tem atividades comuns do escritório', () => {
    const porCodigo = new Map(CAE_REV4);
    assert.match(porCodigo.get('69201') || '', /contabilidade/i);
    assert.match(porCodigo.get('69101') || '', /jurídicas/i);
    assert.match(porCodigo.get('62201') || '', /consultoria em informática/i);
    assert.match(porCodigo.get('10711') || '', /panificação/i);
  });
});

describe('cae — pesquisa', () => {
  it('encontra pelo nome da profissão', () => {
    const r = filtrarCae(lista, 'panificação');
    assert.equal(r[0].codigo, '10711');
  });

  it('ignora acentos e maiúsculas', () => {
    assert.equal(filtrarCae(lista, 'PANIFICACAO')[0].codigo, '10711');
    assert.equal(filtrarCae(lista, 'contabilidade')[0].codigo, '69201');
  });

  it('encontra pelo código exato', () => {
    const r = filtrarCae(lista, '69201');
    assert.equal(r[0].codigo, '69201');
  });

  it('código parcial devolve o grupo todo', () => {
    const r = filtrarCae(lista, '6920');
    assert.ok(r.length >= 2);
    assert.ok(r.every(i => i.codigo.startsWith('692')));
  });

  it('termos múltiplos têm de bater todos', () => {
    const r = filtrarCae(lista, 'restaurantes tradicional');
    assert.equal(r[0].codigo, '56111');
  });

  it('sem resultados devolve vazio (não inventa)', () => {
    assert.deepEqual(filtrarCae(lista, 'astronauta de jardinagem'), []);
  });

  it('respeita o limite', () => {
    assert.ok(filtrarCae(lista, 'a', 5).length <= 5);
  });

  it('termo vazio devolve o início da lista', () => {
    assert.equal(filtrarCae(lista, '', 3).length, 3);
  });

  it('etiqueta mostra código e descrição', () => {
    assert.equal(etiquetaCae({ codigo: '10711', descricao: 'Panificação' }), '10711 — Panificação');
  });
});

describe('cae — catálogos combinados', () => {
  it('carrega o CAE Rev.4 marcado como cae', async () => {
    const l = await carregarCae();
    assert.equal(l.length, 913);
    assert.ok(l.every(i => i.tipo === 'cae'));
  });

  it('carrega a tabela do art. 151.º marcada como cirs', async () => {
    const l = await carregarArt151();
    assert.equal(l.length, 83);
    assert.ok(l.every(i => i.tipo === 'cirs'));
    assert.ok(l.some(i => i.codigo === '1001' && /Arquite/i.test(i.descricao)));
  });

  it('o catálogo combinado não perde entradas', async () => {
    const l = await carregarAtividades();
    assert.equal(l.length, 913 + 83);
  });

  it('a pesquisa encontra códigos do CIRS', async () => {
    const l = await carregarAtividades();
    const r = filtrarCae(l, 'advogados');
    assert.ok(r.length > 0);
    assert.equal(r[0].tipo, 'cirs');
  });
});
