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
  'titulo', 'descricao', 'tipo', 'estado', 'prioridade', 'clienteId', 'clienteNome', 'dataVencimento',
] as const;
