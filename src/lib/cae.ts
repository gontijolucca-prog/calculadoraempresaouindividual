/**
 * Pesquisa de CAE (Rev.4, INE) — código ou nome da atividade.
 *
 * A lista é carregada por import() dinâmico: 913 subclasses (~64 KB de dados)
 * não entram no bundle inicial, só quando o utilizador abre o seletor.
 */
export interface CaeItem {
  codigo: string;
  descricao: string;
  /** 'cae' = CAE Rev.4 (5 dígitos) · 'cirs' = art.151.º do CIRS (4 dígitos). */
  tipo?: 'cae' | 'cirs';
}

let cache: CaeItem[] | null = null;
let cache151: CaeItem[] | null = null;

/** Carrega a lista oficial (uma vez por sessão). */
export async function carregarCae(): Promise<CaeItem[]> {
  if (cache) return cache;
  const mod = await import('../data/caeRev4');
  cache = mod.CAE_REV4.map(([codigo, descricao]) => ({ codigo, descricao, tipo: 'cae' as const }));
  return cache;
}

/** Tabela do art. 151.º do CIRS (profissões dos recibos verdes). */
export async function carregarArt151(): Promise<CaeItem[]> {
  if (cache151) return cache151;
  const mod = await import('../data/art151');
  cache151 = mod.ART151_CIRS.map(([codigo, descricao]) => ({ codigo, descricao, tipo: 'cirs' as const }));
  return cache151;
}

/** Catálogo completo (CAE Rev.4 + art. 151.º do CIRS). */
export async function carregarAtividades(): Promise<CaeItem[]> {
  const [cae, cirs] = await Promise.all([carregarCae(), carregarArt151()]);
  return [...cae, ...cirs];
}

const semAcentos = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Filtra por código ou por nome da profissão/atividade, com relevância:
 * código exato → código começa por → descrição começa por → contém.
 * Termos múltiplos ("consultoria fiscal") têm de aparecer todos.
 */
export function filtrarCae(lista: CaeItem[], termo: string, limite = 30): CaeItem[] {
  const t = semAcentos(termo.trim());
  if (!t) return lista.slice(0, limite);
  const palavras = t.split(/\s+/).filter(Boolean);
  const pontuado: { item: CaeItem; peso: number }[] = [];

  for (const item of lista) {
    const codigo = item.codigo;
    const desc = semAcentos(item.descricao);
    if (!palavras.every(p => desc.includes(p) || codigo.startsWith(p))) continue;

    let peso = 4;
    if (codigo === t) peso = 0;
    else if (codigo.startsWith(t)) peso = 1;
    else if (desc.startsWith(t)) peso = 2;
    else if (desc.includes(t)) peso = 3;
    pontuado.push({ item, peso });
  }

  pontuado.sort((a, b) => a.peso - b.peso || a.item.descricao.localeCompare(b.item.descricao, 'pt'));
  return pontuado.slice(0, limite).map(p => p.item);
}

/** Texto a mostrar no campo quando o utilizador escolhe um CAE. */
export function etiquetaCae(item: CaeItem): string {
  return `${item.codigo} — ${item.descricao}`;
}
