import type { ModoAquisicao } from './viaturasFinanciamento';
import type { ClientProfile } from '../ClientProfile';

export interface AquisicaoState {
  categoria: 'passageiros' | 'comercial' | 'comercial_n1' | 'moto';
  motor: string;
  ivaRegime: 'normal' | 'second_hand' | 'leasing';
  activity: string;
  regimeTributario: 'irc' | 'irs';
  price: number;
  maintenanceCost: number;
  insuranceCost: number;
  fuelCost: number;
  /** Campos marcados como "não aplicável" (desativados e a 0). */
  na?: string[];
  modoAquisicao?: ModoAquisicao;
  financiamento?: Record<string, unknown>;
}

/** Semente da ficha do cliente: regime tributário pela entidade (ENI→IRS,
 *  sociedade→IRC), categoria/motor/preço do diagnóstico de viaturas. */
export function seedAquisicaoFromProfile(p: ClientProfile): Partial<AquisicaoState> {
  const diag = p.viaturasDiag;
  return {
    regimeTributario: p.tipoEntidade === 'eni' ? 'irs' : 'irc',
    categoria: diag?.tipo?.comercial && !diag?.tipo?.passageiros ? 'comercial' : 'passageiros',
    motor: diag?.tipo?.eletrico ? 'electric' : diag?.tipo?.hibrido ? 'hybrid' : 'diesel',
    price: diag?.valor && diag.valor > 0 ? diag.valor : 0,
  };
}

export const defaultAquisicaoState: AquisicaoState = {
  categoria: 'passageiros', motor: 'diesel', ivaRegime: 'normal', activity: 'other',
  regimeTributario: 'irc', price: 0, maintenanceCost: 0, insuranceCost: 0, fuelCost: 0,
  modoAquisicao: 'compra',
  financiamento: { entrada: 0, duracaoMeses: 48, tanPercent: 6, valorResidual: 0 },
};
