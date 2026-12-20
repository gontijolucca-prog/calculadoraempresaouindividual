import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  adicionarConta,
  calcularBalancete,
  criarContabilidadeInicial,
  definirSaldosAbertura,
  fecharPeriodo,
  parseEurCentavos,
  publicarLancamento,
  reverterLancamento,
  validarAbertura,
  validarPlano,
} from './motor';
import type { ContabilidadeEmpresa, DadosNovoLancamento } from './tipos';

function base(): ContabilidadeEmpresa {
  return criarContabilidadeInicial('emp_teste', { nome: 'Empresa Teste, Lda', nif: '509123456', ano: 2026 });
}

function comAbertura(c: ContabilidadeEmpresa): ContabilidadeEmpresa {
  const r = definirSaldosAbertura(c, {
    '111': { debito: 100000, credito: 0 },
    '511': { debito: 0, credito: 100000 },
  }, 'ana@teste.pt', 1000);
  assert.equal(r.ok, true);
  return r.ok ? r.contab : c;
}

const compra: DadosNovoLancamento = {
  diarioId: 'G',
  dataDocumento: '2026-01-15',
  descricao: 'Serviços de contabilidade',
  docArquivo: 'F1',
  linhas: [
    { contaId: '6224', debito: 10000, credito: 0, descricao: 'Honorários' },
    { contaId: '2211', debito: 0, credito: 10000, descricao: 'Fornecedor' },
  ],
};

describe('contabilidade — plano e abertura', () => {
  it('o plano SNC base semeado é válido para a Taxonomia S', () => {
    assert.deepEqual(validarPlano(base().contas, 'S'), []);
  });

  it('deteta contas GM sem taxonomia e agrupadora inexistente', () => {
    const erros = validarPlano([
      { id: '11', descricao: 'Caixa', categoria: 'GR' },
      { id: '111', descricao: 'Caixa', categoria: 'GM', agrupadora: '11' },
      { id: '999', descricao: 'Conta órfã', categoria: 'GA', agrupadora: '9' },
    ], 'S');
    assert.ok(erros.some((e) => e.includes('111') && e.includes('taxonomia')));
    assert.ok(erros.some((e) => e.includes('999') && e.includes('não existe')));
  });

  it('converte euros em cêntimos sem erros de vírgula', () => {
    assert.equal(parseEurCentavos('1.234,56'), 123456);
    assert.equal(parseEurCentavos('10.5'), 1050);
    assert.equal(parseEurCentavos('-5'), null);
    assert.equal(parseEurCentavos('abc'), null);
  });

  it('exige saldos de abertura equilibrados e só em contas de movimento', () => {
    const c = base();
    assert.equal(validarAbertura({ ...c, saldosAbertura: { '111': { debito: 500, credito: 0 } } }).some((e) => e.includes('desequilibrados')), true);
    assert.equal(validarAbertura({ ...c, saldosAbertura: { '11': { debito: 500, credito: 500 } } }).some((e) => e.includes('movimento')), true);
    assert.deepEqual(validarAbertura({ ...c, saldosAbertura: { '111': { debito: 500, credito: 0 }, '511': { debito: 0, credito: 500 } } }), []);
  });

  it('permite acrescentar conta de movimento válida e recusa taxonomia em falta', () => {
    const c = base();
    const ok = adicionarConta(c, { id: '6263', descricao: 'Seguros', agrupadora: '626', taxonomia: '379' }, 'ana');
    assert.equal(ok.ok, true);
    const mau = adicionarConta(c, { id: '6264', descricao: 'Sem taxonomia', agrupadora: '626', taxonomia: '' }, 'ana');
    assert.equal(mau.ok, false);
  });
});

describe('contabilidade — lançamentos imutáveis', () => {
  it('publica um lançamento equilibrado e cria TransactionID', () => {
    const c = comAbertura(base());
    const r = publicarLancamento(c, compra, { utilizador: 'ana@teste.pt', agora: Date.UTC(2026, 0, 15, 12, 0, 0) });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.lancamento.transactionId, '2026-01-15 G F1');
    assert.equal(r.lancamento.periodo, 1);
    assert.equal(r.lancamento.linhas[0].id, '1');
    assert.match(r.lancamento.sistemaEm, /^2026-01-15T\d{2}:\d{2}:\d{2}$/);
    assert.equal(r.contab.lancamentos.length, 1);
    assert.ok(r.contab.auditoria.some((e) => e.acao === 'publicar_lancamento'));
  });

  it('recusa lançamento desequilibrado, com conta integradora ou valor zero', () => {
    const c = comAbertura(base());
    const desequilibrado = publicarLancamento(c, { ...compra, linhas: [
      { contaId: '6224', debito: 10000, credito: 0, descricao: 'Honorários' },
      { contaId: '2211', debito: 0, credito: 9999, descricao: 'Fornecedor' },
    ] }, { utilizador: 'ana' });
    assert.equal(desequilibrado.ok, false);
    if (!desequilibrado.ok) assert.ok(desequilibrado.erros.some((e) => e.includes('desequilibrado')));

    const integradora = publicarLancamento(c, { ...compra, linhas: [
      { contaId: '62', debito: 10000, credito: 0, descricao: 'FSE' },
      { contaId: '2211', debito: 0, credito: 10000, descricao: 'Fornecedor' },
    ] }, { utilizador: 'ana' });
    assert.equal(integradora.ok, false);

    const zero = publicarLancamento(c, { ...compra, linhas: [
      { contaId: '6224', debito: 0, credito: 0, descricao: 'x' },
      { contaId: '2211', debito: 0, credito: 0, descricao: 'y' },
    ] }, { utilizador: 'ana' });
    assert.equal(zero.ok, false);
  });

  it('recusa TransactionID duplicado e documentos com espaços', () => {
    const c = comAbertura(base());
    const r1 = publicarLancamento(c, compra, { utilizador: 'ana' });
    assert.equal(r1.ok, true);
    if (!r1.ok) return;
    const dup = publicarLancamento(r1.contab, compra, { utilizador: 'ana' });
    assert.equal(dup.ok, false);
    if (!dup.ok) assert.ok(dup.erros.some((e) => e.includes('já existe')));
    const espaco = publicarLancamento(r1.contab, { ...compra, docArquivo: 'F 2' }, { utilizador: 'ana' });
    assert.equal(espaco.ok, false);
  });

  it('reversão troca débito/crédito, mantém o original intacto e só pode acontecer uma vez', () => {
    const c = comAbertura(base());
    const r = publicarLancamento(c, compra, { utilizador: 'ana' });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const rev = reverterLancamento(r.contab, r.lancamento.id, { utilizador: 'rui' });
    assert.equal(rev.ok, true);
    if (!rev.ok) return;
    assert.equal(rev.lancamento.reversaoDe, r.lancamento.id);
    assert.equal(rev.lancamento.tipo, 'R');
    assert.equal(rev.lancamento.linhas[0].credito, 10000);
    assert.equal(rev.lancamento.linhas[1].debito, 10000);
    assert.equal(rev.contab.lancamentos.length, 2);
    assert.deepEqual(rev.contab.lancamentos[0], r.lancamento);
    const segunda = reverterLancamento(rev.contab, r.lancamento.id, { utilizador: 'rui' });
    assert.equal(segunda.ok, false);
  });

  it('fechar período bloqueia novos lançamentos e não permite fechar duas vezes', () => {
    const c = comAbertura(base());
    const f = fecharPeriodo(c, 2026, 1, 'ana', 2000);
    assert.equal(f.ok, true);
    if (!f.ok) return;
    const jan = publicarLancamento(f.contab, compra, { utilizador: 'ana' });
    assert.equal(jan.ok, false);
    if (!jan.ok) assert.ok(jan.erros.some((e) => e.includes('fechado')));
    const fev = publicarLancamento(f.contab, { ...compra, dataDocumento: '2026-02-01', docArquivo: 'F2' }, { utilizador: 'ana' });
    assert.equal(fev.ok, true);
    const outra = fecharPeriodo(f.contab, 2026, 1, 'ana', 3000);
    assert.equal(outra.ok, false);
  });
});

describe('contabilidade — balancete', () => {
  it('agrega abertura, movimento e fecho das contas de movimento para as integradoras', () => {
    const baseC = comAbertura(base());
    const r = publicarLancamento(baseC, compra, { utilizador: 'ana' });
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const b = calcularBalancete(r.contab);
    const porId = new Map(b.linhas.map((l) => [l.contaId, l]));
    assert.equal(porId.get('111')?.aberturaDebito, 100000);
    assert.equal(porId.get('111')?.fechoDebito, 100000);
    assert.equal(porId.get('6224')?.movimentoDebito, 10000);
    assert.equal(porId.get('6224')?.fechoDebito, 10000);
    assert.equal(porId.get('2211')?.fechoCredito, 10000);
    assert.equal(porId.get('221')?.fechoCredito, 10000);
    assert.equal(porId.get('22')?.fechoCredito, 10000);
    assert.equal(porId.get('62')?.fechoDebito, 10000);
    assert.equal(b.totais.movimentoDebito, 10000);
    assert.equal(b.totais.movimentoCredito, 10000);
  });
});
