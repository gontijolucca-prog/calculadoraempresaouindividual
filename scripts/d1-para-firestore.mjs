#!/usr/bin/env node
/**
 * F2 — Rollback excecional: exporta as alterações feitas na D1 depois de `seq_cutover`
 * (linhas de `change_log` com seq > desde) e aplica-as à Firestore via REST.
 *
 * Uso:
 *   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… \
 *   FIREBASE_SERVICE_ACCOUNT_JSON=… \
 *     node scripts/d1-para-firestore.mjs --desde-seq <N> [--apply]
 *
 *   # ensaio local contra o emulador (sem tocar na produção):
 *   node scripts/d1-para-firestore.mjs --desde-seq 0 --emulador 127.0.0.1:8180 --apply
 *
 * Por omissão é uma simulação (mostra só contagens; nada é escrito).
 * Com `--apply` envia commits de 400 escritas para o Firestore (emulador ou produção).
 *
 * Mapeamento:
 *   - colunas de gab_docs (clientes, tarefas, …) → gabinete/{gid}/{col}/{docId} (set/delete)
 *   - 'empresas' → empresas/{gid}/chunks/{idx} + doc legado empresas/{gid} (quando <=1 chunk)
 *   - 'contabilidade' → gabinete/{gid}/contabilidade/{empresa} + lancamentos/auditoria/fechos (upserts)
 *   - 'bootstrap' → ignorado (não é um documento)
 *
 * Limitações conhecidas (documentadas no plano): campos que eram Firestore Timestamp
 * passam a string ISO; em contabilidade não são apagados documentos que já não
 * existam na D1 (restauro); apagar chunks antigos de empresas não é possível sem
 * os listar na Firestore.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { configD1, d1Query, d1LerTudo } from './lib/d1-rest.mjs';

export function toFirestoreValue(valor) {
  if (valor === null || valor === undefined) return { nullValue: null };
  if (typeof valor === 'string') return { stringValue: valor };
  if (typeof valor === 'boolean') return { booleanValue: valor };
  if (typeof valor === 'number') {
    if (!Number.isFinite(valor)) return { nullValue: null };
    return Number.isInteger(valor) ? { integerValue: String(valor) } : { doubleValue: valor };
  }
  if (Array.isArray(valor)) {
    return valor.length ? { arrayValue: { values: valor.map(toFirestoreValue) } } : { arrayValue: {} };
  }
  if (typeof valor === 'object') {
    const entries = Object.entries(valor).filter(([, v]) => v !== undefined);
    if (!entries.length) return { mapValue: {} };
    return { mapValue: { fields: Object.fromEntries(entries.map(([k, v]) => [k, toFirestoreValue(v)])) } };
  }
  return { nullValue: null };
}

export function toFirestoreFields(objeto) {
  return Object.fromEntries(Object.entries(objeto || {}).filter(([, v]) => v !== undefined).map(([k, v]) => [k, toFirestoreValue(v)]));
}

function nomeDoc(project, caminho) {
  return `projects/${project}/databases/(default)/documents/${caminho}`;
}

/**
 * Constrói as escritas de rollback a partir das linhas de change_log e de um
 * leitor da D1 (injetável nos testes):
 *   leitor.lerGabDoc(gid, col, id) → Promise<linha|null>
 *   leitor.lerEmpresa(gid) → Promise<{snapshot, chunks}>
 *   leitor.lerContab(gid, empresa) → Promise<{config, lancamentos, auditoria, fechos}>
 */
export async function construirEscritasRollback(changeLog, leitor, opts = {}) {
  const project = opts.project || 'estudo360-app';
  const porChave = new Map();
  for (const row of changeLog) {
    if (row.col === 'bootstrap') continue;
    porChave.set(`${row.gabinete_id}\u0001${row.col}\u0001${row.doc_id}`, row);
  }
  const escritas = [];
  const resumo = { eventos: changeLog.length, documentos: porChave.size, updates: 0, deletes: 0, ignorados: 0, por_col: {} };
  const addUpdate = (caminho, objeto, col) => {
    escritas.push({ update: { name: nomeDoc(project, caminho), fields: toFirestoreFields(objeto) } });
    resumo.updates++;
    resumo.por_col[col] = (resumo.por_col[col] || 0) + 1;
  };
  const addDelete = (caminho, col) => {
    escritas.push({ delete: nomeDoc(project, caminho) });
    resumo.deletes++;
    resumo.por_col[col] = (resumo.por_col[col] || 0) + 1;
  };

  const ordenadas = [...porChave.values()].sort((a, b) => a.seq - b.seq);
  for (const row of ordenadas) {
    const gid = String(row.gabinete_id);
    const col = String(row.col);
    const docId = String(row.doc_id);
    if (col === 'empresas') {
      const { snapshot, chunks } = await leitor.lerEmpresa(gid);
      if (!snapshot) { resumo.ignorados++; continue; }
      const ordenados = chunks.slice().sort((a, b) => Number(a.idx) - Number(b.idx));
      for (const c of ordenados) {
        let list = [];
        try { list = JSON.parse(c.list_json); } catch { list = []; }
        addUpdate(`empresas/${gid}/chunks/${c.idx}`, { list, updatedAt: Number(c.updated_at), chunk: Number(c.idx) }, col);
      }
      if (ordenados.length <= 1) {
        let list = [];
        if (ordenados.length === 1) { try { list = JSON.parse(ordenados[0].list_json); } catch { list = []; } }
        addUpdate(`empresas/${gid}`, { list, updatedAt: Number(snapshot.updated_at) }, col);
      } else {
        addDelete(`empresas/${gid}`, col);
      }
      continue;
    }
    if (col === 'contabilidade') {
      const estado = await leitor.lerContab(gid, docId);
      const base = `gabinete/${gid}/contabilidade/${docId}`;
      let n = 0;
      if (estado.config) {
        let cfg = {};
        try { cfg = JSON.parse(estado.config.data); } catch { cfg = {}; }
        addUpdate(base, cfg, col); n++;
      }
      for (const l of estado.lancamentos || []) {
        let data = {};
        try { data = JSON.parse(l.data); } catch { data = {}; }
        addUpdate(`${base}/lancamentos/${l.id}`, data, col); n++;
      }
      for (const a of estado.auditoria || []) {
        let data = {};
        try { data = JSON.parse(a.data); } catch { data = {}; }
        addUpdate(`${base}/auditoria/${a.id}`, data, col); n++;
      }
      for (const f of estado.fechos || []) {
        let data = {};
        try { data = JSON.parse(f.data); } catch { data = {}; }
        addUpdate(`${base}/fechos/${f.chave}`, data, col); n++;
      }
      if (!n) resumo.ignorados++;
      continue;
    }
    // Coluna de gab_docs
    const linha = await leitor.lerGabDoc(gid, col, docId);
    const caminho = `gabinete/${gid}/${col}/${docId}`;
    if (row.op === 'delete' || !linha) {
      addDelete(caminho, col);
    } else {
      let data = {};
      try { data = JSON.parse(linha.data); } catch { data = {}; }
      addUpdate(caminho, data, col);
    }
  }
  return { escritas, resumo };
}

/** Cria o leitor D1 real (API REST). */
export function leitorD1(cfg) {
  return {
    async lerGabDoc(gid, col, id) {
      const r = await d1Query(cfg, 'SELECT gabinete_id, col, id, data, updated_at, updated_by FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?', [gid, col, id]);
      return r.results?.[0] || null;
    },
    async lerEmpresa(gid) {
      const s = await d1Query(cfg, 'SELECT gabinete_id, updated_at, chunks, seq FROM empresa_snapshots WHERE gabinete_id = ?', [gid]);
      const chunks = await d1LerTudo(cfg, 'SELECT gabinete_id, idx, list_json, updated_at FROM empresa_chunks WHERE gabinete_id = ? ORDER BY idx', [gid], { pagina: 500 });
      return { snapshot: s.results?.[0] || null, chunks };
    },
    async lerContab(gid, empresa) {
      const cfgQ = await d1Query(cfg, 'SELECT gabinete_id, empresa_id, data, rev, reset, updated_at, updated_by FROM contab_config WHERE gabinete_id = ? AND empresa_id = ?', [gid, empresa]);
      const lanc = await d1LerTudo(cfg, 'SELECT gabinete_id, empresa_id, id, data, criado_em, rev FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ? ORDER BY id', [gid, empresa], { pagina: 1000 });
      const aud = await d1LerTudo(cfg, 'SELECT gabinete_id, empresa_id, id, data, em, rev FROM contab_auditoria WHERE gabinete_id = ? AND empresa_id = ? ORDER BY id', [gid, empresa], { pagina: 1000 });
      const fech = await d1LerTudo(cfg, 'SELECT gabinete_id, empresa_id, chave, data, rev FROM contab_fechos WHERE gabinete_id = ? AND empresa_id = ? ORDER BY chave', [gid, empresa], { pagina: 500 });
      return { config: cfgQ.results?.[0] || null, lancamentos: lanc, auditoria: aud, fechos: fech };
    },
  };
}

/** Envia as escritas para o Firestore REST em lotes de 400. */
export async function enviarEscritasFirestore(escritas, cfgFirestore, fetchImpl = fetch) {
  const { baseUrl, token, project } = cfgFirestore;
  const url = `${baseUrl}/projects/${encodeURIComponent(project)}/databases/(default)/documents:commit`;
  let enviadas = 0;
  for (let i = 0; i < escritas.length; i += 400) {
    const lote = escritas.slice(i, i + 400);
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes: lote }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const texto = await res.text().catch(() => '');
      throw new Error(`Firestore commit falhou (HTTP ${res.status}) no lote ${Math.floor(i / 400) + 1}: ${texto.slice(0, 160)}`);
    }
    enviadas += lote.length;
  }
  return enviadas;
}

// ── CLI ────────────────────────────────────────────────────────────────────
const ehCli = process.argv[1] && /d1-para-firestore\.mjs$/.test(process.argv[1].replace(/\\/g, '/'));
if (ehCli) {
  const argValor = (nome) => {
    const i = process.argv.indexOf(nome);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const temFlag = (nome) => process.argv.includes(nome);
  const saida = argValor('--saida');
  const desdeSeq = Number(argValor('--desde-seq'));
  if (!Number.isInteger(desdeSeq) || desdeSeq < 0) {
    console.error('Uso: node scripts/d1-para-firestore.mjs --desde-seq <N> [--apply] [--emulador [host]] [--project id]');
    process.exit(2);
  }
  try {
    const cfg = configD1();
    const changeLog = await d1LerTudo(
      cfg,
      'SELECT seq, gabinete_id, col, doc_id, op, updated_at FROM change_log WHERE seq > ? ORDER BY seq',
      [desdeSeq],
      { pagina: 1000 },
    );
    const { escritas, resumo } = await construirEscritasRollback(changeLog, leitorD1(cfg), { project: argValor('--project') || undefined });

    const emuladorArg = argValor('--emulador');
    const emulador = temFlag('--emulador') || !!process.env.FIRESTORE_EMULATOR_HOST;
    const apply = temFlag('--apply');
    const resultado = { formato: 'rollback-firestore-v1', geradoEm: new Date().toISOString(), desde_seq: desdeSeq, apply, resumo, enviadas: 0 };
    console.log(`Rollback desde seq > ${desdeSeq}: ${resumo.eventos} evento(s) · ${resumo.documentos} doc(s) · updates=${resumo.updates} deletes=${resumo.deletes} ignorados=${resumo.ignorados}`);
    if (apply && escritas.length) {
      let cfgFs;
      if (emulador) {
        const host = String(emuladorArg && emuladorArg !== '--apply' ? emuladorArg : (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8180')).replace(/^https?:\/\//, '').replace(/\/+$/, '');
        cfgFs = { baseUrl: `http://${host}/v1`, token: 'owner', project: argValor('--project') || 'estudo360-app' };
        console.log(`Modo emulador (${host}) — sem tocar na produção.`);
      } else {
        const raw = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
        let sa;
        try { sa = JSON.parse(raw); } catch { try { sa = JSON.parse(Buffer.from(raw, 'base64').toString('utf8')); } catch { /* abaixo */ } }
        if (!sa?.client_email || !sa?.private_key) throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON ausente ou inválido (ou usar --emulador)');
        const b64url = (input) => Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
        const now = Math.floor(Date.now() / 1000);
        const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
        const claims = b64url(JSON.stringify({
          iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
          aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
        }));
        const signer = crypto.createSign('RSA-SHA256');
        signer.update(`${header}.${claims}`);
        const assertion = `${header}.${claims}.${b64url(signer.sign(String(sa.private_key).replace(/\\n/g, '\n')))}`;
        const tr = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
        });
        if (!tr.ok) throw new Error(`OAuth Google falhou (HTTP ${tr.status})`);
        const token = (await tr.json()).access_token;
        cfgFs = { baseUrl: 'https://firestore.googleapis.com/v1', token, project: argValor('--project') || sa.project_id };
      }
      resultado.enviadas = await enviarEscritasFirestore(escritas, cfgFs);
      console.log(`✓ ${resultado.enviadas} escrita(s) aplicada(s) na Firestore.`);
    } else if (!apply) {
      console.log('Simulação: nada foi escrito. Repetir com --apply para aplicar.');
    }
    if (saida) {
      fs.mkdirSync(path.dirname(saida), { recursive: true });
      fs.writeFileSync(saida, JSON.stringify(resultado, null, 2) + '\n');
    }
  } catch (e) {
    console.error(`✗ Rollback falhou: ${String(e?.message || e).slice(0, 300)}`);
    process.exitCode = 1;
  }
}
