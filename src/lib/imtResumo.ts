/**
 * Fonte única do simulador IMT (P0.3/P0.4): a partir do estado do simulador
 * devolve os parâmetros legíveis (PT-PT, sem códigos internos), os resultados,
 * os destaques do PDF e a memória de cálculo do caso. Usada pelo histórico
 * (simSummary.detailSimulacao / simResults.resultSimulacao), pelo PDF
 * (imtPdf) e — via estes — pelo ecrã. Nunca recalcula nada por fora do motor
 * (calcIMT): os números do PDF são exatamente os do ecrã.
 */
import {
  calcIMT, limitesImtJovem, idadeJovemValida, rotuloRegiaoImt,
  type EstadoBeneficioJovem, type IMTResult, type Localizacao, type TipoImovel,
} from './imt';
import { formatarEuros, formatarNumero, formatarPercentagem } from './formatos';

export interface LinhaImt { label: string; valor: string }

export interface ImtJovemResumo {
  estado: EstadoBeneficioJovem;
  /** Texto curto para a linha «Benefício IMT Jovem»: Não aplicável / Isenção total / Redução parcial. */
  label: string;
  /** Porque há (ou não) benefício, com idade, 1.ª habitação, HPP e limites do ano/região. */
  motivo: string;
  poupanca: number;
  limiteIsencao: number;
  limiteReducao: number;
}

export interface ImtResumo {
  resultado: IMTResult;
  inputs: LinhaImt[];
  resultados: LinhaImt[];
  destaques: LinhaImt[];
  metodo: string[];
  baseLegal: string;
  pressupostos: LinhaImt[];
  jovem: ImtJovemResumo;
}

const TIPOS: readonly TipoImovel[] = ['hpp', 'habitacao', 'urbano_outros', 'rustico', 'outros'];
const LOCALIZACOES: readonly Localizacao[] = ['continente', 'madeira', 'acores'];

const TIPO_LABEL: Record<TipoImovel, string> = {
  hpp: 'Habitação Própria e Permanente (HPP)',
  habitacao: 'Habitação Secundária / Investimento',
  urbano_outros: 'Prédio Urbano — Outros Fins (comércio, serviços)',
  rustico: 'Prédio Rústico',
  outros: 'Outros / Genérico',
};

const BENEFICIO_LABEL: Record<EstadoBeneficioJovem, string> = {
  nao_aplicavel: 'Não aplicável',
  isencao_total: 'Isenção total',
  reducao_parcial: 'Redução parcial',
};

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Rótulo PT-PT do tipo de imóvel (extenso, nunca o slug interno). */
export function rotuloTipoImovelImt(tipo: TipoImovel): string {
  return TIPO_LABEL[tipo] ?? TIPO_LABEL.hpp;
}

function motivoJovem(
  r: IMTResult,
  tipo: TipoImovel,
  primeiraHabitacao: boolean,
  idade: number,
  regiao: string,
): string {
  const limiteIsencao = formatarEuros(r.limiteIsencaoJovem);
  const limiteReducao = formatarEuros(r.limiteReducaoJovem);
  const condicoes = `idade ${formatarNumero(idade, 0)} anos (18–35), HPP e 1.ª habitação`;
  if (r.beneficioJovem === 'isencao_total') {
    return `Isenção total — IMT Jovem (CIMT, art. 11.º-A): ${condicoes}; valor até ${limiteIsencao} (limite de isenção, ${regiao}). IMT e Imposto de Selo isentos; poupança de ${formatarEuros(r.poupancaJovem)} face ao regime normal.`;
  }
  if (r.beneficioJovem === 'reducao_parcial') {
    return `Redução parcial — IMT Jovem (CIMT, art. 11.º-A): ${condicoes}; valor entre ${limiteIsencao} e ${limiteReducao} (${regiao}). O imposto incide só sobre o excedente acima de ${limiteIsencao}; poupança de ${formatarEuros(r.poupancaJovem)} face ao regime normal.`;
  }
  if (tipo !== 'hpp') return 'IMT Jovem: não aplicável — o benefício só existe em Habitação Própria e Permanente (HPP).';
  if (!primeiraHabitacao) return 'IMT Jovem: não aplicável — o benefício exige que o imóvel seja a 1.ª habitação do comprador.';
  if (!idadeJovemValida(idade)) {
    if (idade <= 0) return 'IMT Jovem: não aplicável — idade do comprador por preencher (o benefício exige 18 a 35 anos).';
    return `IMT Jovem: não aplicável — idade ${formatarNumero(idade, 0)} anos fora do intervalo de 18 a 35 anos.`;
  }
  // Elegível mas acima do teto de redução parcial: sem benefício.
  return `IMT Jovem: sem benefício — valor acima do limite de redução parcial (${limiteReducao}, ${regiao}); aplica-se a tabela normal.`;
}

/**
 * Resumo completo da simulação IMT. Devolve `null` quando não há valor de
 * aquisição (> 0): sem valor não há simulação nem PDF.
 */
export function imtResumo(state: unknown): ImtResumo | null {
  const s = (state ?? {}) as Record<string, unknown>;
  const valor = num(s.valor);
  if (valor <= 0) return null;

  const tipo: TipoImovel = TIPOS.includes(s.tipo as TipoImovel) ? (s.tipo as TipoImovel) : 'hpp';
  const localizacao: Localizacao = LOCALIZACOES.includes(s.localizacao as Localizacao)
    ? (s.localizacao as Localizacao)
    : 'continente';
  const primeiraHabitacao = !!s.primeiraHabitacao;
  const idade = num(s.idadeComprador);

  const r = calcIMT(valor, tipo, localizacao, primeiraHabitacao, idade);
  const regiao = rotuloRegiaoImt(localizacao);
  const { isencao: limiteIsencao, reducao: limiteReducao } = limitesImtJovem(localizacao);

  // ── Parâmetros (todos os inputs que mudam o resultado, legíveis) ───────
  const inputs: LinhaImt[] = [
    { label: 'Valor de aquisição', valor: formatarEuros(valor) },
    { label: 'Tipo de imóvel', valor: rotuloTipoImovelImt(tipo) },
    { label: 'Localização', valor: regiao },
    {
      label: 'Primeira habitação',
      valor: tipo === 'hpp' ? (primeiraHabitacao ? 'Sim' : 'Não') : 'Não aplicável',
    },
    {
      label: 'Idade do comprador',
      valor: tipo !== 'hpp' ? 'Não aplicável' : idade > 0 ? `${formatarNumero(idade, 0)} anos` : 'Por preencher',
    },
    { label: 'Tabela aplicada', valor: r.tabela },
  ];

  // ── Resultados ────────────────────────────────────────────────────────
  const totalAquisicao = valor + r.total;
  const resultados: LinhaImt[] = [
    { label: 'IMT', valor: formatarEuros(r.imt) },
    { label: 'Imposto de Selo', valor: formatarEuros(r.impostoSelo) },
    { label: 'Total de impostos', valor: formatarEuros(r.total) },
    { label: 'Valor total de aquisição', valor: formatarEuros(totalAquisicao) },
    { label: 'Taxa marginal do escalão', valor: formatarPercentagem(r.taxaAplicada) },
    { label: 'Taxa efetiva de IMT', valor: formatarPercentagem(r.taxaEfetivaImt) },
    { label: 'Benefício IMT Jovem', valor: BENEFICIO_LABEL[r.beneficioJovem] },
    { label: 'Poupança IMT Jovem', valor: formatarEuros(r.poupancaJovem) },
  ];

  // ── Destaques (até 3 cartões): Total de impostos SEMPRE primeiro ───────
  // Em isenção total não se mostram «três zeros»: Total 0,00 € + Poupança
  // IMT Jovem + Valor total de aquisição. Em redução parcial: Total, IMT e
  // Poupança. Sem benefício: Total, IMT e Valor total de aquisição.
  const cartaoTotal: LinhaImt = { label: 'Total de impostos', valor: formatarEuros(r.total) };
  const cartaoImt: LinhaImt = { label: 'IMT', valor: formatarEuros(r.imt) };
  const cartaoAquisicao: LinhaImt = { label: 'Valor total de aquisição', valor: formatarEuros(totalAquisicao) };
  const cartaoPoupanca: LinhaImt = { label: 'Poupança IMT Jovem', valor: formatarEuros(r.poupancaJovem) };
  let destaques: LinhaImt[];
  if (r.beneficioJovem === 'isencao_total') {
    destaques = [cartaoTotal, cartaoPoupanca, cartaoAquisicao];
  } else if (r.beneficioJovem === 'reducao_parcial') {
    destaques = [cartaoTotal, cartaoImt, cartaoPoupanca];
  } else {
    destaques = [cartaoTotal, cartaoImt, cartaoAquisicao];
  }

  // ── Pressupostos específicos do imóvel e do comprador ──────────────────
  const pressupostos: LinhaImt[] = [
    { label: 'Base de cálculo', valor: `Valor de aquisição indicado — ${formatarEuros(valor)}` },
    { label: 'VPT e outros ónus', valor: 'Não verificados (base = preço indicado)' },
    { label: 'Residência fiscal do comprador', valor: 'Portugal' },
    { label: 'Número de compradores', valor: 'Um comprador' },
    { label: 'Âmbito do cálculo', valor: 'IMT e Imposto de Selo (não inclui honorários, escritura, registo predial, comissão imobiliária nem IMI)' },
  ];

  return {
    resultado: r,
    inputs,
    resultados,
    destaques,
    metodo: r.formula,
    baseLegal: r.baseLegal,
    pressupostos,
    jovem: {
      estado: r.beneficioJovem,
      label: BENEFICIO_LABEL[r.beneficioJovem],
      motivo: motivoJovem(r, tipo, primeiraHabitacao, idade, regiao),
      poupanca: r.poupancaJovem,
      limiteIsencao,
      limiteReducao,
    },
  };
}
