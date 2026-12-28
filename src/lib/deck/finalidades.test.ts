// Testes das 3 finalidades + construção determinística + fallback IA.
// Correr: node --import tsx src/lib/deck/finalidades.test.ts
import { FINALIDADES, FINALIDADE_IDS, FINALIDADE_LIST, isFinalidade, resolveFinalidade, type Finalidade } from './finalidades';
import { buildCardsFinalidade, buildPropostaInicial, FechoSemDadosError, newDeckId } from './buildPorFinalidade';
import { agregarFecho, faltasFecho, temDadosFecho, type FechoDados } from './fecho';
import { buildTemplateCards, pricingFor, type DeckCliente } from './build';
import { chooseDeckFinalidade, prepareAiCard, prepareAiCards, prepareAiFinalidade } from './plan';
import { validateDeck, MAX_CARDS } from './types';
import { DECK_TEMPLATE_IDS, type DeckTemplateId } from './templates';
import { defaultHonorariosConfig } from '../honorarios';
import type { OfficeSettings } from '../officeSettings';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const office: OfficeSettings = {
  tipo: 'sociedade', nome: 'Escritório Alfa', nif: '123456789', cedulaProfissional: 'CC-999',
  contabilistaResponsavel: 'Ana Silva', numeroInscricaoOCC: 'OCC-1', representanteLegal: 'Rui Costa',
  morada: 'Rua A 1', codigoPostal: '1000-001', localidade: 'Lisboa',
  telefone: '912345678', email: 'geral@escritorio.pt', website: 'https://escritorio.pt',
  iban: '', foroComarca: 'Lisboa', logoDataUrl: '', corPrimaria: '#0B3B5E', anoFundacao: 2010,
  historia: 'Contabilidade de proximidade desde 2010.',
};
const cliente: DeckCliente = {
  id: 'emp_1', nome: 'Café Central Lda', nif: '501234567',
  profile: { tipoEntidade: 'lda', faturaçaoAnualPrevista: 250000, nrFuncionarios: 4, regimeContabilidade: 'organizada' },
};
const briefing = { setor: 'Restauração', dimensao: '4 pessoas', faturacao: '250 000 €', objetivo: 'Abrir segunda loja' };
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);

const fecho: FechoDados = agregarFecho({
  ano: 2026,
  previsa: { volumeNegocios: 300000, c701_rai: 45000, useRaiCalc: false },
  obrigacoes: [
    { tipo: 'iva', estado: 'entregue', clienteId: 'emp_1' },
    { tipo: 'iva', estado: 'pendente', clienteId: 'emp_1' },
    { tipo: 'ss', estado: 'atrasada', clienteId: 'emp_1' },
  ],
  tarefas: [{ estado: 'atrasada', clienteId: 'emp_1' }],
  simulacoes: [{ tipo: 'tax', resumo: 'Comparação de regimes concluída' }],
});

// ── Metadados das finalidades ────────────────────────────────────────────────
check('3 finalidades', FINALIDADE_IDS.length === 3 && FINALIDADE_LIST.length === 3);
check('rótulos pedidos', FINALIDADES.proposta.label === 'Proposta a novo cliente' && FINALIDADES.fecho_contas.label === 'Fecho de contas' && FINALIDADES.apresentacao.label === 'Apresentação / novo cliente');
check('cada finalidade sugere um template válido', FINALIDADE_LIST.every((f) => (DECK_TEMPLATE_IDS as readonly string[]).includes(f.templateDefault)));
check('fecho exige cliente e fecho', FINALIDADES.fecho_contas.precisaCliente && FINALIDADES.fecho_contas.precisaFecho);
check('isFinalidade / resolveFinalidade', isFinalidade('fecho_contas') && !isFinalidade('outra') && resolveFinalidade(undefined) === 'proposta');
check('builds diferentes por finalidade', new Set(FINALIDADE_LIST.map((f) => f.templateDefault)).size === 3);

// ── Construção determinística ────────────────────────────────────────────────
function build(finalidade: Finalidade, template: DeckTemplateId = FINALIDADES[finalidade].templateDefault) {
  return buildPropostaInicial({
    id: 'd_test', finalidade, template, office, honorarios: defaultHonorariosConfig, cliente,
    briefing, fecho, ownerUid: 'u1', gabineteId: 'g1', now: NOW,
  });
}

for (const fin of FINALIDADE_IDS) {
  const a = build(fin);
  const b = build(fin);
  check(`${fin}: determinístico (duas chamadas iguais)`, JSON.stringify(a) === JSON.stringify(b));
  check(`${fin}: guarda template e finalidade`, a.template === FINALIDADES[fin].templateDefault && a.finalidade === fin);
  check(`${fin}: começa na capa`, a.cards[0]?.kind === 'cover');
  check(`${fin}: fecha com contacto`, a.cards[a.cards.length - 1]?.kind === 'contact');
  check(`${fin}: deck válido (3–8 cards)`, validateDeck(a.cards).length === 0 && a.cards.length <= MAX_CARDS);
  check(`${fin}: ids únicos`, new Set(a.cards.map((c) => c.id)).size === a.cards.length);
  check(`${fin}: título e cliente guardados`, a.clienteId === 'emp_1' && a.clienteNome === 'Café Central Lda' && a.titulo.length > 5);
}

const prop = build('proposta');
const preco = pricingFor({ office, honorarios: defaultHonorariosConfig, cliente });
const propPricing = prop.cards.find((c) => c.kind === 'pricing');
check('proposta: preço real de pricingFor', !!propPricing && propPricing.subtitle === preco.subtitle && JSON.stringify(propPricing.items) === JSON.stringify(preco.items));
check('proposta: inclui diagnóstico do briefing', JSON.stringify(prop.cards).includes('Restauração') && JSON.stringify(prop.cards).includes('Abrir segunda loja'));
check('proposta: guarda respostas', prop.respostas?.setor === 'Restauração' && prop.respostas?.objetivo === 'Abrir segunda loja');

const fechoDeck = build('fecho_contas');
const fechoJson = JSON.stringify(fechoDeck.cards);
check('fecho: título com exercício', fechoDeck.cards[0].title === 'Fecho de contas 2026');
check('fecho: usa números reais (300 mil / 45 mil)', fechoJson.includes('300 mil') && fechoJson.includes('45 mil'));
check('fecho: obrigações reais no deck', fechoJson.includes('IVA') && fechoJson.includes('Segurança Social'));
check('fecho: não inventa card de preço', !fechoDeck.cards.some((c) => c.kind === 'pricing'));

let threw = false;
try {
  buildCardsFinalidade('fecho_contas', { office, honorarios: defaultHonorariosConfig, cliente, fecho: { exercicio: 2026, obrigacoes: [] }, now: NOW });
} catch (e) { threw = e instanceof FechoSemDadosError; }
check('fecho vazio é bloqueado', threw);
check('temDadosFecho false para fecho vazio', !temDadosFecho({ exercicio: 2026, obrigacoes: [] }));
check('faltasFecho lista o que falta', faltasFecho({ exercicio: 2026, obrigacoes: [] }).length >= 3);

const apre = build('apresentacao');
check('apresentação: inclui quem somos e investimento base', apre.cards.some((c) => c.kind === 'section') && apre.cards.some((c) => c.kind === 'pricing'));
check('apresentação: sem briefing também é válida', validateDeck(buildCardsFinalidade('apresentacao', { office, honorarios: defaultHonorariosConfig, cliente: null, now: NOW })).length === 0);

// ── IA: preço sempre reinjetado; fallback determinístico ──────────────────────
const aiRaw = [
  { kind: 'cover', title: 'Fecho 2026', subtitle: 'Cliente' },
  { kind: 'bullets', title: 'Resumo', items: [{ label: 'Contas em ordem', value: 'sim' }] },
  { kind: 'pricing', title: 'Investimento', subtitle: '99 €', items: [{ label: 'Inventado', value: '0 €' }] },
  { kind: 'contact', title: 'Contacto', items: [{ label: 'Email', value: 'x@y.pt' }] },
];
const aiFecho = prepareAiFinalidade(aiRaw, 'fecho_contas', { office, honorarios: defaultHonorariosConfig, cliente });
check('IA fecho: preço inventado substituído pelo real', !!aiFecho && aiFecho.some((c) => c.kind === 'pricing' && c.subtitle === preco.subtitle) && !JSON.stringify(aiFecho).includes('Inventado'));
const aiSemPreco = prepareAiFinalidade(aiRaw.filter((c) => c.kind !== 'pricing'), 'fecho_contas', { office, honorarios: defaultHonorariosConfig, cliente });
check('IA fecho: sem card de preço não injeta preço', !!aiSemPreco && !aiSemPreco.some((c) => c.kind === 'pricing'));
const aiPropSemPreco = prepareAiFinalidade(aiRaw.filter((c) => c.kind !== 'pricing'), 'proposta', { office, honorarios: defaultHonorariosConfig, cliente });
check('IA proposta: injeta preço real quando falta', !!aiPropSemPreco && aiPropSemPreco.some((c) => c.kind === 'pricing' && c.subtitle === preco.subtitle));
const aiApreSemPreco = prepareAiFinalidade(aiRaw.filter((c) => c.kind !== 'pricing'), 'apresentacao', { office, honorarios: defaultHonorariosConfig, cliente });
check('IA apresentação: injeta preço real quando falta', !!aiApreSemPreco && aiApreSemPreco.some((c) => c.kind === 'pricing' && c.subtitle === preco.subtitle));
check('prepareAiCards mantém comportamento (preço obrigatório)', !!prepareAiCards(aiRaw.filter((c) => c.kind !== 'pricing'), { office, honorarios: defaultHonorariosConfig, cliente })?.some((c) => c.kind === 'pricing'));

const input = { office, honorarios: defaultHonorariosConfig, cliente, briefing, fecho, now: NOW };
const escolhaIa = chooseDeckFinalidade(aiRaw, 'fecho_contas', input);
check('chooseDeckFinalidade usa IA válida', escolhaIa.source === 'ai' && escolhaIa.cards.length >= 3);
const escolhaFallback = chooseDeckFinalidade('lixo', 'fecho_contas', input);
check('chooseDeckFinalidade cai no determinístico da finalidade', escolhaFallback.source === 'template' && JSON.stringify(escolhaFallback.cards) === JSON.stringify(fechoDeck.cards));
const escolhaFallbackProp = chooseDeckFinalidade(null, 'proposta', input);
check('fallback proposta = buildCardsFinalidade', JSON.stringify(escolhaFallbackProp.cards) === JSON.stringify(prop.cards));

const card = prop.cards[1];
const novo = prepareAiCard([{ kind: card.kind, title: 'Título IA', items: card.items }], input, card);
check('prepareAiCard preserva id e aceita texto IA', novo.id === card.id && novo.title === 'Título IA');
const cardPreco = propPricing!;
const novoPreco = prepareAiCard([{ kind: 'pricing', title: 'X', items: [{ label: 'Barato', value: '1 €' }] }], input, cardPreco);
check('prepareAiCard em preço mantém valores reais', novoPreco.subtitle === preco.subtitle && !JSON.stringify(novoPreco).includes('Barato'));

check('buildTemplateCards continua a funcionar', validateDeck(buildTemplateCards(input)).length === 0);
check('newDeckId tem prefixo d_', newDeckId().startsWith('d_'));

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes de finalidades, build e fallback IA passaram.');
