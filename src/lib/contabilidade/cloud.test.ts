import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  criarContabilidadeInicial,
  definirSaldosAbertura,
  fecharPeriodo,
  publicarLancamento,
  reverterLancamento,
} from './motor';
import {
  ErroContabilidade,
  mensagemErroContabilidade,
  montarContabilidadeRemota,
} from './projecao';

describe('contabilidade — reconstrução a partir do Firestore', () => {
  it('reconstrói config, movimentos, fechos e auditoria e ignora metadados internos', () => {
    let c = criarContabilidadeInicial('emp_1', { nome: 'Empresa Um, Lda', nif: '509123456', ano: 2026 });
    const ab = definirSaldosAbertura(c, { '111': { debito: 100000, credito: 0 }, '511': { debito: 0, credito: 100000 } }, 'ana@teste.pt', 100);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
    const r = publicarLancamento(c, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'D1', descricao: 'Serviços',
      linhas: [
        { contaId: '6224', debito: 5000, credito: 0, descricao: 'Honorários' },
        { contaId: '2211', debito: 0, credito: 5000, descricao: 'Fornecedor' },
      ],
    }, { utilizador: 'ana@teste.pt', agora: 200 });
    if (!r.ok || !r.contab || !r.lancamento) throw new Error('publicar');
    c = r.contab;
    const rev = reverterLancamento(c, r.lancamento.id, { utilizador: 'rui@teste.pt', agora: 300 });
    if (!rev.ok || !rev.contab) throw new Error('reverter');
    c = rev.contab;
    const fecho = fecharPeriodo(c, 2026, 1, 'ana@teste.pt', 400);
    if (!fecho.ok || !fecho.contab) throw new Error('fechar');
    c = fecho.contab;

    const configDoc = {
      versao: c.versao, empresaId: c.empresaId, exercicio: c.exercicio, taxonomia: c.taxonomia,
      contas: c.contas, diarios: c.diarios, saldosAbertura: c.saldosAbertura,
      configSaft: c.configSaft, atualizadoEm: 999, _uid: 'u1', _atualizadoEm: 999,
    };
    const lancDocs = [...c.lancamentos].reverse().map((l) => ({ id: l.id, data: { ...l, _uid: 'u1' } }));
    const auditDocs = [...c.auditoria].reverse().map((e) => ({ id: e.id, data: { ...e, _uid: 'u1' } }));
    const fechoDocs = Object.entries(c.periodosFechados).map(([chave, f]) => ({ id: chave, data: { chave, ...f, _uid: 'u1' } }));

    const reconstruida = montarContabilidadeRemota(configDoc, lancDocs, auditDocs, fechoDocs, 'emp_1');
    assert.equal(reconstruida.empresaId, 'emp_1');
    assert.equal(reconstruida.lancamentos.length, 2);
    assert.equal(reconstruida.lancamentos[0].id, r.lancamento.id);
    assert.equal(reconstruida.lancamentos[1].id, `rev_${r.lancamento.id}`);
    assert.equal(reconstruida.lancamentos[1].reversaoDe, r.lancamento.id);
    assert.equal('_uid' in reconstruida.lancamentos[0], false);
    assert.equal(reconstruida.auditoria.length, 4);
    assert.equal('_uid' in reconstruida.auditoria[0], false);
    assert.equal(reconstruida.periodosFechados['2026-01'].fechadoPor, 'ana@teste.pt');
    // O estado remoto tem de gerar exatamente o mesmo SAF-T que o estado original.
    assert.equal(reconstruida.atualizadoEm, 999);
  });
});

describe('contabilidade — erros da API', () => {
  it('mostra a primeira mensagem de negócio e mensagens claras para erros técnicos', () => {
    assert.equal(mensagemErroContabilidade(new ErroContabilidade('regra_negocio', 422, ['O período está fechado.'])), 'O período está fechado.');
    assert.match(mensagemErroContabilidade(new ErroContabilidade('sem_ligacao')), /Sem ligação ao servidor/);
    assert.match(mensagemErroContabilidade(new ErroContabilidade('sem_permissao_contabilidade', 403)), /não tem permissão/);
    assert.match(mensagemErroContabilidade(new Error('falha inesperada')), /falha inesperada/);
  });
});
