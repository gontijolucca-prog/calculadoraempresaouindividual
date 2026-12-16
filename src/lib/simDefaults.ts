/**
 * Estados iniciais dos simuladores derivados do perfil do cliente. Extraídos
 * para um lib partilhado para que tanto o App como a vista "Exportar documentos"
 * (que gera o Pacote do Cliente para a empresa selecionada) cheguem aos mesmos
 * valores por defeito quando uma empresa ainda não tem o simulador preenchido.
 *
 * Sem dados fantasma: os campos numéricos começam a ZERO; só o que vem do perfil
 * (faturação, idade, tipo de atividade…) chega preenchido.
 */
import type { ClientProfile } from '../ClientProfile';
import type { TicketSimulatorState } from '../TicketSimulator';
import { derramaDoConcelho } from './derramaMunicipal2025';
import type { DiagnosticoState } from '../DiagnosticoAutonomia';
import type { ImoveisState } from '../ImoveisEmpresa';
import type { IMTState } from '../IMTSimulator';
import type { SalarioState } from '../SalarioLiquidoSimulator';
import { defaultIRSState, type IRSState } from './irs';
import type { PreviSaState } from '../previSaState';

export interface TaxSimulatorState {
  profSit: string; currentInc: number; age: number; isMainAct: boolean;
  monthlyNeed: number; isServices: boolean; b2b: boolean; rev: number;
  isSeasonal: boolean; invEquip: number; invLic: number; invWorks: number;
  invFundo: number; fixedMo: number; varYr: number; accMoLda: number;
  accMoEni: number; anosAtividade: number; transparenciaFiscal: boolean;
  taxaDerramaMunicipal?: number;
  nrSocios?: number; atividadeArt151?: boolean;
  /** Análise completa de enquadramento 2026 (2 camadas) — inputs guardados. */
  enq2026?: Record<string, unknown>;
  /** True = abrir na vista "Análise completa" em vez da comparação rápida. */
  vistaCompleta?: boolean;
}

export interface VehicleSimulatorState {
  category: 'comercial' | 'passageiros'; engineType: string; price: number;
  ivaRegime: string; activity: string; maintenanceCost: number;
  insuranceCost: number; fuelCost: number; exemptTA: boolean; phevCompliant: boolean;
  agravamentoTA?: boolean;
}

export interface SSState {
  income: number; regime: 'general' | 'simplified';
  tipoRendimento: 'servicos' | 'bens'; primeiroAno: boolean;
  /** Ajuste opcional da base ±25% (CRC art. 164.º), só simplificado. */
  ajusteBasePct?: number;
  /** Acumula com trabalho dependente (CRC art. 163.º n.º 4). */
  acumulaDependente?: boolean;
}

export type { TicketSimulatorState };

export const getInitialTaxState = (p: ClientProfile): TaxSimulatorState => ({
  profSit: p.tipoEntidade === 'eni' ? 'outro' : 'tco',
  currentInc: 0, age: p.idade || 0, isMainAct: p.tipoEntidade !== 'eni',
  monthlyNeed: 0, isServices: p.atividadePrincipal !== 'bens' && p.atividadePrincipal !== 'vendas_restauracao',
  b2b: true, rev: p.faturaçaoAnualPrevista || 0, isSeasonal: p.isSazonal,
  // Investimento previsto — vem do diagnóstico da ficha (não voltar a pedir).
  invEquip: p.investimento?.equipamentos || 0,
  invLic: 0,
  invWorks: p.investimento?.obras || 0,
  invFundo: p.investimento?.stock || 0,
  // Custos da ficha são ANUAIS: fixos (rendas, serviços externos, viaturas,
  // equipamentos) → mensal; variáveis (mercadorias, combustíveis, outros) → ano.
  fixedMo: Math.round(((p.custos?.rendas || 0) + (p.custos?.servicosExternos || 0) + (p.custos?.viaturas || 0) + (p.custos?.equipamentos || 0)) / 12),
  varYr: (p.custos?.mercadorias || 0) + (p.custos?.combustiveis || 0) + (p.custos?.outros || 0),
  accMoLda: 0, accMoEni: 0,
  anosAtividade: p.inicioAtividade > 0 ? Math.max(0, new Date().getFullYear() - p.inicioAtividade) : 0,
  transparenciaFiscal: p.regimeContabilidade === 'transparencia_fiscal',
  nrSocios: p.societaria?.numeroSocios && p.societaria.numeroSocios > 0 ? p.societaria.numeroSocios : 1,
  atividadeArt151: p.atividadePrincipal === 'servicos_listados',
  taxaDerramaMunicipal: taxaDerramaAuto(p.localidade, p.faturaçaoAnualPrevista || 0),
});

/** Derrama municipal automática do concelho da ficha (tabela 2025); 0 se não
 *  houver correspondência ou se o VN estiver dentro da isenção declarada. */
export function taxaDerramaAuto(localidade: string | undefined, volumeNegocios: number): number {
  const d = derramaDoConcelho(localidade ?? '');
  if (!d) return 0;
  if (d.isencaoVN != null && volumeNegocios > 0 && volumeNegocios <= d.isencaoVN) return 0;
  return d.taxa / 100;
}

export const getInitialVehicleState = (p?: ClientProfile): VehicleSimulatorState => ({
  // Categoria/motor derivados do diagnóstico de viaturas da ficha, quando existe.
  category: p?.viaturasDiag?.tipo?.comercial && !p?.viaturasDiag?.tipo?.passageiros ? 'comercial' : 'passageiros',
  engineType: p?.viaturasDiag?.tipo?.eletrico ? 'electric' : p?.viaturasDiag?.tipo?.hibrido ? 'hybrid' : 'diesel',
  price: p?.viaturasDiag?.valor && p.viaturasDiag.valor > 0 ? p.viaturasDiag.valor : 0,
  ivaRegime: 'normal', activity: p?.atividadePrincipal === 'bens' ? 'goods' : 'other', maintenanceCost: 0,
  insuranceCost: 0, fuelCost: 0, exemptTA: false, phevCompliant: true,
  agravamentoTA: false,
});

export const getInitialTicketState = (p: ClientProfile): TicketSimulatorState => ({
  tipoTicket: 'restaurante',
  employees: p.nrFuncionarios || 0,
  ticketValue: p.valorTicket || 0,
  tipoSubsidio: 'cartao',
  daysPerMonth: 22,
  months: 12,
  valorAnualPorPessoa: 0,
  tipoVeiculo: 'passageiros',
});

export const getInitialSSState = (p: ClientProfile): SSState => ({
  income: p.rendimentoMensalEni || 0,
  // Regime e 1.º ano vêm da ficha (regimeSs + ano de início de atividade).
  regime: p.regimeSs === 'general' ? 'general' : 'simplified',
  tipoRendimento: p.tipoRendimentoSs,
  primeiroAno: p.inicioAtividade > 0 && p.inicioAtividade >= new Date().getFullYear(),
});

// ─── Sementes restantes (Diagnóstico/Imóveis/IMT/Salário/IRS) + identidade da Previsão ───
/** Semeia a identidade da Previsão a partir da ficha — só preenche campos
 *  VAZIOS (NIF, designação, VN, concelho), nunca sobrescreve o editado à mão. */
export const previsaComIdentidade = (baseSt: PreviSaState, p: ClientProfile): PreviSaState => ({
  ...baseSt,
  nif: baseSt.nif || p.nif || '',
  designacao: baseSt.designacao || p.nomeCliente || '',
  volumeNegocios: baseSt.volumeNegocios > 0 ? baseSt.volumeNegocios : p.faturaçaoAnualPrevista || 0,
  concelho: baseSt.concelho || p.localidade || '',
});

export const getInitialDiagnosticoState = (p: ClientProfile, tax: TaxSimulatorState): DiagnosticoState => {
  // Balanço da contabilidade (SAF-T/perfil) preenche os pilares financeiros —
  // não voltar a pedir o que a app já sabe. Pilar 5 (operacional) fica manual.
  const k = (p.contabilidade ?? {}) as Partial<ClientProfile['contabilidade']>;
  const n = (v: number | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const ativoCorrente = n(k.inventarios) + n(k.clientes) + n(k.estadoOutrosAtivo) + n(k.outrosAtivosCorrentes) + n(k.caixaDepositos);
  const ativoTotal = ativoCorrente + n(k.ativoFixoTangivel) + n(k.ativoIntangivel) + n(k.investimentosFinanceiros);
  const passivoCorrente = n(k.fornecedores) + n(k.estadoOutrosPassivo) + n(k.outrosPassivos);
  const passivoTotal = passivoCorrente + n(k.financiamentosObtidos) + n(k.provisoes);
  const capitaisProprios = n(k.capitalRealizado) + n(k.reservasResultadosTransitados) + n(k.resultadoLiquido) + n(k.outrasVariacoesCapital);
  const rl = n(k.resultadoLiquido);
  return {
    capitaisProprios, ativoTotal, passivoTotal,
    ativoCorrente, passivoCorrente, disponibilidades: n(k.caixaDepositos),
    custoFixoMensal: tax.fixedMo || 0, resultadoLiquido: rl,
    volumeNegocios: p.faturaçaoAnualPrevista || 0,
    ebitda: rl < 0 ? 'negativo' : 'positivo',
    faturacaoMaiorCliente: n(k.vendasMaiorCliente),
    financiamentoExterno: n(k.financiamentosObtidos),
    // "Total de fontes de financiamento" inclui externos + capital dos sócios.
    totalFinanciamento: n(k.financiamentosObtidos) + n(k.capitalRealizado),
    processosDefinidos: false, softwareGestao: false, equipaAutonoma: false,
    baixaDependenciaGerente: false, controlFinanceiro: false,
  };
};

export const getInitialImoveisState = (_p: ClientProfile): ImoveisState => ({
  valorImovel: 0, tipoUso: 'comercial', temApoiosPT2030: false,
  horizonteInvestimento: 'longo', precisaLiquidezMensal: false,
  precisaReforcoCE: false, tipoAtividade: 'geral',
});

export const getInitialIMTState = (p: ClientProfile): IMTState => ({
  valor: 0, tipo: 'hpp', localizacao: 'continente',
  primeiraHabitacao: true, idadeComprador: p.idade || 0,
});

export const getInitialSalarioState = (p: ClientProfile): SalarioState => ({
  salarioBruto: 0,
  estadoCivil: p.estadoCivil === 'casado' ? 'casado_1titular' : 'solteiro',
  nrDependentes: p.nrDependentes || 0, localizacao: 'continente',
  duodecimos: false, subsidioAlimentacaoDiario: p.valorTicket || 0,
  tipoSubsidio: p.valorTicket && p.valorTicket > 0 ? 'cartao' : 'dinheiro', diasSubsidio: 22,
  irsJovem: p.beneficioJovem && (p.idade || 0) <= 35,
  anosAtividade: p.inicioAtividade > 0 ? Math.max(0, new Date().getFullYear() - p.inicioAtividade) : 0,
  idade: p.idade || 0,
  taxaSeguroTrabalho: 1.0,
  deficiente: false,
});

// IRS (Modelo 3) — pré-preenche o que o Perfil já sabe, sem inventar rendimentos.
// Casado / união de facto → tributação conjunta com 2 sujeitos passivos (o
// quociente familiar só fica correto com os dois no agregado). Rendimentos a 0.
export const getInitialIRSState = (p: ClientProfile): IRSState => {
  const base = defaultIRSState();
  const conjunto = p.estadoCivil === 'casado' || p.estadoCivil === 'uniao_facto';
  // Anos completos de atividade para o escalonamento do IRS Jovem (0 = sem benefício).
  const irsJovemAno = p.beneficioJovem && (p.idade || 0) <= 35 && p.inicioAtividade > 0
    ? Math.max(0, new Date().getFullYear() - p.inicioAtividade) : 0;
  const spA = { ...base.agregado[0], irsJovemAno };
  return {
    ...base,
    cenario: conjunto ? 'conjunto' : 'individual',
    dependentes: p.nrDependentes || 0,
    agregado: conjunto
      ? [
          spA,
          { relacao: 'Sujeito Passivo B', nome: '', rendTrabalho: 0, contribuicoes: 0, retencao: 0, atividade: 0, coefAtividade: 0.75, irsJovemAno: 0, pagamentosConta: 0 },
        ]
      : [spA],
  };
};
