import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fichasOrfas } from './mapaClientes';
import type { GabineteCliente } from './gabinete';

const cli = (o: Partial<GabineteCliente> & { id: string; nome: string }): GabineteCliente => ({
  nif: '', regimeIva: 'trimestral', tipoEntidade: 'LDA', createdAt: 1, updatedAt: 1, ...o,
} as GabineteCliente);

const NIF_A = '509123457'; // 9 dígitos, agrupável
const NIF_B = '510123453'; // 9 dígitos, agrupável

describe('fichasOrfas — órfãs da Lista de Empresas', () => {
  const ids = new Set(['e1', 'e2']);
  const nifs = new Set([NIF_A, NIF_B]);

  it('ficha ligada a empresa apagada é órfã (o NIF dela saiu do registo)', () => {
    const lista = [cli({ id: 'c1', nome: 'Apagada, Lda', nif: '599999918', empresaId: 'eX' })];
    assert.deepEqual(fichasOrfas(lista, ids, nifs).map(c => c.id), ['c1']);
  });

  it('ficha ligada a empresa viva não é órfã', () => {
    const lista = [cli({ id: 'c1', nome: 'Viva, Lda', nif: NIF_A, empresaId: 'e1' })];
    assert.deepEqual(fichasOrfas(lista, ids, nifs), []);
  });

  it('ficha sem empresaId mas com NIF no registo não é órfã (liga-se sozinha)', () => {
    const lista = [cli({ id: 'c1', nome: 'Por Ligar, Lda', nif: NIF_B })];
    assert.deepEqual(fichasOrfas(lista, ids, nifs), []);
  });

  it('empresaId morto mas NIF ainda no registo NÃO é órfã (podia religar-se)', () => {
    const lista = [cli({ id: 'c1', nome: 'Duplicada, Lda', nif: NIF_A, empresaId: 'eMORTA' })];
    assert.deepEqual(fichasOrfas(lista, ids, nifs), []);
  });

  it('sem empresaId e sem NIF no registo é órfã (demo/lixo)', () => {
    const lista = [
      cli({ id: 'c1', nome: 'Demo Qualquer' }),
      cli({ id: 'c2', nome: 'Outra, Lda', nif: '599999918' }),
    ];
    assert.deepEqual(fichasOrfas(lista, ids, nifs).map(c => c.id), ['c1', 'c2']);
  });

  it('NIF de preenchimento não conta como elo (999999990)', () => {
    const lista = [cli({ id: 'c1', nome: 'Consumidor Final', nif: '999999990' })];
    assert.deepEqual(fichasOrfas(lista, ids, new Set(['999999990'])).map(c => c.id), ['c1']);
  });

  it('ficha já na Lixeira nunca conta como órfã', () => {
    const lista = [cli({ id: 'c1', nome: 'Lixo, Lda', empresaId: 'eX', deletedAt: 123 })];
    assert.deepEqual(fichasOrfas(lista, ids, nifs), []);
  });
});
