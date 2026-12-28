import { initializeApp } from 'firebase/app';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, enableIndexedDbPersistence, getFirestore } from 'firebase/firestore';
import { initializeAuth, getAuth, connectAuthEmulator, browserLocalPersistence, browserSessionPersistence } from 'firebase/auth';
import { connectFirestoreEmulator } from 'firebase/firestore';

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
//
// Só arranca depois do login (auth.tsx chama initAppCheck() quando há sessão):
// a landing page pública não precisa de descarregar o reCAPTCHA (~359 KB).
const APP_CHECK_SITE_KEY =
  (import.meta as any)?.env?.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY || '6LdcHx0uAAAAACQGBZz98Ma9GPRa5tIZlm7Ic21X';
let appCheckIniciado = false;
export function initAppCheck(): void {
  if (appCheckIniciado) return;
  appCheckIniciado = true;
  try {
    if (typeof window === 'undefined' || !APP_CHECK_SITE_KEY) { appCheckIniciado = false; return; }
    if ((import.meta as any)?.env?.DEV) {
      (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }
    // Import dinâmico: o pacote app-check só é descarregado quando há sessão.
    import('firebase/app-check').then(({ initializeAppCheck, ReCaptchaEnterpriseProvider }) => {
      initializeAppCheck(app, {
        provider: new ReCaptchaEnterpriseProvider(APP_CHECK_SITE_KEY),
        isTokenAutoRefreshEnabled: true,
      });
    }).catch(() => { appCheckIniciado = false; /* sem rede/SDK: a app funciona sem App Check */ });
  } catch { appCheckIniciado = false; /* nunca bloquear o arranque por causa do App Check */ }
}

// Firestore com cache persistente offline-first (IndexedDB) — torna a app
// "reliable memory": tudo fica guardado localmente e sincroniza live quando há rede.
// MULTI-TAB: o singleTabManager falhava com "Failed to obtain exclusive access
// to the persistence layer" quando havia duas abas abertas (erro real na
// coleção erros, 25/11) e deixava a segunda aba sem Firestore. O multiple-tab
// manager partilha o IndexedDB entre abas e sincroniza-as.
let _db;
try {
  _db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch {
  // Já inicializado (HMR) ou ambiente sem IndexedDB
  _db = getFirestore(app);
  try { enableIndexedDbPersistence(_db).catch(() => {}); } catch {}
}

export const db = _db;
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
    connectFirestoreEmulator(db, '127.0.0.1', 8180);
    connectAuthEmulator(auth, 'http://127.0.0.1:9199', { disableWarnings: true });
    console.info('[firebase] emuladores locais ligados (auth 9199 / firestore 8180)');
  } catch (e) {
    console.warn('[firebase] falha ao ligar emuladores:', e);
  }
}

// Helper para UI: estado da ligação live
export function onFirestoreError(cb: (err: unknown) => void) {
  if (typeof window !== 'undefined') {
    window.addEventListener('estudo360:cloud-sync', ((e: CustomEvent) => cb(e.detail)) as EventListener);
    return () => window.removeEventListener('estudo360:cloud-sync', ((e: CustomEvent) => cb(e.detail)) as EventListener);
  }
  return () => {};
}
