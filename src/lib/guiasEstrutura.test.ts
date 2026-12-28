// Estrutura dos guias: todos os ecrãs têm visita guiada completa e com alvos.
// (Os alvos em si são validados ao vivo — ver docs/QA-GUIAS.md.)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { GUIAS, type ViewKey } from './guias';

const VISTAS: ViewKey[] = [
  'empresas', 'profile', 'tax', 'vehicle', 'ticket', 'selfss', 'diagnostico', 'imoveis', 'imt',
  'salario', 'irs', 'previsa', 'legal', 'office-settings', 'historico', 'exportar', 'hub',
  'gabinete', 'gab-visao-geral', 'gab-equipa', 'gab-agenda', 'gab-tarefas', 'gab-obrigacoes',
  'gab-cofre', 'aquisicao', 'custos', 'proposta', 'gab-dashboard', 'gab-mapa-controlo',
  'gab-mapa-rh', 'gab-lixeira',
];

describe('guias — estrutura', () => {
  it('existe um guia para cada ecrã', () => {
    for (const v of VISTAS) assert.ok(GUIAS[v], `falta guia: ${v}`);
  });

  it('todos os guias têm introdução, ação final e pelo menos 2 passos', () => {
    for (const v of VISTAS) {
      const g = GUIAS[v];
      assert.ok(g.titulo.trim().length > 2, `${v}: título`);
      assert.ok(g.intro.trim().length > 20, `${v}: intro`);
      assert.ok(g.acao.trim().length > 10, `${v}: ação`);
      assert.ok(g.passos.length >= 2, `${v}: passos=${g.passos.length}`);
    }
  });

  it('cada passo tem título, corpo e alvo válido', () => {
    for (const v of VISTAS) {
      for (const [i, p] of GUIAS[v].passos.entries()) {
        assert.ok(p.titulo.trim().length > 2, `${v}[${i}]: título`);
        assert.ok(p.corpo.trim().length > 15, `${v}[${i}]: corpo`);
        const alvo = p.alvo || {};
        const temTexto = (alvo.texto || '').trim().length >= 2;
        const temSel = (alvo.sel || '').trim().length >= 3;
        assert.ok(temTexto || temSel, `${v}[${i}]: alvo vazio`);
      }
    }
  });


});
