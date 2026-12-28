// Paridade ecrã ↔ PDF, parâmetros legíveis e gate do PDF de Salário Líquido.
// Correr: node --import tsx src/lib/simSalarioPdf.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { calcSalarioLiquido, salarioParamsFromState } from './salario';
import { resultSimulacao, destaquesSalario } from './simResults';
import { detailSimulacao } from './simSummary';
import { isSimReady } from './simRequired';
import { SimulatorPrintButton, SimulatorPrintProvider } from '../SimulatorPrint';

const fmtEur = (n: number) => new Intl.NumberFormat('pt-PT', {
  style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true,
}).format(Number.isFinite(n) ? n : 0);
const norm = (s: string) => s.replace(/\u00a0/g, ' ');
const valor = (linhas: { label: string; valor: string }[], label: string) => linhas.find((l) => l.label === label)?.valor;

const base = {
  salarioBruto: 2000, estadoCivil: 'solteiro', nrDependentes: 0, localizacao: 'continente',
  duodecimos: false, subsidioAlimentacaoDiario: 6.15, tipoSubsidio: 'cartao', diasSubsidio: 22,
  irsJovem: false, anosAtividade: 0, idade: 0, taxaSeguroTrabalho: 1, deficiente: false,
};

describe('salarioParamsFromState — fronteiras', () => {
  it('diasSubsidio: 0 é válido; ausente/NaN/Infinity caem em 22', () => {
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: 0 }).diasSubsidio, 0);
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: 22 }).diasSubsidio, 22);
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: undefined }).diasSubsidio, 22);
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: Number.NaN }).diasSubsidio, 22);
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: Number.POSITIVE_INFINITY }).diasSubsidio, 22);
    assert.equal(salarioParamsFromState({ ...base, diasSubsidio: -5 }).diasSubsidio, 0);
  });
  it('dependentesDeficientes é inteiro >= 0; conjugeDeficiente e deficiente são booleanos', () => {
    assert.equal(salarioParamsFromState({ ...base, nrDependentesDeficientes: 2.9 }).dependentesDeficientes, 2);
    assert.equal(salarioParamsFromState({ ...base, nrDependentesDeficientes: -1 }).dependentesDeficientes, 0);
    assert.equal(salarioParamsFromState({ ...base, nrDependentesDeficientes: Number.NaN }).dependentesDeficientes, 0);
    assert.equal(salarioParamsFromState(base).dependentesDeficientes, 0);
    assert.equal(salarioParamsFromState({ ...base, conjugeDeficiente: true }).conjugeDeficiente, true);
    assert.equal(salarioParamsFromState(base).conjugeDeficiente, false);
    assert.equal(salarioParamsFromState({ ...base, deficiente: 1 }).deficiente, true);
    assert.equal(salarioParamsFromState(base).deficiente, false);
  });
  it('idade e anosAtividade só contam com IRS Jovem', () => {
    const semJovem = salarioParamsFromState({ ...base, irsJovem: false, idade: 28, anosAtividade: 2 });
    assert.equal(semJovem.idade, 0);
    assert.equal(semJovem.anosAtividade, 0);
    const comJovem = salarioParamsFromState({ ...base, irsJovem: true, idade: 28, anosAtividade: 2 });
    assert.equal(comJovem.idade, 28);
    assert.equal(comJovem.anosAtividade, 2);
    // sem IRS Jovem, idade/anos não podem alterar o resultado
    const a = calcSalarioLiquido(salarioParamsFromState({ ...base, idade: 40, anosAtividade: 10 }));
    const b = calcSalarioLiquido(salarioParamsFromState(base));
    assert.equal(a.salarioLiquido, b.salarioLiquido);
    assert.equal(a.retencaoIRS, b.retencaoIRS);
  });
  it('taxaSeguroTrabalho: estado em % → fração; 0/ausente → 0; negativa → 0', () => {
    assert.equal(salarioParamsFromState({ ...base, taxaSeguroTrabalho: 1.5 }).taxaSeguroTrabalho, 0.015);
    assert.equal(salarioParamsFromState({ ...base, taxaSeguroTrabalho: 0 }).taxaSeguroTrabalho, 0);
    assert.equal(salarioParamsFromState({ ...base, taxaSeguroTrabalho: undefined }).taxaSeguroTrabalho, 0);
    assert.equal(salarioParamsFromState({ ...base, taxaSeguroTrabalho: -2 }).taxaSeguroTrabalho, 0);
  });
  it('valores inválidos de estado civil/localização/subsídio caem nos defaults', () => {
    const p = salarioParamsFromState({ estadoCivil: 'xpto', localizacao: 'xpto', tipoSubsidio: 'xpto' });
    assert.equal(p.estadoCivil, 'solteiro');
    assert.equal(p.localizacao, 'continente');
    assert.equal(p.tipoSubsidio, 'cartao');
    assert.equal(p.salarioBruto, 0);
    // null/undefined não rebentam
    assert.equal(salarioParamsFromState(null).salarioBruto, 0);
    assert.equal(salarioParamsFromState(undefined).diasSubsidio, 22);
  });
});

describe('Paridade PDF ↔ ecrã (resultSimulacao == calcSalarioLiquido)', () => {
  const cenarios: Record<string, Record<string, unknown>> = {
    'base 2000': base,
    'mínimo 920': { ...base, salarioBruto: 920 },
    'alto 8000 deficiente': { ...base, salarioBruto: 8000, estadoCivil: 'casado_2titulares', nrDependentes: 3, taxaSeguroTrabalho: 2, deficiente: true },
    'diasSubsidio 0': { ...base, diasSubsidio: 0 },
    'dependentesDeficientes + conjugeDeficiente': {
      ...base, salarioBruto: 2500, estadoCivil: 'casado_1titular', nrDependentes: 2, localizacao: 'madeira',
      duodecimos: true, subsidioAlimentacaoDiario: 12, irsJovem: true, anosAtividade: 2, idade: 28,
      taxaSeguroTrabalho: 1.5, nrDependentesDeficientes: 1, conjugeDeficiente: true,
    },
    'IRS Jovem 25/0': { ...base, salarioBruto: 1500, duodecimos: true, subsidioAlimentacaoDiario: 6, irsJovem: true, idade: 25, anosAtividade: 0 },
    'IRS Jovem 28/2': { ...base, salarioBruto: 1800, irsJovem: true, idade: 28, anosAtividade: 2 },
    'IRS Jovem 34/8': { ...base, salarioBruto: 2200, irsJovem: true, idade: 34, anosAtividade: 8 },
    'IRS Jovem 36/0 (sem isenção)': { ...base, salarioBruto: 2200, irsJovem: true, idade: 36, anosAtividade: 0 },
    'Madeira sem duodécimos': { ...base, salarioBruto: 1700, localizacao: 'madeira', duodecimos: false },
    'Açores com duodécimos': { ...base, salarioBruto: 1700, localizacao: 'acores', duodecimos: true, subsidioAlimentacaoDiario: 9, tipoSubsidio: 'dinheiro' },
    'deficiente 2500': { ...base, salarioBruto: 2500, deficiente: true },
  };
  for (const [nome, s] of Object.entries(cenarios)) {
    it(nome, () => {
      const p = salarioParamsFromState(s);
      const r = calcSalarioLiquido(p);
      const linhas = resultSimulacao('salario', s);
      assert.equal(valor(linhas, 'Total — Salário líquido mensal'), fmtEur(r.salarioLiquido), `${nome}: líquido`);
      assert.equal(valor(linhas, 'Total — Custo Total Mensal'), fmtEur(r.custoEmpregadorReal), `${nome}: custo mensal`);
      assert.equal(valor(linhas, 'Total — Custo Total Anual'), fmtEur(r.totalAnual), `${nome}: custo anual`);
      assert.equal(valor(linhas, 'Total — Líquido anual'), fmtEur(r.salarioLiquidoAnual), `${nome}: líquido anual`);
      assert.equal(valor(linhas, 'SS Patronal (23,75%)'), `+ ${fmtEur(r.ssPatronal)}`, `${nome}: SS patronal`);
      assert.equal(valor(linhas, 'SS Trabalhador (11%)'), `- ${fmtEur(r.ssTrabalhador)}`, `${nome}: SS trabalhador`);
      // os destaques usam exatamente os mesmos números
      const d = destaquesSalario(s);
      assert.equal(d.length, 3);
      assert.equal(d[0].valor, fmtEur(r.salarioLiquido));
      assert.equal(d[1].valor, fmtEur(r.custoEmpregadorReal));
      assert.equal(d[2].valor, fmtEur(r.totalAnual));
      assert.equal(new Set(d.map((x) => x.label)).size, 3);
    });
  }
  it('cenários-chave batem com os golden do ecrã', () => {
    const linhas02 = resultSimulacao('salario', cenarios['dependentesDeficientes + conjugeDeficiente']);
    assert.equal(valor(linhas02, 'Total — Salário líquido mensal'), fmtEur(2856.11));
    assert.equal(valor(linhas02, 'Total — Custo Total Mensal'), fmtEur(3395.25));
    const linhas0 = resultSimulacao('salario', cenarios['diasSubsidio 0']);
    assert.equal(valor(linhas0, 'Total — Salário líquido mensal'), fmtEur(1479));
    assert.equal(valor(linhas0, 'Total — Custo Total Mensal'), fmtEur(2495));
  });
});

describe('detailSimulacao — parâmetros completos e legíveis', () => {
  it('cenário completo mostra todos os parâmetros sem slugs', () => {
    const s = {
      ...base, salarioBruto: 2500, estadoCivil: 'casado_1titular', nrDependentes: 2, localizacao: 'madeira',
      duodecimos: true, subsidioAlimentacaoDiario: 12, irsJovem: true, anosAtividade: 2, idade: 28,
      taxaSeguroTrabalho: 1.5, nrDependentesDeficientes: 1, conjugeDeficiente: true,
    };
    const d = detailSimulacao('salario', s);
    const map = Object.fromEntries(d.map((x) => [x.label, norm(x.valor)]));
    assert.equal(map['Bruto mensal (€)'], '2 500,00 €');
    assert.equal(map['Estado civil'], 'Casado — 1 titular');
    assert.equal(map['Dependentes'], '2');
    assert.equal(map['Localização'], 'Madeira');
    assert.equal(map['Duodécimos'], 'Sim — 12 recibos/ano');
    assert.equal(map['Subsídio de alimentação'], '12,00 €/dia × 22 dias · cartão eletrónico');
    assert.equal(map['IRS Jovem'], 'Sim — 28 anos, 2 anos de atividade');
    assert.equal(map['Seguro de acidentes de trabalho'], '1,5 %');
    assert.equal(map['Dependentes com deficiência'], '1');
    assert.equal(map['Cônjuge com deficiência'], 'Sim');
    const tudo = d.map((x) => `${x.label} ${x.valor}`).join(' | ');
    assert.ok(!tudo.includes('casado_1titular'));
    assert.ok(!tudo.includes('casado 1titular'));
  });
  it('cenário base: sem linhas de deficiência, IRS Jovem = Não, dinheiro quando aplicável', () => {
    const baseDet = detailSimulacao('salario', base);
    const map = Object.fromEntries(baseDet.map((x) => [x.label, norm(x.valor)]));
    assert.equal(map['Estado civil'], 'Solteiro / Não casado');
    assert.equal(map['Localização'], 'Continente');
    assert.equal(map['Duodécimos'], 'Não — 14 recibos/ano');
    assert.equal(map['IRS Jovem'], 'Não');
    assert.equal(map['Seguro de acidentes de trabalho'], '1 %');
    assert.equal(map['Titular com deficiência'], undefined);
    assert.equal(map['Dependentes com deficiência'], undefined);
    assert.equal(map['Cônjuge com deficiência'], undefined);
    assert.ok(!baseDet.some((x) => x.valor === '—' || /^0,00\s?€$/.test(norm(x.valor))));
    const dinheiro = Object.fromEntries(detailSimulacao('salario', { ...base, tipoSubsidio: 'dinheiro', localizacao: 'acores', deficiente: true }).map((x) => [x.label, norm(x.valor)]));
    assert.equal(dinheiro['Localização'], 'Açores');
    assert.ok(dinheiro['Subsídio de alimentação'].includes('dinheiro'));
    assert.equal(dinheiro['Titular com deficiência'], 'Sim');
  });
  it('IRS Jovem sem idade preenchida não inventa idade', () => {
    const map = Object.fromEntries(detailSimulacao('salario', { ...base, irsJovem: true, idade: 0, anosAtividade: 0 }).map((x) => [x.label, norm(x.valor)]));
    assert.equal(map['IRS Jovem'], 'Sim — 0 anos de atividade');
  });
  it('subsídio diário 0 omite a linha do subsídio', () => {
    const d = detailSimulacao('salario', { ...base, subsidioAlimentacaoDiario: 0 });
    assert.equal(d.some((x) => x.label === 'Subsídio de alimentação'), false);
  });
});

describe('Gate ready do botão PDF (self-gate)', () => {
  const escritorio = { nome: 'Gabinete Teste' } as never;
  const profile = { nomeCliente: 'Empresa A', nif: '501234567' } as never;
  const render = (state: unknown) => renderToStaticMarkup(
    React.createElement(SimulatorPrintProvider, {
      value: { view: 'salario', state, profile, office: escritorio },
    }, React.createElement(SimulatorPrintButton)),
  );
  it('isSimReady salário: 0, -1, NaN e string vazia não estão prontos; 0,01 está', () => {
    for (const bruto of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined, '2000', null]) {
      assert.equal(isSimReady('salario', { ...base, salarioBruto: bruto }), false, `bruto=${String(bruto)}`);
    }
    assert.equal(isSimReady('salario', { ...base, salarioBruto: 0.01 }), true);
    assert.equal(isSimReady('salario', { ...base, salarioBruto: 2000 }), true);
  });
  it('sem dados (estado inicial do wizard/normal) o botão não é renderizado', () => {
    for (const bruto of [0, -1, Number.NaN]) {
      const html = render({ ...base, salarioBruto: bruto });
      assert.equal(html, '', `bruto=${String(bruto)} não devia renderizar botão`);
      assert.ok(!html.includes('Descarregar'));
    }
  });
  it('com salário > 0 o botão é renderizado', () => {
    const html = render({ ...base, salarioBruto: 2000 });
    assert.ok(html.includes('Descarregar PDF') || html.includes('aria-label="Descarregar simulação em PDF"'));
  });
  it('sem view o botão não é renderizado', () => {
    const html = renderToStaticMarkup(
      React.createElement(SimulatorPrintProvider, {
        value: { view: null, state: { ...base, salarioBruto: 2000 }, profile, office: escritorio },
      }, React.createElement(SimulatorPrintButton)),
    );
    assert.equal(html, '');
  });
});
