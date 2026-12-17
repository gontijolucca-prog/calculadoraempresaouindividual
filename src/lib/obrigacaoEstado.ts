/**
 * Grava o estado de uma obrigação em TODOS os sítios onde ela vive: registos
 * da mesma chave (automática + células dos mapas) e tarefa espelho na Agenda.
 *
 * Pedido do cliente: marcar ✓ no mapa fecha a obrigação naquela empresa em
 * todo o lado e cala a notificação de atraso.
 */
import {
  listObrigacoesCache, listTarefasCache, aplicarObrigacoesLote, aplicarTarefasLote,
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

function aplicarTarefas(tarefas: Tarefa[], estado: ObrigacaoEstado): number {
  const alvo = estadoDaTarefa(estado);
  const mudadas = tarefas
    .filter(t => t.estado !== alvo)
    .map(t => ({
      ...t,
      estado: alvo,
      dataConclusao: alvo === 'done' ? (t.dataConclusao || Date.now()) : undefined,
    }));
  if (mudadas.length) aplicarTarefasLote(mudadas);
  return mudadas.length;
}

/**
 * Marca a obrigação `alvo` (e tudo o que é a mesma obrigação real) com `estado`.
 * Escrita em lote: 1 leitura/escrita da cache local para obrigações (+1 para
 * tarefas) e 1 redesenho — antes era 1 por registo. `apagarIds` apaga
 * (soft-delete) duplicados da mesma célula no mesmo lote.
 */
export async function marcarObrigacaoEmTodoLado(
  alvo: Obrigacao,
  estado: ObrigacaoEstado,
  opts?: { apagarIds?: string[] },
): Promise<ResultadoMarcar> {
  if (!alvo?.id) return { obrigacoes: 0, tarefas: 0 };
  const registos = registosDaChave(listObrigacoesCache(), alvo);
  const apagar = new Set(opts?.apagarIds ?? []);
  const upserts: Obrigacao[] = [{ ...alvo, estado }];
  let mudar = 0;
  for (const o of registos) {
    if (o.id === alvo.id || apagar.has(o.id)) continue;
    if (o.estado !== estado) { upserts.push({ ...o, estado }); mudar++; }
  }
  aplicarObrigacoesLote({ upserts, apagarIds: opts?.apagarIds });

  const tarefas = tarefasEspelho(listTarefasCache(), registos);
  const nTarefas = aplicarTarefas(tarefas, estado);

  try {
    logAudit('marcar_obrigacao_todo_lado', alvo.titulo || alvo.id, {
      chave: chaveObrigacao(alvo), estado, obrigacoes: mudar, tarefas: nTarefas,
    }, alvo.clienteId);
  } catch { /* auditoria nunca bloqueia */ }

  return { obrigacoes: mudar, tarefas: nTarefas };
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
