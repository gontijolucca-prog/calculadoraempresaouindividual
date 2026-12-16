/**
 * Motor de cálculo do Previsão (IRC Modelo 22) — extraído do PreviSaSimulator
 * para poder ser reutilizado fora do componente (ex.: wordDocs estima o imposto
 * sobre o rendimento do período na Demonstração de Resultados e na Ata).
 * Função pura: PreviSaState → CalcResult, sem dependências de React.
 */
import type { Regime, Territorio, ViaturaRow, PreviSaState } from '../previSaState';

// ─── Constants ────────────────────────────────────────────────────────────────

const PME_BRACKET = 50_000;

// Taxas de IRC por ano — CIRC Art. 87.º.
// 2025: OE 2025 (Lei 45-A/2024) — geral 20%, PME 16%.
// 2026: OE 2026 (Lei 73-A/2025) — geral 19%, PME 15%.
// Madeira: 13,3% geral (era 14%) / 10,5% PME (era 11,2%) — DL Regional 8/2025/M.
// Açores: redução de 20% sobre a taxa do continente; PME beneficia de taxa especial 8,75%.
// Interior: 12,5% PME (EBF art. 41º-B) — sem redução na taxa geral.
// 'startup' mantém-se apenas para leitura de estados antigos; o IFICI (Lei
// 21/2023) é um regime de IRS e não uma taxa de IRC. A UI já não o oferece.
const RATES_BY_YEAR: Record<number, Record<Regime, { main: number; pme: number }>> = {
  2025: {
    geral:         { main: 0.20,   pme: 0.16   },
    madeira:       { main: 0.14,   pme: 0.112  },
    acores:        { main: 0.16,   pme: 0.0875 },
    interioridade: { main: 0.20,   pme: 0.125  },
    startup:       { main: 0.125,  pme: 0.125  },
  },
  2026: {
    geral:         { main: 0.19,   pme: 0.15   },
    madeira:       { main: 0.133,  pme: 0.105  },
    acores:        { main: 0.152,  pme: 0.0875 },
    interioridade: { main: 0.19,   pme: 0.125  },
    startup:       { main: 0.125,  pme: 0.125  },
  },
  // Lei n.º 64/2025, art. 3.º: taxa geral 19% em 2026, 18% em 2027, 17% de 2028.
  // Madeira = 70% da geral; Açores = 80% da geral (PME 8,75% especial, mantida).
  2027: {
    geral:         { main: 0.18,   pme: 0.15   },
    madeira:       { main: 0.126,  pme: 0.105  },
    acores:        { main: 0.144,  pme: 0.0875 },
    interioridade: { main: 0.18,   pme: 0.125  },
    startup:       { main: 0.125,  pme: 0.125  },
  },
  2028: {
    geral:         { main: 0.17,   pme: 0.15   },
    madeira:       { main: 0.119,  pme: 0.105  },
    acores:        { main: 0.136,  pme: 0.0875 },
    interioridade: { main: 0.17,   pme: 0.125  },
    startup:       { main: 0.125,  pme: 0.125  },
  },
};

/** Taxas de IRC para o ano `periodo`. Fallback para 2026 se o ano não estiver definido. */
export function getRates(periodo: number, regime: Regime): { main: number; pme: number } {
  const yearRates = RATES_BY_YEAR[periodo] ?? RATES_BY_YEAR[2026];
  return yearRates[regime];
}

/** @deprecated Usar `getRates(periodo, regime)` em vez de aceder diretamente a RATES. */
export const RATES: Record<Regime, { main: number; pme: number }> = RATES_BY_YEAR[2026];

// Derrama estadual — CIRC Art. 87.º-A (OE 2026, sem alterações vs 2025):
//   0%   até        €1.500.000
//   3%   €1,5M  a   €7,5M
//   5%   €7,5M  a   €35M
//   9%   acima de   €35M
// Para os Açores aplica-se a redução de 20% da Lei das Finanças Regionais (2026):
// taxas multiplicadas por 0,80 = 2,4% / 4,0% / 7,2%.
const DERRAMA_TIERS: Record<'continental' | 'acores' | 'madeira', { limit: number; rate: number }[]> = {
  continental: [
    { limit: 1_500_000,  rate: 0    },  // isento até €1,5M
    { limit: 7_500_000,  rate: 0.03 },
    { limit: 35_000_000, rate: 0.05 },
    { limit: Infinity,   rate: 0.09 },
  ],
  acores: [
    { limit: 1_500_000,  rate: 0     }, // isento até €1,5M
    { limit: 7_500_000,  rate: 0.024 }, // 3% × 0,80
    { limit: 35_000_000, rate: 0.04  }, // 5% × 0,80
    { limit: Infinity,   rate: 0.072 }, // 9% × 0,80
  ],
  // Madeira: continental × 0,70 (diferencial fiscal de 30%) — OCC Agenda 2026 / AT-RAM.
  madeira: [
    { limit: 1_500_000,  rate: 0     },
    { limit: 7_500_000,  rate: 0.021 }, // 3% × 0,70
    { limit: 35_000_000, rate: 0.035 }, // 5% × 0,70
    { limit: Infinity,   rate: 0.063 }, // 9% × 0,70
  ],
};

// Taxas do PAGAMENTO ADICIONAL POR CONTA (art. 105.º-A CIRC) por território —
// aplicam-se à parte do lucro tributável que excede 1,5 M€ (escalões 1,5–7,5M /
// 7,5–35M / >35M). ⚠ Antes estavam a ser usadas (erradamente) como "PC" sobre
// o volume de negócios.
const PAC_RATES: Record<Territorio, number[]> = {
  continental: [0.025, 0.045, 0.085],
  madeira:     [0.018, 0.032, 0.060],
  acores:      [0.0175, 0.0315, 0.0595],
};

// ⚠ PEC — Pagamento Especial por Conta REVOGADO pela Lei 12/2022 para períodos
// com início em ou após 01/01/2022. O art. 93.º CIRC mantém-se apenas para
// dedução/reembolso de saldos antigos (2020/2021). NÃO há PEC novo em 2026.

const TA_BRACKETS: { max: number; conv: number; plug5050: number; gnv: number; eletrico: number }[] = [
  { max: 37_500,   conv: 0.08,  plug5050: 0.025, gnv: 0.025, eletrico: 0 },
  { max: 45_000,   conv: 0.25,  plug5050: 0.075, gnv: 0.075, eletrico: 0 },
  { max: 62_500,   conv: 0.32,  plug5050: 0.15,  gnv: 0.15,  eletrico: 0 },
  { max: Infinity, conv: 0.32,  plug5050: 0.15,  gnv: 0.15,  eletrico: 0.10 },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────

function sumFields(s: PreviSaState, keys: (keyof PreviSaState)[]): number {
  return keys.reduce((acc, k) => acc + ((s[k] as number) || 0), 0);
}

export function calcTAVeiculo(v: ViaturaRow, agravamento: boolean): number {
  // Limites da lei: "inferior a 37.500" (8%), "≥37.500 e <45.000" (25%),
  // "≥45.000" (32%). O `<=` punha exatamente 37.500/45.000 no escalão de baixo.
  const b = TA_BRACKETS.find(x => v.custoHistorico < x.max) ?? TA_BRACKETS.at(-1)!;
  let rate = 0;
  if      (v.combustivel === 'eletrico')    rate = v.custoHistorico <= 62_500 ? 0 : b.eletrico;
  else if (v.combustivel === 'plug_in_5050' || v.combustivel === 'plug_in_6ebis') rate = b.plug5050; // 6e-bis ≤80 g/km: art. 88.º n.º 18 (OE 2026)
  else if (v.combustivel === 'plug_in')     rate = b.conv; // sem certificado 50/50 não há taxa reduzida
  else if (v.combustivel === 'gnv')          rate = b.gnv;
  else                                       rate = b.conv; // convencional or plug_in
  // Art. 88.º n.º 14 CIRC: agravamento de +10 PONTOS PERCENTUAIS à taxa
  // (e não ×1,1 do valor). A LOE 2026 (art. 95.º n.º 5) suspende o agravamento
  // quando há lucro num dos 3 períodos anteriores + obrigações declarativas
  // cumpridas, ou em início de atividade/2 períodos seguintes — o utilizador
  // confirma antes de ativar.
  // Elétrico até 62 500 € não tem taxa (está fora da TA) — o agravamento não
  // cria taxa onde ela não existe. Alinha com viaturas.ts.
  if (agravamento && rate > 0) rate += 0.10;
  return v.encargos * rate;
}

export function calcDerramaEstadual(mc: number, territorio: Territorio): number {
  if (mc <= 0) return 0;
  const tiers = DERRAMA_TIERS[territorio];
  let tax = 0, prev = 0;
  for (const t of tiers) {
    if (mc <= prev) break;
    tax += (Math.min(mc, t.limit) - prev) * t.rate;
    prev = t.limit;
    if (mc <= t.limit) break;
  }
  return tax;
}

// ─── Calculation engine ───────────────────────────────────────────────────────

export interface CalcResult {
  totalRendimentos: number; // volume de negócios: 711+712+72 (vendas + serviços)
  totalGastos: number;      // CMV+CMC+62..69 (Excel ' Res Q10'!C62)
  raiCalc: number;
  effectiveRai: number;
  c708: number;
  acrescer: number;
  c753: number;
  c776: number;
  lucroTributavel: number;
  prejuizoFiscal: number;
  totalPrejuziosDisp: number;
  prejuziosEfetivos: number;
  materiaColetavel: number;
  ircColeta: number;        // c347 + c349
  derramaEstadual: number;
  derrMunicipal: number;
  c378: number;             // total antes deduções
  deducoesColeta: number;   // c357
  c358: number;             // IRC liquidado
  taViaturas: number;
  taOutras: number;
  taBruta: number;
  taTotal: number;          // c365 (líq. art.88n12)
  totalPagamentos: number;  // retFonte + PC + PAC
  c367: number;             // total a pagar (positivo = pagar, negativo = receber)
  pecCalculado: number;
  /** PPC do PRÓXIMO período (art. 105.º): (c358 − retenções) × 80%/95%. */
  ppcProximoAno: number;
  /** Cada uma das 3 prestações do PPC (jul/set/dez do próximo período). */
  ppcPrestacao: number;
  /** Taxa aplicada (0,80 ou 0,95 conforme volume de negócios ≤/> 500 k€). */
  ppcTaxa: number;
  /** PAC do próximo período (art. 105.º-A) sobre o lucro tributável > 1,5 M€. */
  pacProximoAno: number;
  /** Alertas de validação (Sandrine 11-jun). Cada item = chave + severidade + texto. */
  alertasPrejuizos: AlertaValidacao[];
  /** Alertas PPC (RETGS, juros compensatórios, etc). */
  alertasPPC: AlertaValidacao[];
  /** Limite efetivo de dedução de prejuízos (0,65 ou 0,75). */
  limiteDedPrejuizo: number;
}

export type SeveridadeAlerta = 'info' | 'warning' | 'error';
export interface AlertaValidacao {
  chave: string;
  severidade: SeveridadeAlerta;
  texto: string;
}

const ACRESCER_KEYS: (keyof PreviSaState)[] = [
  'c709','c710','c711','c782','c712','c713','c714','c715','c717','c721',
  'c724','c725','c716','c731','c726','c783','c728','c727','c729','c730',
  'c732','c733','c784','c734','c735','c780','c785','c802','c746','c737',
  'c786','c718','c719','c720','c722','c723','c736','c738','c739','c740',
  'c741','c742','c743','c787','c744','c745','c747','c748','c749','c788',
  'c750','c789','c790','c751','c803','c779','c797','c799','c804','c752',
];

const DEDUZIR_KEYS: (keyof PreviSaState)[] = [
  'c754','c755','c756','c757','c791','c758','c759','c760','c761','c762',
  'c763','c781','c764','c765','c766','c792','c767','c768','c769','c770',
  'c793','c771','c794','c772','c795','c773','c796','c774','c800','c801',
  'c798','c775',
];

const PREJ_KEYS: (keyof PreviSaState)[] = [
  'prej_ate2017','prej_2018','prej_2019','prej_2020',
  'prej_2021','prej_2022','prej_2023','prej_2024','c397',
];

// Saldo de prejuízos por ano de origem (Sandrine 11-jun 11:02):
// "informação deve ser guardada por ano de origem: ano · apurado · já deduzido
//  · saldo disponível · elegível?". Mantém-se a discriminação mesmo quando o
//  painel principal só mostra o total.
export interface PrejPorAno {
  ano: number;       // 0 = agrupado 2014-2017
  apurado: number;   // valor inicialmente apurado
  deduzido: number;  // já deduzido em períodos anteriores
  saldo: number;     // = apurado − deduzido
  elegivel: boolean; // utilizador marcou
  obs: string;
}
export function saldosPorAno(s: PreviSaState): PrejPorAno[] {
  const pares: [keyof PreviSaState, keyof PreviSaState, keyof PreviSaState, keyof PreviSaState, keyof PreviSaState, number][] = [
    ['prej_ate2017', 'prej_ate2017_deduzido' as keyof PreviSaState, 'prej_ate2017_elegivel' as keyof PreviSaState, 'prej_ate2017_obs' as keyof PreviSaState, 'prej_ate2017_elegivel' as keyof PreviSaState, 0],
    ['prej_2018', 'prej_2018_deduzido', 'prej_2018_elegivel', 'prej_2018_obs', 'prej_2018_elegivel', 2018],
    ['prej_2019', 'prej_2019_deduzido', 'prej_2019_elegivel', 'prej_2019_obs', 'prej_2019_elegivel', 2019],
    ['prej_2020', 'prej_2020_deduzido', 'prej_2020_elegivel', 'prej_2020_obs', 'prej_2020_elegivel', 2020],
    ['prej_2021', 'prej_2021_deduzido', 'prej_2021_elegivel', 'prej_2021_obs', 'prej_2021_elegivel', 2021],
    ['prej_2022', 'prej_2022_deduzido', 'prej_2022_elegivel', 'prej_2022_obs', 'prej_2022_elegivel', 2022],
    ['prej_2023', 'prej_2023_deduzido', 'prej_2023_elegivel', 'prej_2023_obs', 'prej_2023_elegivel', 2023],
    ['prej_2024', 'prej_2024_deduzido', 'prej_2024_elegivel', 'prej_2024_obs', 'prej_2024_elegivel', 2024],
    ['prej_2025', 'prej_2025_deduzido', 'prej_2025_elegivel', 'prej_2025_obs', 'prej_2025_elegivel', 2025],
  ];
  return pares.map(([kAp, kDed, kEl, kObs, _kDup, ano]) => {
    const apurado = Number(s[kAp]) || 0;
    const deduzido = Number(s[kDed]) || 0;
    return {
      ano,
      apurado,
      deduzido,
      saldo: Math.max(0, apurado - deduzido),
      elegivel: Boolean(s[kEl]),
      obs: String(s[kObs] || ''),
    };
  });
}
export function totalSaldoElegivel(s: PreviSaState): number {
  return saldosPorAno(s).reduce((acc, r) => acc + (r.elegivel ? r.saldo : 0), 0);
}

// ─── RAI — fonte ÚNICA (evita fórmulas divergentes entre Previsão, SAF-T,
// Diagnóstico e histórico de simulações) ─────────────────────────────────────
const n = (v: number | undefined): number => Number(v) || 0;

/** Rendimentos da classe 7: 71 (vendas) + 72 (serviços) + 74–79 (outros). */
export function totalRendimentosClasse7(s: PreviSaState): number {
  return n(s.rai_711) + n(s.rai_712) + n(s.rai_72) + n(s.rai_74) + n(s.rai_75)
       + n(s.rai_76) + n(s.rai_77) + n(s.rai_78) + n(s.rai_79);
}

/** Gastos da classe 6: 61–69 (CMV, FSE, pessoal, amortizações, …). */
export function totalGastosClasse6(s: PreviSaState): number {
  return n(s.rai_cmv) + n(s.rai_cmc) + n(s.rai_62) + n(s.rai_63) + n(s.rai_64)
       + n(s.rai_65) + n(s.rai_66) + n(s.rai_67) + n(s.rai_68) + n(s.rai_69);
}

/** RAI = rendimentos (7) − gastos (6) ± imposto diferido (8122). */
export function raiFromPrevisão(s: PreviSaState): number {
  return totalRendimentosClasse7(s) - totalGastosClasse6(s) + n(s.rai_8122_db) - n(s.rai_8122_cr);
}

export function calculate(s: PreviSaState): CalcResult {
  // RAI — mesma demonstração de resultados do Excel ' Res Q10':
  // TOTAL DE RENDIMENTOS (C21) − total de gastos (C62) ± imposto diferido (C64).
  // 7 COMPLETA (inclui 74–79) — antes só somava 711+712+72 e divergia do valor
  // mostrado pelo leitor de SAF-T a partir dos mesmos dados.
  const totalRendimentos = totalRendimentosClasse7(s);
  const totalGastos = totalGastosClasse6(s);
  const raiCalc = raiFromPrevisão(s);

  const effectiveRai = s.useRaiCalc ? raiCalc : s.c701_rai;

  // Q07 c708
  const c708 = s.c708_override
    ? effectiveRai
    : effectiveRai + s.c702 + s.c703 + s.c805 - s.c704 - s.c705 - s.c806 + s.c706 - s.c707;

  // Q07 acrescer / deduzir
  const acrescer = sumFields(s, ACRESCER_KEYS);
  const c753 = c708 + acrescer;
  const c776 = sumFields(s, DEDUZIR_KEYS);
  const rawLT = c753 - c776;
  const lucroTributavel = Math.max(0, rawLT);
  const prejuizoFiscal  = Math.abs(Math.min(0, rawLT));

  // Q09 prejuízos — Sandrine 11-jun 11:02: dedução por ano de origem.
  // Saldo disponível = (apurado − já deduzido) só conta se o ano estiver marcado
  // como elegível. Os prejuízos de transmissão autorizada (c397) somam à parte
  // porque não caducam pela janela de 5 anos (CIRC art. 15.º).
  const totalPrejuziosDisp = totalSaldoElegivel(s) + s.c397;
  const limite = s.limiteMaisPP ? 0.75 : 0.65;
  // Limites POR ORIGEM (art. 52.º n.º 2 CIRC + norma transitória OE2023):
  // teto geral de 65% do lucro tributável; a parte da dedução acima dos 65%
  // (até 75% no total) só pode vir de prejuízos de 2020/2021. Ou seja:
  // dedOutros ≤ 65% e dedPP + dedOutros ≤ limite (75% com o interruptor, senão 65%).
  const saldoPP = saldosPorAno(s)
    .filter(r => r.elegivel && (r.ano === 2020 || r.ano === 2021))
    .reduce((acc, r) => acc + r.saldo, 0);
  const saldoOutros = Math.max(0, totalSaldoElegivel(s) - saldoPP) + s.c397;
  const capTotal = lucroTributavel * limite;
  const dedPP = Math.min(saldoPP, capTotal);
  const dedOutros = Math.min(saldoOutros, lucroTributavel * 0.65, Math.max(0, capTotal - dedPP));
  const prejuziosEfetivos = dedPP + dedOutros;
  const materiaColetavel  = Math.max(0, lucroTributavel - prejuziosEfetivos - s.beneficiosFiscais);

  // IRC coleta (c347)
  const r = getRates(s.periodo, s.regime);
  let ircBase = 0;
  if (s.isPME) {
    ircBase = Math.min(materiaColetavel, PME_BRACKET) * r.pme
            + Math.max(0, materiaColetavel - PME_BRACKET) * r.main;
  } else {
    ircBase = materiaColetavel * r.main;
  }
  const ircColeta = ircBase + s.c349 * s.c349_taxa;

  // Derramas
  // Derramas — ambas incidem sobre o lucro tributável (art. 87.º-A CIRC), não
  // sobre a matéria coletável (que já deduz benefícios fiscais).
  const baseDerramas = Math.max(0, lucroTributavel - prejuziosEfetivos);
  const derramaEstadual = calcDerramaEstadual(baseDerramas, s.territorio);
  const derrMunicipal   = baseDerramas * s.taxaDerramaMunicipal;

  // c378
  const c378 = ircColeta + derramaEstadual + derrMunicipal;

  // Deduções à coleta (c357)
  const deducoesColeta = s.c353 + s.c375 + s.c355_bf + s.c355_cfei + s.c355_ifr + s.c470;

  // c358 — IRC liquidado
  const c358 = Math.max(0, c378 - deducoesColeta);

  // Tributações Autónomas
  const taViaturas = s.viaturas.reduce((sum, v) => sum + calcTAVeiculo(v, s.agravamentoTA), 0);
  // Agravamento art. 88.º n.º 14: +10 p.p. em CADA taxa (não ×1,1 do valor).
  const agrav = s.agravamentoTA ? 0.10 : 0;
  // Regime simplificado (art. 88.º n.º 16): exclui TA dos n.ºs 7/9/11/13
  // (representação, ajudas de custo, lucros distribuídos, indemnizações, bónus).
  const simpl = s.regimeSimplificado;
  const taOutras =
    s.ta_despNaoDocPrincipal    * (0.50 + agrav) +
    s.ta_despNaoDocNaoPrincipal * (0.70 + agrav) +
    (simpl ? 0 : s.ta_representacao   * (0.10 + agrav)) +
    (simpl ? 0 : s.ta_ajadasCusto     * (0.05 + agrav)) +
    (simpl ? 0 : s.ta_lucrosDistribuidos * (0.23 + agrav)) +
    s.ta_offshores              * (0.35 + agrav) +
    (simpl ? 0 : s.ta_indemCessacao * (0.35 + agrav)) +
    (simpl ? 0 : s.ta_bonus         * (0.35 + agrav));
  const taBruta = taViaturas + taOutras;
  const taTotal = Math.max(0, taBruta - s.ta_retFonteArt88n12);

  // Pagamentos
  const totalPagamentos = s.retencoesFonte + s.pcPagamentos + s.pacPagamentos;

  // c367 = IRC a pagar / recuperar
  // pagar = c358 + c365(TA) + c366 + c369 - pecPagamentos - totalPagamentos - c379 + c363 + c372
  const c367 =
    c358 + taTotal + s.c366 + s.c369
    - s.pecPagamentos - totalPagamentos - s.c379
    + s.c363 + s.c372;

  // PEC — extinto desde 2022 (Lei 12/2022). O campo 356 só admite saldos
  // antigos de 2020/2021 a deduzir. NÃO é estimado qualquer PEC novo.
  const pecCalculado = 0;

  // Pagamentos por conta do PRÓXIMO período — art. 105.º CIRC: base = IRC
  // liquidado (c358) deste período menos as retenções na fonte; taxa 80% se o
  // volume de negócios ≤ 500 k€, 95% acima; 3 prestações (julho, setembro e
  // 15 de dezembro). Não há lugar a PPC quando a base ≤ 200 € (art. 104.º).
  // ⚠ valores/limiares a confirmar pela contabilista.
  const ppcBase = Math.max(0, c358 - s.retencoesFonte);
  const ppcTaxa = s.volumeNegocios <= 500_000 ? 0.80 : 0.95;
  const ppcProximoAno = ppcBase <= 200 ? 0 : ppcBase * ppcTaxa;
  // Arredondamento por excesso: as prestações são valores inteiros e a soma
  // nunca pode ficar abaixo do total (ex.: 10000 → 3×3334, última acerta).
  const ppcPrestacao = ppcProximoAno > 0 ? Math.ceil(ppcProximoAno / 3) : 0;

  // Pagamento ADICIONAL por conta do próximo período — art. 105.º-A CIRC:
  // sobre a parte do lucro tributável deste período que excede 1,5 M€.
  const pacRates = PAC_RATES[s.territorio];
  let pacProximoAno = 0;
  // PAC incide sobre o lucro tributável do período, já depois dos prejuízos
  // deduzidos (a mesma base das derramas) — não sobre o lucro antes deles.
  if (baseDerramas > 1_500_000) {
    const t1 = Math.min(baseDerramas, 7_500_000) - 1_500_000;
    const t2 = Math.max(0, Math.min(baseDerramas, 35_000_000) - 7_500_000);
    const t3 = Math.max(0, baseDerramas - 35_000_000);
    pacProximoAno = t1 * pacRates[0] + t2 * pacRates[1] + t3 * pacRates[2];
  }

  // ── Alertas de validação (Sandrine 11-jun) ────────────────────────
  const alertasPrejuizos: AlertaValidacao[] = [];
  if (totalPrejuziosDisp > 0 && lucroTributavel > 0 && prejuziosEfetivos < totalPrejuziosDisp) {
    alertasPrejuizos.push({
      chave: 'prej_efeito_limite',
      severidade: 'warning',
      texto: `Limite de dedução aplicado: ${(limite * 100).toFixed(0)}% do LT. Excedente de ${(totalPrejuziosDisp - prejuziosEfetivos).toLocaleString('pt-PT', { minimumFractionDigits: 2 })} € não dedutível este período.`,
    });
  }
  if (s.variacaoCapital50) {
    alertasPrejuizos.push({
      chave: 'prej_variacao_capital',
      severidade: 'error',
      texto: '>50% alteração capital social / direitos de voto. AT pode recusar dedução de prejuízos (CIRC art. 52.º).',
    });
  }
  if (s.metodosIndiretos) {
    alertasPrejuizos.push({
      chave: 'prej_metodos_indiretos',
      severidade: 'error',
      texto: 'LT apurado por métodos indiretos (CIRC art. 90.º). Dedução de prejuízos condicionada.',
    });
  }
  if (s.atividadesIsentas) {
    alertasPrejuizos.push({
      chave: 'prej_atividades_isentas',
      severidade: 'warning',
      texto: 'Atividades parcialmente isentas: dedução de prejuízos proporcional à parte não isenta.',
    });
  }
  if (s.retgsAtiva) {
    alertasPrejuizos.push({
      chave: 'prej_retgs',
      severidade: 'info',
      texto: 'RETGS (art. 71.º): prejuízos deduzidos ao grupo, não à entidade. Confirmar consolidação.',
    });
  }
  if (totalPrejuziosDisp > 0) {
    alertasPrejuizos.push({
      chave: 'prej_at_atualizar',
      severidade: 'info',
      texto: 'Prejuízos carregados manualmente. Use "Atualizar AT" para validar origem e data.',
    });
  }

  const alertasPPC: AlertaValidacao[] = [];
  if (ppcBase > 200) {
    if (s.retgsAtiva) {
      alertasPPC.push({
        chave: 'ppc_retgs',
        severidade: 'warning',
        texto: 'RETGS (art. 71.º): PPC da sociedade dominante pode ser centralizado. Verificar perímetro do grupo.',
      });
    }
    if (ppcBase > 0) {
      alertasPPC.push({
        chave: 'ppc_3_nao_reavaliado',
        severidade: 'info',
        texto: '3.ª prestação (15-dez) ainda não foi reavaliada. Pode ajustar a 1/3 se LT descer 20% (art. 105.º n.4).',
      });
    }
  }

  return {
    totalRendimentos, totalGastos,
    raiCalc, effectiveRai, c708, acrescer, c753, c776,
    lucroTributavel, prejuizoFiscal, totalPrejuziosDisp, prejuziosEfetivos, materiaColetavel,
    ircColeta, derramaEstadual, derrMunicipal, c378, deducoesColeta, c358,
    taViaturas, taOutras, taBruta, taTotal,
    totalPagamentos, c367, pecCalculado,
    ppcProximoAno, ppcPrestacao, ppcTaxa, pacProximoAno,
    alertasPrejuizos, alertasPPC, limiteDedPrejuizo: limite,
  };
}

/**
 * Imposto sobre o rendimento do período ESTIMADO (gasto contabilístico) a partir
 * do estado Previsão: IRC liquidado (coleta + derramas − deduções) + tributações
 * autónomas. Usado para preencher a DR e a Ata quando o SAF-T não traz a conta
 * 812. Devolve null sem dados de rendimentos/gastos (estado vazio).
 */
export function impostoEstimado(s: PreviSaState): number | null {
  const r = calculate(s);
  if (r.totalRendimentos === 0 && r.totalGastos === 0 && !s.c701_rai) return null;
  return Math.round((r.c358 + r.taTotal) * 100) / 100;
}

// ─── Reavaliação do 3.º PPC — Sandrine 11-jun (art. 107.º CIRC) ──────────────
// O terceiro pagamento por conta pode ser limitado/suspenso quando os
// pagamentos já realizados (1.º + 2.º PPC) igualam ou excedem o imposto que se
// estima ser devido. Regras:
//   • PPC pagos ≥ imposto estimado  → suspender integralmente o 3.º PPC
//   • diferença < 3.º PPC normal    → limitar o 3.º PPC à diferença
//   • diferença ≥ 3.º PPC normal    → pagar integralmente
// A subavaliação > 20% depois da Modelo 22 pode gerar juros compensatórios,
// por isso a confirmação explícita é guardada (ppcReavaliadoEm) para auditoria.
export type PPCRecomendacao =
  | { tipo: 'suspender'; motivo: string; valor: number }
  | { tipo: 'limitar'; motivo: string; valor: number }
  | { tipo: 'pagar'; motivo: string; valor: number };

export function ircLiquidadoEstimado(s: PreviSaState): number | null {
  const r = calculate(s);
  if (r.totalRendimentos === 0 && r.totalGastos === 0 && !s.c701_rai) return null;
  return Math.round(r.c358 * 100) / 100;
}

export function reavaliar3PPC(
  s: PreviSaState,
  ppcNormal: number,
): PPCRecomendacao {
  // O 3.º PPC compara-se com o IRC liquidado (c358), não com as tributações
  // autónomas — essas têm pagamento próprio e não entram na base do art. 107.º.
  const estimado = s.ppcIrcEstimado > 0 ? s.ppcIrcEstimado : ircLiquidadoEstimado(s) ?? 0;
  const pagos = (s.ppcPago1 ? ppcNormal : 0) + (s.ppcPago2 ? ppcNormal : 0);

  if (pagos >= estimado) {
    return {
      tipo: 'suspender',
      motivo: `PPC já pagos (${pagos.toLocaleString('pt-PT')} €) ≥ IRC estimado (${estimado.toLocaleString('pt-PT')} €). Art. 107.º n.º 1 CIRC.`,
      valor: 0,
    };
  }
  const diferenca = estimado - pagos;
  if (diferenca < ppcNormal) {
    return {
      tipo: 'limitar',
      motivo: `3.º PPC normal (${ppcNormal.toLocaleString('pt-PT')} €) é superior à diferença (${diferenca.toLocaleString('pt-PT')} €). Limitar ao valor em falta. Art. 107.º n.º 3 CIRC.`,
      valor: Math.ceil(diferenca),
    };
  }
  return {
    tipo: 'pagar',
    motivo: `Diferença (${diferenca.toLocaleString('pt-PT')} €) ≥ 3.º PPC normal (${ppcNormal.toLocaleString('pt-PT')} €). Pagar integralmente.`,
    valor: ppcNormal,
  };
}
