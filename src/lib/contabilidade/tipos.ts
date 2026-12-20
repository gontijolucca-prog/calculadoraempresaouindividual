/**
 * Núcleo de contabilidade — tipos de dados.
 *
 * Os valores monetários são guardados em cêntimos (inteiros) para não haver
 * erros de arredondamento; a conversão para euros só acontece na interface e
 * na exportação SAF-T (PT), sempre com duas casas decimais.
 */

export const VERSAO_CONTABILIDADE = 1;

export type CategoriaConta = 'GR' | 'GA' | 'GM';
export type TipoLancamento = 'N' | 'R' | 'A' | 'J';
export type TaxonomiaSaft = 'S' | 'M' | 'N' | 'O';

export interface ContaContabil {
  /** Código da conta (2 a 30 caracteres, sem espaços). */
  id: string;
  descricao: string;
  categoria: CategoriaConta;
  /** Código da conta agrupadora imediata (obrigatório em GA/GM, proibido em GR). */
  agrupadora?: string;
  /** Código de classificação na taxonomia (obrigatório em GM, proibido em GR/GA). */
  taxonomia?: string;
}

export interface DiarioContabil {
  id: string;
  descricao: string;
}

export interface LinhaLancamento {
  /** Chave única da linha dentro do documento (RecordID no SAF-T). */
  id: string;
  contaId: string;
  /** Cêntimos, >= 0. Um dos lados tem de ser 0. */
  debito: number;
  credito: number;
  descricao: string;
}

export interface LancamentoContabil {
  id: string;
  /** `dataDocumento diario docArquivo` — chave única do movimento. */
  transactionId: string;
  diarioId: string;
  /** 1 a 12 (13 a 16 só em apuramento/ajustamento no último mês). */
  periodo: number;
  dataDocumento: string;
  dataMovimento: string;
  descricao: string;
  /** Número do documento no arquivo (sem espaços, 1 a 20). */
  docArquivo: string;
  tipo: TipoLancamento;
  /** Código do utilizador que registou o movimento. */
  sourceId: string;
  /** Data/hora do registo no sistema: AAAA-MM-DDThh:mm:ss (hora local, sem fuso). */
  sistemaEm: string;
  linhas: LinhaLancamento[];
  /** Preenchido quando este movimento reverte outro. */
  reversaoDe?: string;
  criadoEm: number;
  criadoPor: string;
}

export interface EventoAuditoriaContabil {
  id: string;
  em: number;
  utilizador: string;
  acao: string;
  detalhe: string;
  transactionId?: string;
  periodo?: number;
}

export interface PeriodoFechado {
  fechadoEm: number;
  fechadoPor: string;
}

export interface DadosExercicio {
  ano: number;
  inicio: string; // AAAA-MM-DD
  fim: string;    // AAAA-MM-DD
  companyId: string;
  nif: string;
  nome: string;
  enderecoDetalhe: string;
  localidade: string;
  codigoPostal: string;
  regiao?: string;
}

export interface ConfigSaft {
  productCompanyTaxID: string;
  productID: string;
  productVersion: string;
  softwareCertificateNumber: number;
}

export interface SaldoAbertura {
  debito: number;
  credito: number;
}

export interface ContabilidadeEmpresa {
  versao: typeof VERSAO_CONTABILIDADE;
  empresaId: string;
  exercicio: DadosExercicio;
  taxonomia: TaxonomiaSaft;
  contas: ContaContabil[];
  diarios: DiarioContabil[];
  /** Saldos de abertura por conta de movimento (código da conta → cêntimos). */
  saldosAbertura: Record<string, SaldoAbertura>;
  /** Apenas movimentos publicados; nunca são alterados nem apagados. */
  lancamentos: LancamentoContabil[];
  /** Chave `AAAA-MM` (ex.: `2026-01`). */
  periodosFechados: Record<string, PeriodoFechado>;
  auditoria: EventoAuditoriaContabil[];
  configSaft: ConfigSaft;
  atualizadoEm: number;
}

export interface EntradaLinha {
  contaId: string;
  debito: number;
  credito: number;
  descricao: string;
}

export interface DadosNovoLancamento {
  diarioId: string;
  dataDocumento: string;
  dataMovimento?: string;
  periodo?: number;
  descricao: string;
  docArquivo: string;
  tipo?: TipoLancamento;
  linhas: EntradaLinha[];
}

export interface ContextoUtilizador {
  utilizador: string;
  /** Momento do registo (ms). */
  agora?: number;
}
