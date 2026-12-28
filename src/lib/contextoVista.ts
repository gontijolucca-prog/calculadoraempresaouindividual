/**
 * Contexto da vista para a barra fina no topo ("Gabinete / Mapa RH").
 * Lógica pura e testável — o componente em `Layouts.tsx` só a desenha.
 */
import { TAB_GABINETE_FALLBACK } from './gabineteTabs';

export type VistaId = string;

/** Nome do grupo de navegação a que a vista pertence. */
const GRUPO_VIEW: Record<string, string> = {
  gabinete: 'Gabinete', empresas: 'Carteira', profile: 'Carteira', historico: 'Carteira',
  proposta: 'Pacote cliente', exportar: 'Pacote cliente',
  hub: 'Simuladores', tax: 'Simuladores', vehicle: 'Simuladores', aquisicao: 'Simuladores',
  ticket: 'Simuladores', selfss: 'Simuladores', diagnostico: 'Simuladores', imoveis: 'Simuladores',
  imt: 'Simuladores', salario: 'Simuladores', irs: 'Simuladores', previsa: 'Simuladores',
  custos: 'Ferramentas', legal: 'Ferramentas', 'office-settings': 'Ferramentas',
  contabilidade: 'Contabilidade',
};

/** Títulos das vistas (espelham a barra de topo). */
export const TITULOS_VISTA: Record<string, string> = {
  empresas: 'Lista de Empresas', profile: 'Perfil do Cliente', tax: 'Fiscal', vehicle: 'Viaturas',
  aquisicao: 'Aquisição', ticket: 'Tickets', selfss: 'SS Independente', diagnostico: 'Diagnóstico',
  imoveis: 'Imóveis', imt: 'IMT', salario: 'Salário', irs: 'IRS', previsa: 'Previsão',
  legal: 'Base Legal', gabinete: 'Gabinete', proposta: 'Fazer Proposta', historico: 'Histórico',
  custos: 'Custos Diferidos', exportar: 'Exportar', hub: 'Simuladores', 'office-settings': 'Escritório',
  contabilidade: 'Contabilidade',
};

/** Etiquetas das tabs visíveis do gabinete (a tab ativa completa o contexto). */
export const ETIQUETAS_GABINETE: Record<string, string> = {
  'mapa-geral': 'Mapa Geral',
  dashboard: 'Mapa Fiscal',
  'mapa-controlo': 'Mapa de contabilidade',
  'mapa-rh': 'Mapa RH',
  equipa: 'Equipa',
  agenda: 'Agenda',
  cofre: 'Cofre',
  lixeira: 'Lixeira',
};

export function grupoDaVista(view: VistaId): string {
  return GRUPO_VIEW[view] || 'Estudo 360';
}

/** Nome a mostrar: dentro do gabinete é a tab; fora é o título da vista. */
export function nomeDaVista(view: VistaId, gabineteTab?: string): string {
  // Abas ocultas/desconhecidas caem no mesmo fallback da navegação (Mapa Geral).
  if (view === 'gabinete') return ETIQUETAS_GABINETE[gabineteTab || ''] || ETIQUETAS_GABINETE[TAB_GABINETE_FALLBACK] || 'Mapa Geral';
  return TITULOS_VISTA[view] || 'Estudo 360';
}
