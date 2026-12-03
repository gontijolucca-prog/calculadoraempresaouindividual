/**
 * Fusão de duas fichas de cliente — lógica pura (sem Firebase), para testes.
 *
 * Regras (as mesmas que a app já usava ao fundir duplicados):
 *  - campos vazios da ficha que fica são preenchidos com os das cópias;
 *  - nunca se sobrepõe um valor já preenchido;
 *  - `tags`, `projectos` e `gerentes` são unidos (sem repetir);
 *  - `contactos` e `situacaoAtual` concatenam (são listas de itens);
 *  - `empresaId` só é herdado se estiver vazio;
 *  - `createdAt` fica com o mais antigo (histórico real do cliente).
 */

const VAZIO = (v: unknown): boolean =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

export function fundirFichas<T extends { id: string }>(manter: T, outros: T[]): T {
  const m = manter as unknown as Record<string, unknown>;
  const listaOutros = outros.map(o => o as unknown as Record<string, unknown>);
  const merged: Record<string, unknown> = { ...m };

  for (const o of listaOutros) {
    for (const [k, v] of Object.entries(o)) {
      if (k === 'id') continue;
      if (VAZIO(merged[k]) && !VAZIO(v)) merged[k] = v;
    }
  }

  const unir = (campo: string) => {
    const set = new Set([...(m[campo] as unknown[] ?? []), ...listaOutros.flatMap(o => (o[campo] as unknown[] ?? []))]);
    if (set.size) merged[campo] = [...set];
  };
  unir('tags'); unir('projectos'); unir('gerentes');

  const concatenar = (campo: string) => {
    const lista = [...(m[campo] as unknown[] ?? []), ...listaOutros.flatMap(o => (o[campo] as unknown[] ?? []))];
    if (lista.length) merged[campo] = lista;
  };
  concatenar('contactos'); concatenar('situacaoAtual');

  // Mantém o id da ficha que fica, sempre.
  merged.id = manter.id;
  merged.empresaId = m.empresaId ?? listaOutros.find(o => o.empresaId)?.empresaId;

  const datas = [m.createdAt, ...listaOutros.map(o => o.createdAt)].filter((d): d is number => typeof d === 'number');
  if (datas.length) merged.createdAt = Math.min(...datas);

  return merged as unknown as T;
}
