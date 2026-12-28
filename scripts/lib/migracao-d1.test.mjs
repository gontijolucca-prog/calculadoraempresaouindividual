/**
 * Testes da lógica de migração D1 (scripts/lib/d1-migracao.mjs + d1-para-firestore).
 * Fixtures sintéticas (zero dados reais). A parte SQL corre contra SQLite real
 * via node:sqlite quando disponível (Node >= 22.5); em Node 20 esses casos são
 * saltados e ficam cobertos pelo ensaio local/workflow.
 *
 * Correr: node --test scripts/lib/migracao-d1.test.mjs
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  TABELAS, ORDEM_TABELAS, decifrarBackup, construirPlano, sqlUpsert, linhasPorLote,
  paramsDaLinha, hashConjunto, hashLinha, selecionarAmostra, jsonEstavel, fromFirestoreValue,
  resumirMetaGabinete, validarIntegridadeBackup, TABELAS_APPEND_ONLY, TABELAS_BOOTSTRAP,
  impressaoDigitalGabinetes, planejarReconciliacaoDelta, chavePkLinha,
} from './d1-migracao.mjs';
import {
  toFirestoreValue, toFirestoreFields, construirEscritasRollback, enviarEscritasFirestore,
  interpretarDesdeSeq, dividirLotesFirestore, parseObjetoJson, FIRESTORE_MAX_BYTES_LOTE,
} from '../d1-para-firestore.mjs';
import { executarImportacao, parseCorte, parseDesdeSeq } from '../d1-importar.mjs';
import { executarVerificacao } from '../d1-verificar.mjs';
import { parseRetryAfter, sqlIdempotente, validarBaseD1, D1_API_BASE_PADRAO, d1Query, configD1 } from './d1-rest.mjs';

const CHAVE = 'chave-de-teste-0123456789-abcdefghijklmnop';
const PROJ = 'estudo360-app';
const NOME = (p) => `projects/${PROJ}/databases/(default)/documents/${p}`;

// ── Construtores de valores Firestore REST ─────────────────────────────────
const S = (v) => ({ stringValue: v });
const I = (v) => ({ integerValue: String(v) });
const D = (v) => ({ doubleValue: v });
const B = (v) => ({ booleanValue: v });
const T = (v) => ({ timestampValue: v });
const M = (obj) => ({
  mapValue: {
    fields: Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, v === undefined ? { nullValue: null } : v])),
  },
});
const A = (arr) => ({ arrayValue: { values: arr } });
const doc = (caminho, fields, updateTime = '2026-12-20T10:00:00Z') => ({
  name: NOME(caminho),
  fields,
  createTime: updateTime,
  updateTime,
});

function cifrarBackup(payload, chave = CHAVE) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(chave, salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(zlib.gzipSync(Buffer.from(JSON.stringify(payload)))), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from('E360B1'), salt, iv, tag, body]);
}

// ── Fixture sintética ───────────────────────────────────────────────────────
const GAB = 'gab_teste0001';
const GAB2 = 'gab_teste0002';
const EMAIL_TESTE = 'pessoa.segredo@exemplo.invalid';
const NOME_CLIENTE = 'Cliente Secreto Lda';

function documentosFixture() {
  return [
    doc(`gabinetes/${GAB}`, {
      nome: S('Gabinete Teste'),
      nif: S('500000000'),
      ownerUid: S('uid_dono'),
      ownerEmail: S(EMAIL_TESTE),
      createdAt: I(1700000000000),
      updatedAt: I(1710000000000),
      memberUids: A([S('uid_dono'), S('uid_contab'), S('uid_legado')]),
      members: M({
        uid_dono: M({ role: S('admin'), addedAt: I(1700000000000), email: S(EMAIL_TESTE) }),
        uid_contab: M({ role: S('contabilista'), addedAt: I(1700000500000), email: S('contab@exemplo.invalid') }),
        uid_custom: M({ role: S('custom:ro1'), addedAt: I(1700000600000), email: S('custom@exemplo.invalid') }),
      }),
      customRoles: M({
        ro1: M({ nome: S('Só leitura'), permissoes: A([S('ver-contabilidade'), S('gerir-equipa')]), createdAt: I(1700000700000), createdBy: S('uid_dono') }),
      }),
      inviteEmails: A([S('convite@exemplo.invalid')]),
      inviteRoles: M({ 'convite@exemplo.invalid': S('estagiaria') }),
    }),
    doc(`gabinetes/${GAB}/settings/pricing`, { honorarios: I(150), updatedAt: I(1710000001000) }),
    doc(`gabinete/${GAB}/clientes/c1`, {
      nome: S(NOME_CLIENTE), nif: S('123456789'), _updatedAt: I(1710000002000), _uid: S('uid_dono'), deletedAt: I(0),
    }),
    doc(`gabinete/${GAB}/cofre/cf1`, {
      titulo: S('Conta bancária'), cipher: S('ENCRYPTED_BLOB_ABC'), _updatedAt: I(1710000003000), _uid: S('uid_dono'),
    }),
    doc(`gabinete/${GAB}/tarefas/t1`, { titulo: S('Tarefa 1'), _updatedAt: I(1710000004000) }),
    doc(`gabinete/${GAB}/meta/quadroVisiveis`, { ids: A([S('c1')]), _updatedAt: I(1710000005000) }),
    doc(`gabinete/${GAB}/assuntosGeral/a1`, { titulo: S('Legado'), _updatedAt: I(1710000006000) }),
    // Sem _updatedAt nem updatedAt → usa updateTime do documento
    doc(`gabinete/${GAB}/modelos/m1`, { titulo: S('Modelo sem data') }, '2026-12-19T08:30:00Z'),
    // Contabilidade
    doc(`gabinete/${GAB}/contabilidade/emp1`, {
      versao: I(2), empresaId: S('emp1'), exercicio: M({ ano: I(2026) }), atualizadoEm: I(1710000010000), _uid: S('uid_contab'),
    }),
    doc(`gabinete/${GAB}/contabilidade/emp1/lancamentos/l1`, {
      id: S('l1'), transactionId: S('2026-01-15 G F1'), linhas: A([M({ contaId: S('11'), debito: D(100) })]), criadoEm: I(1710000011000),
    }),
    doc(`gabinete/${GAB}/contabilidade/emp1/lancamentos/l2`, {
      id: S('l2'), transactionId: S('2026-01-16 G F2'), linhas: A([]), criadoEm: I(1710000012000),
    }),
    doc(`gabinete/${GAB}/contabilidade/emp1/auditoria/a1`, { em: I(1710000013000), tipo: S('publicar_lancamento') }),
    doc(`gabinete/${GAB}/contabilidade/emp1/fechos/2026-01`, { chave: S('2026-01'), fechadoEm: I(1710000014000), fechadoPor: S('uid_contab') }),
    // Empresas: GAB tem chunks; GAB2 só doc legado (25 empresas → 2 chunks)
    doc(`empresas/${GAB}/chunks/0`, { list: A([M({ nome: S('Empresa A'), nif: S('500000001') })]), updatedAt: I(1710000020000), chunk: I(0) }),
    doc(`empresas/${GAB}/chunks/1`, { list: A([M({ nome: S('Empresa B'), saftXml: S('<xml/>'), nif: S('500000002') })]), updatedAt: I(1710000021000), chunk: I(1) }),
    doc(`empresas/${GAB}`, { list: A([M({ nome: S('Legado ignorado') })]), updatedAt: I(1700000000000) }),
    doc(`empresas/${GAB2}`, {
      list: A(Array.from({ length: 25 }, (_, i) => M({ nome: S(`Empresa ${i}`), nif: S(String(500000100 + i)) }))),
      updatedAt: I(1710000030000),
    }),
    // Raiz
    doc('migrations/uid_dono', { empresasParaGabinete: S(GAB), at: I(1710000040000) }),
    doc('publicPropostas/slug-abc', {
      slug: S('slug-abc'), titulo: S('Proposta'), cards: A([M({ t: S('a') })]), tema: S('claro'),
      escritorio: M({ nome: S('Gabinete Teste') }), expiresAt: T('2027-03-20T10:00:00Z'), updatedAt: I(1710000050000), ownerUid: S('uid_dono'),
    }),
    doc('updates/n1', { text: S('Nota de reunião'), atualizado: B(false), aprovado: B(false), createdAt: I(1710000060000), autor: S('marcador:abc') }),
    doc('pricing/geral', { honorarios: I(100), atualizadoEm: I(1710000070000) }),
    doc('config/geral', { contabilidadeLda: I(120), ivaDeclaracaoMensal: I(30) }),
    doc('auth_events/ev1', { uid: S('uid_dono'), email: S(EMAIL_TESTE), type: S('login'), at: I(1710000080000), verified: B(true), app: S('web') }),
    doc('audit_events/au1', { uid: S('uid_dono'), email: S(EMAIL_TESTE), type: S('login'), detail: S('ok'), empresaId: S('emp1'), ts: I(1710000090000), payload: M({ a: I(1) }) }),
    doc('erros/e1', { msg: S('Erro teste'), stack: S('stack'), url: S('https://estudo360.pt'), ua: S('ua'), build: S('abc'), createdAt: I(1710000100000), resolvido: B(false) }),
    doc('employeeCredentials/cred1', {
      credentialId: S('cred1'), gabineteId: S(GAB), uid: S('uid_tec'), nome: S('Técnico'), email: S('tec@exemplo.invalid'),
      emailHash: S('hash123'), role: S('estagiaria'), status: S('active'), normalUid: S('uid_tec'), createdAt: I(1710000110000), updatedAt: I(1710000111000),
    }),
    doc('employeeLoginIndexes/hash123', { email: S('tec@exemplo.invalid'), credentialIds: A([S('cred1')]), updatedAt: I(1710000112000) }),
    doc('employeeProfiles/uid_tec', {
      credentialId: S('cred1'), gabineteId: S(GAB), nome: S('Técnico'), email: S('tec@exemplo.invalid'), role: S('estagiaria'), status: S('active'),
      createdAt: I(1710000110000), updatedAt: I(1710000111000),
    }),
    // Ignorados / legado
    doc('ai_suggestions/s1', { title: S('ticket antigo') }),
    doc('convites/tok1', { email: S(EMAIL_TESTE) }),
    doc('pendingMemberships/hash123/sub/x1', { a: I(1) }),
    doc('notasPainel/reuniao', { text: S('nota antiga') }),
    doc('_ensaio_restauro/run1/col/doc1', { a: I(1) }),
    doc('gabinete/shared/clientes/s1', { nome: S('shared') }),
    doc('empresas/shared', { list: A([]), updatedAt: I(1) }),
    doc('colecaoDesconhecida/x1', { a: I(1) }),
  ];
}

function payloadFixture() {
  const documents = documentosFixture();
  return { project: PROJ, exportedAt: '2026-12-24T03:10:00Z', count: documents.length, documents };
}

/** Fixture sem coleções desconhecidas (a importação aborta se existirem). */
function payloadImportavel() {
  const documents = documentosFixture().filter((d) => !String(d.name).includes('colecaoDesconhecida'));
  return { project: PROJ, exportedAt: '2026-12-24T03:10:00Z', count: documents.length, documents };
}

function lerMigracoesSql() {
  return ['0001_init.sql', '0002_change_log_updated_at.sql']
    .map((f) => fs.readFileSync(new URL(`../../migrations/${f}`, import.meta.url), 'utf8'))
    .join('\n');
}

// ── 1. Backup E360B1 ────────────────────────────────────────────────────────
describe('backup E360B1', () => {
  it('cifra/decifra em memória e rejeita chave errada', () => {
    const payload = payloadFixture();
    const enc = cifrarBackup(payload);
    const lido = decifrarBackup(enc, CHAVE);
    assert.equal(lido.count, payload.count);
    assert.equal(lido.documents.length, payload.documents.length);
    assert.throws(() => decifrarBackup(enc, 'outra-chave-qualquer-com-mais-de-32-caracteres!!'), /não foi possível decifrar/);
    assert.throws(() => decifrarBackup(Buffer.from('nao e backup'), CHAVE), /demasiado curto/);
    assert.throws(() => decifrarBackup(Buffer.alloc(100, 1), CHAVE), /E360B1/);
    assert.throws(() => decifrarBackup(enc, 'curta'), /BACKUP_KEY/);
  });

  it('fromFirestoreValue converte todos os tipos', () => {
    assert.equal(fromFirestoreValue(S('x')), 'x');
    assert.equal(fromFirestoreValue(I(42)), 42);
    assert.equal(fromFirestoreValue(D(1.5)), 1.5);
    assert.equal(fromFirestoreValue(B(true)), true);
    assert.equal(fromFirestoreValue({ nullValue: null }), null);
    assert.equal(fromFirestoreValue(T('2026-12-24T03:10:00Z')), '2026-12-24T03:10:00Z');
    assert.deepEqual(fromFirestoreValue(A([S('a'), I(2)])), ['a', 2]);
    assert.deepEqual(fromFirestoreValue(M({ k: S('v') })), { k: 'v' });
  });
});

// ── 2. Mapeamento ───────────────────────────────────────────────────────────
describe('construirPlano', () => {
  let plano;
  before(() => {
    plano = construirPlano(decifrarBackup(cifrarBackup(payloadFixture()), CHAVE));
  });

  it('conta documentos por tabela', () => {
    assert.equal(plano.contagens.gabinetes, 1);
    assert.equal(plano.contagens.gab_membros, 4); // 3 memberUids + uid_custom em members
    assert.equal(plano.contagens.gab_custom_roles, 1);
    assert.equal(plano.contagens.gab_settings, 1);
    assert.equal(plano.contagens.gab_docs, 6);
    assert.equal(plano.contagens.contab_config, 1);
    assert.equal(plano.contagens.contab_lancamentos, 2);
    assert.equal(plano.contagens.contab_auditoria, 1);
    assert.equal(plano.contagens.contab_fechos, 1);
    assert.equal(plano.contagens.empresa_chunks, 4); // 2 chunks GAB + 2 chunks derivados de GAB2 (25→20+5)
    assert.equal(plano.contagens.empresa_snapshots, 2);
    assert.equal(plano.contagens.employee_credentials, 1);
    assert.equal(plano.contagens.employee_login_indexes, 1);
    assert.equal(plano.contagens.employee_profiles, 1);
    assert.equal(plano.contagens.public_propostas, 1);
    assert.equal(plano.contagens.notas_reuniao, 1);
    assert.equal(plano.contagens.auth_events, 1);
    assert.equal(plano.contagens.audit_events, 1);
    assert.equal(plano.contagens.erros, 1);
    assert.equal(plano.contagens.migracoes, 1);
    assert.equal(plano.contagens.pricing_legado, 2); // pricing/{id} + config/{id} (honorários legados)
  });

  it('regista ignorados e desconhecidas sem os importar', () => {
    assert.deepEqual(plano.ignorados, {
      _ensaio_restauro: 1,
      ai_suggestions: 1,
      convites: 1,
      empresas_legado_duplicado: 1,
      empresas_shared: 1,
      gabinete_shared: 1,
      notasPainel: 1,
      pendingMemberships: 1,
    });
    assert.deepEqual(plano.desconhecidas, { colecaoDesconhecida: 1 });
    assert.deepEqual(plano.tabelas.pricing_legado.map((r) => r.id).sort(), ['config_geral', 'geral']);
    const totalExplicado = plano.totalLinhas
      + Object.values(plano.ignorados).reduce((s, n) => s + n, 0)
      + Object.values(plano.desconhecidas).reduce((s, n) => s + n, 0);
    // linhas derivadas (membros/cargos/chunks) não vêm 1:1 de docs
    assert.ok(totalExplicado >= plano.totalDocumentos - 2); // gab_membros/cargos/chunks derivados compensam
  });

  it('mapeia gabinetes, membros e cargos como as regras', () => {
    const g = plano.tabelas.gabinetes[0];
    assert.equal(g.id, GAB);
    assert.equal(g.owner_uid, 'uid_dono');
    assert.equal(g.created_at, 1700000000000);
    const extra = JSON.parse(g.extra);
    assert.deepEqual(extra.inviteEmails, ['convite@exemplo.invalid']);
    const membros = Object.fromEntries(plano.tabelas.gab_membros.map((m) => [m.uid, m.role]));
    assert.deepEqual(membros, { uid_dono: 'admin', uid_contab: 'contabilista', uid_legado: 'contabilista', uid_custom: 'custom:ro1' });
    const cargo = plano.tabelas.gab_custom_roles[0];
    assert.equal(cargo.role_id, 'ro1');
    assert.deepEqual(JSON.parse(cargo.permissoes), ['ver-contabilidade', 'gerir-equipa']);
  });

  it('mapeia gab_docs com updated_at determinístico', () => {
    const porId = Object.fromEntries(plano.tabelas.gab_docs.map((r) => [r.id, r]));
    assert.equal(porId.c1.updated_at, 1710000002000);
    assert.equal(porId.c1.updated_by, 'uid_dono');
    assert.equal(porId.m1.updated_at, Date.parse('2026-12-19T08:30:00Z'));
    assert.equal(JSON.parse(porId.cf1.data).cipher, 'ENCRYPTED_BLOB_ABC');
    assert.ok(porId.a1, 'assuntosGeral legado é preservado em gab_docs');
  });

  it('mapeia contabilidade com rev=1 e reset=0', () => {
    const cfg = plano.tabelas.contab_config[0];
    assert.equal(cfg.empresa_id, 'emp1');
    assert.equal(cfg.rev, 1);
    assert.equal(cfg.reset, 0);
    assert.equal(cfg.updated_at, 1710000010000);
    const l = plano.tabelas.contab_lancamentos.find((x) => x.id === 'l1');
    assert.equal(l.criado_em, 1710000011000);
    assert.equal(l.rev, 1);
    assert.deepEqual(plano.tabelas.contab_auditoria[0].em, 1710000013000);
    assert.equal(plano.tabelas.contab_fechos[0].chave, '2026-01');
  });

  it('empresas: usa chunks quando existem e divide doc legado em 20', () => {
    const chunksGab = plano.tabelas.empresa_chunks.filter((c) => c.gabinete_id === GAB).sort((a, b) => a.idx - b.idx);
    assert.equal(chunksGab.length, 2);
    assert.ok(!chunksGab[1].list_json.includes('saftXml'), 'saftXml é removido dos chunks');
    const snapGab = plano.tabelas.empresa_snapshots.find((s) => s.gabinete_id === GAB);
    assert.equal(snapGab.chunks, 2);
    assert.equal(snapGab.updated_at, 1710000021000);
    assert.equal(snapGab.seq, 0);
    const chunksG2 = plano.tabelas.empresa_chunks.filter((c) => c.gabinete_id === GAB2).sort((a, b) => a.idx - b.idx);
    assert.deepEqual(chunksG2.map((c) => [c.idx, JSON.parse(c.list_json).length]), [[0, 20], [1, 5]]);
  });

  it('mapeia coleções raiz', () => {
    const pp = plano.tabelas.public_propostas[0];
    assert.equal(pp.slug, 'slug-abc');
    assert.equal(pp.expires_at, Date.parse('2027-03-20T10:00:00Z'));
    const nota = plano.tabelas.notas_reuniao[0];
    assert.equal(nota.marcador, 'marcador:abc');
    assert.equal(nota.atualizado, 0);
    assert.equal(plano.tabelas.auth_events[0].verified, 1);
    assert.equal(plano.tabelas.audit_events[0].empresa_id, 'emp1');
    assert.deepEqual(JSON.parse(plano.tabelas.audit_events[0].payload), { a: 1 });
    assert.equal(plano.tabelas.employee_credentials[0].email_hash, 'hash123');
    assert.deepEqual(JSON.parse(plano.tabelas.employee_login_indexes[0].credential_ids), ['cred1']);
    assert.equal(plano.tabelas.employee_profiles[0].uid, 'uid_tec');
  });

  it('inventário só tem números (zero PII)', () => {
    const texto = JSON.stringify(plano.inventario);
    for (const proibido of [EMAIL_TESTE, NOME_CLIENTE, GAB, GAB2, 'uid_dono', 'uid_contab', 'ENCRYPTED_BLOB_ABC', 'Cliente Secreto', 'slug-abc', 'emp1', 'c1']) {
      assert.ok(!texto.includes(proibido), `inventário não pode conter ${proibido}`);
    }
    assert.equal(plano.inventario.backup.totalDocumentos, plano.totalDocumentos);
    assert.equal(plano.inventario.gabinete.contabilidade.lancamentos, 2);
    assert.equal(plano.inventario.gabinetesMeta.total, 1);
  });

  it('resumirMetaGabinete é determinístico', () => {
    const dados = fromFirestoreValue;
    const original = {
      ownerUid: 'u1', memberUids: ['b', 'a'],
      members: { a: { role: 'admin', addedAt: 1, email: 'a@x' }, c: { role: 'estagiaria', addedAt: 2 } },
      customRoles: { r1: { nome: 'R', permissoes: ['apagar'] } },
    };
    const s = resumirMetaGabinete(original);
    assert.deepEqual(s.memberUids, ['a', 'b', 'c']);
    assert.deepEqual(s.customRoles.r1.permissoes, ['apagar']);
    assert.equal(dados(T('2026-01-01T00:00:00Z')), '2026-01-01T00:00:00Z');
  });

  it('hashLinha/hashConjunto/selecionarAmostra são determinísticos', () => {
    const linhas = plano.tabelas.gab_docs;
    assert.equal(hashConjunto('gab_docs', linhas), hashConjunto('gab_docs', linhas.slice().reverse()));
    const a1 = selecionarAmostra('gab_docs', linhas, 3).map((l) => l.id).sort();
    const a2 = selecionarAmostra('gab_docs', linhas.slice().reverse(), 3).map((l) => l.id).sort();
    assert.deepEqual(a1, a2);
    assert.equal(a1.length, 3);
    assert.equal(hashLinha('gab_docs', linhas[0]), hashLinha('gab_docs', { ...linhas[0], updated_by: linhas[0].updated_by }));
  });
});

// ── 3. SQL real (SQLite) ────────────────────────────────────────────────────
let DatabaseSync = null;
let sqlDisponivel = false;
try {
  ({ DatabaseSync } = await import('node:sqlite'));
  sqlDisponivel = !!DatabaseSync;
} catch { /* Node 20: sem node:sqlite */ }

const espera = (n) => new Promise((r) => setTimeout(r, n));

describe('schema + upsert SQL', () => {
  it('0001_init.sql + 0002 aplicam e criam todas as tabelas e índices', (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível (Node < 22.5)'); return; }
    const db = new DatabaseSync(':memory:');
    const sql = fs.readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8');
    const sql2 = fs.readFileSync(new URL('../../migrations/0002_change_log_updated_at.sql', import.meta.url), 'utf8');
    db.exec(sql);
    const tabelas = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    for (const nome of [...ORDEM_TABELAS, 'change_log', 'backend_config', 'meta']) {
      assert.ok(tabelas.includes(nome), `falta a tabela ${nome}`);
    }
    const indices = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name);
    for (const idx of ['idx_gab_owner', 'idx_gab_membros_uid', 'idx_gab_docs_col', 'idx_gab_docs_delta', 'idx_change_gab', 'idx_contab_lanc_rev', 'idx_contab_aud_rev', 'idx_empcred_email', 'idx_public_prop_exp', 'idx_notas_marcador', 'idx_auth_events_uid', 'idx_audit_uid', 'idx_audit_ts', 'idx_erros_created']) {
      assert.ok(indices.includes(idx), `falta o índice ${idx}`);
    }
    // 0002: índice change_log(updated_at)
    db.exec(sql2);
    const indices2 = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((r) => r.name);
    assert.ok(indices2.includes('idx_change_log_updated'), 'falta idx_change_log_updated');
    const info = db.prepare("PRAGMA index_info('idx_change_log_updated')").all();
    assert.deepEqual(info.map((c) => c.name), ['updated_at']);
    // idempotente (IF NOT EXISTS)
    db.exec(sql);
    db.exec(sql2);
    db.close();
  });

  it('importa tudo, 2.ª execução = 0 alterações, mantém rev/append-only', (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const db = new DatabaseSync(':memory:');
    db.exec(fs.readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8'));
    const plano = construirPlano(decifrarBackup(cifrarBackup(payloadFixture()), CHAVE));

    const aplicar = () => {
      let alteracoes = 0;
      for (const tabela of ORDEM_TABELAS) {
        const linhas = plano.tabelas[tabela];
        const loteMax = linhasPorLote(tabela);
        for (let i = 0; i < linhas.length; i += loteMax) {
          const lote = linhas.slice(i, i + loteMax);
          const sql = sqlUpsert(tabela, lote.length);
          const params = [];
          for (const l of lote) params.push(...paramsDaLinha(tabela, l));
          const r = db.prepare(sql).run(...params);
          alteracoes += Number(r.changes) || 0;
        }
      }
      return alteracoes;
    };

    const primeira = aplicar();
    assert.equal(primeira, plano.totalLinhas, '1.ª execução insere todas as linhas');
    for (const tabela of ORDEM_TABELAS) {
      const { n } = db.prepare(`SELECT COUNT(*) AS n FROM ${tabela}`).get();
      assert.equal(Number(n), plano.contagens[tabela], `contagem D1 de ${tabela}`);
    }
    // Hashes originais == lidos da D1
    for (const tabela of ORDEM_TABELAS) {
      const meta = TABELAS[tabela];
      const lidas = db.prepare(`SELECT ${meta.cols.join(',')} FROM ${tabela}`).all().map((r) => ({ ...r }));
      assert.equal(hashConjunto(tabela, lidas), hashConjunto(tabela, plano.tabelas[tabela]), `hash de ${tabela}`);
    }

    const segunda = aplicar();
    assert.equal(segunda, 0, '2.ª execução não altera nada (idempotente)');
    const totalDocs = db.prepare('SELECT COUNT(*) AS n FROM gab_docs').get().n;
    assert.equal(Number(totalDocs), plano.contagens.gab_docs, 'sem duplicados');

    // rev/append-only: simular escritas na D1 antes de reimportar
    db.prepare('UPDATE contab_config SET rev = 5 WHERE gabinete_id = ? AND empresa_id = ?').run(GAB, 'emp1');
    db.prepare('UPDATE contab_lancamentos SET data = ? WHERE gabinete_id = ? AND empresa_id = ? AND id = ?').run('{"adulterado":true}', GAB, 'emp1', 'l1');
    const terceira = aplicar();
    assert.equal(terceira, 0, 'reimportação não mexe em rev nem em lançamentos existentes');
    assert.equal(db.prepare('SELECT rev FROM contab_config WHERE empresa_id = ?').get('emp1').rev, 5);
    assert.equal(JSON.parse(db.prepare("SELECT data FROM contab_lancamentos WHERE id = 'l1'").get().data).adulterado, true);

    // upsert condicional por updated_at
    const docOrig = plano.tabelas.gab_docs.find((r) => r.id === 'c1');
    const maisAntigo = { ...docOrig, data: JSON.stringify({ nome: 'antigo' }), updated_at: docOrig.updated_at - 1 };
    const r1 = db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', maisAntigo));
    assert.equal(Number(r1.changes), 0, 'linha mais antiga não sobrepõe');
    const maisNovo = { ...docOrig, data: JSON.stringify({ nome: 'novo' }), updated_at: docOrig.updated_at + 1 };
    const r2 = db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', maisNovo));
    assert.equal(Number(r2.changes), 1, 'linha mais recente atualiza');
    assert.equal(JSON.parse(db.prepare("SELECT data FROM gab_docs WHERE id = 'c1'").get().data).nome, 'novo');
    db.close();
  });

  it('change_log condicional (changes() > 0) só regista quando o upsert/delete alterou', (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const db = new DatabaseSync(':memory:');
    db.exec(fs.readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8'));
    const upsertSql = sqlUpsert('gab_docs', 1);
    const inserirLog = (op, ts) => Number(db.prepare(`INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, ?, ?, '${op}', ? WHERE changes() > 0`).run('g', 'tarefas', 'x', ts).changes);
    const linha = { gabinete_id: 'g', col: 'tarefas', id: 'x', data: '{"a":1}', updated_at: 100, updated_by: 'u' };
    // 1.ª: insere → changes=1 → log entra
    assert.equal(Number(db.prepare(upsertSql).run(...paramsDaLinha('gab_docs', linha)).changes), 1);
    assert.equal(inserirLog('set', 100), 1);
    // igual → changes=0 → log não entra
    assert.equal(Number(db.prepare(upsertSql).run(...paramsDaLinha('gab_docs', linha)).changes), 0);
    assert.equal(inserirLog('set', 100), 0);
    // antiquada → changes=0 → log não entra
    assert.equal(Number(db.prepare(upsertSql).run(...paramsDaLinha('gab_docs', { ...linha, data: '{"a":9}', updated_at: 50 })).changes), 0);
    assert.equal(inserirLog('set', 50), 0);
    // mais recente → changes=1 → log entra
    assert.equal(Number(db.prepare(upsertSql).run(...paramsDaLinha('gab_docs', { ...linha, data: '{"a":2}', updated_at: 200 })).changes), 1);
    assert.equal(inserirLog('set', 200), 1);
    // delete existente → changes=1 → log entra; repetido → changes=0 → não entra
    const del = 'DELETE FROM gab_docs WHERE gabinete_id = ? AND col = ? AND id = ?';
    assert.equal(Number(db.prepare(del).run('g', 'tarefas', 'x').changes), 1);
    assert.equal(inserirLog('delete', 300), 1);
    db.prepare(upsertSql).run(...paramsDaLinha('gab_docs', { ...linha, updated_at: 400 }));
    db.prepare(del).run('g', 'tarefas', 'x');
    assert.equal(inserirLog('delete', 500), 1);
    assert.equal(Number(db.prepare(del).run('g', 'tarefas', 'x').changes), 0);
    assert.equal(inserirLog('delete', 600), 0);
    const logs = db.prepare('SELECT op, seq FROM change_log ORDER BY seq').all();
    assert.deepEqual(logs.map((l) => l.op), ['set', 'set', 'delete', 'delete']);
    db.close();
  });

  it('linhas iguais com mesmo updated_at não contam alteração; diferentes contam', (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const db = new DatabaseSync(':memory:');
    db.exec(fs.readFileSync(new URL('../../migrations/0001_init.sql', import.meta.url), 'utf8'));
    const linha = { gabinete_id: 'g', col: 'tarefas', id: 'x', data: '{"a":1}', updated_at: 100, updated_by: null };
    assert.equal(Number(db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', linha)).changes), 1);
    assert.equal(Number(db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', linha)).changes), 0);
    assert.equal(Number(db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', { ...linha, data: '{"a":2}' })).changes), 1);
    assert.equal(Number(db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', { ...linha, data: '{"a":2}', updated_at: 200 })).changes), 1);
    assert.equal(Number(db.prepare(sqlUpsert('gab_docs', 1)).run(...paramsDaLinha('gab_docs', { ...linha, data: '{"a":2}', updated_at: 200 })).changes), 0);
    // tabela sem updated_at (gab_membros) idempotente
    const m = { gabinete_id: 'g', uid: 'u', role: 'admin', email: '', added_at: 0 };
    assert.equal(Number(db.prepare(sqlUpsert('gab_membros', 1)).run(...paramsDaLinha('gab_membros', m)).changes), 1);
    assert.equal(Number(db.prepare(sqlUpsert('gab_membros', 1)).run(...paramsDaLinha('gab_membros', m)).changes), 0);
    assert.equal(Number(db.prepare(sqlUpsert('gab_membros', 1)).run(...paramsDaLinha('gab_membros', { ...m, role: 'estagiaria' })).changes), 1);
    db.close();
  });
});

// ── 4. Rollback ─────────────────────────────────────────────────────────────
describe('rollback D1 → Firestore', () => {
  const changeLog = [
    { seq: 1, gabinete_id: GAB, col: 'tarefas', doc_id: 't1', op: 'set', updated_at: 1 },
    { seq: 2, gabinete_id: GAB, col: 'clientes', doc_id: 'c1', op: 'delete', updated_at: 2 },
    { seq: 3, gabinete_id: GAB, col: 'contabilidade', doc_id: 'emp1', op: 'set', updated_at: 3 },
    { seq: 4, gabinete_id: GAB, col: 'empresas', doc_id: GAB, op: 'set', updated_at: 4 },
    { seq: 5, gabinete_id: GAB, col: 'bootstrap', doc_id: GAB, op: 'set', updated_at: 5 },
  ];
  const leitor = {
    async lerGabDoc(gid, col, id) {
      if (col === 'tarefas' && id === 't1') return { data: JSON.stringify({ titulo: 'Tarefa 1', _updatedAt: 123, n: 2.5, ok: true, nada: null }) };
      return null;
    },
    async lerEmpresa() {
      return { snapshot: { updated_at: 999 }, chunks: [{ idx: 0, list_json: JSON.stringify([{ nome: 'E1' }]), updated_at: 999 }] };
    },
    async lerContab() {
      return {
        config: { data: JSON.stringify({ empresaId: 'emp1', versao: 2 }) },
        lancamentos: [{ id: 'l1', data: JSON.stringify({ id: 'l1', linhas: [{ d: 1 }] }) }],
        auditoria: [{ id: 'a1', data: JSON.stringify({ tipo: 'x' }) }],
        fechos: [{ chave: '2026-01', data: JSON.stringify({ fechadoEm: 1 }) }],
      };
    },
  };

  it('toFirestoreValue converte tipos', () => {
    assert.deepEqual(toFirestoreValue('x'), { stringValue: 'x' });
    assert.deepEqual(toFirestoreValue(3), { integerValue: '3' });
    assert.deepEqual(toFirestoreValue(2.5), { doubleValue: 2.5 });
    assert.deepEqual(toFirestoreValue(true), { booleanValue: true });
    assert.deepEqual(toFirestoreValue(null), { nullValue: null });
    assert.deepEqual(toFirestoreValue([]), { arrayValue: {} });
    assert.deepEqual(toFirestoreValue([1]), { arrayValue: { values: [{ integerValue: '1' }] } });
    assert.deepEqual(toFirestoreValue({ a: 'b' }), { mapValue: { fields: { a: { stringValue: 'b' } } } });
    assert.deepEqual(toFirestoreFields({ a: 1, b: undefined }), { a: { integerValue: '1' } });
  });

  it('constrói escritas de set/delete/contabilidade/empresas e ignora bootstrap', async () => {
    const { escritas, resumo } = await construirEscritasRollback(changeLog, leitor, { project: PROJ });
    assert.equal(resumo.ignorados, 0);
    assert.equal(resumo.por_col.bootstrap, undefined);
    const nomes = escritas.map((e) => (e.update ? ['update', e.update.name.split('/documents/')[1]] : ['delete', e.delete.split('/documents/')[1]]));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `gabinete/${GAB}/tarefas/t1`));
    assert.ok(nomes.some(([op, p]) => op === 'delete' && p === `gabinete/${GAB}/clientes/c1`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `gabinete/${GAB}/contabilidade/emp1`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `gabinete/${GAB}/contabilidade/emp1/lancamentos/l1`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `gabinete/${GAB}/contabilidade/emp1/auditoria/a1`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `gabinete/${GAB}/contabilidade/emp1/fechos/2026-01`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `empresas/${GAB}/chunks/0`));
    assert.ok(nomes.some(([op, p]) => op === 'update' && p === `empresas/${GAB}`));
    const tarefa = escritas.find((e) => e.update?.name.endsWith('/tarefas/t1')).update;
    assert.deepEqual(tarefa.fields._updatedAt, { integerValue: '123' });
    assert.deepEqual(tarefa.fields.n, { doubleValue: 2.5 });
    assert.deepEqual(tarefa.fields.ok, { booleanValue: true });
    assert.deepEqual(tarefa.fields.nada, { nullValue: null });
  });

  it('último evento por documento ganha (set seguido de delete → delete)', async () => {
    const log = [
      { seq: 1, gabinete_id: GAB, col: 'tarefas', doc_id: 't1', op: 'set', updated_at: 1 },
      { seq: 2, gabinete_id: GAB, col: 'tarefas', doc_id: 't1', op: 'delete', updated_at: 2 },
    ];
    const { escritas, resumo } = await construirEscritasRollback(log, leitor, { project: PROJ });
    assert.equal(resumo.deletes, 1);
    assert.equal(resumo.updates, 0);
    assert.ok(escritas[0].delete.endsWith(`/gabinete/${GAB}/tarefas/t1`));
  });

  it('envia commits em lotes de 400 para o endpoint do emulador', async () => {
    const chamadas = [];
    const fetchFalso = async (url, init) => {
      chamadas.push({ url, corpo: JSON.parse(init.body), auth: init.headers.Authorization });
      return new Response('{}', { status: 200 });
    };
    const escritas = Array.from({ length: 405 }, (_, i) => ({ delete: `projects/${PROJ}/databases/(default)/documents/gabinete/g/clientes/c${i}` }));
    const n = await enviarEscritasFirestore(escritas, { baseUrl: 'http://127.0.0.1:8180/v1', token: 'owner', project: PROJ }, fetchFalso);
    assert.equal(n, 405);
    assert.equal(chamadas.length, 2);
    assert.equal(chamadas[0].corpo.writes.length, 400);
    assert.equal(chamadas[1].corpo.writes.length, 5);
    assert.equal(chamadas[0].url, `http://127.0.0.1:8180/v1/projects/${PROJ}/databases/(default)/documents:commit`);
    assert.equal(chamadas[0].auth, 'Bearer owner');
    // erro HTTP propaga
    await assert.rejects(
      () => enviarEscritasFirestore(escritas.slice(0, 1), { baseUrl: 'http://x/v1', token: 't', project: PROJ }, async () => new Response('erro', { status: 403 })),
      /Firestore commit falhou \(HTTP 403\)/,
    );
  });
});

// ── 5. Cliente D1 REST (retry/erros) ────────────────────────────────────────
describe('d1-rest', () => {
  it('d1Query parametriza, repete em 429 e devolve changes', async () => {
    const { d1Query } = await import('./d1-rest.mjs');
    const cfg = { token: 'tok-secreto', accountId: 'acc', dbId: 'db' };
    let n = 0;
    const fetchFalso = async (url, init) => {
      n++;
      assert.ok(url.includes('/accounts/acc/d1/database/db/query'));
      assert.equal(init.headers.Authorization, 'Bearer tok-secreto');
      const corpo = JSON.parse(init.body);
      assert.ok(Array.isArray(corpo.params));
      if (n === 1) return new Response('{"success":false}', { status: 429, headers: { 'Retry-After': '0' } });
      return new Response(JSON.stringify({ success: true, result: [{ results: [{ n: 3 }], meta: { changes: 2 } }] }), { status: 200 });
    };
    const r = await d1Query(cfg, 'SELECT ? AS n', [1], { fetchImpl: fetchFalso, esperaBaseMs: 1, maxTentativas: 3 });
    assert.equal(r.results[0].n, 3);
    assert.equal(r.changes, 2);
    assert.equal(n, 2);
  });

  it('d1Query mostra erro da API sem expor o token', async () => {
    const { d1Query } = await import('./d1-rest.mjs');
    const cfg = { token: 'tok-secreto', accountId: 'acc', dbId: 'db' };
    const fetchFalso = async () => new Response(JSON.stringify({ success: false, errors: [{ code: 7500, message: 'no such table: x' }] }), { status: 400 });
    await assert.rejects(() => d1Query(cfg, 'SELECT * FROM x', [], { fetchImpl: fetchFalso, esperaBaseMs: 1 }), (e) => {
      assert.match(e.message, /no such table/);
      assert.ok(!e.message.includes('tok-secreto'));
      return true;
    });
  });

  it('configD1 exige credenciais e usa o id da estudo360-data por omissão', async () => {
    const { configD1, D1_DATABASE_ID_PADRAO } = await import('./d1-rest.mjs');
    assert.equal(D1_DATABASE_ID_PADRAO, '555b5d17-8caa-49c1-b348-715e4e935e06');
    assert.throws(() => configD1({}), /CLOUDFLARE_API_TOKEN/);
    assert.throws(() => configD1({ CLOUDFLARE_API_TOKEN: 't' }), /CLOUDFLARE_ACCOUNT_ID/);
    assert.equal(configD1({ CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a' }).dbId, D1_DATABASE_ID_PADRAO);
  });
});

// suprime aviso de variável não usada em Node 20 quando sqlite não existe
void espera;

// ── 6. Ambiente SQLite real atrás de uma API D1 falsa (para importar/verificar) ──
function criarAmbienteSqlite() {
  const db = new DatabaseSync(':memory:');
  db.exec(lerMigracoesSql());
  const pedidos = [];
  const fetchImpl = async (url, init) => {
    const corpo = JSON.parse(init.body);
    pedidos.push({ sql: corpo.sql, params: corpo.params });
    const sql = String(corpo.sql).trim();
    try {
      if (/^(select|with)\b/i.test(sql)) {
        const rows = db.prepare(sql).all(...(corpo.params || []));
        return new Response(JSON.stringify({ success: true, result: [{ results: rows.map((r) => ({ ...r })), meta: {} }] }), { status: 200 });
      }
      const r = db.prepare(sql).run(...(corpo.params || []));
      return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: { changes: Number(r.changes) || 0 } }] }), { status: 200 });
    } catch (e) {
      return new Response(JSON.stringify({ success: false, errors: [{ code: 7500, message: String(e.message).slice(0, 160) }] }), { status: 400 });
    }
  };
  const cfg = {
    token: 'tok', accountId: 'acc', dbId: 'db', baseUrl: 'http://127.0.0.1:9',
    fetchImpl, esperaBaseMs: 1, maxTentativas: 2, jitter: 0, espera: async () => {},
  };
  return { db, cfg, pedidos };
}

const contar = (db, tabela, where = '') => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${tabela} ${where}`).get().n);

describe('integridade do backup', () => {
  it('validarIntegridadeBackup aceita count === documents.length e rejeita truncado/sem count', () => {
    const p = payloadFixture();
    assert.deepEqual(validarIntegridadeBackup(p), { ok: true, total: p.count });
    assert.throws(() => validarIntegridadeBackup({ ...p, count: p.count + 1 }), /backup_incompleto/);
    assert.throws(() => validarIntegridadeBackup({ ...p, count: p.documents.length - 1 }), /backup_incompleto/);
    assert.throws(() => validarIntegridadeBackup({ documents: p.documents }), /count ausente/);
    assert.throws(() => validarIntegridadeBackup({ ...p, count: String(p.count) }), /count ausente/);
    assert.throws(() => validarIntegridadeBackup(null), /payload em falta/);
    assert.throws(() => validarIntegridadeBackup({ count: 1 }), /lista de documentos/);
  });

  it('impressão digital por gabinete é determinística e muda quando os dados mudam', () => {
    const plano = construirPlano(payloadFixture());
    const a = impressaoDigitalGabinetes(plano);
    const b = impressaoDigitalGabinetes(construirPlano(payloadFixture()));
    assert.deepEqual(a, b);
    assert.deepEqual(Object.keys(a).sort(), [GAB, GAB2]);
    assert.match(a[GAB], /^[0-9a-f]{64}$/);
    assert.notEqual(a[GAB], a[GAB2]);
    // mudar uma linha de gab_docs de GAB muda só a impressão de GAB
    const plano2 = construirPlano(payloadFixture());
    const t1 = plano2.tabelas.gab_docs.find((r) => r.gabinete_id === GAB && r.id === 't1');
    t1.data = JSON.stringify({ titulo: 'Outro', _updatedAt: 1710000004000 });
    const c = impressaoDigitalGabinetes(plano2);
    assert.notEqual(c[GAB], a[GAB]);
    assert.equal(c[GAB2], a[GAB2]);
    // tabelas fora do bootstrap (ex.: auth_events) não contam
    const plano3 = construirPlano(payloadFixture());
    plano3.tabelas.auth_events.push({ id: 'x', uid: 'u', email: null, type: 'login', at: 1, verified: 1, app: null });
    assert.deepEqual(impressaoDigitalGabinetes(plano3), a);
    // as tabelas de bootstrap incluem as de contabilidade e empresas
    for (const t of ['gabinetes', 'gab_docs', 'contab_config', 'contab_lancamentos', 'empresa_snapshots']) assert.ok(TABELAS_BOOTSTRAP.includes(t));
  });

  it('planejarReconciliacaoDelta: append-only nunca, sem updated_at não reconcilia, guardas por data/seq', () => {
    const esperadas = new Set([chavePkLinha('gab_docs', { gabinete_id: 'g', col: 'tarefas', id: 'fica' })]);
    const existentes = [
      { gabinete_id: 'g', col: 'tarefas', id: 'fica', updated_at: 10 },
      { gabinete_id: 'g', col: 'tarefas', id: 'antiga', updated_at: 100 },
      { gabinete_id: 'g', col: 'tarefas', id: 'recente', updated_at: 5000 },
      { gabinete_id: 'g', col: 'tarefas', id: 'log', updated_at: 100 },
    ];
    const r = planejarReconciliacaoDelta('gab_docs', existentes, esperadas, {
      dumpMs: 1000, alteradosAposSeq: new Set(['g\u0001tarefas\u0001log']),
    });
    assert.equal(r.motivo, 'ok');
    assert.deepEqual(r.apagar, [['g', 'tarefas', 'antiga']]);
    assert.equal(r.protegidas, 2);
    assert.equal(r.total, 4);
    for (const t of ['contab_lancamentos', 'contab_auditoria', 'contab_fechos', 'audit_events', 'auth_events']) {
      assert.ok(TABELAS_APPEND_ONLY.includes(t));
      const a = planejarReconciliacaoDelta(t, [{ id: 'x', updated_at: 1 }], new Set(), { dumpMs: 1000 });
      assert.equal(a.motivo, 'append_only', t);
      assert.deepEqual(a.apagar, []);
    }
    // tabelas sem coluna de relógio (gab_membros, gab_custom_roles, notas_reuniao…) não são reconciliadas
    for (const t of ['gab_membros', 'gab_custom_roles', 'notas_reuniao', 'employee_profiles']) {
      const s = planejarReconciliacaoDelta(t, [{ uid: 'x' }], new Set(), { dumpMs: 1000 });
      assert.equal(s.motivo, 'sem_guarda_temporal', t);
      assert.deepEqual(s.apagar, []);
    }
    assert.throws(() => planejarReconciliacaoDelta('gab_docs', [], esperadas, {}), /dumpMs inválido/);
    assert.throws(() => planejarReconciliacaoDelta('gab_docs', [], ['nao-set'], { dumpMs: 1 }), /Set/);
  });
});

describe('d1-importar — importação real em SQLite (API D1 falsa)', () => {
  it('1.ª importação escreve tudo; 2.ª = 0 alterações e 0 bootstrap (idempotente)', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const plano = construirPlano(payload);
    const gids = Object.keys(impressaoDigitalGabinetes(plano)).sort();
    assert.deepEqual(gids, [GAB, GAB2]);
    const r1 = await executarImportacao({ payload, cfg });
    assert.equal(r1.ok, true);
    assert.equal(r1.total_linhas, plano.totalLinhas);
    assert.equal(r1.total_alteracoes, plano.totalLinhas);
    assert.equal(r1.bootstrap_change_log, gids.length);
    assert.equal(r1.bootstrap_gabinetes, gids.length);
    for (const tabela of ORDEM_TABELAS) assert.equal(contar(db, tabela), plano.contagens[tabela], `contagem ${tabela}`);
    assert.equal(contar(db, 'change_log'), gids.length);
    const linhasBoot = db.prepare("SELECT gabinete_id, col, doc_id, op FROM change_log WHERE col = 'bootstrap' ORDER BY gabinete_id").all();
    assert.deepEqual(linhasBoot.map((l) => l.gabinete_id), gids);
    assert.ok(linhasBoot.every((l) => l.doc_id === l.gabinete_id && l.op === 'set'));
    const fp = impressaoDigitalGabinetes(plano);
    for (const g of gids) assert.equal(db.prepare('SELECT value FROM meta WHERE key = ?').get(`bootstrap:${g}`).value, fp[g]);
    assert.equal(JSON.parse(db.prepare("SELECT value FROM meta WHERE key = 'ultima_importacao'").get().value).alteracoes, plano.totalLinhas);

    // 2.ª execução: nada muda, nada duplica
    const r2 = await executarImportacao({ payload, cfg });
    assert.equal(r2.ok, true);
    assert.equal(r2.total_alteracoes, 0);
    assert.equal(r2.bootstrap_change_log, 0);
    assert.equal(contar(db, 'change_log'), gids.length);
    for (const tabela of ORDEM_TABELAS) assert.equal(contar(db, tabela), plano.contagens[tabela], `contagem 2 ${tabela}`);
    assert.equal(JSON.parse(db.prepare("SELECT value FROM meta WHERE key = 'ultima_importacao'").get().value).alteracoes, 0);
    db.close();
  });

  it('bootstrap idempotente: dados já aplicados mas bootstrap em falta → reemite só o desse gabinete (0 alterações)', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const plano = construirPlano(payload);
    const gids = Object.keys(impressaoDigitalGabinetes(plano)).sort();
    await executarImportacao({ payload, cfg });
    // simular execução parcial: crash depois dos upserts e antes do bootstrap de GAB
    db.prepare("DELETE FROM change_log WHERE gabinete_id = ? AND col = 'bootstrap'").run(GAB);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`bootstrap:${GAB}`);
    const r = await executarImportacao({ payload, cfg });
    assert.equal(r.total_alteracoes, 0, 'os dados já estavam aplicados');
    assert.equal(r.bootstrap_change_log, 1, 'emite o bootstrap em falta sem depender de totalAlteracoes');
    const linhaGab = db.prepare("SELECT gabinete_id FROM change_log WHERE col = 'bootstrap' ORDER BY gabinete_id").all().map((l) => l.gabinete_id);
    assert.deepEqual(linhaGab, gids);
    // terceira execução não volta a duplicar
    const r3 = await executarImportacao({ payload, cfg });
    assert.equal(r3.bootstrap_change_log, 0);
    assert.equal(contar(db, 'change_log', "WHERE col = 'bootstrap'"), gids.length);
    db.close();
  });

  it('bootstrap: quando os dados de um gabinete mudam, sai uma nova linha só para esse gabinete', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    await executarImportacao({ payload: payloadImportavel(), cfg });
    const p2 = payloadImportavel();
    const docT1 = p2.documents.find((d) => d.name.endsWith(`/gabinete/${GAB}/tarefas/t1`));
    docT1.fields.titulo = S('Tarefa 1 alterada');
    docT1.fields._updatedAt = I(1720000000000);
    const r = await executarImportacao({ payload: p2, cfg });
    assert.equal(r.total_alteracoes, 1);
    assert.equal(r.bootstrap_change_log, 1);
    const linhas = Object.fromEntries(db.prepare("SELECT gabinete_id, COUNT(*) AS n FROM change_log WHERE col = 'bootstrap' GROUP BY gabinete_id").all().map((x) => [x.gabinete_id, Number(x.n)]));
    assert.deepEqual(linhas, { [GAB]: 2, [GAB2]: 1 });
    assert.equal(JSON.parse(db.prepare("SELECT data FROM gab_docs WHERE gabinete_id = ? AND col = 'tarefas' AND id = 't1'").get(GAB).data).titulo, 'Tarefa 1 alterada');
    db.close();
  });

  it('aborta antes de escrever: backup truncado, count ausente ou coleção desconhecida (e grava relatório ok:false)', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg, pedidos } = criarAmbienteSqlite();
    const base = payloadImportavel();
    await assert.rejects(() => executarImportacao({ payload: { ...base, count: base.count + 5 }, cfg }), /backup_incompleto/);
    await assert.rejects(() => executarImportacao({ payload: { ...base, count: base.documents.length - 1 }, cfg }), /backup_incompleto/);
    await assert.rejects(() => executarImportacao({ payload: { ...base, count: undefined }, cfg }), /count ausente/);
    await assert.rejects(() => executarImportacao({ payload: payloadFixture(), cfg }), /colecoes_desconhecidas/);
    assert.equal(pedidos.length, 0, 'nenhum pedido à D1 antes das validações');
    for (const tabela of ORDEM_TABELAS) assert.equal(contar(db, tabela), 0, tabela);
    assert.equal(contar(db, 'change_log'), 0);
    // relatório com saida fica ok:false e o motivo
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'e360-imp-'));
    const saida = path.join(dir, 'rel.json');
    await assert.rejects(() => executarImportacao({ payload: payloadFixture(), cfg, saida }), /colecoes_desconhecidas/);
    const rel = JSON.parse(fs.readFileSync(saida, 'utf8'));
    assert.equal(rel.ok, false);
    assert.equal(rel.desconhecidas.total, 1);
    assert.deepEqual(rel.desconhecidas.nomes, { colecaoDesconhecida: 1 });
    assert.match(rel.erro, /colecoes_desconhecidas/);
    fs.rmSync(dir, { recursive: true, force: true });
    db.close();
  });

  it('--simular valida e calcula o plano sem escrever nada', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg, pedidos } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const r = await executarImportacao({ payload, cfg, simular: true });
    assert.equal(r.ok, true);
    assert.equal(r.simulacao, true);
    assert.equal(r.total_linhas, construirPlano(payload).totalLinhas);
    assert.equal(pedidos.length, 0);
    assert.equal(contar(db, 'change_log'), 0);
    await assert.rejects(() => executarImportacao({ payload: payloadFixture(), cfg, simular: true }), /colecoes_desconhecidas/);
    db.close();
  });
});

describe('d1-importar --delta — guardas de apagamento', () => {
  it('exige --corte e aborta se o dump for anterior ao corte', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const dumpMs = Date.parse(payload.exportedAt);
    await executarImportacao({ payload, cfg });
    const logAntes = contar(db, 'change_log');
    await assert.rejects(() => executarImportacao({ payload, cfg, delta: true }), /delta_exige_corte/);
    await assert.rejects(() => executarImportacao({ payload, cfg, delta: true, corte: null }), /delta_exige_corte/);
    await assert.rejects(() => executarImportacao({ payload, cfg, delta: true, corte: dumpMs + 1 }), /dump_anterior_ao_corte/);
    assert.equal(contar(db, 'change_log'), logAntes);
    // parsing dos argumentos
    assert.equal(parseCorte('2026-12-24T03:10:00Z'), dumpMs);
    assert.equal(parseCorte(String(dumpMs)), dumpMs);
    assert.equal(parseCorte('ontem'), null);
    assert.equal(parseCorte(null), null);
    assert.equal(parseDesdeSeq('7'), 7);
    assert.equal(parseDesdeSeq(null), null);
    assert.ok(Number.isNaN(parseDesdeSeq('-1')));
    assert.ok(Number.isNaN(parseDesdeSeq('abc')));
    db.close();
  });

  it('nunca apaga append-only; protege linhas alteradas depois do dump (updated_at ou change_log); apaga as órfãs antigas', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const dumpMs = Date.parse(payload.exportedAt);
    await executarImportacao({ payload, cfg });
    const seqBase = Number(db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM change_log').get().s);

    // Linhas fantasma em tabelas append-only (não existem no backup): NUNCA podem ser apagadas.
    db.prepare('INSERT INTO contab_lancamentos (gabinete_id, empresa_id, id, data, criado_em, rev) VALUES (?,?,?,?,?,?)').run(GAB, 'emp1', 'l_fantasma', '{}', 1, 1);
    db.prepare('INSERT INTO contab_auditoria (gabinete_id, empresa_id, id, data, em, rev) VALUES (?,?,?,?,?,?)').run(GAB, 'emp1', 'a_fantasma', '{}', 1, 1);
    db.prepare("INSERT INTO contab_fechos (gabinete_id, empresa_id, chave, data, rev) VALUES (?,?,?,?,?)").run(GAB, 'emp1', '2026-12', '{}', 1);
    db.prepare('INSERT INTO audit_events (id, uid, type, ts) VALUES (?,?,?,?)').run('au_fantasma', 'u', 'x', 1);
    db.prepare('INSERT INTO auth_events (id, uid, type, at) VALUES (?,?,?,?)').run('ev_fantasma', 'u', 'login', 1);
    // gab_docs órfãs: antiga (updated_at <= dump, sem change_log recente) vs recente vs com change_log depois de desdeSeq
    db.prepare('INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?,?,?,?,?,?)').run(GAB, 'tarefas', 'x_antiga', '{"titulo":"x"}', dumpMs - 1000, 'u');
    db.prepare('INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?,?,?,?,?,?)').run(GAB, 'tarefas', 'x_recente', '{"titulo":"x"}', dumpMs + 5000, 'u');
    db.prepare('INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?,?,?,?,?,?)').run(GAB, 'tarefas', 'x_log', '{"titulo":"x"}', dumpMs - 500, 'u');
    db.prepare('INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?,?,?,?,?,?)').run(GAB, 'actas', 'x_fora_do_ambito', '{"titulo":"x"}', dumpMs - 500, 'u');
    // change_log depois do cutover: x_log (gab_docs) e uma linha de outra coluna (empresas, ignorada no filtro)
    db.prepare('INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?,?,?,?,?)').run(GAB, 'tarefas', 'x_log', 'set', dumpMs - 500);
    db.prepare('INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?,?,?,?,?)').run(GAB, 'empresas', GAB, 'set', dumpMs);
    // linha órfã numa tabela com updated_at mas de outro gabinete (employee_credentials)
    db.prepare("INSERT INTO employee_credentials (credential_id, gabinete_id, uid, nome, email, email_hash, role, status, updated_at, data) VALUES (?,?,?,?,?,?,?,?,?,?)").run('cred_fantasma', GAB, 'u', 'n', 'e', 'h', 'estagiaria', 'revoked', dumpMs - 100, '{}');

    const r = await executarImportacao({ payload, cfg, delta: true, corte: dumpMs - 60_000, desdeSeq: seqBase });
    assert.equal(r.ok, true);
    const existe = (sql, ...p) => !!db.prepare(sql).get(...p);
    // append-only intactas + motivo reportado
    assert.ok(existe("SELECT 1 AS x FROM contab_lancamentos WHERE id = 'l_fantasma'"));
    assert.ok(existe("SELECT 1 AS x FROM contab_auditoria WHERE id = 'a_fantasma'"));
    assert.ok(existe("SELECT 1 AS x FROM contab_fechos WHERE chave = '2026-12'"));
    assert.ok(existe("SELECT 1 AS x FROM audit_events WHERE id = 'au_fantasma'"));
    assert.ok(existe("SELECT 1 AS x FROM auth_events WHERE id = 'ev_fantasma'"));
    for (const t of ['contab_lancamentos', 'contab_auditoria', 'contab_fechos', 'audit_events', 'auth_events']) {
      assert.equal(r.delta_reconciliacao[t].motivo, 'append_only', t);
      assert.equal(r.delta_reconciliacao[t].apagadas, 0, t);
    }
    // gab_docs: x_antiga e x_fora_do_ambito (updated_at <= dump, sem change_log recente) apagadas
    assert.equal(existe("SELECT 1 AS x FROM gab_docs WHERE gabinete_id = ? AND col = 'tarefas' AND id = 'x_antiga'", GAB), false);
    assert.equal(existe("SELECT 1 AS x FROM gab_docs WHERE gabinete_id = ? AND col = 'actas' AND id = 'x_fora_do_ambito'", GAB), false);
    // x_recente (updated_at > dump) e x_log (change_log seq > desdeSeq) protegidas
    assert.ok(existe("SELECT 1 AS x FROM gab_docs WHERE gabinete_id = ? AND col = 'tarefas' AND id = 'x_recente'", GAB));
    assert.ok(existe("SELECT 1 AS x FROM gab_docs WHERE gabinete_id = ? AND col = 'tarefas' AND id = 'x_log'", GAB));
    assert.equal(r.delta_reconciliacao.gab_docs.motivo, 'ok');
    assert.equal(r.delta_reconciliacao.gab_docs.apagadas, 2);
    assert.equal(r.delta_reconciliacao.gab_docs.protegidas, 2);
    assert.equal(r.apagados.total, 3); // x_antiga + x_fora_do_ambito + cred_fantasma
    assert.equal(r.apagados.por_tabela.gab_docs, 2);
    assert.equal(r.apagados.por_tabela.employee_credentials, 1);
    assert.match(r.apagados.ids_hash, /^[0-9a-f]{64}$/);
    assert.equal(existe("SELECT 1 AS x FROM employee_credentials WHERE credential_id = 'cred_fantasma'"), false);
    // tabelas sem coluna de relógio não são reconciliadas
    assert.equal(r.delta_reconciliacao.gab_membros.motivo, 'sem_guarda_temporal');
    assert.equal(r.delta_reconciliacao.notas_reuniao.motivo, 'sem_guarda_temporal');
    // os dados do backup continuam todos lá
    const plano = construirPlano(payload);
    for (const tabela of ORDEM_TABELAS) {
      if (['contab_lancamentos', 'contab_auditoria', 'contab_fechos', 'audit_events', 'auth_events'].includes(tabela)) continue;
      assert.ok(contar(db, tabela) >= plano.contagens[tabela], tabela);
    }
    db.close();
  });

  it('delta com coleção desconhecida ou dump truncado aborta antes de escrever ou apagar', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const dumpMs = Date.parse(payload.exportedAt);
    await executarImportacao({ payload, cfg });
    db.prepare('INSERT INTO gab_docs (gabinete_id, col, id, data, updated_at, updated_by) VALUES (?,?,?,?,?,?)').run(GAB, 'tarefas', 'x_orfa', '{}', dumpMs - 1000, 'u');
    const logAntes = contar(db, 'change_log');
    const comDesconhecida = payloadFixture(); // inclui colecaoDesconhecida
    await assert.rejects(() => executarImportacao({ payload: comDesconhecida, cfg, delta: true, corte: dumpMs - 1000 }), /colecoes_desconhecidas/);
    await assert.rejects(() => executarImportacao({ payload: { ...payload, count: payload.count + 3 }, cfg, delta: true, corte: dumpMs - 1000 }), /backup_incompleto/);
    assert.ok(db.prepare("SELECT 1 AS x FROM gab_docs WHERE gabinete_id = ? AND id = 'x_orfa'").get(GAB));
    assert.equal(contar(db, 'change_log'), logAntes);
    db.close();
  });
});

describe('d1-verificar — hash completo por páginas e desconhecidas', () => {
  it('ok=true após importar: modo completo/vazio por tabela, todas as linhas cobertas pelo hash', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    const plano = construirPlano(payload);
    await executarImportacao({ payload, cfg });
    const ev = await executarVerificacao({ payload, cfg });
    assert.equal(ev.ok, true);
    assert.equal(ev.contagens_iguais, true);
    assert.equal(ev.hashes_iguais, true);
    assert.equal(ev.total_esperado, plano.totalLinhas);
    assert.equal(ev.total_d1, plano.totalLinhas);
    assert.equal(ev.desconhecidas.total, 0);
    assert.equal(ev.desconhecidas_total, 0);
    for (const tabela of ORDEM_TABELAS) {
      const info = ev.tabelas[tabela];
      assert.equal(info.esperado, plano.contagens[tabela], tabela);
      assert.equal(info.d1, plano.contagens[tabela], tabela);
      assert.equal(info.hash_origem, info.hash_d1, `hash ${tabela}`);
      if (plano.contagens[tabela] === 0) {
        assert.equal(info.modo, 'vazio', tabela);
      } else {
        assert.equal(info.modo, 'completo', tabela);
        assert.equal(info.linhas_lidas, plano.contagens[tabela], `linhas lidas ${tabela}`);
      }
    }
    assert.equal(ev.verificacoes.gabinetes_meta.ok, true);
    assert.equal(ev.verificacoes.cofre_cipher.ok, true);
    assert.equal(ev.verificacoes.contab_lancamentos_campos.ok, true);
    assert.equal(ev.verificacoes.employee_tabelas.ok, true);
    assert.equal(ev.gab_docs_por_coluna.ok, true);
    assert.equal(ev.gab_docs_amostra_por_coluna.ok, true);

    // adulterar UMA linha de gab_docs é detetado pelo hash completo (não depende de sorte na amostra)
    db.prepare("UPDATE gab_docs SET data = ? WHERE gabinete_id = ? AND col = 'tarefas' AND id = 't1'").run(JSON.stringify({ titulo: 'Adulterada', _updatedAt: 1710000004000 }), GAB);
    const ev2 = await executarVerificacao({ payload, cfg });
    assert.equal(ev2.ok, false);
    assert.equal(ev2.contagens_iguais, true);
    assert.equal(ev2.hashes_iguais, false);
    assert.equal(ev2.tabelas.gab_docs.hash_ok, false);
    assert.equal(ev2.tabelas.gab_docs.modo, 'completo');
    db.close();
  });

  it('desconhecidas na origem → ok=false; backup truncado → lança (CLI grava ok:false)', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    await executarImportacao({ payload: payloadImportavel(), cfg });
    // mesma origem conhecida + 1 doc numa coleção desconhecida
    const comDesconhecida = payloadFixture();
    const ev = await executarVerificacao({ payload: comDesconhecida, cfg });
    assert.equal(ev.contagens_iguais, true);
    assert.equal(ev.hashes_iguais, true);
    assert.equal(ev.desconhecidas.total, 1);
    assert.equal(ev.desconhecidas_total, 1);
    assert.deepEqual(ev.desconhecidas.nomes, { colecaoDesconhecida: 1 });
    assert.equal(ev.ok, false);
    // truncado → lança antes de comparar
    const p = payloadImportavel();
    await assert.rejects(() => executarVerificacao({ payload: { ...p, count: p.count + 1 }, cfg }), /backup_incompleto/);
    db.close();
  });

  it('contagem diferente na D1 → ok=false e contagens_iguais=false', async (t) => {
    if (!sqlDisponivel) { t.skip('node:sqlite indisponível'); return; }
    const { db, cfg } = criarAmbienteSqlite();
    const payload = payloadImportavel();
    await executarImportacao({ payload, cfg });
    db.prepare("DELETE FROM gab_docs WHERE gabinete_id = ? AND col = 'tarefas' AND id = 't1'").run(GAB);
    const ev = await executarVerificacao({ payload, cfg });
    assert.equal(ev.ok, false);
    assert.equal(ev.contagens_iguais, false);
    assert.equal(ev.hashes_iguais, false);
    assert.equal(ev.tabelas.gab_docs.ok, false);
    assert.equal(ev.tabelas.gab_docs.d1, ev.tabelas.gab_docs.esperado - 1);
    assert.equal(ev.tabelas.gab_docs.modo, 'completo');
    db.close();
  });
});

describe('rollback Firestore — JSON inválido, lotes por bytes, falhas parciais', () => {
  it('interpretarDesdeSeq: ausente/inválido → null (CLI sai com 2); inteiro → número', () => {
    assert.equal(interpretarDesdeSeq(null), null);
    assert.equal(interpretarDesdeSeq(undefined), null);
    assert.equal(interpretarDesdeSeq(''), null);
    assert.equal(interpretarDesdeSeq('abc'), null);
    assert.equal(interpretarDesdeSeq('-1'), null);
    assert.equal(interpretarDesdeSeq('1.5'), null);
    assert.equal(interpretarDesdeSeq('0'), 0);
    assert.equal(interpretarDesdeSeq('42'), 42);
    // o bug antigo: Number(null) === 0 fazia --desde-seq ausente correr como 0
    assert.equal(Number(null), 0);
    assert.notEqual(interpretarDesdeSeq(null), 0);
  });

  it('JSON inválido no rollback é ignorado (nunca grava {} ou [])', async () => {
    const log = [
      { seq: 1, gabinete_id: GAB, col: 'tarefas', doc_id: 't1', op: 'set', updated_at: 1 },
      { seq: 2, gabinete_id: GAB, col: 'tarefas', doc_id: 't2', op: 'set', updated_at: 2 },
      { seq: 3, gabinete_id: GAB, col: 'empresas', doc_id: GAB, op: 'set', updated_at: 3 },
      { seq: 4, gabinete_id: GAB, col: 'contabilidade', doc_id: 'emp1', op: 'set', updated_at: 4 },
    ];
    const leitor = {
      async lerGabDoc(gid, col, id) {
        if (id === 't1') return { data: '{"titulo":"ok"}' };
        if (id === 't2') return { data: '{isto nao e json' };
        return null;
      },
      async lerEmpresa() {
        return { snapshot: { updated_at: 9 }, chunks: [{ idx: 0, list_json: '{quebrado', updated_at: 9 }] };
      },
      async lerContab() {
        return {
          config: { data: 'nao-json' },
          lancamentos: [{ id: 'l1', data: '{"id":"l1"}' }, { id: 'l2', data: '[]' }],
          auditoria: [{ id: 'a1', data: 'null' }],
          fechos: [{ chave: '2026-01', data: '{"ok":true}' }],
        };
      },
    };
    const { escritas, resumo } = await construirEscritasRollback(log, leitor, { project: PROJ });
    const caminhos = escritas
      .map((e) => (e.update ? e.update.name : e.delete).split('/documents/')[1])
      .sort();
    assert.deepEqual(caminhos, [
      `gabinete/${GAB}/contabilidade/emp1/fechos/2026-01`,
      `gabinete/${GAB}/contabilidade/emp1/lancamentos/l1`,
      `gabinete/${GAB}/tarefas/t1`,
    ]);
    assert.ok(escritas.every((e) => !!e.update), 'só updates válidos; nenhum {} ou [] inventado');
    assert.equal(resumo.updates, 3);
    assert.equal(resumo.invalidos, 6); // t2 + 2 da empresa (chunk e doc legado) + config + l2 + a1
    assert.ok(!JSON.stringify(escritas).includes('"fields":{}'));
    assert.equal(parseObjetoJson('[]'), null);
    assert.equal(parseObjetoJson('null'), null);
    assert.equal(parseObjetoJson('123'), null);
    assert.deepEqual(parseObjetoJson('{"a":1}'), { a: 1 });
  });

  it('lotes Firestore limitados por bytes além do nº de escritas', async () => {
    const grande = (i) => ({ update: { name: NOME(`gabinete/g/clientes/c${i}`), fields: { blob: { stringValue: 'x'.repeat(400_000) } } } });
    const escritas = Array.from({ length: 12 }, (_, i) => grande(i));
    const chamadas = [];
    const fetchFalso = async (url, init) => {
      chamadas.push(Buffer.byteLength(init.body, 'utf8'));
      return new Response('{}', { status: 200 });
    };
    const n = await enviarEscritasFirestore(escritas, { baseUrl: 'http://127.0.0.1:8180/v1', token: 'owner', project: PROJ }, fetchFalso, { maxBytes: 1_000_000, esperaBaseMs: 1 });
    assert.equal(n, 12);
    assert.equal(chamadas.length, 6); // ~400 KB cada → 2 por lote (800 KB <= 1 MB)
    assert.ok(chamadas.every((b) => b <= 1_000_000), `lotes: ${chamadas.join(',')}`);
    // um único write maior que o orçamento vai sozinho (não se parte um documento)
    const sozinho = dividirLotesFirestore([grande(1), grande(2)], 400, 1000);
    assert.equal(sozinho.length, 2);
    assert.equal(sozinho[0].length, 1);
    // limite por nº de escritas continua a funcionar
    const muitos = dividirLotesFirestore(Array.from({ length: 405 }, () => ({ delete: NOME('x/y') })), 400, FIRESTORE_MAX_BYTES_LOTE);
    assert.deepEqual(muitos.map((l) => l.length), [400, 5]);
  });

  it('retry em 429/5xx/rede; falha a meio traz enviadas parciais', async () => {
    const escritas = Array.from({ length: 5 }, (_, i) => ({ delete: NOME(`gabinete/g/clientes/c${i}`) }));
    let n = 0;
    const fetchOk = async () => {
      n++;
      if (n === 1) return new Response('down', { status: 503 });
      if (n === 2) return new Response('slow', { status: 429, headers: { 'Retry-After': '0' } });
      if (n === 3) throw new Error('ECONNRESET'); // erro de rede também repete
      return new Response('{}', { status: 200 });
    };
    const esperas = [];
    const enviadas = await enviarEscritasFirestore(
      escritas,
      { baseUrl: 'http://x/v1', token: 't', project: PROJ },
      fetchOk,
      { maxWrites: 3, esperaBaseMs: 5, jitter: 0, random: () => 0, espera: async (ms) => { esperas.push(ms); }, maxTentativas: 4 },
    );
    assert.equal(enviadas, 5);
    assert.equal(n, 5); // 1.º lote: 503, 429, rede, 200; 2.º lote: 200
    assert.ok(esperas.length >= 3);
    // falha definitiva no 2.º lote → erro.enviadas = 3 (as do 1.º lote já confirmadas)
    let m = 0;
    const fetchFalha = async () => {
      m++;
      if (m === 1) return new Response('{}', { status: 200 });
      return new Response('proibido', { status: 403 });
    };
    await assert.rejects(
      () => enviarEscritasFirestore(escritas, { baseUrl: 'http://x/v1', token: 't', project: PROJ }, fetchFalha, { maxWrites: 3 }),
      (e) => {
        assert.match(e.message, /Firestore commit falhou \(HTTP 403\) no lote 2/);
        assert.equal(e.enviadas, 3);
        return true;
      },
    );
    // 5xx persistente esgota as tentativas e reporta enviadas parciais (0)
    let k = 0;
    const fetchSempre503 = async () => { k++; return new Response('down', { status: 503 }); };
    await assert.rejects(
      () => enviarEscritasFirestore(escritas, { baseUrl: 'http://x/v1', token: 't', project: PROJ }, fetchSempre503, { maxTentativas: 3, espera: async () => {}, jitter: 0 }),
      (e) => {
        assert.equal(e.enviadas, 0);
        assert.equal(k, 3);
        return true;
      },
    );
  });
});

describe('d1-rest — retry seletivo, Retry-After em data HTTP, resposta inválida, D1_API_BASE', () => {
  it('parseRetryAfter lê segundos e datas HTTP', () => {
    assert.equal(parseRetryAfter('2', 0), 2000);
    assert.equal(parseRetryAfter('0.5', 0), 500);
    assert.equal(parseRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('2015-10-21T07:27:58Z')), 2000);
    assert.equal(parseRetryAfter('Wed, 21 Oct 2015 07:28:00 GMT', Date.parse('2015-10-21T07:29:00Z')), 0);
    assert.equal(parseRetryAfter('lixo'), null);
    assert.equal(parseRetryAfter(null), null);
    assert.equal(parseRetryAfter(''), null);
  });

  it('sqlIdempotente distingue INSERT puro de upserts e change_log condicional', () => {
    assert.equal(sqlIdempotente('SELECT 1'), true);
    assert.equal(sqlIdempotente('DELETE FROM gab_docs WHERE id = ?'), true);
    assert.equal(sqlIdempotente('INSERT INTO gab_docs (a) VALUES (?) ON CONFLICT(a) DO UPDATE SET a=excluded.a'), true);
    assert.equal(sqlIdempotente('INSERT INTO change_log (a) SELECT ? WHERE changes() > 0'), true);
    assert.equal(sqlIdempotente('INSERT INTO change_log (a) SELECT ? WHERE NOT EXISTS (SELECT 1)'), true);
    assert.equal(sqlIdempotente("INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?, 'bootstrap', ?, 'set', ?)"), false);
  });

  it('5xx/rede repetem só se idempotente; INSERT puro lança "resultado incerto" sem repetir; 429 repete sempre', async () => {
    const cfg = { token: 'tok', accountId: 'acc', dbId: 'db' };
    const esperas = [];
    const base = { esperaBaseMs: 10, jitter: 0, random: () => 0, espera: async (ms) => { esperas.push(ms); } };
    // SELECT (idempotente): 503, 503, 200
    let n = 0;
    const fetch503 = async () => {
      n++;
      return n < 3
        ? new Response('down', { status: 503 })
        : new Response(JSON.stringify({ success: true, result: [{ results: [{ ok: 1 }], meta: {} }] }), { status: 200 });
    };
    const r = await d1Query(cfg, 'SELECT ? AS ok', [1], { ...base, fetchImpl: fetch503, maxTentativas: 3 });
    assert.equal(r.results[0].ok, 1);
    assert.equal(n, 3);
    assert.deepEqual(esperas, [10, 20]);
    // erro de rede: repete se idempotente
    let m = 0;
    const fetchRede = async () => {
      m++;
      if (m === 1) throw new Error('ECONNRESET');
      return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: { changes: 1 } }] }), { status: 200 });
    };
    const r2 = await d1Query(cfg, 'DELETE FROM x WHERE id = ?', [1], { ...base, fetchImpl: fetchRede });
    assert.equal(r2.changes, 1);
    assert.equal(m, 2);
    const sqlInsertPuro = "INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) VALUES (?, 'bootstrap', ?, 'set', ?)";
    // INSERT puro + 5xx → NÃO repete
    let k = 0;
    const fetch502 = async () => { k++; return new Response('down', { status: 502 }); };
    await assert.rejects(() => d1Query(cfg, sqlInsertPuro, ['g', 'g', 1], { ...base, fetchImpl: fetch502, maxTentativas: 4 }), /resultado incerto/);
    assert.equal(k, 1);
    // INSERT puro + erro de rede → NÃO repete
    let j = 0;
    const fetchNet = async () => { j++; throw new Error('timeout'); };
    await assert.rejects(() => d1Query(cfg, sqlInsertPuro, ['g', 'g', 1], { ...base, fetchImpl: fetchNet }), /resultado incerto/);
    assert.equal(j, 1);
    // INSERT puro + 429 → repete (não chegou a executar)
    let p = 0;
    const fetch429 = async () => {
      p++;
      if (p === 1) return new Response('slow', { status: 429, headers: { 'Retry-After': '0' } });
      return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: { changes: 1 } }] }), { status: 200 });
    };
    const r3 = await d1Query(cfg, sqlInsertPuro, ['g', 'g', 1], { ...base, fetchImpl: fetch429 });
    assert.equal(r3.changes, 1);
    assert.equal(p, 2);
  });

  it('honra Retry-After em data HTTP e aplica jitter', async () => {
    const cfg = { token: 'tok', accountId: 'acc', dbId: 'db' };
    const esperas = [];
    const dataHttp = new Date(Date.now() + 2000).toUTCString();
    let n = 0;
    const fetchF = async () => {
      n++;
      if (n === 1) return new Response('slow', { status: 429, headers: { 'Retry-After': dataHttp } });
      return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: {} }] }), { status: 200 });
    };
    await d1Query(cfg, 'SELECT 1', [], { fetchImpl: fetchF, jitter: 0, esperaBaseMs: 10, espera: async (ms) => { esperas.push(ms); } });
    assert.equal(esperas.length, 1);
    assert.ok(esperas[0] >= 500 && esperas[0] <= 3000, `espera=${esperas[0]}`);
    // jitter determinístico: random=0.5, jitter=0.25, Retry-After=2s → 2000 + 250
    const esperas2 = [];
    let q = 0;
    const fetch429 = async () => {
      q++;
      if (q === 1) return new Response('slow', { status: 429, headers: { 'Retry-After': '2' } });
      return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: {} }] }), { status: 200 });
    };
    await d1Query(cfg, 'SELECT 1', [], { fetchImpl: fetch429, jitter: 0.25, random: () => 0.5, espera: async (ms) => { esperas2.push(ms); } });
    assert.deepEqual(esperas2, [2250]);
  });

  it('HTTP 200 sem JSON → erro (não devolve resultado vazio)', async () => {
    const cfg = { token: 'tok', accountId: 'acc', dbId: 'db' };
    const fetchHtml = async () => new Response('<html>portal</html>', { status: 200 });
    await assert.rejects(() => d1Query(cfg, 'SELECT 1', [], { fetchImpl: fetchHtml }), /resposta não-JSON/);
    const fetchVazio = async () => new Response('', { status: 200 });
    await assert.rejects(() => d1Query(cfg, 'SELECT 1', [], { fetchImpl: fetchVazio }), /resposta não-JSON/);
  });

  it('D1_API_BASE só aceita https ou localhost/127.0.0.1 (sem credenciais no URL)', () => {
    const base = { CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a' };
    assert.equal(configD1(base).baseUrl, D1_API_BASE_PADRAO);
    assert.equal(configD1({ ...base, D1_API_BASE: 'https://d1.exemplo.invalid/client/v4/' }).baseUrl, 'https://d1.exemplo.invalid/client/v4');
    assert.equal(configD1({ ...base, D1_API_BASE: 'http://127.0.0.1:8788' }).baseUrl, 'http://127.0.0.1:8788');
    assert.equal(configD1({ ...base, D1_API_BASE: 'http://localhost:8788/v1' }).baseUrl, 'http://localhost:8788/v1');
    for (const mau of ['http://api.cloudflare.com/client/v4', 'http://192.168.1.5', 'ftp://127.0.0.1', 'https://user:pass@api.cloudflare.com', 'nao-e-url']) {
      assert.throws(() => validarBaseD1(mau), /D1_API_BASE inválido/, mau);
    }
  });
});
