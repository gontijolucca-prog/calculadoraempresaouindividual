#!/usr/bin/env node
/**
 * Ensaio formal de restauro do backup diário cifrado do Firestore.
 *
 * - Descarrega/decifra o artefacto (E360B1: scrypt + AES-256-GCM + gzip).
 * - Verifica integridade: formato, projeto, contagem, nomes únicos, coleções.
 * - Restaura TODOS os documentos para uma raiz temporária isolada
 *   (`_ensaio_restauro/{runId}/...`), em lotes atómicos, sem tocar nos dados
 *   reais; relê amostras e compara os campos; apaga tudo no fim.
 * - Com ENSAIO_EMULADOR=1 (ou FIRESTORE_EMULATOR_HOST) usa o emulador local,
 *   sem OAuth nem quota de produção.
 *
 * Requer BACKUP_KEY e, em produção, FIREBASE_SERVICE_ACCOUNT_JSON.
 * Uso: node scripts/ensaio-restauro.mjs <backup.enc>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/ensaio-restauro.mjs <ficheiro.enc>');
  process.exit(2);
}
const KEY = String(process.env.BACKUP_KEY || '');
if (KEY.length < 32) { console.error('BACKUP_KEY ausente ou curta.'); process.exit(2); }
const EMULADOR = process.env.ENSAIO_EMULADOR === '1' || !!process.env.FIRESTORE_EMULATOR_HOST;
const rawSa = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
let sa;
try { sa = JSON.parse(rawSa); } catch { try { sa = JSON.parse(Buffer.from(rawSa, 'base64').toString('utf8')); } catch { /* abaixo */ } }
if (EMULADOR) {
  if (!sa?.project_id) sa = { project_id: 'estudo360-app' };
} else if (!sa?.client_email || !sa?.private_key) {
  console.error('FIREBASE_SERVICE_ACCOUNT_JSON ausente ou inválido.');
  process.exit(2);
}

// ── Decifrar ────────────────────────────────────────────────────────────────
const blob = fs.readFileSync(file);
if (blob.length < 60 || !blob.subarray(0, 6).equals(Buffer.from('E360B1'))) {
  console.error('Ficheiro não é um backup do Estudo360 (cabeçalho inválido).');
  process.exit(1);
}
const salt = blob.subarray(6, 22);
const iv = blob.subarray(22, 34);
const tag = blob.subarray(34, 50);
const body = blob.subarray(50);
const key = crypto.scryptSync(KEY, salt, 32);
const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
decipher.setAuthTag(tag);
const compressed = Buffer.concat([decipher.update(body), decipher.final()]);
const payload = JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));

// ── Integridade do artefacto ────────────────────────────────────────────────
const docs = Array.isArray(payload.documents) ? payload.documents : [];
const problemas = [];
if (typeof payload.project !== 'string' || !payload.project) problemas.push('projeto em falta');
if (payload.project !== sa.project_id) problemas.push(`projeto do backup (${payload.project}) != projeto da conta de serviço (${sa.project_id})`);
if (!Number.isFinite(Date.parse(payload.exportedAt))) problemas.push('exportedAt inválido');
if (payload.count !== docs.length) problemas.push(`count (${payload.count}) != documentos (${docs.length})`);
const nomes = new Set();
const colecoes = {};
let contabilidade = 0;
for (const d of docs) {
  const name = String(d?.name || '');
  const path = name.split('/documents/')[1] || '';
  if (!path || !d.fields || typeof d.fields !== 'object') { problemas.push('documento sem caminho/campos'); break; }
  if (nomes.has(name)) { problemas.push(`documento duplicado: ${path}`); break; }
  nomes.add(name);
  colecoes[path.split('/')[0]] = (colecoes[path.split('/')[0]] || 0) + 1;
  if (path.includes('/contabilidade/')) contabilidade++;
  const segmentos = path.split('/');
  if (segmentos.length % 2 !== 0) { problemas.push(`caminho inválido: ${path}`); break; }
}
console.log(`Backup de ${payload.exportedAt} — ${docs.length} documentos — projeto ${payload.project}`);
console.log(`Coleções: ${Object.entries(colecoes).map(([k, v]) => `${k}=${v}`).join(', ')} · documentos de contabilidade: ${contabilidade}`);
if (problemas.length) {
  console.error('✗ Artefacto inválido: ' + [...new Set(problemas)].slice(0, 5).join('; '));
  process.exit(1);
}
if (!docs.length) {
  console.error('✗ Backup sem documentos: ensaio recusado.');
  process.exit(1);
}
console.log('✓ Artefacto decifrado, gzip/JSON legível e contagem/coleções íntegras.');

// ── OAuth Google (só produção) ──────────────────────────────────────────────
const b64url = (input) => Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  const signature = b64url(signer.sign(String(sa.private_key).replace(/\\n/g, '\n')));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${signature}` }),
  });
  if (!res.ok) throw new Error(`OAuth Google falhou (${res.status})`);
  return (await res.json()).access_token;
}

let token = 'owner';
let BASE = '';
const project = payload.project;
if (EMULADOR) {
  const host = String(process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180').replace(/^https?:\/\//, '').replace(/\/+$/, '');
  BASE = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
  console.log(`Modo emulador local (${host}): restauro integral sem tocar na produção.`);
} else {
  token = await accessToken();
  BASE = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
}
const runId = `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const RAIZ = `_ensaio_restauro/${runId}`;
const escritos = [];

async function commit(writes) {
  const res = await fetch(`${BASE}:commit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  if (!res.ok) throw new Error(`commit ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

function nomeDoc(path) {
  return `projects/${project}/databases/(default)/documents/${RAIZ}/${path}`;
}
function caminhoDoc(doc) {
  return String(doc.name).split('/documents/')[1];
}

let erroEnsaio = null;
let limpezaOk = true;
try {
  // ── Restaurar tudo para a raiz isolada (lotes de 400) ─────────────────────
  for (let i = 0; i < docs.length; i += 400) {
    const chunk = docs.slice(i, i + 400);
    const writes = chunk.map((d) => {
      const path = caminhoDoc(d);
      escritos.push(path);
      return { update: { name: nomeDoc(path), fields: d.fields || {} } };
    });
    await commit(writes);
  }
  console.log(`✓ Restaurados ${escritos.length} documentos para ${RAIZ} (sem tocar nos dados reais).`);

  // ── Reler amostras e comparar campos canonicamente ────────────────────────
  const amostra = [...docs.slice(0, 2), ...docs.slice(-2)];
  for (const d of docs.filter((x) => String(x.name).includes('/contabilidade/')).slice(0, 3)) amostra.push(d);
  const vistas = new Set();
  let amostrasOk = 0;
  for (const d of amostra) {
    const path = caminhoDoc(d);
    if (vistas.has(path)) continue;
    vistas.add(path);
    const res = await fetch(`${BASE}/${RAIZ}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`leitura de verificação falhou (${res.status}) em ${path}`);
    const lido = await res.json();
    const canon = (v) => {
      if (Array.isArray(v)) return v.map(canon);
      if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])]));
      return v;
    };
    const igual = JSON.stringify(canon(lido.fields || {})) === JSON.stringify(canon(d.fields || {}));
    if (!igual) throw new Error(`campos diferentes após restauro: ${path}`);
    amostrasOk++;
  }
  console.log(`✓ ${amostrasOk} amostra(s) relida(s) do Firestore exatamente iguais às do backup.`);
} catch (error) {
  erroEnsaio = error;
  console.error('✗ Ensaio falhou:', error?.message || String(error));
} finally {
  // ── Apagar tudo o que o ensaio escreveu ───────────────────────────────────
  let apagados = 0;
  let falhasLimpeza = 0;
  for (let i = 0; i < escritos.length; i += 400) {
    const chunk = escritos.slice(i, i + 400);
    const writes = chunk.map((path) => ({ delete: nomeDoc(path) }));
    try {
      await commit(writes);
      apagados += chunk.length;
    } catch (e1) {
      try {
        await commit(writes); // uma nova tentativa
        apagados += chunk.length;
      } catch (e2) {
        falhasLimpeza += chunk.length;
        console.error(`✗ falha a limpar lote de ${chunk.length} documentos:`, e2?.message || String(e2));
      }
    }
  }
  // Confirmar que as amostras (primeira, última e contabilidade) já não existem.
  let sobrou = 'vazia';
  const verificacao = [docs[0], docs[docs.length - 1], ...docs.filter((x) => String(x.name).includes('/contabilidade/')).slice(0, 1)]
    .filter(Boolean);
  for (const d of verificacao) {
    const res = await fetch(`${BASE}/${RAIZ}/${caminhoDoc(d)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status !== 404) { sobrou = `HTTP ${res.status} em ${caminhoDoc(d)}`; break; }
  }
  if (falhasLimpeza > 0 || sobrou !== 'vazia') limpezaOk = false;
  console.log(`Limpeza: ${apagados}/${escritos.length} documento(s) temporário(s) apagado(s); raiz de ensaio: ${sobrou}.`);
  if (!limpezaOk) console.error('✗ Limpeza incompleta: há documentos temporários remanescentes.');
}

if (erroEnsaio) {
  console.error('RESULTADO: ensaio de restauro FALHOU.');
  process.exit(1);
}
if (!limpezaOk) {
  console.error('RESULTADO: ensaio de restauro FALHOU na limpeza.');
  process.exit(1);
}
console.log('RESULTADO: ensaio de restauro PASSOU.');
