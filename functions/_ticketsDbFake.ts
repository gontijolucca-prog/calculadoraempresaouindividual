import type { D1Like, D1Stmt } from './_ticketsDb';

type Row = Record<string, unknown>;

/** D1 em memória para testes (suporta apenas as consultas usadas em _ticketsDb/_errosDb). */
export class FakeD1 implements D1Like {
  tickets = new Map<string, Row>();
  erros = new Map<string, Row>();
  meta = new Map<string, string>();

  prepare(sql: string): D1Stmt {
    const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();
    let params: unknown[] = [];
    const stmt: D1Stmt = {
      bind: (...values: unknown[]) => {
        params = values;
        return stmt;
      },
      first: async <T = Row>() => this.first(q, params) as T | null,
      all: async <T = Row>() => ({ results: this.rows(q, params) as T[] }),
      run: async () => this.run(q, params),
    };
    return stmt;
  }

  private first(q: string, p: unknown[]): Row | null {
    if (q.startsWith('select * from tickets where id = ?')) {
      const row = this.tickets.get(String(p[0]));
      return row ? { ...row } : null;
    }
    if (q.startsWith('select * from erros where id = ?')) {
      const row = this.erros.get(String(p[0]));
      return row ? { ...row } : null;
    }
    if (q.startsWith('select value from meta where key = ?')) {
      const k = String(p[0]);
      return this.meta.has(k) ? { value: this.meta.get(k) } : null;
    }
    return null;
  }

  private rows(q: string, p: unknown[]): Row[] {
    if (q.startsWith('select * from erros order by')) {
      const erros = Array.from(this.erros.values()).map((r) => ({ ...r }));
      erros.sort((a, b) => Number(b.created_at) - Number(a.created_at));
      const limite = Number(p[p.length - 1]) || 100;
      return erros.slice(0, limite);
    }
    let rows = Array.from(this.tickets.values()).map((r) => ({ ...r }));
    if (q.startsWith('select * from tickets where uid = ?')) {
      rows = rows.filter((r) => r.uid === p[0]);
    } else if (!q.startsWith('select * from tickets order by')) {
      return [];
    }
    rows.sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    const limite = Number(p[p.length - 1]) || 500;
    return rows.slice(0, limite);
  }

  private run(q: string, p: unknown[]): { success: boolean; meta: { changes: number } } {
    if (q.startsWith('create table') || q.startsWith('create index')) return { success: true, meta: { changes: 0 } };
    if (q.startsWith('insert into meta')) {
      this.meta.set(String(p[0]), String(p[1]));
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith('insert or ignore into tickets') || q.startsWith('insert into tickets')) {
      const id = String(p[0]);
      if (this.tickets.has(id)) return { success: true, meta: { changes: 0 } };
      this.tickets.set(id, {
        id, tipo: p[1], title: p[2], detail: p[3], area: p[4] ?? null, autor: p[5] ?? null,
        uid: p[6] ?? null, vista: p[7] ?? null, createdAt: p[8], status: p[9], anexos: p[10],
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith('update tickets set status = ? where id = ?')) {
      const row = this.tickets.get(String(p[1]));
      if (!row) return { success: true, meta: { changes: 0 } };
      row.status = p[0];
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith('delete from tickets where id = ?')) {
      const existed = this.tickets.delete(String(p[0]));
      return { success: true, meta: { changes: existed ? 1 : 0 } };
    }
    if (q.startsWith('insert or ignore into erros') || q.startsWith('insert into erros')) {
      const id = String(p[0]);
      if (this.erros.has(id)) return { success: true, meta: { changes: 0 } };
      this.erros.set(id, {
        id, msg: p[1], stack: p[2] ?? '', url: p[3] ?? '', ua: p[4] ?? '', build: p[5] ?? '',
        created_at: p[6], resolvido: p[7] ?? 0,
      });
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith('update erros set resolvido = ? where id = ?')) {
      const row = this.erros.get(String(p[1]));
      if (!row) return { success: true, meta: { changes: 0 } };
      row.resolvido = p[0];
      return { success: true, meta: { changes: 1 } };
    }
    if (q.startsWith('delete from erros where id = ?')) {
      const existed = this.erros.delete(String(p[0]));
      return { success: true, meta: { changes: existed ? 1 : 0 } };
    }
    return { success: true, meta: { changes: 0 } };
  }
}
