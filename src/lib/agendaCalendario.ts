/**
 * Calendário da Agenda — contas puras, para não voltarem a aparecer
 * "31 de fevereiro" nem o botão "Hoje" a saltar para o dia 1.
 *
 * Regras:
 *  - o mês é sempre guardado no dia 1 (evita o overflow do `setMonth`: 31 jan
 *    + 1 mês dava 3 mar e saltava fevereiro);
 *  - ao mudar de mês, o dia escolhido só se mantém se existir nesse mês;
 *  - o botão "Hoje" escolhe o dia real de hoje, não o 1.º do mês.
 */

/** Dias do mês (mês 1–12). `diasNoMes(2026, 2)` → 28. */
export function diasNoMes(ano: number, mes: number): number {
  return new Date(ano, mes, 0).getDate();
}

/** Primeiro dia do mês deslocado `delta` meses. Nunca transborda de mês. */
export function primeiroDiaDoMes(ano: number, mes: number, delta = 0): Date {
  return new Date(ano, mes - 1 + delta, 1);
}

/**
 * Mantém o dia escolhido ao mudar de mês — ou devolve `null` quando esse dia
 * não existe (31 em fevereiro), em vez de mostrar uma data impossível.
 */
export function diaValidoNoMes(dia: number | null, ano: number, mes: number): number | null {
  if (!dia || dia < 1) return null;
  return dia <= diasNoMes(ano, mes) ? dia : null;
}

/** Início de semana (0 = segunda) para o dia 1 do mês. */
export function inicioSemanaSegunda(ano: number, mes: number): number {
  return (new Date(ano, mes - 1, 1).getDay() + 6) % 7;
}

export interface EventosDoDia<T, O, A> {
  tarefas: T[];
  obrs: O[];
  alertas: A[];
}

export interface ResumoDia {
  tarefas: number;
  obrs: number;
  alertas: number;
  total: number;
}

/**
 * Contagem por tipo dos eventos de um dia. No telemóvel a célula do calendário
 * é estreita de mais para texto: mostra estes números em vez de chips cortados.
 */
export function resumoDia<T, O, A>(ev: EventosDoDia<T, O, A> | undefined): ResumoDia {
  const tarefas = ev?.tarefas?.length ?? 0;
  const obrs = ev?.obrs?.length ?? 0;
  const alertas = ev?.alertas?.length ?? 0;
  return { tarefas, obrs, alertas, total: tarefas + obrs + alertas };
}

/**
 * Quantos itens do dia não cabem na célula (mostram-se 2 de cada tipo).
 * É o número do "+N mais" — tem de bater com o que fica escondido, senão o
 * utilizador pensa que viu tudo.
 */
export function itensOcultosNoDia<T, O, A>(
  ev: EventosDoDia<T, O, A> | undefined,
  maxPorTipo = 2,
): number {
  if (!ev) return 0;
  return [ev.tarefas, ev.obrs, ev.alertas]
    .reduce((n, lista) => n + Math.max(0, (lista?.length ?? 0) - maxPorTipo), 0);
}
