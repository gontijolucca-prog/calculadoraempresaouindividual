import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CALENDARIO_FISCAL_2026 } from './calendarioFiscal2026';
import { registosCalendario2026, mesclarCalendarioLocal, criarSemeadorCalendario } from './gabineteCalendario';
import type { Obrigacao } from './gabinete';

function ob(id: string, extra: Partial<Obrigacao> = {}): Obrigacao {
  return {
    id, tipo: 'iva', titulo: id, clienteId: 'c1', periodo: '2026-01',
    vencimento: 1000, estado: 'pendente', createdAt: 1, updatedAt: 1, ...extra,
  };
}

describe('calendário fiscal 2026 — lógica pura', () => {
  it('gera um registo por evento, com id determinístico e origem própria', () => {
    const regs = registosCalendario2026(12345);
    assert.equal(regs.length, CALENDARIO_FISCAL_2026.length);
    assert.deepEqual(regs.map((r) => r.id), CALENDARIO_FISCAL_2026.map((e) => e.id));
    assert.ok(regs.every((r) => r.origem === 'calendario_fiscal' && r.clienteId === '__calendario_fiscal_2026__'));
    assert.ok(regs.every((r) => r.createdAt === 12345 && r._updatedAt === 12345));
    const d = new Date(regs[0].vencimento);
    assert.equal(d.getHours(), 0, 'meio-dia local não passa para o dia seguinte');
  });

  it('mescla por id: servidor mais recente/entregue prevalece; base preservada', () => {
    const extras = [
      ob('cf1', { origem: 'calendario_fiscal', updatedAt: 10, vencimento: 500 }),
      ob('cf2', { origem: 'calendario_fiscal', updatedAt: 10, vencimento: 500 }),
      ob('cf3', { origem: 'calendario_fiscal', updatedAt: 10, vencimento: 500 }),
    ];
    const srvNovo = ob('cf1', { origem: 'calendario_fiscal', updatedAt: 20, vencimento: 900 });
    const srvEntregue = ob('cf2', { origem: 'calendario_fiscal', updatedAt: 5, estado: 'entregue' });
    const srvAntigo = ob('cf3', { origem: 'calendario_fiscal', updatedAt: 1, vencimento: 999 });
    const base = ob('cli1', { clienteId: 'c1' });
    const out = mesclarCalendarioLocal([base, srvNovo, srvEntregue, srvAntigo], extras);
    assert.equal(out.length, 4);
    assert.deepEqual(out.find((o) => o.id === 'cli1'), base);
    assert.deepEqual(out.find((o) => o.id === 'cf1'), srvNovo);
    assert.deepEqual(out.find((o) => o.id === 'cf2'), srvEntregue);
    assert.deepEqual(out.find((o) => o.id === 'cf3'), extras[2], 'servidor mais antigo não ganha');
  });

  it('sem calendário local e sem registos de calendário no servidor devolve a mesma lista', () => {
    const base = [ob('cli1')];
    assert.equal(mesclarCalendarioLocal(base, []), base);
  });

  it('sem calendário local remove registos de calendário antigos do servidor', () => {
    const base = ob('cli1');
    const antigo = ob('cf1', { origem: 'calendario_fiscal' });
    assert.deepEqual(mesclarCalendarioLocal([base, antigo], []), [base]);
  });
});

describe('semeador do calendário — idempotente', () => {
  it('chamadas concorrentes e repetidas só semeiam uma vez', async () => {
    const regs = registosCalendario2026(1);
    let gerar = 0; let gravouLocal = 0; let gravouCache = 0; let cache: Obrigacao[] = [];
    const semear = criarSemeadorCalendario({
      gerar: () => { gerar++; return regs; },
      lerCache: () => cache,
      gravarCache: (l) => { gravouCache++; cache = l; },
      gravarLocal: () => { gravouLocal++; },
    });
    await Promise.all([semear(), semear(), semear()]);
    await semear();
    assert.equal(gerar, 1);
    assert.equal(gravouLocal, 1);
    assert.equal(gravouCache, 1);
    assert.equal(cache.length, regs.length);
  });

  it('com cache completo e datas iguais não reescreve a coleção', async () => {
    const regs = registosCalendario2026(1);
    let gravouCache = 0;
    const semear = criarSemeadorCalendario({
      gerar: () => regs,
      lerCache: () => regs.map((r) => ({ ...r })),
      gravarCache: () => { gravouCache++; },
      gravarLocal: () => {},
    });
    await semear();
    assert.equal(gravouCache, 0);
  });

  it('corrige o vencimento de um registo de calendário já existente', async () => {
    const regs = registosCalendario2026(1);
    const errado = { ...regs[0], vencimento: 123, periodo: '1999-01' };
    let cache: Obrigacao[] = [errado];
    let gravouCache = 0;
    const semear = criarSemeadorCalendario({
      gerar: () => regs,
      lerCache: () => cache,
      gravarCache: (l) => { gravouCache++; cache = l; },
      gravarLocal: () => {},
    });
    await semear();
    assert.equal(gravouCache, 1);
    const corrigido = cache.find((o) => o.id === regs[0].id);
    assert.equal(corrigido?.vencimento, regs[0].vencimento);
    assert.equal(corrigido?.periodo, regs[0].periodo);
  });
});
