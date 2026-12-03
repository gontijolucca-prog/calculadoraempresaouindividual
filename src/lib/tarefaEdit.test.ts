import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mesclarTarefa, CAMPOS_EDITAVEIS_TAREFA } from './tarefaEdit';

type T = {
  id: string; titulo: string; estado: string; prioridade: string;
  responsavelId?: string; responsavelNome?: string; dataConclusao?: number;
  recorrencia?: string; tags?: string[]; createdBy?: string; arquivada?: boolean;
  createdAt: number; updatedAt: number; clienteId?: string;
};

const original: T = {
  id: 't1', titulo: 'Antiga', estado: 'todo', prioridade: 'media',
  responsavelId: 'u1', responsavelNome: 'Ana', dataConclusao: 100,
  recorrencia: 'mensal', tags: ['fiscal'], createdBy: 'u9', arquivada: false,
  createdAt: 10, updatedAt: 20,
};

describe('tarefaEdit — edição preserva metadados', () => {
  it('mantém responsável, recorrência, tags e autoria', () => {
    const r = mesclarTarefa(original, { titulo: 'Nova', estado: 'doing' });
    assert.equal(r.titulo, 'Nova');
    assert.equal(r.estado, 'doing');
    assert.equal(r.responsavelId, 'u1');
    assert.equal(r.responsavelNome, 'Ana');
    assert.equal(r.recorrencia, 'mensal');
    assert.deepEqual(r.tags, ['fiscal']);
    assert.equal(r.createdBy, 'u9');
    assert.equal(r.arquivada, false);
  });

  it('não muda o id nem o createdAt', () => {
    const r = mesclarTarefa(original, { titulo: 'X' });
    assert.equal(r.id, 't1');
    assert.equal(r.createdAt, 10);
  });

  it('permite limpar um campo quando o formulário o apaga', () => {
    const r = mesclarTarefa(original, { responsavelId: undefined });
    assert.equal(r.responsavelId, undefined);
  });

  it('a lista de campos editáveis não inclui metadados', () => {
    assert.equal(CAMPOS_EDITAVEIS_TAREFA.includes('responsavelId' as never), false);
    assert.equal(CAMPOS_EDITAVEIS_TAREFA.includes('createdAt' as never), false);
  });
});
