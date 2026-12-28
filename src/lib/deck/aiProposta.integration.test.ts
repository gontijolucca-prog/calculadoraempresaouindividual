// Teste de INTEGRAÇÃO real: cliente `requestPropostaIA` → handler verdadeiro
// `/api/proposta-ia` (functions/api/proposta-ia.ts) → provider simulado.
// Não há mock do contrato no meio: o corpo sai tal como o browser o enviaria e
// é validado pelo mesmo código que corre em produção.
// Correr: node --import tsx src/lib/deck/aiProposta.integration.test.ts
import { requestPropostaIA } from './aiProposta';
import { buildContextoEditorProposta, buildPropostaContexto } from './contexto';
import { prepareAiCard } from './plan';
import { buildPropostaInicial } from './buildPorFinalidade';
import { agregarFecho } from './fecho';
import { defaultHonorariosConfig } from '../honorarios';
import type { OfficeSettings } from '../officeSettings';
import type { DeckCard } from './types';
import { onRequestPost, resetPropostaIaRateLimit } from '../../../functions/api/proposta-ia';

let fails = 0;
function check(label: string, cond: boolean, extra?: unknown) {
  if (!cond) { fails++; console.error(`✗ ${label}`, extra === undefined ? '' : extra); }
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
const cliente = {
  id: 'emp_1', nome: 'Café Central Lda', nif: '501234567',
  profile: { tipoEntidade: 'lda', faturaçaoAnualPrevista: 250000, nrFuncionarios: 4, regimeContabilidade: 'organizada' },
};
const briefing = { setor: 'Restauração', dimensao: '4 pessoas', faturacao: '250 000 €', objetivo: 'Contacto 999888777; NIF 501234567; IBAN PT50 0002 0123 1234 5678 9015 4' };

const cardsValidos = [
  { kind: 'cover', title: 'Proposta de honorários', subtitle: 'Escritório Alfa' },
  { kind: 'bullets', title: 'Âmbito', items: [{ label: 'Contabilidade mensal', value: '250 €' }] },
  { kind: 'pricing', title: 'Investimento', items: [{ label: 'Contabilidade mensal', value: '250 €' }] },
  { kind: 'contact', title: 'Próximo passo', body: 'Podemos agendar uma conversa.' },
];
const blocoCapa = { titulo: 'Novo título', subtitulo: 'Novo subtítulo', body: 'Texto reescrito.' };
const blocoFecho = {
  titulo: 'Fecho de contas 2026',
  subtitulo: 'Café Central Lda',
  body: 'Resultado do exercício.',
  itens: [{ label: 'Obrigações', value: '2/3 entregues' }],
};

let aiChamadas: { url: string; body: Record<string, unknown> }[] = [];
let repo: unknown = { cards: cardsValidos };
let seqIp = 0;

const originalFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url === '/api/proposta-ia') {
    const headers = new Headers(init?.headers);
    headers.set('Origin', 'https://estudo360.pt');
    seqIp++;
    headers.set('CF-Connecting-IP', `198.51.100.${seqIp}`);
    const request = new Request('https://estudo360.pt/api/proposta-ia', {
      method: init?.method || 'POST', headers, body: init?.body,
    });
    return onRequestPost({
      request,
      env: { FIREBASE_API_KEY: 'fb-teste', OPENCODE_GO_KEY: 'chave-go-teste' } as never,
    });
  }
  if (url.includes('identitytoolkit.googleapis.com')) {
    return new Response(JSON.stringify({ users: [{ localId: 'uid-teste-1', email: 'teste@exemplo.pt' }] }), { status: 200 });
  }
  if (url.includes('opencode.ai')) {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    aiChamadas.push({ url, body });
    const content = typeof repo === 'string' ? repo : JSON.stringify(repo);
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
  }
  throw new Error(`fetch inesperado: ${url}`);
}) as typeof fetch;

const getToken = async () => 'token-firebase-teste';

try {
  // ── 1. Gerar proposta completa (papel gerar → servidor papel geral) ────────
  resetPropostaIaRateLimit();
  aiChamadas = [];
  repo = { cards: cardsValidos };
  const clienteComCAE = { ...cliente, profile: { ...cliente.profile, cae: '56111' } };
  // Contexto tal como o PropostaEditor o monta (modo privacidade forçado).
  const contexto = buildContextoEditorProposta({
    finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente: clienteComCAE, briefing,
    clienteExtra: { municipio: 'Portimão', cae: '56111', faturacaoAnual: 999999 },
  });
  const gerada = await requestPropostaIA({
    papel: 'gerar', finalidade: 'proposta', template: 'horizonte', contexto,
  }, { getToken });
  check('gerar: endpoint aceita o pedido do cliente e devolve cards', !!gerada && gerada.cards?.length === 4, gerada);
  check('gerar: meta identifica o modelo real', gerada?.meta?.provider === 'opencode-go' && gerada?.meta?.modelo === 'deepseek-v4.1-flash', gerada?.meta);
  check('gerar: provider foi chamado uma vez', aiChamadas.length === 1, aiChamadas.length);
  const msgs = (aiChamadas[0]?.body?.messages ?? []) as { content: string }[];
  const userMsg = msgs[1]?.content || '';
  check('gerar: prompt leva FINALIDADE proposta e o contexto', /FINALIDADE: proposta/.test(userMsg) && userMsg.includes('Restauração'));
  check('gerar: NIF/IBAN/telefone do briefing são mascarados antes do modelo', !userMsg.includes('501234567') && !userMsg.includes('999888777') && !userMsg.includes('PT50 0002'));
  check('gerar: nome, CAE, município e faturação do cliente nunca chegam ao modelo', !userMsg.includes('Café Central') && !userMsg.includes('56111') && !userMsg.includes('Portimão') && !userMsg.includes('250 000') && userMsg.includes('"ref":"Cliente A"'));

  // ── 2. Fecho de contas (finalidade do cliente fecho_contas → servidor fecho) ─
  resetPropostaIaRateLimit();
  aiChamadas = [];
  repo = { cards: [
    { kind: 'cover', title: 'Fecho de contas 2026', subtitle: 'Café Central Lda' },
    { kind: 'stats', title: 'Resultados', items: [{ label: 'Volume de negócios', value: '300 mil €' }] },
    { kind: 'bullets', title: 'Obrigações', items: [{ label: 'IVA em atraso' }] },
    { kind: 'contact', title: 'Próximo passo' },
  ] };
  const fecho = agregarFecho({
    ano: 2026, clienteId: 'emp_1',
    previsa: { volumeNegocios: 300000, c701_rai: 45000, useRaiCalc: false },
    obrigacoes: [{ tipo: 'iva', estado: 'pendente', clienteId: 'emp_1' }],
  });
  const ctxFecho = buildPropostaContexto({ finalidade: 'fecho_contas', office, honorarios: defaultHonorariosConfig, cliente, briefing, fecho });
  const resFecho = await requestPropostaIA({
    papel: 'gerar', finalidade: 'fecho_contas', template: 'sala-conselho', contexto: ctxFecho,
  }, { getToken });
  check('fecho_contas: endpoint aceita a finalidade e devolve cards', !!resFecho && resFecho.cards?.length === 4, resFecho);
  const msgsFecho = (aiChamadas[0]?.body?.messages ?? []) as { content: string }[];
  check('fecho_contas: prompt usa finalidade fecho e leva os números do fecho', /FINALIDADE: fecho\b/.test(msgsFecho[1]?.content || '') && (msgsFecho[1]?.content || '').includes('"exercicio":2026'));

  // ── 3. Reescrever um card real (inclui card de preço grande) ───────────────
  resetPropostaIaRateLimit();
  aiChamadas = [];
  repo = blocoCapa;
  const deckBase = buildPropostaInicial({
    id: 'd_int', finalidade: 'proposta', template: 'primeira-pagina', ownerUid: 'u1', gabineteId: 'g1',
    cliente, office, honorarios: defaultHonorariosConfig, briefing, now: Date.UTC(2026, 11, 28, 12, 0, 0),
  });
  const cardCapa = deckBase.cards[0];
  const ctxProposta = buildPropostaContexto({ finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente, briefing });
  const resCard = await requestPropostaIA({
    papel: 'reescrever_card', finalidade: 'proposta', template: 'primeira-pagina', contexto: ctxProposta,
    card: cardCapa, instrucao: 'mais concreto',
  }, { getToken });
  const cardReescrito = resCard?.cards?.[0] as (Partial<DeckCard> | undefined);
  check('reescrever_card: devolve um card utilizável', !!resCard && !!cardReescrito, resCard);
  check('reescrever_card: mantém o tipo do card original e aplica o texto novo', cardReescrito?.kind === 'cover' && cardReescrito?.title === 'Novo título' && cardReescrito?.body === 'Texto reescrito.', cardReescrito);
  const aplicado = cardReescrito ? prepareAiCard([cardReescrito], { office, honorarios: defaultHonorariosConfig, cliente }, cardCapa) : cardCapa;
  check('reescrever_card: prepareAiCard preserva o id do card', aplicado.id === cardCapa.id && aplicado.title === 'Novo título');

  // Card de preço real e grande (>1200 chars): o servidor rejeita cards acima
  // de 1200 chars, por isso o cliente tem de o compactar antes de enviar.
  const cardPrecoBase = deckBase.cards.find((c) => c.kind === 'pricing')!;
  const cardPreco: DeckCard = {
    ...cardPrecoBase,
    body: 'Valores mensais sem IVA, calculados a partir da tabela de honorários do escritório e revistos anualmente. '.repeat(3).trim(),
    items: Array.from({ length: 8 }, (_, i) => ({
      label: `Serviço incluído número ${i + 1} — acompanhamento mensal`,
      value: `${120 + i * 15} €/mês`,
      note: 'Inclui lançamentos, conferência de documentos e apoio na preparação das obrigações declarativas.',
    })),
  };
  const tamanhoPreco = JSON.stringify(cardPreco).length;
  check(`card de preço real de teste excede 1200 chars (${tamanhoPreco})`, tamanhoPreco > 1200);
  resetPropostaIaRateLimit();
  aiChamadas = [];
  repo = {
    titulo: 'Investimento claro',
    subtitulo: 'Sem surpresas',
    body: 'Mensalidade fixa, sem custos escondidos.',
    itens: [{ label: 'Inventado', value: '1 €' }],
  };
  const resPreco = await requestPropostaIA({
    papel: 'reescrever_card', finalidade: 'proposta', template: 'primeira-pagina', contexto: ctxProposta,
    card: cardPreco, instrucao: 'mais claro',
  }, { getToken });
  const precoRaw = resPreco?.cards?.[0] as (Partial<DeckCard> | undefined);
  check(`reescrever_card: card de preço real (${tamanhoPreco} chars) é aceite`, !!resPreco && precoRaw?.kind === 'pricing', resPreco);
  const precoAplicado = precoRaw ? prepareAiCard([precoRaw], { office, honorarios: defaultHonorariosConfig, cliente }, cardPreco) : cardPreco;
  check('reescrever_card: preço do card continua a ser o real (nunca o inventado)', JSON.stringify(precoAplicado).includes('€/mês') && !JSON.stringify(precoAplicado).includes('Inventado') && precoAplicado.subtitle === cardPreco.subtitle);
  check('reescrever_card: título novo aplicado ao card de preço', precoAplicado.title === 'Investimento claro');

  // ── 4. Nenhum pedido do cliente devolve 400 por contrato ───────────────────
  resetPropostaIaRateLimit();
  aiChamadas = [];
  repo = 'isto não é JSON';
  const falha = await requestPropostaIA({ papel: 'gerar', finalidade: 'apresentacao', template: 'riso-razao', contexto: buildPropostaContexto({ finalidade: 'apresentacao', office, honorarios: defaultHonorariosConfig, cliente: null }) }, { getToken });
  check('resposta inválida do modelo → fallback gracioso null (sem lançar)', falha === null);
} finally {
  globalThis.fetch = originalFetch;
}

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes de integração cliente ↔ /api/proposta-ia passaram.');
