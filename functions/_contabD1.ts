/**
 * Contabilidade em Cloudflare D1 (binding DATA_DB) — leitura e escrita com as
 * invariantes SVAT do plano (docs/MIGRACAO-D1.md §3.4):
 *
 *  - Estado = contab_config (JSON + rev + reset) + contab_lancamentos +
 *    contab_auditoria + contab_fechos; cada linha tem o `rev` em que entrou.
 *  - Ações normais são append-only: só inserem linhas novas e atualizam a
 *    config. `validarAppendOnly` recusa qualquer alteração/remoção de
 *    lançamentos, auditoria ou fechos existentes fora de um restauro.
 *  - Concorrência otimista: a config é escrita com UPDATE condicional ao `rev`
 *    lido (ou INSERT ... ON CONFLICT DO NOTHING quando a empresa ainda não tem
 *    config); todas as linhas dependentes são `INSERT ... SELECT ... WHERE
 *    (SELECT rev FROM contab_config WHERE ... json_extract(data,'$._commitId') = ?) = ?`.
 *    Se outra escrita ganhou a corrida, a config não muda, o `_commitId` desta
 *    tentativa não existe na linha e nenhuma instrução dependente escreve
 *    nada; `gravarAcaoD1` lança `ConflitoRevD1` e o chamador relê e repete.
 *  - Restauro: o chamador valida o backup (`validarBackupJson`); aqui faz-se
 *    um único batch atómico com upsert das linhas do backup, delete apenas das
 *    linhas que sobram, `rev+1`, `reset=1`, evento de auditoria e change_log,
 *    com a mesma guarda de `rev`/`_commitId`.
 *  - `change_log`: col='contabilidade', doc_id=empresaId, op='set'.
 *  - Nunca se usa INSERT OR REPLACE em lançamentos.
 */
import { d1Batch, parseJson } from './_d1';
import type { D1Like, D1Stmt } from './_d1';
import type {
  ConfigSaft,
  ContabilidadeEmpresa,
  DadosExercicio,
  EventoAuditoriaContabil,
  LancamentoContabil,
  PeriodoFechado,
  TaxonomiaSaft,
} from '../src/lib/contabilidade/tipos';
import { VERSAO_CONTABILIDADE } from '../src/lib/contabilidade/tipos';

/** Conflito de `rev`: outra operação alterou a contabilidade entre a leitura e o batch. */
export class ConflitoRevD1 extends Error {
  constructor(public readonly revAtual?: number) {
    super('conflito_rev');
    this.name = 'ConflitoRevD1';
  }
}

/** Campo interno na config para garantir que as instruções dependentes são do mesmo commit. */
const CAMPO_COMMIT = '_commitId';

export interface EstadoRemotoD1 {
  gabineteId: string;
  empresaId: string;
  contab: ContabilidadeEmpresa | null;
  /** `rev` atual da config (0 se a empresa ainda não tem config). */
  rev: number;
  /** 1 depois de um restauro; sticky até novo estado explícito. */
  reset: number;
}

export interface ContabD1Config {
  versao: number;
  empresaId: string;
  exercicio: DadosExercicio;
  taxonomia: TaxonomiaSaft;
  contas: ContabilidadeEmpresa['contas'];
  diarios: ContabilidadeEmpresa['diarios'];
  saldosAbertura: ContabilidadeEmpresa['saldosAbertura'];
  configSaft: ConfigSaft;
  atualizadoEm: number;
  [key: string]: unknown;
}

export interface LinhaLancamentoD1 {
  id: string;
  data: string;
  criado_em: number;
  rev: number;
}

export interface LinhaAuditoriaD1 {
  id: string;
  data: string;
  em: number;
  rev: number;
}

export interface LinhaFechoD1 {
  chave: string;
  data: string;
  rev: number;
}

interface LinhaConfigD1 {
  data: string;
  rev: number;
  reset: number;
}

// ── SQL (mantido em constantes para o FakeD1 dos testes reconhecer as mesmas instruções) ──

const SEL_CONFIG = 'SELECT data, rev, reset FROM contab_config WHERE gabinete_id = ? AND empresa_id = ?';
const SEL_LANC = 'SELECT id, data, criado_em, rev FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ? ORDER BY criado_em, id';
const SEL_LANC_DELTA = 'SELECT id, data, criado_em, rev FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ? AND rev > ? ORDER BY criado_em, id';
const SEL_AUD = 'SELECT id, data, em, rev FROM contab_auditoria WHERE gabinete_id = ? AND empresa_id = ? ORDER BY em, id';
const SEL_AUD_DELTA = 'SELECT id, data, em, rev FROM contab_auditoria WHERE gabinete_id = ? AND empresa_id = ? AND rev > ? ORDER BY em, id';
const SEL_FECHOS = 'SELECT chave, data, rev FROM contab_fechos WHERE gabinete_id = ? AND empresa_id = ? ORDER BY chave';
const SEL_FECHOS_DELTA = 'SELECT chave, data, rev FROM contab_fechos WHERE gabinete_id = ? AND empresa_id = ? AND rev > ? ORDER BY chave';

const INS_CONFIG = 'INSERT INTO contab_config (gabinete_id, empresa_id, data, rev, reset, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(gabinete_id, empresa_id) DO NOTHING';
const UPD_CONFIG = 'UPDATE contab_config SET data = ?, rev = ?, reset = ?, updated_at = ?, updated_by = ? WHERE gabinete_id = ? AND empresa_id = ? AND rev = ?';

const GUARDA =
  "(SELECT rev FROM contab_config WHERE gabinete_id = ? AND empresa_id = ? AND json_extract(data, '$._commitId') = ?) = ?";

const INS_LANC =
  'INSERT INTO contab_lancamentos (gabinete_id, empresa_id, id, data, criado_em, rev) SELECT ?, ?, ?, ?, ?, ? WHERE ' + GUARDA;
const UPS_LANC =
  'INSERT INTO contab_lancamentos (gabinete_id, empresa_id, id, data, criado_em, rev) SELECT ?, ?, ?, ?, ?, ? WHERE ' + GUARDA +
  ' ON CONFLICT(gabinete_id, empresa_id, id) DO UPDATE SET data = excluded.data, criado_em = excluded.criado_em, rev = excluded.rev';
const DEL_LANC =
  'DELETE FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ? AND id = ? AND ' + GUARDA;

const INS_AUD =
  'INSERT INTO contab_auditoria (gabinete_id, empresa_id, id, data, em, rev) SELECT ?, ?, ?, ?, ?, ? WHERE ' + GUARDA;
const UPS_AUD =
  'INSERT INTO contab_auditoria (gabinete_id, empresa_id, id, data, em, rev) SELECT ?, ?, ?, ?, ?, ? WHERE ' + GUARDA +
  ' ON CONFLICT(gabinete_id, empresa_id, id) DO UPDATE SET data = excluded.data, em = excluded.em, rev = excluded.rev';
const DEL_AUD =
  'DELETE FROM contab_auditoria WHERE gabinete_id = ? AND empresa_id = ? AND id = ? AND ' + GUARDA;

const INS_FECHO =
  'INSERT INTO contab_fechos (gabinete_id, empresa_id, chave, data, rev) SELECT ?, ?, ?, ?, ? WHERE ' + GUARDA;
const UPS_FECHO =
  'INSERT INTO contab_fechos (gabinete_id, empresa_id, chave, data, rev) SELECT ?, ?, ?, ?, ? WHERE ' + GUARDA +
  ' ON CONFLICT(gabinete_id, empresa_id, chave) DO UPDATE SET data = excluded.data, rev = excluded.rev';
const DEL_FECHO =
  'DELETE FROM contab_fechos WHERE gabinete_id = ? AND empresa_id = ? AND chave = ? AND ' + GUARDA;

const INS_CHANGE =
  "INSERT INTO change_log (gabinete_id, col, doc_id, op, updated_at) SELECT ?, 'contabilidade', ?, 'set', ? WHERE " + GUARDA;

export const SQL_CONTAB = {
  SEL_CONFIG, SEL_LANC, SEL_LANC_DELTA, SEL_AUD, SEL_AUD_DELTA, SEL_FECHOS, SEL_FECHOS_DELTA,
  INS_CONFIG, UPD_CONFIG, GUARDA,
  INS_LANC, UPS_LANC, DEL_LANC, INS_AUD, UPS_AUD, DEL_AUD, INS_FECHO, UPS_FECHO, DEL_FECHO, INS_CHANGE,
} as const;

/** Teto de instruções num restauro atómico (protege contra backups gigantes). */
export const MAX_STMTS_RESTAURO = 4000;

// ── Leitura / normalização ───────────────────────────────────────────────────

/** Remove o campo interno `_commitId` da config (nunca sai pela API). */
function lerConfig(raw: unknown): Record<string, unknown> {
  const parsed = parseJson<unknown>(raw, {});
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, unknown> = { ...(parsed as Record<string, unknown>) };
  delete out[CAMPO_COMMIT];
  return out;
}

function serializarConfig(
  contab: ContabilidadeEmpresa,
  uid: string,
  agoraMs: number,
  commitId: string,
): string {
  const config: ContabD1Config & { _uid: string; _atualizadoEm: number; _commitId: string } = {
    versao: contab.versao,
    empresaId: contab.empresaId,
    exercicio: contab.exercicio,
    taxonomia: contab.taxonomia,
    contas: contab.contas,
    diarios: contab.diarios,
    saldosAbertura: contab.saldosAbertura,
    configSaft: contab.configSaft,
    atualizadoEm: contab.atualizadoEm,
    _uid: uid,
    _atualizadoEm: agoraMs,
    _commitId: commitId,
  };
  return JSON.stringify(config);
}

export function lancamentoDeLinha(row: { id: unknown; data: unknown }): LancamentoContabil {
  const l = parseJson<Record<string, unknown>>(row.data, {});
  return { ...l, id: String(row.id ?? l.id ?? '') } as unknown as LancamentoContabil;
}

export function auditoriaDeLinha(row: { id: unknown; data: unknown }): EventoAuditoriaContabil {
  const ev = parseJson<Record<string, unknown>>(row.data, {});
  return { ...ev, id: String(row.id ?? ev.id ?? '') } as unknown as EventoAuditoriaContabil;
}

export function fechoDeLinha(row: { chave: unknown; data: unknown }): Record<string, unknown> {
  const f = parseJson<Record<string, unknown>>(row.data, {});
  return { ...f, chave: String(row.chave ?? f.chave ?? '') };
}

function normalizarContabD1(
  config: Record<string, unknown>,
  empresaId: string,
  lancRows: Array<{ id: unknown; data: unknown }>,
  audRows: Array<{ id: unknown; data: unknown }>,
  fechoRows: Array<{ chave: unknown; data: unknown }>,
): ContabilidadeEmpresa {
  const lancamentos = lancRows
    .map(lancamentoDeLinha)
    .sort((a, b) => ((Number(a.criadoEm) || 0) - (Number(b.criadoEm) || 0)) || a.id.localeCompare(b.id));

  const auditoria = audRows
    .map(auditoriaDeLinha)
    .sort((a, b) => ((Number(a.em) || 0) - (Number(b.em) || 0)) || a.id.localeCompare(b.id));

  const periodosFechados: Record<string, PeriodoFechado> = {};
  for (const row of fechoRows) {
    const chave = String(row.chave ?? '');
    if (!chave) continue;
    const f = parseJson<Partial<PeriodoFechado>>(row.data, {});
    periodosFechados[chave] = {
      fechadoEm: typeof f.fechadoEm === 'number' ? f.fechadoEm : 0,
      fechadoPor: typeof f.fechadoPor === 'string' ? f.fechadoPor : '',
    };
  }

  return {
    versao: VERSAO_CONTABILIDADE,
    empresaId,
    exercicio: config.exercicio as DadosExercicio,
    taxonomia: config.taxonomia as TaxonomiaSaft,
    contas: (config.contas as ContabilidadeEmpresa['contas']) || [],
    diarios: (config.diarios as ContabilidadeEmpresa['diarios']) || [],
    saldosAbertura: (config.saldosAbertura as ContabilidadeEmpresa['saldosAbertura']) || {},
    lancamentos,
    periodosFechados,
    auditoria,
    configSaft: config.configSaft as ConfigSaft,
    atualizadoEm: typeof config.atualizadoEm === 'number' ? config.atualizadoEm : 0,
  };
}

/** Lê o estado completo da empresa (config + lançamentos + auditoria + fechos). */
export async function carregarEstadoRemotoD1(
  db: D1Like,
  gabineteId: string,
  empresaId: string,
): Promise<EstadoRemotoD1> {
  const cfg = await db.prepare(SEL_CONFIG).bind(gabineteId, empresaId).first<LinhaConfigD1>();
  if (!cfg) {
    return { gabineteId, empresaId, contab: null, rev: 0, reset: 0 };
  }
  const [lanc, aud, fech] = await Promise.all([
    db.prepare(SEL_LANC).bind(gabineteId, empresaId).all<LinhaLancamentoD1>(),
    db.prepare(SEL_AUD).bind(gabineteId, empresaId).all<LinhaAuditoriaD1>(),
    db.prepare(SEL_FECHOS).bind(gabineteId, empresaId).all<LinhaFechoD1>(),
  ]);
  const rev = Math.max(1, Number(cfg.rev) || 1);
  const reset = Number(cfg.reset) ? 1 : 0;
  return {
    gabineteId,
    empresaId,
    contab: normalizarContabD1(
      lerConfig(cfg.data),
      empresaId,
      lanc.results || [],
      aud.results || [],
      fech.results || [],
    ),
    rev,
    reset,
  };
}

export interface EstadoContabilidadeD1 {
  config: Record<string, unknown> | null;
  lancamentos: Array<Record<string, unknown>>;
  auditoria: Array<Record<string, unknown>>;
  fechos: Record<string, Record<string, unknown>>;
  rev: number;
  reset: number;
}

/**
 * Leitura para `GET /api/contabilidade`.
 *  - `desde === null`: estado completo `{config, lancamentos[], auditoria[], fechos{}, rev, reset}`.
 *  - `desde = N`: só linhas com `rev > N` (lançamentos, auditoria e fechos alterados)
 *    + `config` + `rev` + `reset` (1 quando é preciso o cliente recarregar tudo:
 *    houve restauro depois de `desde`, ou o cliente está à frente da base).
 */
export async function lerContabilidadeD1(
  db: D1Like,
  gabineteId: string,
  empresaId: string,
  desde: number | null = null,
): Promise<EstadoContabilidadeD1> {
  const cfg = await db.prepare(SEL_CONFIG).bind(gabineteId, empresaId).first<LinhaConfigD1>();
  const rev = cfg ? Math.max(1, Number(cfg.rev) || 1) : 0;
  const resetStored = cfg && Number(cfg.reset) ? 1 : 0;
  const delta = desde !== null;

  const [lanc, aud, fech] = cfg
    ? await Promise.all([
      delta
        ? db.prepare(SEL_LANC_DELTA).bind(gabineteId, empresaId, desde).all<LinhaLancamentoD1>()
        : db.prepare(SEL_LANC).bind(gabineteId, empresaId).all<LinhaLancamentoD1>(),
      delta
        ? db.prepare(SEL_AUD_DELTA).bind(gabineteId, empresaId, desde).all<LinhaAuditoriaD1>()
        : db.prepare(SEL_AUD).bind(gabineteId, empresaId).all<LinhaAuditoriaD1>(),
      delta
        ? db.prepare(SEL_FECHOS_DELTA).bind(gabineteId, empresaId, desde).all<LinhaFechoD1>()
        : db.prepare(SEL_FECHOS).bind(gabineteId, empresaId).all<LinhaFechoD1>(),
    ])
    : [{ results: [] as LinhaLancamentoD1[] }, { results: [] as LinhaAuditoriaD1[] }, { results: [] as LinhaFechoD1[] }];

  const lancamentos = (lanc.results || [])
    .map((r): Record<string, unknown> => ({ ...parseJson<Record<string, unknown>>(r.data, {}), id: String(r.id) }))
    .sort((a, b) => ((Number(a.criadoEm) || 0) - (Number(b.criadoEm) || 0)) || String(a.id).localeCompare(String(b.id)));

  const auditoria = (aud.results || [])
    .map((r): Record<string, unknown> => ({ ...parseJson<Record<string, unknown>>(r.data, {}), id: String(r.id) }))
    .sort((a, b) => ((Number(a.em) || 0) - (Number(b.em) || 0)) || String(a.id).localeCompare(String(b.id)));

  const fechos: Record<string, Record<string, unknown>> = {};
  for (const r of fech.results || []) {
    const chave = String(r.chave ?? '');
    if (!chave) continue;
    fechos[chave] = fechoDeLinha(r);
  }

  let reset: number;
  if (!delta) {
    reset = resetStored;
  } else if (rev === 0) {
    reset = desde > 0 ? 1 : 0;
  } else if (desde > rev) {
    reset = 1;
  } else {
    reset = resetStored === 1 && desde < rev ? 1 : 0;
  }

  return {
    config: cfg ? lerConfig(cfg.data) : null,
    lancamentos,
    auditoria,
    fechos,
    rev,
    reset,
  };
}

// ── Escrita ──────────────────────────────────────────────────────────────────

function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(',')}]`;
  if (v && typeof v === 'object') {
    const obj = v as Record<string, unknown>;
    const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonico(obj[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

function semMetaUid(v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
  const out: Record<string, unknown> = { ...(v as Record<string, unknown>) };
  delete out._uid;
  return out;
}

function iguais(a: unknown, b: unknown): boolean {
  return canonico(semMetaUid(a)) === canonico(semMetaUid(b));
}

/**
 * Invariante append-only para ações normais: lançamentos, auditoria e fechos
 * existentes não podem desaparecer nem mudar de conteúdo. Qualquer violação
 * aborta antes de tocar na D1.
 */
export function validarAppendOnly(
  antes: ContabilidadeEmpresa | null,
  depois: ContabilidadeEmpresa,
): void {
  const antesLanc = new Map((antes?.lancamentos ?? []).map((l) => [l.id, l]));
  const depoisLanc = new Map(depois.lancamentos.map((l) => [l.id, l]));
  for (const [id, l] of antesLanc) {
    const novo = depoisLanc.get(id);
    if (!novo || !iguais(l, novo)) throw new Error('violacao_append_only: lancamento');
  }
  const antesAud = new Map((antes?.auditoria ?? []).map((e) => [e.id, e]));
  const depoisAud = new Map(depois.auditoria.map((e) => [e.id, e]));
  for (const [id, ev] of antesAud) {
    const novo = depoisAud.get(id);
    if (!novo || !iguais(ev, novo)) throw new Error('violacao_append_only: auditoria');
  }
  const antesFechos = antes?.periodosFechados ?? {};
  for (const [chave, f] of Object.entries(antesFechos)) {
    if (!Object.prototype.hasOwnProperty.call(depois.periodosFechados ?? {}, chave)
      || !iguais(f, depois.periodosFechados[chave])) {
      throw new Error('violacao_append_only: fecho');
    }
  }
}

export interface EntradaGravacaoD1 {
  gabineteId: string;
  empresaId: string;
  /** Estado lido antes de calcular `depois` (dá o `rev` esperado e o conteúdo anterior). */
  estado: EstadoRemotoD1;
  depois: ContabilidadeEmpresa;
  uid: string;
  agoraMs: number;
  /** true apenas para a ação `restaurar`. */
  restauro?: boolean;
}

export interface ResultadoGravacaoD1 {
  rev: number;
  reset: number;
}

/**
 * Grava uma ação (normal ou restauro) num único `D1 batch` atómico com guarda
 * de `rev`. Em conflito, nada é escrito e lança `ConflitoRevD1`.
 */
export async function gravarAcaoD1(
  db: D1Like,
  entrada: EntradaGravacaoD1,
): Promise<ResultadoGravacaoD1> {
  const { gabineteId, empresaId, estado, depois, uid, agoraMs } = entrada;
  const restauro = entrada.restauro === true;
  const antes = estado.contab;

  if (!restauro) {
    validarAppendOnly(antes, depois);
  } else {
    // Mesmo no restauro os dados têm de ser coerentes com o estado final e a
    // auditoria atual nunca pode desaparecer (o chamador junta atual + backup).
    if (depois.empresaId !== empresaId) throw new Error('restauro_empresa_invalida');
    const audFinal = new Set(depois.auditoria.map((e) => e.id));
    for (const ev of antes?.auditoria ?? []) {
      if (!audFinal.has(ev.id)) throw new Error('restauro_remove_auditoria');
    }
  }

  const commitId = crypto.randomUUID();
  const revAnterior = Math.max(0, Math.trunc(Number(estado.rev) || 0));
  const novoRev = revAnterior + 1;
  const novoReset = restauro ? 1 : (Number(estado.reset) ? 1 : 0);
  const dataConfig = serializarConfig(depois, uid, agoraMs, commitId);
  const guarda = [gabineteId, empresaId, commitId, novoRev];

  const stmts: D1Stmt[] = [];
  // 1. Config: UPDATE condicional ao rev lido, ou INSERT (primeira vez) sem sobrescrever.
  if (revAnterior === 0) {
    stmts.push(
      db.prepare(INS_CONFIG).bind(gabineteId, empresaId, dataConfig, novoRev, novoReset, agoraMs, uid),
    );
  } else {
    stmts.push(
      db.prepare(UPD_CONFIG).bind(dataConfig, novoRev, novoReset, agoraMs, uid, gabineteId, empresaId, revAnterior),
    );
  }

  const antesLanc = new Map((antes?.lancamentos ?? []).map((l) => [l.id, l]));
  const depoisLanc = new Map(depois.lancamentos.map((l) => [l.id, l]));
  const antesAud = new Map((antes?.auditoria ?? []).map((e) => [e.id, e]));
  const depoisAud = new Map(depois.auditoria.map((e) => [e.id, e]));
  const antesFechos = antes?.periodosFechados ?? {};
  const depoisFechos = depois.periodosFechados ?? {};

  // 2. Lançamentos (append-only fora do restauro; nunca INSERT OR REPLACE).
  for (const l of depoisLanc.values()) {
    const data = JSON.stringify({ ...l, _uid: uid });
    const criadoEm = Number(l.criadoEm) || 0;
    if (restauro) {
      stmts.push(
        db.prepare(UPS_LANC).bind(gabineteId, empresaId, l.id, data, criadoEm, novoRev, ...guarda),
      );
    } else if (!antesLanc.has(l.id)) {
      stmts.push(
        db.prepare(INS_LANC).bind(gabineteId, empresaId, l.id, data, criadoEm, novoRev, ...guarda),
      );
    }
  }
  if (restauro) {
    for (const id of antesLanc.keys()) {
      if (!depoisLanc.has(id)) {
        stmts.push(db.prepare(DEL_LANC).bind(gabineteId, empresaId, id, ...guarda));
      }
    }
  }

  // 3. Auditoria (idem; no restauro o chamador já preserva o histórico atual + backup).
  for (const ev of depoisAud.values()) {
    const data = JSON.stringify({ ...ev, _uid: uid });
    const em = Number(ev.em) || 0;
    if (restauro) {
      stmts.push(
        db.prepare(UPS_AUD).bind(gabineteId, empresaId, ev.id, data, em, novoRev, ...guarda),
      );
    } else if (!antesAud.has(ev.id)) {
      stmts.push(
        db.prepare(INS_AUD).bind(gabineteId, empresaId, ev.id, data, em, novoRev, ...guarda),
      );
    }
  }
  if (restauro) {
    for (const id of antesAud.keys()) {
      if (!depoisAud.has(id)) {
        stmts.push(db.prepare(DEL_AUD).bind(gabineteId, empresaId, id, ...guarda));
      }
    }
  }

  // 4. Fechos.
  for (const [chave, f] of Object.entries(depoisFechos)) {
    const data = JSON.stringify({ chave, fechadoEm: f.fechadoEm, fechadoPor: f.fechadoPor, _uid: uid });
    if (restauro) {
      stmts.push(
        db.prepare(UPS_FECHO).bind(gabineteId, empresaId, chave, data, novoRev, ...guarda),
      );
    } else if (!Object.prototype.hasOwnProperty.call(antesFechos, chave)) {
      stmts.push(
        db.prepare(INS_FECHO).bind(gabineteId, empresaId, chave, data, novoRev, ...guarda),
      );
    }
  }
  if (restauro) {
    for (const chave of Object.keys(antesFechos)) {
      if (!Object.prototype.hasOwnProperty.call(depoisFechos, chave)) {
        stmts.push(db.prepare(DEL_FECHO).bind(gabineteId, empresaId, chave, ...guarda));
      }
    }
  }

  // 5. change_log (feed do cliente).
  stmts.push(
    db.prepare(INS_CHANGE).bind(gabineteId, empresaId, agoraMs, ...guarda),
  );

  if (stmts.length > MAX_STMTS_RESTAURO) {
    throw new Error('restauro_demasiado_grande');
  }

  const res = await d1Batch(db, stmts);
  const mudouConfig = Number(res[0]?.meta?.changes ?? 0);
  if (mudouConfig !== 1) {
    const atual = await db.prepare(SEL_CONFIG).bind(gabineteId, empresaId).first<LinhaConfigD1>().catch(() => null);
    throw new ConflitoRevD1(atual ? Number(atual.rev) || undefined : undefined);
  }
  return { rev: novoRev, reset: novoReset };
}
