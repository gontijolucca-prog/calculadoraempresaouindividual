import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fimDoMes, mesesImi, mesesIuc, alertasDeEncargos } from './encargosAnuais';
import type { GabineteCliente } from './gabinete';

const cli = (encargosAnuais: GabineteCliente['encargosAnuais']): GabineteCliente => ({
  id: 'c1', nome: 'Empresa A', nif: '509123457', tipoEntidade: 'LDA', regimeIva: 'trimestral',
  estado: 'ativo', createdAt: 1, updatedAt: 1, encargosAnuais,
} as GabineteCliente);

const iuc = (id: string, mes: number, valor?: number) => ({ id, tipo: 'iuc' as const, descricao: id.toUpperCase(), mesMatricula: mes, valor });
const imi = (id: string, valor?: number) => ({ id, tipo: 'imi' as const, descricao: `Prédio ${id}`, valor });

describe('encargosAnuais — datas', () => {
  it('fim do mês em hora local', () => {
    assert.equal(new Date(fimDoMes(2026, 11)).getDate(), 30);
    assert.equal(new Date(fimDoMes(2026, 12)).getDate(), 31);
    assert.equal(new Date(fimDoMes(2026, 2)).getDate(), 28);
  });

  it('IUC 2026: mês da matrícula', () => {
    assert.deepEqual(mesesIuc(2026, 11, 0), [11]);
    assert.deepEqual(mesesIuc(2026, 3, 999), [3]);
  });

  it('IUC 2027: outubro, ou julho+outubro acima de 500 €', () => {
    assert.deepEqual(mesesIuc(2027, 4, 400), [10]);
    assert.deepEqual(mesesIuc(2027, 4, 600), [7, 10]);
  });

  it('IUC 2028+: abril conforme o total', () => {
    assert.deepEqual(mesesIuc(2028, 5, 80), [4]);
    assert.deepEqual(mesesIuc(2028, 5, 300), [4, 10]);
    assert.deepEqual(mesesIuc(2028, 5, 900), [4, 7, 10]);
  });

  it('IMI: 1, 2 ou 3 prestações', () => {
    assert.deepEqual(mesesImi(80), [5]);
    assert.deepEqual(mesesImi(300), [5, 11]);
    assert.deepEqual(mesesImi(900), [5, 8, 11]);
  });
});

describe('encargosAnuais — alertas', () => {
  it('2026: um alerta por veículo, no mês da matrícula', () => {
    const r = alertasDeEncargos(cli([iuc('aa', 11), iuc('bb', 3)]), 2026);
    assert.equal(r.length, 2);
    assert.equal(new Date(r[0].vencimento).getMonth() + 1, 11);
    assert.match(r[0].texto, /IUC 2026/);
  });

  it('2027+: um alerta por prestação com todos os veículos', () => {
    const r = alertasDeEncargos(cli([iuc('aa', 11, 400), iuc('bb', 3, 300)]), 2027);
    assert.equal(r.length, 2); // 700 € → julho + outubro
    assert.deepEqual(r.map(a => new Date(a.vencimento).getMonth() + 1), [7, 10]);
    assert.match(r[0].texto, /AA, BB/);
  });

  it('IMI: prestações pela soma dos prédios', () => {
    const r = alertasDeEncargos(cli([imi('p1', 200), imi('p2', 150)]), 2026);
    assert.equal(r.length, 2); // 350 € → maio + novembro
    assert.deepEqual(r.map(a => new Date(a.vencimento).getMonth() + 1), [5, 11]);
    assert.match(r[0].texto, /IMI 2026 \(1\/2\)/);
  });

  it('ids determinísticos: gerar duas vezes dá os mesmos', () => {
    const c = cli([iuc('aa', 11), imi('p1', 900)]);
    assert.deepEqual(alertasDeEncargos(c, 2026).map(a => a.id), alertasDeEncargos(c, 2026).map(a => a.id));
  });

  it('encargo inativo ou sem descrição não gera alertas', () => {
    const c = cli([
      { id: 'x', tipo: 'iuc', descricao: 'AA', mesMatricula: 1, ativo: false },
      { id: 'y', tipo: 'iuc', descricao: '   ' },
    ]);
    assert.deepEqual(alertasDeEncargos(c, 2026), []);
  });
});
