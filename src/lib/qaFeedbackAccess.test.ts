// QA independente — acesso à página #ai-sugestoes (cliente).
// Correr: node --import tsx src/lib/qaFeedbackAccess.test.ts
// (ou npm test, que inclui src/lib/*.test.ts)
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CHAVE_PASSWORD,
  apagarPassword,
  cabecalhoAdmin,
  classificarResposta,
  guardarPassword,
  lerPasswordGuardada,
  type Armazenamento,
  type AuthAdmin,
} from '../ai/adminAuth';

function storageFalso(falha = false): Armazenamento & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem(k) { if (falha) throw new Error('bloqueado'); return mapa.get(k) ?? null; },
    setItem(k, v) { if (falha) throw new Error('quota'); mapa.set(k, v); },
    removeItem(k) { if (falha) throw new Error('bloqueado'); mapa.delete(k); },
  };
}

const componente = fs.readFileSync(path.join(process.cwd(), 'src/ai/SuggestionsAdmin.tsx'), 'utf8');

describe('QA — causa raiz: sessão Firebase restaurada tarde', () => {
  it('currentUser null ao primeiro refresh não é tratado como definitivo quando se espera authStateReady', async () => {
    let atual: AuthAdmin['currentUser'] = null;
    let chamouReady = false;
    const auth: AuthAdmin = {
      get currentUser() { return atual; },
      authStateReady: async () => {
        chamouReady = true;
        await new Promise((r) => setTimeout(r, 10));
        atual = { uid: 'admin-qa', email: 'admin@exemplo.pt', getIdToken: async () => 'token-restaurado' };
      },
    };
    const antes = await cabecalhoAdmin(null, { auth });
    assert.equal(antes.origem, 'nenhuma', 'sem esperar, currentUser ainda é null → sem credencial (401)');
    assert.equal(chamouReady, false);
    const depois = await cabecalhoAdmin(null, { auth, aguardarAuth: true });
    assert.equal(depois.origem, 'firebase');
    assert.deepEqual(depois.headers, { Authorization: 'Bearer token-restaurado' });
  });

  it('authStateReady pendurado não prende o ecrã (timeout curto)', async () => {
    const auth: AuthAdmin = { currentUser: null, authStateReady: () => new Promise<void>(() => {}) };
    const t0 = Date.now();
    const c = await cabecalhoAdmin(null, { auth, aguardarAuth: true, timeoutMs: 15 });
    assert.equal(c.origem, 'nenhuma');
    assert.ok(Date.now() - t0 < 1000, 'timeout não pode pendurar');
  });

  it('SuggestionsAdmin espera pela auth e reage a login/logout antes de pedir a lista', () => {
    assert.match(componente, /onAuthStateChanged/, 'tem de ouvir onAuthStateChanged');
    assert.match(componente, /authStateReady/, 'tem de usar authStateReady (ou mecanismo equivalente)');
    assert.match(componente, /if\s*\(!active\s*\|\|\s*!authPronto\)\s*return;/, 'o efeito de refresh tem de esperar por authPronto');
    assert.equal(/auth\.currentUser\??\.getIdToken/.test(componente), false, 'não pode ler auth.currentUser diretamente no primeiro refresh');
    assert.match(componente, /AdminPasswordGate/, 'sem credencial tem de mostrar o ecrã de password');
    assert.match(componente, /guardarPassword|esquecerAcessoLocal/, 'tem de guardar/apagar a password no dispositivo');
  });
});

describe('QA — password no dispositivo', () => {
  it('guarda, lê e apaga sem alterar o valor', () => {
    const s = storageFalso();
    const segredo = 'segredo-qa-nao-real';
    assert.equal(lerPasswordGuardada([s]), null);
    assert.equal(guardarPassword('', [s]), false);
    assert.equal(guardarPassword(segredo, [s]), true);
    assert.equal(s.mapa.get(CHAVE_PASSWORD), segredo);
    assert.equal(lerPasswordGuardada([s]), segredo);
    apagarPassword([s]);
    assert.equal(lerPasswordGuardada([s]), null);
    assert.equal(s.mapa.has(CHAVE_PASSWORD), false);
  });

  it('se o primeiro armazenamento falhar, usa o segundo', () => {
    const local = storageFalso(true);
    const sessao = storageFalso();
    assert.equal(guardarPassword('p-qa', [local, sessao]), true);
    assert.equal(lerPasswordGuardada([local, sessao]), 'p-qa');
    apagarPassword([local, sessao]);
    assert.equal(lerPasswordGuardada([local, sessao]), null);
  });
});

describe('QA — prioridade de credenciais e respostas', () => {
  const auth = (user: AuthAdmin['currentUser']): AuthAdmin => ({ currentUser: user, authStateReady: async () => {} });

  it('?k= ganha a password e a sessão; password ganha à sessão; sessão usa Bearer', async () => {
    const comToken = auth({ uid: 'a', email: 'a@b.pt', getIdToken: async () => 'tk' });
    const link = await cabecalhoAdmin('k-qa', { auth: comToken, passwordGuardada: 'p-qa' });
    assert.deepEqual(link.headers, { 'x-admin-secret': 'k-qa' });
    const pw = await cabecalhoAdmin(null, { auth: comToken, passwordGuardada: 'p-qa' });
    assert.deepEqual(pw.headers, { 'x-admin-secret': 'p-qa' });
    const fb = await cabecalhoAdmin(null, { auth: comToken });
    assert.deepEqual(fb.headers, { Authorization: 'Bearer tk' });
  });

  it('getIdToken expirado não autentica e cai para nenhuma', async () => {
    const a = auth({ getIdToken: async () => { throw new Error('expirado'); } });
    assert.equal((await cabecalhoAdmin(null, { auth: a })).origem, 'nenhuma');
  });

  it('401/403 são sem acesso; 429 é limite; 400/500 são erro de servidor', () => {
    assert.equal(classificarResposta(200), 'ok');
    assert.equal(classificarResposta(401), 'sem-acesso');
    assert.equal(classificarResposta(403), 'sem-acesso');
    assert.equal(classificarResposta(429), 'limite');
    assert.equal(classificarResposta(400), 'erro-servidor');
    assert.equal(classificarResposta(500), 'erro-servidor');
  });

  it('ecrã de password tem campo próprio e botão Entrar', () => {
    const gate = fs.readFileSync(path.join(process.cwd(), 'src/ai/AdminPasswordGate.tsx'), 'utf8');
    assert.match(gate, /id="ai-admin-password"/);
    assert.match(gate, /type="password"/);
    assert.match(gate, /Entrar/);
  });
});
