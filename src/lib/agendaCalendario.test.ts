import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  diasNoMes, primeiroDiaDoMes, diaValidoNoMes, inicioSemanaSegunda, itensOcultosNoDia, resumoDia,
} from './agendaCalendario';

describe('agenda — dias do mês', () => {
  it('fevereiro de 2026 tem 28 dias', () => assert.equal(diasNoMes(2026, 2), 28));
  it('fevereiro de 2028 (bissexto) tem 29 dias', () => assert.equal(diasNoMes(2028, 2), 29));
  it('abril tem 30 e dezembro 31', () => {
    assert.equal(diasNoMes(2026, 4), 30);
    assert.equal(diasNoMes(2026, 12), 31);
  });
});

describe('agenda — navegação de meses', () => {
  it('dezembro → janeiro do ano seguinte', () => {
    const d = primeiroDiaDoMes(2026, 12, 1);
    assert.equal(d.getFullYear(), 2027);
    assert.equal(d.getMonth(), 0);
    assert.equal(d.getDate(), 1);
  });

  it('janeiro → dezembro do ano anterior', () => {
    const d = primeiroDiaDoMes(2026, 1, -1);
    assert.equal(d.getFullYear(), 2025);
    assert.equal(d.getMonth(), 11);
  });

  it('a partir do dia 31 nunca transborda para o mês seguinte', () => {
    // Era o bug: 31 jan + 1 mês = 3 mar (fevereiro desaparecia).
    const d = primeiroDiaDoMes(2027, 1, 1);
    assert.equal(d.getMonth(), 1);
    assert.equal(d.getDate(), 1);
  });
});

describe('agenda — dia escolhido', () => {
  it('31 de dezembro continua 31 em janeiro', () => {
    assert.equal(diaValidoNoMes(31, 2027, 1), 31);
  });

  it('31 de janeiro deixa de ser válido em fevereiro', () => {
    assert.equal(diaValidoNoMes(31, 2027, 2), null);
  });

  it('29 de fevereiro só vale em ano bissexto', () => {
    assert.equal(diaValidoNoMes(29, 2028, 2), 29);
    assert.equal(diaValidoNoMes(29, 2026, 2), null);
  });

  it('sem dia escolhido devolve null', () => {
    assert.equal(diaValidoNoMes(null, 2026, 12), null);
    assert.equal(diaValidoNoMes(0, 2026, 12), null);
  });
});

describe('agenda — início da semana', () => {
  it('1 de dezembro de 2026 é terça → 1 casa vazia (semana começa à segunda)', () => {
    assert.equal(inicioSemanaSegunda(2026, 12), 1);
  });
  it('1 de fevereiro de 2027 é segunda → 0', () => {
    assert.equal(inicioSemanaSegunda(2027, 2), 0);
  });
  it('1 de março de 2026 é domingo → 6', () => {
    assert.equal(inicioSemanaSegunda(2026, 3), 6);
  });
});

describe('agenda — "+N mais"', () => {
  it('2 tarefas não escondem nada', () => {
    assert.equal(itensOcultosNoDia({ tarefas: [1, 2], obrs: [], alertas: [] }), 0);
  });

  it('3 tarefas escondem 1', () => {
    assert.equal(itensOcultosNoDia({ tarefas: [1, 2, 3], obrs: [], alertas: [] }), 1);
  });

  it('conta todos os tipos, não só as tarefas (bug do "+N mais")', () => {
    const ev = { tarefas: [1, 2, 3], obrs: [1, 2, 3, 4], alertas: [1, 2, 3] };
    assert.equal(itensOcultosNoDia(ev), 1 + 2 + 1);
  });

  it('dia sem eventos devolve 0', () => {
    assert.equal(itensOcultosNoDia(undefined), 0);
    assert.equal(itensOcultosNoDia({ tarefas: [], obrs: [], alertas: [] }), 0);
  });
});

describe('agenda — resumo do dia no telemóvel', () => {
  it('sem eventos: tudo a zero', () => {
    assert.deepEqual(resumoDia(undefined), { tarefas: 0, obrs: 0, alertas: 0, total: 0 });
  });

  it('conta cada tipo e o total', () => {
    assert.deepEqual(
      resumoDia({ tarefas: [1, 2, 3], obrs: [1], alertas: [1, 2] }),
      { tarefas: 3, obrs: 1, alertas: 2, total: 6 },
    );
  });

  it('conta todos os itens, mesmo os que não cabem nos chips', () => {
    assert.equal(resumoDia({ tarefas: [1, 2, 3], obrs: [1, 2, 3, 4], alertas: [] }).total, 7);
  });
});
