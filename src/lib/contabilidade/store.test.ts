import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ContabilidadeView from '../../ContabilidadeView';
import {
  criarContabilidadeInicial,
  definirSaldosAbertura,
  publicarLancamento,
} from './motor';
import {
  exportarBackupJson,
  restaurarBackup,
  validarBackupJson,
} from './store';

describe('contabilidade — cópia de segurança e restauro', () => {
  it('exporta e valida uma cópia JSON; restaura mantendo a empresa atual e regista auditoria', () => {
    let c = criarContabilidadeInicial('emp_origem', { nome: 'Origem, Lda', nif: '509123456', ano: 2026 });
    const ab = definirSaldosAbertura(c, { '111': { debito: 1000, credito: 0 }, '511': { debito: 0, credito: 1000 } }, 'ana', 1);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
    const pub = publicarLancamento(c, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'D1', descricao: 'Despesa',
      linhas: [
        { contaId: '6224', debito: 500, credito: 0, descricao: 'Honorários' },
        { contaId: '2211', debito: 0, credito: 500, descricao: 'Fornecedor' },
      ],
    }, { utilizador: 'ana', agora: 2 });
    if (!pub.ok || !pub.contab) throw new Error('publicar');
    c = pub.contab;

    const json = exportarBackupJson(c);
    const val = validarBackupJson(json);
    assert.equal(val.ok, true);
    if (!val.ok || !val.contab) return;
    assert.equal(val.contab.lancamentos.length, 1);

    const restaurada = restaurarBackup(criarContabilidadeInicial('emp_destino', { ano: 2026 }), val.contab, 'rui', 999);
    assert.equal(restaurada.empresaId, 'emp_destino');
    assert.equal(restaurada.lancamentos.length, 1);
    assert.equal(restaurada.auditoria[restaurada.auditoria.length - 1].acao, 'restaurar_backup');
    assert.equal(restaurada.atualizadoEm, 999);
  });

  it('recusa ficheiros que não sejam cópias do Estudo360 ou com plano inválido', () => {
    assert.equal(validarBackupJson('não é json').ok, false);
    assert.equal(validarBackupJson('{"formato":"outro"}').ok, false);
    const c = criarContabilidadeInicial('e1', { ano: 2026 });
    const invalida = { ...c, contas: c.contas.map((x) => (x.id === '711' ? { ...x, taxonomia: undefined } : x)) };
    const r = validarBackupJson(JSON.stringify({ formato: 'estudo360-contabilidade-backup', versao: 1, contabilidade: invalida }));
    assert.equal(r.ok, false);
    assert.ok((r.erros ?? []).some((e) => e.includes('taxonomia')));
  });
});

describe('contabilidade — vista', () => {
  it('renderiza sem rebentar o título, separadores e aviso de obrigatoriedade', () => {
    const html = renderToStaticMarkup(createElement(ContabilidadeView, { empresaId: 'emp_ui', empresaNome: 'Empresa UI, Lda', empresaNif: '509123456', utilizador: 'ana@teste.pt', role: 'admin' }));
    assert.ok(html.includes('Contabilidade'));
    assert.ok(html.includes('Lançamentos'));
    assert.ok(html.includes('SAF-T e arquivo'));
    assert.ok(html.includes('Novo lançamento'));
    // O campo obrigatório está assinalado.
    assert.ok(html.includes('obrigatórios'));
  });

  it('sem cargo ou sem permissão não mostra o livro', () => {
    const semCargo = renderToStaticMarkup(createElement(ContabilidadeView, { empresaId: 'emp_ui', empresaNome: 'Empresa UI, Lda', utilizador: 'ana@teste.pt' }));
    assert.ok(semCargo.includes('A verificar permissões'));
    assert.ok(!semCargo.includes('Novo lançamento'));
    const estagiaria = renderToStaticMarkup(createElement(ContabilidadeView, { empresaId: 'emp_ui', empresaNome: 'Empresa UI, Lda', utilizador: 'ana@teste.pt', role: 'estagiaria' }));
    assert.ok(estagiaria.includes('não tem permissão'));
    assert.ok(!estagiaria.includes('Novo lançamento'));
  });
});
