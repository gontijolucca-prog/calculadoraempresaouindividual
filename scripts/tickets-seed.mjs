#!/usr/bin/env node
/**
 * Lê um backup cifrado do Firestore (E360B1: scrypt + AES-256-GCM + gzip),
 * extrai apenas os documentos de `ai_suggestions` e importa-os para o
 * armazenamento de tickets via POST /api/ai-tickets (header x-admin-secret).
 * Nunca imprime o conteúdo dos tickets.
 *
 * Uso: BACKUP_KEY=... node scripts/tickets-seed.mjs <firestore-backup.enc>
 * Para importar: TICKETS_API_URL=https://estudo360.pt/api/ai-tickets
 *                TICKETS_ADMIN_SECRET=... node scripts/tickets-seed.mjs <file>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import zlib from 'node:zlib';

const file = process.argv[2];
const KEY = String(process.env.BACKUP_KEY || '');
if (!file) {
  console.error('Uso: node scripts/tickets-seed.mjs <backup.enc>');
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
  tickets.push({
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
  });
}

console.log(`Backup de ${payload.exportedAt || '?'}: ${docs.length} documentos; tickets em ai_suggestions: ${tickets.length}`);
for (const t of tickets) console.log(`  ${t.id} · ${t.tipo} · ${t.status} · createdAt=${t.createdAt} · anexos=${t.anexos.length}`);

const apiUrl = String(process.env.TICKETS_API_URL || '');
const secret = String(process.env.TICKETS_ADMIN_SECRET || '');
if (!apiUrl || !secret) {
  console.log('Sem TICKETS_API_URL/TICKETS_ADMIN_SECRET: apenas levantamento (não importou).');
  process.exit(0);
}

const res = await fetch(apiUrl, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'x-admin-secret': secret },
  body: JSON.stringify({ tickets }),
});
const j = await res.json().catch(() => ({}));
console.log(`Importação API: HTTP ${res.status} total=${j.total ?? '?'} importados=${j.importados ?? '?'} existentes=${j.existentes ?? '?'} erros=${j.erros ?? '?'}${j.error ? ' error=' + String(j.error).slice(0, 120) : ''}`);
if (!res.ok) process.exit(1);
