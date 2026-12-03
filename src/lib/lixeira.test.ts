import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { separarDependentes, contarDependentes } from './lixeira';

const lista = [
  { id: 't1', clienteId: 'c1' },
  { id: 't2', clienteId: 'c2' },
  { id: 't3' }, // registo geral, sem cliente
  { id: 't4', clienteId: 'c1' },
];

describe('lixeira — dependentes de um cliente', () => {
  it('separa só os registos do cliente', () => {
    const { apagar, manter } = separarDependentes(lista, 'c1');
    assert.deepEqual(apagar.map(x => x.id), ['t1', 't4']);
    assert.deepEqual(manter.map(x => x.id), ['t2', 't3']);
  });

  it('não apaga registos sem cliente', () => {
    assert.equal(separarDependentes<{ id: string; clienteId?: string }>([{ id: 'x' }], 'c1').apagar.length, 0);
  });

  it('id vazio não apanha nada', () => {
    assert.equal(separarDependentes(lista, '').apagar.length, 0);
  });

  it('conta por coleção', () => {
    const r = contarDependentes(
      { tarefas: lista, cofre: [{ clienteId: 'c1' }, { clienteId: 'c2' }], documentos: [{ clienteId: 'c9' }] },
      'c1',
    );
    assert.deepEqual(r, { tarefas: 2, cofre: 1 });
  });
});
