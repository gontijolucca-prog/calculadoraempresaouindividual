#!/usr/bin/env node
/**
 * F2 — Verificação da importação: backup E360B1 (origem) vs Cloudflare D1.
 *
 * Uso:
 *   BACKUP_KEY=… CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ACCOUNT_ID=… \
 *     node scripts/d1-verificar.mjs --backup <backup.enc> [--saida <relatorio.json>] [--amostra 20]
 *
 * Compara:
 *  - integridade do backup (`count === documents.length`; truncado → falha);
 *  - contagens por tabela;
 *  - hash SHA-256 determinístico (JSON canónico) de TODAS as linhas de TODAS as
 *    tabelas, lidas da D1 por páginas ordenadas pela chave primária (modo
 *    'completo'; tabelas vazias → 'vazio'), registando o modo por tabela;
 *  - contagens de gab_docs por (gabinete, coluna) + amostra determinística por coluna;
 *  - verificações específicas: gabinetes.members/memberUids/customRoles iguais,
 *    cofre com `cipher` intacto, contab_lancamentos com os mesmos campos,
 *    tabelas employee_* presentes;
 *  - `ok` é false se houver coleções desconhecidas na origem (não se verifica
 *    o que não foi classificado/importado).
 *
 * O relatório só leva números, nomes de tabelas/colunas e hashes — zero PII.
 * Sai com código 1 se algo divergir.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  TABELAS, ORDEM_TABELAS, TAMANHO_AMOSTRA,
  decifrarBackup, construirPlano, validarIntegridadeBackup, hashConjunto, selecionarAmostra,
  agruparPorColuna, jsonEstavel, sha256Hex, resumirMetaGabinete,
} from './lib/d1-migracao.mjs';
import { configD1, d1Query, d1LerTudo } from './lib/d1-rest.mjs';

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
 * Executa a verificação e devolve a evidência (números/hashes, zero PII).
 * Lança em backup inválido/truncado ou erro de rede/API.
 */
export async function executarVerificacao(opcoes = {}) {
  const { payload, cfg, amostraN: amostraRaw = TAMANHO_AMOSTRA, log = () => {} } = opcoes;
  const amostraN = Math.max(1, Number(amostraRaw) || TAMANHO_AMOSTRA);

  const colsSql = (t) => TABELAS[t].cols.join(', ');
  const pkWhere = (t) => TABELAS[t].pk.map((c) => `${c} = ?`).join(' AND ');
  const pkParams = (t, linha) => TABELAS[t].pk.map((c) => linha[c]);
  const lerLinhaD1 = async (t, linha) => {
    const r = await d1Query(cfg, `SELECT ${colsSql(t)} FROM ${t} WHERE ${pkWhere(t)}`, pkParams(t, linha));
    return r.results?.[0] || null;
  };

  const evidencia = {
    formato: 'verificacao-d1-v1',
    geradoEm: new Date().toISOString(),
    ok: false,
    contagens_iguais: true,
    hashes_iguais: true,
    tabelas: {},
    verificacoes: {},
  };

  validarIntegridadeBackup(payload);
  const plano = construirPlano(payload);
  const totalDesconhecidas = Object.values(plano.desconhecidas).reduce((s, n) => s + n, 0);

  evidencia.backup = {
    exportadoEm: payload.exportedAt || null,
    totalDocumentos: payload.count ?? plano.totalDocumentos,
    totalLinhasPlano: plano.totalLinhas,
    amostra: amostraN,
  };
  evidencia.ignorados = plano.ignorados;
  evidencia.desconhecidas = { total: totalDesconhecidas, nomes: plano.desconhecidas };

  let totalD1 = 0;
  let totalEsperado = 0;

  // ── Contagens + hash completo (por páginas) de todas as tabelas ──
  for (const t of ORDEM_TABELAS) {
    const esperadas = plano.tabelas[t];
    const esperado = esperadas.length;
    const contRes = await d1Query(cfg, `SELECT COUNT(*) AS n FROM ${t}`);
    const d1n = Number(contRes.results?.[0]?.n ?? 0);
    totalEsperado += esperado;
    totalD1 += d1n;
    const info = { esperado, d1: d1n, ok: esperado === d1n };
    if (!info.ok) evidencia.contagens_iguais = false;

    if (esperado === 0 && d1n === 0) {
      info.modo = 'vazio';
      info.linhas_lidas = 0;
      info.hash_origem = sha256Hex('');
      info.hash_d1 = sha256Hex('');
      info.hash_ok = true;
    } else {
      // Lê TODAS as linhas por páginas (ordem da PK) e compara o hash do conjunto completo.
      const lidas = await d1LerTudo(cfg, `SELECT ${colsSql(t)} FROM ${t} ORDER BY ${TABELAS[t].pk.join(', ')}`, [], { pagina: 500 });
      const ho = hashConjunto(t, esperadas);
      const hd = hashConjunto(t, lidas);
      info.modo = 'completo';
      info.linhas_lidas = lidas.length;
      info.hash_origem = ho;
      info.hash_d1 = hd;
      info.hash_ok = ho === hd && lidas.length === esperado;
      if (lidas.length !== d1n) {
        evidencia.contagens_iguais = false;
        info.ok = false;
      }
    }
    if (info.hash_ok === false) evidencia.hashes_iguais = false;
    evidencia.tabelas[t] = info;
    const marca = info.ok && info.hash_ok !== false ? '✓' : '✗';
    log(`${marca} ${t}: esperado=${esperado} d1=${d1n} modo=${info.modo}${info.hash_ok === false ? ' HASH DIFERENTE' : ''}`);
  }

  // ── gab_docs: contagens por (gabinete, coluna) + amostra por coleção ──
  const esperadoGc = new Map();
  for (const r of plano.tabelas.gab_docs) {
    const k = `${r.gabinete_id}\u0001${r.col}`;
    esperadoGc.set(k, (esperadoGc.get(k) || 0) + 1);
  }
  const gruposD1 = (await d1Query(cfg, 'SELECT gabinete_id, col, COUNT(*) AS n FROM gab_docs GROUP BY gabinete_id, col')).results || [];
  const d1Gc = new Map();
  for (const r of gruposD1) d1Gc.set(`${r.gabinete_id}\u0001${r.col}`, Number(r.n));
  const chaves = new Set([...esperadoGc.keys(), ...d1Gc.keys()]);
  let diferentesGc = 0;
  const diferentesPorCol = {};
  for (const k of chaves) {
    if (esperadoGc.get(k) !== d1Gc.get(k)) {
      diferentesGc++;
      const col = k.split('\u0001')[1] || '?';
      diferentesPorCol[col] = (diferentesPorCol[col] || 0) + 1;
    }
  }
  const gcOk = diferentesGc === 0;
  if (!gcOk) evidencia.hashes_iguais = false; // divergência de conteúdo conta como falha global
  evidencia.gab_docs_por_coluna = {
    ok: gcOk,
    grupos_origem: esperadoGc.size,
    grupos_d1: d1Gc.size,
    diferentes: diferentesGc,
    diferentes_por_col: diferentesPorCol,
  };
  log(`${gcOk ? '✓' : '✗'} gab_docs por (gabinete, coluna): ${esperadoGc.size} grupos (${diferentesGc} diferentes)`);

  // Amostra por coleção de gab_docs (20 por coluna; todas se a coluna tiver <= 20)
  const porColuna = agruparPorColuna(plano.tabelas.gab_docs);
  const colunasDif = [];
  let amostradosCol = 0;
  for (const [col, linhas] of [...porColuna.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const amostra = selecionarAmostra('gab_docs', linhas, amostraN, 'e360-d1-verificar-v1:col:' + col);
    const lidas = await mapComConcorrencia(amostra, 4, (linha) => lerLinhaD1('gab_docs', linha));
    const encontrados = lidas.filter(Boolean);
    const ho = hashConjunto('gab_docs', amostra);
    const hd = hashConjunto('gab_docs', encontrados);
    amostradosCol += amostra.length;
    if (encontrados.length !== amostra.length || ho !== hd) colunasDif.push(col);
  }
  const amostraColOk = colunasDif.length === 0;
  if (!amostraColOk) evidencia.hashes_iguais = false;
  evidencia.gab_docs_amostra_por_coluna = {
    ok: amostraColOk,
    colunas: porColuna.size,
    amostrados: amostradosCol,
    colunas_diferentes: colunasDif,
  };
  log(`${amostraColOk ? '✓' : '✗'} gab_docs amostra por coleção: ${porColuna.size} colunas, ${amostradosCol} linha(s)${colunasDif.length ? ' — diferentes: ' + colunasDif.join(', ') : ''}`);

  const verificacoes = {};

  // ── gabinetes: members / memberUids / customRoles iguais ──
  {
    const gabRows = await d1LerTudo(cfg, `SELECT ${colsSql('gabinetes')} FROM gabinetes ORDER BY id`, [], { pagina: 500 });
    const memRows = await d1LerTudo(cfg, `SELECT ${colsSql('gab_membros')} FROM gab_membros ORDER BY gabinete_id, uid`, [], { pagina: 1000 });
    const roleRows = await d1LerTudo(cfg, `SELECT ${colsSql('gab_custom_roles')} FROM gab_custom_roles ORDER BY gabinete_id, role_id`, [], { pagina: 500 });
    const memPorGab = new Map();
    for (const m of memRows) {
      if (!memPorGab.has(m.gabinete_id)) memPorGab.set(m.gabinete_id, {});
      memPorGab.get(m.gabinete_id)[m.uid] = { role: String(m.role), addedAt: Number(m.added_at) || 0, email: String(m.email ?? '') };
    }
    const rolesPorGab = new Map();
    for (const r of roleRows) {
      if (!rolesPorGab.has(r.gabinete_id)) rolesPorGab.set(r.gabinete_id, {});
      let perms = [];
      try { perms = JSON.parse(r.permissoes); } catch { perms = []; }
      rolesPorGab.get(r.gabinete_id)[r.role_id] = {
        nome: String(r.nome ?? ''),
        permissoes: Array.isArray(perms) ? perms.map(String) : [],
        createdAt: r.created_at === null || r.created_at === undefined ? null : Number(r.created_at),
        createdBy: r.created_by === null || r.created_by === undefined ? null : String(r.created_by),
      };
    }
    const ordenado = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
    const resumoD1 = new Map();
    for (const g of gabRows) {
      const members = memPorGab.get(g.id) || {};
      resumoD1.set(g.id, {
        ownerUid: String(g.owner_uid ?? ''),
        members: ordenado(members),
        memberUids: Object.keys(members).sort(),
        customRoles: ordenado(rolesPorGab.get(g.id) || {}),
      });
    }
    let iguais = 0;
    let diferentes = 0;
    let emFalta = 0;
    let aMais = 0;
    for (const [gid, orig] of plano.originaisGabinetes) {
      const sOrig = resumirMetaGabinete(orig);
      const d1 = resumoD1.get(gid);
      if (!d1) { emFalta++; continue; }
      if (jsonEstavel(sOrig) === jsonEstavel(d1)) iguais++;
      else diferentes++;
    }
    for (const gid of resumoD1.keys()) if (!plano.originaisGabinetes.has(gid)) aMais++;
    const ok = diferentes === 0 && emFalta === 0 && aMais === 0;
    verificacoes.gabinetes_meta = { ok, total_origem: plano.originaisGabinetes.size, iguais, diferentes, em_falta_na_d1: emFalta, a_mais_na_d1: aMais };
    log(`${ok ? '✓' : '✗'} gabinetes.members/memberUids/customRoles: ${iguais}/${plano.originaisGabinetes.size} iguais`);
  }

  // ── cofre: cipher intacto ──
  {
    const cofre = plano.tabelas.gab_docs.filter((r) => r.col === 'cofre');
    const amostra = selecionarAmostra('gab_docs', cofre, amostraN, 'e360-d1-verificar-v1:cofre');
    let iguais = 0;
    for (const linha of amostra) {
      const d1 = await lerLinhaD1('gab_docs', linha);
      if (!d1) continue;
      let oc = null, dc = null;
      try { oc = JSON.parse(linha.data)?.cipher ?? null; } catch { oc = null; }
      try { dc = JSON.parse(d1.data)?.cipher ?? null; } catch { dc = null; }
      if (jsonEstavel(oc) === jsonEstavel(dc)) iguais++;
    }
    const ok = iguais === amostra.length;
    verificacoes.cofre_cipher = { ok, docs_cofre: cofre.length, amostrados: amostra.length, iguais };
    log(`${ok ? '✓' : '✗'} cofre cipher intacto: ${iguais}/${amostra.length} amostra(s) (${cofre.length} docs)`);
  }

  // ── contab_lancamentos: mesmos campos (id, transactionId, linhas, criadoEm) ──
  {
    const linhas = plano.tabelas.contab_lancamentos;
    const amostra = selecionarAmostra('contab_lancamentos', linhas, amostraN);
    const campos = ['id', 'transactionId', 'linhas', 'criadoEm'];
    let iguais = 0;
    let camposOk = 0;
    for (const linha of amostra) {
      const d1 = await lerLinhaD1('contab_lancamentos', linha);
      let od = null, dd = null;
      try { od = JSON.parse(linha.data); } catch { od = null; }
      try { dd = d1 ? JSON.parse(d1.data) : null; } catch { dd = null; }
      const temCampos = od && dd && campos.every((c) => c in od && c in dd);
      if (temCampos) camposOk++;
      const igual = od && dd && campos.every((c) => jsonEstavel(od[c] ?? null) === jsonEstavel(dd[c] ?? null));
      if (igual) iguais++;
    }
    const ok = iguais === amostra.length && camposOk === amostra.length;
    verificacoes.contab_lancamentos_campos = { ok, docs: linhas.length, amostrados: amostra.length, iguais, campos_ok: camposOk, campos };
    log(`${ok ? '✓' : '✗'} contab_lancamentos campos: ${iguais}/${amostra.length} amostra(s) iguais (${linhas.length} docs)`);
  }

  // ── employee_* presentes (contagens iguais) ──
  {
    const tabs = ['employee_credentials', 'employee_login_indexes', 'employee_profiles'];
    const det = {};
    let ok = true;
    for (const t of tabs) {
      const e = plano.tabelas[t].length;
      const d = evidencia.tabelas[t]?.d1 ?? 0;
      det[t] = { esperado: e, d1: d };
      if (e !== d) ok = false;
    }
    verificacoes.employee_tabelas = { ok, ...det };
    log(`${ok ? '✓' : '✗'} employee_* presentes: ${tabs.map((t) => `${t}=${det[t].d1}`).join(' ')}`);
  }

  const verificacoesOk = Object.values(verificacoes).every((v) => v.ok !== false);
  evidencia.verificacoes = verificacoes;
  evidencia.total_esperado = totalEsperado;
  evidencia.total_d1 = totalD1;
  evidencia.desconhecidas_total = totalDesconhecidas;
  evidencia.contagens_iguais = evidencia.contagens_iguais && totalEsperado === totalD1;
  evidencia.ok = evidencia.contagens_iguais && evidencia.hashes_iguais && verificacoesOk && totalDesconhecidas === 0;
  evidencia.geradoEm = new Date().toISOString();

  if (totalDesconhecidas > 0) log(`✗ coleções desconhecidas na origem: ${totalDesconhecidas} (${Object.keys(plano.desconhecidas).sort().join(', ')})`);
  log(`RESULTADO: ${evidencia.ok ? 'VERIFICAÇÃO PASSOU' : 'VERIFICAÇÃO FALHOU'} · esperado=${totalEsperado} d1=${totalD1} · contagens=${evidencia.contagens_iguais ? 'ok' : 'DIFERENTES'} hashes=${evidencia.hashes_iguais ? 'ok' : 'DIFERENTES'} desconhecidas=${totalDesconhecidas}`);
  return evidencia;
}

// ── CLI ────────────────────────────────────────────────────────────────────
const ehCli = process.argv[1] && /d1-verificar\.mjs$/.test(process.argv[1].replace(/\\/g, '/'));
if (ehCli) {
  const argValor = (nome) => {
    const i = process.argv.indexOf(nome);
    return i >= 0 ? process.argv[i + 1] : null;
  };
  const ficheiro = argValor('--backup');
  const saida = argValor('--saida');
  const amostra = argValor('--amostra');
  if (!ficheiro) {
    console.error('Uso: node scripts/d1-verificar.mjs --backup <backup.enc> [--saida <relatorio.json>] [--amostra 20]');
    process.exit(2);
  }
  const escrever = (evidencia) => {
    if (!saida) return;
    fs.mkdirSync(path.dirname(saida), { recursive: true });
    fs.writeFileSync(saida, JSON.stringify(evidencia, null, 2) + '\n');
  };
  let evidencia = null;
  try {
    const payload = decifrarBackup(fs.readFileSync(ficheiro), process.env.BACKUP_KEY);
    const cfg = configD1();
    evidencia = await executarVerificacao({ payload, cfg, amostraN: Number(amostra) || TAMANHO_AMOSTRA, log: (m) => console.log(m) });
    escrever(evidencia);
    if (saida) console.log(`Evidência (números+hashes): ${saida}`);
    process.exitCode = evidencia.ok ? 0 : 1;
  } catch (e) {
    const falha = {
      formato: 'verificacao-d1-v1',
      geradoEm: new Date().toISOString(),
      ok: false,
      erro: String(e?.message || e).slice(0, 400),
      ...(evidencia || {}),
    };
    falha.ok = false;
    escrever(falha);
    console.error(`✗ Verificação falhou: ${falha.erro}`);
    process.exitCode = 1;
  }
}
