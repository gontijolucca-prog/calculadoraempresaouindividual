import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  chaveObrigacao, chaveDaCelula, estadosPorChave, chavesFechadas,
  familiaObrigacao, periodoDaObrigacao, registosDaChave, tarefasEspelho,
  obrigacoesDaTarefa,
} from './obrigacaoIdentidade';
import { prazosNotificaveis } from './notificacoes';
import type { Obrigacao, Tarefa } from './gabinete';

const obrig = (o: Partial<Obrigacao> & { id: string }): Obrigacao => ({
  tipo: 'iva', titulo: 'IVA 01/2026 — Cliente', clienteId: 'c1', clienteNome: 'Cliente',
  periodo: '2026-01', vencimento: new Date(2026, 1, 20).getTime(), estado: 'pendente', ...o,
} as Obrigacao);

const tarefa = (o: Partial<Tarefa> & { id: string }): Tarefa => ({
  titulo: 'IVA 01/2026 — Cliente', tipo: 'obrigacao', estado: 'todo', prioridade: 'media',
  origem: 'obrigacao_auto', clienteId: 'c1', clienteNome: 'Cliente', createdAt: 1, updatedAt: 1, ...o,
} as Tarefa);

describe('obrigacaoIdentidade — família e período', () => {
  it('modelo22 e modelo44 são a mesma obrigação', () => {
    const auto = obrig({ id: 'a', tipo: 'modelo22', periodo: '2025' });
    const quadro = obrig({ id: 'b', catalogoId: 'modelo44', periodo: '2025' });
    assert.equal(chaveObrigacao(auto), chaveObrigacao(quadro));
  });

  it('SAF-T automático e célula do quadro coincidem (dossier → saft)', () => {
    const auto = obrig({ id: 'a', tipo: 'dossier', catalogoId: 'saft', periodo: '2026-03' });
    const celula = obrig({ id: 'b', tipo: 'dossier', catalogoId: 'saft', periodo: '2026-03' });
    assert.equal(chaveObrigacao(auto), chaveObrigacao(celula));
    assert.equal(familiaObrigacao(auto), 'saft');
  });

  it('pilar manda sobre tipo: Salários não fecha a DMR', () => {
    const salarios = obrig({ id: 'a', tipo: 'ss', pilarId: 'salarios', mapa: 'rh' });
    const dmr = obrig({ id: 'b', tipo: 'ss', pilarId: 'dmr', mapa: 'rh' });
    assert.notEqual(chaveObrigacao(salarios), chaveObrigacao(dmr));
  });

  it('sem período usa o mês do vencimento', () => {
    assert.equal(periodoDaObrigacao({ periodo: '', vencimento: new Date(2026, 4, 31).getTime() } as Obrigacao), '2026-05');
  });

  it('empresas diferentes nunca colidem', () => {
    assert.notEqual(chaveObrigacao(obrig({ id: 'a' })), chaveObrigacao(obrig({ id: 'b', clienteId: 'c2' })));
  });
});

describe('obrigacaoIdentidade — estado efetivo', () => {
  it('entregue numa célula fecha o registo automático atrasado', () => {
    const auto = obrig({ id: 'auto', estado: 'atrasada' });
    const celula = obrig({ id: 'cel', estado: 'entregue', pilarId: 'iva', mapa: 'controlo' });
    const estados = estadosPorChave([auto, celula]);
    assert.equal(estados.get(chaveObrigacao(auto)!), 'entregue');
    assert.ok(chavesFechadas([auto, celula]).has(chaveObrigacao(auto)!));
  });

  it('dispensada também fecha; atrasada não', () => {
    const d = obrig({ id: 'd', estado: 'dispensada' });
    assert.ok(chavesFechadas([d]).has(chaveObrigacao(d)!));
    const a = obrig({ id: 'a', estado: 'atrasada' });
    assert.ok(!chavesFechadas([a]).has(chaveObrigacao(a)!));
  });

  it('registosDaChave traz todos os registos da mesma obrigação', () => {
    const auto = obrig({ id: 'auto', estado: 'atrasada' });
    const celula = obrig({ id: 'cel', pilarId: 'iva', mapa: 'controlo' });
    const outra = obrig({ id: 'outra', clienteId: 'c2' });
    const r = registosDaChave([auto, celula, outra], auto);
    assert.deepEqual(r.map(o => o.id).sort(), ['auto', 'cel']);
  });
});

describe('obrigacaoIdentidade — tarefas espelho', () => {
  it('encontra a tarefa automática da obrigação e o inverso', () => {
    const o = obrig({ id: 'o1' });
    const t = tarefa({ id: 't1' });
    assert.deepEqual(tarefasEspelho([t], [o]).map(x => x.id), ['t1']);
    assert.deepEqual(obrigacoesDaTarefa(t, [o]).map(x => x.id), ['o1']);
  });

  it('não apanha tarefas manuais nem de outra empresa', () => {
    const o = obrig({ id: 'o1' });
    assert.equal(tarefasEspelho([tarefa({ id: 'm', origem: 'manual' })], [o]).length, 0);
    assert.equal(tarefasEspelho([tarefa({ id: 'x', clienteId: 'c9' })], [o]).length, 0);
  });
});

describe('chaveDaCelula — período do mapa', () => {
  it('mensal usa AAAA-MM e trimestral usa o fecho do trimestre', () => {
    assert.equal(chaveDaCelula('c1', { id: 'iva', tipos: ['iva'] }, 2026, 1), 'c1|iva|2026-01');
    assert.equal(
      chaveDaCelula('c1', { id: 'iva', label: 'IVA trimestral', tipos: ['iva'] }, 2026, 3),
      'c1|iva|2026-T1',
    );
  });
});

describe('notificações — obrigação feita no mapa não avisa', () => {
  const hoje = new Date(2026, 2, 10).getTime(); // 10 mar 2026

  it('registo automático atrasado + célula entregue = sem aviso', () => {
    const auto = obrig({ id: 'auto', estado: 'atrasada', vencimento: new Date(2026, 1, 20).getTime() });
    const celula = obrig({ id: 'cel', estado: 'entregue', pilarId: 'iva', mapa: 'controlo' });
    assert.equal(prazosNotificaveis({ obrigacoes: [auto], hoje }).length, 1);
    assert.equal(prazosNotificaveis({ obrigacoes: [auto, celula], hoje }).length, 0);
  });

  it('célula atrasada continua a avisar uma só vez (sem duplicar automática+célula)', () => {
    const auto = obrig({ id: 'auto', estado: 'atrasada', vencimento: new Date(2026, 1, 20).getTime() });
    const celula = obrig({ id: 'cel', estado: 'atrasada', pilarId: 'iva', mapa: 'controlo' });
    assert.equal(prazosNotificaveis({ obrigacoes: [auto, celula], hoje }).length, 1);
  });

  it('outra empresa com a mesma obrigação não é silenciada', () => {
    const c1 = obrig({ id: 'a', estado: 'entregue' });
    const c2 = obrig({ id: 'b', clienteId: 'c2', estado: 'atrasada', vencimento: new Date(2026, 1, 20).getTime() });
    const r = prazosNotificaveis({ obrigacoes: [c1, c2], hoje });
    assert.equal(r.length, 1);
    assert.equal(r[0].clienteId, 'c2');
  });
});
