/**
 * Ajudantes de teste para _idToken.ts / endpoints autenticados (só testes).
 * Gera um par RSA real (WebCrypto) e assina JWTs no formato Firebase ID token.
 */
export interface ChavesTeste {
  privada: CryptoKey;
  jwkPublica: Record<string, unknown>;
  kid: string;
}

const enc = new TextEncoder();
const b64url = (bytes: Uint8Array | string): string => {
  const b = typeof bytes === 'string' ? Buffer.from(bytes, 'utf8') : Buffer.from(bytes);
  return b.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
};

export async function gerarChavesTeste(kid = 'kid-teste-1'): Promise<ChavesTeste> {
  const par = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', par.publicKey);
  return { privada: par.privateKey, jwkPublica: { ...jwk, kid, alg: 'RS256', use: 'sig' }, kid };
}

export async function assinarTokenTeste(
  chaves: ChavesTeste,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: 'RS256', kid: chaves.kid, typ: 'JWT' },
): Promise<string> {
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const assinatura = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chaves.privada, enc.encode(unsigned));
  return `${unsigned}.${b64url(new Uint8Array(assinatura))}`;
}

export function payloadTokenTeste(uid: string, extras: Record<string, unknown> = {}, agoraMs = Date.now()): Record<string, unknown> {
  const agora = Math.floor(agoraMs / 1000);
  return {
    iss: 'https://securetoken.google.com/estudo360-app',
    aud: 'estudo360-app',
    sub: uid,
    iat: agora - 10,
    exp: agora + 3600,
    auth_time: agora - 10,
    email: `${uid}@exemplo.invalid`,
    email_verified: true,
    ...extras,
  };
}

/** fetch falso que serve o JWKS e conta pedidos. */
export function fetchJwksFalso(chaves: ChavesTeste[], opcoes: { maxAge?: number } = {}) {
  const estado = { pedidos: 0 };
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (!url.includes('jwks') && !url.includes('securetoken')) {
      return new Response('{}', { status: 404 });
    }
    estado.pedidos += 1;
    return new Response(JSON.stringify({ keys: chaves.map((c) => c.jwkPublica) }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${opcoes.maxAge ?? 3600}` },
    });
  }) as typeof fetch;
  return { fetchImpl, estado };
}
