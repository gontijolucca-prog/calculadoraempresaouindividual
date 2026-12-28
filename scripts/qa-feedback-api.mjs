// QA API da página de feedback (#ai-sugestoes).
// Uso (PowerShell): $env:QA_FEEDBACK_PASSWORD='<password>'; node scripts/qa-feedback-api.mjs
// Opcional: QA_BASE_URL (default https://estudo360.pt).
// NUNCA imprimir a password nem cabeçalhos com segredos.
const BASE = (process.env.QA_BASE_URL || 'https://estudo360.pt').replace(/\/$/, '');
const PASS = process.env.QA_FEEDBACK_PASSWORD || '';
if (!PASS) {
  console.error('Falta QA_FEEDBACK_PASSWORD no ambiente.');
  process.exit(2);
}
const sanitize = (s) => String(s ?? '').split(PASS).join('***').split(encodeURIComponent(PASS)).join('***');

let pass = 0;
let fail = 0;
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`✓ ${label}${detail ? ' — ' + sanitize(detail) : ''}`); }
  else { fail++; console.log(`✗ ${label}${detail ? ' — ' + sanitize(detail) : ''}`); }
}
async function req(path, { method = 'GET', headers = {}, body, redirect = 'manual' } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect,
  });
  const text = await r.text().catch(() => '');
  let json = null;
  try { json = JSON.parse(text); } catch { /* não-JSON */ }
  return { status: r.status, headers: r.headers, text, json };
}
const has = (r, name) => r.headers.get(name) || '';
const validHeaders = { 'x-admin-secret': PASS };
// O servidor tem rate-limit de falhas por IP (10/min). Uma credencial válida
// limpa o contador; por isso cada tentativa errada é seguida de um GET válido.
async function reset() {
  const r = await req('/api/ai-tickets', { headers: validHeaders });
  if (r.status !== 200) throw new Error(`reset de rate-limit falhou (HTTP ${r.status})`);
  return r;
}
const wrongs = [
  ['prefixo', `x${PASS}`],
  ['sufixo', `${PASS}x`],
  ['espaço no meio', `${PASS.slice(0, Math.max(1, PASS.length - 1))} ${PASS.slice(-1)}`],
  ['vazio', ''],
];
if (PASS.toUpperCase() !== PASS) wrongs.push(['maiúsculas', PASS.toUpperCase()]);

console.log(`API: ${BASE}`);

try {
  // 1. Sem autenticação -> 401 + headers seguros, sem revelar segredos.
  {
    const r = await req('/api/ai-tickets');
    check(r.status === 401, 'GET /api/ai-tickets sem auth → 401', `HTTP ${r.status}`);
    check(/application\/json/i.test(has(r, 'content-type')), '401 tem content-type JSON', has(r, 'content-type'));
    check(/no-store/i.test(has(r, 'cache-control')), '401 tem cache-control no-store', has(r, 'cache-control'));
    check(!r.text.includes(PASS), '401 não ecoa a password');
    const e = await req('/api/erros');
    check(e.status === 401, 'GET /api/erros sem auth → 401', `HTTP ${e.status}`);
  }

  // 2. Password errada e tentativas de bypass -> 401 (contador limpo entre testes).
  for (const [nome, valor] of wrongs) {
    await reset();
    const headers = valor ? { 'x-admin-secret': valor } : {};
    const r = await req('/api/ai-tickets', { headers });
    check(r.status === 401, `GET /api/ai-tickets password errada (${nome}) → 401`, `HTTP ${r.status}`);
    await reset();
    const e = await req('/api/erros', { headers });
    check(e.status === 401, `GET /api/erros password errada (${nome}) → 401`, `HTTP ${e.status}`);
  }
  {
    await reset();
    const r = await req(`/api/ai-tickets?k=${encodeURIComponent(PASS)}`);
    check(r.status === 401, 'GET /api/ai-tickets?k=<password> sem header → 401 (query não autentica)', `HTTP ${r.status}`);
    const q = await req('/api/erros?x-admin-secret=' + encodeURIComponent(PASS));
    check(q.status === 401, 'GET /api/erros?x-admin-secret=<password> → 401 (query não autentica)', `HTTP ${q.status}`);
    const b = await req('/api/ai-tickets', { method: 'GET', headers: { authorization: `Bearer ${PASS}` } });
    check(b.status === 401, 'GET /api/ai-tickets Authorization: Bearer <password> → 401 (não é ID token)', `HTTP ${b.status}`);
    await reset();
    // Percent-encoding manual do 1.º carácter (encodeURIComponent não codifica letras).
    const passEncoded = '%' + PASS.charCodeAt(0).toString(16).padStart(2, '0') + PASS.slice(1);
    const enc = await req('/api/ai-tickets', { headers: { 'x-admin-secret': passEncoded } });
    check(enc.status === 401, 'GET /api/ai-tickets header URL-encoded → 401', `HTTP ${enc.status}`);
  }

  // 3. Password certa -> aceite em ambos os endpoints.
  await reset();
  {
    const r = await req('/api/ai-tickets', { headers: validHeaders });
    const tickets = Array.isArray(r.json?.tickets) ? r.json.tickets : null;
    check(r.status === 200 && tickets !== null, 'GET /api/ai-tickets com password certa → 200 + {tickets:[]}', `HTTP ${r.status}, total=${tickets?.length ?? 'n/a'}`);
    check(/application\/json/i.test(has(r, 'content-type')), '200 tickets tem content-type JSON', has(r, 'content-type'));
    check(/no-store/i.test(has(r, 'cache-control')), '200 tickets tem cache-control no-store', has(r, 'cache-control'));

    const e = await req('/api/erros', { headers: validHeaders });
    const erros = Array.isArray(e.json?.erros) ? e.json.erros : null;
    check(![401, 403, 503].includes(e.status), 'GET /api/erros com password certa → auth aceite (não 401/403/503)', `HTTP ${e.status}${e.status === 429 ? ' (limite Firestore)' : ''}, erro=${e.json?.error ?? 'nenhum'}`);
    if (e.status === 200) check(erros !== null, 'GET /api/erros 200 devolve {erros:[]}', `total=${erros?.length ?? 'n/a'}`);

    // Prova de auth sem tocar em dados: corpo inválido com password certa -> 400 (não 401).
    const pi = await req('/api/ai-tickets', { method: 'PATCH', headers: validHeaders, body: { id: 'x', status: 'invalido' } });
    check(pi.status === 400, 'PATCH /api/ai-tickets com password certa e corpo inválido → 400 (auth passou)', `HTTP ${pi.status}`);
    const pe = await req('/api/erros', { method: 'PATCH', headers: validHeaders, body: { id: 'x', resolvido: 'sim' } });
    check(pe.status === 400, 'PATCH /api/erros com password certa e corpo inválido → 400 (auth passou)', `HTTP ${pe.status}`);
    await reset();
    const piW = await req('/api/ai-tickets', { method: 'PATCH', headers: { 'x-admin-secret': `${PASS}x` }, body: { id: 'x', status: 'invalido' } });
    check(piW.status === 401, 'PATCH /api/ai-tickets com password errada → 401 antes do corpo', `HTTP ${piW.status}`);
    await reset();
  }

  // 4. Métodos inválidos / CORS.
  {
    const put = await req('/api/ai-tickets', { method: 'PUT', headers: validHeaders });
    check(put.status === 405, 'PUT /api/ai-tickets → 405', `HTTP ${put.status}`);
    const opts = await req('/api/ai-tickets', {
      method: 'OPTIONS',
      headers: { Origin: BASE, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-admin-secret' },
    });
    check(opts.status === 405, 'OPTIONS /api/ai-tickets (preflight) → 405', `HTTP ${opts.status}`);
    const get = await req('/api/ai-tickets', { headers: { ...validHeaders, Origin: BASE } });
    const acao = has(get, 'access-control-allow-origin');
    check(!acao || acao === BASE, 'CORS: resposta 200 não abre origem arbitrária', `ACAO=${acao || '(ausente)'}`);
    const evil = await req('/api/ai-tickets', { headers: { ...validHeaders, Origin: 'https://exemplo.invalido' } });
    const acaoEvil = has(evil, 'access-control-allow-origin');
    check(!acaoEvil || (acaoEvil !== '*' && acaoEvil !== 'https://exemplo.invalido'), 'CORS: origem má não é refletida', `ACAO=${acaoEvil || '(ausente)'}`);
  }
} catch (e) {
  fail++;
  console.log(`✗ exceção: ${sanitize(e?.message || e).slice(0, 300)}`);
}

console.log(`RESULTADO API: ${pass} passaram, ${fail} falharam.`);
process.exit(fail ? 1 : 0);
