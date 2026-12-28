/**
 * IMT — Imposto Municipal sobre Transmissões Onerosas de Imóveis
 * CIMT (Código do IMT) — valores atualizados OE 2026
 * Imposto de Selo: TGIS verba 1.1 — 0.8% sobre o valor
 */

export type TipoImovel =
  | 'hpp'           // Habitação Própria e Permanente
  | 'habitacao'     // Habitação (secundária/investimento)
  | 'urbano_outros' // Prédios Urbanos - outros fins
  | 'rustico'       // Prédios Rústicos
  | 'outros';       // Outros / genérico

export type Localizacao = 'continente' | 'madeira' | 'acores';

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

/**
 * Calcula o IMT e Imposto de Selo sobre a aquisição de um imóvel.
 *
 * @param valor Valor de aquisição (€)
 * @param tipo Tipo de imóvel
 * @param localizacao Continente, Madeira ou Açores
 * @param primeiraHabitacao Se é a primeira habitação do comprador (HPP)
 * @param idadeComprador Idade do comprador (para IMT Jovem)
 * @returns IMTResult
 */
export function calcIMT(
  valor: number,
  tipo: TipoImovel,
  localizacao: Localizacao,
  primeiraHabitacao: boolean,
  idadeComprador: number
): IMTResult {
  if (!Number.isFinite(valor) || valor <= 0) {
    return { imt: 0, impostoSelo: 0, total: 0, taxaAplicada: 0, isento: false, isentoJovem: false, descricao: '' };
  }

  const mult = MULTIPLICADOR_REGIONAL[localizacao] ?? 1;
  const jovem = elegivelImtJovem(tipo, primeiraHabitacao, idadeComprador);

  // Prédios rústicos: taxa plana 5%
  if (tipo === 'rustico') {
    const imt = valor * 0.05;
    const impostoSelo = valor * 0.008;
    return {
      imt, impostoSelo, total: imt + impostoSelo,
      taxaAplicada: 0.05, isento: false, isentoJovem: false,
      descricao: 'Prédio rústico — taxa plana 5% (CIMT Art. 17º)',
    };
  }

  // Prédios urbanos outros fins: taxa plana 6.5%
  if (tipo === 'urbano_outros') {
    const imt = valor * 0.065;
    const impostoSelo = valor * 0.008;
    return {
      imt, impostoSelo, total: imt + impostoSelo,
      taxaAplicada: 0.065, isento: false, isentoJovem: false,
      descricao: 'Prédio urbano (outros fins) — taxa plana 6,5% (CIMT Art. 17º)',
    };
  }

  // Outros
  if (tipo === 'outros') {
    const imt = valor * 0.065;
    const impostoSelo = valor * 0.008;
    return {
      imt, impostoSelo, total: imt + impostoSelo,
      taxaAplicada: 0.065, isento: false, isentoJovem: false,
      descricao: 'Outros — taxa plana 6,5% (CIMT Art. 17º)',
    };
  }

  // HPP — Habitação Própria e Permanente
  if (tipo === 'hpp') {
    const tabela = ajustarTabela(IMT_HPP_CONTINENTE, mult);
    const { isencao: limiteIsencaoJovem, reducao: limiteReducaoJovem } = limitesImtJovem(localizacao);

    if (jovem) {
      // IMT Jovem — CIMT Art. 11º-A (OE 2026)
      if (valor <= limiteIsencaoJovem) {
        // Total isenção
        return {
          imt: 0, impostoSelo: 0, total: 0,
          taxaAplicada: 0, isento: true, isentoJovem: true,
          descricao: `Isento IMT Jovem — valor ≤ ${new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(limiteIsencaoJovem)} (CIMT Art. 11º-A)`,
        };
      }
      if (valor <= limiteReducaoJovem) {
        // CIMT Art. 11º-A: a redução parcial isenta a parte até ao limite de
        // isenção. O IMT devido = IMT_total(valor) − IMT_total(limiteIsenção)
        // (IMT marginal sobre o excedente). ⚠ Fórmula a confirmar por um contabilista.
        const imtNormal = calcIMTProgressivo(valor, tabela);
        const imtLimite = calcIMTProgressivo(limiteIsencaoJovem, tabela);
        const imtJovem = Math.max(0, imtNormal - imtLimite);
        const taxaJovem = tabela.find(e => valor <= e.limite)?.taxa ?? 0;
        // Na redução parcial, o IS acompanha o IMT: incide só sobre o
        // excedente acima do limite de isenção (0,8%).
        const impostoSeloJovem = Math.max(0, valor - limiteIsencaoJovem) * 0.008;
        return {
          imt: imtJovem, impostoSelo: impostoSeloJovem, total: imtJovem + impostoSeloJovem,
          taxaAplicada: taxaJovem, isento: false, isentoJovem: true,
          descricao: `IMT Jovem — redução parcial (excedente a ${new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(limiteIsencaoJovem)}). IS só sobre o excedente.`,
        };
      }
      // Acima do tecto jovem: sem benefício — IMT e IS normais (o jovem não
      // isenta nem reduz nada acima de 660 982 €).
    }

    const imt = calcIMTProgressivo(valor, tabela);
    const impostoSelo = valor * 0.008;
    const taxaEscalao = tabela.find(e => valor <= e.limite);
    return {
      imt, impostoSelo, total: imt + impostoSelo,
      taxaAplicada: taxaEscalao?.taxa ?? 0,
      isento: imt === 0,
      isentoJovem: false,
      descricao: primeiraHabitacao ? 'HPP — Habitação Própria e Permanente (CIMT Art. 17º, n.º 1)' : 'HPP — escalões progressivos',
    };
  }

  // Habitação secundária / arrendamento
  const tabela = ajustarTabela(IMT_HABITACAO_SECUNDARIA, mult);
  const imt = calcIMTProgressivo(valor, tabela);
  const impostoSelo = valor * 0.008;
  const taxaEscalao = tabela.find(e => valor <= e.limite);
  return {
    imt, impostoSelo, total: imt + impostoSelo,
    taxaAplicada: taxaEscalao?.taxa ?? 0,
    isento: false, isentoJovem: false,
    descricao: 'Habitação (secundária / investimento) — escalões progressivos (CIMT Art. 17º, n.º 2)',
  };
}
