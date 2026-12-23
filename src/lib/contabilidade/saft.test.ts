import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  criarContabilidadeInicial,
  definirSaldosAbertura,
  fecharPeriodo,
  publicarLancamento,
} from './motor';
import { gerarSaftXml, SAFT_NAMESPACE, validarParaSaft } from './saft';
import type { ContabilidadeEmpresa, DadosNovoLancamento } from './tipos';

function contabCompleta(): ContabilidadeEmpresa {
  let c = criarContabilidadeInicial('emp_saft', { nome: 'Empresa & Filhos, Lda', nif: '509123456', ano: 2026 });
  c = {
    ...c,
    exercicio: {
      ano: 2026,
      inicio: '2026-01-01',
      fim: '2026-12-31',
      companyId: '5ª Conservatória de Lisboa 3452/23',
      nif: '509123456',
      nome: 'Empresa & Filhos, Lda',
      enderecoDetalhe: 'Rua das Flores, 10, 2.º',
      localidade: 'Lisboa',
      codigoPostal: '1200-000',
    },
    configSaft: {
      productCompanyTaxID: '509123456',
      productID: 'Estudo360/Empresa Produtora',
      productVersion: '1.0.0',
      softwareCertificateNumber: 0,
    },
  };
  const ab = definirSaldosAbertura(c, {
    '111': { debito: 100000, credito: 0 },
    '511': { debito: 0, credito: 100000 },
  }, 'ana', 100);
  assert.equal(ab.ok, true);
  if (!ab.ok) throw new Error('abertura');
  c = ab.contab;
  const venta: DadosNovoLancamento = {
    diarioId: 'V',
    dataDocumento: '2026-02-10',
    descricao: 'Venda <especial> & serviços',
    docArquivo: 'FT1',
    linhas: [
      { contaId: '2111', debito: 12300, credito: 0, descricao: 'Cliente' },
      { contaId: '711', debito: 0, credito: 10000, descricao: 'Vendas' },
      { contaId: '2433', debito: 0, credito: 2300, descricao: 'IVA liquidado' },
    ],
  };
  const r1 = publicarLancamento(c, venta, { utilizador: 'ana', agora: 1760000000000 });
  assert.equal(r1.ok, true);
  if (!r1.ok) throw new Error('venda');
  c = r1.contab;
  const compra: DadosNovoLancamento = {
    diarioId: 'G',
    dataDocumento: '2026-02-15',
    descricao: 'Serviços de contabilidade',
    docArquivo: 'F1',
    linhas: [
      { contaId: '6224', debito: 5000, credito: 0, descricao: 'Honorários' },
      { contaId: '2211', debito: 0, credito: 5000, descricao: 'Fornecedor' },
    ],
  };
  const r2 = publicarLancamento(c, compra, { utilizador: 'rui', agora: 1760000100000 });
  assert.equal(r2.ok, true);
  if (!r2.ok) throw new Error('compra');
  return r2.contab;
}

describe('SAF-T (PT) 1.04_01 — exportação', () => {
  it('gera XML válido com cabeçalho, contas, diários e movimentos equilibrados', () => {
    const c = contabCompleta();
    assert.deepEqual(validarParaSaft(c), []);
    const r = gerarSaftXml(c, { dataCriacao: '2026-12-31' });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const xml = r.xml;
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes(`xmlns="${SAFT_NAMESPACE}"`));
    assert.ok(xml.includes('<AuditFileVersion>1.04_01</AuditFileVersion>'));
    assert.ok(xml.includes('<TaxAccountingBasis>C</TaxAccountingBasis>'));
    assert.ok(xml.includes('<CompanyName>Empresa &amp; Filhos, Lda</CompanyName>'));
    assert.ok(xml.includes('<TaxEntity>Sede</TaxEntity>'));
    assert.ok(xml.includes('<TaxonomyReference>S</TaxonomyReference>'));
    assert.ok(xml.includes('<NumberOfEntries>2</NumberOfEntries>'));
    assert.ok(xml.includes('<TotalDebit>173.00</TotalDebit>'));
    assert.ok(xml.includes('<TotalCredit>173.00</TotalCredit>'));
    assert.ok(xml.includes('<TransactionID>2026-02-10 V FT1</TransactionID>'));
    assert.ok(xml.includes('Venda &lt;especial&gt; &amp; serviços'));
    assert.ok(xml.includes('<AccountID>2433</AccountID>'));
    assert.ok(xml.includes('<TaxonomyCode>75</TaxonomyCode>'));
    assert.ok(xml.includes('<JournalID>V</JournalID>'));
    assert.ok(xml.includes('<RecordID>1</RecordID>'));
    assert.ok(xml.includes('<DebitAmount>123.00</DebitAmount>'));
    assert.ok(xml.includes('<CreditAmount>23.00</CreditAmount>'));
    assert.ok(!xml.includes('undefined'));
    assert.ok(!xml.includes('<SourceDocuments'));
  });

  it('começa com os dados do produtor no cabeçalho SAF-T', () => {
    const c = criarContabilidadeInicial('emp_prod', { ano: 2026 });
    assert.equal(c.configSaft.productCompanyTaxID, '255035284');
    assert.equal(c.configSaft.productID, 'Estudo 360/Lucca Rodrigues Gontijo');
    assert.equal(c.configSaft.productVersion, '1.0.0');
  });

  it('recusa exportar sem dados obrigatórios do cabeçalho ou sem movimentos', () => {
    const base = criarContabilidadeInicial('emp_vazia', { ano: 2026 });
    // Sem os dados do produtor (config apagada) a exportação tem de ser recusada.
    const c = { ...base, configSaft: { ...base.configSaft, productCompanyTaxID: '', productID: '' } };
    const r = gerarSaftXml(c);
    assert.equal(r.ok, false);
    if (r.ok) return;
    assert.ok(r.erros.some((e) => e.includes('CompanyID')));
    assert.ok(r.erros.some((e) => e.includes('morada')));
    assert.ok(r.erros.some((e) => e.includes('ProductCompanyTaxID')));
    assert.ok(r.erros.some((e) => e.includes('movimentos')));
  });

  it('recusa exportar plano inválido, contas em falta ou TransactionID duplicado', () => {
    const c = contabCompleta();
    const semTax = { ...c, contas: c.contas.map((x) => (x.id === '711' ? { ...x, taxonomia: undefined } : x)) };
    assert.ok(validarParaSaft(semTax).some((e) => e.includes('711') && e.includes('taxonomia')));
    const contaApagada = { ...c, contas: c.contas.filter((x) => x.id !== '711') };
    assert.ok(validarParaSaft(contaApagada).some((e) => e.includes('711')));
    const dup = { ...c, lancamentos: [...c.lancamentos, { ...c.lancamentos[0], id: 'outro' }] };
    assert.ok(validarParaSaft(dup).some((e) => e.includes('duplicado')));
  });

  it('exporta normalmente movimentos de períodos já fechados', () => {
    const c = contabCompleta();
    const f = fecharPeriodo(c, 2026, 2, 'ana', 5000);
    assert.equal(f.ok, true);
    if (!f.ok) return;
    assert.deepEqual(validarParaSaft(f.contab), []);
    const r = gerarSaftXml(f.contab, { dataCriacao: '2026-12-31' });
    assert.equal(r.ok, true);
  });

  it('campos com caracteres especiais são escapados uma única vez', () => {
    const c = contabCompleta();
    const r = gerarSaftXml({ ...c, exercicio: { ...c.exercicio, nome: 'A "B" & <C> \'D\'' } }, { dataCriacao: '2026-12-31' });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.ok(r.xml.includes('<CompanyName>A &quot;B&quot; &amp; &lt;C&gt; &apos;D&apos;</CompanyName>'));
    assert.ok(!/<CompanyName>[^<]*&(?!amp;|lt;|gt;|quot;|apos;)/.test(r.xml));
  });
});
