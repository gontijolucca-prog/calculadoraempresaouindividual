import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  mesclarTarefa, CAMPOS_EDITAVEIS_TAREFA, normalizarHora, ordenarTarefasPorHora,
  dataInput, msDeInputDate, prepararTarefa, type ContextoTarefaFormulario,
} from './tarefaEdit';
import type { Tarefa } from './gabineteTipos';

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

  it('horaVencimento é um campo editável', () => {
    assert.equal(CAMPOS_EDITAVEIS_TAREFA.includes('horaVencimento' as never), true);
  });
});

describe('tarefaEdit — hora (HH:MM)', () => {
  it('normaliza horas válidas e rejeita inválidas', () => {
    assert.equal(normalizarHora('09:30'), '09:30');
    assert.equal(normalizarHora('9:05'), '09:05');
    assert.equal(normalizarHora(' 23:59 '), '23:59');
    assert.equal(normalizarHora('00:00'), '00:00');
    assert.equal(normalizarHora('24:00'), undefined);
    assert.equal(normalizarHora('12:60'), undefined);
    assert.equal(normalizarHora('-1:00'), undefined);
    assert.equal(normalizarHora('abc'), undefined);
    assert.equal(normalizarHora(''), undefined);
    assert.equal(normalizarHora(undefined), undefined);
    assert.equal(normalizarHora(null), undefined);
  });

  it('ordena por hora e deixa as tarefas sem hora no fim', () => {
    const lista = [
      { id: 'sem', horaVencimento: undefined },
      { id: 'tarde', horaVencimento: '18:00' },
      { id: 'cedo', horaVencimento: '08:15' },
      { id: 'invalida', horaVencimento: '99:99' },
      { id: 'meio', horaVencimento: '12:00' },
    ];
    lista.sort(ordenarTarefasPorHora);
    assert.deepEqual(lista.map((t) => t.id), ['cedo', 'meio', 'tarde', 'sem', 'invalida']);
  });

  it('dataInput e msDeInputDate fazem ida e volta no dia local', () => {
    const ms = msDeInputDate('2026-03-10');
    assert.equal(ms, new Date(2026, 2, 10, 0, 0, 0, 0).getTime());
    assert.equal(dataInput(ms), '2026-03-10');
    assert.equal(msDeInputDate('2026-02-30') !== undefined, true); // JS transborda, mas continua a ser um dia válido
    assert.equal(msDeInputDate('10/03/2026'), undefined);
    assert.equal(msDeInputDate(''), undefined);
    assert.equal(dataInput(undefined), '');
  });
});

describe('tarefaEdit — prepararTarefa (formulário → tarefa)', () => {
  const ctx: ContextoTarefaFormulario = {
    clientes: [{ id: 'c1', nome: 'Empresa A' }, { id: 'c2', nome: 'Empresa B' }],
    activeEmpresaId: 'c1',
    activeEmpresaNome: 'Empresa A',
  };
  const base: Tarefa = {
    id: 't1', titulo: 'Antiga', tipo: 'tarefa', estado: 'todo', prioridade: 'media',
    origem: 'manual', createdAt: 1, updatedAt: 1, responsavelId: 'u1', tags: ['x'],
  };

  it('exige título (vazio ou só espaços falha)', () => {
    const r = prepararTarefa({ titulo: '   ' }, ctx, undefined, () => 'novo');
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.erro, 'Título obrigatório');
  });

  it('cria tarefa nova com hora, data, cliente e defaults', () => {
    const data = new Date(2026, 2, 10).getTime();
    const r = prepararTarefa(
      { titulo: '  Ligar ao cliente ', descricao: '  Confirmar IVA ', dataVencimento: data, horaVencimento: '9:30', tipo: 'lembrete', prioridade: 'alta', estado: 'todo' },
      ctx, undefined, () => 'tar_x', 5000,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.tarefa.id, 'tar_x');
    assert.equal(r.tarefa.titulo, 'Ligar ao cliente');
    assert.equal(r.tarefa.descricao, 'Confirmar IVA');
    assert.equal(r.tarefa.horaVencimento, '09:30');
    assert.equal(r.tarefa.dataVencimento, data);
    assert.equal(r.tarefa.tipo, 'lembrete');
    assert.equal(r.tarefa.prioridade, 'alta');
    assert.equal(r.tarefa.clienteId, 'c1');
    assert.equal(r.tarefa.clienteNome, 'Empresa A');
    assert.equal(r.tarefa.origem, 'manual');
    assert.equal(r.tarefa.createdAt, 5000);
  });

  it('edição preserva metadados e atualiza a hora', () => {
    const r = prepararTarefa(
      { ...base, titulo: 'Nova', horaVencimento: '14:00', dataVencimento: new Date(2026, 2, 11).getTime() },
      ctx, base, () => 'nao_usado', 9000,
    );
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.tarefa.id, 't1');
    assert.equal(r.tarefa.createdAt, 1);
    assert.equal(r.tarefa.responsavelId, 'u1');
    assert.deepEqual(r.tarefa.tags, ['x']);
    assert.equal(r.tarefa.horaVencimento, '14:00');
    assert.equal(r.tarefa.updatedAt, 9000);
  });

  it('hora sem data ou inválida é descartada', () => {
    const semData = prepararTarefa({ titulo: 'X', horaVencimento: '10:00' }, ctx, undefined, () => 'n1');
    assert.equal(semData.ok && semData.tarefa.horaVencimento, undefined);
    const invalida = prepararTarefa({ titulo: 'X', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '25:99' }, ctx, undefined, () => 'n2');
    assert.equal(invalida.ok && invalida.tarefa.horaVencimento, undefined);
  });

  it('cliente escolhido no formulário ganha ao cliente ativo', () => {
    const r = prepararTarefa({ titulo: 'X', clienteId: 'c2' }, ctx, undefined, () => 'n3');
    assert.equal(r.ok && r.tarefa.clienteId, 'c2');
    assert.equal(r.ok && r.tarefa.clienteNome, 'Empresa B');
    const sem = prepararTarefa({ titulo: 'X', clienteId: '' }, { clientes: ctx.clientes }, undefined, () => 'n4');
    assert.equal(sem.ok && sem.tarefa.clienteId, undefined);
    assert.equal(sem.ok && sem.tarefa.clienteNome, undefined);
  });
});
