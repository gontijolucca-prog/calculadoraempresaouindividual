/**
 * As 3 finalidades do criador de propostas. Cada uma define o modelo sugerido,
 * se o preço é obrigatório e o que precisa de existir para gerar.
 */
import type { DeckTemplateId } from './templates';

export type Finalidade = 'proposta' | 'fecho_contas' | 'apresentacao';

export const FINALIDADE_IDS: Finalidade[] = ['proposta', 'fecho_contas', 'apresentacao'];

export interface FinalidadeDef {
  id: Finalidade;
  /** Nome do cartão no passo 1 (texto exacto pedido). */
  label: string;
  descricao: string;
  templateDefault: DeckTemplateId;
  /** 'obrigatorio' = pricingFor sempre; 'opcional' = pode ficar sem preço. */
  priceMode: 'obrigatorio' | 'opcional';
  /** Precisa de um cliente existente com dados? */
  precisaCliente: boolean;
  /** Precisa de dados reais de fecho (obrigações/contabilidade/previsão)? */
  precisaFecho: boolean;
}

export const FINALIDADES: Record<Finalidade, FinalidadeDef> = {
  proposta: {
    id: 'proposta',
    label: 'Proposta a novo cliente',
    descricao: 'Honorários e âmbito de serviços para conquistar um cliente novo ou apresentar uma proposta fechada.',
    templateDefault: 'primeira-pagina',
    priceMode: 'obrigatorio',
    precisaCliente: false,
    precisaFecho: false,
  },
  fecho_contas: {
    id: 'fecho_contas',
    label: 'Fecho de contas',
    descricao: 'Relatório de fecho do exercício para um cliente actual: resultados, obrigações e próximos passos.',
    templateDefault: 'sala-conselho',
    priceMode: 'opcional',
    precisaCliente: true,
    precisaFecho: true,
  },
  apresentacao: {
    id: 'apresentacao',
    label: 'Apresentação / novo cliente',
    descricao: 'Apresentar o escritório a um potencial cliente: quem somos, o que fazemos e como trabalhamos.',
    templateDefault: 'horizonte',
    priceMode: 'opcional',
    precisaCliente: false,
    precisaFecho: false,
  },
};

export const FINALIDADE_LIST: FinalidadeDef[] = FINALIDADE_IDS.map((id) => FINALIDADES[id]);

export function isFinalidade(value: unknown): value is Finalidade {
  return typeof value === 'string' && (FINALIDADE_IDS as readonly string[]).includes(value);
}

export function resolveFinalidade(value?: string | null): Finalidade {
  return isFinalidade(value) ? value : 'proposta';
}
