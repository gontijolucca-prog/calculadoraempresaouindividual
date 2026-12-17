/**
 * Regras de UI dos mapas/quadros — puras, para poderem ser testadas sem browser.
 */

export interface LinhaObrigacao {
  id: string;
  label?: string;
}

export interface FiltroLinhas {
  /** Obrigação escolhida no seletor. Manda sobre tudo o resto. */
  filtroObrigacao?: string;
  /** "Todas as obrigações" assinalado. */
  todas?: boolean;
  /** Conjunto global de linhas visíveis (persistido). */
  visiveis?: string[] | null;
}

/**
 * Decide que linhas aparecem no quadro.
 *
 * Ordem: obrigação escolhida → todas → visíveis → todas.
 * A obrigação escolhida antes de "todas" foi o bug que fazia o filtro parecer
 * morto (selecionar "IVA" continuava a mostrar tudo).
 */
export function filtrarLinhasObrigacao<T extends LinhaObrigacao>(linhas: T[], f: FiltroLinhas): T[] {
  if (f.filtroObrigacao) return linhas.filter(l => l.id === f.filtroObrigacao);
  if (f.todas) return linhas;
  // visiveis null = todas; visiveis [] = nenhuma (zero explícito)
  if (f.visiveis) return linhas.filter(l => f.visiveis!.includes(l.id));
  return linhas;
}

/** Liga/desliga uma obrigação numa lista (pode ficar vazia = nenhuma). */
export function alternarId(ativos: string[], id: string): string[] {
  const set = new Set(ativos);
  if (set.has(id)) set.delete(id); else set.add(id);
  return [...set];
}

/**
 * Fichas repetidas do mesmo NIF que não têm qualquer password no cofre.
 * São as que podem ser apagadas sem perder acesso guardado.
 */
/** Grupos de fantasmas a fundir, já sem as cópias que guardam password. */
export function gruposFantasmaSemSenha<T extends { id: string }>(
  grupos: { nif: string; manter: T; apagar: T[] }[],
  idsComSenha: Iterable<string | undefined>,
): { nif: string; manter: T; apagar: T[] }[] {
  const comSenha = new Set([...idsComSenha].filter(Boolean) as string[]);
  return grupos
    .map(g => ({ ...g, apagar: g.apagar.filter(c => !comSenha.has(c.id)) }))
    .filter(g => g.apagar.length > 0);
}

export function fantasmasSemSenha<T extends { id: string }>(
  grupos: { apagar: T[] }[],
  idsComSenha: Iterable<string | undefined>,
): T[] {
  const comSenha = new Set([...idsComSenha].filter(Boolean) as string[]);
  return grupos.flatMap(g => g.apagar).filter(c => !comSenha.has(c.id));
}

/** Opta entre a lista persistida e a lista completa (usado nos "Gerir"). null/undefined = todas; [] = nenhuma. */
export function visiveisOuTodas(visiveis: string[] | null | undefined, todas: string[]): string[] {
  return visiveis ? visiveis : todas;
}
