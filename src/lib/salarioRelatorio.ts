/**
 * Textos do relatório PDF do simulador de Salário Líquido (sim:salario).
 *
 * Módulo leve (sem jsPDF) para o SimulatorPrint o poder importar sem puxar o
 * motor de PDF para o bundle inicial. O documento em si é construído em
 * simSalarioPdf.ts.
 *
 * R5 — método de cálculo completo e fiel ao motor (tabelas oficiais I–VII,
 *      IRS Jovem, Segurança Social, seguro de acidentes de trabalho, subsídio
 *      de alimentação e fórmulas do líquido e do custo do empregador).
 * R7 — um único aviso legal (a caixa de pressupostos); o rodapé é curto e
 *      próprio, para não repetir «Cálculos indicativos».
 */
import { calcSalarioLiquido, salarioParamsFromState } from './salario';
import { rotuloFonteRetencao, rotuloLocalizacao } from './rotulosDocumento';
import { nomeMarcaDocumento } from './marcaDocumento';
import type { OfficeSettings } from './officeSettings';

export const SALARIO_PDF_TITULO = 'Simulação de Salário Líquido';
export const SALARIO_PDF_SUBTITULO = 'Relatório resumido da simulação efetuada.';

/** Nome do ficheiro com um único «Simulacao» (nunca Simulacao_Simulacao_…). */
export function nomeFicheiroSalario(cliente?: string | null): string {
  const nome = String(cliente ?? '').trim();
  return nome ? `Simulacao_Salario-Liquido_${nome}` : 'Simulacao_Salario-Liquido';
}

/** Rodapé curto próprio do salário: não repete a nota legal (que vive na caixa de pressupostos). */
export function rodapeSalario(office?: Partial<OfficeSettings> | null): string {
  return `${nomeMarcaDocumento(office, 'Gabinete')} · documento confidencial`;
}

/** Texto «Como se calcula» do salário (R5), fiel às regras de 2026 do motor. */
export const SALARIO_METODO =
  'Tabelas oficiais de retenção na fonte de IRS de 2026 (Categoria A), tabelas I a VII conforme o estado civil, os dependentes e a deficiência: '
  + 'Continente — Despacho SEAF de 05/01/2026; Madeira — Despacho n.º 19/2026 (AT-RAM); Açores — Despacho n.º 1179/2026. '
  + 'Retenção mensal = remuneração × taxa − parcela a abater − parcela por dependente × n.º de dependentes, arredondada por defeito; '
  + 'subsídios de férias e Natal com retenção autónoma (art. 99.º-C) e, em duodécimos, a parte proporcional. '
  + 'IRS Jovem (art. 12.º-B do CIRS): isenção de 100% no 1.º ano de atividade, 75% nos anos 2 a 4, 50% nos anos 5 a 7 e 25% nos anos 8 a 10, até aos 35 anos e com o teto anual de 55 × IAS; '
  + 'a taxa efetiva aplica-se apenas à parte não isenta. '
  + 'Segurança Social: 11% a cargo do trabalhador e 23,75% a cargo do empregador. '
  + 'Subsídio de alimentação: isento até 10,46 €/dia em cartão eletrónico ou 6,15 €/dia em dinheiro (Despacho n.º 233-A/2026); o excesso é tributável — sujeito a IRS e a Segurança Social. '
  + 'Líquido mensal = salário bruto (+ duodécimos) − Segurança Social (11%) − retenção IRS + subsídio de alimentação. '
  + 'Custo para o empregador = salário bruto + Segurança Social patronal (23,75%) + seguro de acidentes de trabalho (taxa indicada × salário bruto), '
  + '× 14 remunerações por ano, + subsídio de alimentação × 11 meses.';

/**
 * Nota legal única do relatório de salário (R7): pressupostos, valores de 2026,
 * tabela/fonte oficial (ou aviso de retenção estimada quando a região não tem
 * tabelas oficiais), retenção mensal ≠ IRS final, cálculos indicativos e a
 * limitação de responsabilidade. `retencaoOficial` permite fixar o estado
 * (por omissão vem do resultado do motor).
 */
export function notaSalario(state: unknown, retencaoOficial?: boolean): string {
  const p = salarioParamsFromState(state);
  const oficial = retencaoOficial ?? calcSalarioLiquido(p).retencaoOficial;
  const regiao = rotuloLocalizacao(p.localizacao);
  const fonte = rotuloFonteRetencao(p.localizacao);
  return [
    'Pressupostos: valores de 2026 calculados com as taxas e escalões em vigor e com os dados introduzidos na simulação.',
    oficial
      ? `Retenção na fonte segundo as tabelas oficiais I–VII de 2026 (${fonte}).`
      : `Atenção — ${regiao}: retenção estimada, por não existirem tabelas oficiais publicadas para 2026; o valor não substitui o recibo de vencimento.`,
    'A retenção mensal não é o IRS final — o acerto faz-se na declaração anual.',
    'Cálculos indicativos — confirme os valores e o enquadramento com o seu Contabilista Certificado.',
    'Estimativa dependente dos pressupostos assumidos e dos dados introduzidos; não constitui proposta, garantia de resultado nem aconselhamento fiscal ou jurídico.',
  ].join(' ');
}
