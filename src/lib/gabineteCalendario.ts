/**
 * Calendário fiscal 2026 no Gabinete — lógica pura (sem Firestore/localStorage)
 * para ser testável e reutilizada por gabinete.ts.
 */
import { CALENDARIO_FISCAL_2026 } from './calendarioFiscal2026';
import type { Obrigacao } from './gabinete';

export const CALENDARIO_FISCAL_CLIENTE_ID = '__calendario_fiscal_2026__';
export const CALENDARIO_LOCAL_KEY = 'calendario-fiscal-2026-local';

export type RegistoCalendario = Obrigacao & { _updatedAt: number };

/** Os 312 eventos CF_ de 2026 com vencimento ao meio-dia local. */
export function registosCalendario2026(now: number): RegistoCalendario[] {
  return CALENDARIO_FISCAL_2026.map((event) => ({
    id: event.id,
    tipo: event.tipo,
    titulo: event.titulo,
    descricao: 'Referência do calendário fiscal nacional 2026.',
    clienteId: CALENDARIO_FISCAL_CLIENTE_ID,
    clienteNome: 'Calendário fiscal 2026',
    periodo: event.data.slice(0, 7),
    vencimento: (() => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(event.data);
      return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : new Date(`${event.data}T00:00:00`).getTime();
    })(),
    estado: 'pendente' as const,
    origem: 'calendario_fiscal' as const,
    createdAt: now,
    updatedAt: now,
    _updatedAt: now,
  }));
}

/**
 * Junta o calendário local (não gravado) aos registos vindos do Firestore.
 * Indexa os registos do servidor por id (O(n)) em vez de `find` por item.
 */
export function mesclarCalendarioLocal(items: Obrigacao[], extras: Obrigacao[]): Obrigacao[] {
  const locais = extras.filter((o) => o.origem === 'calendario_fiscal');
  const baseSemCalendario: Obrigacao[] = [];
  const fundoPorId = new Map<string, Obrigacao>();
  for (const o of items) {
    if (o.origem === 'calendario_fiscal') fundoPorId.set(o.id, o);
    else baseSemCalendario.push(o);
  }
  const finais = locais.map((e) => {
    const srv = fundoPorId.get(e.id);
    if (srv && ((srv.updatedAt || 0) > (e.updatedAt || 0) || srv.deletedAt || srv.estado === 'dispensada' || srv.estado === 'entregue')) return srv;
    return e;
  });
  return finais.length || baseSemCalendario.length !== items.length
    ? [...baseSemCalendario, ...finais]
    : items;
}

export interface SemeadorCalendarioDeps {
  gerar: () => RegistoCalendario[];
  lerCache: () => Obrigacao[];
  gravarCache: (lista: Obrigacao[]) => unknown;
  gravarLocal: (lista: RegistoCalendario[]) => unknown;
}

/**
 * Semeador idempotente: chamadas concorrentes ou repetidas na mesma sessão
 * correm o trabalho pesado (gerar 312 registos + reescrever cache) só uma vez.
 */
export function criarSemeadorCalendario(deps: SemeadorCalendarioDeps): () => Promise<void> {
  let emCurso: Promise<void> | null = null;
  let feito = false;

  async function executar(): Promise<void> {
    const current = deps.lerCache();
    const currentIds = new Set(current.map((item) => item.id));
    const allRecords = deps.gerar();
    // Guarda numa chave própria: o snapshot do Firestore substitui o cache da
    // coleção e apagava estes eventos locais a cada atualização.
    deps.gravarLocal(allRecords);
    // Repor o vencimento corrigido (meio-dia local) nos que já existiam.
    const byId = new Map(allRecords.map((item) => [item.id, item]));
    let mudou = false;
    const atualizadas = current.map((item) => {
      const novo = byId.get(item.id);
      if (!novo || (item as { origem?: string }).origem !== 'calendario_fiscal') return item;
      if (item.vencimento === novo.vencimento && item.periodo === novo.periodo) return item;
      mudou = true;
      return { ...item, vencimento: novo.vencimento, periodo: novo.periodo };
    });
    const missing = allRecords.filter((item) => !currentIds.has(item.id));
    if (missing.length > 0 || mudou) deps.gravarCache([...atualizadas, ...missing]);
  }

  return function semear(): Promise<void> {
    if (feito) return Promise.resolve();
    if (emCurso) return emCurso;
    const p = executar().then(() => { feito = true; }).finally(() => {
      if (emCurso === p) emCurso = null;
    });
    emCurso = p;
    return p;
  };
}
