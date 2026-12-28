import { describe, it, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  onRequest,
  onRequestPost,
  onRequestOptions,
  resetPropostaIaRateLimit,
} from './api/proposta-ia';
import { OPENROUTER_FALLBACK_MODELS } from './_models';

// Valores fictícios de teste — nunca são chaves reais.
const SEGREDO_GO = 'chave-go-teste-nao-real';
const envBase = { FIREBASE_API_KEY: 'fb-teste', OPENCODE_GO_KEY: SEGREDO_GO };

const contextoProposta = {
  finalidade: 'proposta',
  escritorio: { nome: 'Gabinete Exemplo', tipo: 'sociedade', localidade: 'Lisboa' },
  cliente: { ref: 'cliente-1', setor: 'Comércio', nrTrabalhadores: 8, faturacaoAnualMilhares: 450 },
  servicos: [{ nome: 'Contabilidade mensal', descricao: 'Contabilidade organizada', precoMensal: 250 }],
  totais: { mesSemIva: '250 €', linhas: [{ label: 'Contabilidade mensal', value: '250 €' }] },
  limites: { maxChars: 6000, maxCards: 8 },
};

function corpoValido(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    finalidade: 'proposta',
    template: 'editorial',
    contexto: JSON.stringify(contextoProposta),
    ...extra,
  };
}

let seqIp = 0;
function proximoIp(): string {
  seqIp++;
  return `10.${Math.floor(seqIp / 60000) % 250}.${Math.floor(seqIp / 250) % 250}.${seqIp % 250}`;
}

function pedido(body: unknown, headers: Record<string, string> = {}, raw?: string): Request {
  return new Request('https://estudo360.pt/api/proposta-ia', {
    method: 'POST',
    headers: {
      Origin: 'https://estudo360.pt',
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-firebase-teste',
      'CF-Connecting-IP': proximoIp(),
      ...headers,
    },
    body: raw ?? JSON.stringify(body),
  });
}

function respostaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const authOk = () => respostaJson({ users: [{ localId: 'uid-teste-1', email: 'teste@exemplo.pt' }] });

const respostaChat = (conteudo: unknown, status = 200) =>
  respostaJson(
    { choices: [{ message: { content: typeof conteudo === 'string' ? conteudo : JSON.stringify(conteudo) } }] },
    status,
  );

const cardsValidos = [
  { kind: 'cover', title: 'Proposta de honorários', subtitle: 'Gabinete Exemplo' },
  {
    kind: 'bullets',
    title: 'Âmbito',
    items: [{ label: 'Contabilidade mensal', value: '250 €', note: 'Contabilidade organizada' }],
  },
  { kind: 'pricing', title: 'Investimento', items: [{ label: 'Contabilidade mensal', value: '250 €' }] },
  { kind: 'contact', title: 'Próximo passo', body: 'Podemos agendar uma conversa.' },
];

const blocoValido = {
  titulo: 'Diagnóstico',
  subtitulo: 'Comércio',
  body: 'Contexto do cliente.',
  itens: [{ label: 'Setor', value: 'Comércio' }],
};

interface ChamadaAI {
  url: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

type HandlerAI = (url: string, init: RequestInit, indice: number) => Promise<Response> | Response;

function instalarFetch(handler: HandlerAI) {
  const original = globalThis.fetch;
  const chamadas: ChamadaAI[] = [];
  let auth = 0;
  let ia = 0;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('identitytoolkit.googleapis.com')) {
      auth++;
      return authOk();
    }
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((valor, chave) => {
      headers[chave.toLowerCase()] = valor;
    });
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    } catch {
      body = {};
    }
    chamadas.push({ url, body, headers });
    return handler(url, init ?? {}, ia++);
  }) as typeof fetch;
  return {
    chamadas,
    contarAuth: () => auth,
    restaurar: () => {
      globalThis.fetch = original;
    },
  };
}

beforeEach(() => {
  resetPropostaIaRateLimit();
});

describe('proposta-ia — CORS, origem, autenticação e métodos', () => {
  it('OPTIONS devolve 204 com CORS consistente para origem permitida', async () => {
    const res = await onRequestOptions({
      request: new Request('https://estudo360.pt/api/proposta-ia', {
        method: 'OPTIONS',
        headers: { Origin: 'https://estudo360.pt' },
      }),
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
    assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST, OPTIONS');
    assert.match(res.headers.get('Access-Control-Allow-Headers') || '', /Authorization/);
    assert.match(res.headers.get('Access-Control-Allow-Headers') || '', /Content-Type/);
  });

  it('recusa origem não autorizada sem chamar auth nem IA', async () => {
    const mockFetch = instalarFetch(() => {
      throw new Error('não devia chamar a rede');
    });
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido(), { Origin: 'https://mal-intencionado.example' }),
        env: envBase,
      });
      assert.equal(res.status, 403);
      assert.deepEqual(await res.json(), { ok: false, erro: 'origem_nao_autorizada' });
      assert.equal(mockFetch.contarAuth(), 0);
      assert.equal(mockFetch.chamadas.length, 0);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('exige Bearer Firebase válido (sem token e token inválido) sem chamar IA', async () => {
    const mockFetch = instalarFetch(() => respostaChat(cardsValidos));
    try {
      const semToken = pedido(corpoValido(), { Authorization: '' });
      const r1 = await onRequestPost({ request: semToken, env: envBase });
      assert.equal(r1.status, 401);
      assert.deepEqual(await r1.json(), { ok: false, erro: 'sem_sessao' });
      assert.equal(mockFetch.contarAuth(), 0);
      assert.equal(mockFetch.chamadas.length, 0);
    } finally {
      mockFetch.restaurar();
    }

    const original = globalThis.fetch;
    let chamouIA = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('identitytoolkit.googleapis.com')) {
        return respostaJson({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
      }
      chamouIA = true;
      return respostaChat(cardsValidos);
    }) as typeof fetch;
    try {
      const r2 = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(r2.status, 401);
      assert.equal((await r2.json() as { erro: string }).erro, 'sem_sessao');
      assert.equal(chamouIA, false);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('métodos errados devolvem 405 com Allow e CORS', async () => {
    for (const metodo of ['PUT', 'PATCH', 'DELETE', 'GET']) {
      const res = await onRequest({
        request: new Request('https://estudo360.pt/api/proposta-ia', {
          method: metodo,
          headers: { Origin: 'https://estudo360.pt' },
        }),
        env: envBase,
      });
      assert.equal(res.status, 405, metodo);
      assert.equal(res.headers.get('Allow'), 'POST, OPTIONS');
      assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'https://estudo360.pt');
      assert.deepEqual(await res.json(), { ok: false, erro: 'metodo_nao_permitido' });
    }
  });

  it('onRequest encaminha POST para o handler autenticado', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    try {
      const res = await onRequest({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 200);
      assert.equal((await res.json() as { ok: boolean }).ok, true);
      assert.equal(mockFetch.chamadas.length, 1);
    } finally {
      mockFetch.restaurar();
    }
  });
});

describe('proposta-ia — validação estrita do pedido', () => {
  async function esperaErro(
    body: unknown,
    status: number,
    erro: string,
    raw?: string,
    env: Record<string, unknown> = envBase,
  ): Promise<void> {
    const mockFetch = instalarFetch(() => {
      throw new Error('não devia chamar a IA');
    });
    try {
      const res = await onRequestPost({ request: pedido(body, {}, raw), env });
      assert.equal(res.status, status);
      const json = await res.json() as { ok: boolean; erro: string };
      assert.equal(json.ok, false);
      assert.equal(json.erro, erro);
      assert.equal(mockFetch.chamadas.length, 0);
    } finally {
      mockFetch.restaurar();
    }
  }

  it('rejeita JSON inválido e corpo que não é objeto', async () => {
    await esperaErro(null, 400, 'json_invalido', '{"finalidade":');
    await esperaErro(null, 400, 'validacao', '[]');
    await esperaErro(null, 400, 'validacao', '"texto"');
  });

  it('rejeita finalidade, template, papel, campos desconhecidos e v inválidos', async () => {
    await esperaErro(corpoValido({ finalidade: 'outra' }), 400, 'validacao');
    await esperaErro(corpoValido({ finalidade: 'fecho_contas' }), 400, 'validacao');
    await esperaErro(corpoValido({ template: '' }), 400, 'validacao');
    await esperaErro(corpoValido({ template: '   ' }), 400, 'validacao');
    await esperaErro(corpoValido({ template: 'x'.repeat(41) }), 400, 'validacao');
    await esperaErro(corpoValido({ template: '<script>' }), 400, 'validacao');
    await esperaErro(corpoValido({ template: 123 }), 400, 'validacao');
    await esperaErro(corpoValido({ papel: 'outro' }), 400, 'validacao');
    await esperaErro(corpoValido({ papel: 1 }), 400, 'validacao');
    await esperaErro(corpoValido({ extra: 'não permitido' }), 400, 'validacao');
    await esperaErro(corpoValido({ v: 2 }), 400, 'validacao');
  });

  it('rejeita contexto grande, vazio, não-JSON, não-objeto e fora da whitelist', async () => {
    await esperaErro(corpoValido({ contexto: 'x'.repeat(6001) }), 413, 'contexto_grande');
    await esperaErro(corpoValido({ contexto: '   ' }), 400, 'validacao');
    await esperaErro(corpoValido({ contexto: 'texto solto' }), 400, 'validacao');
    await esperaErro(corpoValido({ contexto: '[]' }), 400, 'validacao');
    await esperaErro(corpoValido({ contexto: 'null' }), 400, 'validacao');
    await esperaErro(corpoValido({ contexto: JSON.stringify({ segredo: 'x' }) }), 400, 'validacao');
    await esperaErro(corpoValido({ contexto: 42 }), 400, 'validacao');
  });

  it('rejeita chaves proibidas no contexto em qualquer nível', async () => {
    const casos = [
      { cliente: { nif: '501234567' } },
      { cliente: { contacto: { email: 'a@b.pt' } } },
      { servicos: [{ nome: 'X', telefone: '210000000' }] },
      { escritorio: { morada: 'Rua X' } },
      { escritorio: { codigoPostal: '1000-000' } },
      { cliente: { saftXml: '<xml/>' } },
      { cliente: { password: 'x' } },
      { cliente: { token: 'x' } },
      { cliente: { iban: 'PT50000201231234567890154' } },
      { fecho: { contactos: ['x'] } },
      { cliente: { apiKey: 'x' } },
    ];
    for (const ctx of casos) {
      await esperaErro(corpoValido({ contexto: JSON.stringify(ctx) }), 400, 'validacao');
    }
  });

  it('rejeita card grande, card inválido e papel card sem card', async () => {
    await esperaErro(corpoValido({ card: { body: 'x'.repeat(1201) } }), 400, 'validacao');
    await esperaErro(corpoValido({ card: 'texto' }), 400, 'validacao');
    await esperaErro(corpoValido({ card: [] }), 400, 'validacao');
    await esperaErro(corpoValido({ papel: 'card' }), 400, 'validacao');
    await esperaErro(corpoValido({ card: { nif: '501234567' } }), 400, 'validacao');
  });

  it('rejeita instrução grande ou de tipo errado', async () => {
    await esperaErro(corpoValido({ instrucao: 'x'.repeat(501) }), 400, 'validacao');
    await esperaErro(corpoValido({ instrucao: 12 }), 400, 'validacao');
  });

  it('rejeita payload acima de 32 KB com 413', async () => {
    const raw = JSON.stringify(corpoValido({ lixo: 'x'.repeat(33_000) }));
    await esperaErro(null, 413, 'payload_grande', raw);
  });
});

describe('proposta-ia — rate limit', () => {
  it('limita a 12 pedidos/min por IP', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    const ipFixo = '203.0.113.7';
    try {
      for (let i = 0; i < 12; i++) {
        const res = await onRequestPost({
          request: pedido(corpoValido(), { 'CF-Connecting-IP': ipFixo }),
          env: envBase,
        });
        assert.equal(res.status, 200, `pedido ${i + 1}`);
      }
      const bloqueado = await onRequestPost({
        request: pedido(corpoValido(), { 'CF-Connecting-IP': ipFixo }),
        env: envBase,
      });
      assert.equal(bloqueado.status, 429);
      assert.equal(bloqueado.headers.get('Retry-After'), '60');
      assert.equal((await bloqueado.json() as { erro: string }).erro, 'rate_limit');
      assert.equal(mockFetch.chamadas.length, 12);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('limita a 40 pedidos/h por uid mesmo com IPs diferentes', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    try {
      for (let i = 0; i < 40; i++) {
        const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
        assert.equal(res.status, 200, `pedido ${i + 1}`);
      }
      const bloqueado = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(bloqueado.status, 429);
      assert.equal((await bloqueado.json() as { erro: string }).erro, 'rate_limit');
      assert.equal(mockFetch.chamadas.length, 40);
    } finally {
      mockFetch.restaurar();
    }
  });
});

describe('proposta-ia — geração, prompts e sanitização', () => {
  it('feliz: deepseek-v4.1-flash devolve cards validados no contrato', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    try {
      const res = await onRequestPost({ request: pedido(corpoValido({ v: 1 })), env: envBase });
      assert.equal(res.status, 200);
      const texto = await res.text();
      assert.ok(!texto.includes(SEGREDO_GO), 'a resposta nunca pode expor a chave');
      const json = JSON.parse(texto) as {
        ok: boolean;
        conteudo: { cards: Array<{ id: string; kind: string; title?: string; items?: Array<{ label: string; value?: string }> }> };
        meta: { provider: string; modelo: string; finalidade: string; papel: string };
      };
      assert.equal(json.ok, true);
      assert.deepEqual(json.meta, {
        provider: 'opencode-go',
        modelo: 'deepseek-v4.1-flash',
        finalidade: 'proposta',
        papel: 'geral',
      });
      assert.equal(json.conteudo.cards.length, 4);
      assert.equal(json.conteudo.cards[0].kind, 'cover');
      assert.equal(json.conteudo.cards[0].title, 'Proposta de honorários');
      assert.equal(new Set(json.conteudo.cards.map((c) => c.id)).size, 4);
      assert.equal(json.conteudo.cards[1].items?.[0].value, '250 €');

      assert.equal(mockFetch.chamadas.length, 1);
      const chamada = mockFetch.chamadas[0];
      assert.equal(chamada.url, 'https://opencode.ai/zen/go/v1/chat/completions');
      assert.equal(chamada.body.model, 'deepseek-v4.1-flash');
      assert.deepEqual(chamada.body.response_format, { type: 'json_object' });
      assert.equal(chamada.body.max_tokens, 2400);
      assert.equal(chamada.body.temperature, 0.5);
      assert.equal(chamada.body.stream, false);
      assert.match(chamada.headers['x-opencode-session'] || '', /^estudo360-proposta-/);
      assert.equal(chamada.headers.authorization, `Bearer ${SEGREDO_GO}`);

      const mensagens = chamada.body.messages as Array<{ role: string; content: string }>;
      assert.equal(mensagens[0].role, 'system');
      assert.match(mensagens[0].content, /português europeu/);
      assert.match(mensagens[0].content, /Nunca inventes números/);
      assert.match(mensagens[0].content, /"cards"/);
      assert.match(mensagens[1].content, /"Contabilidade mensal"/);
      assert.match(mensagens[1].content, /FINALIDADE: proposta/);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('sanitiza HTML/markdown e devolve o formato de secção para papéis específicos', async () => {
    const blocoSujo = {
      titulo: '<b>Diagnóstico</b> **comercial**',
      subtitulo: 'Setor',
      body: 'Texto <script>alert(1)</script> com **ênfase**, `código` e [link](https://exemplo.test).',
      itens: [{ label: 'Setor', value: 'Comércio', note: 'Nota <i>limpa</i>' }],
      extra: 'ignorado',
    };
    const mockFetch = instalarFetch(() => respostaChat(blocoSujo));
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido({ papel: 'diagnostico', instrucao: 'Tom mais direto.' })),
        env: envBase,
      });
      assert.equal(res.status, 200);
      const json = await res.json() as {
        ok: boolean;
        conteudo: { titulo: string; subtitulo?: string; body?: string; itens?: Array<{ label: string; value?: string; note?: string }> };
        meta: { papel: string; modelo: string };
      };
      assert.equal(json.ok, true);
      assert.equal(json.meta.papel, 'diagnostico');
      assert.equal(json.meta.modelo, 'deepseek-v4.1-flash');
      assert.equal(json.conteudo.titulo, 'Diagnóstico comercial');
      assert.ok(!json.conteudo.body!.includes('<'));
      assert.ok(!json.conteudo.body!.includes('>'));
      assert.ok(!json.conteudo.body!.includes('**'));
      assert.ok(!json.conteudo.body!.includes('`'));
      assert.ok(!json.conteudo.body!.includes('https://'));
      assert.match(json.conteudo.body!, /Texto/);
      assert.match(json.conteudo.body!, /ênfase/);
      assert.equal(json.conteudo.itens?.[0].note, 'Nota limpa');
      assert.ok(!('extra' in json.conteudo));

      const mensagens = mockFetch.chamadas[0].body.messages as Array<{ content: string }>;
      assert.match(mensagens[0].content, /PAPEL: diagnostico/);
      assert.match(mensagens[0].content, /DIAGNÓSTICO/);
      assert.match(mensagens[1].content, /INSTRUÇÃO \(apenas tom\/estilo\/ênfase\): Tom mais direto\./);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('papel card reescreve o card enviado, limpo de HTML, e devolve secção', async () => {
    const mockFetch = instalarFetch(() => respostaChat(blocoValido));
    const card = {
      id: 'c1',
      kind: 'bullets',
      title: 'Título <b>antigo</b>',
      body: 'Texto antigo',
      items: [{ label: 'Ponto', value: '1' }],
    };
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido({ papel: 'card', card })),
        env: envBase,
      });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; conteudo: { titulo: string }; meta: { papel: string } };
      assert.equal(json.ok, true);
      assert.equal(json.conteudo.titulo, 'Diagnóstico');
      assert.equal(json.meta.papel, 'card');
      const mensagens = mockFetch.chamadas[0].body.messages as Array<{ role: string; content: string }>;
      assert.match(mensagens[1].content, /CARD A REESCREVER/);
      assert.match(mensagens[1].content, /Título antigo/);
      assert.ok(!mensagens[1].content.includes('<b>'));
      assert.match(mensagens[0].content, /Reescreve o CARD fornecido/);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('prompt de fecho resume o contexto e manda marcar o que falta', async () => {
    const cardsFecho = [
      { kind: 'cover', title: 'Fecho de contas 2026', subtitle: 'Gabinete Exemplo' },
      { kind: 'stats', title: 'Resultados', items: [{ label: 'Obrigações em falta', value: '1' }] },
      { kind: 'bullets', title: 'Recomendações', items: [{ label: 'Entregar IVA em falta' }] },
      { kind: 'contact', title: 'Próximo passo' },
    ];
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsFecho }));
    const ctx = {
      finalidade: 'fecho',
      escritorio: { nome: 'Gabinete Exemplo' },
      fecho: {
        exercicio: 2026,
        obrigacoes: [{ tipo: 'iva', total: 4, entregues: 3, pendentes: 1, atrasadas: 0 }],
      },
    };
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido({ finalidade: 'fecho', contexto: JSON.stringify(ctx) })),
        env: envBase,
      });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { finalidade: string } };
      assert.equal(json.ok, true);
      assert.equal(json.meta.finalidade, 'fecho');
      const mensagens = mockFetch.chamadas[0].body.messages as Array<{ content: string }>;
      assert.match(mensagens[0].content, /fecho de contas/i);
      assert.match(mensagens[0].content, /Dados em falta/);
      assert.match(mensagens[0].content, /Não dês juízos fiscais novos/);
      assert.match(mensagens[1].content, /"exercicio": 2026|"exercicio":2026/);
      assert.match(mensagens[1].content, /FINALIDADE: fecho/);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('prompt de apresentação foca o escritório sem inventar factos', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    const ctx = {
      finalidade: 'apresentacao',
      escritorio: { nome: 'Gabinete Exemplo', tipo: 'sociedade' },
      servicos: [],
    };
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido({ finalidade: 'apresentacao', contexto: JSON.stringify(ctx) })),
        env: envBase,
      });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { finalidade: string } };
      assert.equal(json.ok, true);
      assert.equal(json.meta.finalidade, 'apresentacao');
      const mensagens = mockFetch.chamadas[0].body.messages as Array<{ content: string }>;
      assert.match(mensagens[0].content, /apresentação institucional/i);
      assert.match(mensagens[0].content, /Não prometas resultados/);
      assert.match(mensagens[0].content, /Só refere serviços que estejam em "servicos"/);
      assert.match(mensagens[1].content, /FINALIDADE: apresentacao/);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('mascara NIF/IBAN escritos no contexto antes de os enviar ao modelo', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    const ctx = {
      finalidade: 'proposta',
      escritorio: { nome: 'Gabinete Exemplo' },
      cliente: {
        ref: 'cliente-1',
        briefing: {
          objetivo:
            'Contacto 999888777; NIF 501234567; IBAN PT50 0002 0123 1234 5678 9015 4; email cliente@exemplo.pt',
        },
      },
    };
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido({ contexto: JSON.stringify(ctx) })),
        env: envBase,
      });
      assert.equal(res.status, 200);
      const conteudoPrompt = (mockFetch.chamadas[0].body.messages as Array<{ content: string }>)[1].content;
      assert.ok(!conteudoPrompt.includes('501234567'));
      assert.ok(!conteudoPrompt.includes('999888777'));
      assert.ok(!conteudoPrompt.includes('PT50 0002'));
      assert.ok(!conteudoPrompt.includes('cliente@exemplo.pt'));
      assert.ok(conteudoPrompt.includes('[NIF]'));
      assert.ok(conteudoPrompt.includes('[IBAN]'));
      assert.ok(conteudoPrompt.includes('[EMAIL]'));
    } finally {
      mockFetch.restaurar();
    }
  });
});

describe('proposta-ia — cadeia de modelos e erros', () => {
  it('deepseek 429 → fallback muse-ember-1.1 no mesmo endpoint Go', async () => {
    const mockFetch = instalarFetch((_url, _init, indice) =>
      indice === 0 ? respostaJson({ error: 'rate' }, 429) : respostaChat({ cards: cardsValidos }),
    );
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { provider: string; modelo: string } };
      assert.equal(json.ok, true);
      assert.equal(json.meta.provider, 'opencode-go');
      assert.equal(json.meta.modelo, 'muse-ember-1.1');
      assert.deepEqual(mockFetch.chamadas.map((c) => c.body.model), ['deepseek-v4.1-flash', 'muse-ember-1.1']);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('deepseek 5xx → fallback muse-ember-1.1', async () => {
    for (const status of [500, 502, 503]) {
      resetPropostaIaRateLimit();
      const mockFetch = instalarFetch((_url, _init, indice) =>
        indice === 0 ? respostaJson({ error: 'upstream' }, status) : respostaChat({ cards: cardsValidos }),
      );
      try {
        const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
        assert.equal(res.status, 200, `status ${status}`);
        const json = await res.json() as { ok: boolean; meta: { modelo: string } };
        assert.equal(json.meta.modelo, 'muse-ember-1.1');
        assert.equal(mockFetch.chamadas.length, 2);
      } finally {
        mockFetch.restaurar();
      }
    }
  });

  it('deepseek com exceção de rede → fallback muse-ember-1.1', async () => {
    const mockFetch = instalarFetch((_url, _init, indice) => {
      if (indice === 0) throw new Error('rede em baixo');
      return respostaChat({ cards: cardsValidos });
    });
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { modelo: string } };
      assert.equal(json.meta.modelo, 'muse-ember-1.1');
      assert.equal(mockFetch.chamadas.length, 2);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('deepseek com JSON inválido ou schema inválido → fallback muse-ember-1.1', async () => {
    const respostasInvalidas: unknown[] = [
      'isto não é JSON',
      { cards: [{ kind: 'cover', title: 'Só um card' }] },
      { cards: [] },
      { outra: 'coisa' },
    ];
    for (const invalida of respostasInvalidas) {
      resetPropostaIaRateLimit();
      const mockFetch = instalarFetch((_url, _init, indice) =>
        indice === 0 ? respostaChat(invalida) : respostaChat({ cards: cardsValidos }),
      );
      try {
        const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
        assert.equal(res.status, 200);
        const json = await res.json() as { ok: boolean; meta: { modelo: string } };
        assert.equal(json.ok, true);
        assert.equal(json.meta.modelo, 'muse-ember-1.1');
        assert.equal(mockFetch.chamadas.length, 2);
      } finally {
        mockFetch.restaurar();
      }
    }
  });

  it('Go em baixo → fallback OpenRouter quando configurado', async () => {
    const envOR = { FIREBASE_API_KEY: 'fb-teste', OPENCODE_GO_KEY: SEGREDO_GO, OPENROUTER_API_KEY: 'chave-or-teste' };
    const mockFetch = instalarFetch((url) => {
      if (url.includes('openrouter.ai')) return respostaChat({ cards: cardsValidos });
      return respostaJson({ error: 'down' }, 503);
    });
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envOR });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { provider: string; modelo: string } };
      assert.equal(json.meta.provider, 'openrouter');
      assert.equal(json.meta.modelo, OPENROUTER_FALLBACK_MODELS[0]);
      assert.equal(mockFetch.chamadas.length, 3);
      const ultima = mockFetch.chamadas[2];
      assert.equal(ultima.url, 'https://openrouter.ai/api/v1/chat/completions');
      assert.equal(ultima.body.model, OPENROUTER_FALLBACK_MODELS[0]);
      assert.equal(ultima.body.response_format, undefined);
      assert.equal(ultima.headers['http-referer'], 'https://estudo360.pt');
    } finally {
      mockFetch.restaurar();
    }
  });

  it('Go e OpenRouter em baixo → fallback OmniRoute quando configurado', async () => {
    const envOmni = {
      FIREBASE_API_KEY: 'fb-teste',
      OPENCODE_GO_KEY: SEGREDO_GO,
      OMNIROUTE_URL: 'https://omni.exemplo.test/base/',
      OMNIROUTE_API_KEY: 'chave-omni-teste',
    };
    const mockFetch = instalarFetch((url) => {
      if (url.includes('omni.exemplo.test')) return respostaChat({ cards: cardsValidos });
      return respostaJson({ error: 'down' }, 500);
    });
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envOmni });
      assert.equal(res.status, 200);
      const json = await res.json() as { ok: boolean; meta: { provider: string; modelo: string } };
      assert.equal(json.meta.provider, 'omniroute');
      assert.equal(json.meta.modelo, 'auto');
      assert.equal(mockFetch.chamadas.length, 3);
      const ultima = mockFetch.chamadas[2];
      assert.equal(ultima.url, 'https://omni.exemplo.test/base/v1/chat/completions');
      assert.equal(ultima.body.model, 'auto');
      assert.equal(ultima.body.stream, false);
      assert.equal(ultima.headers.authorization, 'Bearer chave-omni-teste');
    } finally {
      mockFetch.restaurar();
    }
  });

  it('sem chaves de IA configuradas → 503 ia_indisponivel sem chamar a IA', async () => {
    const mockFetch = instalarFetch(() => respostaChat({ cards: cardsValidos }));
    try {
      const res = await onRequestPost({
        request: pedido(corpoValido()),
        env: { FIREBASE_API_KEY: 'fb-teste' },
      });
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { ok: false, erro: 'ia_indisponivel' });
      assert.equal(mockFetch.chamadas.length, 0);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('todos os modelos falham → 503 ia_indisponivel sem expor chaves nem corpo do provider', async () => {
    const mockFetch = instalarFetch((_url, _init, indice) =>
      indice === 0
        ? respostaJson({ error: 'segredo-interno-do-provider' }, 500)
        : respostaJson({ error: 'limite' }, 429),
    );
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 503);
      const texto = await res.text();
      assert.ok(!texto.includes(SEGREDO_GO));
      assert.ok(!texto.includes('segredo-interno-do-provider'));
      assert.ok(!texto.includes('limite'));
      assert.deepEqual(JSON.parse(texto), { ok: false, erro: 'ia_indisponivel' });
      assert.equal(mockFetch.chamadas.length, 2);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('mistura de JSON inválido com falha HTTP → 503 ia_indisponivel', async () => {
    const mockFetch = instalarFetch((_url, _init, indice) =>
      indice === 0 ? respostaChat('lixo') : respostaJson({ error: 'down' }, 500),
    );
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { ok: false, erro: 'ia_indisponivel' });
    } finally {
      mockFetch.restaurar();
    }
  });

  it('todos os modelos devolvem JSON/schema inválido → 502 resposta_invalida', async () => {
    const mockFetch = instalarFetch((_url, _init, indice) =>
      indice === 0 ? respostaChat({ foo: 'bar' }) : respostaChat('texto sem json'),
    );
    try {
      const res = await onRequestPost({ request: pedido(corpoValido()), env: envBase });
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { ok: false, erro: 'resposta_invalida' });
      assert.equal(mockFetch.chamadas.length, 2);
    } finally {
      mockFetch.restaurar();
    }
  });

  it('timeout: 25 s por tentativa, 20 s restantes na segunda, 503 no fim', async () => {
    const original = globalThis.fetch;
    let chamadasIA = 0;
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('identitytoolkit.googleapis.com')) return Promise.resolve(authOk());
      chamadasIA++;
      return new Promise<Response>((_resolve, reject) => {
        const sinal = init?.signal;
        const abortar = () => reject(Object.assign(new Error('abortado'), { name: 'AbortError' }));
        if (sinal?.aborted) abortar();
        else sinal?.addEventListener('abort', abortar);
      });
    }) as typeof fetch;
    const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
    try {
      const promessa = onRequestPost({ request: pedido(corpoValido()), env: envBase });
      await flush();
      assert.equal(chamadasIA, 1, 'primeira tentativa (deepseek) arrancou');
      mock.timers.tick(25_000);
      await flush();
      assert.equal(chamadasIA, 2, 'segunda tentativa (muse) arrancou após o timeout');
      mock.timers.tick(20_000);
      await flush();
      const res = await promessa;
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), { ok: false, erro: 'ia_indisponivel' });
    } finally {
      globalThis.fetch = original;
      mock.timers.reset();
    }
  });
});
