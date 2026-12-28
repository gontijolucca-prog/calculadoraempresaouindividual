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
import { configD1, d1Query, d1LerTudo, parseRetryAfter } from './lib/d1-rest.mjs';

/** Objeto JSON válido ou null (nunca inventa {} / [] para conteúdo inválido). */
export function parseObjetoJson(texto) {
  if (typeof texto !== 'string' || !texto) return null;
  try {
    const v = JSON.parse(texto);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

function parseListaJson(texto) {
  if (typeof texto !== 'string' || !texto) return null;
  try {
    const v = JSON.parse(texto);
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** --desde-seq: inteiro >= 0; null se ausente ou inválido (o CLI sai com código 2). */
export function interpretarDesdeSeq(valor) {
  if (valor === null || valor === undefined) return null;
  const s = String(valor).trim();
  if (!/^\d{1,15}$/.test(s)) return null;
  return Number(s);
}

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
  const resumo = { eventos: changeLog.length, documentos: porChave.size, updates: 0, deletes: 0, ignorados: 0, invalidos: 0, por_col: {} };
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
      const validos = [];
      for (const c of ordenados) {
        const list = parseListaJson(c.list_json);
        if (!list) { resumo.invalidos++; continue; } // JSON inválido: nunca gravar lista vazia inventada
        validos.push({ idx: c.idx, list, updated_at: c.updated_at });
      }
      for (const c of validos) {
        addUpdate(`empresas/${gid}/chunks/${c.idx}`, { list: c.list, updatedAt: Number(c.updated_at), chunk: Number(c.idx) }, col);
      }
      if (ordenados.length === 0) {
        addUpdate(`empresas/${gid}`, { list: [], updatedAt: Number(snapshot.updated_at) }, col);
      } else if (ordenados.length === 1 && validos.length === 1) {
        addUpdate(`empresas/${gid}`, { list: validos[0].list, updatedAt: Number(snapshot.updated_at) }, col);
      } else if (ordenados.length > 1) {
        addDelete(`empresas/${gid}`, col);
      } else {
        // 1 chunk mas com JSON inválido: não se grava o doc legado com dados inventados
        resumo.invalidos++;
      }
      continue;
    }
    if (col === 'contabilidade') {
      const estado = await leitor.lerContab(gid, docId);
      const base = `gabinete/${gid}/contabilidade/${docId}`;
      let n = 0;
      if (estado.config) {
        const cfg = parseObjetoJson(estado.config.data);
        if (cfg) { addUpdate(base, cfg, col); n++; } else resumo.invalidos++;
      }
      for (const l of estado.lancamentos || []) {
        const data = parseObjetoJson(l.data);
        if (data) { addUpdate(`${base}/lancamentos/${l.id}`, data, col); n++; } else resumo.invalidos++;
      }
      for (const a of estado.auditoria || []) {
        const data = parseObjetoJson(a.data);
        if (data) { addUpdate(`${base}/auditoria/${a.id}`, data, col); n++; } else resumo.invalidos++;
      }
      for (const f of estado.fechos || []) {
        const data = parseObjetoJson(f.data);
        if (data) { addUpdate(`${base}/fechos/${f.chave}`, data, col); n++; } else resumo.invalidos++;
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
      const data = parseObjetoJson(linha.data);
      if (!data) { resumo.invalidos++; continue; } // JSON inválido: abortar esta escrita, nunca gravar {}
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

export const FIRESTORE_MAX_WRITES_LOTE = 400;
export const FIRESTORE_MAX_BYTES_LOTE = 8_000_000; // margem sob o limite de 10 MiB por commit

/** Divide as escritas em lotes limitados por nº de escritas E por bytes do corpo JSON. */
export function dividirLotesFirestore(escritas, maxWrites = FIRESTORE_MAX_WRITES_LOTE, maxBytes = FIRESTORE_MAX_BYTES_LOTE) {
  const lotes = [];
  let lote = [];
  const baseBytes = Buffer.byteLength('{"writes":[]}', 'utf8');
  let bytes = baseBytes;
  for (const w of escritas) {
    const wBytes = Buffer.byteLength(JSON.stringify(w), 'utf8') + 1; // + vírgula
    // um único write maior que o orçamento vai sozinho (o servidor decide; não se parte um documento)
    if (lote.length && (lote.length >= maxWrites || bytes + wBytes > maxBytes)) {
      lotes.push(lote);
      lote = [];
      bytes = baseBytes;
    }
    lote.push(w);
    bytes += wBytes;
  }
  if (lote.length) lotes.push(lote);
  return lotes;
}

const esperaReal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Envia as escritas para o Firestore REST (lotes limitados por nº e por bytes),
 * com retry em 429/5xx/erro de rede. Em falha a meio, o erro lançado traz
 * `err.enviadas` = quantas escritas já foram confirmadas antes do lote que falhou.
 */
export async function enviarEscritasFirestore(escritas, cfgFirestore, fetchImpl = fetch, opts = {}) {
  const { baseUrl, token, project } = cfgFirestore;
  const url = `${baseUrl}/projects/${encodeURIComponent(project)}/databases/(default)/documents:commit`;
  const maxWrites = opts.maxWrites ?? FIRESTORE_MAX_WRITES_LOTE;
  const maxBytes = opts.maxBytes ?? FIRESTORE_MAX_BYTES_LOTE;
  const maxTentativas = opts.maxTentativas ?? 4;
  const baseMs = opts.esperaBaseMs ?? 500;
  const jitter = opts.jitter ?? 0.25;
  const random = opts.random || Math.random;
  const esperar = opts.espera || esperaReal;
  const lotes = dividirLotesFirestore(escritas, maxWrites, maxBytes);
  let enviadas = 0;
  for (let n = 0; n < lotes.length; n++) {
    const lote = lotes[n];
    const corpo = JSON.stringify({ writes: lote });
    let ultimoErro = '';
    let enviado = false;
    for (let tentativa = 1; tentativa <= maxTentativas; tentativa++) {
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: corpo,
          signal: AbortSignal.timeout(60_000),
        });
      } catch (e) {
        ultimoErro = `rede: ${String(e?.message || e).slice(0, 120)}`;
        if (tentativa === maxTentativas) break;
        const ms = baseMs * 2 ** (tentativa - 1);
        await esperar(ms + Math.floor(random() * ms * jitter));
        continue;
      }
      if (res.ok) { enviado = true; break; }
      const texto = await res.text().catch(() => '');
      if (res.status === 429 || res.status >= 500) {
        ultimoErro = `HTTP ${res.status}: ${texto.slice(0, 160)}`;
        if (tentativa === maxTentativas) break;
        const ra = parseRetryAfter(res.headers?.get?.('Retry-After'));
        let ms = baseMs * 2 ** (tentativa - 1);
        if (ra !== null && ra > 0) ms = Math.min(ra, 30_000);
        await esperar(Math.min(ms + Math.floor(random() * ms * jitter), 30_000));
        continue;
      }
      const err = new Error(`Firestore commit falhou (HTTP ${res.status}) no lote ${n + 1}: ${texto.slice(0, 160)}`);
      err.enviadas = enviadas;
      throw err;
    }
    if (!enviado) {
      const err = new Error(`Firestore commit falhou (${ultimoErro}) no lote ${n + 1}`);
      err.enviadas = enviadas;
      throw err;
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
  const desdeSeq = interpretarDesdeSeq(argValor('--desde-seq'));
  if (desdeSeq === null) {
    console.error('Uso: node scripts/d1-para-firestore.mjs --desde-seq <N> [--apply] [--emulador [host]] [--project id] [--saida <relatorio.json>]');
    process.exit(2);
  }
  const emuladorArg = argValor('--emulador');
  const emulador = temFlag('--emulador') || !!process.env.FIRESTORE_EMULATOR_HOST;
  const apply = temFlag('--apply');
  const resultado = {
    formato: 'rollback-firestore-v1',
    geradoEm: new Date().toISOString(),
    desde_seq: desdeSeq,
    apply,
    ok: false,
    resumo: null,
    enviadas: 0,
  };
  const escrever = () => {
    if (!saida) return;
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, JSON.stringify(resultado, null, 2) + '\n');
  };
  try {
    const cfg = configD1();
    const changeLog = await d1LerTudo(
      cfg,
      'SELECT seq, gabinete_id, col, doc_id, op, updated_at FROM change_log WHERE seq > ? ORDER BY seq',
      [desdeSeq],
      { pagina: 1000 },
    );
    const { escritas, resumo } = await construirEscritasRollback(changeLog, leitorD1(cfg), { project: argValor('--project') || undefined });
    resultado.resumo = resumo;
    console.log(`Rollback desde seq > ${desdeSeq}: ${resumo.eventos} evento(s) · ${resumo.documentos} doc(s) · updates=${resumo.updates} deletes=${resumo.deletes} ignorados=${resumo.ignorados} invalidos=${resumo.invalidos}`);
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
      // Se falhar a meio, o erro traz `enviadas` parciais (gravadas no relatório no finally).
      resultado.enviadas = await enviarEscritasFirestore(escritas, cfgFs);
      console.log(`✓ ${resultado.enviadas} escrita(s) aplicada(s) na Firestore.`);
    } else if (!apply) {
      console.log('Simulação: nada foi escrito. Repetir com --apply para aplicar.');
    }
    resultado.ok = true;
  } catch (e) {
    resultado.ok = false;
    resultado.erro = String(e?.message || e).slice(0, 300);
    if (typeof e?.enviadas === 'number') resultado.enviadas = e.enviadas;
    console.error(`✗ Rollback falhou: ${resultado.erro}`);
    process.exitCode = 1;
  } finally {
    try { escrever(); } catch { /* não esconder o erro original */ }
  }
}
