// Testes do cliente /api/proposta-ia — contrato, parsing e fallback gracioso.
// Correr: node --import tsx src/lib/deck/aiProposta.test.ts
import { parsePropostaResposta, requestPropostaIA, PROPOSTA_IA_ENDPOINT } from './aiProposta';
import { buildPropostaContexto } from './contexto';
import { defaultHonorariosConfig } from '../honorarios';
import type { OfficeSettings } from '../officeSettings';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const office: OfficeSettings = {
  tipo: 'individual', nome: 'Escritório Alfa', nif: '123456789', cedulaProfissional: '', contabilistaResponsavel: '',
  numeroInscricaoOCC: '', representanteLegal: '', morada: '', codigoPostal: '', localidade: 'Lisboa',
  telefone: '', email: '', website: '', iban: '', foroComarca: 'Lisboa', logoDataUrl: '', corPrimaria: '#0677FF',
};
const contexto = buildPropostaContexto({ finalidade: 'proposta', office, honorarios: defaultHonorariosConfig, cliente: null });
const baseReq = { papel: 'gerar' as const, finalidade: 'proposta' as const, template: 'primeira-pagina' as const, contexto };

// ── Parsing da resposta ──────────────────────────────────────────────────────
const okCards = parsePropostaResposta({ ok: true, conteudo: { cards: [{ kind: 'cover', title: 'A' }] }, meta: { provider: 'opencode-go', modelo: 'deepseek-v4.1-flash', finalidade: 'proposta' } });
check('parse lê conteudo.cards', !!okCards && okCards.cards?.length === 1 && okCards.meta?.provider === 'opencode-go' && okCards.meta?.modelo === 'deepseek-v4.1-flash');
check('parse lê card único', parsePropostaResposta({ ok: true, conteudo: { card: { kind: 'section', title: 'B' } } })?.cards?.length === 1);
check('parse lê titulos', parsePropostaResposta({ ok: true, conteudo: { titulos: ['Um', 'Dois', '  ', 'Três'] } })?.titulos.length === 3);
check('parse ignora ok:false', parsePropostaResposta({ ok: false, erro: 'sem_resposta' }) === null);
check('parse rejeita lixo', parsePropostaResposta(null) === null && parsePropostaResposta({ ok: true, conteudo: {} }) === null && parsePropostaResposta('x') === null);
check('parse rejeita arrays vazios', parsePropostaResposta({ ok: true, conteudo: { cards: [] } }) === null);

// ── Pedido HTTP ──────────────────────────────────────────────────────────────
let lastUrl = '';
let lastInit: RequestInit | undefined;
const fetchOk = (async (url: RequestInfo | URL, init?: RequestInit) => {
  lastUrl = String(url);
  lastInit = init;
  return new Response(JSON.stringify({ ok: true, conteudo: { cards: [{ kind: 'cover', title: 'Proposta' }] }, meta: { provider: 'opencode-go' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}) as typeof fetch;

const res = await requestPropostaIA({ ...baseReq, instrucao: 'mais curto' }, { fetchImpl: fetchOk, getToken: async () => 'token-teste' });
check('pedido devolve cards', !!res && res.cards?.length === 1);
check('pedido usa /api/proposta-ia', lastUrl === PROPOSTA_IA_ENDPOINT);
check('pedido leva Bearer token', (lastInit?.headers as Record<string, string>)?.Authorization === 'Bearer token-teste');
const enviado = JSON.parse(String(lastInit?.body));
check('corpo leva v:1, papel, finalidade, template e contexto', enviado.v === 1 && enviado.papel === 'gerar' && enviado.finalidade === 'proposta' && enviado.template === 'primeira-pagina' && enviado.contexto?.limites?.maxChars === 6000);
check('corpo leva instrucao', enviado.instrucao === 'mais curto');
check('corpo não leva NIF/IBAN/email', !JSON.stringify(enviado).includes('123456789') && !JSON.stringify(enviado).includes('iban'));

const reqCard = {
  ...baseReq,
  papel: 'reescrever_card' as const,
  card: { id: 'c1', kind: 'section' as const, title: 'Sobre nós' },
  instrucao: 'mais concreto',
};
let cardBody: Record<string, unknown> = {};
await requestPropostaIA(reqCard, {
  fetchImpl: (async (_u: RequestInfo | URL, init?: RequestInit) => {
    cardBody = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ ok: true, conteudo: { cards: [{ kind: 'section', title: 'Novo' }] } }), { status: 200 });
  }) as typeof fetch,
  getToken: async () => 't',
});
check('reescrever_card envia card e papel', cardBody.papel === 'reescrever_card' && (cardBody.card as { id?: string })?.id === 'c1');

const semToken = await requestPropostaIA(baseReq, { fetchImpl: fetchOk, getToken: async () => null });
check('sem token → null sem chamar rede', semToken === null);

for (const status of [400, 401, 403, 404, 413, 422, 429, 503, 504]) {
  const r = await requestPropostaIA(baseReq, {
    fetchImpl: (async () => new Response(JSON.stringify({ ok: false, erro: 'erro' }), { status })) as typeof fetch,
    getToken: async () => 't',
  });
  check(`HTTP ${status} → fallback null`, r === null);
}
const rede = await requestPropostaIA(baseReq, {
  fetchImpl: (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch,
  getToken: async () => 't',
});
check('erro de rede → fallback null', rede === null);
const jsonMau = await requestPropostaIA(baseReq, {
  fetchImpl: (async () => new Response('<html>não é json</html>', { status: 200 })) as typeof fetch,
  getToken: async () => 't',
});
check('JSON inválido → fallback null', jsonMau === null);
const erro200 = await requestPropostaIA(baseReq, {
  fetchImpl: (async () => new Response(JSON.stringify({ ok: false, erro: 'sem_resposta' }), { status: 200 })) as typeof fetch,
  getToken: async () => 't',
});
check('200 com ok:false → fallback null', erro200 === null);

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes do cliente IA passaram.');
