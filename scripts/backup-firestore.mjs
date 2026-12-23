#!/usr/bin/env node
/**
 * Cópia de segurança do Firestore — dump completo, comprimido e cifrado.
 *
 * - Lê todas as coleções com a conta de serviço (Firestore REST v1).
 * - Guarda o documento cru (`name` + `fields`), para o restauro ser fiel.
 * - GZIP + AES-256-GCM com uma chave que só existe nos segredos.
 * - O ficheiro resultante pode ir para um artefacto do GitHub sem expor dados
 *   (o repositório é público; o conteúdo é ilegível sem a chave).
 *
 * Variáveis:
 *   FIREBASE_SERVICE_ACCOUNT_JSON  JSON (ou base64 do JSON) da conta de serviço
 *   BACKUP_KEY                     frase-chave do backup (>= 32 caracteres)
 *   BACKUP_OUT                     caminho de saída (por omissão ./backup.enc)
 *
 * Uso: node scripts/backup-firestore.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const OUT = process.env.BACKUP_OUT || './firestore-backup.json.gz.enc';
const KEY = String(process.env.BACKUP_KEY || '');
if (KEY.length < 32) {
  console.error('BACKUP_KEY ausente ou curta (mínimo 32 caracteres).');
  process.exit(1);
}

const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
if (!raw) {
  console.error('FIREBASE_SERVICE_ACCOUNT_JSON ausente.');
  process.exit(1);
}
const sa = (() => {
  try { return JSON.parse(raw); } catch {}
  try { return JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch {}
  console.error('FIREBASE_SERVICE_ACCOUNT_JSON não é JSON nem base64 de JSON.');
  process.exit(1);
})();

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
  const assertion = `${header}.${claims}.${signature}`;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!res.ok) throw new Error(`token ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  return data.access_token;
}

async function listCollectionIds(token, parent) {
  const project = sa.project_id;
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;
  const url = `${base}${parent ? `/${parent}` : ''}:listCollectionIds`;
  const ids = [];
  let pageToken = '';
  do {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pageSize: 1000, ...(pageToken ? { pageToken } : {}) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`listCollectionIds ${res.status}: ${(await res.text()).slice(0, 160)}`);
    const data = await res.json();
    for (const id of data.collectionIds || []) ids.push(id);
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return ids;
}

async function listDocuments(token, collectionPath) {
  const project = sa.project_id;
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/${collectionPath}`;
  const docs = [];
  let pageToken = '';
  do {
    const url = new URL(base);
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 404) return docs;
    if (!res.ok) throw new Error(`list ${res.status} em ${collectionPath}: ${(await res.text()).slice(0, 160)}`);
    const data = await res.json();
    for (const doc of data.documents || []) docs.push(doc);
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return docs;
}

/**
 * Só estes documentos podem ter subcoleções no modelo do Estudo 360:
 * gabinetes/{id} (settings), gabinete/{id} (coleções do gabinete),
 * gabinete/{id}/contabilidade/{empresaId} (lançamentos/auditoria/fechos) e
 * empresas/{uid} (chunks legados). Evita listCollectionIds em milhares de
 * documentos folha (audit_events, etc.) que tornava o backup lento.
 */
function podeTerSubcolecoes(docPath) {
  const p = docPath.split('/');
  if (p.length === 2 && ['gabinetes', 'gabinete', 'empresas'].includes(p[0])) return true;
  if (p.length === 4 && p[0] === 'gabinete' && p[2] === 'contabilidade') return true;
  return false;
}

/** Subcoleções conhecidas de `gabinete/{officeId}` (ver src/lib/gabinete.ts,
 *  deck/store.ts, _contabilidade.ts). O documento pai pode não existir no
 *  Firestore (as regras negam a escrita em `gabinete/{officeId}`), por isso as
 *  coleções são lidas diretamente pelo caminho. */
const COLECOES_GABINETE = [
  'actas', 'alertasGeral', 'assuntosGeral', 'clientes', 'cofre', 'colaboradores',
  'contactosGeral', 'conversas', 'documentos', 'envios', 'meta', 'modelos',
  'obrigacoes', 'ocorrencias', 'tarefas', 'tempos', 'propostas', 'contabilidade',
];
const SUBCOL_CONTABILIDADE = ['lancamentos', 'auditoria', 'fechos'];

/** Percorre todas as coleções e subcoleções do projeto. */
async function dump(token) {
  const acc = [];
  const vistos = new Set();
  function adicionar(doc) {
    const name = String(doc?.name || '');
    if (!name || vistos.has(name)) return;
    vistos.add(name);
    acc.push(doc);
  }
  async function descerColecao(collectionPath) {
    const docs = await listDocuments(token, collectionPath);
    for (const doc of docs) {
      adicionar(doc);
      const docPath = String(doc.name || '').split('/documents/')[1];
      if (docPath && podeTerSubcolecoes(docPath)) await descerSubcolecoesDoc(docPath);
    }
  }
  async function descerSubcolecoesDoc(docPath) {
    // Sem esconder erros: se falhar a listagem de subcoleções de um documento
    // que pode tê-las, o backup tem de falhar em vez de sair incompleto.
    const collections = await listCollectionIds(token, docPath);
    for (const col of collections) await descerColecao(`${docPath}/${col}`);
  }
  async function descerEmpresasChunks(officeId) {
    // `empresas/{officeId}/chunks` pode existir sem o documento pai
    // `empresas/{officeId}` (apagado quando a carteira cresce acima do limite).
    for (const doc of await listDocuments(token, `empresas/${officeId}/chunks`)) adicionar(doc);
  }
  async function descerGabinete(gid) {
    for (const col of COLECOES_GABINETE) {
      const base = `gabinete/${gid}/${col}`;
      const docs = await listDocuments(token, base);
      for (const doc of docs) {
        adicionar(doc);
        if (col !== 'contabilidade') continue;
        const docPath = String(doc.name || '').split('/documents/')[1];
        if (!docPath) continue;
        for (const sub of SUBCOL_CONTABILIDADE) {
          for (const s of await listDocuments(token, `${docPath}/${sub}`)) adicionar(s);
        }
      }
    }
  }

  const rootCols = await listCollectionIds(token, '');
  for (const col of rootCols) await descerColecao(col);

  // `gabinete/{officeId}` vive em subcoleções de um documento pai que pode não
  // existir. Descobrir os officeIds pelos documentos existentes (meta dos
  // gabinetes, campos gabineteId/officeId em auditoria/perfis) + 'shared'.
  const gids = new Set(['shared']);
  for (const d of acc) {
    const path = String(d.name || '').split('/documents/')[1] || '';
    const seg = path.split('/');
    if (seg[0] === 'gabinetes' && seg.length === 2) gids.add(seg[1]);
    if (seg[0] === 'gabinete' && seg.length === 2) gids.add(seg[1]);
    if (seg[0] === 'empresas' && seg.length === 2) gids.add(seg[1]);
    const g = d.fields?.gabineteId?.stringValue || d.fields?.officeId?.stringValue;
    if (typeof g === 'string' && g) gids.add(g);
  }
  for (const gid of gids) {
    await descerGabinete(gid);
    await descerEmpresasChunks(gid);
  }
  return acc;
}

function encrypt(text) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(KEY, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('E360B1'), salt, iv, tag, body]);
}

const token = await accessToken();
const docs = await dump(token);
if (!docs.length) {
  console.error('Sem documentos — abortar para não guardar um backup vazio.');
  process.exit(2);
}
const payload = JSON.stringify({ project: sa.project_id, exportedAt: new Date().toISOString(), count: docs.length, documents: docs });
const compressed = (await import('node:zlib')).gzipSync(Buffer.from(payload), { level: 9 });
fs.writeFileSync(OUT, encrypt(compressed));
console.log(`OK ${docs.length} documentos · ${(compressed.length / 1024).toFixed(0)} KB comprimidos · ${OUT}`);
