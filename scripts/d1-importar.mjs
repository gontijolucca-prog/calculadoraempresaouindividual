#!/usr/bin/env node
/**
 * F2 — Importação idempotente Firestore (backup E360B1 ou dump fresco) → Cloudflare D1.
 *
 * Uso:
 *   BACKUP_KEY=… CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… \
 *     node scripts/d1-importar.mjs --backup <backup.enc> [--saida <relatorio.json>] [--forcar-bootstrap]
 *   node scripts/d1-importar.mjs --backup <backup.enc> --delta --corte <ISO|ms> [--desde-seq <N>]
 *   node scripts/d1-importar.mjs --dump-fresco …   (gera dump REST com a conta de serviço)
 *   node scripts/d1-importar.mjs --backup <backup.enc> --simular   (só calcula o plano; não escreve)
 *
 * Garantias:
 *  - valida a integridade do backup antes de escrever (`count === documents.length`);
 *    aborta se houver coleções desconhecidas (não importa "o que se conhece" e cala o resto);
 *  - chaves primárias fixas + upsert condicional (excluded.updated_at >= tabela.updated_at;
 *    linhas iguais não contam como alteração; tabelas append-only usam DO NOTHING);
 *  - nunca trunca nem apaga fora de `--delta`. No delta:
 *      · exige `--corte` (instante de congelamento) e aborta se o dump for anterior ao corte;
 *      · NUNCA apaga tabelas append-only (contab_lancamentos, contab_auditoria, contab_fechos,
 *        audit_events, auth_events) nem tabelas sem coluna updated_at;
 *      · só apaga linhas com `updated_at <= exportedAt do dump` (guarda no próprio DELETE) e,
 *        com `--desde-seq N`, nunca linhas de gab_docs com change_log seq > N;
 *  - bootstrap idempotente: UMA linha change_log 'bootstrap' por gabinete, controlada por uma
 *    flag própria em `meta` (`bootstrap:<gid>` = impressão digital das linhas do gabinete),
 *    não por `totalAlteracoes` desta execução (retries/execuções parciais não duplicam nem perdem);
 *  - nunca imprime dados de clientes: só contagens, nomes de tabelas e hashes.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TABELAS, ORDEM_TABELAS, decifrarBackup, construirPlano, validarIntegridadeBackup,
  sqlUpsert, linhasPorLote, paramsDaLinha, jsonEstavel, impressaoDigitalGabinetes,
  planejarReconciliacaoDelta, chavePkLinha,
} from './lib/d1-migracao.mjs';
import { configD1, d1Query, d1LerTudo } from './lib/d1-rest.mjs';

/** --corte: ISO 8601 ou milissegundos; devolve ms ou null se inválido/ausente. */
export function parseCorte(valor) {
  if (valor === null || valor === undefined) return null;
  const s = String(valor).trim();
  if (!s) return null;
  if (/^\d{10,16}$/.test(s)) return Number(s);
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** --desde-seq: inteiro >= 0; null se ausente; NaN se inválido. */
export function parseDesdeSeq(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const s = String(valor).trim();
  if (!/^\d{1,15}$/.test(s)) return Number.NaN;
  return Number(s);
}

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

/**
 * Executa a importação (ou simulação). Devolve o relatório; em erro lança depois
 * de gravar o relatório (se `saida`) com ok:false e o motivo.
 * `cfg` = configuração D1 (configD1) — pode levar fetchImpl/espera para testes.
 */
export async function executarImportacao(opcoes = {}) {
  const {
    payload, cfg = null, delta = false, corte = null, desdeSeq = null,
    simular = false, forcarBootstrap = false, log = () => {}, saida = null, fonte = 'backup',
  } = opcoes;
  const inicio = Date.now();
  const relatorio = {
    formato: 'importacao-d1-v1',
    ok: false,
    modo: delta ? 'delta' : 'importacao',
    fonte,
    geradoEm: new Date().toISOString(),
  };
  const escreverRelatorio = () => {
    if (!saida) return;
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, JSON.stringify(relatorio, null, 2) + '\n');
  };

  try {
    // ── Validações ANTES de qualquer escrita ──
    validarIntegridadeBackup(payload);
    const plano = construirPlano(payload);
    const totalDesconhecidas = Object.values(plano.desconhecidas).reduce((s, n) => s + n, 0);
    relatorio.backup = {
      exportadoEm: payload.exportedAt || null,
      totalDocumentos: payload.count ?? plano.totalDocumentos,
      totalLinhasPlano: plano.totalLinhas,
    };
    relatorio.contagens_plano = plano.contagens;
    relatorio.ignorados = plano.ignorados;
    relatorio.desconhecidas = { total: totalDesconhecidas, nomes: plano.desconhecidas };
    if (totalDesconhecidas > 0) {
      throw new Error(`colecoes_desconhecidas: ${Object.keys(plano.desconhecidas).sort().join(', ')}`);
    }
    const dumpMs = plano.exportedAt || 0;
    if (delta) {
      if (corte === null || corte === undefined || !Number.isFinite(Number(corte))) {
        throw new Error('delta_exige_corte: usar --corte <ISO|ms> (instante do congelamento)');
      }
      if (!dumpMs) throw new Error('delta_sem_exportedAt: backup sem exportedAt');
      if (dumpMs < Number(corte)) {
        throw new Error(`dump_anterior_ao_corte: dump=${new Date(dumpMs).toISOString()} corte=${new Date(Number(corte)).toISOString()}`);
      }
      if (desdeSeq !== null && desdeSeq !== undefined && (!Number.isInteger(desdeSeq) || desdeSeq < 0)) {
        throw new Error('delta_desde_seq_invalido');
      }
    }
    relatorio.delta = delta
      ? { corte: new Date(Number(corte)).toISOString(), desde_seq: desdeSeq ?? null, dump_exportado_em: dumpMs ? new Date(dumpMs).toISOString() : null }
      : null;
    if (plano.ignorados.empresas_shared || plano.ignorados.gabinete_shared || plano.ignorados.convites) {
      log('⚠ há documentos em coleções legadas ignoradas — ver relatório (decisão manual)');
    }
    if (simular) {
      relatorio.ok = true;
      relatorio.simulacao = true;
      relatorio.tabelas = Object.fromEntries(ORDEM_TABELAS.map((t) => [t, { linhas: plano.contagens[t], alteracoes: 0 }]));
      relatorio.total_linhas = plano.totalLinhas;
      relatorio.total_alteracoes = 0;
      relatorio.duracao_ms = Date.now() - inicio;
      log(`Simulação: ${plano.totalLinhas} linhas em ${ORDEM_TABELAS.filter((t) => plano.contagens[t]).length} tabelas (nada escrito).`);
      escreverRelatorio();
      return relatorio;
    }
    if (!cfg) throw new Error('configD1 em falta');

    // ── Upserts por tabela ──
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
      log(`  ${tabela}: ${linhas.length} linha(s), ${alteracoes} alterada(s), ${lotes.length} lote(s)`);
    }

    // ── Reconciliação de apagamentos (só em --delta, com guardas) ──
    const apagados = {};
    let apagadosTotal = 0;
    let hashIdsApagados = null;
    const reconciliacao = {};
    if (delta) {
      const idsApagados = [];
      let alteradosAposSeq = null;
      if (desdeSeq !== null && desdeSeq !== undefined) {
        const logs = await d1LerTudo(
          cfg,
          "SELECT gabinete_id, col, doc_id FROM change_log WHERE seq > ? AND col NOT IN ('bootstrap', 'empresas', 'contabilidade') ORDER BY seq",
          [Number(desdeSeq)],
          { pagina: 1000 },
        );
        alteradosAposSeq = new Set(logs.map((r) => `${r.gabinete_id}\u0001${r.col}\u0001${r.doc_id}`));
      }
      for (const tabela of ORDEM_TABELAS) {
        const meta = TABELAS[tabela];
        const cols = [...new Set(meta.updated ? [...meta.pk, meta.updated] : [...meta.pk])];
        const existentes = await d1LerTudo(cfg, `SELECT ${cols.join(', ')} FROM ${tabela} ORDER BY ${meta.pk.join(', ')}`, [], { pagina: 1000 });
        const esperadas = new Set(plano.tabelas[tabela].map((l) => chavePkLinha(tabela, l)));
        const rec = planejarReconciliacaoDelta(tabela, existentes, esperadas, { dumpMs, alteradosAposSeq });
        let apagadasT = 0;
        if (rec.motivo === 'ok') {
          const where = meta.pk.map((c) => `${c} = ?`).join(' AND ');
          for (const pkVals of rec.apagar) {
            const r = await d1Query(cfg, `DELETE FROM ${tabela} WHERE ${where} AND ${meta.updated} <= ?`, [...pkVals, dumpMs]);
            if (r.changes > 0) {
              apagadasT++;
              idsApagados.push(`${tabela}:${pkVals.map(String).join('\u0001')}`);
            }
          }
        }
        if (apagadasT) apagados[tabela] = apagadasT;
        apagadosTotal += apagadasT;
        reconciliacao[tabela] = {
          motivo: rec.motivo,
          existentes: rec.total,
          apagadas: apagadasT,
          protegidas: rec.protegidas,
          nao_reconciliadas: rec.motivo === 'ok' ? 0 : rec.total,
        };
      }
      if (idsApagados.length) {
        idsApagados.sort();
        hashIdsApagados = crypto.createHash('sha256').update(idsApagados.join('\n')).digest('hex');
      }
    }

    // ── Bootstrap idempotente por gabinete (flag em meta, não depende de totalAlteracoes) ──
    const impressoes = impressaoDigitalGabinetes(plano);
    const gids = Object.keys(impressoes).sort();
    const estadoBootstrap = await d1Query(cfg, "SELECT key, value FROM meta WHERE key LIKE 'bootstrap:%'");
    const anterior = new Map((estadoBootstrap.results || []).map((r) => [String(r.key).slice('bootstrap:'.length), String(r.value)]));
    let bootstrap = 0;
    for (const gid of gids) {
      const fp = impressoes[gid];
      if (!forcarBootstrap && anterior.get(gid) === fp) continue;
      const agora = Date.now();
      // Inserção idempotente também em retry HTTP: não duplica se já existir esta linha exata.
      const ins = await d1Query(
        cfg,
        "INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, 'bootstrap', ?, 'set', ? " +
          "WHERE NOT EXISTS (SELECT 1 FROM change_log WHERE gabinete_id = ? AND col = 'bootstrap' AND doc_id = ? AND updated_at = ?)",
        [gid, gid, agora, gid, gid, agora],
      );
      if (ins.changes > 0) bootstrap++;
      await d1Query(
        cfg,
        'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [`bootstrap:${gid}`, fp],
      );
    }

    // ── meta: última importação (sem dados de clientes) ──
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

    relatorio.ok = true;
    relatorio.tabelas = porTabela;
    relatorio.total_linhas = plano.totalLinhas;
    relatorio.total_alteracoes = totalAlteracoes;
    relatorio.bootstrap_change_log = bootstrap;
    relatorio.bootstrap_gabinetes = gids.length;
    relatorio.apagados = { total: apagadosTotal, por_tabela: apagados, ids_hash: hashIdsApagados };
    if (delta) relatorio.delta_reconciliacao = reconciliacao;
    relatorio.duracao_ms = Date.now() - inicio;
    escreverRelatorio();
    log(`✓ Importação concluída: ${plano.totalLinhas} linhas · ${totalAlteracoes} alterações · ${bootstrap} bootstrap · ${apagadosTotal} apagados · ${relatorio.duracao_ms} ms`);
    if (saida) log(`Relatório: ${saida}`);
    return relatorio;
  } catch (e) {
    relatorio.ok = false;
    relatorio.erro = String(e?.message || e).slice(0, 400);
    relatorio.duracao_ms = Date.now() - inicio;
    escreverRelatorio();
    throw e;
  }
}

// ── CLI ────────────────────────────────────────────────────────────────────
const ehCli = process.argv[1] && /d1-importar\.mjs$/.test(process.argv[1].replace(/\\/g, '/'));
if (ehCli) {
  const argValor = (nome) => {
    const i = process.argv.indexOf(nome);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const temFlag = (nome) => process.argv.includes(nome);
  const delta = temFlag('--delta');
  const simular = temFlag('--simular');
  const dumpFresco = temFlag('--dump-fresco');
  const backupArg = argValor('--backup');
  const saida = argValor('--saida');
  const forcarBootstrap = temFlag('--forcar-bootstrap');
  const corteRaw = argValor('--corte');
  const corte = parseCorte(corteRaw);
  if (corteRaw !== null && corte === null) {
    console.error('✗ --corte inválido (usar ISO 8601 ou milissegundos)');
    process.exit(2);
  }
  const desdeSeq = parseDesdeSeq(argValor('--desde-seq'));
  if (Number.isNaN(desdeSeq)) {
    console.error('✗ --desde-seq inválido (inteiro >= 0)');
    process.exit(2);
  }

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
    console.error('Uso: node scripts/d1-importar.mjs --backup <backup.enc>|--dump-fresco [--delta --corte <ISO|ms> [--desde-seq N]] [--saida <relatorio.json>] [--simular]');
    process.exit(2);
  }
  try {
    const payload = decifrarBackup(fs.readFileSync(ficheiroBackup), process.env.BACKUP_KEY);
    const cfg = simular ? null : configD1();
    await executarImportacao({
      payload, cfg, delta, corte, desdeSeq, simular, forcarBootstrap,
      log: (m) => console.log(m), saida, fonte: dumpFresco ? 'dump_fresco' : 'backup',
    });
  } catch (e) {
    console.error(`✗ Importação falhou: ${String(e?.message || e).slice(0, 400)}`);
    process.exitCode = 1;
  } finally {
    if (temporario) { try { fs.unlinkSync(temporario); } catch { /* já apagado */ } }
  }
}
