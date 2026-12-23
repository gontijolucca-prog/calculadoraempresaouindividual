#!/usr/bin/env node
/**
 * Semeia o KV de tickets (Cloudflare KV) a partir de um backup cifrado do
 * Firestore (E360B1: scrypt + AES-256-GCM + gzip). Lê apenas documentos de
 * `ai_suggestions` e nunca imprime o conteúdo dos tickets.
 *
 * Uso: BACKUP_KEY=... node scripts/tickets-kv-seed.mjs <firestore-backup.enc>
 *
 * Para escrever no KV (opcional):
 *   CF_ACCOUNT_ID=... CF_API_TOKEN=... KV_NAMESPACE_ID=... node ...
 * Sem essas variáveis só faz o levantamento (conta tickets no backup).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const KEY = String(process.env.BACKUP_KEY || '');
if (!file) {
  console.error('Uso: node scripts/tickets-kv-seed.mjs <backup.enc>');
  process.exit(2);
}
if (KEY.length < 32) {
  console.error('BACKUP_KEY ausente ou curta.');
  process.exit(2);
}

// ── Decifrar (mesmo formato do ensaio de restauro) ───────────────────────────
const blob = fs.readFileSync(file);
if (blob.length < 60 || !blob.subarray(0, 6).equals(Buffer.from('E360B1'))) {
  console.error('Ficheiro não é um backup E360B1 válido.');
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
const docs = Array.isArray(payload.documents) ? payload.documents : [];

// ── Firestore REST -> objeto simples ─────────────────────────────────────────
function valor(v) {
  if (!v || typeof v !== 'object') return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(valor);
  if ('mapValue' in v) return campos(v.mapValue.fields || {});
  return null;
}
function campos(fields) {
  const o = {};
  for (const [k, v] of Object.entries(fields || {})) o[k] = valor(v);
  return o;
}

const tickets = [];
for (const d of docs) {
  const path = String(d?.name || '').split('/documents/')[1] || '';
  const seg = path.split('/');
  if (seg.length !== 2 || seg[0] !== 'ai_suggestions') continue;
  const id = seg[1];
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) continue;
  const data = campos(d.fields || {});
  const anexos = Array.isArray(data.anexos)
    ? data.anexos.filter((a) => a && typeof a.dataUrl === 'string').slice(0, 3).map((a) => ({
        nome: String(a.nome || 'anexo').slice(0, 120),
        tipo: String(a.tipo || '').slice(0, 60),
        tamanho: Number(a.tamanho) > 0 ? Math.round(Number(a.tamanho)) : a.dataUrl.length,
        dataUrl: a.dataUrl,
      }))
    : [];
  const ticket = {
    id,
    tipo: data.tipo === 'problema' ? 'problema' : 'sugestao',
    title: String(data.title ?? ''),
    detail: String(data.detail ?? ''),
    ...(data.area ? { area: String(data.area).slice(0, 120) } : {}),
    ...(data.autor ? { autor: String(data.autor).slice(0, 180) } : {}),
    ...(typeof data.uid === 'string' && data.uid ? { uid: data.uid.slice(0, 128) } : {}),
    ...(data.vista ? { vista: String(data.vista).slice(0, 60) } : {}),
    createdAt: Number.isFinite(Number(data.createdAt)) ? Number(data.createdAt) : 0,
    status: ['novo', 'visto', 'feito'].includes(data.status) ? data.status : 'novo',
    anexos,
  };
  tickets.push(ticket);
}

console.log(`Backup de ${payload.exportedAt || '?'}: ${docs.length} documentos; tickets em ai_suggestions: ${tickets.length}`);
for (const t of tickets) console.log(`  ${t.id} · ${t.tipo} · ${t.status} · createdAt=${t.createdAt} · anexos=${t.anexos.length}`);

const account = String(process.env.CF_ACCOUNT_ID || '');
const token = String(process.env.CF_API_TOKEN || '');
const ns = String(process.env.KV_NAMESPACE_ID || '');
if (!account || !token || !ns) {
  console.log('Sem CF_ACCOUNT_ID/CF_API_TOKEN/KV_NAMESPACE_ID: apenas levantamento (não escreveu no KV).');
  process.exit(0);
}

const base = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${ns}/values`;
let enviados = 0;
let existiam = 0;
let erros = 0;
for (const t of tickets) {
  const url = `${base}/${encodeURIComponent(`ticket:${t.id}`)}`;
  try {
    let existe = false;
    if (process.env.KV_FORCE !== '1') {
      const g = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      existe = g.status === 200;
    }
    if (existe) {
      existiam += 1;
      console.log(`  ${t.id}: já existe no KV — mantido`);
      continue;
    }
    const p = await fetch(url, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(t),
    });
    const j = await p.json().catch(() => ({}));
    if (!p.ok || j?.success === false) {
      erros += 1;
      console.error(`  ${t.id}: PUT falhou (${p.status}) ${JSON.stringify(j?.errors || '').slice(0, 200)}`);
    } else {
      enviados += 1;
      console.log(`  ${t.id}: escrito no KV (${JSON.stringify(t).length} bytes)`);
    }
  } catch (e) {
    erros += 1;
    console.error(`  ${t.id}: erro ${e?.message || e}`);
  }
}
console.log(`Resumo KV: backup=${tickets.length} enviados=${enviados} ja_existiam=${existiam} erros=${erros}`);
if (erros > 0) process.exit(1);
