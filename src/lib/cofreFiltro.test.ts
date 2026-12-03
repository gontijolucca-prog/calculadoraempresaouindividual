import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filtrarCofre } from './cofreFiltro';

type Entrada = { id: string; titulo?: string; username?: string; clienteId?: string; clienteNome?: string; categoria?: string; url?: string; notas?: string };
const e = (o: Partial<Entrada> & { id: string }): Entrada => ({ categoria: 'OUTRO', ...o });

const lista = [
  e({ id: '1', titulo: 'Portal das Finanças', clienteId: 'c1', clienteNome: 'Recofatima', username: '501234567', url: 'https://www.portaldasfinancas.gov.pt' }),
  e({ id: '2', titulo: 'TOConline', clienteId: 'c2', clienteNome: 'Mykola', username: 'mykola', notas: 'Acesso do sócio' }),
  e({ id: '3', titulo: 'Banco antigo', clienteNome: 'Recofatima', username: 'antigo' }), // sem clienteId
  e({ id: '4', titulo: 'Email pessoal', notas: 'recuperação por telefone' }),
];

describe('cofreFiltro — pesquisa', () => {
  it('procura no título', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'financas' }).map(x => x.id), ['1']);
  });

  it('procura no utilizador', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'mykola' }).map(x => x.id), ['2']);
  });

  it('procura no nome do cliente', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'recofatima' }).map(x => x.id), ['3', '1']);
  });

  it('procura na URL', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'portaldasfinancas' }).map(x => x.id), ['1']);
  });

  it('procura nas notas (bug corrigido)', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'sócio' }).map(x => x.id), ['2']);
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'telefone' }).map(x => x.id), ['4']);
  });

  it('ignora maiúsculas e acentos não quebram', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'FINANCAS' }).map(x => x.id), ['1']);
  });

  it('sem resultados devolve vazio', () => {
    assert.deepEqual(filtrarCofre(lista, { pesquisa: 'inexistente' }), []);
  });
});

describe('cofreFiltro — cliente', () => {
  it('filtra pelo id', () => {
    assert.deepEqual(filtrarCofre(lista, { clienteId: 'c2', clienteNome: 'Mykola' }).map(x => x.id), ['2']);
  });

  it('apanha entradas antigas só com o nome (bug corrigido)', () => {
    const r = filtrarCofre(lista, { clienteId: 'c1', clienteNome: 'Recofatima' });
    assert.deepEqual(r.map(x => x.id), ['3', '1']);
  });

  it('resolve ids fantasma para a ficha que fica', () => {
    const mapa = new Map([['fantasma', 'c1']]);
    const comFantasma = [...lista, e({ id: '5', titulo: 'SS Direta', clienteId: 'fantasma', clienteNome: 'Recofatima' })];
    const r = filtrarCofre(comFantasma, { clienteId: 'c1', clienteNome: 'Recofatima', idUnico: mapa });
    assert.deepEqual(r.map(x => x.id), ['3', '1', '5']);
  });

  it('não mistura clientes diferentes', () => {
    assert.deepEqual(filtrarCofre(lista, { clienteId: 'c1', clienteNome: 'Recofatima' }).some(x => x.id === '2'), false);
  });
});

describe('cofreFiltro — ordem', () => {
  it('ordena por título', () => {
    assert.deepEqual(filtrarCofre(lista, {}).map(x => x.titulo), ['Banco antigo', 'Email pessoal', 'Portal das Finanças', 'TOConline']);
  });
});
