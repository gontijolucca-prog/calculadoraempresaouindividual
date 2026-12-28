/**
 * Verificação local de Firebase ID tokens (RS256 + JWKS público do Google)
 * para os endpoints de dados (/api/db, /api/backend, …), evitando uma chamada
 * `accounts:lookup` ao Identity Toolkit por cada polling.
 *
 * Verifica: assinatura RS256 com a chave `kid` do JWKS, `aud` = projeto,
 * `iss` = https://securetoken.google.com/<projeto>, `exp`/`iat`/`auth_time`
 * e `sub` (uid). Devolve também os claims personalizados (employeeOnly,
 * credentialId, gabineteId, role) para `_acessoD1` confirmar contas técnicas.
 *
 * O JWKS fica em cache em memória pelo Cache-Control (max-age) da resposta.
 */
import { bearerToken } from './_auth';

export interface TokenVerificado {
  uid: string;
  email: string;
  emailVerified: boolean;
  claims: Record<string, unknown>;
  iat: number;
  exp: number;
  authTime: number;
}

interface ChaveJwks {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
  [k: string]: unknown;
}

interface EntradaCache {
  chaves: ChaveJwks[];
  expiraEm: number;
  /** Último refetch forçado (kid desconhecido) — evita um pedido ao Google por cada token inventado. */
  forcadoEm: number;
}

export interface OpcoesIdToken {
  fetchImpl?: typeof fetch;
  agora?: number; // ms
  forcarJwks?: boolean;
}

const JWKS_GOOGLE = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const JWKS_COOLDOWN_FORCADO_MS = 30_000;
const cacheJwks = new Map<string, EntradaCache>();

export function limparCacheJwks(): void {
  cacheJwks.clear();
}

function projectoId(env: Record<string, unknown>): string {
  const configurado = String(env.FIREBASE_PROJECT_ID || '').trim();
  if (configurado) return configurado;
  const raw = String(env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { project_id?: string };
      if (parsed.project_id) return parsed.project_id;
    } catch { /* ignora */ }
  }
  return 'estudo360-app';
}

function b64UrlParaBytes(parte: string): Uint8Array | null {
  try {
    const b64 = parte.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

function textoDeB64Url(parte: string): string | null {
  const bytes = b64UrlParaBytes(parte);
  if (!bytes) return null;
  try {
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function obterJwks(
  url: string,
  fetchImpl: typeof fetch,
  agora: number,
  forcar: boolean,
): Promise<ChaveJwks[] | null> {
  const cache = cacheJwks.get(url);
  if (!forcar && cache && cache.expiraEm > agora) return cache.chaves;
  // Refetch por kid desconhecido: no máximo 1 vez por cooldown (e nunca se o cache ainda é válido e acabou de ser refrescado).
  if (forcar && cache && agora - cache.forcadoEm < JWKS_COOLDOWN_FORCADO_MS && cache.forcadoEm > 0) {
    return cache.expiraEm > agora || cache.chaves.length ? cache.chaves : null;
  }
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) { marcarForcado(url, cache, agora, forcar); return null; }
    const data = await res.json() as { keys?: ChaveJwks[] };
    const chaves = Array.isArray(data?.keys) ? data.keys.filter((k) => k && typeof k.kid === 'string' && k.kty === 'RSA' && k.n && k.e) : [];
    if (!chaves.length) { marcarForcado(url, cache, agora, forcar); return null; }
    const cc = res.headers?.get?.('cache-control') || '';
    const m = /max-age=(\d+)/i.exec(cc);
    const maxAge = m ? Math.min(Math.max(Number(m[1]), 60), 86_400) : 3600;
    cacheJwks.set(url, {
      chaves,
      expiraEm: agora + maxAge * 1000,
      forcadoEm: forcar ? agora : (cache?.forcadoEm ?? 0),
    });
    return chaves;
  } catch {
    marcarForcado(url, cache, agora, forcar);
    return null;
  }
}

/** Regista a tentativa falhada de refetch forçado para não repetir em cada pedido. */
function marcarForcado(url: string, cache: EntradaCache | undefined, agora: number, forcar: boolean): void {
  if (!forcar) return;
  if (cache) cache.forcadoEm = agora;
  else cacheJwks.set(url, { chaves: [], expiraEm: 0, forcadoEm: agora });
}

async function verificarAssinatura(
  jwk: ChaveJwks,
  unsigned: string,
  assinatura: Uint8Array,
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: jwk.alg || 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      assinatura as unknown as BufferSource,
      new TextEncoder().encode(unsigned) as unknown as BufferSource,
    );
  } catch {
    return false;
  }
}

/** Verifica um Firebase ID token. Devolve null se inválido/expirado (fail closed). */
export async function verificarIdToken(
  token: string,
  env: Record<string, unknown>,
  opts: OpcoesIdToken = {},
): Promise<TokenVerificado | null> {
  if (!token || typeof token !== 'string' || token.length > 8192) return null;
  const partes = token.split('.');
  if (partes.length !== 3) return null;
  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    const h = JSON.parse(textoDeB64Url(partes[0]) || '');
    const p = JSON.parse(textoDeB64Url(partes[1]) || '');
    if (!h || typeof h !== 'object' || !p || typeof p !== 'object' || Array.isArray(p)) return null;
    header = h;
    payload = p;
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) return null;
  const assinatura = b64UrlParaBytes(partes[2]);
  if (!assinatura || assinatura.length < 32) return null;

  const projecto = projectoId(env);
  const agora = opts.agora ?? Date.now();
  const agoraSeg = Math.floor(agora / 1000);
  const issEsperado = `https://securetoken.google.com/${projecto}`;
  if (payload.aud !== projecto) return null;
  if (payload.iss !== issEsperado) return null;
  const sub = payload.sub;
  if (typeof sub !== 'string' || !sub || sub.length > 128) return null;
  const exp = payload.exp;
  const iat = payload.iat;
  const authTime = payload.auth_time;
  if (typeof exp !== 'number' || !Number.isFinite(exp) || exp <= agoraSeg) return null;
  if (typeof iat !== 'number' || !Number.isFinite(iat) || iat > agoraSeg + 60) return null;
  if (typeof authTime !== 'number' || !Number.isFinite(authTime) || authTime > agoraSeg + 60) return null;
  if (iat > exp) return null;

  const fetchImpl = opts.fetchImpl || fetch;
  const url = String(env.FIREBASE_JWKS_URL || '').trim() || JWKS_GOOGLE;
  const unsigned = `${partes[0]}.${partes[1]}`;
  let chaves = await obterJwks(url, fetchImpl, agora, !!opts.forcarJwks);
  if (!chaves) return null;
  let jwk = chaves.find((k) => k.kid === header.kid);
  if (!jwk) {
    // Chave rodada: volta a buscar o JWKS uma vez.
    chaves = await obterJwks(url, fetchImpl, agora, true);
    if (!chaves) return null;
    jwk = chaves.find((k) => k.kid === header.kid);
  }
  if (!jwk) return null;
  if (!(await verificarAssinatura(jwk, unsigned, assinatura))) return null;

  return {
    uid: sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
    claims: payload,
    iat,
    exp,
    authTime,
  };
}

/** Extrai o Bearer do pedido e verifica-o localmente. */
export async function autenticarBearer(
  request: Request,
  env: Record<string, unknown>,
  opts: OpcoesIdToken = {},
): Promise<TokenVerificado | null> {
  const token = bearerToken(request);
  if (!token) return null;
  return verificarIdToken(token, env, opts);
}

/** Claims de conta técnica usados por `_acessoD1` (nunca confiar no corpo). */
export function claimsTecnicos(token: TokenVerificado): {
  employeeOnly: boolean;
  credentialId: string;
  gabineteId: string;
  role: string;
} {
  const c = token.claims || {};
  return {
    employeeOnly: c.employeeOnly === true,
    credentialId: typeof c.credentialId === 'string' ? c.credentialId : '',
    gabineteId: typeof c.gabineteId === 'string' ? c.gabineteId : '',
    role: typeof c.role === 'string' ? c.role : '',
  };
}
