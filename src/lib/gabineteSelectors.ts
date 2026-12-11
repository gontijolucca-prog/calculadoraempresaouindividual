/**
 * Seletores puros do Gabinete — sem Firestore, testáveis em node.
 * Usados pela Visão Geral, Agenda, Lixeira e pela migração de assuntos.
 */
import type { Tarefa } from './gabinete';

export interface ComDeletedAt { deletedAt?: number }

export function isActive<T extends ComDeletedAt>(item: T): boolean {
  return !item.deletedAt;
}
export function filterActive<T extends ComDeletedAt>(list: T[]): T[] {
  return list.filter(isActive);
}

export interface ObrigacaoLike {
  id: string;
  titulo: string;
  clienteId?: string;
  vencimento: number;
  estado: string;
  origem?: string;
}
export interface AlertaLike {
  id: string;
  texto: string;
  clienteId?: string;
  vencimento?: number;
  estado?: string;
}
export interface PrazoItem {
  id: string;
  kind: 'obrigacao' | 'alerta';
  titulo: string;
  clienteId?: string;
  vencimento: number;
  estado: string;
  atrasado: boolean;
}

/** Separa prazos em ATRASADOS (vencidos, não fechados) e PRÓXIMOS (futuros),
 *  cada grupo ordenado por vencimento ascendente e limitado à parte.
 *  Obrigações entregues/dispensadas e alertas resolvidos ficam fora — antes
 *  entravam na lista e, ordenada por data, fevereiro aparecia como "próximo"
 *  em dezembro porque os atrasados ocupavam os primeiros lugares. */
export function separarPrazos(
  obrigacoes: ObrigacaoLike[],
  alertas: AlertaLike[],
  opts?: { now?: number; limitProximos?: number; limitAtrasados?: number },
): { atrasados: PrazoItem[]; proximos: PrazoItem[] } {
  const now = opts?.now ?? Date.now();
  const items: PrazoItem[] = [];
  for (const o of obrigacoes) {
    if (o.origem === 'calendario_fiscal') continue;
    if (!o.vencimento) continue;
    const fechada = o.estado === 'entregue' || o.estado === 'dispensada';
    if (fechada) continue;
    items.push({
      id: o.id, kind: 'obrigacao', titulo: o.titulo, clienteId: o.clienteId,
      vencimento: o.vencimento, estado: o.estado, atrasado: o.vencimento < now,
    });
  }
  for (const a of alertas) {
    if ((a.estado ?? 'aberto') !== 'aberto') continue;
    if (!a.vencimento) continue;
    items.push({
      id: a.id, kind: 'alerta', titulo: a.texto, clienteId: a.clienteId,
      vencimento: a.vencimento, estado: a.estado ?? 'aberto', atrasado: a.vencimento < now,
    });
  }
  const porVencimento = (x: PrazoItem, y: PrazoItem) => x.vencimento - y.vencimento;
  return {
    atrasados: items.filter(i => i.atrasado).sort(porVencimento).slice(0, opts?.limitAtrasados ?? 5),
    proximos: items.filter(i => !i.atrasado).sort(porVencimento).slice(0, opts?.limitProximos ?? 5),
  };
}

/** Compat: atrasados primeiro, depois próximos (limit aplica-se aos próximos). */
export function mergePrazos(
  obrigacoes: ObrigacaoLike[],
  alertas: AlertaLike[],
  opts?: { now?: number; limit?: number },
): PrazoItem[] {
  const { atrasados, proximos } = separarPrazos(obrigacoes, alertas, {
    now: opts?.now,
    limitProximos: opts?.limit ?? 5,
    limitAtrasados: opts?.limit ?? 5,
  });
  return [...atrasados, ...proximos];
}

export interface AssuntoLegacy {
  id: string;
  clienteId: string;
  clienteNome?: string;
  titulo: string;
  estado: 'em_curso' | 'aguard_cliente' | 'pendente' | 'concluido';
  createdAt: number;
  updatedAt: number;
}

export function tarefaFromAssunto(a: AssuntoLegacy, id: string): Tarefa {
  const estado: Tarefa['estado'] =
    a.estado === 'concluido' ? 'done' :
    a.estado === 'em_curso' ? 'doing' : 'todo';
  return {
    id,
    titulo: a.titulo,
    tipo: 'tarefa',
    estado,
    prioridade: 'media',
    clienteId: a.clienteId,
    clienteNome: a.clienteNome,
    origem: 'manual',
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}
