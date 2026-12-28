import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { destaquesSalario, escolherDestaques, resultSimulacao } from './simResults';
import { calcSalarioLiquido, salarioParamsFromState } from './salario';

// ── resultSimulacao: tipo inválido ────────────────────────────────────
describe('resultSimulacao — tipo inválido', () => {
  it('returns [] for unknown tipo', () => assert.deepEqual(resultSimulacao('xyz', {}), []));
  it('returns [] for null state', () => assert.deepEqual(resultSimulacao('tax', null), []));
});

// ── resultSimulacao: salário ──────────────────────────────────────────
const fmtEur = (n: number) => new Intl.NumberFormat('pt-PT', {
  style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true,
}).format(Number.isFinite(n) ? n : 0);
const linha = (linhas: { label: string; valor: string }[], prefixo: string) =>
  linhas.find((l) => l.label.startsWith(prefixo));

describe('resultSimulacao — salário', () => {
  const base = {
    salarioBruto: 2000, estadoCivil: 'solteiro', nrDependentes: 0, localizacao: 'continente',
    duodecimos: false, subsidioAlimentacaoDiario: 6.15, tipoSubsidio: 'cartao', diasSubsidio: 22,
    irsJovem: false, anosAtividade: 0, idade: 0, taxaSeguroTrabalho: 1, deficiente: false,
  };
  it('returns [] when salarioBruto <= 0, negativo ou NaN', () => {
    for (const bruto of [0, -1, Number.NaN, undefined]) {
      assert.deepEqual(resultSimulacao('salario', { ...base, salarioBruto: bruto }), []);
    }
  });
  it('devolve o resultado detalhado (>= 10 linhas) com totais, encargos e anual', () => {
    const r = resultSimulacao('salario', base);
    assert.ok(r.length >= 10, `esperava >= 10 linhas, obteve ${r.length}`);
    const labels = r.map((x) => x.label);
    for (const esperado of [
      'Salário bruto', 'SS Trabalhador (11%)', 'Retenção IRS — Tabela I',
      'Subsídio de alimentação isento', 'Taxa efetiva de desconto', 'Acerto anual estimado (a receber)',
      'SS Patronal (23,75%)', 'Seguro de acidentes de trabalho (1 %)', 'Subtotal custo salarial',
      'Subsídio de alimentação (total)', 'Bruto anual', 'SS anual', 'IRS retido anual',
    ]) {
      assert.ok(labels.includes(esperado), `falta a linha "${esperado}"`);
    }
    for (const total of [
      'Total — Salário líquido mensal', 'Total — Custo Total Mensal', 'Total — Custo Total Anual', 'Total — Líquido anual',
    ]) {
      assert.ok(labels.includes(total), `falta o total "${total}"`);
    }
    // paridade com o motor (mesma fonte de parâmetros do ecrã)
    const calc = calcSalarioLiquido(salarioParamsFromState(base));
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(calc.salarioLiquido));
    assert.equal(linha(r, 'Total — Custo Total Mensal')!.valor, fmtEur(calc.custoEmpregadorReal));
    assert.equal(linha(r, 'Total — Custo Total Anual')!.valor, fmtEur(calc.totalAnual));
    assert.equal(linha(r, 'Total — Líquido anual')!.valor, fmtEur(calc.salarioLiquidoAnual));
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(1614.30));
  });
  it('diasSubsidio = 0 não é substituído por 22 (paridade)', () => {
    const s = { ...base, diasSubsidio: 0 };
    const r = resultSimulacao('salario', s);
    const calc = calcSalarioLiquido(salarioParamsFromState(s));
    assert.equal(salarioParamsFromState(s).diasSubsidio, 0);
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(calc.salarioLiquido));
    assert.equal(linha(r, 'Total — Custo Total Mensal')!.valor, fmtEur(calc.custoEmpregadorReal));
    assert.equal(calc.salarioLiquido.toFixed(2), '1479.00');
    assert.equal(calc.custoEmpregadorReal.toFixed(2), '2495.00');
    assert.equal(linha(r, 'Subsídio de alimentação isento'), undefined);
  });
  it('dependentes com deficiência e cônjuge com deficiência entram no cálculo (paridade ecrã/PDF)', () => {
    const s = {
      ...base, salarioBruto: 2500, estadoCivil: 'casado_1titular', nrDependentes: 2, localizacao: 'madeira',
      duodecimos: true, subsidioAlimentacaoDiario: 12, irsJovem: true, anosAtividade: 2, idade: 28,
      taxaSeguroTrabalho: 1.5, nrDependentesDeficientes: 1, conjugeDeficiente: true,
    };
    const r = resultSimulacao('salario', s);
    const calc = calcSalarioLiquido(salarioParamsFromState(s));
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(calc.salarioLiquido));
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(2856.11));
    assert.equal(linha(r, 'Total — Custo Total Mensal')!.valor, fmtEur(3395.25));
    assert.equal(linha(r, 'Retenção IRS — Tabela III')!.valor, `- ${fmtEur(0)}`);
    assert.ok(linha(r, 'Duodécimos férias/Natal (2/12)'));
    assert.ok(linha(r, 'Subsídio de alimentação tributável'));
    // duodécimos: sem retenção autónoma sobre subsídios; retenção = 0 neste cenário
    assert.equal(calc.tabelaRetencao, 'III');
  });
  it('IRS Jovem com isenção efetiva mostra a linha própria', () => {
    const s = { ...base, salarioBruto: 1500, duodecimos: true, subsidioAlimentacaoDiario: 6, irsJovem: true, idade: 25, anosAtividade: 0 };
    const r = resultSimulacao('salario', s);
    const calc = calcSalarioLiquido(salarioParamsFromState(s));
    assert.ok(calc.irsJovemIsencao > 0);
    assert.equal(linha(r, 'IRS Jovem')!.valor, `+ ${fmtEur(calc.irsJovemIsencao)}`);
    assert.equal(linha(r, 'Retenção IRS — Tabela I')!.valor, `- ${fmtEur(0)}`);
  });
  it('deficiente usa tabela IV–VII e reflete-se no resultado', () => {
    const s = { ...base, salarioBruto: 8000, estadoCivil: 'casado_2titulares', nrDependentes: 3, taxaSeguroTrabalho: 2, deficiente: true };
    const r = resultSimulacao('salario', s);
    const calc = calcSalarioLiquido(salarioParamsFromState(s));
    assert.equal(calc.tabelaRetencao, 'VI');
    assert.ok(linha(r, 'Retenção IRS — Tabela VI'));
    assert.equal(linha(r, 'Total — Salário líquido mensal')!.valor, fmtEur(calc.salarioLiquido));
  });
  it('destaques do salário: 3 cartões distintos, sem duplicados', () => {
    const d = destaquesSalario(base);
    assert.equal(d.length, 3);
    assert.deepEqual(d.map((x) => x.label), ['Líquido mensal', 'Custo empregador mensal', 'Custo total anual']);
    assert.equal(new Set(d.map((x) => x.label)).size, d.length);
    assert.equal(d[0].valor, fmtEur(1614.30));
    assert.deepEqual(destaquesSalario({ ...base, salarioBruto: 0 }), []);
  });
  it('escolherDestaques elimina rótulos repetidos antes de escolher', () => {
    const escolhidos = escolherDestaques([
      { label: 'Líquido mensal', valor: '100,00 €' },
      { label: 'Líquido mensal', valor: '100,00 €' },
      { label: 'Custo empregador', valor: '200,00 €' },
      { label: 'Total anual', valor: '2 400,00 €' },
    ]);
    assert.equal(escolhidos.length, 3);
    assert.equal(new Set(escolhidos.map((x) => x.label)).size, 3);
    assert.equal(escolherDestaques([{ label: 'X', valor: '1 €' }]).length, 1);
  });
});

// ── resultSimulacao: selfss ───────────────────────────────────────────
describe('resultSimulacao — selfss', () => {
  it('returns isento for primeiroAno', () => {
    const r = resultSimulacao('selfss', { income: 30000, tipoRendimento: 'servicos', primeiroAno: true });
    assert.ok(r.some(x => x.valor.includes('Isento')));
  });
  it('returns mensal for non-primeiroAno', () => {
    const r = resultSimulacao('selfss', { income: 30000, tipoRendimento: 'servicos', primeiroAno: false });
    assert.ok(r.some(x => x.valor.includes('€')));
  });
});

// ── resultSimulacao: ticket ───────────────────────────────────────────
describe('resultSimulacao — ticket', () => {
  it('returns 2 items', () => {
    const r = resultSimulacao('ticket', { employees: 5, ticketValue: 7.63, daysPerMonth: 22, months: 12 });
    assert.equal(r.length, 2);
    assert.ok(r[0].valor.includes('€'));
  });
});

// ── resultSimulacao: previsa ──────────────────────────────────────────
describe('resultSimulacao — previsa', () => {
  it('returns [] when no data', () => assert.deepEqual(resultSimulacao('previsa', {}), []));
  it('returns items when RAI provided', () => {
    const r = resultSimulacao('previsa', { c701_rai: 50000 });
    assert.ok(r.length >= 1);
    assert.ok(r[0].valor.includes('€'));
  });
});
