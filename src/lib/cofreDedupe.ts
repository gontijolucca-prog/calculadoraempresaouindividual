// Deteção de entradas duplicadas no Cofre (lógica pura, sem Firebase).
// Duplicado = mesmo cliente + mesma categoria + mesmo título normalizado,
// e sem utilizadores diferentes no grupo (contas distintas nunca são duplicadas).

export interface CofreItemMin {
  id: string;
  titulo?: string;
  categoria?: string;
  clienteId?: string;
  clienteNome?: string;
  username?: string;
  url?: string;
  notas?: string;
  segredo?: string;
  cipher?: unknown;
  imagem?: { bytes?: number; width?: number; height?: number } | null;
  createdAt?: number;
  updatedAt?: number;
}

export interface CofreGrupoDuplicado<T extends CofreItemMin = CofreItemMin> {
  chave: string;
  empresa: string;
  titulo: string;
  entradas: T[];
  manter: T;
  apagar: T[];
}

function norm(s?: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function chaveEmpresa(e: CofreItemMin, idUnico?: Map<string, string>): string {
  const bruto = (e.clienteId || '').trim();
  // Uma entrada gravada com o id de uma cópia do mesmo cliente tem de cair no
  // mesmo grupo que a entrada da ficha que fica.
  const id = bruto ? (idUnico?.get(bruto) ?? bruto) : '';
  if (id) return `id:${id}`;
  const nome = norm(e.clienteNome);
  return nome ? `nome:${nome}` : 'sem-cliente';
}

function temSegredo(e: CofreItemMin): boolean {
  if (e.cipher) return true;
  const s = (e.segredo || '').trim();
  return !!s && s !== '—' && s !== '-' && s !== '...';
}

function pontuacao(e: CofreItemMin): number {
  let p = 0;
  if (temSegredo(e)) p += 8;
  if (norm(e.username)) p += 4;
  if (norm(e.url)) p += 2;
  if (norm(e.notas)) p += 1;
  // Uma entrada com mapa de códigos é mais valiosa do que a cópia sem imagem.
  if (e.imagem?.bytes) p += 4;
  return p;
}

/** Agrupa entradas repetidas e devolve quem fica e quem sai. */
export function gruposCofreDuplicadas<T extends CofreItemMin>(
  entradas: T[],
  idUnico?: Map<string, string>,
): CofreGrupoDuplicado<T>[] {
  const mapa = new Map<string, T[]>();
  for (const e of entradas) {
    const titulo = norm(e.titulo);
    if (!titulo) continue;
    const chave = `${chaveEmpresa(e, idUnico)}|${norm(e.categoria)}|${titulo}`;
    const lista = mapa.get(chave);
    if (lista) lista.push(e);
    else mapa.set(chave, [e]);
  }

  const grupos: CofreGrupoDuplicado<T>[] = [];
  for (const [chave, lista] of mapa) {
    if (lista.length < 2) continue;
    // Utilizadores diferentes = contas diferentes, não são duplicados.
    const users = new Set(lista.map((e) => norm(e.username)).filter(Boolean));
    if (users.size > 1) continue;
    // Sites diferentes com o mesmo título = serviços diferentes. Apagar um
    // deles podia perder a única password desse serviço.
    const urls = new Set(lista.map((e) => norm(e.url)).filter(Boolean));
    if (urls.size > 1) continue;
    // Se só uma tem imagem, não apagar a outra às cegas: podem ser coisas
    // diferentes (password vs mapa de códigos) e a imagem não se recupera.
    const comImagem = lista.filter((e) => e.imagem?.bytes).length;
    if (comImagem > 0 && comImagem < lista.length) continue;

    const ordenadas = [...lista].sort((a, b) => {
      const diff = pontuacao(b) - pontuacao(a);
      if (diff !== 0) return diff;
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });
    const manter = ordenadas[0];
    const apagar = ordenadas.slice(1);
    if (!apagar.length) continue;
    grupos.push({
      chave,
      empresa: (manter.clienteNome || '').trim() || 'Sem cliente',
      titulo: (manter.titulo || '').trim(),
      entradas: ordenadas,
      manter,
      apagar,
    });
  }
  // Grupos com mais repetições primeiro.
  return grupos.sort((a, b) => b.apagar.length - a.apagar.length || a.empresa.localeCompare(b.empresa));
}

/** Ids das entradas repetidas que podem ser apagadas (mantém sempre uma por grupo). */
export function idsCofreDuplicadasParaApagar<T extends CofreItemMin>(
  entradas: T[],
  idUnico?: Map<string, string>,
): string[] {
  return gruposCofreDuplicadas(entradas, idUnico).flatMap((g) => g.apagar.map((e) => e.id));
}

/** Texto curto para o botão: "2 duplicadas" / "1 duplicada". */
export function resumoCofreDuplicadas(grupos: CofreGrupoDuplicado[]): string {
  const n = grupos.reduce((acc, g) => acc + g.apagar.length, 0);
  if (n === 0) return '';
  return n === 1 ? '1 duplicada' : `${n} duplicadas`;
}
