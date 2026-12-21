import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from './api/importar-clientes';

const env = { FIREBASE_API_KEY: 'test-key' };

function pedido(body: Record<string, unknown>, headers: Record<string, string> = {}): Request {
  return new Request('https://estudo360.pt/api/importar-clientes', {
    method: 'POST',
    headers: {
      Origin: 'https://estudo360.pt',
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-firebase',
      'CF-Connecting-IP': '10.0.0.1',
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function respostaJson(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

const authOk = () => respostaJson({ users: [{ localId: 'u1', email: 'ana@teste.pt', disabled: false }] });

describe('API importar clientes — sessão e origem', () => {
  it('exige sessão Firebase válida', async () => {
    const original = globalThis.fetch;
    let chamouUpstream = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return respostaJson({ error: { message: 'INVALID_ID_TOKEN' } }, 400);
      chamouUpstream = true;
      return respostaJson({});
    }) as typeof fetch;
    try {
      const res = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'x' }), env });
      assert.equal(res.status, 401);
      assert.equal((await res.json() as any).error, 'sem_sessao');
      assert.equal(chamouUpstream, false);
    } finally { globalThis.fetch = original; }
  });

  it('recusa origem não autorizada', async () => {
    const original = globalThis.fetch;
    let chamou = false;
    globalThis.fetch = (async () => { chamou = true; return respostaJson({}); }) as typeof fetch;
    try {
      const res = await onRequestPost({ request: pedido({ action: 'vendus', apiKey: 'x' }, { Origin: 'https://mal.example' }), env });
      assert.equal(res.status, 403);
      assert.equal((await res.json() as any).error, 'origem_nao_autorizada');
      assert.equal(chamou, false);
    } finally { globalThis.fetch = original; }
  });
});

describe('API importar clientes — Moloni ON', () => {
  it('lista empresas com a API key e depois pagina clientes', async () => {
    const original = globalThis.fetch;
    const corpos: any[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      if (url === 'https://api.molonion.pt/v1') {
        const body = JSON.parse(String(init?.body || '{}'));
        corpos.push(body);
        if (body.query.includes('me {')) {
          return respostaJson({ data: { me: { errors: [], data: { userId: 1, userCompanies: [{ companyId: 7, name: 'Empresa Sete' }] } } } });
        }
        if (body.variables?.page === 1) {
          return respostaJson({ data: { customers: { errors: [], data: [{ customerId: 1, name: 'Alfa', vat: '501234567', email: 'a@alfa.pt' }], options: { pagination: { page: 1, qty: 500, count: 501 } } } } });
        }
        return respostaJson({ data: { customers: { errors: [], data: [{ customerId: 2, name: 'Beta', vat: '' }], options: { pagination: { page: 2, qty: 500, count: 501 } } } } });
      }
      throw new Error('URL inesperado: ' + url);
    }) as typeof fetch;
    try {
      const r1 = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'apik:teste' }), env });
      assert.equal(r1.status, 200);
      const j1 = await r1.json() as any;
      assert.deepEqual(j1.empresas, [{ id: 7, nome: 'Empresa Sete' }]);
      assert.equal(corpos[0].query.includes('me'), true);

      const r2 = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'apik:teste', companyId: 7 }), env });
      assert.equal(r2.status, 200);
      const j2 = await r2.json() as any;
      assert.equal(j2.data.length, 2);
      assert.equal(j2.data[0].nome, 'Alfa');
      assert.equal(j2.data[0].nif, '501234567');
      assert.equal(j2.data[0].origemImportacao, 'API Moloni ON');
      assert.equal(j2.data[1].nome, 'Beta');
      const chamadasClientes = corpos.filter((b) => b.variables?.companyId === 7);
      assert.equal(chamadasClientes.length, 2);
      assert.equal(chamadasClientes[0].variables.qty, 500);
    } finally { globalThis.fetch = original; }
  });

  it('traduz falta do módulo de API e token inválido', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      if (url === 'https://api.molonion.pt/v1') {
        const body = JSON.parse(String(init?.body || '{}'));
        if (String((init?.headers as any)?.Authorization || '').includes('mau')) {
          return respostaJson({ errors: [{ message: 'Unauthenticated.' }] });
        }
        if (body.query.includes('me {')) {
          return respostaJson({ data: { me: { errors: [], data: { userCompanies: [{ companyId: 7, name: 'Sete' }] } } } });
        }
        return respostaJson({ data: { customers: { errors: [{ field: 'companyId', msg: 'API access module is not enabled' }], data: [] } } });
      }
      throw new Error('URL inesperado');
    }) as typeof fetch;
    try {
      const r1 = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'mau' }), env });
      assert.equal(r1.status, 401);
      assert.equal((await r1.json() as any).error, 'credenciais_invalidas');
      const r2 = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'apik:teste', companyId: 7 }), env });
      assert.equal(r2.status, 403);
      assert.equal((await r2.json() as any).error, 'api_nao_ativa');
    } finally { globalThis.fetch = original; }
  });

  it('recusa empresa que não pertence à conta', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      return respostaJson({ data: { me: { errors: [], data: { userCompanies: [{ companyId: 7, name: 'Sete' }] } } } });
    }) as typeof fetch;
    try {
      const r = await onRequestPost({ request: pedido({ action: 'moloni_on', apiKey: 'apik:teste', companyId: 99 }), env });
      assert.equal(r.status, 400);
      assert.equal((await r.json() as any).error, 'empresa_invalida');
    } finally { globalThis.fetch = original; }
  });
});

describe('API importar clientes — InvoiceXpress', () => {
  it('lê v2 com paginação e aceita endereço completo', async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      urls.push(url);
      if (url.includes('page=1')) {
        return respostaJson({ clients: [{ id: 1, name: 'Alfa', fiscal_id: '501234567', city: 'Lisboa' }], pagination: { total_pages: 2 } });
      }
      return respostaJson({ clients: [{ id: 2, name: 'Beta', fiscal_id: '' }], pagination: { total_pages: 2 } });
    }) as typeof fetch;
    try {
      const r = await onRequestPost({ request: pedido({ action: 'invoicexpress', conta: 'https://alfa.app.invoicexpress.com/', apiKey: 'k' }), env });
      assert.equal(r.status, 200);
      const j = await r.json() as any;
      assert.equal(j.debug.modo, 'v2');
      assert.equal(j.data.length, 2);
      assert.equal(j.data[0].localidade, 'Lisboa');
      assert.ok(urls.every((u) => u.startsWith('https://alfa.app.invoicexpress.com/clients.json?')));
      assert.ok(urls.some((u) => u.includes('page=2')));
    } finally { globalThis.fetch = original; }
  });

  it('degrada para v3 quando v2 não existe', async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      if (url.includes('alfa.app.invoicexpress.com')) return respostaJson({ error: 'not found' }, 404);
      if (url.includes('api-v3.app.invoicexpress.com')) {
        return respostaJson({ clients: [{ id: 9, name: 'Gama', fiscal_id: '509999999', email: 'g@ex.pt' }], pagination: { total_pages: 1 } });
      }
      throw new Error('URL inesperado');
    }) as typeof fetch;
    try {
      const r = await onRequestPost({ request: pedido({ action: 'invoicexpress', conta: 'alfa', apiKey: 'k' }), env });
      assert.equal(r.status, 200);
      const j = await r.json() as any;
      assert.equal(j.debug.modo, 'v3');
      assert.equal(j.data[0].nome, 'Gama');
      assert.equal(j.data[0].email, 'g@ex.pt');
    } finally { globalThis.fetch = original; }
  });

  it('rejeita nome de conta inválido sem chamar a API', async () => {
    const original = globalThis.fetch;
    let chamou = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes('identitytoolkit.googleapis.com')) return authOk();
      chamou = true;
      return respostaJson({});
    }) as typeof fetch;
    try {
      const r = await onRequestPost({ request: pedido({ action: 'invoicexpress', conta: 'https://mal.example', apiKey: 'k' }), env });
      assert.equal(r.status, 400);
      assert.equal((await r.json() as any).error, 'conta_invalida');
      assert.equal(chamou, false);
    } finally { globalThis.fetch = original; }
  });
});

describe('API importar clientes — Vendus', () => {
  it('pagina pelos headers X-Paginator-Pages e autentica com Bearer', async () => {
    const original = globalThis.fetch;
    let authHeader = '';
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      if (url.startsWith('https://www.vendus.pt/ws/v1.1/clients/')) {
        authHeader = String((init?.headers as any)?.Authorization || '');
        if (url.includes('&page=1')) {
          return respostaJson([{ id: 1, name: 'Alfa', fiscal_id: '501234567' }], 200, { 'X-Paginator-Pages': '2' });
        }
        return respostaJson([{ id: 2, name: 'Beta' }], 200, { 'X-Paginator-Pages': '2' });
      }
      throw new Error('URL inesperado: ' + url);
    }) as typeof fetch;
    try {
      const r = await onRequestPost({ request: pedido({ action: 'vendus', apiKey: 'chave-vendus' }), env });
      assert.equal(r.status, 200);
      const j = await r.json() as any;
      assert.equal(j.data.length, 2);
      assert.equal(j.data[1].nome, 'Beta');
      assert.equal(authHeader, 'Bearer chave-vendus');
    } finally { globalThis.fetch = original; }
  });
});

describe('API importar clientes — Moloni clássico', () => {
  it('troca credenciais por tokens, lista empresas e clientes', async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) return authOk();
      urls.push(url);
      if (url.includes('/grant/?')) return respostaJson({ access_token: 'at', refresh_token: 'rt', expires_in: 3600 });
      if (url.includes('/companies/getAll/')) return respostaJson([{ company_id: 4, name: 'Empresa Quatro' }]);
      if (url.includes('/customers/getAll/')) {
        return respostaJson(url.includes('offset=0')
          ? [{ customer_id: 1, name: 'Alfa', vat: '501234567', phone: '210000000' }]
          : [{ customer_id: 2, name: 'Beta' }]);
      }
      if (url.includes('page=2')) return respostaJson({});
      throw new Error('URL inesperado: ' + url);
    }) as typeof fetch;
    // Simula o fluxo. Para clientes, a primeira página tem 1 item (<50) → termina.
    try {
      const r1 = await onRequestPost({ request: pedido({ action: 'moloni_classico_grant', clientId: 'id', clientSecret: 'sec', username: 'u', password: 'p' }), env });
      assert.equal(r1.status, 200);
      assert.equal((await r1.json() as any).access_token, 'at');

      const r2 = await onRequestPost({ request: pedido({ action: 'moloni_classico_empresas', accessToken: 'at' }), env });
      assert.equal(r2.status, 200);
      assert.deepEqual((await r2.json() as any).empresas, [{ id: 4, nome: 'Empresa Quatro' }]);

      const r3 = await onRequestPost({ request: pedido({ action: 'moloni_classico_clientes', accessToken: 'at', companyId: 4 }), env });
      assert.equal(r3.status, 200);
      const j3 = await r3.json() as any;
      assert.equal(j3.data.length, 1);
      assert.equal(j3.data[0].nome, 'Alfa');
      assert.equal(j3.data[0].origemImportacao, 'API Moloni clássico');
      assert.ok(urls.some((u) => u.includes('grant_type=password')));
    } finally { globalThis.fetch = original; }
  });
});
