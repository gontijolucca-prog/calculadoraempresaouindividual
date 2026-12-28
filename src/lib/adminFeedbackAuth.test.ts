// Página #ai-sugestoes: credenciais, cache local e ecrã de password.
// Sem browser: módulos puros + render do ecrã de password em HTML.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  CHAVE_PASSWORD,
  apagarPassword,
  cabecalhoAdmin,
  classificarResposta,
  esquecerAcessoLocal,
  esperarAuth,
  guardarPassword,
  lerPasswordGuardada,
  mensagemGate,
  type Armazenamento,
  type AuthAdmin,
} from '../ai/adminAuth';
import { CHAVE_CACHE, guardarCache, lerCache, limparCache, sufixoHoraCache } from '../ai/adminCache';
import AdminPasswordGate from '../ai/AdminPasswordGate';
import type { Suggestion } from '../ai/suggestions';

function storageFalso(inicial: Record<string, string> = {}, falha = false): Armazenamento & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>(Object.entries(inicial));
  return {
    mapa,
    getItem(k) { if (falha) throw new Error('bloqueado'); return mapa.has(k) ? mapa.get(k)! : null; },
    setItem(k, v) { if (falha) throw new Error('quota'); mapa.set(k, v); },
    removeItem(k) { if (falha) throw new Error('bloqueado'); mapa.delete(k); },
  };
}

const ticket: Suggestion = { id: 't1', title: 'Teste', detail: 'd', createdAt: 1, status: 'novo', origem: 'cloud' };

describe('adminAuth — password guardada no dispositivo', () => {
  it('guarda, lê e apaga; password vazia não é guardada', () => {
    const s = storageFalso();
    assert.equal(lerPasswordGuardada([s]), null);
    assert.equal(guardarPassword('', [s]), false);
    assert.equal(guardarPassword('lucca', [s]), true);
    assert.equal(s.mapa.get(CHAVE_PASSWORD), 'lucca');
    assert.equal(lerPasswordGuardada([s]), 'lucca');
    apagarPassword([s]);
    assert.equal(lerPasswordGuardada([s]), null);
  });

  it('se o localStorage falhar usa o segundo armazenamento (sessionStorage)', () => {
    const local = storageFalso({}, true);
    const sessao = storageFalso();
    assert.equal(guardarPassword('lucca', [local, sessao]), true);
    assert.equal(sessao.mapa.get(CHAVE_PASSWORD), 'lucca');
    assert.equal(lerPasswordGuardada([local, sessao]), 'lucca');
  });
});

describe('adminAuth — escolha da credencial', () => {
  const authCom = (user: AuthAdmin['currentUser']): AuthAdmin => ({ currentUser: user, authStateReady: async () => {} });

  it('?k= do link tem prioridade e vai em x-admin-secret (nunca no URL com password)', async () => {
    const c = await cabecalhoAdmin('chave-link', { auth: authCom({ getIdToken: async () => 'tk' }), passwordGuardada: 'lucca' });
    assert.deepEqual(c, { headers: { 'x-admin-secret': 'chave-link' }, origem: 'link' });
  });

  it('password guardada entra sem sessão Firebase', async () => {
    const c = await cabecalhoAdmin(null, { auth: authCom(null), passwordGuardada: 'lucca' });
    assert.deepEqual(c, { headers: { 'x-admin-secret': 'lucca' }, origem: 'password' });
  });

  it('sessão Firebase admin usa Bearer ID token', async () => {
    const c = await cabecalhoAdmin(null, {
      auth: authCom({ uid: 'u1', email: 'gontijolucca@gmail.com', getIdToken: async () => 'token-123' }),
    });
    assert.equal(c.origem, 'firebase');
    assert.equal(c.headers.Authorization, 'Bearer token-123');
    assert.equal(c.email, 'gontijolucca@gmail.com');
  });

  it('sem link, sem password e sem sessão → nenhuma (mostra ecrã de password)', async () => {
    const c = await cabecalhoAdmin(null, { auth: authCom(null) });
    assert.deepEqual(c, { headers: {}, origem: 'nenhuma' });
  });

  it('getIdToken falha: cai para a password guardada; sem password → nenhuma', async () => {
    const auth = authCom({ getIdToken: async () => { throw new Error('expirado'); } });
    assert.equal((await cabecalhoAdmin(null, { auth, passwordGuardada: 'lucca' })).origem, 'password');
    assert.equal((await cabecalhoAdmin(null, { auth })).origem, 'nenhuma');
  });

  it('espera por authStateReady antes de ler currentUser (bug da página standalone)', async () => {
    let user: AuthAdmin['currentUser'] = null;
    const auth: AuthAdmin = {
      get currentUser() { return user; },
      authStateReady: async () => {
        await new Promise((r) => setTimeout(r, 15));
        user = { getIdToken: async () => 'tk-restaurado' };
      },
    };
    // Sem esperar, ainda não há sessão.
    assert.equal((await cabecalhoAdmin(null, { auth })).origem, 'nenhuma');
    // Com espera, usa o token restaurado.
    const c = await cabecalhoAdmin(null, { auth, aguardarAuth: true });
    assert.equal(c.origem, 'firebase');
    assert.equal(c.headers.Authorization, 'Bearer tk-restaurado');
  });

  it('authStateReady que nunca resolve não prende a página (timeout)', async () => {
    const auth: AuthAdmin = { currentUser: null, authStateReady: () => new Promise<void>(() => {}) };
    const t0 = Date.now();
    await esperarAuth(auth, 20);
    assert.ok(Date.now() - t0 < 1000);
  });
});

describe('adminAuth — classificação de respostas', () => {
  it('só o estado HTTP conta: 401/403 sem acesso, 429 limite, 500 servidor', () => {
    assert.equal(classificarResposta(200), 'ok');
    assert.equal(classificarResposta(204), 'ok');
    assert.equal(classificarResposta(401), 'sem-acesso');
    assert.equal(classificarResposta(403), 'sem-acesso');
    assert.equal(classificarResposta(429), 'limite');
    assert.equal(classificarResposta(500), 'erro-servidor');
    assert.equal(classificarResposta(503), 'erro-servidor');
    // 500 com "429" no corpo não é tratado como limite (sem falso 429).
    assert.equal(classificarResposta(500), 'erro-servidor');
  });

  it('mensagens do ecrã de password', () => {
    assert.match(mensagemGate('password-errada'), /Password errada/);
    assert.match(mensagemGate('link-invalido'), /chave do link/);
    assert.match(mensagemGate('sem-permissao', 'x@y.pt'), /x@y\.pt/);
    assert.match(mensagemGate('inicial'), /Introduza a password/);
  });
});

describe('adminCache — cache local só depois de autenticado', () => {
  it('guarda e lê a lista com hora; limpar apaga', () => {
    const s = storageFalso();
    assert.equal(lerCache(s), null);
    assert.equal(guardarCache([ticket], s), true);
    const c = lerCache(s);
    assert.equal(c?.items.length, 1);
    assert.equal(c?.items[0].title, 'Teste');
    assert.ok((c?.savedAt ?? 0) > 0);
    limparCache(s);
    assert.equal(lerCache(s), null);
    assert.equal(s.mapa.has(CHAVE_CACHE), false);
  });

  it('storage bloqueado ou cheio não rebenta', () => {
    const s = storageFalso({}, true);
    assert.equal(guardarCache([ticket], s), false);
    assert.equal(lerCache(s), null);
  });

  it('mostra a hora da cache quando existe', () => {
    assert.equal(sufixoHoraCache(0), '');
    const txt = sufixoHoraCache(Date.UTC(2026, 11, 28, 15, 30));
    assert.match(txt, /^ às \d{2}:\d{2}$/);
  });

  it('Sair esquece a password E a cache de tickets', () => {
    const s = storageFalso();
    guardarPassword('lucca', [s]);
    guardarCache([ticket], s);
    assert.ok(s.mapa.has(CHAVE_PASSWORD));
    assert.ok(s.mapa.has(CHAVE_CACHE));
    esquecerAcessoLocal([s]);
    assert.equal(s.mapa.has(CHAVE_PASSWORD), false);
    assert.equal(s.mapa.has(CHAVE_CACHE), false);
    assert.equal(lerCache(s), null);
  });
});

describe('AdminPasswordGate — ecrã de password (componente)', () => {
  const render = (props: Partial<React.ComponentProps<typeof AdminPasswordGate>> = {}) => renderToStaticMarkup(React.createElement(AdminPasswordGate, {
    password: '', onChange: () => {}, onSubmit: () => {}, aEntrar: false, tipo: 'inicial', ...props,
  }));

  it('tem campo tipo password e botão Entrar; não tem role=alert no estado inicial', () => {
    const html = render();
    assert.match(html, /<input[^>]*id="ai-admin-password"[^>]*type="password"/);
    assert.match(html, /Área reservada/);
    assert.match(html, />Entrar</);
    assert.equal(html.includes('role="alert"'), false);
  });

  it('password errada mostra alerta com a mensagem certa', () => {
    const html = render({ tipo: 'password-errada' });
    assert.match(html, /role="alert"/);
    assert.match(html, /Password errada\. Tente novamente\./);
  });

  it('conta sem permissão mostra o email; link inválido explica o ?k=', () => {
    assert.match(render({ tipo: 'sem-permissao', email: 'cliente@exemplo.pt' }), /cliente@exemplo\.pt/);
    assert.match(render({ tipo: 'link-invalido' }), /chave do link não foi aceite/);
  });

  it('botão fica desativado enquanto entra ou sem password', () => {
    const sem = render({ password: '' });
    assert.match(sem, /<button[^>]*type="submit"[^>]*disabled/);
    const aEntrar = render({ password: 'lucca', aEntrar: true });
    assert.match(aEntrar, /A entrar…/);
    assert.match(aEntrar, /<button[^>]*type="submit"[^>]*disabled/);
  });

});
