/**
 * IMT — Imposto Municipal sobre Transmissões Onerosas de Imóveis
 * CIMT (Código do IMT) — valores atualizados OE 2026
 * Imposto de Selo: TGIS verba 1.1 — 0,8% sobre o valor
 *
 * O resultado inclui, além dos valores do motor, a memória de cálculo por
 * caso (tabela aplicada, escalão, taxa, parcela a abater, fórmula do IMT, do
 * Imposto de Selo e do benefício IMT Jovem) e as taxas derivadas. É esta a
 * fonte única usada pelo ecrã, pelo histórico e pelo PDF.
 */
import { formatarEuros } from './formatos';

export type TipoImovel =
  | 'hpp'           // Habitação Própria e Permanente
  | 'habitacao'     // Habitação (secundária/investimento)
  | 'urbano_outros' // Prédios Urbanos - outros fins
  | 'rustico'       // Prédios Rústicos
  | 'outros';       // Outros / genérico

export type Localizacao = 'continente' | 'madeira' | 'acores';

export type EstadoBeneficioJovem = 'nao_aplicavel' | 'isencao_total' | 'reducao_parcial';

export interface IMTEscalao {
  limite: number;
  taxa: number;
  deducao: number | null; // null = taxa plana (sem escalão progressivo)
}

export interface IMTResult {
  imt: number;
  impostoSelo: number;
  total: number;
  taxaAplicada: number;
  isento: boolean;
  isentoJovem: boolean;
  descricao: string;
  // ── Derivados (P0.3/P0.4) — não alteram os valores do motor ──────────
  /** IMT ÷ valor de aquisição (fração). */
  taxaEfetivaImt: number;
  /** (IMT + Imposto de Selo) ÷ valor de aquisição (fração). */
  taxaEfetivaTotal: number;
  /** Poupança face ao IMT + Selo normais (0 quando não há benefício IMT Jovem). */
  poupancaJovem: number;
  beneficioJovem: EstadoBeneficioJovem;
  limiteIsencaoJovem: number;
  limiteReducaoJovem: number;
  /** Nome legível da tabela aplicada (PT-PT, sem códigos internos). */
  tabela: string;
  /** Referência legal do caso (CIMT, art. 17.º; art. 11.º-A no IMT Jovem). */
  baseLegal: string;
  /** Memória de cálculo do caso, linha a linha. */
  formula: string[];
  /** Alias de `formula` (nome usado na especificação). */
  memoriaCalculo: string[];
}

// HPP — Habitação Própria e Permanente (Continente) — CIMT Art. 17º, OE 2026
const IMT_HPP_CONTINENTE: IMTEscalao[] = [
  { limite: 106346,   taxa: 0,     deducao: 0 },
  { limite: 145470,   taxa: 0.02,  deducao: 2126.92 },
  { limite: 198347,   taxa: 0.05,  deducao: 6491.02 },
  { limite: 330539,   taxa: 0.07,  deducao: 10457.96 },
  { limite: 660982,   taxa: 0.08,  deducao: 13763.35 },
  { limite: 1150853,  taxa: 0.06,  deducao: null },
  { limite: Infinity, taxa: 0.075, deducao: null },
];

// Habitação Secundária / Arrendamento / Outros fins não-HPP (Continente) —
// CIMT Art. 17.º, OE 2026 (atualização de 2% + alargamento da taxa 0% ao
// 1.º escalão — fonte: LOE 2026 / EY Tax Alert).
const IMT_HABITACAO_SECUNDARIA: IMTEscalao[] = [
  // Tabela III do Ofício 40129/2026 (habitação não permanente): 1% no 1.º
  // escalão; o 5.º escalão termina em 633 931 € (não 660 982 € da HPP).
  { limite: 106346,   taxa: 0.01,  deducao: 0 },
  { limite: 145470,   taxa: 0.02,  deducao: 1063.46 },
  { limite: 198347,   taxa: 0.05,  deducao: 5427.56 },
  { limite: 330539,   taxa: 0.07,  deducao: 9394.50 },
  { limite: 633931,   taxa: 0.08,  deducao: 12699.89 },
  { limite: 1150853,  taxa: 0.06,  deducao: null },
  { limite: Infinity, taxa: 0.075, deducao: null },
];

// Multiplicadores regionais (Madeira e Açores têm limites 25% superiores)
const MULTIPLICADOR_REGIONAL: Record<Localizacao, number> = {
  continente: 1.0,
  madeira: 1.25,
  acores: 1.25,
};

/** Limites do IMT Jovem no Continente (ano de referência 2026). */
export const LIMITE_ISENCAO_JOVEM = 330539;
export const LIMITE_REDUCAO_JOVEM = 660982;

/** Limites do IMT Jovem para uma localização (Madeira e Açores ×1,25). */
export function limitesImtJovem(localizacao: Localizacao): { isencao: number; reducao: number } {
  const mult = MULTIPLICADOR_REGIONAL[localizacao] ?? 1;
  return { isencao: LIMITE_ISENCAO_JOVEM * mult, reducao: LIMITE_REDUCAO_JOVEM * mult };
}

/**
 * Idade que dá acesso ao IMT Jovem: número finito entre 18 e 35 anos,
 * ambos inclusive. Vazio/0/undefined/NaN/17/36 não são elegíveis.
 */
export function idadeJovemValida(idadeComprador: unknown): boolean {
  return typeof idadeComprador === 'number'
    && Number.isFinite(idadeComprador)
    && idadeComprador >= 18
    && idadeComprador <= 35;
}

/** O IMT Jovem só existe em HPP, primeira habitação e idade válida (18–35). */
export function elegivelImtJovem(
  tipo: TipoImovel,
  primeiraHabitacao: boolean,
  idadeComprador: unknown,
): boolean {
  return tipo === 'hpp' && !!primeiraHabitacao && idadeJovemValida(idadeComprador);
}

/** Rótulo PT-PT da localização (nunca o código interno). */
export function rotuloRegiaoImt(localizacao: Localizacao): string {
  return localizacao === 'madeira' ? 'Madeira' : localizacao === 'acores' ? 'Açores' : 'Continente';
}

function calcIMTProgressivo(valor: number, tabela: IMTEscalao[]): number {
  for (const escalao of tabela) {
    if (valor <= escalao.limite) {
      if (escalao.deducao === null) {
        // taxa plana
        return valor * escalao.taxa;
      }
      return Math.max(0, valor * escalao.taxa - escalao.deducao);
    }
  }
  return 0;
}

function ajustarTabela(tabela: IMTEscalao[], mult: number): IMTEscalao[] {
  // As tabelas regionais escalam limites E parcelas a abater. Escalar só os
  // limites deixava a tabela descontínua (salto de ~531 € ao passar o limite).
  return tabela.map(e => ({
    ...e,
    limite: e.limite === Infinity ? Infinity : e.limite * mult,
    deducao: e.deducao === null ? null : e.deducao * mult,
  }));
}

// ── Memória de cálculo (texto PT-PT) ─────────────────────────────────────
const TAXA_SELO = 0.008;

/** Taxa em texto para as fórmulas: 0,07 → «7 %»; 0,008 → «0,8 %»; 0,065 → «6,5 %». */
function taxaTexto(fracao: number): string {
  const pct = new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 })
    .format((Number.isFinite(fracao) ? fracao : 0) * 100);
  return `${pct} %`;
}

/** Fórmula do escalão aplicado a uma base: «4.º escalão (até 330 539,00 €): 7 % × … = 3 542,04 €». */
function expressaoEscalao(tabela: IMTEscalao[], base: number, resultado: number): string {
  const achado = tabela.findIndex(e => base <= e.limite);
  const idx = achado < 0 ? tabela.length - 1 : achado;
  const esc = tabela[idx];
  const anterior = idx > 0 ? tabela[idx - 1].limite : 0;
  const faixa = esc.limite === Infinity
    ? `acima de ${formatarEuros(anterior)}`
    : `até ${formatarEuros(esc.limite)}`;
  const nome = `${idx + 1}.º escalão (${faixa})`;
  if (esc.taxa === 0) return `${nome}, taxa 0 %: IMT ${formatarEuros(0)}`;
  if (esc.deducao === null) {
    return `${nome}, taxa única ${taxaTexto(esc.taxa)}: ${taxaTexto(esc.taxa)} × ${formatarEuros(base)} = ${formatarEuros(resultado)}`;
  }
  return `${nome}: ${taxaTexto(esc.taxa)} × ${formatarEuros(base)} − ${formatarEuros(esc.deducao)} = ${formatarEuros(resultado)}`;
}

/** Linha do Imposto de Selo sobre uma base (por omissão, o valor total). */
function linhaSelo(base: number, resultado: number, notaBase = ''): string {
  return `Imposto de Selo${notaBase}: ${taxaTexto(TAXA_SELO)} × ${formatarEuros(base)} = ${formatarEuros(resultado)}.`;
}

function linhaTotal(imt: number, selo: number, total: number): string {
  return `Total de impostos: ${formatarEuros(imt)} + ${formatarEuros(selo)} = ${formatarEuros(total)}.`;
}

type BaseResultado = Omit<IMTResult, 'taxaEfetivaImt' | 'taxaEfetivaTotal' | 'memoriaCalculo'>;

function fechar(valor: number, base: BaseResultado): IMTResult {
  return {
    ...base,
    taxaEfetivaImt: valor > 0 ? base.imt / valor : 0,
    taxaEfetivaTotal: valor > 0 ? base.total / valor : 0,
    memoriaCalculo: base.formula,
  };
}

function resultadoVazio(): IMTResult {
  return {
    imt: 0, impostoSelo: 0, total: 0, taxaAplicada: 0, isento: false, isentoJovem: false,
    descricao: '',
    taxaEfetivaImt: 0, taxaEfetivaTotal: 0, poupancaJovem: 0, beneficioJovem: 'nao_aplicavel',
    limiteIsencaoJovem: 0, limiteReducaoJovem: 0, tabela: '', baseLegal: '', formula: [], memoriaCalculo: [],
  };
}

/** Taxa única (rústico 5 %, outros urbanos 6,5 %, outros 6,5 %). */
function calcTaxaUnica(
  valor: number,
  taxa: number,
  tabela: string,
  descricao: string,
  limiteIsencaoJovem: number,
  limiteReducaoJovem: number,
): IMTResult {
  const baseLegal = 'CIMT, art. 17.º';
  const imt = valor * taxa;
  const impostoSelo = valor * TAXA_SELO;
  const total = imt + impostoSelo;
  const formula = [
    `Tabela aplicada: ${tabela} — ${baseLegal}.`,
    `IMT: ${taxaTexto(taxa)} × ${formatarEuros(valor)} = ${formatarEuros(imt)}.`,
    linhaSelo(valor, impostoSelo),
    linhaTotal(imt, impostoSelo, total),
  ];
  return fechar(valor, {
    imt, impostoSelo, total, taxaAplicada: taxa, isento: false, isentoJovem: false, descricao,
    poupancaJovem: 0, beneficioJovem: 'nao_aplicavel',
    limiteIsencaoJovem, limiteReducaoJovem, tabela, baseLegal, formula,
  });
}

/**
 * Calcula o IMT e Imposto de Selo sobre a aquisição de um imóvel.
 *
 * @param valor Valor de aquisição (€)
 * @param tipo Tipo de imóvel
 * @param localizacao Continente, Madeira ou Açores
 * @param primeiraHabitacao Se é a primeira habitação do comprador (HPP)
 * @param idadeComprador Idade do comprador (para IMT Jovem)
 * @returns IMTResult (valores + memória de cálculo)
 */
export function calcIMT(
  valor: number,
  tipo: TipoImovel,
  localizacao: Localizacao,
  primeiraHabitacao: boolean,
  idadeComprador: number
): IMTResult {
  if (!Number.isFinite(valor) || valor <= 0) return resultadoVazio();

  const mult = MULTIPLICADOR_REGIONAL[localizacao] ?? 1;
  const regiao = rotuloRegiaoImt(localizacao);
  const { isencao: limiteIsencaoJovem, reducao: limiteReducaoJovem } = limitesImtJovem(localizacao);
  const jovem = elegivelImtJovem(tipo, primeiraHabitacao, idadeComprador);

  // Prédios rústicos: taxa plana 5%
  if (tipo === 'rustico') {
    return calcTaxaUnica(
      valor, 0.05, 'Prédio rústico — taxa única 5 %',
      'Prédio rústico — taxa plana 5% (CIMT Art. 17º)', limiteIsencaoJovem, limiteReducaoJovem,
    );
  }

  // Prédios urbanos outros fins: taxa plana 6.5%
  if (tipo === 'urbano_outros') {
    return calcTaxaUnica(
      valor, 0.065, 'Prédio urbano (outros fins) — taxa única 6,5 %',
      'Prédio urbano (outros fins) — taxa plana 6,5% (CIMT Art. 17º)', limiteIsencaoJovem, limiteReducaoJovem,
    );
  }

  // Outros
  if (tipo === 'outros') {
    return calcTaxaUnica(
      valor, 0.065, 'Outros — taxa única 6,5 %',
      'Outros — taxa plana 6,5% (CIMT Art. 17º)', limiteIsencaoJovem, limiteReducaoJovem,
    );
  }

  // HPP — Habitação Própria e Permanente
  if (tipo === 'hpp') {
    const tabelaEscaloes = ajustarTabela(IMT_HPP_CONTINENTE, mult);
    const tabela = `HPP — ${regiao}${mult !== 1 ? ' (limites +25 %)' : ''}`;
    const baseLegalNormal = 'CIMT, art. 17.º, n.º 1';
    const baseLegalJovem = 'CIMT, arts. 17.º e 11.º-A (DL n.º 48-A/2024; limites de 2026 atualizados pelo OE 2026)';

    const imtNormal = calcIMTProgressivo(valor, tabelaEscaloes);
    const seloNormal = valor * TAXA_SELO;
    const totalNormal = imtNormal + seloNormal;
    const expressaoNormal = expressaoEscalao(tabelaEscaloes, valor, imtNormal);

    if (jovem) {
      // IMT Jovem — CIMT Art. 11º-A (DL n.º 48-A/2024; limites OE 2026)
      if (valor <= limiteIsencaoJovem) {
        // Total isenção
        const formula = [
          `IMT Jovem — isenção total (CIMT, art. 11.º-A): ${formatarEuros(valor)} ≤ ${formatarEuros(limiteIsencaoJovem)} (limite de isenção, ${regiao}).`,
          `IMT: ${formatarEuros(0)}. Imposto de Selo: isento — ${formatarEuros(0)}.`,
          `Total de impostos: ${formatarEuros(0)}.`,
          `Poupança IMT Jovem: ${formatarEuros(totalNormal)} — IMT normal ${formatarEuros(imtNormal)} (${tabela}, ${expressaoNormal}) + Selo normal ${formatarEuros(seloNormal)} (${taxaTexto(TAXA_SELO)} × ${formatarEuros(valor)}).`,
        ];
        return fechar(valor, {
          imt: 0, impostoSelo: 0, total: 0,
          taxaAplicada: 0, isento: true, isentoJovem: true,
          descricao: `Isento IMT Jovem — valor ≤ ${new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(limiteIsencaoJovem)} (CIMT Art. 11º-A)`,
          poupancaJovem: totalNormal, beneficioJovem: 'isencao_total',
          limiteIsencaoJovem, limiteReducaoJovem, tabela, baseLegal: baseLegalJovem, formula,
        });
      }
      if (valor <= limiteReducaoJovem) {
        // CIMT Art. 11º-A: a redução parcial isenta a parte até ao limite de
        // isenção. O IMT devido = IMT_total(valor) − IMT_total(limiteIsenção)
        // (IMT marginal sobre o excedente). ⚠ Fórmula a confirmar por um contabilista.
        const imtLimite = calcIMTProgressivo(limiteIsencaoJovem, tabelaEscaloes);
        const imtJovem = Math.max(0, imtNormal - imtLimite);
        const taxaJovem = tabelaEscaloes.find(e => valor <= e.limite)?.taxa ?? 0;
        // Na redução parcial, o IS acompanha o IMT: incide só sobre o
        // excedente acima do limite de isenção (0,8%).
        const excedente = Math.max(0, valor - limiteIsencaoJovem);
        const impostoSeloJovem = excedente * TAXA_SELO;
        const total = imtJovem + impostoSeloJovem;
        const poupanca = totalNormal - total;
        const formula = [
          `IMT Jovem — redução parcial (CIMT, art. 11.º-A): isenta a base até ${formatarEuros(limiteIsencaoJovem)} (limite de isenção, ${regiao}); o imposto incide só sobre o excedente.`,
          `IMT normal: ${tabela}, ${expressaoNormal}.`,
          `IMT sobre a base isenta: ${expressaoEscalao(tabelaEscaloes, limiteIsencaoJovem, imtLimite)}.`,
          `IMT devido: ${formatarEuros(imtNormal)} − ${formatarEuros(imtLimite)} = ${formatarEuros(imtJovem)} (${taxaTexto(taxaJovem)} × ${formatarEuros(excedente)}, o excedente acima de ${formatarEuros(limiteIsencaoJovem)}).`,
          linhaSelo(excedente, impostoSeloJovem, ' sobre o excedente'),
          linhaTotal(imtJovem, impostoSeloJovem, total),
          `Poupança IMT Jovem: ${formatarEuros(totalNormal)} (IMT + Selo normais) − ${formatarEuros(total)} = ${formatarEuros(poupanca)}.`,
        ];
        return fechar(valor, {
          imt: imtJovem, impostoSelo: impostoSeloJovem, total,
          taxaAplicada: taxaJovem, isento: false, isentoJovem: true,
          descricao: `IMT Jovem — redução parcial (excedente a ${new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(limiteIsencaoJovem)}). IS só sobre o excedente.`,
          poupancaJovem: poupanca, beneficioJovem: 'reducao_parcial',
          limiteIsencaoJovem, limiteReducaoJovem, tabela, baseLegal: baseLegalJovem, formula,
        });
      }
      // Acima do tecto jovem: sem benefício — IMT e IS normais (o jovem não
      // isenta nem reduz nada acima de 660 982 €).
    }

    const imt = imtNormal;
    const impostoSelo = seloNormal;
    const total = totalNormal;
    const taxaEscalao = tabelaEscaloes.find(e => valor <= e.limite);
    const formula: string[] = [];
    if (jovem) {
      formula.push(`IMT Jovem: sem benefício — ${formatarEuros(valor)} acima do limite de redução parcial (${formatarEuros(limiteReducaoJovem)}, ${regiao}); aplica-se a tabela normal.`);
    } else {
      formula.push('IMT Jovem: não aplicável (requer HPP, 1.ª habitação e idade entre 18 e 35 anos).');
    }
    formula.push(
      `${tabela}, ${expressaoNormal}.`,
      linhaSelo(valor, impostoSelo),
      linhaTotal(imt, impostoSelo, total),
    );
    return fechar(valor, {
      imt, impostoSelo, total,
      taxaAplicada: taxaEscalao?.taxa ?? 0,
      isento: imt === 0,
      isentoJovem: false,
      descricao: primeiraHabitacao ? 'HPP — Habitação Própria e Permanente (CIMT Art. 17º, n.º 1)' : 'HPP — escalões progressivos',
      poupancaJovem: 0, beneficioJovem: 'nao_aplicavel',
      limiteIsencaoJovem, limiteReducaoJovem, tabela, baseLegal: baseLegalNormal, formula,
    });
  }

  // Habitação secundária / arrendamento
  const tabelaEscaloes = ajustarTabela(IMT_HABITACAO_SECUNDARIA, mult);
  const tabela = `Habitação secundária — ${regiao}${mult !== 1 ? ' (limites +25 %)' : ''}`;
  const baseLegal = 'CIMT, art. 17.º, n.º 2';
  const imt = calcIMTProgressivo(valor, tabelaEscaloes);
  const impostoSelo = valor * TAXA_SELO;
  const total = imt + impostoSelo;
  const taxaEscalao = tabelaEscaloes.find(e => valor <= e.limite);
  const formula = [
    `${tabela}, ${expressaoEscalao(tabelaEscaloes, valor, imt)}.`,
    linhaSelo(valor, impostoSelo),
    linhaTotal(imt, impostoSelo, total),
  ];
  return fechar(valor, {
    imt, impostoSelo, total,
    taxaAplicada: taxaEscalao?.taxa ?? 0,
    isento: false, isentoJovem: false,
    descricao: 'Habitação (secundária / investimento) — escalões progressivos (CIMT Art. 17º, n.º 2)',
    poupancaJovem: 0, beneficioJovem: 'nao_aplicavel',
    limiteIsencaoJovem, limiteReducaoJovem, tabela, baseLegal, formula,
  });
}
