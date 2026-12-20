import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from './api/toconline';

const env = { FIREBASE_API_KEY: 'test-key' };

function pedido(body: Record<string, unknown>): Request {
  return new Request('https://estudo360.pt/api/toconline', {
    method: 'POST',
    headers: {
      Origin: 'https://estudo360.pt',
      'Content-Type': 'application/json',
      Authorization: 'Bearer token-firebase',
      'CF-Connecting-IP': '127.0.0.1',
    },
    body: JSON.stringify(body),
  });
}

function respostaJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('API TOConline — leitura de clientes', () => {
  it('degrada para /customers sem include quando a API recusa os recursos relacionados', async () => {
    const original = globalThis.fetch;
    const chamadas: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      chamadas.push(url);
      if (url.includes('identitytoolkit.googleapis.com')) {
        return respostaJson({ users: [{ localId: 'u1', email: 'ana@teste.pt', disabled: false }] });
      }
      if (url.includes('include=')) return respostaJson({ errors: [{ code: 'BAD_REQUEST' }] }, 400);
      if (url.includes('/customers?') && url.includes('page[number]=1')) {
        return respostaJson({
          data: [
            { id: '1', type: 'customers', attributes: { business_name: 'Alfa, Lda', tax_registration_number: '501234567', email: 'a@alfa.pt', phone_number: '210000000', city: 'Lisboa' } },
            { id: '2', type: 'customers', attributes: { business_name: 'Beta' } },
          ],
        });
      }
      return respostaJson({ data: [] });
    }) as typeof fetch;
    try {
      const res = await onRequestPost({ request: pedido({ action: 'customers', apiUrl: 'https://apiv1.toconline.com', accessToken: 'tok' }), env });
      assert.equal(res.status, 200);
      const j = await res.json() as { data: Array<{ nome: string; nif: string; email?: string; localidade?: string }>; debug: { modoFallback: number; comInclude: boolean; total: number } };
      assert.equal(j.data.length, 2);
      assert.equal(j.data[0].nome, 'Alfa, Lda');
      assert.equal(j.data[0].nif, '501234567');
      assert.equal(j.data[0].email, 'a@alfa.pt');
      assert.equal(j.data[0].localidade, 'Lisboa');
      assert.equal(j.data[1].nome, 'Beta');
      assert.equal(j.debug.modoFallback, 1);
      assert.equal(j.debug.comInclude, false);
      assert.equal(j.debug.total, 2);
      assert.ok(chamadas.some((u) => u.includes('include=')));
      assert.ok(chamadas.some((u) => u.includes('page[number]=1') && !u.includes('include=')));
    } finally {
      globalThis.fetch = original;
    }
  });

  it('não duplica clientes se a API ignorar a paginação e repetir a mesma página', async () => {
    const original = globalThis.fetch;
    let paginasPedidas = 0;
    const mesmos = Array.from({ length: 100 }, (_, i) => ({
      id: `c${i + 1}`,
      type: 'customers',
      attributes: { business_name: `Cliente ${i + 1}`, tax_registration_number: '' },
    }));
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) {
        return respostaJson({ users: [{ localId: 'u1', email: 'ana@teste.pt', disabled: false }] });
      }
      if (url.includes('/customers?')) {
        paginasPedidas++;
        return respostaJson({ data: mesmos });
      }
      return respostaJson({ data: [] });
    }) as typeof fetch;
    try {
      const res = await onRequestPost({ request: pedido({ action: 'customers', apiUrl: 'https://apiv1.toconline.com', accessToken: 'tok' }), env });
      assert.equal(res.status, 200);
      const j = await res.json() as { data: unknown[]; debug: { pagesFetched: number; parouPorRepeticao: boolean; itensIgnorados: number } };
      assert.equal(j.data.length, 100);
      assert.equal(j.debug.pagesFetched, 2);
      assert.equal(j.debug.parouPorRepeticao, true);
      assert.equal(j.debug.itensIgnorados, 100);
      assert.equal(paginasPedidas, 2);
    } finally {
      globalThis.fetch = original;
    }
  });

  it('recusa domínios que não sejam do TOConline', async () => {
    const original = globalThis.fetch;
    let chamouUpstream = false;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('identitytoolkit.googleapis.com')) {
        return respostaJson({ users: [{ localId: 'u1', email: 'ana@teste.pt', disabled: false }] });
      }
      chamouUpstream = true;
      return respostaJson({});
    }) as typeof fetch;
    try {
      const res = await onRequestPost({ request: pedido({ action: 'customers', apiUrl: 'https://toconline.attacker.example', accessToken: 'tok' }), env });
      assert.equal(res.status, 400);
      const j = await res.json() as { error: string };
      assert.equal(j.error, 'api_url_invalido');
      assert.equal(chamouUpstream, false);
    } finally {
      globalThis.fetch = original;
    }
  });
});
