/**
 * Cliente mínimo da API REST da Cloudflare D1 (queries parametrizadas).
 * Usado por scripts/d1-importar.mjs, scripts/d1-verificar.mjs e scripts/d1-para-firestore.mjs.
 *
 * Credenciais (ambiente, nunca em logs):
 *   CLOUDFLARE_API_TOKEN   token com permissão D1 Edit/Read
 *   CLOUDFLARE_ACCOUNT_ID  id da conta
 *   D1_DATABASE_ID         id da base (por omissão: estudo360-data)
 *   D1_API_BASE            só para ensaios locais: HTTPS ou http://localhost/127.0.0.1
 */
export const D1_DATABASE_ID_PADRAO = '555b5d17-8caa-49c1-b348-715e4e935e06';
export const D1_API_BASE_PADRAO = 'https://api.cloudflare.com/client/v4';

/** Aceita apenas HTTPS ou http para localhost/127.0.0.1/[::1]; sem credenciais no URL. */
export function validarBaseD1(base) {
  const raw = String(base || '').trim();
  if (!raw) return D1_API_BASE_PADRAO;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('D1_API_BASE inválido (URL inválido)');
  }
  if (url.username || url.password) throw new Error('D1_API_BASE inválido (sem credenciais no URL)');
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]' || url.hostname === '::1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('D1_API_BASE inválido: só https ou localhost');
  }
  return raw.replace(/\/+$/, '');
}

export function configD1(env = process.env) {
  const token = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const dbId = String(env.D1_DATABASE_ID || '').trim() || D1_DATABASE_ID_PADRAO;
  const baseUrl = validarBaseD1(env.D1_API_BASE);
  if (!token) throw new Error('CLOUDFLARE_API_TOKEN em falta');
  if (!accountId) throw new Error('CLOUDFLARE_ACCOUNT_ID em falta');
  if (!dbId) throw new Error('D1_DATABASE_ID em falta');
  return { token, accountId, dbId, baseUrl };
}

export function urlD1(cfg) {
  const base = String(cfg.baseUrl || D1_API_BASE_PADRAO).replace(/\/+$/, '');
  return `${base}/accounts/${encodeURIComponent(cfg.accountId)}/d1/database/${encodeURIComponent(cfg.dbId)}/query`;
}

/**
 * Lê `Retry-After` em segundos ("120") ou em data HTTP ("Wed, 21 Oct 2015 07:28:00 GMT").
 * Devolve milissegundos (>= 0) ou null se ausente/inválido.
 */
export function parseRetryAfter(valor, agoraMs = Date.now()) {
  if (valor === null || valor === undefined) return null;
  const s = String(valor).trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.max(0, Math.round(Number(s) * 1000));
  const t = Date.parse(s);
  if (Number.isFinite(t)) return Math.max(0, t - agoraMs);
  return null;
}

/**
 * Classifica uma instrução SQL como segura de repetir (idempotente):
 *  - SELECT/UPDATE/DELETE: sim;
 *  - INSERT … ON CONFLICT / WHERE NOT EXISTS / WHERE changes() > 0: sim;
 *  - INSERT puro (ex.: INSERT INTO change_log … VALUES (…)): NÃO — repetir pode duplicar linhas.
 */
export function sqlIdempotente(sql) {
  const s = String(sql || '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!/^insert\s/.test(s)) return true;
  if (/\bon\s+conflict\b/.test(s)) return true;
  if (/\bwhere\s+not\s+exists\b/.test(s)) return true;
  if (/\bwhere\s+changes\(\)\s*>\s*0\b/.test(s)) return true;
  return false;
}

const esperaReal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Executa uma instrução SQL parametrizada na D1.
 * Repete em 429 (sempre) e em 5xx/erro de rede só se a instrução for idempotente
 * (um INSERT puro nunca é repetido às cegas: lança erro de "resultado incerto").
 * Respeita Retry-After (segundos ou data HTTP), com espera exponencial + jitter.
 * Devolve { results, meta, changes }.
 * `opts`: fetchImpl, espera, esperaBaseMs, maxTentativas, jitter, random, idempotente.
 * Também aceita os mesmos campos em `cfg` (útil para testes/ensaios).
 */
export async function d1Query(cfg, sql, params = [], opts = {}) {
  const fetchImpl = opts.fetchImpl || cfg.fetchImpl || fetch;
  const esperar = opts.espera || cfg.espera || esperaReal;
  const maxTentativas = opts.maxTentativas ?? cfg.maxTentativas ?? 6;
  const baseMs = opts.esperaBaseMs ?? cfg.esperaBaseMs ?? 500;
  const jitter = opts.jitter ?? cfg.jitter ?? 0.25;
  const random = opts.random || cfg.random || Math.random;
  const idem = opts.idempotente ?? sqlIdempotente(sql);
  const url = urlD1(cfg);

  const pausa = (tentativa, retryAfterMs) => {
    let ms = baseMs * 2 ** (tentativa - 1);
    if (retryAfterMs !== null && Number.isFinite(retryAfterMs) && retryAfterMs > 0) ms = Math.min(retryAfterMs, 30_000);
    const j = jitter > 0 ? Math.floor(random() * ms * jitter) : 0;
    return Math.min(ms + j, 30_000);
  };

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
      if (!idem) throw new Error(`D1 query com resultado incerto (${ultimoErro}; não repetida por não ser idempotente)`);
      if (tentativa === maxTentativas) break;
      await esperar(pausa(tentativa, null));
      continue;
    }
    const texto = await res.text();
    if (res.status === 429) {
      ultimoErro = `HTTP 429: ${texto.slice(0, 160)}`;
      if (tentativa === maxTentativas) break;
      const retryAfter = parseRetryAfter(res.headers.get('Retry-After'));
      await esperar(pausa(tentativa, retryAfter));
      continue;
    }
    if (res.status >= 500) {
      ultimoErro = `HTTP ${res.status}: ${texto.slice(0, 160)}`;
      if (!idem) throw new Error(`D1 query com resultado incerto (HTTP ${res.status}; não repetida por não ser idempotente)`);
      if (tentativa === maxTentativas) break;
      const retryAfter = parseRetryAfter(res.headers.get('Retry-After'));
      await esperar(pausa(tentativa, retryAfter));
      continue;
    }
    let corpo = null;
    try { corpo = JSON.parse(texto); } catch { corpo = null; }
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) {
      throw new Error(`D1 query falhou: resposta não-JSON (HTTP ${res.status})`);
    }
    if (!res.ok || corpo.success === false) {
      const erros = Array.isArray(corpo.errors)
        ? corpo.errors.map((e) => `${e?.code ?? ''} ${e?.message ?? ''}`.trim()).join('; ')
        : texto.slice(0, 200);
      throw new Error(`D1 query falhou (HTTP ${res.status}): ${erros.slice(0, 300)}`);
    }
    const lista = Array.isArray(corpo.result) ? corpo.result : [corpo.result].filter(Boolean);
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
