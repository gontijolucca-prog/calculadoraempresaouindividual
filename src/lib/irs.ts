// ─────────────────────────────────────────────────────────────────────────
// Motor de cálculo de IRS 2026 (Modelo 3) — Lei 73-A/2025 (OE 2026).
// CIRS: escalões art.º 68.º, dedução específica art.º 25.º,
// IRS Jovem art.º 12.º-B, mínimo de existência art.º 70.º, deduções à coleta
// arts. 78.º a 84.º. Funções puras — sem estado, sem DOM.
// IAS 2026 = €537,13 (Portaria 480-A/2025); SMN 2026 = €920 (DL 139/2025).
// ─────────────────────────────────────────────────────────────────────────

// IAS/SMN/limiar dos 15% vêm de pt2026 (fonte única) — antes eram constantes
// locais copiadas, prontas a divergir na próxima atualização.
import { IAS_2026, SMN_2026 } from './pt2026';

export interface Escalao {
  ate: number;
  taxa: number;
  parcela: number;
}

// Escalões oficiais 2026 — Lei 73-A/2025 (OE 2026) com a redação do DL 212/2026,
// de 4 de novembro (baixa as taxas dos seis primeiros escalões, efeitos a
// 01/01/2026). Parcelas a abater por continuidade (imposto igual nos limites),
// validadas contra as taxas médias oficiais do art. 68.º.
export const ESCALOES_OFICIAL_2026: Escalao[] = [
  { ate:  8342,    taxa: 0.122, parcela:     0    },
  { ate: 12587,    taxa: 0.152, parcela:   250.26 },
  { ate: 17838,    taxa: 0.207, parcela:   942.55 },
  { ate: 23089,    taxa: 0.236, parcela:  1459.85 },
  { ate: 29397,    taxa: 0.306, parcela:  3076.08 },
  { ate: 43090,    taxa: 0.346, parcela:  4251.96 },
  { ate: 46566,    taxa: 0.431, parcela:  7914.61 },
  { ate: 86634,    taxa: 0.446, parcela:  8613.10 },
  { ate: Infinity, taxa: 0.48,  parcela: 11558.66 },
];

// Aliases retro-compatíveis para code legacy ainda a referenciar o nome antigo.
// Apontam para os escalões 2026 — não há mais um modo "demo" / "2025".
export const ESCALOES_OFICIAL_2025 = ESCALOES_OFICIAL_2026;
export const ESCALOES_DEMO = ESCALOES_OFICIAL_2026;

// Redução regional sobre as taxas do Continente, em vigor em 2026: 30% em
// todos os escalões nos Açores (DLR 2/99/A, art. 4.º, redação da DLR 15-A/2021/A)
// e na Madeira (DLR 8/2025/M, art. 18.º, na redação da DLR 17/2026/M). Como as
// parcelas a abater regionais são também 70% das nacionais, multiplicar a
// coleta por 0,70 é equivalente às tabelas regionais. Aplica-se igualmente às
// taxas liberatórias/autónomas (28% → 19,6%) e, nos Açores, à taxa adicional
// de solidariedade (2,5%/5% → 1,75%/3,5%).
// Exportado para o simulador de Salário Líquido reutilizar o mesmo fator.
export const REGIOES: Record<string, number> = { continente: 1.0, acores: 0.70, madeira: 0.70 };

// Mínimo de existência 2026 — art. 70.º-A CIRS, OE 2026.
// Valores por composição do agregado familiar (não é fixo 14×SMN).
export const MINIMO_EXISTENCIA_TITULAR = 14 * SMN_2026; // 12.880,00 € (titular sozinho)
export const MINIMO_EXISTENCIA_CONJUGE = 16_044; // €16.044 (com cônjuge — 2025: €15.171 × atualização)
export const MINIMO_EXISTENCIA_DEPENDENTE = 3_909; // €3.909 por dependente (2025: €3.697 × atualização)
// Fallback retro-compatível (14 × SMN)
export const MINIMO_EXISTENCIA = MINIMO_EXISTENCIA_TITULAR;
// Dedução específica Cat A — 8,54 × IAS_2026 (art. 25.º CIRS).
export const DED_ESPECIFICA_CAT_A = Math.round(8.54 * IAS_2026 * 100) / 100; // 4 587,09 €
// Limite de isenção IRS Jovem — 55 × IAS_2026 (art. 12.º-B CIRS).
const LIMITE_ISENCAO_IRS_JOVEM = 55 * IAS_2026; // 29 542,15 €
// Regra dos 15% sem limiar de rendimentos (art. 31.º n.º 13 não o prevê — ver pt2026).

// Fração da coleta devolvida pelo município (0 a 5%) — Art.º 26.º Lei das
// Finanças Locais. Cada câmara decide anualmente; valores abaixo são os
// publicados no Portal das Finanças para o IRS de 2025 (a entregar em 2026).
//
// ⚠ Os municípios não listados ou com valor desatualizado devem ser
// confirmados em https://www.portaldasfinancas.gov.pt/pt/consultarTaxasIRSMunicipiosForm.action.
// O utilizador pode sobrepor o valor no formulário do simulador.
export const MUNICIPIOS_BM: Record<string, number> = {
  lisboa: 0.05,           // taxa 0% → devolve 5%
  porto: 0.025,           // taxa 2,5% → devolve 2,5%
  braga: 0.005,
  'vila nova de gaia': 0.025,
  matosinhos: 0.025,
  coimbra: 0.025,
  aveiro: 0.025,
  faro: 0.025,
  funchal: 0.025,
  'ponta delgada': 0.025,
  guimarães: 0.025,
  viseu: 0.025,
  leiria: 0.025,
  setúbal: 0.025,
  almada: 0.025,
  sintra: 0.025,
  cascais: 0.005,         // 2026: taxa 4,5% → devolve 0,5% (atualizado)
  oeiras: 0.003,          // 2026: taxa 4,7% → devolve 0,3% (atualizado)
  loulé: 0.05,
  alcobaça: 0.05,
  covilhã: 0.025,
  evora: 0.025,
  'viana do castelo': 0.025,
  santarém: 0.025,
  outro: 0,               // default: 0% — exige confirmação localizada
};

export type Cenario = 'individual' | 'conjunto';
export type Regiao = 'continente' | 'acores' | 'madeira';
export type Tabela = 'demo' | 'oficial2025' | 'oficial2026';

export interface SujeitoPassivo {
  relacao: string;
  nome: string;
  rendTrabalho: number;
  contribuicoes: number;
  retencao: number;
  atividade: number;
  coefAtividade: number;
  irsJovemAno: number;
  pagamentosConta?: number;
  // ── Categoria B / Anexo B (regime simplificado) e Anexo C (contab. organizada) ──
  regimeCatB?: 'simplificado' | 'organizado'; // por omissão: 'simplificado'
  despesasCatB?: number;                       // despesas/encargos documentados (regra dos 15% e base do organizado)
  lucroCatBOrganizado?: number;                // lucro tributável apurado pela contabilidade (Anexo C)
}

export interface Despesas {
  saude: number;
  educacao: number;
  habitacao: number;
  lares: number;
  gerais: number;
  pensoes: number;
  /** Anexo H — PPR: valor aplicado no ano e idade do titular a 1 de janeiro. */
  pprAplicado?: number;
  pprIdade?: number;
  /** Anexo H — donativos em dinheiro a entidades elegíveis (EBF art. 63.º). */
  donativos?: number;
  /** Anexo H — juros de habitação própria (contratos até 31/12/2011, art. 78.º-E). */
  jurosHabitacao?: number;
}

/** Anexos E/F/G — rendimentos com tributação autónoma (liberatória) ou englobamento.
 *  Capitais e mais-valias mobiliárias: 28% (×0,70 nos Açores/Madeira).
 *  Prediais: 25% habitação / 28% outros fins (art. 71.º), menos as reduções por
 *  duração do contrato (art. 72.º n.os 3–5), com mínimo de 10% em renda
 *  moderada (EBF art. 45.º-C, DL 97/2026, 2026–2029). Mais-valias
 *  imobiliárias: 50% do ganho englobado (residentes). */
export interface RendimentosAutonomos {
  capitais: number;               // Anexo E — juros e outros capitais (sem dividendos)
  dividendos?: number;            // Anexo E — dividendos (englobamento só 50%, art. 40.º-A)
  mvImobValorRealizacao?: number; // Anexo G — valor de realização do imóvel vendido
  mvImobReinvestido?: number;     // Anexo G — montante reinvestido em HPP (exclusão proporcional, art. 10.º n.os 5-6)
  prediais: number;               // Anexo F — rendas líquidas
  maisValiasMobiliarias: number;  // Anexo G — ações, criptoativos <365 dias
  maisValiasImobiliarias: number; // Anexo G — ganho na venda de imóvel (50% englobado)
  englobarCapitais?: boolean;     // englobar (escalões) em vez de 28% liberatória
  englobarPrediais?: boolean;
  /** Anexo F — duração inicial do contrato de habitação permanente (anos). */
  prediaisAnos?: number;
  /** Anexo F — n.º de renovações com igual duração (só no escalão 5–<10 anos). */
  prediaisRenovacoes?: number;
  /** Anexo F — habitação permanente (true) ou outros fins (false → 28%). */
  prediaisHabitacao?: boolean;
  /** Anexo F — renda moderada ≤ 2 300 €/mês (2026): taxa mínima de 10%. */
  prediaisRendaModerada?: boolean;
}

/** Taxa autónoma dos prediais (antes do fator regional) — art. 71.º e 72.º n.os 3–5 CIRS. */
export function taxaPrediaisAutonoma(ra: RendimentosAutonomos): number {
  const habitacao = ra.prediaisHabitacao !== false;
  let taxa = habitacao ? 0.25 : 0.28;
  if (habitacao) {
    const anos = +ra.prediaisAnos || 0;
    if (anos >= 20) taxa -= 0.20;
    else if (anos >= 10) taxa -= 0.15;
    else if (anos >= 5) taxa -= 0.10 + Math.min(0.02 * (+ra.prediaisRenovacoes || 0), 0.10);
    if (ra.prediaisRendaModerada) taxa = Math.min(taxa, 0.10);
  }
  return Math.max(0, taxa);
}

export interface IRSSim {
  agregado: SujeitoPassivo[];
  cenario: Cenario;
  dependentes: number;
  dep0a3: number;
  dep4a6?: number;
  regiao: Regiao;
  concelho: string;
  despesas: Despesas;
  pagamentosConta: number;
  beneficioMunicipal: number;
  perdas: number;
  rendimentosAutonomos?: RendimentosAutonomos;
  monoparental?: boolean;
}

export interface ModeloLinha {
  c: string;
  l: string;
  v: number | string;
  bold?: boolean;
  total?: boolean;
  fmt?: 'pct' | 'num' | 'txt';
}

export interface DeducoesColeta {
  saude: number;
  educacao: number;
  habitacao: number;
  lares: number;
  gerais: number;
  dependentes: number;
  pensoes: number;
  ppr: number;
  donativos: number;
  jurosHabitacao: number;
  total: number;
}

export interface IRSResultado {
  linhas: ModeloLinha[];
  apurado: number;
  consignacao: number;
  taxaEfetiva: number;
  escalao: number;
  taxaNominal: number;
  coletaTotal: number;
  coletaLiquida: number;
  rendGlobal: number;
  rendColetavel: number;
  retencoes: number;
  deducoes: DeducoesColeta;
  quociente: number;
}

function quocienteFamiliar(cenario: Cenario): number {
  return cenario === 'conjunto' ? 2 : 1;
}

function isencaoIRSJovem(ano: number): number {
  if (!ano) return 0;
  if (ano === 1) return 1.0;
  if (ano <= 4) return 0.75;
  if (ano <= 7) return 0.5;
  if (ano <= 10) return 0.25;
  return 0;
}

function deducaoEspecificaCatA(_rendBruto: number, contribObrig: number): number {
  return Math.max(DED_ESPECIFICA_CAT_A, contribObrig || 0);
}

function deducoesColeta(d: {
  saude?: number;
  educacao?: number;
  habitacao?: number;
  lares?: number;
  gerais?: number;
  dependentes?: number;
  dep0a3?: number;
  dep4a6?: number;
  pensoes?: number;
  pprAplicado?: number;
  pprIdade?: number;
  donativos?: number;
  jurosHabitacao?: number;
  /** coleta antes das deduções — limite de 15% para os donativos (EBF art. 63.º) */
  coleta?: number;
  /** rendimento coletável após o divisor do agregado (art. 69.º) — limite global art. 78.º n.º 7 */
  rcAposDivisor?: number;
  cenario?: Cenario;
  monoparental?: boolean;
}): DeducoesColeta {
  // Tetos OE 2026 (Lei 73-A/2025):
  //   Saúde: 15%, teto €1.000
  //   Educação: 30%, teto €800 (até €1.000 quando há rendas de estudante deslocado)
  //   Habitação (rendas HPP): 15%, teto subiu para €900 em 2026 (era €700)
  //   Lares: 25%, teto €403,75
  //   Pensões de alimentos: 20%, teto €419,22
  //   Gerais e familiares: 35%, teto €250/SP (€500 em tributação conjunta);
  //     em famílias monoparentais sobe a 45% com teto €335
  const dSaude = Math.min((d.saude || 0) * 0.15, 1000);
  const dEducacao = Math.min((d.educacao || 0) * 0.3, 800);
  const dHabitacao = Math.min((d.habitacao || 0) * 0.15, 900); // OE 2026: €900 (era €700)
  const dLares = Math.min((d.lares || 0) * 0.25, 403.75);
  const taxaGerais = d.monoparental ? 0.45 : 0.35;
  const tetoGerais = d.monoparental ? 335 : (d.cenario === 'conjunto' ? 500 : 250);
  const dGerais = Math.min((d.gerais || 0) * taxaGerais, tetoGerais);
  // Dedução por dependente — Art. 78.º-A CIRS, OE 2026:
  //  €600 por dependente > 6 anos
  //  €726 1.º dependente ≤ 3 anos
  //  €900 a partir do 2.º dependente com idade ≤ 6 anos (alargado de ≤3 para ≤6 no OE 2026)
  //
  // Regra completa:
  //  - ≤3 anos: 1.º = €726, 2.º+ = €900
  //  - 4-6 anos: se já há ≤3 anos, conta como 2.º+ ≤6a = €900; senão = €600
  //  - >6 anos: €600
  let dDependentes = 0;
  const totalDeps = d.dependentes || 0;
  const ate3 = Math.min(d.dep0a3 || 0, totalDeps);
  const ate6 = Math.min(d.dep4a6 || 0, totalDeps - ate3); // 4-6 anos
  if (totalDeps > 0) {
    const mais6 = totalDeps - ate3 - ate6; // >6 anos
    dDependentes = mais6 * 600; // >6 anos: €600 cada
    // ≤3 anos
    if (ate3 >= 1) dDependentes += 726; // 1.º filho ≤ 3 anos
    if (ate3 >= 2) dDependentes += (ate3 - 1) * 900; // 2.º+ ≤3 anos = €900
    // 4-6 anos: se há ≤3 anos, são "2.º+ ≤6a" = €900; senão o 1.º fica a €600
    // e os seguintes (2.º+) também a €900 — mesma regra de pt2026.ts.
    if (ate3 >= 1 && ate6 >= 1) {
      dDependentes += ate6 * 900; // todos os 4-6 são 2.º+ ≤6a
    } else if (ate6 >= 1) {
      dDependentes += ate6 * 600;
      if (ate6 >= 2) dDependentes += (ate6 - 1) * 300; // 2.º+ ≤6a: 900-600
    }
  }
  const dPensoes = Math.min((d.pensoes || 0) * 0.2, 419.22);
  // Anexo H:
  //  PPR (EBF art. 21.º): 20% do aplicado, teto pela idade a 1 de janeiro
  //    (<35 anos: 400 €; 35–49: 350 €; ≥50: 300 €). Sem idade indicada, teto mínimo.
  const pprIdade = +d.pprIdade || 0;
  const tetoPpr = pprIdade > 0 && pprIdade < 35 ? 400 : pprIdade >= 35 && pprIdade < 50 ? 350 : 300;
  const dPpr = Math.min((d.pprAplicado || 0) * 0.2, tetoPpr);
  //  Donativos (EBF art. 63.º): 25% do donativo, limite de 15% da coleta
  //    (donativos ao Estado/regiões/autarquias não têm este limite — aqui aplica-se a todos).
  const dDonativos = Math.min((d.donativos || 0) * 0.25, Math.max(0, (d.coleta ?? Infinity)) * 0.15);
  //  Juros de habitação própria (art. 78.º-E n.º 1 b)): 15%, teto 296 €
  //    (contratos celebrados até 31/12/2011).
  const dJurosHab = Math.min((d.jurosHabitacao || 0) * 0.15, 296);
  // Limite global (art. 78.º n.os 7–8): soma das deduções das alíneas c)–h), k) e m)
  // limitada (sem limite ≤ 1.º escalão; fórmula 2 500→1 000 € até 80 000 €; 1 000 €
  // acima; +5% por dependente em agregados com ≥3). Despesas gerais (b) e
  // dependentes (a) ficam fora do limite. Exigência de fatura (g) e trabalho
  // doméstico (m) não são modeladas — o subconjunto é o das parcelas acima.
  const subsetGlobal = dSaude + dEducacao + dHabitacao + dJurosHab + dPensoes + dLares + dPpr + dDonativos;
  const rcDiv = d.rcAposDivisor;
  let limiteGlobal = Infinity;
  if (rcDiv !== undefined) {
    if (rcDiv > 80000) limiteGlobal = 1000;
    else if (rcDiv > 8342) limiteGlobal = 1000 + 1500 * ((80000 - rcDiv) / (80000 - 8342));
    const nDepTot = d.dependentes || 0;
    if (nDepTot >= 3 && limiteGlobal !== Infinity) limiteGlobal *= 1 + 0.05 * nDepTot;
  }
  const subsetLimitado = Math.min(subsetGlobal, limiteGlobal);
  const total = dGerais + dDependentes + subsetLimitado;
  return {
    saude: dSaude,
    educacao: dEducacao,
    habitacao: dHabitacao,
    lares: dLares,
    ppr: dPpr,
    donativos: dDonativos,
    jurosHabitacao: dJurosHab,
    gerais: dGerais,
    dependentes: dDependentes,
    pensoes: dPensoes,
    total,
  };
}

function aplicaEscaloes(coletavel: number, escaloes: Escalao[], regiao: Regiao = 'continente') {
  if (coletavel <= 0) return { taxaNominal: 0, parcela: 0, escalao: 0, imposto: 0 };

  let escIdx = 0;
  for (let i = 0; i < escaloes.length; i++) {
    if (coletavel <= escaloes[i].ate) {
      escIdx = i;
      break;
    }
    escIdx = i;
  }

  const e = escaloes[escIdx];
  let imposto = coletavel * e.taxa - e.parcela;
  if (regiao !== 'continente') imposto *= REGIOES[regiao] || 1;

  return {
    taxaNominal: e.taxa,
    parcela: e.parcela,
    escalao: escIdx + 1,
    imposto: Math.max(0, imposto),
  };
}

function taxaAdicional(coletavel: number, regiao: Regiao = 'continente'): number {
  // Açores: taxas reduzidas em 30% (1,75%/3,5%); Continente e Madeira: tabela geral.
  const r1 = regiao === 'acores' ? 0.0175 : 0.025;
  const r2 = regiao === 'acores' ? 0.035 : 0.05;
  if (coletavel <= 80000) return 0;
  if (coletavel <= 250000) return (coletavel - 80000) * r1;
  return (250000 - 80000) * r1 + (coletavel - 250000) * r2;
}

export function simular(sim: IRSSim, opts: { tabela?: Tabela } = {}): IRSResultado {
  // Todos os "modos" apontam para os escalões oficiais 2026 (Lei 73-A/2025).
  // Mantemos o argumento para retro-compatibilidade.
  const tabela = opts.tabela || 'oficial2026';
  const escaloes = tabela === 'demo' ? ESCALOES_DEMO : ESCALOES_OFICIAL_2026;

  const ag = sim.agregado || [];
  let rendGlobalBruto = 0;
  let dedEspecifica = 0;
  let retencoes = 0;
  let pagamentosConta = 0;
  let totalIsencaoJovem = 0;

  for (const p of ag) {
    const trab = +p.rendTrabalho || 0;
    const contrib = +p.contribuicoes || 0;
    const retencao = +p.retencao || 0;
    const ppc = +(p.pagamentosConta || 0);

    // ── Categoria B (Anexo B simplificado / Anexo C contabilidade organizada) ──
    let atvColetavel = 0;
    if (p.regimeCatB === 'organizado') {
      // Anexo C — usa o lucro tributável já apurado pela contabilidade (pode ser
      // prejuízo, que reduz o rendimento global). Sem coeficiente nem regra dos 15%.
      atvColetavel = +p.lucroCatBOrganizado || 0;
    } else {
      const rb = +p.atividade || 0;            // rendimento bruto da atividade (simplificado)
      const coefB = +p.coefAtividade || 0.75;
      atvColetavel = rb * coefB;
      // Regra dos 15% (art. 31.º n.13/14) — só nos coeficientes 0,75 e 0,35.
      // Espelha src/lib/fiscal.ts: justificação exigida = 15% do rendimento bruto;
      // justificado = despesas documentadas + dedução específica automática (4 587,09 €);
      // a parte não justificada acresce ao coletável. ⚠ Limiar/mecânica por validar (a confirmar).
      if (coefB === 0.75 || coefB === 0.35) {
        const exigido = rb * 0.15;
        const justificado = (+p.despesasCatB || 0) + DED_ESPECIFICA_CAT_A;
        if (justificado < exigido) atvColetavel += exigido - justificado;
      }
    }

    // IRS Jovem (art. 12.º-B) — abrange a Cat. A (trabalho) E a Cat. B (atividade).
    const fracao = isencaoIRSJovem(+p.irsJovemAno || 0);
    const baseJovem = trab + Math.max(0, atvColetavel);
    // O limite de 55 IAS é anual e absoluto; a percentagem aplica-se ao
    // rendimento, não reduce também o teto (senão o ano 2 valia menos).
    const isento = Math.min(baseJovem * fracao, LIMITE_ISENCAO_IRS_JOVEM);
    totalIsencaoJovem += isento;

    rendGlobalBruto += trab + atvColetavel - isento;

    if (trab > 0) {
      dedEspecifica += deducaoEspecificaCatA(trab, contrib);
    }

    retencoes += retencao;
    pagamentosConta += ppc;
  }

  // Anexos E/F/G — englobamento e tributação autónoma (28% / 50%).
  // ⚠ Taxas estabelecidas; nuances por confirmar com um contabilista.
  const ra = sim.rendimentosAutonomos;
  let impostoAutonomo = 0;
  // Rendimentos tributados a taxa liberatória: contam para a taxa efetiva
  // (denominador) mesmo não entrando nos escalões (numerador parcial).
  let rendAutonomoNaoEnglobado = 0;
  let mvImobGanho = 0;
  if (ra) {
    const cap = +ra.capitais || 0;
    const div = +ra.dividendos || 0;
    const pred = +ra.prediais || 0;
    const mvMob = +ra.maisValiasMobiliarias || 0;
    const mvImob = +ra.maisValiasImobiliarias || 0;
    mvImobGanho = mvImob;
    // Reinvestimento em HPP (art. 10.º n.os 5-6 CIRS): a exclusão do ganho é
    // proporcional ao montante reinvestido face ao valor de realização
    // (condições de prazo/afetação não modeladas — ver UI).
    const vr = +ra.mvImobValorRealizacao || 0;
    const re = +ra.mvImobReinvestido || 0;
    const mvImobEfetivo = vr > 0 && re > 0 && mvImob > 0
      ? mvImob * (1 - Math.min(1, re / vr)) : mvImob;
    // Mais-valias imobiliárias: 50% do ganho é sempre englobado (residentes).
    rendGlobalBruto += mvImobEfetivo * 0.50;
    // Capitais e prediais: englobar (escalões) OU taxa liberatória/autónoma,
    // com redução regional de 30% nos Açores/Madeira (28% → 19,6%).
    // Dividendos englobados contam só 50% (art. 40.º-A dupla tributação económica).
    const fatorReg = REGIOES[sim.regiao || 'continente'] || 1;
    if (ra.englobarCapitais) rendGlobalBruto += cap + div * 0.5;
    else { impostoAutonomo += (cap + div) * 0.28 * fatorReg; rendAutonomoNaoEnglobado += cap + div; }
    if (ra.englobarPrediais) rendGlobalBruto += pred; else { impostoAutonomo += pred * taxaPrediaisAutonoma(ra) * fatorReg; rendAutonomoNaoEnglobado += pred; }
    // Mais-valias mobiliárias: 28% autónoma (sem opção de englobamento neste motor).
    impostoAutonomo += mvMob * 0.28 * fatorReg;
    rendAutonomoNaoEnglobado += mvMob;
  }

  const perdas = +sim.perdas || 0;
  const coletavel = Math.max(0, rendGlobalBruto - dedEspecifica - perdas);

  const qf = quocienteFamiliar(sim.cenario);
  const baseLinha09 = coletavel + totalIsencaoJovem;
  const baseTaxa = baseLinha09 / qf;

  const escResult = aplicaEscaloes(baseTaxa, escaloes, sim.regiao || 'continente');

  const importanciaApurada = escResult.imposto * qf;
  // Em tributação conjunta a taxa adicional de solidariedade é aplicada a
  // cada sujeito passivo; sem rendimentos individuais, divide-se o coletável.
  const regiaoSim = (sim.regiao || 'continente') as Regiao;
  const adicional = qf > 1 ? taxaAdicional(coletavel / qf, regiaoSim) * qf : taxaAdicional(coletavel, regiaoSim);

  const coletaBrutaPreJovem = importanciaApurada + adicional;

  let impostoIsento = 0;
  if (totalIsencaoJovem > 0 && baseLinha09 > 0) {
    impostoIsento = coletaBrutaPreJovem * (totalIsencaoJovem / baseLinha09);
  }

  const coletaTotal = Math.max(0, coletaBrutaPreJovem - impostoIsento);

  const ded = deducoesColeta({
    saude: +sim.despesas?.saude || 0,
    educacao: +sim.despesas?.educacao || 0,
    habitacao: +sim.despesas?.habitacao || 0,
    lares: +sim.despesas?.lares || 0,
    gerais: +sim.despesas?.gerais || 0,
    dependentes: +sim.dependentes || 0,
    dep0a3: +sim.dep0a3 || 0,
    dep4a6: +sim.dep4a6 || 0,
    pensoes: +sim.despesas?.pensoes || 0,
    pprAplicado: +sim.despesas?.pprAplicado || 0,
    pprIdade: +sim.despesas?.pprIdade || 0,
    donativos: +sim.despesas?.donativos || 0,
    jurosHabitacao: +sim.despesas?.jurosHabitacao || 0,
    coleta: coletaTotal,
    rcAposDivisor: coletavel / qf,
    cenario: sim.cenario,
    monoparental: (sim as { monoparental?: boolean }).monoparental,
  });

  const concelho = (sim.concelho || '').toLowerCase();
  let fracaoBM = +sim.beneficioMunicipal || 0;
  if (MUNICIPIOS_BM[concelho]) {
    fracaoBM = MUNICIPIOS_BM[concelho];
  }
  const baseBM = Math.max(0, coletaTotal - ded.total);
  const beneficioMunicipal = baseBM * Math.min(fracaoBM, 0.05);

  let impostoFinal = Math.max(0, coletaTotal - ded.total - beneficioMunicipal);

  // Mínimo de existência — Art.º 70.º CIRS (n.º 2): só para titulares com
  // rendimentos brutos predominantemente de trabalho dependente, profissões da
  // tabela do art. 151.º (Portaria 1011/2001) ou pensões. ENI puro noutras
  // atividades não tem o abatimento. Nos termos: rendimentos brutos incluem os
  // isentos/excluídos (n.º 5 a)) — o teste usa o global COM a parcela isenta
  // do IRS Jovem (que releva para a taxa, art. 12.º-B n.º 4).
  const nrDep = +sim.dependentes || 0;
  const temConjuge = sim.cenario === 'conjunto' && sim.agregado && sim.agregado.length > 1;
  const minimoExistencia = MINIMO_EXISTENCIA_TITULAR
    + (temConjuge ? MINIMO_EXISTENCIA_CONJUGE - MINIMO_EXISTENCIA_TITULAR : 0)
    + nrDep * MINIMO_EXISTENCIA_DEPENDENTE;
  let grossTrab = 0, grossArt151 = 0, grossCatB = 0;
  for (const p of ag) {
    const trab = +p.rendTrabalho || 0;
    const baseB = p.regimeCatB === 'organizado' ? Math.max(0, +p.lucroCatBOrganizado || 0) : (+p.atividade || 0);
    grossTrab += trab;
    grossCatB += baseB;
    if ((+p.coefAtividade || 0.75) === 0.75) grossArt151 += baseB;
  }
  const grossTotalMin = grossTrab + grossCatB + mvImobGanho;
  const elegivelMinimo = grossTotalMin > 0 && (grossTrab + grossArt151) * 2 >= grossTotalMin;
  const baseMinimo = rendGlobalBruto + totalIsencaoJovem + mvImobGanho * 0.5;
  if (elegivelMinimo && baseMinimo > 0 && baseMinimo <= minimoExistencia) {
    impostoFinal = 0;
  } else if (elegivelMinimo && baseMinimo > minimoExistencia && (rendGlobalBruto - impostoFinal) < minimoExistencia) {
    impostoFinal = Math.max(0, rendGlobalBruto - minimoExistencia);
  }

  // Tributação autónoma (anexos E/F/G a 28%) — não está sujeita ao mínimo de
  // existência; soma-se ao imposto final.
  impostoFinal += impostoAutonomo;

  const apurado = impostoFinal - retencoes - pagamentosConta;
  const consignacao = impostoFinal > 0 ? impostoFinal * 0.01 : 0;

  const linhas: ModeloLinha[] = [
    { c: '01', l: 'Rendimento Global Bruto', v: rendGlobalBruto },
    { c: '02', l: 'Dedução específica', v: dedEspecifica },
    { c: '03', l: 'Perdas a recuperar', v: perdas },
  ];

  if (totalIsencaoJovem > 0) {
    linhas.push({ c: '04', l: 'Isenção IRS Jovem', v: totalIsencaoJovem });
  }

  linhas.push({ c: '06', l: 'Rendimento Coletável', v: coletavel, bold: true });

  if (totalIsencaoJovem > 0) {
    linhas.push({ c: '08', l: 'Rendimentos isentos englobados', v: totalIsencaoJovem });
  }

  linhas.push(
    { c: '09', l: 'Total p/ determinação da taxa', v: coletavel + totalIsencaoJovem },
    { c: '10', l: 'Quociente familiar', v: qf, fmt: 'num' },
    { c: '—', l: 'Escalão', v: `${escResult.escalao}.º`, fmt: 'txt' },
    { c: '—', l: 'Taxa nominal', v: escResult.taxaNominal, fmt: 'pct' },
    { c: '—', l: 'Parcela a abater', v: escResult.parcela },
    { c: '11', l: 'Importância apurada', v: importanciaApurada, bold: true },
    { c: '12', l: 'Parcela a abater', v: escResult.parcela * qf },
  );

  if (impostoIsento > 0) {
    linhas.push({ c: '14', l: 'Imposto correspondente a rendimentos isentos', v: impostoIsento });
  }

  if (adicional > 0) {
    linhas.push({ c: '15', l: 'Taxa adicional de solidariedade', v: adicional });
  }

  linhas.push(
    { c: '18', l: 'COLETA TOTAL', v: coletaTotal, total: true },
    { c: '19', l: 'Deduções à coleta', v: ded.total },
  );

  if (beneficioMunicipal > 0) {
    linhas.push({ c: '20', l: 'Benefício municipal', v: beneficioMunicipal });
  }

  const baseTaxaEfetiva = rendGlobalBruto + rendAutonomoNaoEnglobado;
  const taxaEfetivaCorrigida = baseTaxaEfetiva > 0 ? impostoFinal / baseTaxaEfetiva : 0;
  linhas.push({
    c: '22',
    l: `Coleta líquida (taxa efetiva ${(taxaEfetivaCorrigida * 100).toFixed(2)}%)`,
    v: impostoFinal,
    bold: true,
  });

  if (impostoAutonomo > 0) {
    linhas.push({ c: '—', l: 'Tributação autónoma (anexos E/F/G)', v: impostoAutonomo });
  }

  if (pagamentosConta > 0) {
    linhas.push({ c: '23', l: 'Pagamentos por conta', v: pagamentosConta });
  }

  linhas.push({ c: '24', l: 'Retenções na fonte', v: retencoes });

  return {
    linhas,
    apurado,
    consignacao,
    taxaEfetiva: taxaEfetivaCorrigida,
    escalao: escResult.escalao,
    taxaNominal: escResult.taxaNominal,
    coletaTotal,
    coletaLiquida: impostoFinal,
    rendGlobal: rendGlobalBruto,
    rendColetavel: coletavel,
    retencoes,
    deducoes: ded,
    quociente: qf,
  };
}

// Estado persistido do simulador de IRS (Modelo 3) — um agregado familiar.
// Vive aqui (sem dependências React) para que o App o possa inicializar sem
// puxar o componente para o bundle inicial (mantém o code-splitting).
export interface IRSState {
  cenario: Cenario;
  regiao: Regiao;
  concelho: string;
  dependentes: number;
  dep0a3: number;
  dep4a6: number;
  beneficioMunicipal: number;
  pagamentosConta: number;
  perdas: number;
  tabela: Tabela;
  agregado: SujeitoPassivo[];
  despesas: Despesas;
  rendimentosAutonomos?: RendimentosAutonomos;
  // What-if (simulação rápida)
  wifRend: number;
  wifDep: number;
  wifPpr: number;
}

/**
 * Estado guardado do simulador → entrada de `simular()`. Vive aqui (e não no
 * componente) para os relatórios/PDF usarem exactamente o mesmo cálculo do
 * ecrã — antes usavam um cálculo simplificado e os números divergiam.
 */
export function toSimState(s: IRSState): IRSSim {
  return {
    agregado: s.agregado,
    cenario: s.cenario,
    dependentes: +s.dependentes,
    dep0a3: +s.dep0a3,
    dep4a6: +s.dep4a6,
    regiao: s.regiao,
    concelho: s.concelho,
    despesas: s.despesas,
    pagamentosConta: +s.pagamentosConta,
    beneficioMunicipal: +(s.beneficioMunicipal || 0),
    perdas: +(s.perdas || 0),
    rendimentosAutonomos: s.rendimentosAutonomos,
    monoparental: !!(s as { monoparental?: boolean }).monoparental,
  } as IRSSim;
}

export function defaultIRSState(): IRSState {
  return {
    cenario: 'individual',
    regiao: 'continente',
    concelho: 'outro',
    dependentes: 0,
    dep0a3: 0,
    dep4a6: 0,
    beneficioMunicipal: 0,
    pagamentosConta: 0,
    perdas: 0,
    tabela: 'oficial2026',
    agregado: [
      { relacao: 'Sujeito Passivo A', nome: '', rendTrabalho: 0, contribuicoes: 0, retencao: 0, atividade: 0, coefAtividade: 0.75, irsJovemAno: 0, pagamentosConta: 0, regimeCatB: 'simplificado', despesasCatB: 0, lucroCatBOrganizado: 0 },
    ],
    despesas: { saude: 0, educacao: 0, habitacao: 0, lares: 0, gerais: 0, pensoes: 0, pprAplicado: 0, pprIdade: 0, donativos: 0, jurosHabitacao: 0 },
    rendimentosAutonomos: { capitais: 0, prediais: 0, maisValiasMobiliarias: 0, maisValiasImobiliarias: 0, englobarCapitais: false, englobarPrediais: false, prediaisHabitacao: true },
    wifRend: 0,
    wifDep: 0,
    wifPpr: 0,
  };
}

// Explicações de cada linha do Modelo 3 (PT-PT, simplificadas) — para tooltips.
export const EXPLICACOES_M3: Record<string, string> = {
  '01': 'Soma dos rendimentos sujeitos a tributação (trabalho + atividade). No IRS Jovem mostra já o tributável (sem a parcela isenta).',
  '02': 'Dedução automática do art.º 25.º do CIRS: 8,54 × IAS = 4 587,09 € (ou as contribuições obrigatórias, se forem superiores).',
  '03': 'Perdas declaradas em anos anteriores que podem ser reportadas (até 5 anos).',
  '04': 'Parcela isenta ao abrigo do IRS Jovem (art.º 12.º-B, renumerado pela Lei 45-A/2024). Não tributa mas continua a contar para a taxa marginal.',
  '06': 'Base coletável: rendimento global menos dedução específica e perdas. É o valor a que se aplicam os escalões.',
  '08': 'Rendimentos isentos re-englobados apenas para determinar a taxa marginal aplicável.',
  '09': 'Total considerado para escolher o escalão (rendimento coletável + isentos englobados).',
  '10': 'Quociente familiar — 1 para tributação individual, 2 para tributação conjunta.',
  '11': 'Imposto bruto antes da parcela a abater (taxa marginal aplicada à linha 09).',
  '12': 'Valor fixo subtraído por escalão (assegura a progressividade — art.º 68.º do CIRS).',
  '14': 'Parte do imposto da linha 11 que corresponde aos rendimentos isentos (IRS Jovem). É subtraída.',
  '15': 'Taxa adicional de solidariedade (2,5% entre 80 k€ e 250 k€; 5% acima).',
  '18': 'Coleta total — imposto antes das deduções à coleta.',
  '19': 'Soma das deduções à coleta (saúde, educação, despesas gerais, dependentes, etc.).',
  '20': 'Devolução do município (até 5% da coleta, conforme decisão da câmara municipal).',
  '22': 'Coleta líquida = coleta total − deduções − benefício municipal. É o IRS final.',
  '23': 'Pagamentos por conta já efetuados (categoria B).',
  '24': 'Retenções na fonte feitas pela entidade pagadora ao longo do ano.',
};
