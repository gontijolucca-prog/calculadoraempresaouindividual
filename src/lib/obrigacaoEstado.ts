/**
 * Grava o estado de uma obrigação em TODOS os sítios onde ela vive: registos
 * da mesma chave (automática + células dos mapas) e tarefa espelho na Agenda.
 *
 * Pedido do cliente: marcar ✓ no mapa fecha a obrigação naquela empresa em
 * todo o lado e cala a notificação de atraso.
 */
import {
  listObrigacoesCache, upsertObrigacao, listTarefasCache, upsertTarefa,
  type Obrigacao, type ObrigacaoEstado, type Tarefa,
} from './gabinete';
import { logAudit } from './audit';
import {
  chaveObrigacao, registosDaChave, tarefasEspelho, obrigacoesDaTarefa,
} from './obrigacaoIdentidade';

export interface ResultadoMarcar {
  obrigacoes: number;
  tarefas: number;
}

const estadoDaTarefa = (estado: ObrigacaoEstado): Tarefa['estado'] =>
  (estado === 'entregue' || estado === 'dispensada') ? 'done' : 'todo';

async function aplicarTarefas(tarefas: Tarefa[], estado: ObrigacaoEstado): Promise<number> {
  const alvo = estadoDaTarefa(estado);
  let n = 0;
  for (const t of tarefas) {
    if (t.estado === alvo) continue;
    await upsertTarefa({
      ...t,
      estado: alvo,
      dataConclusao: alvo === 'done' ? (t.dataConclusao || Date.now()) : undefined,
    });
    n++;
  }
  return n;
}

/** Marca a obrigação `alvo` (e tudo o que é a mesma obrigação real) com `estado`. */
export async function marcarObrigacaoEmTodoLado(
  alvo: Obrigacao,
  estado: ObrigacaoEstado,
): Promise<ResultadoMarcar> {
  if (!alvo?.id) return { obrigacoes: 0, tarefas: 0 };
  const registos = registosDaChave(listObrigacoesCache(), alvo);
  const mudar = registos.filter(o => o.estado !== estado);
  for (const o of mudar) await upsertObrigacao({ ...o, estado });

  const tarefas = tarefasEspelho(listTarefasCache(), registos);
  const nTarefas = await aplicarTarefas(tarefas, estado);

  try {
    logAudit('marcar_obrigacao_todo_lado', alvo.titulo || alvo.id, {
      chave: chaveObrigacao(alvo), estado, obrigacoes: mudar.length, tarefas: nTarefas,
    }, alvo.clienteId);
  } catch { /* auditoria nunca bloqueia */ }

  return { obrigacoes: mudar.length, tarefas: nTarefas };
}

/**
 * O contrário: marcar a tarefa espelho como feita fecha as obrigações reais
 * daquela empresa (mapa incluído).
 */
export async function marcarTarefaEmTodoLado(tarefa: Tarefa, feita: boolean): Promise<ResultadoMarcar> {
  const estado: ObrigacaoEstado = feita ? 'entregue' : 'pendente';
  const alvos = tarefa.origem === 'obrigacao_auto'
    ? obrigacoesDaTarefa(tarefa, listObrigacoesCache())
    : [];
  let obrigacoes = 0, tarefas = 0;
  for (const alvo of alvos) {
    const r = await marcarObrigacaoEmTodoLado(alvo, estado);
    obrigacoes += r.obrigacoes;
    tarefas += r.tarefas;
  }
  if (alvos.length === 0) {
    await aplicarTarefas([tarefa], estado);
    tarefas = 1;
  }
  return { obrigacoes, tarefas };
}
