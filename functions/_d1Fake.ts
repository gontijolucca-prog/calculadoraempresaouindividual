/**
 * D1 em memória para testes das Functions (padrão de _ticketsDbFake.ts).
 * Suporta APENAS as consultas usadas por _acessoD1.ts, api/db.ts e api/backend.ts;
 * implementa `batch` com rollback (atomicidade) e `changes()` para o change_log.
 */
import type { D1Like, D1Stmt, D1BatchResult } from './_d1';
import type { GabineteMeta } from './_acessoD1';

type Row = Record<string, unknown>;

interface SnapshotEstado {
  gabinetes: Map<string, Row>;
  gabMembros: Row[];
  gabCargos: Row[];
  gabDocs: Map<string, Row>;
  gabSettings: Map<string, Row>;
  empresaSnapshots: Map<string, Row>;
  empresaChunks: Map<string, Row>;
  publicPropostas: Map<string, Row>;
  notasReuniao: Map<string, Row>;
  authEvents: Map<string, Row>;
  auditEvents: Map<string, Row>;
  erros: Map<string, Row>;
  changeLog: Row[];
  meta: Map<string, string>;
  backendConfig: Map<string, Row>;
  employeeProfiles: Map<string, Row>;
  employeeCredentials: Map<string, Row>;
  employeeLoginIndexes: Map<string, Row>;
  contabConfig: Map<string, Row>;
  contabLanc: Map<string, Row>;
  contabAud: Map<string, Row>;
  contabFechos: Map<string, Row>;
  seq: number;
  lastChanges: number;
}

const chaveDoc = (gid: unknown, col: unknown, id: unknown) => `${String(gid)}\u0001${String(col)}\u0001${String(id)}`;
const chavePar = (gid: unknown, eid: unknown) => `${String(gid)}\u0001${String(eid)}`;
const chaveTri = (gid: unknown, eid: unknown, id: unknown) => `${String(gid)}\u0001${String(eid)}\u0001${String(id)}`;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)) as T);

export class FakeD1 implements D1Like {
  gabinetes = new Map<string, Row>();
  gabMembros: Row[] = [];
  gabCargos: Row[] = [];
  gabDocs = new Map<string, Row>();
  gabSettings = new Map<string, Row>();
  empresaSnapshots = new Map<string, Row>();
  empresaChunks = new Map<string, Row>();
  publicPropostas = new Map<string, Row>();
  notasReuniao = new Map<string, Row>();
  authEvents = new Map<string, Row>();
  auditEvents = new Map<string, Row>();
  erros = new Map<string, Row>();
  changeLog: Row[] = [];
  meta = new Map<string, string>();
  backendConfig = new Map<string, Row>();
  employeeProfiles = new Map<string, Row>();
  employeeCredentials = new Map<string, Row>();
  employeeLoginIndexes = new Map<string, Row>();
  contabConfig = new Map<string, Row>();
  contabLanc = new Map<string, Row>();
  contabAud = new Map<string, Row>();
  contabFechos = new Map<string, Row>();
  seq = 0;
  lastChanges = 0;
  /** Gancho de teste: corre no início do próximo `batch()` (simula outra escrita concorrente entre o SELECT e o lote). */
  aoAntesDoBatch: (() => void) | null = null;
  /** Gancho de teste: corre no próximo `batch()` depois de executar as instruções (simula erro/falha a meio). */
  aposExecutarBatch: (() => void) | null = null;

  // ── Helpers de teste ──
  semearGabinete(meta: GabineteMeta): void {
    this.gabinetes.set(meta.id, {
      id: meta.id, nome: meta.nome, nif: meta.nif ?? null, owner_uid: meta.ownerUid,
      owner_email: meta.ownerEmail, created_at: meta.createdAt, updated_at: meta.updatedAt,
      extra: JSON.stringify(meta.extra || {}),
    });
    for (const uid of meta.memberUids) {
      const m = meta.members?.[uid];
      this.gabMembros.push({
        gabinete_id: meta.id, uid, role: String(m?.role || 'contabilista'),
        email: String(m?.email || ''), added_at: Number(m?.addedAt) || 0,
      });
    }
    for (const [roleId, cr] of Object.entries(meta.customRoles || {})) {
      this.gabCargos.push({
        gabinete_id: meta.id, role_id: roleId, nome: cr.nome,
        permissoes: JSON.stringify(cr.permissoes || []),
        created_at: cr.createdAt ?? null, created_by: cr.createdBy ?? null,
      });
    }
  }

  semearDoc(gid: string, col: string, id: string, data: Record<string, unknown>, updatedAt = Date.now()): void {
    this.gabDocs.set(chaveDoc(gid, col, id), {
      gabinete_id: gid, col, id, data: JSON.stringify(data), updated_at: updatedAt, updated_by: null,
    });
  }

  docsDe(gid: string, col: string): Row[] {
    return [...this.gabDocs.values()].filter((r) => r.gabinete_id === gid && r.col === col).map((r) => clone(r));
  }

  doc(gid: string, col: string, id: string): Row | undefined {
    const r = this.gabDocs.get(chaveDoc(gid, col, id));
    return r ? clone(r) : undefined;
  }

  semearBackend(gid: string, backend: 'firestore' | 'd1'): void {
    this.backendConfig.set(gid, { gabinete_id: gid, backend, atualizado_em: Date.now() });
  }

  semearPerfilTecnico(
    uid: string,
    perfil: {
      credentialId?: string | null;
      gabineteId?: string | null;
      status?: string | null;
      nome?: string | null;
      email?: string | null;
      role?: string | null;
      createdAt?: number | null;
      updatedAt?: number | null;
      data?: Record<string, unknown> | null;
    },
  ): void {
    this.employeeProfiles.set(uid, {
      uid,
      credential_id: perfil.credentialId ?? null,
      gabinete_id: perfil.gabineteId ?? null,
      status: perfil.status ?? null,
      nome: perfil.nome ?? null,
      email: perfil.email ?? null,
      role: perfil.role ?? null,
      created_at: perfil.createdAt ?? null,
      updated_at: perfil.updatedAt ?? null,
      data: perfil.data ? JSON.stringify(perfil.data) : null,
    });
  }

  /** Semeia a carteira de empresas em chunks de 20 (sem change_log; para testes de GET). */
  semearEmpresas(gid: string, list: unknown[], updatedAt: number): void {
    const chunks = Math.ceil(list.length / 20);
    for (let i = 0; i < chunks; i++) {
      this.empresaChunks.set(chaveDoc(gid, 'empresas', i), {
        gabinete_id: gid, idx: i, list_json: JSON.stringify(list.slice(i * 20, i * 20 + 20)), updated_at: updatedAt,
      });
    }
    this.empresaSnapshots.set(gid, { gabinete_id: gid, updated_at: updatedAt, chunks, seq: 0 });
  }

  semearCredencial(cred: Record<string, unknown>): void {
    const id = String(cred.credentialId || '');
    this.employeeCredentials.set(id, {
      credential_id: id,
      gabinete_id: String(cred.gabineteId || ''),
      uid: String(cred.uid || ''),
      nome: String(cred.nome || ''),
      email: String(cred.email || ''),
      email_hash: String(cred.emailHash || ''),
      role: String(cred.role || ''),
      status: String(cred.status || ''),
      normal_uid: cred.normalUid ?? null,
      created_at: cred.createdAt ?? null,
      updated_at: cred.updatedAt ?? null,
      data: JSON.stringify(cred),
    });
  }

  semearIndice(emailHash: string, email: string, credentialIds: string[]): void {
    this.employeeLoginIndexes.set(emailHash, {
      email_hash: emailHash,
      email,
      credential_ids: JSON.stringify(credentialIds),
      updated_at: Date.now(),
    });
  }

  private snapshotContabConfigOk(
    gid: unknown,
    eid: unknown,
    commitId: unknown,
    rev: unknown,
  ): boolean {
    const row = this.contabConfig.get(chavePar(gid, eid));
    if (!row || Number(row.rev) !== Number(rev)) return false;
    let data: Record<string, unknown>;
    try { data = JSON.parse(String(row.data || '{}')) as Record<string, unknown>; } catch { return false; }
    return !!data && data._commitId === commitId;
  }

  // ── D1Like ──
  prepare(sql: string): D1Stmt {
    return new FakeStmt(this, sql);
  }

  async batch<T = unknown>(statements: D1Stmt[]): Promise<T[]> {
    if (this.aoAntesDoBatch) {
      const gancho = this.aoAntesDoBatch;
      this.aoAntesDoBatch = null;
      gancho();
    }
    const snap = this.tirarSnapshot();
    try {
      const out: D1BatchResult[] = [];
      for (const s of statements) {
        if (!(s instanceof FakeStmt)) throw new Error('stmt não pertence ao FakeD1');
        const changes = s.executarRun();
        out.push({ success: true, meta: { changes } });
      }
      if (this.aposExecutarBatch) {
        const gancho = this.aposExecutarBatch;
        this.aposExecutarBatch = null;
        try { gancho(); } catch (e) { this.repormosSnapshot(snap); throw e; }
      }
      return out as unknown as T[];
    } catch (e) {
      this.repormosSnapshot(snap);
      throw e;
    }
  }

  private tirarSnapshot(): SnapshotEstado {
    return {
      gabinetes: new Map([...this.gabinetes].map(([k, v]) => [k, clone(v)])),
      gabMembros: clone(this.gabMembros),
      gabCargos: clone(this.gabCargos),
      gabDocs: new Map([...this.gabDocs].map(([k, v]) => [k, clone(v)])),
      gabSettings: new Map([...this.gabSettings].map(([k, v]) => [k, clone(v)])),
      empresaSnapshots: new Map([...this.empresaSnapshots].map(([k, v]) => [k, clone(v)])),
      empresaChunks: new Map([...this.empresaChunks].map(([k, v]) => [k, clone(v)])),
      publicPropostas: new Map([...this.publicPropostas].map(([k, v]) => [k, clone(v)])),
      notasReuniao: new Map([...this.notasReuniao].map(([k, v]) => [k, clone(v)])),
      authEvents: new Map([...this.authEvents].map(([k, v]) => [k, clone(v)])),
      auditEvents: new Map([...this.auditEvents].map(([k, v]) => [k, clone(v)])),
      erros: new Map([...this.erros].map(([k, v]) => [k, clone(v)])),
      changeLog: clone(this.changeLog),
      meta: new Map(this.meta),
      backendConfig: new Map([...this.backendConfig].map(([k, v]) => [k, clone(v)])),
      employeeProfiles: new Map([...this.employeeProfiles].map(([k, v]) => [k, clone(v)])),
      employeeCredentials: new Map([...this.employeeCredentials].map(([k, v]) => [k, clone(v)])),
      employeeLoginIndexes: new Map([...this.employeeLoginIndexes].map(([k, v]) => [k, clone(v)])),
      contabConfig: new Map([...this.contabConfig].map(([k, v]) => [k, clone(v)])),
      contabLanc: new Map([...this.contabLanc].map(([k, v]) => [k, clone(v)])),
      contabAud: new Map([...this.contabAud].map(([k, v]) => [k, clone(v)])),
      contabFechos: new Map([...this.contabFechos].map(([k, v]) => [k, clone(v)])),
      seq: this.seq,
      lastChanges: this.lastChanges,
    };
  }

  private repormosSnapshot(s: SnapshotEstado): void {
    this.gabinetes = s.gabinetes;
    this.gabMembros = s.gabMembros;
    this.gabCargos = s.gabCargos;
    this.gabDocs = s.gabDocs;
    this.gabSettings = s.gabSettings;
    this.empresaSnapshots = s.empresaSnapshots;
    this.empresaChunks = s.empresaChunks;
    this.publicPropostas = s.publicPropostas;
    this.notasReuniao = s.notasReuniao;
    this.authEvents = s.authEvents;
    this.auditEvents = s.auditEvents;
    this.erros = s.erros;
    this.changeLog = s.changeLog;
    this.meta = s.meta;
    this.backendConfig = s.backendConfig;
    this.employeeProfiles = s.employeeProfiles;
    this.employeeCredentials = s.employeeCredentials;
    this.employeeLoginIndexes = s.employeeLoginIndexes;
    this.contabConfig = s.contabConfig;
    this.contabLanc = s.contabLanc;
    this.contabAud = s.contabAud;
    this.contabFechos = s.contabFechos;
    this.seq = s.seq;
    this.lastChanges = s.lastChanges;
  }

  private linhasContab(map: Map<string, Row>, ql: string, p: unknown[], campoOrdem: string, campoId: string): Row[] {
    const delta = ql.includes('and rev > ?');
    const rows = [...map.values()].filter((r) =>
      r.gabinete_id === p[0] && r.empresa_id === p[1] && (!delta || Number(r.rev) > Number(p[2])));
    rows.sort((a, b) => (Number(a[campoOrdem]) - Number(b[campoOrdem])) || cmp(String(a[campoId]), String(b[campoId])));
    return rows.map((r) => ({ id: r.id, data: r.data, [campoOrdem]: r[campoOrdem], rev: r.rev }));
  }

  // ── Execução ──
  executarSelect(q: string, p: unknown[]): Row[] {
    const ql = q.toLowerCase();

    if (ql.startsWith('select id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra from gabinetes where id = ?')) {
      const r = this.gabinetes.get(String(p[0]));
      return r ? [{ ...r }] : [];
    }
    if (ql.startsWith('select uid, role, email, added_at from gab_membros where gabinete_id = ?')) {
      return this.gabMembros.filter((r) => r.gabinete_id === p[0]).map((r) => ({ ...r }));
    }
    if (ql.startsWith('select role_id, nome, permissoes, created_at, created_by from gab_custom_roles where gabinete_id = ?')) {
      return this.gabCargos.filter((r) => r.gabinete_id === p[0]).map((r) => ({ ...r }));
    }
    if (ql.startsWith('select ') && ql.includes(' from gab_docs where gabinete_id = ? and col = ? and id = ?')) {
      const cols = ql.slice('select '.length, ql.indexOf(' from gab_docs')).split(',').map((s) => s.trim());
      const r = this.gabDocs.get(chaveDoc(p[0], p[1], p[2]));
      if (!r) return [];
      const out: Row = {};
      for (const c of cols) out[c] = r[c];
      return [out];
    }
    if (ql.startsWith('select col, id, data, updated_at from gab_docs where gabinete_id = ? and col in (')) {
      const inMatch = /col in \(([^)]+)\)/.exec(ql);
      if (!inMatch) return [];
      const nCols = (inMatch[1].match(/\?/g) || []).length;
      const gid = p[0];
      const cols = p.slice(1, 1 + nCols).map(String);
      let idx = 1 + nCols;
      let cursor: { c: string; i: string } | null = null;
      if (ql.includes('col > ?')) {
        cursor = { c: String(p[idx]), i: String(p[idx + 2]) };
        idx += 3;
      }
      const limit = Number(p[idx]);
      let rows = [...this.gabDocs.values()].filter((r) => r.gabinete_id === gid && cols.includes(String(r.col)));
      if (cursor) {
        rows = rows.filter((r) => cmp(String(r.col), cursor!.c) > 0 || (String(r.col) === cursor!.c && cmp(String(r.id), cursor!.i) > 0));
      }
      rows.sort((a, b) => cmp(String(a.col), String(b.col)) || cmp(String(a.id), String(b.id)));
      return rows.slice(0, limit).map((r) => ({ col: r.col, id: r.id, data: r.data, updated_at: r.updated_at }));
    }
    if (ql === 'select coalesce(max(seq), 0) as seq from change_log') {
      return [{ seq: this.seq }];
    }
    if (ql === 'select coalesce(max(seq), 0) as seq from change_log where gabinete_id = ?') {
      const rows = this.changeLog.filter((r) => r.gabinete_id === p[0]);
      return [{ seq: rows.reduce((m, r) => Math.max(m, Number(r.seq) || 0), 0) }];
    }
    if (ql.startsWith('select seq, col, doc_id, op, updated_at from change_log where gabinete_id = ? and seq > ? order by seq asc limit ?')) {
      const rows = this.changeLog
        .filter((r) => r.gabinete_id === p[0] && Number(r.seq) > Number(p[1]))
        .sort((a, b) => Number(a.seq) - Number(b.seq))
        .slice(0, Number(p[2]));
      return rows.map((r) => ({ seq: r.seq, col: r.col, doc_id: r.doc_id, op: r.op, updated_at: r.updated_at }));
    }
    if (ql === 'select value from meta where key = ?') {
      const k = String(p[0]);
      return this.meta.has(k) ? [{ value: this.meta.get(k) }] : [];
    }
    if (ql === 'select backend from backend_config where gabinete_id = ?') {
      const r = this.backendConfig.get(String(p[0]));
      return r ? [{ backend: r.backend }] : [];
    }
    if (ql === 'select uid, credential_id, gabinete_id, status from employee_profiles where uid = ?') {
      const r = this.employeeProfiles.get(String(p[0]));
      return r ? [{ uid: r.uid, credential_id: r.credential_id, gabinete_id: r.gabinete_id, status: r.status }] : [];
    }
    if (ql === 'select * from employee_profiles where uid = ?') {
      const r = this.employeeProfiles.get(String(p[0]));
      return r ? [clone(r)] : [];
    }
    if (ql === 'select * from employee_credentials where credential_id = ?') {
      const r = this.employeeCredentials.get(String(p[0]));
      return r ? [clone(r)] : [];
    }
    if (ql === 'select * from employee_login_indexes where email_hash = ?') {
      const r = this.employeeLoginIndexes.get(String(p[0]));
      return r ? [clone(r)] : [];
    }
    if (ql === 'select id, extra from gabinetes') {
      return [...this.gabinetes.values()].map((r) => ({ id: r.id, extra: r.extra }));
    }
    if (ql === 'select data, rev, reset from contab_config where gabinete_id = ? and empresa_id = ?') {
      const r = this.contabConfig.get(chavePar(p[0], p[1]));
      return r ? [{ data: r.data, rev: r.rev, reset: r.reset }] : [];
    }
    if (ql.startsWith('select id, data, criado_em, rev from contab_lancamentos where gabinete_id = ? and empresa_id = ?')) {
      return this.linhasContab(this.contabLanc, ql, p, 'criado_em', 'id');
    }
    if (ql.startsWith('select id, data, em, rev from contab_auditoria where gabinete_id = ? and empresa_id = ?')) {
      return this.linhasContab(this.contabAud, ql, p, 'em', 'id');
    }
    if (ql.startsWith('select chave, data, rev from contab_fechos where gabinete_id = ? and empresa_id = ?')) {
      const delta = ql.includes('and rev > ?');
      const rows = [...this.contabFechos.values()].filter((r) =>
        r.gabinete_id === p[0] && r.empresa_id === p[1] && (!delta || Number(r.rev) > Number(p[2])));
      rows.sort((a, b) => cmp(String(a.chave), String(b.chave)));
      return rows.map((r) => ({ chave: r.chave, data: r.data, rev: r.rev }));
    }
    // ── F3: novas tabelas ──
    if (ql === 'select id from gabinetes where owner_uid = ?') {
      return [...this.gabinetes.values()].filter((r) => r.owner_uid === p[0]).map((r) => ({ id: r.id }));
    }
    if (ql === 'select gabinete_id from gab_membros where uid = ?') {
      return this.gabMembros.filter((r) => r.uid === p[0]).map((r) => ({ gabinete_id: r.gabinete_id }));
    }
    if (ql === 'select valor, updated_at from gab_settings where gabinete_id = ? and chave = ?') {
      const r = this.gabSettings.get(chaveDoc(p[0], 'setting', p[1]));
      return r ? [{ valor: r.valor, updated_at: r.updated_at }] : [];
    }
    if (ql === 'select updated_at, chunks from empresa_snapshots where gabinete_id = ?') {
      const r = this.empresaSnapshots.get(String(p[0]));
      return r ? [{ updated_at: r.updated_at, chunks: r.chunks }] : [];
    }
    if (ql === 'select idx, list_json, updated_at from empresa_chunks where gabinete_id = ? order by idx asc') {
      return [...this.empresaChunks.values()]
        .filter((r) => r.gabinete_id === p[0])
        .sort((a, b) => Number(a.idx) - Number(b.idx))
        .map((r) => ({ idx: r.idx, list_json: r.list_json, updated_at: r.updated_at }));
    }
    if (ql === 'select owner_uid, expires_at, updated_at, payload from public_propostas where slug = ?') {
      const r = this.publicPropostas.get(String(p[0]));
      return r ? [{ ...r }] : [];
    }
    if (ql === 'select uid, credential_id, gabinete_id, nome, email, role, status, created_at, updated_at, data from employee_profiles where uid = ?') {
      const r = this.employeeProfiles.get(String(p[0]));
      return r ? [{ ...r }] : [];
    }
    if (ql === "select id, text, created_at from notas_reuniao where marcador = ? and trim(text) <> '' order by created_at desc limit ?") {
      return [...this.notasReuniao.values()]
        .filter((r) => r.marcador === p[0] && String(r.text ?? '').trim() !== '')
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))
        .slice(0, Number(p[1]))
        .map((r) => ({ id: r.id, text: r.text, created_at: r.created_at }));
    }
    if (ql === 'select id, msg, stack, url, build, resolvido, created_at from erros order by created_at desc limit ?') {
      return [...this.erros.values()]
        .sort((a, b) => Number(b.created_at) - Number(a.created_at))
        .slice(0, Number(p[0]))
        .map((r) => ({ id: r.id, msg: r.msg, stack: r.stack, url: r.url, build: r.build, resolvido: r.resolvido, created_at: r.created_at }));
    }
    if (ql === 'select id, uid, email, type, detail, empresa_id, ts, payload from audit_events where uid = ? order by ts desc, id desc limit ?') {
      return [...this.auditEvents.values()]
        .filter((r) => r.uid === p[0])
        .sort((a, b) => (Number(b.ts) - Number(a.ts)) || cmp(String(b.id), String(a.id)))
        .slice(0, Number(p[1]))
        .map((r) => ({ ...r }));
    }
    if (ql === 'select id, uid, email, type, detail, empresa_id, ts, payload from audit_events order by ts desc, id desc limit ?') {
      return [...this.auditEvents.values()]
        .sort((a, b) => (Number(b.ts) - Number(a.ts)) || cmp(String(b.id), String(a.id)))
        .slice(0, Number(p[0]))
        .map((r) => ({ ...r }));
    }
    throw new Error(`FakeD1: SELECT não suportado: ${q}`);
  }

  executarRun(q: string, p: unknown[]): number {
    const ql = q.toLowerCase();
    if (ql.startsWith('insert into gab_docs (gabinete_id, col, id, data, updated_at, updated_by) values (?, ?, ?, ?, ?, ?) on conflict(gabinete_id, col, id) do update set')) {
      const [gid, col, id, data, updatedAt, updatedBy] = p;
      const k = chaveDoc(gid, col, id);
      const existente = this.gabDocs.get(k);
      if (!existente) {
        this.gabDocs.set(k, { gabinete_id: gid, col, id, data, updated_at: updatedAt, updated_by: updatedBy });
        this.lastChanges = 1;
        return 1;
      }
      // Condição atómica de lixeira (espelha COALESCE(CAST(json_extract(gab_docs.data,'$.deletedAt') AS REAL),0) <= 0).
      if (ql.includes("json_extract(gab_docs.data, '$.deletedat')")) {
        const vivo = this.gabDocs.get(k);
        let deletedAt = 0;
        try { deletedAt = Number(JSON.parse(String(vivo?.data ?? '{}')).deletedAt) || 0; } catch { deletedAt = 0; }
        if (deletedAt > 0) {
          this.lastChanges = 0;
          return 0;
        }
      }
      if (Number(updatedAt) >= Number(existente.updated_at)) {
        this.gabDocs.set(k, { gabinete_id: gid, col, id, data, updated_at: updatedAt, updated_by: updatedBy });
        this.lastChanges = 1;
        return 1;
      }
      this.lastChanges = 0;
      return 0;
    }
    if (ql.startsWith('delete from gab_docs where gabinete_id = ? and col = ? and id = ?')) {
      const removed = this.gabDocs.delete(chaveDoc(p[0], p[1], p[2]));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    const m = /^insert into change_log \(gabinete_id, col, doc_id, op, updated_at\) select \?, \?, \?, '(set|delete)', \? where changes\(\) > 0$/.exec(ql);
    if (m) {
      if (this.lastChanges > 0) {
        this.seq += 1;
        this.changeLog.push({
          seq: this.seq, gabinete_id: p[0], col: p[1], doc_id: p[2], op: m[1], updated_at: p[3],
        });
        this.lastChanges = 1;
        return 1;
      }
      this.lastChanges = 0;
      return 0;
    }
    if (ql.startsWith('insert into meta (key, value) values (?, ?) on conflict(key) do update set value = excluded.value')) {
      this.meta.set(String(p[0]), String(p[1]));
      this.lastChanges = 1;
      return 1;
    }
    // ── F3: gabinetes / settings ──
    if (ql.startsWith('insert into gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict(id) do nothing')) {
      const id = String(p[0]);
      if (this.gabinetes.has(id)) { this.lastChanges = 0; return 0; }
      this.gabinetes.set(id, {
        id, nome: p[1], nif: p[2] ?? null, owner_uid: p[3], owner_email: p[4],
        created_at: p[5], updated_at: p[6], extra: p[7],
      });
      this.lastChanges = 1;
      return 1;
    }
    // ── Contabilidade (espelha _contabD1.ts) ──
    if (ql.startsWith('insert into contab_config (gabinete_id, empresa_id, data, rev, reset, updated_at, updated_by) values (?, ?, ?, ?, ?, ?, ?) on conflict(gabinete_id, empresa_id) do nothing')) {
      const [gid, eid, data, rev, reset, updatedAt, updatedBy] = p;
      const k = chavePar(gid, eid);
      if (this.contabConfig.has(k)) return 0;
      this.contabConfig.set(k, {
        gabinete_id: gid, empresa_id: eid, data, rev, reset, updated_at: updatedAt, updated_by: updatedBy,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into gab_membros (gabinete_id, uid, role, email, added_at) values (?, ?, ?, ?, ?) on conflict(gabinete_id, uid) do nothing')) {
      const idx = this.gabMembros.findIndex((r) => r.gabinete_id === p[0] && r.uid === p[1]);
      if (idx >= 0) { this.lastChanges = 0; return 0; }
      this.gabMembros.push({ gabinete_id: p[0], uid: p[1], role: p[2], email: p[3], added_at: p[4] });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into gab_membros (gabinete_id, uid, role, email, added_at) values (?, ?, ?, ?, ?) on conflict(gabinete_id, uid) do update set role = excluded.role, email = excluded.email')) {
      const idx = this.gabMembros.findIndex((r) => r.gabinete_id === p[0] && r.uid === p[1]);
      const row = { gabinete_id: p[0], uid: p[1], role: p[2], email: p[3], added_at: p[4] };
      if (idx >= 0) {
        this.gabMembros[idx] = { ...this.gabMembros[idx], ...row };
      } else {
        this.gabMembros.push(row);
      }
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('update contab_config set data = ?, rev = ?, reset = ?, updated_at = ?, updated_by = ? where gabinete_id = ? and empresa_id = ? and rev = ?')) {
      const [data, rev, reset, updatedAt, updatedBy, gid, eid, revEsperado] = p;
      const k = chavePar(gid, eid);
      const row = this.contabConfig.get(k);
      if (!row || Number(row.rev) !== Number(revEsperado)) { this.lastChanges = 0; return 0; }
      this.contabConfig.set(k, {
        gabinete_id: gid, empresa_id: eid, data, rev, reset, updated_at: updatedAt, updated_by: updatedBy,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into contab_lancamentos (gabinete_id, empresa_id, id, data, criado_em, rev) select ?, ?, ?, ?, ?, ? where (select rev from contab_config')) {
      const [gid, eid, id, data, criadoEm, rev, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const k = chaveTri(gid, eid, id);
      const upsert = ql.includes('on conflict(gabinete_id, empresa_id, id) do update set');
      if (this.contabLanc.has(k) && !upsert) throw new Error('FakeD1: UNIQUE constraint failed: contab_lancamentos');
      this.contabLanc.set(k, { gabinete_id: gid, empresa_id: eid, id, data, criado_em: criadoEm, rev });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from contab_lancamentos where gabinete_id = ? and empresa_id = ? and id = ? and (select rev from contab_config')) {
      const [gid, eid, id, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const removed = this.contabLanc.delete(chaveTri(gid, eid, id));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    if (ql.startsWith('insert into contab_auditoria (gabinete_id, empresa_id, id, data, em, rev) select ?, ?, ?, ?, ?, ? where (select rev from contab_config')) {
      const [gid, eid, id, data, em, rev, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const k = chaveTri(gid, eid, id);
      const upsert = ql.includes('on conflict(gabinete_id, empresa_id, id) do update set');
      if (this.contabAud.has(k) && !upsert) throw new Error('FakeD1: UNIQUE constraint failed: contab_auditoria');
      this.contabAud.set(k, { gabinete_id: gid, empresa_id: eid, id, data, em, rev });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from contab_auditoria where gabinete_id = ? and empresa_id = ? and id = ? and (select rev from contab_config')) {
      const [gid, eid, id, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const removed = this.contabAud.delete(chaveTri(gid, eid, id));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    if (ql.startsWith('insert into contab_fechos (gabinete_id, empresa_id, chave, data, rev) select ?, ?, ?, ?, ? where (select rev from contab_config')) {
      const [gid, eid, chave, data, rev, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const k = chaveTri(gid, eid, chave);
      const upsert = ql.includes('on conflict(gabinete_id, empresa_id, chave) do update set');
      if (this.contabFechos.has(k) && !upsert) throw new Error('FakeD1: UNIQUE constraint failed: contab_fechos');
      this.contabFechos.set(k, { gabinete_id: gid, empresa_id: eid, chave, data, rev });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from contab_fechos where gabinete_id = ? and empresa_id = ? and chave = ? and (select rev from contab_config')) {
      const [gid, eid, chave, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      const removed = this.contabFechos.delete(chaveTri(gid, eid, chave));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    if (ql.startsWith("insert into change_log (gabinete_id, col, doc_id, op, updated_at) select ?, 'contabilidade', ?, 'set', ? where (select rev from contab_config")) {
      const [gid, docId, updatedAt, ggid, geid, commitId, grev] = p;
      if (!this.snapshotContabConfigOk(ggid, geid, commitId, grev)) { this.lastChanges = 0; return 0; }
      this.seq += 1;
      this.changeLog.push({ seq: this.seq, gabinete_id: gid, col: 'contabilidade', doc_id: docId, op: 'set', updated_at: updatedAt });
      this.lastChanges = 1;
      return 1;
    }
    // ── Equipa / auditoria (espelha _equipaD1.ts) ──
    if (ql.startsWith('insert into gab_membros (gabinete_id, uid, role, email, added_at) values (?, ?, ?, ?, ?) on conflict(gabinete_id, uid) do update set role = excluded.role, email = excluded.email, added_at = excluded.added_at')) {
      const [gid, uid, role, email, addedAt] = p;
      const idx = this.gabMembros.findIndex((r) => r.gabinete_id === gid && r.uid === uid);
      const row = { gabinete_id: gid, uid, role, email, added_at: addedAt };
      if (idx >= 0) this.gabMembros[idx] = row; else this.gabMembros.push(row);
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from gab_membros where gabinete_id = ? and uid = ?')) {
      const antes = this.gabMembros.length;
      this.gabMembros = this.gabMembros.filter((r) => !(r.gabinete_id === p[0] && r.uid === p[1]));
      const changes = antes - this.gabMembros.length;
      this.lastChanges = changes;
      return changes;
    }
    if (ql.startsWith('update gab_membros set role = ? where gabinete_id = ? and uid = ?')) {
      const r = this.gabMembros.find((x) => x.gabinete_id === p[1] && x.uid === p[2]);
      if (!r) { this.lastChanges = 0; return 0; }
      r.role = p[0];
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('update gabinetes set updated_at = ?, extra = ? where id = ?')) {
      const r = this.gabinetes.get(String(p[2]));
      if (!r) { this.lastChanges = 0; return 0; }
      r.updated_at = p[0];
      r.extra = p[1];
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('update gabinetes set extra = ?, updated_at = ? where id = ?')) {
      const row = this.gabinetes.get(String(p[2]));
      if (!row) return 0;
      row.extra = p[0];
      row.updated_at = p[1];
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('update gabinetes set updated_at = ? where id = ?')) {
      const r = this.gabinetes.get(String(p[1]));
      if (!r) { this.lastChanges = 0; return 0; }
      r.updated_at = p[0];
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from gab_custom_roles where gabinete_id = ?')) {
      const antes = this.gabCargos.length;
      this.gabCargos = this.gabCargos.filter((r) => r.gabinete_id !== p[0]);
      const changes = antes - this.gabCargos.length;
      this.lastChanges = changes;
      return changes;
    }
    if (ql.startsWith('insert into gab_custom_roles (gabinete_id, role_id, nome, permissoes, created_at, created_by) values (?, ?, ?, ?, ?, ?)')) {
      if (this.gabCargos.some((r) => r.gabinete_id === p[0] && r.role_id === p[1])) throw new Error('FakeD1: PK duplicada em gab_custom_roles');
      this.gabCargos.push({
        gabinete_id: p[0], role_id: p[1], nome: p[2], permissoes: p[3],
        created_at: p[4] ?? null, created_by: p[5] ?? null,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into employee_credentials (credential_id, gabinete_id, uid, nome, email, email_hash, role, status, normal_uid, created_at, updated_at, data) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict(credential_id) do update set')) {
      const [credentialId, gabineteId, uid, nome, email, emailHash, role, status, normalUid, createdAt, updatedAt, data] = p;
      this.employeeCredentials.set(String(credentialId), {
        credential_id: credentialId, gabinete_id: gabineteId, uid, nome, email, email_hash: emailHash,
        role, status, normal_uid: normalUid, created_at: createdAt, updated_at: updatedAt, data,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into gab_settings (gabinete_id, chave, valor, updated_at) values (?, ?, ?, ?) on conflict(gabinete_id, chave) do update set valor = excluded.valor, updated_at = excluded.updated_at')) {
      this.gabSettings.set(chaveDoc(p[0], 'setting', p[1]), {
        gabinete_id: p[0], chave: p[1], valor: p[2], updated_at: p[3],
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from employee_credentials where credential_id = ?')) {
      const removed = this.employeeCredentials.delete(String(p[0]));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    if (ql.startsWith('insert into employee_login_indexes (email_hash, email, credential_ids, updated_at) values (?, ?, ?, ?) on conflict(email_hash) do update set email = excluded.email, credential_ids = excluded.credential_ids, updated_at = excluded.updated_at')) {
      const [emailHash, email, credentialIds, updatedAt] = p;
      this.employeeLoginIndexes.set(String(emailHash), {
        email_hash: emailHash, email, credential_ids: credentialIds, updated_at: updatedAt,
      });
      this.lastChanges = 1;
      return 1;
    }
    // ── F3: empresas ──
    if (ql.startsWith('delete from empresa_chunks where gabinete_id = ?')) {
      let changes = 0;
      for (const [k, r] of [...this.empresaChunks]) {
        if (r.gabinete_id === p[0]) { this.empresaChunks.delete(k); changes++; }
      }
      this.lastChanges = changes;
      return changes;
    }
    if (ql.startsWith('insert into empresa_chunks (gabinete_id, idx, list_json, updated_at) values (?, ?, ?, ?)')) {
      const idx = Number(p[1]);
      const k = chaveDoc(p[0], 'chunk', idx);
      if (this.empresaChunks.has(k)) throw new Error('FakeD1: PK duplicada em empresa_chunks');
      this.empresaChunks.set(k, { gabinete_id: p[0], idx, list_json: p[2], updated_at: p[3] });
      this.lastChanges = 1;
      return 1;
    }
    if (ql === "insert into change_log (gabinete_id, col, doc_id, op, updated_at) values (?, 'empresas', ?, 'set', ?)") {
      this.seq += 1;
      this.changeLog.push({ seq: this.seq, gabinete_id: p[0], col: 'empresas', doc_id: p[1], op: 'set', updated_at: p[2] });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into change_log (gabinete_id, col, doc_id, op, updated_at) values (?, ?, ?, ?, ?)')) {
      this.seq += 1;
      this.changeLog.push({ seq: this.seq, gabinete_id: p[0], col: p[1], doc_id: p[2], op: p[3], updated_at: p[4] });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into empresa_snapshots (gabinete_id, updated_at, chunks, seq) values (?, ?, ?, (select coalesce(max(seq), 0) from change_log where gabinete_id = ?)) on conflict(gabinete_id) do update set updated_at = excluded.updated_at, chunks = excluded.chunks, seq = excluded.seq')) {
      let maxSeq = 0;
      for (const r of this.changeLog) if (r.gabinete_id === p[3]) maxSeq = Math.max(maxSeq, Number(r.seq) || 0);
      this.empresaSnapshots.set(String(p[0]), {
        gabinete_id: p[0], updated_at: p[1], chunks: p[2], seq: maxSeq,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from employee_login_indexes where email_hash = ?')) {
      const removed = this.employeeLoginIndexes.delete(String(p[0]));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    if (ql.startsWith('insert into employee_profiles (uid, credential_id, gabinete_id, nome, email, role, status, created_at, updated_at, data) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict(uid) do update set')) {
      const [uid, credentialId, gabineteId, nome, email, role, status, createdAt, updatedAt, data] = p;
      this.employeeProfiles.set(String(uid), {
        uid, credential_id: credentialId, gabinete_id: gabineteId, nome, email, role, status,
        created_at: createdAt, updated_at: updatedAt, data,
      });
      this.lastChanges = 1;
      return 1;
    }
    // ── F3: propostas públicas ──
    if (ql.startsWith('insert into public_propostas (slug, owner_uid, expires_at, updated_at, payload) values (?, ?, ?, ?, ?) on conflict(slug) do update set owner_uid = excluded.owner_uid, expires_at = excluded.expires_at, updated_at = excluded.updated_at, payload = excluded.payload where public_propostas.owner_uid = excluded.owner_uid')) {
      const slug = String(p[0]);
      const existente = this.publicPropostas.get(slug);
      if (existente && existente.owner_uid !== p[1]) { this.lastChanges = 0; return 0; }
      this.publicPropostas.set(slug, {
        slug, owner_uid: p[1], expires_at: p[2], updated_at: p[3], payload: p[4],
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from public_propostas where slug = ? and owner_uid = ?')) {
      const r = this.publicPropostas.get(String(p[0]));
      if (!r || r.owner_uid !== p[1]) { this.lastChanges = 0; return 0; }
      this.publicPropostas.delete(String(p[0]));
      this.lastChanges = 1;
      return 1;
    }
    // ── F3: notas / erros / auditoria / auth_events ──
    if (ql.startsWith('insert into notas_reuniao (id, marcador, text, created_at, autor, atualizado, aprovado) values (?, ?, ?, ?, ?, 0, 0)')) {
      const id = String(p[0]);
      if (this.notasReuniao.has(id)) throw new Error('FakeD1: PK duplicada em notas_reuniao');
      this.notasReuniao.set(id, {
        id, marcador: p[1], text: p[2], created_at: p[3], autor: p[4], atualizado: 0, aprovado: 0,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into erros (id, msg, stack, url, ua, build, created_at, resolvido) values (?, ?, ?, ?, ?, ?, ?, 0)')) {
      const id = String(p[0]);
      if (this.erros.has(id)) throw new Error('FakeD1: PK duplicada em erros');
      this.erros.set(id, {
        id, msg: p[1], stack: p[2], url: p[3], ua: p[4], build: p[5], created_at: p[6], resolvido: 0,
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('update erros set resolvido = ? where id = ?')) {
      const r = this.erros.get(String(p[1]));
      if (!r) { this.lastChanges = 0; return 0; }
      r.resolvido = Number(p[0]) ? 1 : 0;
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into audit_events (id, uid, email, type, detail, empresa_id, ts, payload) values (?, ?, ?, ?, ?, ?, ?, ?) on conflict(id) do nothing')) {
      const id = String(p[0]);
      if (this.auditEvents.has(id)) { this.lastChanges = 0; return 0; }
      this.auditEvents.set(id, {
        id, uid: p[1], email: p[2], type: p[3], detail: p[4], empresa_id: p[5], ts: p[6], payload: p[7],
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('insert into auth_events (id, uid, email, type, at, verified, app) values (?, ?, ?, ?, ?, ?, ?)')) {
      const id = String(p[0]);
      if (this.authEvents.has(id)) throw new Error('FakeD1: PK duplicada em auth_events');
      this.authEvents.set(id, {
        id, uid: p[1], email: p[2], type: p[3], at: p[4], verified: p[5], app: p[6],
      });
      this.lastChanges = 1;
      return 1;
    }
    if (ql.startsWith('delete from employee_profiles where uid = ?')) {
      const removed = this.employeeProfiles.delete(String(p[0]));
      this.lastChanges = removed ? 1 : 0;
      return removed ? 1 : 0;
    }
    throw new Error(`FakeD1: instrução não suportada: ${q}`);
  }
}

class FakeStmt implements D1Stmt {
  constructor(
    private readonly db: FakeD1,
    readonly sql: string,
    private readonly params: unknown[] = [],
  ) {}

  bind(...values: unknown[]): D1Stmt {
    return new FakeStmt(this.db, this.sql, values);
  }

  async first<T = Row>(): Promise<T | null> {
    const rows = this.db.executarSelect(this.sql, this.params);
    return rows.length ? (rows[0] as T) : null;
  }

  async all<T = Row>(): Promise<{ results: T[] }> {
    return { results: this.db.executarSelect(this.sql, this.params) as T[] };
  }

  async run(): Promise<{ success: boolean; meta: { changes: number } }> {
    return { success: true, meta: { changes: this.executarRun() } };
  }

  executarRun(): number {
    return this.db.executarRun(this.sql, this.params);
  }
}
