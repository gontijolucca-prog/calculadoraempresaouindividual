import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { clientesUnicos, filtrarClientesBase, nifDigitos, nomeGestor, ordenarClientes, resolverClientesEmRegistos, unirObrigacoesAtivas, semRegistosApagados } from './mapaClientes';
import type { GabineteCliente } from './gabinete';

const cli = (o: Partial<GabineteCliente> & { id: string; nome: string }): GabineteCliente => ({
  nif: '', regimeIva: 'trimestral', tipoEntidade: 'LDA', createdAt: 1, updatedAt: 1, ...o,
} as GabineteCliente);

describe('mapaClientes — ordem alfabética', () => {
  it('ordena sem distinguir maiúsculas nem acentos', () => {
    const l = [{ nome: 'zebra' }, { nome: 'Ávila' }, { nome: 'Beta' }, { nome: 'álvaro' }];
    assert.deepEqual(ordenarClientes(l).map(x => x.nome), ['álvaro', 'Ávila', 'Beta', 'zebra']);
  });

  it('não altera a lista original', () => {
    const l = [{ nome: 'b' }, { nome: 'a' }];
    ordenarClientes(l);
    assert.equal(l[0].nome, 'b');
  });
});

describe('mapaClientes — fantasmas duplicados', () => {
  const base = { nif: '509123457', regimeIva: 'trimestral' as const, tipoEntidade: 'LDA' as const };

  it('5 cópias do mesmo NIF ficam numa linha + grupo para fundir', () => {
    const lista = [1, 2, 3, 4, 5].map(i => cli({ id: `c${i}`, nome: 'Mykola & Vasyl, Lda', ...base }));
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.duplicados.length, 4);
    assert.equal(r.grupos.length, 1);
    assert.equal(r.grupos[0].apagar.length, 4);
  });

  it('fica a ficha mais completa, não a primeira', () => {
    const lista = [
      cli({ id: 'pobre', nome: 'ACME', ...base }),
      cli({ id: 'rica', nome: 'ACME', ...base, email: 'a@acme.pt', telefone: '912345678', caes: '62020', empresaId: 'e1' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis[0].id, 'rica');
    assert.deepEqual(r.grupos[0].apagar.map(c => c.id), ['pobre']);
  });

  it('NIF inválido ou vazio nunca esconde fichas', () => {
    const lista = [
      cli({ id: 'a', nome: 'Sem NIF 1', nif: '' }),
      cli({ id: 'b', nome: 'Sem NIF 2', nif: '' }),
      cli({ id: 'c', nome: 'NIF curto', nif: '12345' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 3);
    assert.equal(r.grupos.length, 0);
  });

  it('NIF de preenchimento (123456789) nunca esconde clientes', () => {
    const lista = [
      cli({ id: 'a', nome: 'Cliente A', ...base, nif: '123456789' }),
      cli({ id: 'b', nome: 'Cliente B', ...base, nif: '123456789' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 2);
    assert.equal(r.grupos.length, 0);
  });

  it('NIFs errados DIFERENTES nunca escondem clientes', () => {
    const lista = [
      cli({ id: 'a', nome: 'Cliente A', ...base, nif: '509123450' }),
      cli({ id: 'b', nome: 'Cliente B', ...base, nif: '509123451' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 2);
    assert.equal(r.grupos.length, 0);
  });

  it('o MESMO NIF com checksum errado continua a ser o mesmo cliente', () => {
    const lista = [
      cli({ id: 'a', nome: 'Cliente A', ...base, nif: '509123450' }),
      cli({ id: 'b', nome: 'Cliente A', ...base, nif: '509 123 450' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.grupos.length, 1);
  });

  it('cópia sem NIF com o mesmo nome de um único cliente com NIF colapsa', () => {
    const lista = [
      cli({ id: 'com-nif', nome: 'Atlântico, Lda', ...base }),
      cli({ id: 'sem-nif', nome: 'Atlântico, Lda', nif: '' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.visiveis[0].id, 'com-nif');
    assert.equal(r.idUnico.get('sem-nif'), 'com-nif');
  });

  it('cópia sem NIF liga por email mesmo com nome diferente', () => {
    const lista = [
      cli({ id: 'com-nif', nome: 'Atlântico, Lda', ...base, email: 'geral@atlantico.pt' }),
      cli({ id: 'sem-nif', nome: 'Atlântico', nif: '', email: 'GERAL@atlantico.pt' }),
    ];
    assert.equal(clientesUnicos(lista).visiveis.length, 1);
  });

  it('sem NIF: mesmo nome e email colapsa; emails diferentes não', () => {
    const iguais = [
      cli({ id: 'a', nome: 'Padaria Central', nif: '', email: 'x@padaria.pt' }),
      cli({ id: 'b', nome: 'Padaria Central', nif: '', email: 'x@padaria.pt' }),
    ];
    assert.equal(clientesUnicos(iguais).visiveis.length, 1);
    const diferentes = [
      cli({ id: 'a', nome: 'Padaria Central', nif: '', email: 'x@padaria.pt' }),
      cli({ id: 'b', nome: 'Padaria Central', nif: '', email: 'y@padaria.pt' }),
    ];
    assert.equal(clientesUnicos(diferentes).visiveis.length, 2);
  });

  it('pessoas com o mesmo nome e NIFs diferentes são clientes distintos', () => {
    const lista = [
      cli({ id: 'a', nome: 'Maria Silva', nif: '509123457' }),
      cli({ id: 'b', nome: 'Maria Silva', nif: '518123456' }),
    ];
    assert.equal(clientesUnicos(lista).visiveis.length, 2);
  });

  it('empresas com o mesmo nome e NIFs diferentes são o mesmo cliente (conflito assinalado)', () => {
    const lista = [
      cli({ id: 'a', nome: 'Mykola & Vasyl, Lda', nif: '518123456' }),
      cli({ id: 'b', nome: 'Mykola & Vasyl, Lda', nif: '518599744' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.grupos.length, 1);
    assert.equal(r.grupos[0].conflitoNif, true);
    assert.deepEqual([...(r.grupos[0].nifs || [])].sort(), ['518123456', '518599744']);
  });

  it('mistura realista: uma com NIF e duas sem NIF ficam numa só linha', () => {
    const lista = [
      cli({ id: 'boa', nome: 'Sandrine, Lda', ...base, email: 'geral@sandrine.pt' }),
      cli({ id: 'sem1', nome: 'Sandrine Lda', nif: '' }),
      cli({ id: 'sem2', nome: 'SANDRINE, LDA', nif: '', email: 'geral@sandrine.pt' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.visiveis[0].id, 'boa');
    assert.equal(r.idUnico.get('sem1'), 'boa');
    assert.equal(r.idUnico.get('sem2'), 'boa');
  });

  it('NIF com prefixo +351 conta como o mesmo', () => {
    const lista = [
      cli({ id: 'a', nome: 'ACME', ...base }),
      cli({ id: 'b', nome: 'ACME', nif: '+351 509 123 457' }),
    ];
    assert.equal(clientesUnicos(lista).visiveis.length, 1);
  });

  it('pontuação diferente não separa o mesmo nome', () => {
    const lista = [
      cli({ id: 'a', nome: 'Sandrine, Lda', nif: '' }),
      cli({ id: 'b', nome: 'Sandrine Lda', nif: '' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.grupos[0].fraco, true);
  });

  it('nome genérico não agrupa clientes diferentes', () => {
    const lista = [
      cli({ id: 'a', nome: 'Cliente', nif: '' }),
      cli({ id: 'b', nome: 'Cliente', nif: '' }),
      cli({ id: 'c', nome: 'Consumidor Final', nif: '' }),
      cli({ id: 'd', nome: 'Consumidor Final', nif: '' }),
    ];
    assert.equal(clientesUnicos(lista).visiveis.length, 4);
  });

  it('sem NIF nem contacto: mesmo nome colapsa mas fica marcado como fraco', () => {
    const lista = [
      cli({ id: 'a', nome: 'Maria Santos', nif: '' }),
      cli({ id: 'b', nome: 'Maria Santos', nif: '' }),
    ];
    const r = clientesUnicos(lista);
    assert.equal(r.visiveis.length, 1);
    assert.equal(r.grupos[0].fraco, true);
    assert.equal(r.grupos[0].motivo, 'nome');
  });

  it('NIF com pontuação conta como o mesmo', () => {
    const lista = [
      cli({ id: 'a', nome: 'ACME', ...base, nif: '509 123 457' }),
      cli({ id: 'b', nome: 'ACME', ...base }),
    ];
    assert.equal(clientesUnicos(lista).visiveis.length, 1);
  });

  it('clientes apagados (lixeira) não aparecem', () => {
    const lista = [cli({ id: 'a', nome: 'A', ...base }), cli({ id: 'b', nome: 'B', nif: '501111115', deletedAt: 9 })];
    const r = clientesUnicos(lista);
    assert.deepEqual(r.visiveis.map(c => c.id), ['a']);
  });

  it('devolve os visíveis já ordenados', () => {
    const r = clientesUnicos([cli({ id: 'z', nome: 'Zeta' }), cli({ id: 'a', nome: 'Alfa' })]);
    assert.deepEqual(r.visiveis.map(c => c.id), ['a', 'z']);
  });

  it('nifDigitos limpa tudo o que não é número', () => {
    assert.equal(nifDigitos('509.123.457'), '509123457');
    assert.equal(nifDigitos(undefined), '');
  });
});

describe('mapaClientes — filtro Gestor', () => {
  const colabs = [{ id: 'col_1', nome: 'Maria Silva' }];
  const lista = [
    cli({ id: 'a', nome: 'Alfa', responsavelInterno: { nome: 'Maria Silva', initials: 'MS' } }),
    cli({ id: 'b', nome: 'Beta', supervisor: { nome: 'João Costa', initials: 'JC' } }),
    cli({ id: 'c', nome: 'Gama', responsavelId: 'col_1' } as never),
  ];

  it('encontra por nome do responsável (fichas antigas)', () => {
    const r = filtrarClientesBase(lista, { gestorId: 'col_1', gestorNome: nomeGestor(colabs, 'col_1') });
    assert.deepEqual(r.map(c => c.id), ['a', 'c']);
  });

  it('não devolve lista vazia quando o nome existe na ficha', () => {
    const r = filtrarClientesBase(lista, { gestorId: 'col_1', gestorNome: 'Maria Silva' });
    assert.ok(r.length > 0);
  });

  it('não confunde nomes por substring ("Ana Silva" ≠ "Joana Silva")', () => {
    const l = [
      cli({ id: 'ana', nome: 'Cliente A', responsavelInterno: { nome: 'Ana Silva', initials: 'AS' } }),
      cli({ id: 'joana', nome: 'Cliente J', responsavelInterno: { nome: 'Joana Silva', initials: 'JS' } }),
    ];
    const r = filtrarClientesBase(l, { gestorId: 'col_2', gestorNome: 'Ana Silva' });
    assert.deepEqual(r.map(c => c.id), ['ana']);
  });

  it('ignora acentos e maiúsculas no nome do gestor', () => {
    const l = [cli({ id: 'x', nome: 'X', responsavelInterno: { nome: 'João Costa', initials: 'JC' } })];
    assert.deepEqual(
      filtrarClientesBase(l, { gestorId: 'col_3', gestorNome: 'JOAO COSTA' }).map(c => c.id),
      ['x'],
    );
  });

  it('ids gravados nas fichas também contam', () => {
    const r = filtrarClientesBase(lista, { gestorId: 'col_1' });
    assert.deepEqual(r.map(c => c.id), ['c']);
  });

  it('pesquisa por texto apanha nome, NIF, email e CAE', () => {
    const l = [cli({ id: 'x', nome: 'Padaria Central', nif: '501222332', caes: '10711', caeDescricao: 'Panificação' })];
    assert.equal(filtrarClientesBase(l, { texto: 'padaria' }).length, 1);
    assert.equal(filtrarClientesBase(l, { texto: '501222' }).length, 1);
    assert.equal(filtrarClientesBase(l, { texto: 'panifica' }).length, 1);
    assert.equal(filtrarClientesBase(l, { texto: 'restaurante' }).length, 0);
  });

  it('regime e grupo combinam', () => {
    const l = [
      cli({ id: 'm', nome: 'Mensal', regimeIva: 'mensal', tags: ['VIP'] } as never),
      cli({ id: 't', nome: 'Trim', regimeIva: 'trimestral', tags: ['VIP'] } as never),
    ];
    assert.deepEqual(filtrarClientesBase(l, { regime: 'mensal' }).map(c => c.id), ['m']);
    assert.deepEqual(filtrarClientesBase(l, { grupo: 'VIP' }).map(c => c.id), ['m', 't']);
  });
});

describe('mapaClientes — registos com id de cópia', () => {
  const mapa = new Map([['ghost', 'keeper']]);
  it('tarefas/obrigações da cópia passam para a ficha que fica', () => {
    const r = resolverClientesEmRegistos([
      { id: 't1', clienteId: 'ghost' },
      { id: 't2', clienteId: 'outro' },
      { id: 't3' },
    ], mapa);
    assert.deepEqual(r.map(x => [x.id, x.clienteId]), [['t1', 'keeper'], ['t2', 'outro'], ['t3', undefined]]);
  });

  it('sem mapa devolve a mesma lista (sem copiar)', () => {
    const lista = [{ id: 't1', clienteId: 'ghost' }];
    assert.equal(resolverClientesEmRegistos(lista, new Map()), lista);
  });
});

describe('mapaClientes — obrigações ativas antes de fundir', () => {
  it('une as listas das cópias', () => {
    const r = unirObrigacoesAtivas(
      cli({ id: 'a', obrigacoesAtivas: ['iva'] } as never),
      [cli({ id: 'b', obrigacoesAtivas: ['iva', 'ss'] } as never)],
    );
    assert.deepEqual(r.obrigacoesAtivas, ['iva', 'ss']);
  });

  it('se uma cópia não tem lista (= todas), o resultado é todas', () => {
    const r = unirObrigacoesAtivas(
      cli({ id: 'a', obrigacoesAtivas: ['iva'] } as never),
      [cli({ id: 'b' } as never)],
    );
    assert.equal(r.obrigacoesAtivas, undefined);
  });
});

describe('mapaClientes — registos de fichas apagadas', () => {
  it('esconde o que aponta para fichas na Lixeira, mantém o resto', () => {
    const lista = [
      { id: 't1', clienteId: 'c1' },
      { id: 't2', clienteId: 'c2' },
      { id: 't3' },
    ];
    const r = semRegistosApagados(lista, new Set(['c1']));
    assert.deepEqual(r.map(x => x.id), ['t2', 't3']);
  });

  it('sem apagados devolve a mesma lista', () => {
    const lista = [{ id: 't1', clienteId: 'c1' }];
    assert.equal(semRegistosApagados(lista, new Set()), lista);
  });
});
