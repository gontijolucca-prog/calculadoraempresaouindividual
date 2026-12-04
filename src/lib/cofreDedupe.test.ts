// Testes da deteção de entradas duplicadas no Cofre (lógica pura, sem Firebase).
// Correr: node --import tsx src/lib/cofreDedupe.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gruposCofreDuplicadas, idsCofreDuplicadasParaApagar, resumoCofreDuplicadas } from './cofreDedupe';
import type { CofreItemMin } from './cofreDedupe';

const c = (over: Partial<CofreItemMin> & { id: string }): CofreItemMin => ({
  titulo: 'AT - Recofatima',
  categoria: 'AT',
  clienteId: 'cli1',
  clienteNome: 'Recofatima',
  username: '500123456',
  segredo: '',
  cipher: { ciphertext: 'x' },
  updatedAt: 1000,
  ...over,
});

describe('gruposCofreDuplicadas', () => {
  it('agrupa mesmo cliente + serviço + título', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a' }),
      c({ id: 'b' }),
      c({ id: 'c', titulo: 'Portal das Finanças', categoria: 'OUTRO' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.deepEqual(grupos[0].entradas.map((e) => e.id).sort(), ['a', 'b']);
    assert.equal(grupos[0].apagar.length, 1);
  });

  it('ignora acentos, pontuação e maiúsculas', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a', titulo: 'AT - Recofátima' }),
      c({ id: 'b', titulo: 'at recofatima' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.deepEqual(grupos[0].apagar.map((e) => e.id), ['b']);
  });

  it('não junta clientes diferentes', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a' }),
      c({ id: 'b', clienteId: 'cli2', clienteNome: 'Outra' }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('não junta serviços/categorias diferentes', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a', categoria: 'AT' }),
      c({ id: 'b', categoria: 'BANCO' }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('não junta contas com utilizadores diferentes', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a', username: '111' }),
      c({ id: 'b', username: '222' }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('junta quando um dos utilizadores está vazio', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a', username: '111' }),
      c({ id: 'b', username: '' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].manter.id, 'a');
  });

  it('mantém a entrada mais completa e recente', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'velha', cipher: undefined, segredo: '', updatedAt: 2000 }),
      c({ id: 'completa', cipher: { ciphertext: 'x' }, url: 'https://x.pt', updatedAt: 500 }),
      c({ id: 'igual-recente', cipher: { ciphertext: 'x' }, url: 'https://x.pt', updatedAt: 9000 }),
    ]);
    assert.equal(grupos[0].manter.id, 'igual-recente');
    assert.deepEqual(grupos[0].apagar.map((e) => e.id).sort(), ['completa', 'velha']);
  });

  it('ignora entradas sem título e não apaga a última de um grupo', () => {
    const grupos = gruposCofreDuplicadas([
      c({ id: 'a', titulo: '' }),
      c({ id: 'b', titulo: '' }),
      c({ id: 'solo' }),
    ]);
    assert.equal(grupos.length, 0);
    assert.deepEqual(idsCofreDuplicadasParaApagar([c({ id: 'x' })]), []);
  });
});

describe('resumoCofreDuplicadas', () => {
  it('conta as entradas a apagar, não os grupos', () => {
    const grupos = gruposCofreDuplicadas([c({ id: 'a' }), c({ id: 'b' }), c({ id: 'c' })]);
    assert.equal(grupos.length, 1);
    assert.equal(resumoCofreDuplicadas(grupos), '2 duplicadas');
    assert.equal(resumoCofreDuplicadas([]), '');
  });
});

describe('cofreDedupe — sites diferentes', () => {
  it('mesmo título com sites diferentes não é duplicado', () => {
    const grupos = gruposCofreDuplicadas([
      { id: '1', titulo: 'Portal', categoria: 'FISCAL', clienteId: 'c1', username: 'a', url: 'https://financas.pt', segredo: 'x' },
      { id: '2', titulo: 'Portal', categoria: 'FISCAL', clienteId: 'c1', username: 'a', url: 'https://seg-social.pt', segredo: 'y' },
    ]);
    assert.equal(grupos.length, 0);
  });

  it('mesmo site e mesmo utilizador continua a ser duplicado', () => {
    const grupos = gruposCofreDuplicadas([
      { id: '1', titulo: 'Portal', categoria: 'FISCAL', clienteId: 'c1', username: 'a', url: 'https://financas.pt', segredo: 'x' },
      { id: '2', titulo: 'Portal', categoria: 'FISCAL', clienteId: 'c1', username: 'a', url: 'https://financas.pt/', segredo: 'y' },
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].apagar.length, 1);
  });
});

describe('cofreDedupe — ids fantasma', () => {
  const a = { id: 'a', titulo: 'Portal', categoria: 'AT', clienteId: 'ghost', username: 'x', url: 'https://x.pt', segredo: '1' };
  const b = { id: 'b', titulo: 'Portal', categoria: 'AT', clienteId: 'keeper', username: 'x', url: 'https://x.pt', segredo: '2' };

  it('sem mapa de ids são clientes diferentes', () => {
    assert.equal(gruposCofreDuplicadas([a, b]).length, 0);
  });

  it('com o mapa ghost→keeper são a mesma conta', () => {
    const r = gruposCofreDuplicadas([a, b], new Map([['ghost', 'keeper']]));
    assert.equal(r.length, 1);
    assert.equal(r[0].apagar.length, 1);
  });
});

describe('cofreDedupe — imagem conta como conteúdo', () => {
  it('não apaga uma entrada sem imagem quando a outra tem mapa de códigos', () => {
    const grupos = gruposCofreDuplicadas([
      { id: 'sem', titulo: 'Banco', categoria: 'BANCO', clienteId: 'c1', username: '', segredo: 'x' },
      { id: 'com', titulo: 'Banco', categoria: 'BANCO', clienteId: 'c1', username: '', segredo: '', imagem: { bytes: 1000 } },
    ]);
    assert.equal(grupos.length, 0);
  });

  it('duas entradas com imagem continuam a poder ser deduplicadas', () => {
    const grupos = gruposCofreDuplicadas([
      { id: 'a', titulo: 'Banco', categoria: 'BANCO', clienteId: 'c1', username: '', segredo: '', imagem: { bytes: 1000 }, updatedAt: 1000 },
      { id: 'b', titulo: 'Banco', categoria: 'BANCO', clienteId: 'c1', username: '', segredo: '', imagem: { bytes: 2000 }, updatedAt: 2000 },
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].manter.id, 'b');
  });
});
