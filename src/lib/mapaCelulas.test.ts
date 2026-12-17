// Testes do modelo de célula dos mapas. Correr: npx tsx src/lib/mapaCelulas.test.ts
import {
  resolverPilarLegado, correspondeCelula, obterObrigacaoCelula, estadoCelula,
  deduplicarCelulas, identidadeCelula,
  proximoEstado, construirObrigacaoDaCelula, chaveCelula, mesPermitidoNaCelula, construirIndiceCelulas, type CellKey,
} from './mapaCelulas';
import type { Obrigacao } from './gabinete';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}
const is = (label: string, got: unknown, exp: unknown) => ok(`${label} (${String(got)})`, got === exp);

const obr = (p: Partial<Obrigacao> & Pick<Obrigacao, 'id' | 'clienteId' | 'tipo' | 'vencimento'>): Obrigacao => {
  const d = new Date(p.vencimento);
  const periodo = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  return { titulo: p.id, periodo, estado: 'pendente', createdAt: 1, updatedAt: 1, ...p };
};

const PIP = (id: string, tipos: Obrigacao['tipo'][]) => ({ id, label: id, tipos });

const salarios = PIP('salarios', ['retencao', 'ss']);
const pagamentos = PIP('pagamentos', ['ss', 'retencao']);
const dmrAt = PIP('dmr_at', ['retencao']);
const dmrSs = PIP('dmr_ss', ['ss']);

// ── A: célula nova identifica-se por pilarId; não acende irmãs com os mesmos tipos
{
  const o = obr({
    id: 'o1', clienteId: 'c1', tipo: 'retencao', vencimento: new Date(2026, 2, 20).getTime(),
    mapa: 'rh', pilarId: 'salarios',
  });
  const k = (refId: string): CellKey => ({ clienteId: 'c1', mapa: 'rh', refId, ano: 2026, mes: 3 });
  ok('A: pertence a Salários', correspondeCelula(o, k('salarios'), salarios.tipos));
  ok('A: NÃO pertence a Pagamentos', !correspondeCelula(o, k('pagamentos'), pagamentos.tipos));
  ok('A: NÃO pertence a DMR-AT', !correspondeCelula(o, k('dmr_at'), dmrAt.tipos));
  ok('A: NÃO pertence a DMR-SS', !correspondeCelula(o, k('dmr_ss'), dmrSs.tipos));
}

// ── B: legado sem pilarId é atribuído a um só pilar (o mais específico)
{
  const legado = obr({ id: 'leg', clienteId: 'c1', tipo: 'retencao', vencimento: new Date(2026, 2, 20).getTime() });
  const mapa = resolverPilarLegado([legado], [salarios, pagamentos, dmrAt, dmrSs]);
  is('B: legado vai para o pilar mais específico', mapa.get('leg'), 'dmr_at');
  const k = (refId: string): CellKey => ({ clienteId: 'c1', mapa: 'rh', refId, ano: 2026, mes: 3 });
  ok('B: legado só acende DMR-AT', correspondeCelula(legado, k('dmr_at'), dmrAt.tipos, mapa));
  ok('B: legado não acende Salários', !correspondeCelula(legado, k('salarios'), salarios.tipos, mapa));
}

// ── C: Quadro — catalogoId vence tipos partilhados (saft vs modelo44)
{
  const saft = obr({
    id: 's1', clienteId: 'c1', tipo: 'dossier', vencimento: new Date(2026, 2, 5).getTime(), catalogoId: 'saft',
  });
  const kSaft: CellKey = { clienteId: 'c1', mapa: 'quadro', refId: 'saft', ano: 2026, mes: 3 };
  const kM44: CellKey = { clienteId: 'c1', mapa: 'quadro', refId: 'modelo44', ano: 2026, mes: 3 };
  ok('C: SAF-T acende SAF-T', correspondeCelula(saft, kSaft, ['dossier', 'outro']));
  ok('C: SAF-T não acende Modelo 44', !correspondeCelula(saft, kM44, ['modelo22', 'dossier']));
  const m44 = obr({ id: 'm1', clienteId: 'c1', tipo: 'modelo22', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'modelo44' });
  ok('C: Modelo 44 não acende SAF-T', !correspondeCelula(m44, kSaft, ['dossier', 'outro']));
}

// ── D: estados e ciclo do clique
{
  is('D: sem registo', estadoCelula(undefined), 'sem_dados');
  is('D: entregue', estadoCelula(obr({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0, estado: 'entregue' })), 'concluido');
  is('D: pendente é neutro', estadoCelula(obr({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0 })), 'sem_dados');
  is('D: dispensada é neutra', estadoCelula(obr({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0, estado: 'dispensada' })), 'sem_dados');
  is('D: ciclo ∅ → ✓', proximoEstado('sem_dados'), 'entregue');
  is('D: ciclo ✓ → ⊘', proximoEstado('concluido'), 'nao_aplica');
  is('D: ciclo ⊘ → ∅', proximoEstado('nao_aplica'), 'pendente');
  is('D: ciclo completo fecha', proximoEstado(estadoCelula({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0, periodo: '2026-03', titulo: 'x', estado: proximoEstado('nao_aplica'), createdAt: 1, updatedAt: 1 })), 'entregue');
  is('D: nao_aplica mostra ⊘', estadoCelula(obr({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0, estado: 'nao_aplica' })), 'nao_aplica');
  is('D: atrasada antiga mostra ⊘', estadoCelula(obr({ id: 'x', clienteId: 'c', tipo: 'iva', vencimento: 0, estado: 'atrasada' })), 'nao_aplica');
}

// ── E: construção da obrigação preserva identidade e grava a célula
{
  const existente = obr({ id: 'keep', clienteId: 'c1', tipo: 'ss', vencimento: 0, createdAt: 111, estado: 'entregue' });
  const novo = construirObrigacaoDaCelula(
    { clienteId: 'c1', mapa: 'controlo', refId: 'banco', ano: 2026, mes: 2 },
    { id: 'banco', label: 'Banco', labelFull: 'Rec. Bancária', tipos: ['dossier', 'outro'] },
    { id: 'c1', nome: 'Empresa A' }, existente, 999,
  );
  is('E: preserva id', novo.id, 'keep');
  is('E: preserva createdAt', novo.createdAt, 111);
  is('E: mapa', novo.mapa, 'controlo');
  is('E: pilarId', novo.pilarId, 'banco');
  ok('E: sem catalogoId', novo.catalogoId === undefined);
  is('E: tipo do pilar', novo.tipo, 'dossier');
  is('E: período', novo.periodo, '2026-02');
  is('E: vencimento dia 20', new Date(novo.vencimento).getDate(), 20);
  is('E: título com pilar completo', novo.titulo, 'Rec. Bancária 02/2026 — Empresa A');
  is('E: estado seguinte', novo.estado, 'nao_aplica');
  is('E: updatedAt', novo.updatedAt, 999);
}

// ── F: quadro sem pilarId grava catalogoId e limpa campos de mapa
{
  const novo = construirObrigacaoDaCelula(
    { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 8 },
    { id: 'iva', label: 'IVA', tipos: ['iva'] },
    { id: 'c1', nome: 'Empresa A' }, undefined, 500,
  );
  is('F: catalogoId', novo.catalogoId, 'iva');
  ok('F: sem mapa', novo.mapa === undefined);
  ok('F: sem pilarId', novo.pilarId === undefined);
  is('F: título do quadro', novo.titulo, 'IVA 08/2026 — Empresa A');
}

// ── G: legado do Quadro não é reclamado por células de mapa
{
  const legadoMapa = obr({ id: 'lm', clienteId: 'c1', tipo: 'retencao', vencimento: new Date(2026, 2, 20).getTime(), mapa: 'rh', pilarId: 'salarios' });
  ok('G: célula de mapa não cai no Quadro', !correspondeCelula(legadoMapa, { clienteId: 'c1', mapa: 'quadro', refId: 'ss', ano: 2026, mes: 3 }, ['ss', 'retencao']));
}

// ── H: apagado e mês errado não contam
{
  const apagado = obr({ id: 'd', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', deletedAt: 5 });
  ok('H: apagado ignorado', !correspondeCelula(apagado, { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 3 }, ['iva']));
  const c = obr({ id: 'c', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 11, 20).getTime(), catalogoId: 'iva' });
  ok('H: dezembro não é janeiro', !correspondeCelula(c, { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2027, mes: 1 }, ['iva']));
  ok('H: dezembro é dezembro', correspondeCelula(c, { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 12 }, ['iva']));
}

// ── I: desempate estável e chave
{
  const p = obr({ id: 'p', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'pendente', updatedAt: 10 });
  const e = obr({ id: 'e', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'entregue', updatedAt: 5 });
  const best = obterObrigacaoCelula([p, e], { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 3 }, ['iva']);
  is('I: último a gravar ganha (pendente 10 > entregue 5)', best?.id, 'p');

  // Mesma hora: o estado desempata para não perder a conclusão.
  const p2 = obr({ id: 'p2', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'pendente', updatedAt: 7 });
  const e2 = obr({ id: 'e2', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'entregue', updatedAt: 7 });
  is('I: empate no mesmo ms → entregue', obterObrigacaoCelula([p2, e2], { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 3 }, ['iva'])?.id, 'e2');
  is('I: chave', chaveCelula({ clienteId: 'c1', mapa: 'rh', refId: 'dmr_at', ano: 2026, mes: 3 }), 'c1|rh|dmr_at|2026-03');
}

// ── I-bis: duas gravações offline da mesma célula (leitura)
{
  const velha = obr({ id: 'v', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'entregue', updatedAt: 100 });
  const nova = obr({ id: 'n', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'pendente', updatedAt: 200 });
  const outraCelula = obr({ id: 'o', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 3, 20).getTime(), catalogoId: 'iva', periodo: '2026-04', estado: 'pendente', updatedAt: 150 });
  const legado = obr({ id: 'l', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), estado: 'pendente', updatedAt: 1 });
  const apagada = obr({ id: 'a', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 2, 20).getTime(), catalogoId: 'iva', estado: 'pendente', updatedAt: 300, deletedAt: 300 });

  const r = deduplicarCelulas([velha, nova, outraCelula, legado, apagada]);
  is('I-bis: ficou a mais recente', r.lista.find(o => o.id === 'n')?.id, 'n');
  is('I-bis: a antiga saiu da lista', r.lista.some(o => o.id === 'v'), false);
  is('I-bis: contou 1 removida', r.removidos, 1);
  is('I-bis: outra célula intacta', r.lista.some(o => o.id === 'o'), true);
  is('I-bis: legado intacto', r.lista.some(o => o.id === 'l'), true);
  is('I-bis: lixeira intacta', r.lista.some(o => o.id === 'a'), true);
  is('I-bis: identidade da célula', identidadeCelula(nova), 'c1|quadro|iva|2026-03');
  is('I-bis: legado sem identidade', identidadeCelula(legado), null);
}

// ── J: legado do Quadro com tipos partilhados acende SÓ uma linha
{
  const legadoDossier = obr({
    id: 'q-leg', clienteId: 'c1', tipo: 'dossier', vencimento: new Date(2026, 2, 20).getTime(),
  });
  const catalogo = [
    { id: 'modelo44', label: 'Modelo 44', tipos: ['modelo22', 'dossier'] as Obrigacao['tipo'][] },
    { id: 'saft', label: 'Envio SAFT', tipos: ['dossier', 'outro'] as Obrigacao['tipo'][] },
    { id: 'banco', label: 'Banco', tipos: ['dossier', 'outro'] as Obrigacao['tipo'][] },
  ];
  const mapa = resolverPilarLegado([legadoDossier], catalogo);
  is('J: legado do Quadro vai para uma linha', mapa.get('q-leg'), 'modelo44');
  const k = (refId: string): CellKey => ({ clienteId: 'c1', mapa: 'quadro', refId, ano: 2026, mes: 3 });
  ok('J: acende Modelo 44', correspondeCelula(legadoDossier, k('modelo44'), catalogo[0].tipos, mapa));
  ok('J: NÃO acende SAFT', !correspondeCelula(legadoDossier, k('saft'), catalogo[1].tipos, mapa));
  ok('J: NÃO acende Banco', !correspondeCelula(legadoDossier, k('banco'), catalogo[2].tipos, mapa));
}


// ── S: célula mensal nasce com prazo no mês seguinte (não no próprio mês)
{
  const k: CellKey = { clienteId: 'c1', mapa: 'quadro', refId: 'iva', ano: 2026, mes: 1 };
  const p = construirObrigacaoDaCelula(k, { id: 'iva', label: 'IVA', tipos: ['iva'] }, { id: 'c1', nome: 'Cliente' });
  const d = new Date(p.vencimento);
  ok('S: período mensal janeiro', p.periodo === '2026-01');
  ok('S: vencimento em fevereiro', d.getMonth() === 1);
}



// ── K: periodo manda, não o vencimento (bug da célula seguinte)
{
  const base = { clienteId: 'c1', clienteNome: 'Cliente', catalogoId: 'iva', tipo: 'iva' as const, estado: 'entregue' as const, createdAt: 1, updatedAt: 1 };
  const jan = obr({ ...base, id: 'k1', titulo: 'IVA 01/2026', periodo: '2026-01', vencimento: new Date(2026, 1, 20).getTime() });
  const kJan = { clienteId: 'c1', mapa: 'quadro' as const, refId: 'iva', ano: 2026, mes: 1 };
  const kFev = { clienteId: 'c1', mapa: 'quadro' as const, refId: 'iva', ano: 2026, mes: 2 };
  ok('K: janeiro com vencimento em fevereiro pertence a janeiro', correspondeCelula(jan, kJan, ['iva']));
  ok('K: não pertence a fevereiro', !correspondeCelula(jan, kFev, ['iva']));
  const legado = obr({ ...base, id: 'k2', titulo: 'IVA legado', periodo: '', vencimento: new Date(2026, 1, 20).getTime() });
  ok('K: legado sem periodo usa o vencimento', correspondeCelula(legado, kFev, ['iva']));
}


// ── Q: IVA trimestral pertence à célula do fim do trimestre, não ao vencimento
{
  const q = obr({ id: 'q1', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 4, 20).getTime(), periodo: '2026-T1' });
  const kq = (mes: number): CellKey => ({ clienteId: 'c1', mapa: 'quadro', refId: 'iva_trimestral', ano: 2026, mes });
  ok('Q: T1 acende março', correspondeCelula(q, kq(3), ['iva']));
  ok('Q: T1 não acende maio (vencimento)', !correspondeCelula(q, kq(5), ['iva']));
  ok('Q: T1 não acende fevereiro', !correspondeCelula(q, kq(2), ['iva']));
}

// ── R: criar a célula trimestral grava 2026-Tn, não 2026-MM
{
  const kq: CellKey = { clienteId: 'c1', mapa: 'quadro', refId: 'iva_trimestral', ano: 2026, mes: 3 };
  const p = construirObrigacaoDaCelula(kq, { id: 'iva_trimestral', label: 'IVA Trimestral', tipos: ['iva'] }, { id: 'c1', nome: 'Cliente' });
  ok('R: período trimestral T1', p.periodo === '2026-T1');
  const d = new Date(p.vencimento);
  ok('R: vencimento em maio', d.getMonth() === 4);
}

// ── S: pilar trimestral só grava nas células de fecho
{
  const tri = { id: 'iva_tri', label: 'IVA Trimestral', labelShort: 'IVA Trim.', labelFull: 'IVA Trimestral', tipos: ['iva' as const] };
  ok('S: janeiro não é célula de fecho', !mesPermitidoNaCelula(tri, 1));
  ok('S: fevereiro não é célula de fecho', !mesPermitidoNaCelula(tri, 2));
  ok('S: março é célula de fecho', mesPermitidoNaCelula(tri, 3));
  ok('S: junho/setembro/dezembro são de fecho', [6, 9, 12].every(m => mesPermitidoNaCelula(tri, m)));
  const mensal = { id: 'iva', label: 'IVA', labelShort: 'IVA', labelFull: 'IVA', tipos: ['iva' as const] };
  ok('S: pilar mensal aceita qualquer mês', mesPermitidoNaCelula(mensal, 1) && mesPermitidoNaCelula(mensal, 12));
  ok('S: construir num mês errado não devia ser chamado, mas grava T1', construirObrigacaoDaCelula(
    { clienteId: 'c1', mapa: 'quadro', refId: 'iva_tri', ano: 2026, mes: 1 }, tri, { id: 'c1', nome: 'C' },
  ).periodo === '2026-T1');
}

// ── T: índice de células ≡ procura por célula (mesma obrigação efectiva)
{
  const refs = [salarios, pagamentos, dmrAt, dmrSs];
  const lista = [
    // explícita de mapa/pilar (salários, março)
    obr({ id: 't1', clienteId: 'c1', tipo: 'ss', vencimento: new Date(2026, 3, 20).getTime(), periodo: '2026-03', mapa: 'rh', pilarId: 'salarios', estado: 'entregue', updatedAt: 10 }),
    // duplicada da mesma célula, mais antiga → perde (LWW)
    obr({ id: 't2', clienteId: 'c1', tipo: 'ss', vencimento: new Date(2026, 3, 20).getTime(), periodo: '2026-03', mapa: 'rh', pilarId: 'salarios', estado: 'pendente', updatedAt: 5 }),
    // legado sem identidade: vai para dmr_ss (o mais específico) via mapa de legado
    obr({ id: 't3', clienteId: 'c1', tipo: 'ss', vencimento: new Date(2026, 2, 20).getTime(), periodo: '2026-02', estado: 'atrasada', updatedAt: 7 }),
    // trimestral: período T1 → março
    obr({ id: 't4', clienteId: 'c1', tipo: 'iva', vencimento: new Date(2026, 4, 20).getTime(), periodo: '2026-T1', catalogoId: 'iva_trimestral', estado: 'entregue', updatedAt: 9 }),
    // apagada: nunca entra
    obr({ id: 't5', clienteId: 'c1', tipo: 'ss', vencimento: new Date(2026, 3, 20).getTime(), periodo: '2026-03', mapa: 'rh', pilarId: 'salarios', estado: 'entregue', updatedAt: 99, deletedAt: 123 }),
  ] as Obrigacao[];
  const legado = resolverPilarLegado(lista.filter(o => o.clienteId === 'c1'), refs);
  const legadoPorCliente = new Map([['c1', legado]]);
  const indiceRh = construirIndiceCelulas(lista, 'rh', refs, legadoPorCliente);
  const indiceQ = construirIndiceCelulas(lista, 'quadro', [PIP('iva_trimestral', ['iva'])], legadoPorCliente);
  const casos: Array<[CellKey, readonly Obrigacao['tipo'][], Map<string, string> | undefined, Map<string, Obrigacao>]> = [
    [{ clienteId: 'c1', mapa: 'rh', refId: 'salarios', ano: 2026, mes: 3 }, ['ss', 'retencao'], legado, indiceRh],
    [{ clienteId: 'c1', mapa: 'rh', refId: 'dmr_ss', ano: 2026, mes: 2 }, ['ss'], legado, indiceRh],
    [{ clienteId: 'c1', mapa: 'rh', refId: 'pagamentos', ano: 2026, mes: 3 }, ['ss', 'retencao'], legado, indiceRh],
    [{ clienteId: 'c1', mapa: 'quadro', refId: 'iva_trimestral', ano: 2026, mes: 3 }, ['iva'], legado, indiceQ],
  ];
  for (const [k, tipos, leg, indice] of casos) {
    const esperado = obterObrigacaoCelula(lista, k, tipos, leg)?.id ?? null;
    const got = indice.get(chaveCelula(k))?.id ?? null;
    ok(`T: índice ≡ procura ${k.mapa}/${k.refId}/${k.mes} (${esperado})`, got === esperado);
  }
  ok('T: duplicada antiga perde para a mais recente', indiceRh.get(chaveCelula(casos[0][0]))?.id === 't1');
  ok('T: apagada nunca entra no índice', ![...indiceRh.values()].some(o => o.id === 't5'));
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes de célula passaram.');
process.exit(0);
