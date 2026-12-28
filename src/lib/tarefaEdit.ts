import type { GabineteCliente, Tarefa } from './gabineteTipos';

/**
 * Edição de uma tarefa: parte sempre do registo original.
 *
 * Antes, o formulário reconstruía a tarefa de zero e perdia tudo o que não
 * estava nos campos visíveis — responsável, data de conclusão, recorrência,
 * tags, autoria. Guardar só o título apagava o responsável.
 */
export function mesclarTarefa<T extends { id: string }>(original: T, campos: Partial<T>): T {
  return { ...original, ...campos, id: original.id };
}

/** Campos que o formulário controla — o resto fica como estava. */
export const CAMPOS_EDITAVEIS_TAREFA = [
  'titulo', 'descricao', 'tipo', 'estado', 'prioridade', 'clienteId', 'clienteNome',
  'dataVencimento', 'horaVencimento',
] as const;

/** Hora no formato HH:MM (24h). Aceita "9:30" e devolve "09:30"; inválida → undefined. */
export function normalizarHora(hora?: string | null): string | undefined {
  if (typeof hora !== 'string') return undefined;
  const m = /^(\d{1,2}):(\d{1,2})$/.exec(hora.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) return undefined;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** Chave de ordenação por hora: tarefas sem hora vão para o fim. */
export function horaOrdenacao(t: Pick<Tarefa, 'horaVencimento'>): string {
  return normalizarHora(t.horaVencimento) ?? '99:99';
}

export function ordenarTarefasPorHora(a: Pick<Tarefa, 'horaVencimento'>, b: Pick<Tarefa, 'horaVencimento'>): number {
  return horaOrdenacao(a).localeCompare(horaOrdenacao(b));
}

/** Data (ms) → valor de `<input type="date">` (AAAA-MM-DD, dia local). */
export function dataInput(ms?: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Valor de `<input type="date">` (AAAA-MM-DD) → ms ao início do dia local.
 * Meio-dia não é preciso: o dia local é a meia-noite e a hora vive à parte em
 * `horaVencimento`, por isso não há o clássico salto para o dia anterior.
 */
export function msDeInputDate(v: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return undefined;
  return d.getTime();
}

export interface ContextoTarefaFormulario {
  clientes: Pick<GabineteCliente, 'id' | 'nome'>[];
  activeEmpresaId?: string | null;
  activeEmpresaNome?: string | null;
}

export interface ResultadoPrepararTarefa {
  ok: boolean;
  tarefa?: Tarefa;
  erro?: string;
}

/**
 * Constrói a tarefa a gravar a partir do formulário (novo registo ou edição).
 * Puro e testável; a gravação (upsertTarefa) fica com quem chama.
 */
export function prepararTarefa(
  form: Partial<Tarefa>,
  ctx: ContextoTarefaFormulario,
  original: Tarefa | undefined,
  novoId: () => string,
  agora: number = Date.now(),
): ResultadoPrepararTarefa {
  const titulo = (form.titulo ?? '').trim();
  if (!titulo) return { ok: false, erro: 'Título obrigatório' };

  const clienteEscolhido = (form.clienteId as string) || ctx.activeEmpresaId || undefined;
  const dataVencimento = typeof form.dataVencimento === 'number' && Number.isFinite(form.dataVencimento)
    ? form.dataVencimento
    : typeof form.dataVencimento === 'string'
      ? msDeInputDate(form.dataVencimento)
      : undefined;
  // Sem data não há hora: um lembrete às 10:00 sem dia nunca dispararia.
  const horaVencimento = dataVencimento ? normalizarHora(form.horaVencimento) : undefined;

  const campos: Partial<Tarefa> = {
    titulo,
    descricao: form.descricao?.trim() || undefined,
    tipo: (form.tipo as Tarefa['tipo']) || 'tarefa',
    estado: (form.estado as Tarefa['estado']) || 'todo',
    prioridade: (form.prioridade as Tarefa['prioridade']) || 'media',
    clienteId: clienteEscolhido,
    clienteNome: ctx.clientes.find((c) => c.id === clienteEscolhido)?.nome || ctx.activeEmpresaNome || undefined,
    dataVencimento,
    horaVencimento,
    updatedAt: agora,
  };

  if (original) return { ok: true, tarefa: mesclarTarefa(original, campos) };
  return {
    ok: true,
    tarefa: {
      ...(campos as Omit<Tarefa, 'id' | 'createdAt' | 'origem'>),
      id: novoId(),
      origem: 'manual',
      createdAt: agora,
      updatedAt: agora,
    },
  };
}
