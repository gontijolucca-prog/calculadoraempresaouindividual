/**
 * Lixeira — seleção pura dos registos que pertencem a um cliente.
 *
 * Ao apagar definitivamente um cliente, tudo o que aponta para ele tem de
 * sair junto: tarefas, obrigações, senhas do cofre, documentos, etc. Um
 * registo sem `clienteId` nunca é apagado por esta via (pode não ser do
 * cliente ou ser um registo geral do gabinete).
 */
export function separarDependentes<T extends { clienteId?: string }>(
  lista: T[],
  clienteId: string,
): { apagar: T[]; manter: T[] } {
  const apagar: T[] = [];
  const manter: T[] = [];
  for (const item of lista) {
    if (clienteId && item?.clienteId === clienteId) apagar.push(item);
    else manter.push(item);
  }
  return { apagar, manter };
}

/** Quantos registos de cada coleção sairiam ao apagar este cliente. */
export function contarDependentes(
  colecoes: Record<string, { clienteId?: string }[]>,
  clienteId: string,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [col, lista] of Object.entries(colecoes)) {
    const n = separarDependentes(Array.isArray(lista) ? lista : [], clienteId).apagar.length;
    if (n) out[col] = n;
  }
  return out;
}
