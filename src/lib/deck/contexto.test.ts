// Testes do contexto seguro para a IA — sem PII, com dados certos, ≤ 6000 chars.
// Correr: node --import tsx src/lib/deck/contexto.test.ts
import {
  buildPropostaContexto, buildContextoEditorProposta, limitarContexto, contextoJson, contemChaveProibida,
  resumoContexto, CHAVES_PROIBIDAS, CONTEXTO_MAX_CHARS, type PropostaContexto,
} from './contexto';
import { agregarFecho } from './fecho';
import { defaultHonorariosConfig } from '../honorarios';
import type { OfficeSettings } from '../officeSettings';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const office: OfficeSettings = {
  tipo: 'individual', nome: 'Escritório Alfa', nif: '123456789', cedulaProfissional: 'CC-999',
  contabilistaResponsavel: 'Ana Silva', numeroInscricaoOCC: 'OCC-1', representanteLegal: '',
  morada: 'Rua Secreta 42', codigoPostal: '1000-001', localidade: 'Lisboa',
  telefone: '912345678', email: 'geral@escritorio.pt', website: 'https://escritorio.pt',
  iban: 'PT50000201231234567890154', foroComarca: 'Lisboa', logoDataUrl: 'data:image/png;base64,AAA',
  corPrimaria: '#0B3B5E', anoFundacao: 2010, historia: 'Escritório de contabilidade com história.',
};
const cliente = {
  id: 'emp_1', nome: 'Café Central Lda', nif: '501234567',
  profile: {
    tipoEntidade: 'lda', faturaçaoAnualPrevista: 250000, nrFuncionarios: 4,
    regimeContabilidade: 'organizada', atividadePrincipal: 'Restauração',
  },
} as never;
const briefing = { setor: 'Restauração', dimensao: '4 pessoas', faturacao: '250 000 €', objetivo: 'Abrir segunda loja' };

const ctx = buildPropostaContexto({
  finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente, briefing,
  clienteExtra: { municipio: 'Lisboa', cae: '56111', regimeIva: 'trimestral', nrTrabalhadores: 5, faturacaoAnual: 999999 },
});
const json = JSON.stringify(ctx);

check('inclui escritório', ctx.escritorio.nome === 'Escritório Alfa' && ctx.escritorio.localidade === 'Lisboa');
check('inclui cliente comercial', ctx.cliente?.nome === 'Café Central Lda');
check('inclui setor e briefing', ctx.cliente?.setor === 'Restauração' && ctx.cliente?.briefing?.objetivo === 'Abrir segunda loja');
check('faturação em milhares arredondada', ctx.cliente?.faturacaoAnualMilhares === 250);
check('inclui totais de pricingFor', (ctx.totais?.linhas.length ?? 0) > 0 && (ctx.totais?.mesSemIva.length ?? 0) > 10);
check('inclui serviços do catálogo', ctx.servicos.length > 0 && ctx.servicos.every((s) => typeof s.nome === 'string'));
check('limites presentes', ctx.limites.maxChars === 6000 && ctx.limites.maxCards === 8);

for (const proibido of ['123456789', '501234567', 'PT50000201231234567890154', '912345678', 'geral@escritorio.pt', 'Rua Secreta', '1000-001', 'Ana Silva']) {
  check(`não contém valor sensível: ${proibido}`, !json.includes(proibido));
}
check('não contém chaves proibidas', !contemChaveProibida(ctx));
check('contemChaveProibida detecta nif aninhado', contemChaveProibida({ a: { b: [{ nif: '1' }] } }));
check('contemChaveProibida detecta saftXml', contemChaveProibida({ cliente: { saftXml: 'x' } }));
check('chaves proibidas incluem nif/iban/email', (CHAVES_PROIBIDAS as readonly string[]).includes('nif') && (CHAVES_PROIBIDAS as readonly string[]).includes('iban'));
check('fecho ausente em proposta', ctx.fecho === undefined);
check('serviços limitados a 8', ctx.servicos.length <= 8);

const semNome = buildPropostaContexto({ finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente, incluirNomeCliente: false });
check('nome do cliente pode ser omitido', semNome.cliente?.nome === undefined && semNome.cliente?.ref === 'Cliente A');

// ── Modo privacidade do editor: nenhum dado identificativo sai para o modelo ─
const profileBase = ((cliente as { profile?: Record<string, unknown> }).profile ?? {});
const clienteComCAE = {
  ...(cliente as Record<string, unknown>),
  profile: { ...profileBase, cae: '56111', atividadePrincipal: 'Restauração' },
} as never;
const editorCtx = buildContextoEditorProposta({
  finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente: clienteComCAE, briefing,
  clienteExtra: { municipio: 'Portimão', cae: '56111', territorio: 'Algarve', faturacaoAnual: 999999 },
});
const editorJson = JSON.stringify(editorCtx);
check('editor: nome do cliente nunca é enviado', editorCtx.cliente?.nome === undefined && editorCtx.cliente?.ref === 'Cliente A');
check('editor: CAE, município, território e faturação da ficha são omitidos',
  editorCtx.cliente?.cae === undefined && editorCtx.cliente?.municipio === undefined
  && editorCtx.cliente?.territorio === undefined && editorCtx.cliente?.faturacaoAnualMilhares === undefined);
check('editor: faturação do briefing também é omitida', editorCtx.cliente?.briefing?.faturacao === undefined);
check('editor: JSON não contém nome/CAE/município/faturação', !editorJson.includes('Café Central') && !editorJson.includes('56111') && !editorJson.includes('Portimão') && !editorJson.includes('Algarve') && !editorJson.includes('250 000'));
check('editor: mantém o que é preciso para escrever (setor, objetivo, totais)', editorCtx.cliente?.setor === 'Restauração' && editorCtx.cliente?.briefing?.objetivo === 'Abrir segunda loja' && (editorCtx.totais?.linhas.length ?? 0) > 0);
check('editor: contexto continua sem chaves proibidas', !contemChaveProibida(editorCtx));

const fecho = agregarFecho({
  ano: 2026,
  clienteId: 'emp_1',
  previsa: { volumeNegocios: 300000, c701_rai: 45000, useRaiCalc: false },
  obrigacoes: [
    { tipo: 'iva', estado: 'entregue', clienteId: 'emp_1' },
    { tipo: 'iva', estado: 'pendente', clienteId: 'emp_1' },
    { tipo: 'ss', estado: 'atrasada', clienteId: 'emp_1' },
    { tipo: 'iva', estado: 'entregue', clienteId: 'outro' },
  ],
  tarefas: [{ estado: 'atrasada', clienteId: 'emp_1' }, { estado: 'done', clienteId: 'emp_1' }],
  simulacoes: [{ tipo: 'tax', resumo: 'LDA poupa 4.200 €/ano' }],
});
check('fecho agrega volume e RAI em milhares', fecho.volumeNegociosMilhares === 300 && fecho.raiMilhares === 45);
check('fecho agrega obrigações só do cliente', fecho.obrigacoes.length === 2 && fecho.obrigacoes.find((o) => o.tipo === 'iva')?.total === 2);
check('fecho conta tarefas atrasadas', fecho.tarefasAtrasadas === 1);
check('fecho gera recomendações reais', (fecho.recomendacoes ?? []).some((r) => r.includes('IVA')) && (fecho.recomendacoes ?? []).some((r) => r.includes('Segurança Social')));
check('fecho ignora cliente errado', fecho.obrigacoes.every((o) => o.tipo !== 'outro'));

const ctxFecho = buildPropostaContexto({ finalidade: 'fecho_contas', office, honorarios: defaultHonorariosConfig, cliente, fecho });
check('contexto fecho inclui fecho', !!ctxFecho.fecho && ctxFecho.fecho.exercicio === 2026 && ctxFecho.fecho.obrigacoes.length === 2);
const ctxPropostaComFecho = buildPropostaContexto({ finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente, fecho });
check('contexto proposta não leva fecho', ctxPropostaComFecho.fecho === undefined);

const grande: PropostaContexto = {
  ...ctx,
  escritorio: { ...ctx.escritorio, historia: 'palavra '.repeat(2000) },
  fecho: { ...fecho, recomendacoes: Array.from({ length: 8 }, () => 'Recomendação muito comprida '.repeat(10)), simulacoesResumo: Array.from({ length: 6 }, () => ({ tipo: 'tax', resumo: 'resumo '.repeat(30) })) },
};
const limitado = limitarContexto(grande);
check('contexto grande fica ≤ 6000 chars', contextoJson(grande).length <= CONTEXTO_MAX_CHARS && JSON.stringify(limitado).length <= CONTEXTO_MAX_CHARS);
check('limitar mantém os totais', JSON.stringify(limitado.totais) === JSON.stringify(grande.totais));
check('limitar mantém nome do cliente', limitado.cliente?.nome === 'Café Central Lda');
const fechoGigante = limitarContexto({ ...grande, totais: undefined });
check('limitador aguenta sem totais', JSON.stringify(fechoGigante).length <= CONTEXTO_MAX_CHARS);

const resumo = resumoContexto(ctx);
check('resumo mostra escritório, cliente e preço', resumo.some((l) => l.label === 'Escritório') && resumo.some((l) => l.label === 'Cliente') && resumo.some((l) => l.label === 'Preço mensal'));

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes de contexto passaram.');
