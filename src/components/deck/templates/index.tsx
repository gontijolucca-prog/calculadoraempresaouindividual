import type { ComponentType } from 'react';
import type { DeckTemplateId } from '../../../lib/deck/templates';
import type { TemplateProps } from './shared';
import { PrimeiraPagina } from './PrimeiraPagina';
import { Grelha12 } from './Grelha12';
import { SalaConselho } from './SalaConselho';
import { CadernoProjeto } from './CadernoProjeto';
import { AMesa } from './AMesa';
import { Horizonte } from './Horizonte';
import { RisoRazao } from './RisoRazao';

export const TEMPLATE_COMPONENTS: Record<DeckTemplateId, ComponentType<TemplateProps>> = {
  'primeira-pagina': PrimeiraPagina,
  'grelha-12': Grelha12,
  'sala-conselho': SalaConselho,
  'caderno-projeto': CadernoProjeto,
  'a-mesa': AMesa,
  horizonte: Horizonte,
  'riso-razao': RisoRazao,
};

export function TemplateSlide({ template, card, ctx }: TemplateProps & { template: DeckTemplateId }) {
  const C = TEMPLATE_COMPONENTS[template] ?? PrimeiraPagina;
  return <C card={card} ctx={ctx} />;
}
