#!/usr/bin/env node
/**
 * F2 — Importação idempotente Firestore (backup E360B1 ou dump fresco) → Cloudflare D1.
 *
 * Uso:
 *   BACKUP_KEY=… CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… \
 *     node scripts/d1-importar.mjs --backup <backup.enc> [--delta] [--saida <relatorio.json>]
 *   node scripts/d1-importar.mjs --dump-fresco [--delta] …   (gera dump REST com a conta de serviço)
 *   node scripts/d1-importar.mjs --backup <backup.enc> --simular   (só calcula o plano; não escreve)
 *
 * Garantias:
 *  - chaves primárias fixas + upsert condicional (excluded.updated_at >= tabela.updated_at;
 *    linhas iguais não contam como alteração; tabelas append-only usam DO NOTHING);
 *  - nunca trunca nem apaga fora de `--delta` (reconciliação de apagamentos da janela de congelamento);
 *  - não escreve change_log por documento: no fim, se houve alterações, insere UMA linha
 *    `col='bootstrap'` por gabinete para os clientes saberem que o snapshot mudou;
 *  - nunca imprime dados de clientes: só contagens, nomes de tabelas e hashes.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TABELAS, ORDEM_TABELAS, decifrarBackup, construirPlano,
  sqlUpsert, linhasPorLote, paramsDaLinha, jsonEstavel,
} from './lib/d1-migracao.mjs';
import { configD1, d1Query, d1LerTudo } from './lib/d1-rest.mjs';

function argValor(nome) {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : null;
}
const temFlag = (nome) => process.argv.includes(nome);

const delta = temFlag('--delta');
const simular = temFlag('--simular');
const dumpFresco = temFlag('--dump-fresco');
const backupArg = argValor('--backup');
const saida = argValor('--saida');

let ficheiroBackup = backupArg;
let temporario = null;
if (dumpFresco) {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
    console.error('✗ --dump-fresco precisa de FIREBASE_SERVICE_ACCOUNT_JSON');
    process.exit(2);
  }
  temporario = path.join(os.tmpdir(), `e360-dump-${crypto.randomBytes(6).toString('hex')}.enc`);
  const r = spawnSync(process.execPath, [path.join('scripts', 'backup-firestore.mjs')], {
    env: { ...process.env, BACKUP_OUT: temporario },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
  });
  if (r.status !== 0 || !fs.existsSync(temporario)) {
    console.error(`✗ dump fresco falhou (exit ${r.status}): ${String(r.stderr || r.stdout || '').slice(0, 300)}`);
    process.exit(1);
  }
  ficheiroBackup = temporario;
}
if (!ficheiroBackup) {
  console.error('Uso: node scripts/d1-importar.mjs --backup <backup.enc>|--dump-fresco [--delta] [--saida <relatorio.json>]');
  process.exit(2);
}

const inicio = Date.now();
let relatorio = {
  formato: 'importacao-d1-v1',
  ok: false,
  modo: delta ? 'delta' : 'importacao',
  fonte: dumpFresco ? 'dump_fresco' : 'backup',
  geradoEm: new Date().toISOString(),
};
const escreverRelatorio = () => {
  if (!saida) return;
  fs.mkdirSync(path.dirname(saida), { recursive: true });
  fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2) + '\n');
};

async function mapComConcorrencia(itens, n, fn) {
  let idx = 0;
  const resultados = new Array(itens.length);
  const trabalhadores = Array.from({ length: Math.min(n, itens.length) }, async () => {
    while (idx < itens.length) {
      const i = idx++;
      resultados[i] = await fn(itens[i], i);
    }
  });
  await Promise.all(trabalhadores);
  return resultados;
}

try {
  const payload = decifrarBackup(fs.readFileSync(ficheiroBackup), process.env.BACKUP_KEY);
  const plano = construirPlano(payload);
  relatorio.backup = {
    exportadoEm: payload.exportedAt || null,
    totalDocumentos: payload.count ?? plano.totalDocumentos,
    totalLinhasPlano: plano.totalLinhas,
  };
  relatorio.contagens_plano = plano.contagens;
  relatorio.ignorados = plano.ignorados;
  relatorio.desconhecidas = plano.desconhecidas;

  if (plano.desconhecidas && Object.keys(plano.desconhecidas).length) {
    console.log(`⚠ coleções desconhecidas (não importadas): ${Object.entries(plano.desconhecidas).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }
  if (plano.ignorados.empresas_shared || plano.ignorados.gabinete_shared || plano.ignorados.convites) {
    console.log('⚠ há documentos em coleções legadas ignoradas — ver relatório (decisão manual)');
  }
  if (simular) {
    relatorio.ok = true;
    relatorio.simulacao = true;
    relatorio.tabelas = Object.fromEntries(ORDEM_TABELAS.map((t) => [t, { linhas: plano.contagens[t], alteracoes: 0 }]));
    relatorio.total_linhas = plano.totalLinhas;
    relatorio.total_alteracoes = 0;
    relatorio.duracao_ms = Date.now() - inicio;
    console.log(`Simulação: ${plano.totalLinhas} linhas em ${ORDEM_TABELAS.filter((t) => plano.contagens[t]).length} tabelas (nada escrito).`);
    escreverRelatorio();
    if (temporario) { try { fs.unlinkSync(temporario); } catch { /* já apagado */ } }
    process.exit(0);
  }

  const cfg = configD1();
  const agora = Date.now();
  const porTabela = {};
  let totalAlteracoes = 0;

  for (const tabela of ORDEM_TABELAS) {
    const linhas = plano.tabelas[tabela];
    if (!linhas.length) {
      porTabela[tabela] = { linhas: 0, alteracoes: 0, lotes: 0 };
      continue;
    }
    const loteMax = linhasPorLote(tabela);
    const lotes = [];
    for (let i = 0; i < linhas.length; i += loteMax) lotes.push(linhas.slice(i, i + loteMax));
    const sqlCache = new Map();
    const resultados = await mapComConcorrencia(lotes, 3, async (lote) => {
      const sql = sqlCache.get(lote.length) || sqlUpsert(tabela, lote.length);
      sqlCache.set(lote.length, sql);
      const params = [];
      for (const l of lote) params.push(...paramsDaLinha(tabela, l));
      const r = await d1Query(cfg, sql, params);
      return r.changes;
    });
    const alteracoes = resultados.reduce((s, n) => s + n, 0);
    porTabela[tabela] = { linhas: linhas.length, alteracoes, lotes: lotes.length };
    totalAlteracoes += alteracoes;
    console.log(`  ${tabela}: ${linhas.length} linha(s), ${alteracoes} alterada(s), ${lotes.length} lote(s)`);
  }

  // ── Reconciliação de apagamentos (só em --delta) ──
  const apagados = {};
  let apagadosTotal = 0;
  let hashIdsApagados = null;
  if (delta) {
    const idsApagados = [];
    for (const tabela of ORDEM_TABELAS) {
      const meta = TABELAS[tabela];
      const existentes = await d1LerTudo(cfg, `SELECT ${meta.pk.join(',')} FROM ${tabela} ORDER BY ${meta.pk.join(',')}`, [], { pagina: 1000 });
      const esperadas = new Set(plano.tabelas[tabela].map((l) => meta.pk.map((c) => String(l[c] ?? '\u0000null')).join('\u0001')));
      const sobra = [];
      for (const row of existentes) {
        const chave = meta.pk.map((c) => String(row[c] ?? '\u0000null')).join('\u0001');
        if (!esperadas.has(chave)) sobra.push(meta.pk.map((c) => row[c]));
      }
      for (const pkVals of sobra) {
        const where = meta.pk.map((c) => `${c} = ?`).join(' AND ');
        await d1Query(cfg, `DELETE FROM ${tabela} WHERE ${where}`, pkVals);
        idsApagados.push(`${tabela}:${pkVals.map(String).join('\u0001')}`);
        apagados[tabela] = (apagados[tabela] || 0) + 1;
        apagadosTotal++;
      }
    }
    if (idsApagados.length) {
      idsApagados.sort();
      hashIdsApagados = crypto.createHash('sha256').update(idsApagados.join('\n')).digest('hex');
    }
  }

  // ── change_log bootstrap (uma linha por gabinete, só se houve alterações) ──
  const gids = new Set();
  for (const r of plano.tabelas.gabinetes) gids.add(r.id);
  for (const t of ['gab_docs', 'contab_config', 'empresa_snapshots', 'gab_settings', 'gab_membros']) {
    for (const r of plano.tabelas[t]) if (r.gabinete_id && r.gabinete_id !== 'shared') gids.add(r.gabinete_id);
  }
  let bootstrap = 0;
  if (totalAlteracoes > 0 || apagadosTotal > 0 || temFlag('--forcar-bootstrap')) {
    for (const gid of [...gids].sort()) {
      await d1Query(
        cfg,
        'INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?, ?, ?, ?, ?)',
        [gid, 'bootstrap', gid, 'set', Date.now()],
      );
      bootstrap++;
    }
  }

  // ── meta: última importação (sem dados de clientes) ──
  if (!simular) {
    const estado = jsonEstavel({
      em: new Date().toISOString(),
      modo: delta ? 'delta' : 'importacao',
      linhas: plano.totalLinhas,
      alteracoes: totalAlteracoes,
      bootstrap,
      apagados: apagadosTotal,
    });
    await d1Query(
      cfg,
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ['ultima_importacao', estado],
    );
  }

  relatorio.ok = true;
  relatorio.tabelas = porTabela;
  relatorio.total_linhas = plano.totalLinhas;
  relatorio.total_alteracoes = totalAlteracoes;
  relatorio.bootstrap_change_log = bootstrap;
  relatorio.apagados = { total: apagadosTotal, por_tabela: apagados, ids_hash: hashIdsApagados };
  relatorio.duracao_ms = Date.now() - inicio;
  escreverRelatorio();
  console.log(`✓ Importação concluída: ${plano.totalLinhas} linhas · ${totalAlteracoes} alterações · ${bootstrap} bootstrap · ${apagadosTotal} apagados · ${relatorio.duracao_ms} ms`);
  if (saida) console.log(`Relatório: ${saida}`);
} catch (e) {
  relatorio.ok = false;
  relatorio.erro = String(e?.message || e).slice(0, 400);
  relatorio.duracao_ms = Date.now() - inicio;
  escreverRelatorio();
  console.error(`✗ Importação falhou: ${relatorio.erro}`);
  process.exitCode = 1;
} finally {
  if (temporario) { try { fs.unlinkSync(temporario); } catch { /* já apagado */ } }
}
