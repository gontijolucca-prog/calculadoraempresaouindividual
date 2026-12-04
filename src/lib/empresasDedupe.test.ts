// Testes da deteção/fusão de empresas duplicadas (lógica pura, sem Firebase).
// Correr: node --import tsx src/lib/empresasDedupe.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { gruposDuplicadas, empresasUnicas, juntarEmpresas, resumoFusao } from './empresasDedupe';
import type { EmpresaRecord } from './empresas';

const emp = (over: Partial<EmpresaRecord> & { id: string; nif: string }): EmpresaRecord => ({
  nome: `Empresa ${over.id}`,
  createdAt: 1000,
  updatedAt: 1000,
  profile: {} as EmpresaRecord['profile'],
  ...over,
});

describe('gruposDuplicadas', () => {
  it('agrupa só NIF válido repetido', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '500123454' }),
      emp({ id: 'b', nif: '500123454' }),
      emp({ id: 'c', nif: '505555557' }),
      emp({ id: 'd', nif: '' }),
      emp({ id: 'e', nif: '' }),
      emp({ id: 'f', nif: '123' }),
      emp({ id: 'g', nif: '500123454' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].nif, '500123454');
    assert.deepEqual(grupos[0].empresas.map((e) => e.id), ['a', 'b', 'g']);
  });

  it('não agrupa o NIF de preenchimento 123456789', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '123456789' }),
      emp({ id: 'b', nif: '123456789' }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('agrupa o mesmo NIF mesmo com o checksum errado', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'c', nif: '509123450' }),
      emp({ id: 'd', nif: '509 123 450' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.deepEqual(grupos[0].empresas.map(e => e.id), ['c', 'd']);
  });

  it('mesmo nome de empresa com NIFs diferentes agrupa com conflito', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '518123456', nome: 'Mykola & Vasyl, Lda' }),
      emp({ id: 'b', nif: '518599744', nome: 'Mykola & Vasyl, Lda' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].conflitoNif, true);
    assert.deepEqual([...(grupos[0].nifs || [])].sort(), ['518123456', '518599744']);
  });

  it('pessoas com o mesmo nome e NIFs diferentes não agrupam', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '509123457', nome: 'Maria Silva' }),
      emp({ id: 'b', nif: '518123456', nome: 'Maria Silva' }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('sem NIF, o mesmo nome (com pontuação diferente) agrupa e fica marcado fraco', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '', nome: 'Atlântico, Lda' }),
      emp({ id: 'b', nif: '', nome: 'Atlântico Lda' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.equal(grupos[0].fraco, true);
    assert.equal(grupos[0].nif, '');
  });

  it('sem NIF, mesmo nome mas emails diferentes são clientes distintos', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '', nome: 'Padaria Central', profile: { email: 'x@a.pt' } as never }),
      emp({ id: 'b', nif: '', nome: 'Padaria Central', profile: { email: 'y@a.pt' } as never }),
    ]);
    assert.equal(grupos.length, 0);
  });

  it('aceita NIF com espaços e não junta NIF inválido', () => {
    const grupos = gruposDuplicadas([
      emp({ id: 'a', nif: '500 123 454' }),
      emp({ id: 'b', nif: '500123454' }),
      emp({ id: 'c', nif: '12345678' }),
      emp({ id: 'd', nif: '12345678' }),
    ]);
    assert.equal(grupos.length, 1);
    assert.deepEqual(grupos[0].empresas.map((e) => e.id), ['a', 'b']);
  });
});

describe('juntarEmpresas', () => {
  it('preenche campos vazios do perfil e mantém os do que fica', () => {
    const manter = emp({ id: 'a', nif: '500123454', profile: { nome: 'Certo', cae: '', email: '' } as never });
    const outro = emp({ id: 'b', nif: '500123454', profile: { nome: 'Errado', cae: '62010', email: 'x@y.pt' } as never });
    const m = juntarEmpresas(manter, [outro]);
    const p = m.profile as unknown as Record<string, unknown>;
    assert.equal(p.nome, 'Certo');
    assert.equal(p.cae, '62010');
    assert.equal(p.email, 'x@y.pt');
  });

  it('une simulações sem duplicar ids e fica com a mais recente', () => {
    const s = (id: string, createdAt: number, resumo: string) =>
      ({ id, tipo: 'irs', label: 'IRS', createdAt, resumo, state: {} });
    const manter = emp({ id: 'a', nif: '500123454', simulacoes: [s('1', 10, 'velha'), s('2', 20, 'só no manter')] });
    const outro = emp({ id: 'b', nif: '500123454', simulacoes: [s('1', 30, 'nova'), s('3', 5, 'só no outro')] });
    const m = juntarEmpresas(manter, [outro]);
    assert.equal(m.simulacoes?.length, 3);
    assert.equal(m.simulacoes?.find((x) => x.id === '1')?.resumo, 'nova');
    assert.deepEqual(m.simulacoes?.map((x) => x.id), ['1', '2', '3']);
  });

  it('preserva o SAF-T mais completo e a data de importação', () => {
    const manter = emp({ id: 'a', nif: '500123454' });
    const outro = emp({ id: 'b', nif: '500123454', saftXml: '<AuditFile>grande</AuditFile>', saftFileName: 'a.xml', saftImportedAt: 50 });
    const terceiro = emp({ id: 'c', nif: '500123454', saftXml: '<A/>', saftFileName: 'b.xml', saftImportedAt: 90 });
    const m = juntarEmpresas(manter, [outro, terceiro]);
    assert.equal(m.saftXml, '<AuditFile>grande</AuditFile>');
    assert.equal(m.saftFileName, 'a.xml');
    assert.equal(m.saftImportedAt, 90);
  });

  it('preenche estado de simuladores em falta sem sobrepor', () => {
    const manter = emp({ id: 'a', nif: '500123454', sims: { irs: { x: 1 } } });
    const outro = emp({ id: 'b', nif: '500123454', sims: { irs: { x: 9 }, salario: { y: 2 } } });
    const m = juntarEmpresas(manter, [outro]);
    assert.deepEqual(m.sims, { irs: { x: 1 }, salario: { y: 2 } });
  });

  it('guarda a data de criação mais antiga', () => {
    const manter = emp({ id: 'a', nif: '500123454', createdAt: 500 });
    const outro = emp({ id: 'b', nif: '500123454', createdAt: 200 });
    assert.equal(juntarEmpresas(manter, [outro]).createdAt, 200);
  });

  it('sem SAF-T em nenhum, não inventa campos', () => {
    const m = juntarEmpresas(emp({ id: 'a', nif: '500123454' }), [emp({ id: 'b', nif: '500123454' })]);
    assert.equal(m.saftXml, undefined);
    assert.equal(m.saftFileName, undefined);
  });
});

describe('resumoFusao', () => {
  it('conta simulações ganhas e avisa quando o SAF-T só existe nos outros', () => {
    const grupo = {
      chave: 'nif:500123454', nif: '500123454', motivo: 'nif' as const, fraco: false,
      empresas: [
        emp({ id: 'a', nif: '500123454', simulacoes: [{ id: '1', tipo: 'irs', label: 'IRS', createdAt: 1, resumo: '', state: {} }] }),
        emp({ id: 'b', nif: '500123454', saftXml: '<A/>', simulacoes: [{ id: '2', tipo: 'irs', label: 'IRS', createdAt: 2, resumo: '', state: {} }] }),
      ],
    };
    const r = resumoFusao(grupo, 'a');
    assert.equal(r.apagadas, 1);
    assert.equal(r.simulacoes, 2);
    assert.equal(r.simulacoesGanhas, 1);
    assert.equal(r.temSaft, true);
    assert.equal(r.saftSoNosOutros, true);
  });
});

describe('empresasUnicas — seletores', () => {
  it('mostra um só registo por cliente (o mais recente)', () => {
    const lista = [
      emp({ id: 'a', nif: '500123454', updatedAt: 10 }),
      emp({ id: 'b', nif: '500123454', updatedAt: 20 }),
      emp({ id: 'c', nif: '512345678', updatedAt: 5 }),
    ];
    const r = empresasUnicas(lista);
    assert.deepEqual(r.map(e => e.id).sort(), ['b', 'c']);
  });

  it('sem duplicados devolve a lista intacta', () => {
    const lista = [emp({ id: 'a', nif: '500123454' }), emp({ id: 'b', nif: '512345678' })];
    assert.equal(empresasUnicas(lista).length, 2);
  });

  it('grupos só por nome também ficam com um registo', () => {
    const lista = [
      emp({ id: 'a', nif: '', nome: 'Atlântico, Lda', updatedAt: 10 }),
      emp({ id: 'b', nif: '', nome: 'Atlântico Lda', updatedAt: 20 }),
    ];
    assert.equal(empresasUnicas(lista).length, 1);
    assert.equal(empresasUnicas(lista)[0].id, 'b');
  });
});

describe('juntarEmpresas — NIF em conflito', () => {
  it('guarda os NIFs alternativos', () => {
    const m = juntarEmpresas(
      emp({ id: 'a', nif: '518123456', nome: 'Mykola & Vasyl, Lda' }),
      [emp({ id: 'b', nif: '518599744', nome: 'Mykola & Vasyl, Lda' })],
    );
    assert.deepEqual(m.nifsAlternativos, ['518123456', '518599744']);
  });
});
