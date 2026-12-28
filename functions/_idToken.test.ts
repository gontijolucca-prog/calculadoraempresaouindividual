/**
 * _idToken.ts — verificação local de Firebase ID tokens (RS256 + JWKS).
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import { verificarIdToken, autenticarBearer, limparCacheJwks, claimsTecnicos } from './_idToken';
import { gerarChavesTeste, assinarTokenTeste, payloadTokenTeste, fetchJwksFalso } from './_idTokenFake';
import type { ChavesTeste } from './_idTokenFake';

const ENV = { FIREBASE_PROJECT_ID: 'estudo360-app' };

function bearerReq(token: string): Request {
  return new Request('http://localhost/api/db/snapshot', { headers: { Authorization: `Bearer ${token}` } });
}

describe('_idToken — verificação RS256 local', () => {
  let chaves: ChavesTeste;
  let jwks: ReturnType<typeof fetchJwksFalso>;
  const agora = Date.parse('2026-12-28T12:00:00Z');

  before(async () => {
    chaves = await gerarChavesTeste('kid-1');
    jwks = fetchJwksFalso([chaves]);
  });

  it('aceita token válido e devolve uid/email/claims', async () => {
    limparCacheJwks();
    const payload = payloadTokenTeste('u1', { email: 'a@exemplo.invalid', email_verified: true, employeeOnly: true, credentialId: 'cred1', gabineteId: 'gab_abc12345', role: 'estagiaria' }, agora);
    const token = await assinarTokenTeste(chaves, payload);
    const v = await verificarIdToken(token, ENV, { fetchImpl: jwks.fetchImpl, agora });
    assert.ok(v);
    assert.equal(v.uid, 'u1');
    assert.equal(v.email, 'a@exemplo.invalid');
    assert.equal(v.emailVerified, true);
    assert.equal(v.claims.employeeOnly, true);
    assert.deepEqual(claimsTecnicos(v), { employeeOnly: true, credentialId: 'cred1', gabineteId: 'gab_abc12345', role: 'estagiaria' });
  });

  it('rejeita token sem Bearer, malformado, ou com partes a menos', async () => {
    assert.equal(await verificarIdToken('', ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    assert.equal(await verificarIdToken('a.b', ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    assert.equal(await verificarIdToken('nao.e.jwt', ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    assert.equal(await autenticarBearer(new Request('http://x/'), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
  });

  it('rejeita aud errado, iss errado, expirado, iat no futuro, auth_time futuro, sub vazio', async () => {
    const base = payloadTokenTeste('u1', {}, agora);
    const token = await assinarTokenTeste(chaves, base);
    assert.ok(await verificarIdToken(token, ENV, { fetchImpl: jwks.fetchImpl, agora }));
    // aud errado
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, aud: 'outro-projeto' }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // iss errado
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, iss: 'https://securetoken.google.com/outro' }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // expirado (exp <= agora)
    const agoraSeg = Math.floor(agora / 1000);
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, iat: agoraSeg - 100, auth_time: agoraSeg - 100, exp: agoraSeg - 1 }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, exp: agoraSeg }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // iat no futuro (>60s)
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, iat: agoraSeg + 120 }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // auth_time no futuro (>60s)
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, auth_time: agoraSeg + 120 }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // sub vazio / longo
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, sub: '' }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, { ...base, sub: 'x'.repeat(129) }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // auth_time em falta
    const semAuth = { ...base } as Record<string, unknown>;
    delete semAuth.auth_time;
    assert.equal(await verificarIdToken(await assinarTokenTeste(chaves, semAuth), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
  });

  it('rejeita alg none/HS256, kid desconhecido e assinatura de outra chave', async () => {
    const base = payloadTokenTeste('u1', {}, agora);
    const headerNone = { alg: 'none', kid: 'kid-1', typ: 'JWT' };
    const semSig = `${Buffer.from(JSON.stringify(headerNone)).toString('base64url')}.${Buffer.from(JSON.stringify(base)).toString('base64url')}.`;
    assert.equal(await verificarIdToken(semSig, ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    const headerHs = { alg: 'HS256', kid: 'kid-1', typ: 'JWT' };
    const hs = `${Buffer.from(JSON.stringify(headerHs)).toString('base64url')}.${Buffer.from(JSON.stringify(base)).toString('base64url')}.${Buffer.from('assinatura-qualquer-1234567890').toString('base64url')}`;
    assert.equal(await verificarIdToken(hs, ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // kid desconhecido → tenta refetch uma vez e falha
    const tokenKid = await assinarTokenTeste(chaves, base, { alg: 'RS256', kid: 'kid-inexistente', typ: 'JWT' });
    assert.equal(await verificarIdToken(tokenKid, ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
    // assinatura com outra chave mas mesmo kid
    const outra = await gerarChavesTeste('kid-1');
    const tokenOutra = await assinarTokenTeste(outra, base);
    assert.equal(await verificarIdToken(tokenOutra, ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
  });

  it('payload adulterado (sub trocado) invalida a assinatura', async () => {
    const token = await assinarTokenTeste(chaves, payloadTokenTeste('u1', {}, agora));
    const [h, , s] = token.split('.');
    const adulterado = `${h}.${Buffer.from(JSON.stringify(payloadTokenTeste('u_admin', {}, agora))).toString('base64url')}.${s}`;
    assert.equal(await verificarIdToken(adulterado, ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
  });

  it('cacheia o JWKS e volta a buscar quando aparece um kid novo', async () => {
    limparCacheJwks();
    const chavesVelhas = await gerarChavesTeste('kid-velho');
    const chavesNovas = await gerarChavesTeste('kid-novo');
    let servidas = [chavesVelhas];
    let pedidos = 0;
    const fetchRot = (async () => {
      pedidos += 1;
      return new Response(JSON.stringify({ keys: servidas.map((c) => c.jwkPublica) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
      });
    }) as typeof fetch;
    const t1 = await assinarTokenTeste(chavesVelhas, payloadTokenTeste('u1', {}, agora));
    const t2 = await assinarTokenTeste(chavesVelhas, payloadTokenTeste('u2', {}, agora));
    const v1 = await verificarIdToken(t1, ENV, { fetchImpl: fetchRot, agora });
    const v2 = await verificarIdToken(t2, ENV, { fetchImpl: fetchRot, agora });
    assert.equal(v1?.uid, 'u1');
    assert.equal(v2?.uid, 'u2');
    assert.equal(pedidos, 1, 'segundo token usa cache do JWKS');
    // rotação de chave: o JWKS passa a ter só a chave nova; token novo força refetch
    servidas = [chavesNovas];
    const tNovo = await assinarTokenTeste(chavesNovas, payloadTokenTeste('u3', {}, agora));
    const v3 = await verificarIdToken(tNovo, ENV, { fetchImpl: fetchRot, agora });
    assert.equal(v3?.uid, 'u3');
    assert.equal(pedidos, 2, 'kid desconhecido → refetch forçado (1 inicial + 1 forçado)');
  });

  it('kid desconhecido não volta a pedir o JWKS em cada pedido (cooldown de 30 s)', async () => {
    limparCacheJwks();
    const c = await gerarChavesTeste('kid-a');
    let pedidos = 0;
    const fetchF = (async () => {
      pedidos += 1;
      return new Response(JSON.stringify({ keys: [c.jwkPublica] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600' },
      });
    }) as typeof fetch;
    const tOk = await assinarTokenTeste(c, payloadTokenTeste('u1', {}, agora));
    assert.ok(await verificarIdToken(tOk, ENV, { fetchImpl: fetchF, agora }));
    assert.equal(pedidos, 1);
    // tokens com kid inventado: no máximo 1 refetch forçado dentro do cooldown
    const tMau = await assinarTokenTeste(c, payloadTokenTeste('u2', {}, agora), { alg: 'RS256', kid: 'kid-inventado', typ: 'JWT' });
    for (let i = 0; i < 10; i++) {
      assert.equal(await verificarIdToken(tMau, ENV, { fetchImpl: fetchF, agora: agora + 1000 }), null);
    }
    assert.equal(pedidos, 2, '1 inicial + 1 refetch forçado; os restantes usam o cache');
    // passado o cooldown, volta a tentar uma vez
    assert.equal(await verificarIdToken(tMau, ENV, { fetchImpl: fetchF, agora: agora + 31_000 }), null);
    assert.equal(pedidos, 3);
    // e um token válido continua a ser aceite sem novo pedido
    assert.ok(await verificarIdToken(tOk, ENV, { fetchImpl: fetchF, agora: agora + 31_000 }));
    assert.equal(pedidos, 3);
  });

  it('usa FIREBASE_PROJECT_ID da conta de serviço quando não há override', async () => {
    limparCacheJwks();
    const sa = JSON.stringify({ project_id: 'proj-sa', client_email: 'x@y', private_key: 'z' });
    const payload = payloadTokenTeste('u9', { aud: 'proj-sa', iss: 'https://securetoken.google.com/proj-sa' }, agora);
    const token = await assinarTokenTeste(chaves, payload);
    const v = await verificarIdToken(token, { FIREBASE_SERVICE_ACCOUNT_JSON: sa }, { fetchImpl: jwks.fetchImpl, agora });
    assert.equal(v?.uid, 'u9');
  });

  it('autenticarBearer extrai o Bearer e verifica', async () => {
    limparCacheJwks();
    const token = await assinarTokenTeste(chaves, payloadTokenTeste('u_bearer', {}, agora));
    const v = await autenticarBearer(bearerReq(token), ENV, { fetchImpl: jwks.fetchImpl, agora });
    assert.equal(v?.uid, 'u_bearer');
    assert.equal(await autenticarBearer(new Request('http://x/', { headers: { Authorization: 'Basic abc' } }), ENV, { fetchImpl: jwks.fetchImpl, agora }), null);
  });
});
