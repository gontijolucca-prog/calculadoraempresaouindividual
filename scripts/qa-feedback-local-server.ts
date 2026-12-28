/**
 * Servidor local SÓ PARA QA da página #ai-sugestoes.
 * Serve o build (dist/) e executa as Functions reais (/api/ai-tickets e
 * /api/erros) com D1 falso + Firestore emulator stub local (erros vazios).
 * Não usar em produção.
 *
 * Uso: npm run build && node --import tsx scripts/qa-feedback-local-server.ts
 *      (porta: QA_PORT, default 4178)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeD1 } from '../functions/_ticketsDbFake';
import { garantirTabela, inserirTicketDb } from '../functions/_ticketsDb';
import { PASSWORD_ACESSO } from '../functions/_adminAuth';
import { onRequestGet as ticketsGet, onRequestPatch as ticketsPatch, onRequestDelete as ticketsDelete, onRequestPost as ticketsPost } from '../functions/api/ai-tickets';
import { onRequestGet as errosGet, onRequestPatch as errosPatch } from '../functions/api/erros';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(HERE, '..', 'dist');
const PORT = Number(process.env.QA_PORT || 4178);
const HOST = '127.0.0.1';
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

const db = new FakeD1();
await garantirTabela(db);
const agora = Date.now();
await inserirTicketDb(db, {
  id: 'qa_ticket_1', tipo: 'problema', title: 'Exemplo de problema (QA local)', detail: 'Detalhe do ticket de exemplo para o ecrã de QA.',
  area: 'problema', autor: 'QA local', vista: 'Relatórios', createdAt: agora - 60_000, status: 'novo', anexos: [],
}, true);
await inserirTicketDb(db, {
  id: 'qa_ticket_2', tipo: 'sugestao', title: 'Exemplo de sugestão (QA local)', detail: 'Segundo ticket de exemplo para o ecrã de QA.',
  area: 'Sugestões', autor: 'QA local', vista: 'Mapa RH', createdAt: agora - 120_000, status: 'visto', anexos: [],
}, true);
await inserirTicketDb(db, {
  id: 'qa_ticket_3', tipo: 'sugestao', title: 'Terceiro exemplo (QA local)', detail: '',
  area: 'Sugestões', autor: 'QA local', vista: 'Previsa', createdAt: agora - 180_000, status: 'feito', anexos: [],
}, true);

let env: Record<string, unknown> = {};

async function bodyOf(req: http.IncomingMessage): Promise<Buffer | undefined> {
  if (req.method === 'GET' || req.method === 'HEAD') return undefined;
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks);
}

function send(res: http.ServerResponse, status: number, headers: Record<string, string>, body: Buffer | Uint8Array | string) {
  res.writeHead(status, headers);
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    const pathname = decodeURIComponent(u.pathname);

    // Stub mínimo do emulador Firestore: lista vazia de erros.
    if (req.method === 'GET' && pathname.includes('/databases/(default)/documents/erros')) {
      return send(res, 200, { 'content-type': 'application/json' }, JSON.stringify({ documents: [] }));
    }

    const handlers: Record<string, (ctx: { request: Request; env: Record<string, unknown> }) => Promise<Response>> = {
      '/api/ai-tickets:GET': ticketsGet, '/api/ai-tickets:PATCH': ticketsPatch, '/api/ai-tickets:DELETE': ticketsDelete, '/api/ai-tickets:POST': ticketsPost,
      '/api/erros:GET': errosGet, '/api/erros:PATCH': errosPatch,
    };
    if (pathname.startsWith('/api/')) {
      const h = handlers[`${pathname}:${req.method || 'GET'}`];
      if (!h) return send(res, 405, { 'content-type': 'text/plain; charset=utf-8' }, '');
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) headers.set(k, v.join(', ')); else if (v !== undefined) headers.set(k, v);
      }
      const body = await bodyOf(req);
      const request = new Request(u.toString(), { method: req.method, headers, body: body && body.length ? body : undefined });
      const r = await h({ request, env });
      const out = new Uint8Array(await r.arrayBuffer());
      const outHeaders: Record<string, string> = {};
      r.headers.forEach((v, k) => { outHeaders[k] = v; });
      return send(res, r.status, outHeaders, out);
    }

    // Estático (dist/) com fallback SPA.
    let rel = pathname === '/' ? '/index.html' : pathname;
    let file = path.resolve(DIST, '.' + rel);
    if (!file.startsWith(DIST)) return send(res, 403, { 'content-type': 'text/plain' }, 'proibido');
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
    const data = fs.readFileSync(file);
    return send(res, 200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' }, data);
  } catch (e) {
    return send(res, 500, { 'content-type': 'application/json; charset=utf-8' }, JSON.stringify({ error: String((e as Error)?.message || e).slice(0, 200) }));
  }
});

server.listen(PORT, HOST, () => {
  env = {
    TICKETS_DB: db,
    FIRESTORE_EMULATOR_HOST: `${HOST}:${PORT}`,
    FIREBASE_PROJECT_ID: 'demo-qa-local',
    // Mantém um segredo de ambiente para provar que a password também entra.
    AI_ADMIN_SECRET: 'segredo-env-local-qa',
  };
  console.log(`QA local: http://${HOST}:${PORT}/#ai-sugestoes`);
  console.log(`Password de acesso vem de PASSWORD_ACESSO (comprimento=${PASSWORD_ACESSO.length}); tickets de exemplo: ${db.tickets.size}`);
});
