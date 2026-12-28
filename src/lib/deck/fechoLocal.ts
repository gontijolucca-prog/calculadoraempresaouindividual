/**
 * Recolha local (caches do gabinete/empresas) dos dados reais de fecho.
 * Separado de `fecho.ts` para a agregação continuar pura e testável.
 */
import { getEmpresa } from '../empresas';
import { listClientesCache, listObrigacoesCache, listTarefasCache } from '../gabinete';
import { agregarFecho, type FechoDados } from './fecho';

export interface FechoResumoLocal {
  fecho: FechoDados;
  temPrevisa: boolean;
  temFicha: boolean;
  nSimulacoes: number;
}

/**
 * Junta o que existe localmente para um cliente. Sem rede: lê os caches que a
 * app já mantém (empresas + gabinete). `clienteId` é o id da empresa ou da
 * ficha do gabinete (procura pelos dois lados via `empresaId`).
 */
export function carregarFechoLocal(clienteId: string, ano = new Date().getFullYear()): FechoResumoLocal {
  const empresa = getEmpresa(clienteId) ?? null;
  const clientes = listClientesCache();
  const ficha = clientes.find((c) => c.empresaId === clienteId || c.id === clienteId) ?? null;
  const empresaDaFicha = !empresa && ficha?.empresaId ? getEmpresa(ficha.empresaId) ?? null : null;
  const emp = empresa ?? empresaDaFicha;
  const idsCliente = new Set<string>([clienteId]);
  if (ficha?.id) idsCliente.add(ficha.id);
  if (emp?.id) idsCliente.add(emp.id);

  const obrigacoes = listObrigacoesCache().filter((o) => idsCliente.has(o.clienteId) && !o.deletedAt);
  const tarefas = listTarefasCache().filter((t) => t.clienteId && idsCliente.has(t.clienteId) && !t.deletedAt);
  const simulacoes = (emp?.simulacoes ?? []).map((s) => ({ tipo: s.tipo, resumo: s.resumo }));

  const fecho = agregarFecho({
    ano,
    clienteId: undefined,
    previsa: emp?.previsa ?? null,
    faturacaoAnual: ficha?.faturacaoAnual,
    obrigacoes: obrigacoes.map((o) => ({ tipo: o.tipo, estado: o.estado, clienteId: o.clienteId, deletedAt: o.deletedAt })),
    tarefas: tarefas.map((t) => ({ estado: t.estado, clienteId: t.clienteId, arquivada: t.arquivada, deletedAt: t.deletedAt })),
    simulacoes,
  });
  return {
    fecho,
    temPrevisa: !!(emp?.previsa && Object.keys(emp.previsa).length > 0),
    temFicha: !!ficha,
    nSimulacoes: simulacoes.length,
  };
}
