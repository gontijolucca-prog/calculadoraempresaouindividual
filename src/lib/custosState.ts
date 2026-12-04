/**
 * Estado do simulador de Custos Diferidos (acréscimos e diferimentos).
 *
 * Vivia só em `useState` dentro do componente e perdia-se ao trocar de
 * cliente. Passa a viver no App como os outros simuladores (persistido em
 * `emp.sims.custos` e reposto ao trocar de empresa).
 */

export type CustosTipo = 'gasto' | 'proveito';

export interface CustosState {
  descricao: string;
  inicio: string;
  termo: string;
  valor: number;
  tipo: CustosTipo;
}

export function defaultCustosState(ano = new Date().getFullYear()): CustosState {
  return {
    descricao: '',
    inicio: `${ano}-01-01`,
    termo: `${ano}-12-31`,
    valor: 0,
    tipo: 'gasto',
  };
}
