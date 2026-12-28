/**
 * Cliente mínimo da API REST da Cloudflare D1 (queries parametrizadas).
 * Usado por scripts/d1-importar.mjs, scripts/d1-verificar.mjs e scripts/d1-para-firestore.mjs.
 *
 * Credenciais (ambiente, nunca em logs):
 *   CLOUDFLARE_API_TOKEN   token com permissão D1 Edit/Read
 *   CLOUDFLARE_ACCOUNT_ID  id da conta
 *   D1_DATABASE_ID         id da base (por omissão: estudo360-data)
 */
export const D1_DATABASE_ID_PADRAO = '555b5d17-8caa-49c1-b348-715e4e935e06';
export const D1_API_BASE_PADRAO = 'https://api.cloudflare.com/client/v4';

export function configD1(env = process.env) {
  const token = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const dbId = String(env.D1_DATABASE_ID || '').trim() || D1_DATABASE_ID_PADRAO;
  // Override só para ensaios locais (servidor falso da API D1); por omissão, API Cloudflare.
  const baseUrl = String(env.D1_API_BASE || '').trim().replace(/\/+$/, '') || D1_API_BASE_PADRAO;
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN em falta');
  if (!accountId) throw new Error('CLOUDFLARE_ACCOUNT_ID em falta');
  if (!dbId) throw new Error('D1_DATABASE_ID em falta');
  return { token, accountId, dbId, baseUrl };
}

export function urlD1(cfg) {
  const base = String(cfg.baseUrl || D1_API_BASE_PADRAO).replace(/\/+$/, '');
  return `${base}/accounts/${encodeURIComponent(cfg.accountId)}/d1/database/${encodeURIComponent(cfg.dbId)}/query`;
}

const espera = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executa uma instrução SQL parametrizada na D1.
 * Repete em 429/5xx/erro de rede com espera exponencial (respeita Retry-After).
 * Devolve { results, meta, changes }.
 */
export async function d1Query(cfg, sql, params = [], opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const maxTentativas = opts.maxTentativas ?? 6;
  const baseMs = opts.esperaBaseMs ?? 500;
  const url = urlD1(cfg);
  let ultimoErro = '';
  for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ sql, params }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      ultimoErro = `rede: ${String(e?.message || e).slice(0, 120)}`;
      if (tentativa === maxTentativas) break;
      await espera(baseMs * 2 ** (tentativa - 1));
      continue;
    }
    const texto = await res.text();
    let corpo = null;
    try { corpo = JSON.parse(texto); } catch { /* resposta não-JSON */ }
    if (res.status === 429 || res.status >= 500) {
      ultimoErro = `HTTP ${res.status}: ${texto.slice(0, 160)}`;
      if (tentativa === maxTentativas) break;
      const retryAfter = Number(res.headers.get('Retry-After'));
      const pausa = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 30_000)
        : baseMs * 2 ** (tentativa - 1);
      await espera(pausa);
      continue;
    }
    if (!res.ok || (corpo && corpo.success === false)) {
      const erros = Array.isArray(corpo?.errors)
        ? corpo.errors.map((e) => `${e?.code ?? ''} ${e?.message ?? ''}`.trim()).join('; ')
        : texto.slice(0, 200);
      throw new Error(`D1 query falhou (HTTP ${res.status}): ${erros.slice(0, 300)}`);
    }
    const lista = Array.isArray(corpo?.result) ? corpo.result : [corpo?.result].filter(Boolean);
    const primeiro = lista[0] || {};
    return {
      results: Array.isArray(primeiro.results) ? primeiro.results : [],
      meta: primeiro.meta || {},
      changes: Number(primeiro?.meta?.changes ?? 0) || 0,
    };
  }
  throw new Error(`D1 indisponível após ${maxTentativas} tentativas (${ultimoErro})`);
}

/** Lê todas as linhas de uma query paginada (acrescenta LIMIT/OFFSET). */
export async function d1LerTudo(cfg, sqlBase, params = [], opts = {}) {
  const pagina = opts.pagina ?? 500;
  const out = [];
  for (let offset = 0; ; offset += pagina) {
    const { results } = await d1Query(cfg, `${sqlBase} LIMIT ? OFFSET ?`, [...params, pagina, offset], opts);
    for (const r of results || []) out.push(r);
    if (!results || results.length < pagina) break;
  }
  return out;
}
