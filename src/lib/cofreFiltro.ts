/**
 * Filtro da lista do cofre — puro e testável.
 *
 * Regras:
 *  - pesquisa livre em título, utilizador, cliente, categoria, URL e notas;
 *  - filtro por cliente resolve ids de fichas duplicadas (fantasma → ficha boa)
 *    e apanha entradas antigas que só têm o nome (sem clienteId);
 *  - resultado sempre por ordem alfabética do título.
 */
export interface CofreEntradaMin {
  id?: string;
  titulo?: string;
  username?: string;
  clienteId?: string;
  clienteNome?: string;
  categoria?: string;
  url?: string;
  notas?: string;
  imagem?: { nome?: string } | null;
}

export interface FiltroCofre {
  pesquisa?: string;
  /** Id da ficha que fica (já resolvido). */
  clienteId?: string;
  /** Nome dessa ficha — para entradas antigas sem id. */
  clienteNome?: string;
  /** Mapa id-fantasma → id da ficha boa. */
  idUnico?: Map<string, string>;
}

export function filtrarCofre<T extends CofreEntradaMin>(entradas: T[], f: FiltroCofre): T[] {
  let lista = entradas;

  if (f.clienteId) {
    const nome = (f.clienteNome || '').trim().toLowerCase();
    lista = lista.filter((c) => {
      if (c.clienteId) return (f.idUnico?.get(c.clienteId) ?? c.clienteId) === f.clienteId;
      const gravado = (c.clienteNome || '').trim().toLowerCase();
      return !!nome && gravado === nome;
    });
  }

  const q = (f.pesquisa || '').trim().toLowerCase();
  if (q) {
    lista = lista.filter((c) =>
      [c.titulo, c.username, c.clienteNome, c.categoria, c.url, c.notas, c.imagem?.nome]
        .join(' ').toLowerCase().includes(q),
    );
  }

  return [...lista].sort((a, b) => (a.titulo || '').localeCompare(b.titulo || ''));
}
