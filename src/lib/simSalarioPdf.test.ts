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
import {
  SALARIO_METODO, SALARIO_PDF_SUBTITULO, SALARIO_PDF_TITULO,
  nomeFicheiroSalario, notaSalario, rodapeSalario,
} from './salarioRelatorio';
import { construirRelatorioSalario } from './simSalarioPdf';
import { slugFicheiro } from './reportPdf';

const fmtEur = (n: number) => new Intl.NumberFormat('pt-PT', {
  style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true,
}).format(Number.isFinite(n) ? n : 0);
const norm = (s: string) => s.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ');
const valor = (linhas: { label: string; valor: string }[], label: string) => linhas.find((l) => l.label === label)?.valor;

/**
 * Extrai o texto desenhado (operadores Tj/TJ) de um PDF jsPDF sem compressão.
 * Desescapa octais do PDF e converte WinAnsi → texto (acentos, €, —, ·).
 */
function textoPdf(bytes: Uint8Array): string {
  const raw = Buffer.from(bytes).toString('latin1');
  const utf8 = new TextDecoder('windows-1252');
  const decodar = (literal: string): string => {
    const out: number[] = [];
    for (let i = 0; i < literal.length; i++) {
      const c = literal[i];
      if (c === '\\') {
        const resto = literal.slice(i + 1);
        const oct = /^[0-7]{1,3}/.exec(resto);
        if (oct) {
          out.push(parseInt(oct[0], 8));
          i += oct[0].length;
        } else {
          const mapa: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, '(': 40, ')': 41, '\\': 92 };
          const esc = resto[0];
          out.push(mapa[esc] ?? esc.charCodeAt(0));
          i += 1;
        }
      } else {
        out.push(c.charCodeAt(0));
      }
    }
    return utf8.decode(Uint8Array.from(out));
  };
  const partes: string[] = [];
  for (const m of raw.matchAll(/\(((?:\\.|[^\\()])*)\)\s*Tj|\[((?:[^\][]|\\.)*)\]\s*TJ/g)) {
    if (m[1] !== undefined) {
      partes.push(decodar(m[1]));
    } else {
      const dentro: string[] = [];
      for (const s of (m[2] || '').matchAll(/\(((?:\\.|[^\\()])*)\)/g)) dentro.push(decodar(s[1]));
      partes.push(dentro.join(''));
    }
  }
  return partes.join('\n');
}

const contar = (texto: string, frase: string): number => texto.split(frase).length - 1;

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

describe('R5 — método, tabela aplicada e IRS Jovem no resultado e no PDF', () => {
  it('SALARIO_METODO cobre tabelas I–VII e fontes oficiais 2026', () => {
    for (const termo of [
      'tabelas I a VII', 'Despacho SEAF de 05/01/2026', 'Despacho n.º 19/2026', 'Despacho n.º 1179/2026',
      'art. 99.º-C', 'art. 12.º-B', 'IRS Jovem', '100%', '75%', '50%', '25%', '35 anos', '55 × IAS',
    ]) {
      assert.ok(SALARIO_METODO.includes(termo), `método sem "${termo}"`);
    }
    for (const termo of [
      '11%', '23,75%', 'seguro de acidentes de trabalho', '10,46 €/dia', '6,15 €/dia', '233-A/2026',
      'excesso é tributável', 'sujeito a IRS e a Segurança Social', 'duodécimos',
      'Líquido mensal = salário bruto (+ duodécimos) − Segurança Social (11%) − retenção IRS + subsídio de alimentação',
      'Custo para o empregador = salário bruto + Segurança Social patronal (23,75%) + seguro de acidentes de trabalho',
      '14 remunerações', '11 meses',
    ]) {
      assert.ok(SALARIO_METODO.includes(termo), `método sem "${termo}"`);
    }
    assert.ok(!SALARIO_METODO.includes('dentro dos limites'), 'texto antigo/genérico não pode voltar');
  });

  it('resultado mostra a tabela aplicada com a fonte oficial de cada região', () => {
    assert.equal(valor(resultSimulacao('salario', base), 'Tabela de retenção aplicada'), 'Tabela I · Despacho SEAF de 05/01/2026');
    assert.equal(
      valor(resultSimulacao('salario', { ...base, estadoCivil: 'casado_1titular' }), 'Tabela de retenção aplicada'),
      'Tabela III · Despacho SEAF de 05/01/2026',
    );
    assert.equal(
      valor(resultSimulacao('salario', { ...base, localizacao: 'madeira' }), 'Tabela de retenção aplicada'),
      'Tabela I · Despacho n.º 19/2026 (AT-RAM)',
    );
    assert.equal(
      valor(resultSimulacao('salario', { ...base, localizacao: 'acores' }), 'Tabela de retenção aplicada'),
      'Tabela I · Despacho n.º 1179/2026',
    );
    const deficiente = resultSimulacao('salario', { ...base, salarioBruto: 8000, estadoCivil: 'casado_2titulares', nrDependentes: 3, deficiente: true });
    assert.equal(valor(deficiente, 'Tabela de retenção aplicada'), 'Tabela VI · Despacho SEAF de 05/01/2026');
    assert.ok(!deficiente.some((l) => l.label === 'Aviso'), 'regiões oficiais não mostram aviso de estimativa');
  });

  it('resultado explica o IRS Jovem aplicado (isenção ou motivo de não se aplicar)', () => {
    assert.equal(valor(resultSimulacao('salario', base), 'IRS Jovem (art. 12.º-B)'), undefined, 'sem IRS Jovem não inventa linha');
    const ano2 = resultSimulacao('salario', { ...base, salarioBruto: 2500, estadoCivil: 'casado_1titular', nrDependentes: 2, localizacao: 'madeira', irsJovem: true, idade: 28, anosAtividade: 2 });
    assert.equal(valor(ano2, 'IRS Jovem (art. 12.º-B)'), 'Isenção de 75% — 2 anos de atividade (teto de 55 × IAS)');
    const ano1 = valor(resultSimulacao('salario', { ...base, salarioBruto: 1500, irsJovem: true, idade: 25, anosAtividade: 0 }), 'IRS Jovem (art. 12.º-B)');
    assert.match(ano1 || '', /Isenção de 100% — 1\.º ano de atividade/);
    const anos8 = valor(resultSimulacao('salario', { ...base, salarioBruto: 2200, irsJovem: true, idade: 34, anosAtividade: 8 }), 'IRS Jovem (art. 12.º-B)');
    assert.match(anos8 || '', /Isenção de 25% — 8 anos de atividade/);
    const idade36 = valor(resultSimulacao('salario', { ...base, salarioBruto: 2200, irsJovem: true, idade: 36, anosAtividade: 0 }), 'IRS Jovem (art. 12.º-B)');
    assert.match(idade36 || '', /Sem isenção — idade superior a 35 anos/);
    const anos10 = valor(resultSimulacao('salario', { ...base, salarioBruto: 2200, irsJovem: true, idade: 30, anosAtividade: 10 }), 'IRS Jovem (art. 12.º-B)');
    assert.match(anos10 || '', /Sem isenção — mais de 9 anos de atividade/);
  });

  it('nota legal única: valores de 2026, tabela/fonte, retenção mensal ≠ IRS final e limitação', () => {
    const n = norm(notaSalario(base));
    assert.equal(contar(n, 'Cálculos indicativos'), 1);
    assert.ok(n.includes('valores de 2026'));
    assert.ok(n.includes('Despacho SEAF de 05/01/2026'));
    assert.ok(n.includes('A retenção mensal não é o IRS final — o acerto faz-se na declaração anual.'));
    assert.ok(n.includes('não constitui proposta, garantia de resultado nem aconselhamento fiscal ou jurídico'));
    assert.ok(!/estimada/i.test(n), 'região oficial não pode dizer retenção estimada');
    assert.ok(norm(notaSalario({ ...base, localizacao: 'madeira' })).includes('Despacho n.º 19/2026 (AT-RAM)'));
    assert.ok(norm(notaSalario({ ...base, localizacao: 'acores' })).includes('Despacho n.º 1179/2026'));
  });

  it('Açores/região sem tabelas oficiais: aviso de retenção estimada quando retencaoOficial é false', () => {
    const n = norm(notaSalario({ ...base, localizacao: 'acores' }, false));
    assert.ok(n.includes('Atenção — Açores: retenção estimada'), 'falta o aviso de estimativa');
    assert.ok(n.includes('não existirem tabelas oficiais publicadas para 2026'));
    assert.ok(n.includes('não substitui o recibo de vencimento'));
    assert.ok(!n.includes('tabelas oficiais I–VII de 2026 ('));
    assert.equal(contar(n, 'Cálculos indicativos'), 1);
    // O motor atual tem tabelas oficiais nas 3 regiões: o Estado não força o aviso.
    assert.ok(!norm(notaSalario({ ...base, localizacao: 'acores' })).includes('retenção estimada'));
  });

  it('rodapé curto próprio não repete a nota legal; nome do ficheiro não duplica Simulacao', () => {
    const r = norm(rodapeSalario({ nome: 'Gabinete Exemplo & Associados' }));
    assert.equal(r, 'Gabinete Exemplo & Associados · documento confidencial');
    assert.ok(!r.includes('Cálculos indicativos'));
    assert.ok(!r.includes('não constitui'));
    assert.ok(norm(rodapeSalario(undefined)).toLowerCase().includes('documento confidencial'));

    const f = slugFicheiro(nomeFicheiroSalario('Empresa Exemplo, Lda.'));
    assert.equal(f, 'Simulacao-Salario-Liquido-Empresa-Exemplo-Lda');
    assert.ok(!f.includes('Simulacao-Simulacao'));
    assert.equal(slugFicheiro(nomeFicheiroSalario('')), 'Simulacao-Salario-Liquido');
    assert.equal(slugFicheiro(nomeFicheiroSalario('   ')), 'Simulacao-Salario-Liquido');
  });
});

describe('R5/R7 — PDF real do salário (texto extraído dos bytes)', () => {
  const escritorio = {
    nome: 'Gabinete Exemplo & Associados', nif: '509999999', cedulaProfissional: '12345', numeroInscricaoOCC: 'OCC-1',
    morada: 'Avenida do Gabinete 100', codigoPostal: '2495-000', localidade: 'Fátima',
    email: 'geral@gabinete-exemplo.pt', telefone: '249 111 222', corPrimaria: '#0677FF',
  };
  const perfil = {
    nomeCliente: 'Empresa Exemplo, Lda.', nif: '501234567', tipoEntidade: 'lda', regimeContabilidade: 'organizada',
    faturaçaoAnualPrevista: 180000, nrFuncionarios: 3, atividadePrincipal: 'servicos',
  };
  const gerar = (state: unknown) => {
    const pdf = construirRelatorioSalario({
      state, cliente: 'Empresa Exemplo, Lda.', nif: '501234567',
      escritorio: escritorio as never, profile: perfil as never,
    });
    return norm(textoPdf(pdf.paraBytes()));
  };

  it('base 2000: método completo, tabela I/fonte, aviso legal único e rodapé distinto', () => {
    const t = gerar(base);
    // R5 — método e resultado
    assert.ok(t.includes('COMO SE CALCULA') || t.includes('Como se calcula'));
    for (const termo of ['tabelas I a VII', 'Despacho SEAF de 05/01/2026', 'art. 12.º-B', '23,75%', '10,46', '6,15', '233-A/2026']) {
      assert.ok(t.includes(termo), `PDF sem "${termo}"`);
    }
    assert.ok(t.includes('Retenção IRS — Tabela I'));
    assert.ok(t.includes('Tabela de retenção aplicada'));
    assert.ok(t.includes('Tabela I · Despacho SEAF de 05/01/2026'));
    assert.ok(t.includes('SS Trabalhador (11%)'));
    assert.ok(t.includes('SS Patronal (23,75%)'));
    assert.ok(t.includes('Custo Total Anual'));
    assert.ok(t.includes('Líquido anual'));
    // R7 — um único «Cálculos indicativos» (nota) e rodapé próprio sem repetir
    assert.equal(contar(t, 'Cálculos indicativos'), 1, 'Cálculos indicativos duplicado ou ausente');
    assert.ok(t.includes('não constitui proposta, garantia de resultado nem aconselhamento fiscal ou jurídico'));
    assert.ok(t.includes('valores de 2026'));
    assert.ok(t.includes('A retenção mensal não é o IRS final'));
    assert.ok(t.includes('Gabinete Exemplo & Associados · documento confidencial'));
    assert.ok(!t.includes('Cálculos indicativos — confirme com o seu Contabilista Certificado.'), 'rodapé por omissão não pode aparecer');
  });

  it('cenário completo (Madeira, IRS Jovem 28/2): tabela III, fonte 19/2026 e isenção de 75%', () => {
    const t = gerar({
      ...base, salarioBruto: 2500, estadoCivil: 'casado_1titular', nrDependentes: 2, localizacao: 'madeira',
      duodecimos: true, subsidioAlimentacaoDiario: 12, irsJovem: true, anosAtividade: 2, idade: 28,
      taxaSeguroTrabalho: 1.5, nrDependentesDeficientes: 1, conjugeDeficiente: true,
    });
    assert.ok(t.includes('Retenção IRS — Tabela III'));
    assert.ok(t.includes('Tabela III · Despacho n.º 19/2026 (AT-RAM)'));
    assert.ok(t.includes('IRS Jovem (art. 12.º-B)'));
    assert.ok(t.includes('Isenção de 75% — 2 anos de atividade (teto de 55 × IAS)'));
    assert.ok(t.includes('Madeira'));
    assert.ok(t.includes('Despacho n.º 19/2026 (AT-RAM)'));
    assert.equal(contar(t, 'Cálculos indicativos'), 1);
  });

  it('Açores 1500 (dinheiro): tabela oficial e fonte 1179/2026, sem aviso de estimativa', () => {
    const t = gerar({ ...base, salarioBruto: 1500, localizacao: 'acores', subsidioAlimentacaoDiario: 9, tipoSubsidio: 'dinheiro' });
    assert.ok(t.includes('Tabela I · Despacho n.º 1179/2026'));
    assert.ok(t.includes('Açores'));
    assert.ok(t.includes('Despacho n.º 1179/2026'));
    assert.ok(!t.includes('retenção estimada'), 'com tabela oficial não pode dizer estimada');
    assert.equal(contar(t, 'Cálculos indicativos'), 1);
  });

  it('metadados do documento e título do PDF de salário', () => {
    assert.equal(SALARIO_PDF_TITULO, 'Simulação de Salário Líquido');
    assert.equal(SALARIO_PDF_SUBTITULO, 'Relatório resumido da simulação efetuada.');
    const bytes = construirRelatorioSalario({
      state: base, cliente: 'Empresa Exemplo, Lda.', nif: '501234567',
      escritorio: escritorio as never, profile: perfil as never,
    }).paraBytes();
    const raw = Buffer.from(bytes).toString('latin1');
    assert.ok(raw.includes('/Title'));
    assert.ok(raw.includes('/Author'));
    assert.ok(raw.includes('/Subject'));
    // título e subtítulo desenhados no documento
    const t = norm(textoPdf(bytes));
    assert.ok(t.includes('Simulação de Salário Líquido'));
    assert.ok(t.includes('Relatório resumido da simulação efetuada.'));
  });
});
