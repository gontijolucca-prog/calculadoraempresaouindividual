/**
 * Teste E2E do armazenamento de tickets em produção (D1):
 * cria uma conta temporária, submete um ticket via /api/feedback, confirma que
 * aparece em /api/feedback (meus), /api/ai-tickets (admin), muda o estado,
 * apaga o ticket e remove a conta. Não imprime o conteúdo dos tickets.
 *
 * Requer FIREBASE_SERVICE_ACCOUNT_JSON e TICKETS_LINK_TOKEN.
 * Uso: npx tsx scripts/feedback-e2e.ts
 */
import crypto from 'node:crypto';
import { createAuthUser, deleteAuthUser, signInAuthPassword } from '../functions/_firebaseAdmin';

type Env = Record<string, unknown>;
const SERVICE_JSON = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
const SECRET = String(process.env.TICKETS_LINK_TOKEN || '');
const API = String(process.env.FEEDBACK_API_BASE || 'https://estudo360.pt').replace(/\/$/, '');
const ORIGIN = 'https://estudo360.pt';
const PROJECT = 'estudo360-app';
if (!SERVICE_JSON || !SECRET) {
  console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON ou TICKETS_LINK_TOKEN.');
  process.exit(2);
}
const env: Env = { FIREBASE_SERVICE_ACCOUNT_JSON: SERVICE_JSON, FIREBASE_PROJECT_ID: PROJECT };

let okCount = 0;
let failCount = 0;
function check(cond: boolean, label: string, detail = '') {
  if (cond) { okCount++; console.log(`✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { failCount++; console.log(`✗ ${label}${detail ? ` — ${detail}` : ''}`); }
}

const stamp = Date.now().toString(36);
const uid = `fe2e_${stamp}`;
const email = `feedback.e2e.${stamp}@estudo360.pt`;
const password = `Fe!${crypto.randomBytes(24).toString('base64url')}9a`;
let id = '';
let contaCriada = false;

try {
  await createAuthUser(env, { localId: uid, email, password, displayName: 'E2E feedback', claims: {} });
  contaCriada = true;
  const login = await signInAuthPassword(env, email, password);
  const token = login?.idToken;
  if (!token) throw new Error('login falhou');
  check(true, 'Conta temporária criada e sessão iniciada');

  const semAuth = await fetch(`${API}/api/feedback`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify({ title: 'sem auth' }),
  });
  check(semAuth.status === 401, 'POST sem token → 401', `HTTP ${semAuth.status}`);

  const maOrigem = await fetch(`${API}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://mau.example', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ title: 'origem ma' }),
  });
  check(maOrigem.status === 403, 'POST origem inválida → 403', `HTTP ${maOrigem.status}`);

  const payload = {
    tipo: 'sugestao',
    title: `Teste E2E ${stamp}`,
    detail: 'Ticket automático de teste — será apagado.',
    area: 'Teste',
    autor: 'E2E · automático',
    vista: 'Teste',
    anexos: [{ nome: 'nota.txt', tipo: 'text/plain', tamanho: 5, dataUrl: 'data:text/plain;base64,QUJDRA==' }],
  };
  const r3 = await fetch(`${API}/api/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, Authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
  const j3 = await r3.json().catch(() => ({})) as Record<string, unknown>;
  check(r3.status === 200 && j3.ok === true && typeof j3.id === 'string', 'POST /api/feedback guarda o ticket', `HTTP ${r3.status}`);
  id = String(j3.id || '');

  const r4 = await fetch(`${API}/api/feedback`, { headers: { Authorization: `Bearer ${token}` } });
  const j4 = await r4.json().catch(() => ({})) as { tickets?: Array<Record<string, unknown>> };
  const meus = Array.isArray(j4.tickets) ? j4.tickets : [];
  check(r4.status === 200 && meus.some((t) => t.id === id), 'GET /api/feedback devolve o ticket ao autor', `HTTP ${r4.status}, total=${meus.length}`);

  const r5 = await fetch(`${API}/api/ai-tickets`, { headers: { 'x-admin-secret': SECRET, Origin: ORIGIN } });
  const j5 = await r5.json().catch(() => ({})) as { tickets?: Array<Record<string, unknown>> };
  const lista = Array.isArray(j5.tickets) ? j5.tickets : [];
  const found = lista.find((t) => t.id === id);
  check(r5.status === 200 && !!found, 'GET /api/ai-tickets (admin) inclui o ticket', `HTTP ${r5.status}, total=${lista.length}`);
  check(!!found && found.title === payload.title && found.status === 'novo', 'Título e estado inicial preservados');

  const r6 = await fetch(`${API}/api/ai-tickets`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'x-admin-secret': SECRET },
    body: JSON.stringify({ id, status: 'visto' }),
  });
  const j6 = await r6.json().catch(() => ({})) as Record<string, unknown>;
  check(r6.status === 200 && j6.ok === true && j6.status === 'visto', 'PATCH estado → visto', `HTTP ${r6.status}`);

  const r7 = await fetch(`${API}/api/ai-tickets?id=${encodeURIComponent(id)}`, {
    method: 'DELETE', headers: { Origin: ORIGIN, 'x-admin-secret': SECRET },
  });
  const j7 = await r7.json().catch(() => ({})) as Record<string, unknown>;
  check(r7.status === 200 && j7.ok === true, 'DELETE ticket → 200', `HTTP ${r7.status}`);
  if (r7.status === 200) id = '';
} catch (e) {
  failCount += 1;
  console.log('✗ exceção:', String((e as Error)?.message || e).slice(0, 200));
} finally {
  if (id) {
    try {
      const r = await fetch(`${API}/api/ai-tickets?id=${encodeURIComponent(id)}`, {
        method: 'DELETE', headers: { Origin: ORIGIN, 'x-admin-secret': SECRET },
      });
      if (r.ok) id = '';
      else console.log('✗ limpeza do ticket falhou:', `HTTP ${r.status}`);
    } catch { console.log('✗ limpeza do ticket falhou (rede)'); }
  }
  if (contaCriada) {
    try { await deleteAuthUser(env, uid); check(true, 'Conta temporária removida'); }
    catch { failCount += 1; console.log('✗ remoção da conta temporária falhou'); }
  }
}
console.log(`RESULTADO: ${okCount} passaram, ${failCount} falharam${id ? ' — TICKET RESIDUAL ' + id : ''}.`);
if (failCount || id) process.exit(1);
