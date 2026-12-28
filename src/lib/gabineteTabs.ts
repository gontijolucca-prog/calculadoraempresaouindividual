/**
 * Fonte única das tabs do Gabinete.
 *
 * Para esconder/restaurar uma aba na navegação basta editar
 * `TABS_GABINETE_OCULTAS`. O código das vistas (VisaoGeralView, TarefasView,
 * ObrigacoesView) fica intacto no Gabinete para poder voltar atrás sem
 * reescrever nada.
 */
export const TABS_GABINETE_VALIDAS = [
  'mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'visao-geral', 'equipa',
  'tarefas', 'cofre', 'gallery', 'agenda', 'obrigacoes', 'lixeira',
] as const;

export type TabGabinete = (typeof TABS_GABINETE_VALIDAS)[number];

/** Abas escondidas da navegação (menu, galeria, permissões, links antigos). */
export const TABS_GABINETE_OCULTAS: readonly string[] = ['visao-geral', 'tarefas', 'obrigacoes'];

/** Para onde caem as abas ocultas e os links antigos. */
export const TAB_GABINETE_FALLBACK = 'mapa-geral' as const;

const VALIDAS = new Set<string>(TABS_GABINETE_VALIDAS);
const OCULTAS = new Set<string>(TABS_GABINETE_OCULTAS);

export function tabGabineteValida(tab: string | null | undefined): tab is TabGabinete {
  return !!tab && VALIDAS.has(tab);
}

/** Verdadeiro só para abas válidas e não ocultas. */
export function tabGabineteVisivel(tab: string | null | undefined): boolean {
  return tabGabineteValida(tab) && !OCULTAS.has(tab);
}

/** Normaliza a tab ativa: oculta → fallback; inválida → galeria (como antes). */
export function normalizarTabGabinete(tab: string | null | undefined): TabGabinete {
  if (!tabGabineteValida(tab)) return 'gallery';
  return OCULTAS.has(tab) ? TAB_GABINETE_FALLBACK : tab;
}

/**
 * Destino de navegação (menu, paleta, sino): oculta ou desconhecida → fallback.
 */
export function destinoGabinete(tab: string | null | undefined): TabGabinete {
  if (!tabGabineteValida(tab) || OCULTAS.has(tab)) return TAB_GABINETE_FALLBACK;
  return tab;
}

/**
 * Lê o segmento de `#/gabinete/<segmento>`. Devolve `undefined` quando não é
 * uma tab conhecida (ex.: `#/gabinete` sem tab) para manter a tab guardada;
 * links antigos para abas ocultas caem no fallback.
 */
export function tabGabineteDaRota(segmento: string | null | undefined): TabGabinete | undefined {
  if (!tabGabineteValida(segmento)) return undefined;
  return OCULTAS.has(segmento) ? TAB_GABINETE_FALLBACK : segmento;
}
