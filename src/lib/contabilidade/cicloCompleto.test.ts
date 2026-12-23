import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { construirCicloCompleto } from './cicloCompleto';
import { calcularBalancete } from './motor';

const ciclo = construirCicloCompleto();

function soma(linhas: { debito: number; credito: number }[]) {
  return linhas.reduce((acc, l) => ({ d: acc.d + l.debito, c: acc.c + l.credito }), { d: 0, c: 0 });
}

describe('ciclo contabilístico completo — 2026 e 2027', () => {
  it('2026 tem todos os movimentos esperados, equilibrados e com TransactionID único', () => {
    const ls = ciclo.contab2026.lancamentos;
    assert.equal(ls.length, 18);
    const ids = new Set(ls.map((l) => l.transactionId));
    assert.equal(ids.size, ls.length);
    for (const l of ls) {
      const t = soma(l.linhas);
      assert.equal(t.d, t.c, `movimento desequilibrado: ${l.transactionId}`);
      assert.ok(t.d > 0);
    }
    const global = soma(ls.flatMap((l) => l.linhas));
    assert.equal(global.d, global.c);
    // Tipos de movimento: normal, reversão e apuramento.
    assert.ok(ls.some((l) => l.tipo === 'R' && l.reversaoDe));
    assert.ok(ls.some((l) => l.tipo === 'A' && l.periodo === 13));
    // A reversão anula exatamente o lançamento errado.
    const errado = ls.find((l) => l.docArquivo === 'F2026/ERRO')!;
    const rev = ls.find((l) => l.reversaoDe === errado.id)!;
    assert.equal(rev.id, `rev_${errado.id}`);
    assert.equal(soma([...errado.linhas, ...rev.linhas]).d, soma([...errado.linhas, ...rev.linhas]).c);
    assert.equal(soma(rev.linhas).d, soma(errado.linhas).d);
  });

  it('contém venda, compra, salários, depreciação, IVA e encerramento', () => {
    const ls = ciclo.contab2026.lancamentos;
    const docs = new Set(ls.map((l) => l.docArquivo));
    for (const d of ['FT2026/1', 'F2026/1', 'RC2026/1', 'PG2026/1', 'SAL2026/03', 'PSAL2026/03',
      'PSS2026/03', 'PIRS2026/03', 'DEP2026/12', 'IVA2026/12', 'ENC-REC26', 'ENC-GAS26',
      'IRC-EST26', 'ENC-81126', 'ENC-81226', 'ENC-81826']) {
      assert.ok(docs.has(d), `falta o documento ${d}`);
    }
    for (const conta of ['2111', '711', '2433', '6224', '2431', '2211', '632', '635', '2312', '245', '242', '642', '438', '811', '8121', '818', '561']) {
      assert.ok(ls.some((l) => l.linhas.some((ln) => ln.contaId === conta)), `conta movimentada em falta: ${conta}`);
    }
  });

  it('saldos de fecho de 2026: contas de resultado e imposto zeradas; resultado líquido em 561', () => {
    const bal = calcularBalancete(ciclo.contab2026);
    assert.equal(bal.totais.movimentoDebito, bal.totais.movimentoCredito);
    const gm = (id: string) => bal.linhas.find((l) => l.contaId === id)!;
    for (const id of ['6224', '632', '635', '642', '711', '811', '8121', '818', '2431', '2433', '2312', '245', '242', '2111', '2211']) {
      assert.equal(gm(id).fechoDebito, 0, `${id} devia estar zerada (D)`);
      assert.equal(gm(id).fechoCredito, 0, `${id} devia estar zerada (C)`);
    }
    assert.deepEqual([gm('561').fechoDebito, gm('561').fechoCredito], [0, 44_625]); // €446,25
    assert.deepEqual([gm('241').fechoDebito, gm('241').fechoCredito], [0, 7_875]); // €78,75 IRC estimado
    assert.deepEqual([gm('2436').fechoDebito, gm('2436').fechoCredito], [0, 92_000]); // €920 IVA a pagar
    assert.deepEqual([gm('438').fechoDebito, gm('438').fechoCredito], [0, 100_000]); // depreciação acumulada
    assert.deepEqual([gm('121').fechoDebito, gm('121').fechoCredito], [4_944_500, 0]); // €49.445
    assert.deepEqual([gm('433').fechoDebito, gm('433').fechoCredito], [300_000, 0]);
    // Balanço: total de saldos devedores = total de credores nas contas de movimento.
    const gmLinhas = bal.linhas.filter((l) => l.categoria === 'GM');
    const d = gmLinhas.reduce((s, l) => s + l.fechoDebito, 0);
    const c = gmLinhas.reduce((s, l) => s + l.fechoCredito, 0);
    assert.equal(d, c);
  });

  it('todos os meses de 2026 ficaram fechados e um lançamento novo em período fechado é recusado', () => {
    assert.equal(Object.keys(ciclo.contab2026.periodosFechados).length, 12);
    assert.ok(ciclo.errosPeriodoFechado.some((e) => /fechado/i.test(e)));
    assert.equal(ciclo.contab2026.lancamentos.length, 18); // tentativa recusada não entrou
  });

  it('2027 recebe os saldos de fecho de 2026 e tem movimentos do novo exercício', () => {
    const c27 = ciclo.contab2027;
    assert.equal(c27.lancamentos.length, 4);
    assert.equal(soma(c27.lancamentos.flatMap((l) => l.linhas)).d, soma(c27.lancamentos.flatMap((l) => l.linhas)).c);
    assert.equal(c27.saldosAbertura['121'].debito, 4_944_500);
    assert.equal(c27.saldosAbertura['561'].credito, 44_625);
    assert.equal(c27.saldosAbertura['2436'].credito, 92_000);
    const bal27 = calcularBalancete(c27);
    const gm = (id: string) => bal27.linhas.find((l) => l.contaId === id)!;
    assert.deepEqual([gm('2436').fechoDebito, gm('2436').fechoCredito], [0, 34_500]); // IVA de 2027
    assert.deepEqual([gm('241').fechoDebito, gm('241').fechoCredito], [0, 7_875]); // IRC de 2026 continua a pagar
    assert.deepEqual([gm('561').fechoDebito, gm('561').fechoCredito], [0, 44_625]);
    const gmLinhas = bal27.linhas.filter((l) => l.categoria === 'GM');
    assert.equal(gmLinhas.reduce((s, l) => s + l.fechoDebito, 0), gmLinhas.reduce((s, l) => s + l.fechoCredito, 0));
  });

  it('SAF-T 2026 inclui todos os 18 movimentos (incluindo reversão e encerramento)', () => {
    const xml = ciclo.xml2026;
    assert.ok(xml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('<AuditFileVersion>1.04_01</AuditFileVersion>'));
    assert.ok(xml.includes('<TaxAccountingBasis>C</TaxAccountingBasis>'));
    assert.ok(xml.includes('<CompanyName>Sociedade Ciclo Completo, Lda</CompanyName>'));
    assert.ok(xml.includes('<FiscalYear>2026</FiscalYear>'));
    assert.ok(xml.includes('<NumberOfEntries>18</NumberOfEntries>'));
    assert.equal((xml.match(/<Transaction>/g) || []).length, 18);
    assert.equal((xml.match(/<TransactionType>R<\/TransactionType>/g) || []).length, 1);
    assert.equal((xml.match(/<Period>13<\/Period>/g) || []).length >= 7, true);
    for (const l of ciclo.contab2026.lancamentos) {
      assert.ok(xml.includes(`<TransactionID>${l.transactionId}</TransactionID>`), `falta TransactionID ${l.transactionId}`);
    }
    const totalD = ciclo.contab2026.lancamentos.reduce((s, l) => s + soma(l.linhas).d, 0);
    assert.ok(xml.includes(`<TotalDebit>${(totalD / 100).toFixed(2)}</TotalDebit>`));
    assert.ok(xml.includes(`<TotalCredit>${(totalD / 100).toFixed(2)}</TotalCredit>`));
    assert.equal(/undefined|NaN|Infinity/.test(xml), false);
  });

  it('SAF-T 2027 tem abertura transportada e movimentos do exercício', () => {
    const xml = ciclo.xml2027;
    assert.ok(xml.includes('<FiscalYear>2027</FiscalYear>'));
    assert.ok(xml.includes('<NumberOfEntries>4</NumberOfEntries>'));
    assert.equal((xml.match(/<Transaction>/g) || []).length, 4);
    assert.ok(xml.includes('<AccountID>121</AccountID>'));
    assert.ok(xml.includes('<OpeningDebitBalance>49445.00</OpeningDebitBalance>'));
    assert.ok(xml.includes('<OpeningCreditBalance>446.25</OpeningCreditBalance>'));
    assert.ok(xml.includes('<OpeningCreditBalance>920.00</OpeningCreditBalance>'));
    assert.ok(xml.includes('<TransactionID>2027-01-20 B PIVA2026/12</TransactionID>'));
    assert.equal(/undefined|NaN|Infinity/.test(xml), false);
  });
});
