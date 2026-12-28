import { initializeApp } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, enableIndexedDbPersistence, getFirestore, connectFirestoreEmulator, type Firestore } from 'firebase/firestore';
import { initializeAuth, getAuth, connectAuthEmulator, browserLocalPersistence, browserSessionPersistence } from 'firebase/auth';

// ⚠ SECURITY: Move to env vars in production.
// These are Firebase Web API keys (not secrets), but should still be
// restricted to specific domains in Firebase Console.
const firebaseConfig = {
  apiKey: (import.meta as any)?.env?.VITE_FIREBASE_API_KEY || "AIzaSyChJKEBjPKZcRVF4R_n07UoUB9QO0q_EzM",
  authDomain: (import.meta as any)?.env?.VITE_FIREBASE_AUTH_DOMAIN || "estudo360-app.firebaseapp.com",
  projectId: (import.meta as any)?.env?.VITE_FIREBASE_PROJECT_ID || "estudo360-app",
  storageBucket: (import.meta as any)?.env?.VITE_FIREBASE_STORAGE_BUCKET || "estudo360-app.firebasestorage.app",
  messagingSenderId: (import.meta as any)?.env?.VITE_FIREBASE_MESSAGING_SENDER_ID || "297215704391",
  appId: (import.meta as any)?.env?.VITE_FIREBASE_APP_ID || "1:297215704391:web:74168b37a27cc99669a062",
  measurementId: (import.meta as any)?.env?.VITE_FIREBASE_MEASUREMENT_ID || ""
};

const app = initializeApp(firebaseConfig);

// App Check (reCAPTCHA Enterprise) — em modo MONITOR: os tokens passam a ser
// enviados e medidos no Firebase, sem bloquear pedidos. A aplicação da regra
// (enforcement) faz-se no console, depois de ver os números.
// Em dev usa o debug token (impresso na consola) para não partir o localhost.
const APP_CHECK_SITE_KEY =
  (import.meta as any)?.env?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || '6LdcHx0uAAAAACQGBZz98Ma9GPRa5tIZlm7Ic21X';
try {
  if (typeof window !== 'undefined' && APP_CHECK_SITE_KEY) {
    if ((import.meta as any)?.env?.DEV) {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    // Import dinâmico: o pacote app-check só é descarregado quando há chave.
    import('firebase/app-check').then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) => {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
        isTokenAutoRefreshEnabled: true,
      });
    }).catch(() => { /* sem rede/SDK: a app funciona sem App Check */ });
  }
} catch { /* nunca bloquear o arranque por causa do App Check */ }

// Auth preso a browserLocalPersistence (localStorage) — evita o deadlock de
// inicialização multi-aba da persistência por IndexedDB (authStateReady nunca resolve).
let _auth;
try {
  _auth = initializeAuth(app, { persistence: [browserLocalPersistence, browserSessionPersistence] });
} catch {
  _auth = getAuth(app); // HMR/re-init
}
export const auth = _auth;

// Emuladores locais — só em `vite dev` com VITE_FIREBASE_EMULATORS=1 (nunca em builds).
// O curto-circuito por `window` mantém isto seguro em Node (testes) — em runtime
// o Vite dev injeta `import.meta.env` no topo de cada módulo servido.
const EMULADORES_ATIVOS = typeof window !== 'undefined'
  && import.meta.env.DEV
  && import.meta.env.VITE_FIREBASE_EMULATORS === '1';
if (EMULADORES_ATIVOS) {
  try {
    connectAuthEmulator(auth, 'http://127.0.0.1:9199', { disableWarnings: true });
  } catch (e) {
    console.warn('[firebase] falha ao ligar emulador de auth:', e);
  }
}

// ─── Firestore preguiçoso (fase F4 — dual backend) ───────────────────────────
// Auth e App Check ficam sempre ativos. O Firestore só é inicializado quando
// necessário: no arranque, se o gabinete ativo já tem backend `d1` em cache na
// sessão (sessionStorage, escrito por dataClient.lerBackend), NÃO se inicializa
// o SDK do Firestore; o caminho `firestore` (omissão) continua igual ao de hoje.
// `db` é uma ligação viva: fica atribuída quando `garantirFirestore()` corre.
let _db: Firestore | null = null;
export let db: Firestore = undefined as unknown as Firestore;

export function garantirFirestore(): Firestore {
  if (_db) return _db;
  let inst: Firestore;
  try {
    inst = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
    });
  } catch {
    // Já inicializado (HMR) ou ambiente sem IndexedDB
    inst = getFirestore(app);
    try { enableIndexedDbPersistence(inst).catch(() => {}); } catch { /* noop */ }
  }
  _db = inst;
  db = inst;
  if (EMULADORES_ATIVOS) {
    try {
      connectFirestoreEmulator(inst, '127.0.0.1', 8180);
      console.info('[firebase] emuladores locais ligados (auth 9199 / firestore 8180)');
    } catch (e) {
      console.warn('[firebase] falha ao ligar emuladores:', e);
    }
  }
  return inst;
}

/** Lê a decisão de backend em cache para o gabinete ativo (formato do dataClient). */
function backendAtivoEmCacheD1(): boolean {
  try {
    // Em Node (testes) não tocar em localStorage/sessionStorage globais.
    if (typeof window === 'undefined' || typeof localStorage === 'undefined' || typeof sessionStorage === 'undefined') return false;
    const rawGid = localStorage.getItem('estudo360:v1:gabinete:activeId');
    if (!rawGid) return false;
    let gid = '';
    try {
      const env = JSON.parse(rawGid) as { data?: unknown };
      if (typeof env?.data === 'string') gid = env.data;
    } catch { gid = ''; }
    if (!gid) return false;
    const raw = sessionStorage.getItem(`estudo360:v1:backend:${gid}`);
    if (!raw) return false;
    const cache = JSON.parse(raw) as { backend?: unknown };
    return cache?.backend === 'd1';
  } catch {
    return false;
  }
}

if (!backendAtivoEmCacheD1()) {
  try { garantirFirestore(); } catch { /* sem Firestore: o caminho firestore reporta o erro */ }
}

// Helper para UI: estado da ligação live
export function onFirestoreError(cb: (err: unknown) => void) {
  if (typeof window !== 'undefined') {
    window.addEventListener('estudo360:cloud-sync', ((e: CustomEvent) => cb(e.detail)) as EventListener);
    return () => window.removeEventListener('estudo360:cloud-sync', ((e: CustomEvent) => cb(e.detail)) as EventListener);
  }
  return () => {};
}
