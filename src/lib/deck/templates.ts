/**
 * Registry dos 7 modelos visuais da proposta.
 *
 * Cada modelo é um sistema fechado (paleta, tipografia, grelha e componentes
 * próprios). Este ficheiro é só metadados puros — o React vive em
 * `src/components/deck/templates/*` e o CSS em `src/styles/deck-templates.css`.
 *
 * Os decks antigos não têm `template`: `resolveTemplateId` mapeia o `tema`
 * antigo para um modelo equivalente, para nada desaparecer.
 */
import type { DeckTheme } from './types';

export const DECK_TEMPLATE_IDS = [
  'primeira-pagina',
  'grelha-12',
  'sala-conselho',
  'caderno-projeto',
  'a-mesa',
  'horizonte',
  'riso-razao',
] as const;

export type DeckTemplateId = (typeof DECK_TEMPLATE_IDS)[number];

export const DEFAULT_TEMPLATE: DeckTemplateId = 'primeira-pagina';

export interface DeckTemplateDef {
  id: DeckTemplateId;
  numero: string;
  nome: string;
  familia: string;
  /** Frase de conceito mostrada na galeria. */
  conceito: string;
  /** Indicação de melhor uso (escritório → cliente). */
  melhorUso: string;
  /** Cor de acento quando o escritório não definiu cor primária. */
  fallbackBrand: string;
  /** Superfície base do modelo (usada para calcular contraste). */
  surface: string;
  /** Tinta usada para escurecer/clarear a marca até contraste legível. */
  mixWith: string;
  /** Fundo do modelo (para miniaturas na galeria). */
  previewBg: string;
  fontes: { display: string; corpo: string; mono?: string };
}

export const DECK_TEMPLATES: Record<DeckTemplateId, DeckTemplateDef> = {
  'primeira-pagina': {
    id: 'primeira-pagina',
    numero: '01',
    nome: 'Primeira Página',
    familia: 'Editorial, tipo revista',
    conceito: 'A proposta como reportagem de capa: uma tese forte, ritmo de leitura e números com voz.',
    melhorUso: 'PME familiares, clínicas, advogados, associações e clientes que valorizam discurso cuidado.',
    fallbackBrand: '#7B1E2B',
    surface: '#F4EFE4',
    mixWith: '#17140F',
    previewBg: '#F4EFE4',
    fontes: { display: 'Fraunces', corpo: 'Instrument Sans' },
  },
  'grelha-12': {
    id: 'grelha-12',
    numero: '02',
    nome: 'Grelha 12',
    familia: 'Suíço tipográfico',
    conceito: 'Clareza como argumento: grelha visível, tipografia enorme e uma única cor de sinal.',
    melhorUso: 'Indústria, logística, construção, tecnologia B2B e grupos que decidem por números.',
    fallbackBrand: '#D7261E',
    surface: '#F2F1ED',
    mixWith: '#0D0D0D',
    previewBg: '#F2F1ED',
    fontes: { display: 'Archivo', corpo: 'Archivo', mono: 'IBM Plex Mono' },
  },
  'sala-conselho': {
    id: 'sala-conselho',
    numero: '03',
    nome: 'Sala de Conselho',
    familia: 'Financeiro escuro premium',
    conceito: 'Relatório de conselho ao anoitecer: petróleo profundo, serifa de autoridade e números a latão.',
    melhorUso: 'Grupos, imobiliário, hotelaria, clínicas privadas e clientes com CFO externo.',
    fallbackBrand: '#C8A45A',
    surface: '#0B1518',
    mixWith: '#EFE9DB',
    previewBg: '#0B1518',
    fontes: { display: 'Instrument Serif', corpo: 'Manrope', mono: 'IBM Plex Mono' },
  },
  'caderno-projeto': {
    id: 'caderno-projeto',
    numero: '04',
    nome: 'Caderno de Projeto',
    familia: 'Blueprint técnico',
    conceito: 'Cada serviço é uma prancha, cada prazo é uma cota, cada preço é uma linha de medição.',
    melhorUso: 'Construção, engenharia, indústria, transportes e oficinas que valorizam rigor e prazos.',
    fallbackBrand: '#0B3B5E',
    surface: '#EEF3F5',
    mixWith: '#071A2B',
    previewBg: '#EEF3F5',
    fontes: { display: 'Barlow Condensed', corpo: 'IBM Plex Sans', mono: 'IBM Plex Mono' },
  },
  'a-mesa': {
    id: 'a-mesa',
    numero: '05',
    nome: 'À Mesa',
    familia: 'Humanista caloroso',
    conceito: 'Uma conversa à mesa: arcos macios, cor de barro e tipografia com calor humano.',
    melhorUso: 'Restauração, comércio local, clínicas, oficinas e PME familiares.',
    fallbackBrand: '#A8492F',
    surface: '#F5EDE1',
    mixWith: '#2C241F',
    previewBg: '#F5EDE1',
    fontes: { display: 'Bricolage Grotesque', corpo: 'Karla' },
  },
  horizonte: {
    id: 'horizonte',
    numero: '06',
    nome: 'Horizonte',
    familia: 'Glass/aurora sóbrio + bento',
    conceito: 'Consultoria moderna ao nascer do dia: porcelana clara, aurora suave e cartões de vidro em grelha bento.',
    melhorUso: 'Startups, agências, tecnologia, e-commerce e escritórios de contabilidade digital.',
    fallbackBrand: '#4F6DDE',
    surface: '#F4F4F1',
    mixWith: '#101828',
    previewBg: '#F4F4F1',
    fontes: { display: 'Sora', corpo: 'Figtree' },
  },
  'riso-razao': {
    id: 'riso-razao',
    numero: '07',
    nome: 'Riso & Razão',
    familia: 'Retro moderno risograph',
    conceito: 'Duas tintas, papel creme, grão e um pequeno desalinhamento de registo — criativa sem deixar de falar de contas.',
    melhorUso: 'Estúdios, arquitetura, moda, música, eventos, marketing e fundadores jovens.',
    fallbackBrand: '#1F49C8',
    surface: '#F3EBDD',
    mixWith: '#17151A',
    previewBg: '#F3EBDD',
    fontes: { display: 'Anton', corpo: 'Work Sans', mono: 'DM Mono' },
  },
};

export const TEMPLATE_LIST: DeckTemplateDef[] = DECK_TEMPLATE_IDS.map((id) => DECK_TEMPLATES[id]);

export function isTemplateId(value: unknown): value is DeckTemplateId {
  return typeof value === 'string' && (DECK_TEMPLATE_IDS as readonly string[]).includes(value);
}

/** Escolha explícita → válida; senão mapeia o tema antigo; senão default. */
export function resolveTemplateId(template?: string | null, tema?: DeckTheme | string | null): DeckTemplateId {
  if (isTemplateId(template)) return template;
  if (tema === 'escuro') return 'sala-conselho';
  if (tema === 'brand') return 'grelha-12';
  return DEFAULT_TEMPLATE;
}
