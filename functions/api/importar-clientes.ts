// Importação de clientes de outros softwares — proxy autenticado.
//
// O browser fala com /api/importar-clientes (mesma origem). Aqui o servidor
// fala com APIs oficiais de software de faturação/contabilidade. Cada cliente
// tem de ter sessão Firebase válida. Os segredos nunca são registados.
//
// Ações:
//  - moloni_on: { apiKey, companyId? } → empresas (sem companyId) ou clientes
//  - moloni_classico_grant: { clientId, clientSecret, username, password }
//  - moloni_classico_refresh: { clientId, clientSecret, refreshToken }
//  - moloni_classico_empresas: { accessToken }
//  - moloni_classico_clientes: { accessToken, companyId }
//  - invoicexpress: { conta, apiKey }
//  - vendus: { apiKey }

import { verifyFirebaseRequest } from '../_auth';
import {
  MOLONI_ON_GRAPHQL_URL,
  MOLONI_ON_ME_QUERY,
  MOLONI_ON_CUSTOMERS_QUERY,
  erroPareceApiNaoAtiva,
  errosGraphql,
  listaMoloni,
  listaVendus,
  mapEmpresasMoloni,
  mapEmpresasMoloniOn,
  mapInvoiceXpressCustomer,
  mapInvoiceXpressV3Customer,
  mapMoloniClassicoCustomer,
  mapMoloniOnCustomer,
  mapVendusCustomer,
  normalizarContaInvoiceXpress,
  paginasVendus,
  urlInvoiceXpressV2,
  urlInvoiceXpressV3,
  urlMoloniClientes,
  urlMoloniEmpresas,
  urlMoloniGrant,
  urlVendusClientes,
  type ClienteImportado,
  type EmpresaFornecedor,
} from '../_fornecedores';

const ALLOWED_HOST_SUFFIXES = ['estudo360.pt', 'estudo360.pages.dev', 'localhost', '127.0.0.1'];
const RL_WINDOW_MS = 60_000;
const RL_MAX = 30;
const rlHits = new Map<string, number[]>();
const MAX_CLIENTES = 5000;
const MAX_PAGINAS = 50;

function hostAllowed(value: string | null): boolean {
  if (!value) return false;
  try {
    const host = new URL(value).hostname;
    return ALLOWED_HOST_SUFFIXES.some((s) => host === s || host.endsWith('.' + s));
  } catch { return false; }
}

function corsHeaders(origin: string | null): Record<string, string> {
  const ok = hostAllowed(origin);
  return {
    'Access-Control-Allow-Origin': ok && origin ? origin : 'https://estudo360.pt',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function json(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...corsHeaders(origin) },
  });
}

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (rlHits.get(ip) ?? []).filter((t) => now - t < RL_WINDOW_MS);
  arr.push(now);
  rlHits.set(ip, arr);
  if (rlHits.size > 5000) rlHits.clear();
  return arr.length > RL_MAX;
}

async function fetchComPrazo(input: string, init: RequestInit, ms = 12_000): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

interface RespostaJson {
  r: Response;
  j: any;
  txt: string;
}

async function pedirJson(url: string, init: RequestInit = {}): Promise<RespostaJson> {
  const r = await fetchComPrazo(url, init);
  const txt = await r.text();
  let j: any = null;
  try { j = JSON.parse(txt); } catch { j = null; }
  return { r, j, txt };
}

function texto(v: unknown): string {
  return String(v ?? '').trim();
}

export const onRequestOptions = async ({ request }: { request: Request }) =>
  new Response(null, { status: 204, headers: corsHeaders(request.headers.get('Origin')) });

export const onRequestPost = async (ctx: { request: Request; env: Record<string, unknown> }) => {
  const { request, env } = ctx;
  const origin = request.headers.get('Origin');
  const referer = request.headers.get('Referer');
  if (!hostAllowed(origin) && !hostAllowed(referer)) {
    return json({ error: 'origem_nao_autorizada' }, 403, origin);
  }
  const autenticado = await verifyFirebaseRequest(request, env);
  if (!autenticado) return json({ error: 'sem_sessao' }, 401, origin);
  const ip = request.headers.get('CF-Connecting-IP') || 'desconhecido';
  if (rateLimited(ip)) return json({ error: 'rate_limit' }, 429, origin);

  let body: any;
  try { body = await request.json(); } catch { return json({ error: 'json_invalido' }, 400, origin); }
  const action = texto(body?.action);

  const falha = (error: string, status = 502, extra: Record<string, unknown> = {}) =>
    json({ error, ...extra }, status, origin);

  try {
    // ── Moloni ON (GraphQL, API Key) ──────────────────────────────────────
    if (action === 'moloni_on') {
      const apiKey = texto(body?.apiKey).slice(0, 4000);
      if (!apiKey) return falha('parametros_em_falta', 400);
      const headers = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      };

      let meResp: RespostaJson;
      try {
        meResp = await pedirJson(MOLONI_ON_GRAPHQL_URL, {
          method: 'POST', headers, body: JSON.stringify({ query: MOLONI_ON_ME_QUERY }),
        });
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (meResp.r.status === 401 || meResp.r.status === 403) return falha('credenciais_invalidas', 401);
      if (!meResp.r.ok || !meResp.j) return falha('fornecedor_erro', 502);
      const errosMe = errosGraphql(meResp.j, 'me');
      if (errosMe.length) {
        const msg = errosMe.join('; ');
        if (/unauthenticated|unauthori[sz]ed|invalid.*token|token.*invalid/i.test(msg)) return falha('credenciais_invalidas', 401);
        return falha('fornecedor_erro', 502, { mensagem: msg.slice(0, 240) });
      }
      const empresas: EmpresaFornecedor[] = mapEmpresasMoloniOn(meResp.j);
      if (!empresas.length) return falha('sem_empresas', 404);

      const companyIdRaw = body?.companyId;
      if (companyIdRaw === undefined || companyIdRaw === null || companyIdRaw === '') {
        return json({ empresas }, 200, origin);
      }
      const companyId = Number(companyIdRaw);
      if (!Number.isInteger(companyId) || companyId <= 0) return falha('empresa_invalida', 400);
      if (!empresas.some((e) => e.id === companyId)) return falha('empresa_invalida', 400);

      const out: ClienteImportado[] = [];
      const vistos = new Set<string>();
      let pagina = 1;
      let totalPaginas = 1;
      const qty = 500;
      for (let guard = 0; guard < MAX_PAGINAS && pagina <= totalPaginas; guard++) {
        let resp: RespostaJson;
        try {
          resp = await pedirJson(MOLONI_ON_GRAPHQL_URL, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              query: MOLONI_ON_CUSTOMERS_QUERY,
              variables: { companyId, page: pagina, qty },
            }),
          });
        } catch (e: any) {
          return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
        }
        if (resp.r.status === 401 || resp.r.status === 403) return falha('nao_autorizado', 401);
        if (!resp.r.ok || !resp.j) return falha('fornecedor_erro', 502);
        const erros = errosGraphql(resp.j, 'customers');
        if (erros.length) {
          const msg = erros.join('; ');
          if (erroPareceApiNaoAtiva(msg)) return falha('api_nao_ativa', 403, { mensagem: msg.slice(0, 240) });
          return falha('fornecedor_erro', 502, { mensagem: msg.slice(0, 240) });
        }
        const bloco = resp.j?.data?.customers;
        const itens = Array.isArray(bloco?.data) ? bloco.data : [];
        for (const it of itens) {
          const c = mapMoloniOnCustomer(it, companyId);
          const chave = c.tocId || `${c.nome}|${c.nif}`;
          if (vistos.has(chave)) continue;
          vistos.add(chave);
          out.push(c);
          if (out.length >= MAX_CLIENTES) break;
        }
        const count = Number(bloco?.options?.pagination?.count ?? NaN);
        if (Number.isFinite(count) && count > 0) totalPaginas = Math.min(MAX_PAGINAS, Math.ceil(count / qty));
        else totalPaginas = itens.length >= qty ? Math.min(MAX_PAGINAS, pagina + 1) : pagina;
        if (!itens.length || out.length >= MAX_CLIENTES) break;
        pagina++;
      }
      return json({ data: out, debug: { total: out.length, paginas: pagina, companyId } }, 200, origin);
    }

    // ── Moloni clássico (REST v1, OAuth) ─────────────────────────────────
    if (action === 'moloni_classico_grant') {
      const clientId = texto(body?.clientId);
      const clientSecret = texto(body?.clientSecret);
      const username = texto(body?.username);
      const password = String(body?.password ?? '');
      if (!clientId || !clientSecret || !username || !password) return falha('parametros_em_falta', 400);
      let resp: RespostaJson;
      try {
        resp = await pedirJson(urlMoloniGrant({
          grant_type: 'password',
          client_id: clientId,
          client_secret: clientSecret,
          username,
          password,
        }));
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (resp.r.status === 401 || resp.r.status === 400 || !resp.j?.access_token) {
        return falha('credenciais_invalidas', 401);
      }
      if (!resp.r.ok) return falha('fornecedor_erro', 502);
      return json({
        access_token: resp.j.access_token,
        refresh_token: resp.j.refresh_token || '',
        expires_in: Number(resp.j.expires_in) || 3600,
      }, 200, origin);
    }

    if (action === 'moloni_classico_refresh') {
      const clientId = texto(body?.clientId);
      const clientSecret = texto(body?.clientSecret);
      const refreshToken = texto(body?.refreshToken);
      if (!clientId || !clientSecret || !refreshToken) return falha('parametros_em_falta', 400);
      let resp: RespostaJson;
      try {
        resp = await pedirJson(urlMoloniGrant({
          grant_type: 'refresh_token',
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
        }));
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (resp.r.status === 401 || resp.r.status === 400 || !resp.j?.access_token) {
        return falha('credenciais_invalidas', 401);
      }
      if (!resp.r.ok) return falha('fornecedor_erro', 502);
      return json({
        access_token: resp.j.access_token,
        refresh_token: resp.j.refresh_token || refreshToken,
        expires_in: Number(resp.j.expires_in) || 3600,
      }, 200, origin);
    }

    if (action === 'moloni_classico_empresas') {
      const accessToken = texto(body?.accessToken).slice(0, 4000);
      if (!accessToken) return falha('parametros_em_falta', 400);
      let resp: RespostaJson;
      try {
        resp = await pedirJson(urlMoloniEmpresas(accessToken), { headers: { Accept: 'application/json' } });
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (resp.r.status === 401) return falha('nao_autorizado', 401);
      if (!resp.r.ok || !resp.j) return falha('fornecedor_erro', 502);
      const empresas = mapEmpresasMoloni(resp.j);
      if (!empresas.length) return falha('sem_empresas', 404);
      return json({ empresas }, 200, origin);
    }

    if (action === 'moloni_classico_clientes') {
      const accessToken = texto(body?.accessToken).slice(0, 4000);
      const companyId = Number(body?.companyId);
      if (!accessToken || !Number.isInteger(companyId) || companyId <= 0) return falha('parametros_em_falta', 400);
      const out: ClienteImportado[] = [];
      const vistos = new Set<string>();
      const qty = 50;
      let offset = 0;
      let paginas = 0;
      for (let guard = 0; guard < MAX_PAGINAS && out.length < MAX_CLIENTES; guard++) {
        let resp: RespostaJson;
        try {
          resp = await pedirJson(urlMoloniClientes(accessToken, companyId, offset, qty), {
            headers: { Accept: 'application/json' },
          });
        } catch (e: any) {
          return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
        }
        if (resp.r.status === 401) return falha('nao_autorizado', 401);
        if (!resp.r.ok || !resp.j) return falha('fornecedor_erro', 502);
        const itens = listaMoloni(resp.j);
        paginas++;
        for (const it of itens) {
          const c = mapMoloniClassicoCustomer(it, companyId);
          const chave = c.tocId || `${c.nome}|${c.nif}`;
          if (vistos.has(chave)) continue;
          vistos.add(chave);
          out.push(c);
          if (out.length >= MAX_CLIENTES) break;
        }
        if (itens.length < qty || out.length >= MAX_CLIENTES) break;
        offset += qty;
      }
      return json({ data: out, debug: { total: out.length, paginas, companyId } }, 200, origin);
    }

    // ── InvoiceXpress (API key, v2 com fallback v3) ──────────────────────
    if (action === 'invoicexpress') {
      const conta = normalizarContaInvoiceXpress(texto(body?.conta));
      const apiKey = texto(body?.apiKey).slice(0, 500);
      if (!conta || !apiKey) return falha(conta ? 'parametros_em_falta' : 'conta_invalida', 400);

      let v2First: RespostaJson;
      try {
        v2First = await pedirJson(urlInvoiceXpressV2(conta, apiKey, 1), { headers: { Accept: 'application/json' } });
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (v2First.r.status === 401) return falha('credenciais_invalidas', 401);
      if (v2First.r.status === 429) return falha('limite_pedidos', 429);

      const out: ClienteImportado[] = [];
      const vistos = new Set<string>();
      const juntar = (raw: any, mapeador: (x: any) => ClienteImportado) => {
        const c = mapeador(raw);
        const chave = c.tocId || `${c.nome}|${c.nif}`;
        if (vistos.has(chave)) return;
        vistos.add(chave);
        out.push(c);
      };

      if (v2First.r.ok && v2First.j && Array.isArray(v2First.j.clients)) {
        let totalPaginas = 1;
        let pagina = 1;
        let resp: RespostaJson = v2First;
        for (let guard = 0; guard < MAX_PAGINAS && out.length < MAX_CLIENTES; guard++) {
          if (pagina > 1) {
            try {
              resp = await pedirJson(urlInvoiceXpressV2(conta, apiKey, pagina), { headers: { Accept: 'application/json' } });
            } catch (e: any) {
              return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
            }
            if (resp.r.status === 401) return falha('credenciais_invalidas', 401);
            if (resp.r.status === 429) return falha('limite_pedidos', 429);
            if (!resp.r.ok || !resp.j || !Array.isArray(resp.j.clients)) break;
          }
          for (const it of resp.j.clients) {
            juntar(it, mapInvoiceXpressCustomer);
            if (out.length >= MAX_CLIENTES) break;
          }
          const tp = Number(resp.j?.pagination?.total_pages ?? resp.j?.pagination?.totalPages ?? NaN);
          if (Number.isFinite(tp) && tp > 0) totalPaginas = Math.min(MAX_PAGINAS, Math.ceil(tp));
          else if (Array.isArray(resp.j.clients) && resp.j.clients.length >= 30) totalPaginas = Math.min(MAX_PAGINAS, pagina + 1);
          else break;
          if (pagina >= totalPaginas || !resp.j.clients.length) break;
          pagina++;
        }
        return json({ data: out, debug: { modo: 'v2', total: out.length, paginas: pagina } }, 200, origin);
      }

      // Fallback: API v3 (endereço único, campos básicos na listagem).
      let v3First: RespostaJson;
      try {
        v3First = await pedirJson(urlInvoiceXpressV3(apiKey, 1), { headers: { Accept: 'application/json' } });
      } catch (e: any) {
        return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
      }
      if (v3First.r.status === 401) return falha('credenciais_invalidas', 401);
      if (v3First.r.status === 429) return falha('limite_pedidos', 429);
      if (!v3First.r.ok || !v3First.j || !Array.isArray(v3First.j.clients)) {
        return falha('fornecedor_erro', 502, { status: v3First.r.status });
      }
      let pagina = 1;
      let totalPaginas = 1;
      let resp: RespostaJson = v3First;
      for (let guard = 0; guard < MAX_PAGINAS && out.length < MAX_CLIENTES; guard++) {
        if (pagina > 1) {
          try {
            resp = await pedirJson(urlInvoiceXpressV3(apiKey, pagina), { headers: { Accept: 'application/json' } });
          } catch (e: any) {
            return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
          }
          if (resp.r.status === 401) return falha('credenciais_invalidas', 401);
          if (resp.r.status === 429) return falha('limite_pedidos', 429);
          if (!resp.r.ok || !resp.j || !Array.isArray(resp.j.clients)) break;
        }
        for (const it of resp.j.clients) {
          juntar(it, mapInvoiceXpressV3Customer);
          if (out.length >= MAX_CLIENTES) break;
        }
        const tp = Number(resp.j?.pagination?.total_pages ?? NaN);
        if (Number.isFinite(tp) && tp > 0) totalPaginas = Math.min(MAX_PAGINAS, Math.ceil(tp));
        else break;
        if (pagina >= totalPaginas || !resp.j.clients.length) break;
        pagina++;
      }
      return json({ data: out, debug: { modo: 'v3', total: out.length, paginas: pagina } }, 200, origin);
    }

    // ── Vendus (API key, Bearer) ──────────────────────────────────────────
    if (action === 'vendus') {
      const apiKey = texto(body?.apiKey).slice(0, 500);
      if (!apiKey) return falha('parametros_em_falta', 400);
      const headers = { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' };
      const out: ClienteImportado[] = [];
      const vistos = new Set<string>();
      let pagina = 1;
      let totalPaginas = 1;
      for (let guard = 0; guard < MAX_PAGINAS && pagina <= totalPaginas && out.length < MAX_CLIENTES; guard++) {
        let resp: RespostaJson;
        try {
          resp = await pedirJson(urlVendusClientes(pagina), { headers });
        } catch (e: any) {
          return falha('rede', 502, { mensagem: String(e?.message || e).slice(0, 160) });
        }
        if (resp.r.status === 401) return falha('credenciais_invalidas', 401);
        if (resp.r.status === 429) return falha('limite_pedidos', 429);
        if (!resp.r.ok || resp.j === null) return falha('fornecedor_erro', 502, { status: resp.r.status });
        const itens = listaVendus(resp.j);
        for (const it of itens) {
          const c = mapVendusCustomer(it);
          const chave = c.tocId || `${c.nome}|${c.nif}`;
          if (vistos.has(chave)) continue;
          vistos.add(chave);
          out.push(c);
          if (out.length >= MAX_CLIENTES) break;
        }
        const headerPages = paginasVendus(resp.r.headers);
        if (headerPages) totalPaginas = Math.min(MAX_PAGINAS, headerPages);
        else totalPaginas = itens.length >= 1000 ? Math.min(MAX_PAGINAS, pagina + 1) : pagina;
        if (!itens.length || out.length >= MAX_CLIENTES) break;
        pagina++;
      }
      return json({ data: out, debug: { total: out.length, paginas: pagina } }, 200, origin);
    }

    return falha('acao_invalida', 400);
  } catch (e: any) {
    return falha('erro_interno', 500, { mensagem: String(e?.message || e).slice(0, 160) });
  }
};
