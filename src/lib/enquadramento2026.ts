/**
 * Enquadramento fiscal 2026 — motor em DUAS camadas (desenho da contabilista):
 *
 *  1) VALIDAÇÃO JURÍDICA — determina que regimes são legalmente possíveis
 *     (IRS simplificado vs organizada; IRC normal vs simplificado; IVA
 *     isenção art. 53.º vs normal trimestral vs mensal).
 *  2) COMPARAÇÃO ECONÓMICA — para cada cenário ELEGÍVEL, quanto sobra
 *     efetivamente ao empresário (disponibilidade líquida anual), separando
 *     IRS/IRC, IVA, Segurança Social e custos administrativos.
 *
 * O IVA mensal vs trimestral NÃO é apresentado como poupança fiscal — o
 * montante anual é o mesmo; o que muda é tesouraria e carga administrativa.
 *
 * ⚠ Valores fiscais a validar pela contabilista — ver
 * docs/AUDITORIA-FISCAL-PENDENTE.md (secção "Enquadramento v3").
 */
import { calculateIRS, calculateIRC, calcDependentsDeduction, calcIRSJovem, aplicarMinimoExistencia2026, calcSelfSSOrganizado, IAS_2026 } from './pt2026';
import { DED_ESPECIFICA_CAT_A_2026 } from './fiscal';

// ─── 01_Parâmetros_Legais: taxas, limites e coeficientes com vigência ─────────
// Tabela única (não espalhar números pelas fórmulas) — atualizar aqui quando a
// lei mudar, com a data de vigência.
export const PARAMS_2026 = {
  vigencia: { inicio: '2026-01-01', fim: null as string | null },

  // IRS — regime simplificado (art. 28.º/31.º CIRS)
  irsSimplificadoLimite: 200_000,        // rendimentos cat. B ano anterior
  irsSimplificadoSaltoPct: 0.25,         // ultrapassagem >25% num ano → organizada obrigatória no seguinte
  // Art. 31.º n.º 1: f) 0,10 = subsídios destinados à exploração + restantes rendimentos
  // (o antigo 0,30 da al. d) passou a subsídios NÃO destinados à exploração — al. e),
  // que este motor não distingue dos restantes.
  coefIRS: { vendas: 0.15, servicosProf: 0.75, outrosServicos: 0.35, subsidiosExploracao: 0.10, restantes: 0.10 },
  // Reduções no início de atividade (art. 31.º n.º 10 — aplicam-se aos coef. 0,75 e 0,35) ⚠ confirmar
  reducaoCoefIRS: { ano1: 0.50, ano2: 0.25 },

  // IRC — regime simplificado (art. 86.º-A/86.º-B CIRC) ⚠ confirmar vigência 2026
  ircSimplificado: {
    limiteRendimentos: 200_000,
    limiteBalanco: 500_000,
    // Art. 86.º-B n.º 1: c) 0,10 = restantes serviços + subsídios destinados à exploração;
    // d) 0,30 = subsídios não destinados (não distinguidos neste motor).
    coef: { vendas: 0.04, restauracaoHotelaria: 0.04, servicosProf: 0.75, restantesServicos: 0.10 },
    // Redução nos coef. de vendas e restantes serviços: 50% no 1.º período, 25% no 2.º
    reducao: { ano1: 0.50, ano2: 0.25 },
  },

  // IVA
  iva: {
    isencao53Limite: 15_000,             // VN ano anterior
    saidaImediata: 18_750,               // ultrapassado no próprio ano → saída imediata
    mensalObrigatorioVN: 650_000,        // VN ano anterior ≥ → mensal obrigatório
    taxaNormal: 0.23,
    // Pequenos retalhistas (CIVA art. 60.º, DL 35/2025): compras ano anterior ≤ 50 000 €;
    // imposto devido = 25% do IVA suportado nas compras p/ revenda sem transformação
    // (e materiais p/ transformação, n.º 7), deduzido o IVA de investimento/outros bens (n.º 2).
    pequenosRetalhistasLimiteCompras: 50_000,
    pequenosRetalhistasCoef: 0.25,
    // Forfetário agrícola (CIVA arts. 59.º-A a 59.º-E, DL 35/2025): compensação de 6%
    // pedida à AT até 31 de março sobre as transmissões/prestações do ano anterior;
    // sem pagamento se < 10 € (art. 59.º-B n.os 2 e 6).
    forfetarioTaxaCompensacao: 0.06,
    forfetarioMinimoCompensacao: 10,
  },

  // Segurança Social
  ss: {
    independente: 0.214,                  // base de incidência tem nuances ⚠
    moeEmpresa: 0.2375,                   // gerente/MOE: 23,75% empresa
    moeGerente: 0.11,                     // + 11% quotização do próprio = 34,75%
  },

  dividendos: 0.28,                       // taxa liberatória (art. 71.º CIRS)
} as const;

// ─── Inputs ────────────────────────────────────────────────────────────────────
/** Rendimentos anuais por natureza (sem IVA) — os coeficientes diferem. */
export interface RendimentosPorNatureza {
  vendas: number;            // mercadorias e produtos
  servicosProf: number;      // serviços da tabela do art. 151.º CIRS
  outrosServicos: number;
  subsidiosExploracao: number; // subsídios à exploração — coef. 0,30 (art. 31.º d))
  restantes: number;         // outros rendimentos da cat. B — coef. 0,10 (art. 31.º f))
}

export interface InputEnq2026 {
  rend: RendimentosPorNatureza;
  faturacaoAnoAnterior: number;     // base das validações (53.º, periodicidade, simplificados)
  anoAtividade: 1 | 2 | 3;          // 3 = 3.º ano ou seguinte (reduções de coeficientes)

  gastosReais: number;              // custo líquido anual SEM IVA (sem contabilidade)
  ivaDedutivelCompras: number;      // IVA suportado dedutível — separado do custo
  taManual: number;                 // tributações autónomas (€/ano) — viaturas/representação ⚠ cálculo detalhado fora da v1

  remGerenteMensal: number;         // remuneração do gerente na sociedade (×14)
  pctLucroDistribuido: number;      // 0..1 — o resto fica retido na empresa
  outrosRendimentos: number;        // restantes rendimentos do agregado (IRS progressivo)
  nrDependentes: number;

  totalBalanco: number;             // elegibilidade IRC simplificado
  microentidade: boolean;
  revisaoLegalContas: boolean;
  renunciouSimplificado3Anos: boolean;

  clientesParticularesPct: number;  // 0..1 — impacto comercial do IVA (alerta)
  taxaDerramaMunicipal: number;     // fração (parametrizar por concelho)
  taxaIvaMedia: number;             // default 0.23

  accMensalSimplificado: number;    // contabilidade ENI simplificado (€/mês, pode ser 0)
  accMensalOrganizada: number;      // CC obrigatório — ENI organizada E sociedade (€/mês)

  // ── Extensões (docs de análise 2026-12) — opcionais p/ compatibilidade ──
  idade?: number;                   // IRS Jovem cat. B (com beneficioJovem)
  beneficioJovem?: boolean;
  nrSocios?: number;                // transparência fiscal: lucro dividido por quota
  transparenciaFiscal?: boolean;    // art. 6.º CIRC — cenário adicional quando ativo
  dividendosEnglobados?: boolean;   // englobamento em vez de taxa liberatória 28%
  temOperacoesIntracomunitarias?: boolean; // afasta isenção art. 53.º
  autoliquidacaoIVA?: boolean;      // construção (CIVA art. 2.º n.º 1 j)) — tesouraria ≈ 0
  contribuicoesSSCatB?: number;     // contribuições SS do independente (€/ano) p/ dedução do art. 31.º n.º 2; por omissão estima-se ssIndependente()
  ajusteBaseSSPct?: number;         // opção CRC art. 164.º: ajuste da base SS ±25% (só simplificado)
  acumulaTrabalhoDependente?: boolean; // acumula com trabalho dependente (CRC art. 163.º n.º 4)
  maiorClientePct?: number;         // 0..1 — peso do maior cliente (entidade contratante, CRC art. 140.º)
  capitalExternoMais20Pct?: boolean; // capital >20% detido por entidades fora do simplificado (art. 86.º-A n.º 1 d)) — exclui IRC simplificado
  atividadeRetalho?: boolean;       // ≥90% das compras são bens p/ venda sem transformação (art. 60.º n.º 6)
  volumeComprasAnoAnterior?: number; // € sem IVA (base do limite de 50 000 € do art. 60.º; no 1.º ano, previsão)
  ivaSuportadoRevenda?: number;     // IVA nas compras p/ revenda sem transformação (+ materiais p/ transformação)
  atividadeAgricola?: boolean;      // produtor agrícola — produtos/serviços dos anexos F/G (art. 59.º-A)
  vendasAgricolasElegiveis?: number; // base da compensação: vendas/prestações agrícolas a SP fora do regime
  regimeCaixaIva?: boolean;         // IVA pago só na receção (CIVA art. 111.º) — pico de tesouraria ≈ 0
  municipio?: string;               // concelho p/ derrama municipal (aviso quando taxa=0)
  regimeIvaAtual?: 'isento' | 'trimestral' | 'mensal' | 'pequenos_retalhistas' | 'forfetario_agricola' | '';
}

export function defaultInputEnq2026(): InputEnq2026 {
  return {
    rend: { vendas: 0, servicosProf: 0, outrosServicos: 0, subsidiosExploracao: 0, restantes: 0 },
    faturacaoAnoAnterior: 0, anoAtividade: 3,
    gastosReais: 0, ivaDedutivelCompras: 0, taManual: 0,
    remGerenteMensal: 1000, pctLucroDistribuido: 1, outrosRendimentos: 0, nrDependentes: 0,
    totalBalanco: 0, microentidade: true, revisaoLegalContas: false, renunciouSimplificado3Anos: false,
    clientesParticularesPct: 0, taxaDerramaMunicipal: 0, taxaIvaMedia: PARAMS_2026.iva.taxaNormal,
    accMensalSimplificado: 0, accMensalOrganizada: 100,
    idade: 0, beneficioJovem: false, nrSocios: 1, transparenciaFiscal: false,
    dividendosEnglobados: false, temOperacoesIntracomunitarias: false,
    autoliquidacaoIVA: false, regimeCaixaIva: false, regimeIvaAtual: '', municipio: '',
    atividadeRetalho: false, atividadeAgricola: false,
  };
}

const faturacaoTotal = (r: RendimentosPorNatureza) => r.vendas + r.servicosProf + r.outrosServicos + r.subsidiosExploracao + r.restantes;

// ─── Camada 1: validação jurídica ─────────────────────────────────────────────
export interface Elegibilidade { elegivel: boolean; motivos: string[] }
export interface ValidacaoRegimes {
  irsSimplificado: Elegibilidade;
  irsOrganizada: Elegibilidade;      // sempre possível (por opção ou obrigação)
  ircNormal: Elegibilidade;          // sempre possível
  ircSimplificado: Elegibilidade;
  ivaIsencao53: Elegibilidade;
  ivaPequenosRetalhistas: Elegibilidade;
  ivaForfetarioAgricola: Elegibilidade;
  ivaTrimestral: Elegibilidade;
  ivaMensal: Elegibilidade;          // sempre possível (obrigatório ≥650k, opcional abaixo)
  ivaMensalObrigatorio: boolean;
}

export function validarRegimes(i: InputEnq2026): ValidacaoRegimes {
  const P = PARAMS_2026;
  const fatPrev = faturacaoTotal(i.rend);

  const irsSimpl: Elegibilidade = { elegivel: true, motivos: [] };
  if (i.faturacaoAnoAnterior > P.irsSimplificadoLimite) {
    irsSimpl.elegivel = false;
    irsSimpl.motivos.push(`Rendimentos cat. B do ano anterior acima de ${P.irsSimplificadoLimite.toLocaleString('pt-PT')} € — contabilidade organizada obrigatória.`);
  }

  const ircSimpl: Elegibilidade = { elegivel: true, motivos: [] };
  if (i.faturacaoAnoAnterior > P.ircSimplificado.limiteRendimentos) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push(`Rendimentos do período anterior acima de ${P.ircSimplificado.limiteRendimentos.toLocaleString('pt-PT')} €.`);
  }
  if (i.totalBalanco > P.ircSimplificado.limiteBalanco) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push(`Total do balanço acima de ${P.ircSimplificado.limiteBalanco.toLocaleString('pt-PT')} €.`);
  }
  if (i.revisaoLegalContas) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push('Sujeita a revisão legal de contas.');
  }
  if (!i.microentidade) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push('Não aplica o regime de normalização contabilística das microentidades.');
  }
  if (i.renunciouSimplificado3Anos) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push('Renunciou ao regime nos 3 anos anteriores.');
  }
  if (i.capitalExternoMais20Pct) {
    ircSimpl.elegivel = false;
    ircSimpl.motivos.push('Capital social detido em mais de 20% por entidades que não reúnem as condições do regime (art. 86.º-A n.º 1 d)).');
  }

  const isencao53: Elegibilidade = { elegivel: true, motivos: [] };
  // Início de atividade: usa a estimativa do próprio ano (sem anualização obrigatória).
  const baseIsencao = i.anoAtividade === 1 ? fatPrev : i.faturacaoAnoAnterior;
  if (baseIsencao > P.iva.isencao53Limite) {
    isencao53.elegivel = false;
    isencao53.motivos.push(`Volume de negócios ${i.anoAtividade === 1 ? 'estimado' : 'do ano anterior'} acima de ${P.iva.isencao53Limite.toLocaleString('pt-PT')} €.`);
  }
  // Quem pratica operações intracomunitárias/exportações não pode ficar na
  // isenção do art. 53.º (exclusão legal — não é uma escolha).
  if (i.temOperacoesIntracomunitarias) {
    isencao53.elegivel = false;
    isencao53.motivos.push('Prática operações intracomunitárias/exportações — a isenção do art. 53.º não está disponível.');
  }

  // Pequenos retalhistas (art. 60.º CIVA): pessoa singular sem contabilidade
  // organizada (só combina com ENI simplificado — ver combinacaoPermitida),
  // retalhista (≥90% compras p/ revenda sem transformação), compras do ano
  // anterior ≤ 50 000 € (no 1.º ano, previsão do ano corrente — n.º 4).
  const pequenos: Elegibilidade = { elegivel: true, motivos: [] };
  if (!i.atividadeRetalho) {
    pequenos.elegivel = false;
    pequenos.motivos.push('Não é retalhista de bens para venda sem transformação (≥90% das compras) — o regime do art. 60.º não se aplica.');
  }
  const volCompras = i.volumeComprasAnoAnterior;
  if (volCompras == null || volCompras === 0) {
    pequenos.elegivel = false;
    pequenos.motivos.push('Indique o volume de compras do ano anterior (sem IVA) — é o limite de 50 000 € do art. 60.º.');
  } else if (volCompras > P.iva.pequenosRetalhistasLimiteCompras) {
    pequenos.elegivel = false;
    pequenos.motivos.push(`Volume de compras ${volCompras.toLocaleString('pt-PT')} € acima de ${P.iva.pequenosRetalhistasLimiteCompras.toLocaleString('pt-PT')} € — passa ao regime normal (art. 60.º).`);
  }
  if (i.temOperacoesIntracomunitarias) {
    pequenos.elegivel = false;
    pequenos.motivos.push('Importações/exportações ou operações intracomunitárias excluem o regime (art. 60.º n.º 8).');
  }

  // Forfetário agrícola (arts. 59.º-A/B CIVA): produtor agrícola que reúne as
  // condições da isenção do art. 53.º; não liquida IVA e pede à AT uma
  // compensação de 6% sobre as vendas/prestações elegíveis do ano anterior.
  const forfetario: Elegibilidade = { elegivel: true, motivos: [] };
  if (!i.atividadeAgricola) {
    forfetario.elegivel = false;
    forfetario.motivos.push('Não é produtor agrícola (produtos/serviços dos anexos F/G do CIVA) — o regime forfetário não se aplica.');
  }
  if (!isencao53.elegivel) {
    forfetario.elegivel = false;
    forfetario.motivos.push(`Exige as condições da isenção do art. 53.º: ${isencao53.motivos.join(' ')}`);
  }

  const mensalObrig = i.faturacaoAnoAnterior >= P.iva.mensalObrigatorioVN;
  const trimestral: Elegibilidade = { elegivel: !mensalObrig, motivos: [] };
  if (mensalObrig) trimestral.motivos.push(`Volume de negócios do ano anterior igual ou superior a ${P.iva.mensalObrigatorioVN.toLocaleString('pt-PT')} € — IVA mensal obrigatório.`);

  return {
    irsSimplificado: irsSimpl,
    irsOrganizada: { elegivel: true, motivos: [] },
    ircNormal: { elegivel: true, motivos: [] },
    ircSimplificado: ircSimpl,
    ivaIsencao53: isencao53,
    ivaPequenosRetalhistas: pequenos,
    ivaForfetarioAgricola: forfetario,
    ivaTrimestral: trimestral,
    ivaMensal: { elegivel: true, motivos: [] },
    ivaMensalObrigatorio: mensalObrig,
  };
}

// ─── Camada 2: comparação económica ───────────────────────────────────────────
export type RegimeRendimento = 'eni-simplificado' | 'eni-organizada' | 'soc-irc-normal' | 'soc-irc-simplificado' | 'soc-transparencia';
export type RegimeIva = 'isencao53' | 'pequenosRetalhistas' | 'forfetarioAgricola' | 'trimestral' | 'mensal';

/** Combinações rendimento × IVA legalmente possíveis (art. 60.º é só de pessoa
 *  singular sem contabilidade organizada → ENI simplificado; os restantes
 *  regimes de IVA combinam com todos os regimes de rendimento). */
export function combinacaoPermitida(rendimento: RegimeRendimento, iva: RegimeIva): boolean {
  if (iva === 'pequenosRetalhistas') return rendimento === 'eni-simplificado';
  return true;
}

export interface CenarioEnq {
  id: string;
  rendimento: RegimeRendimento;
  iva: RegimeIva;
  label: string;
  // decomposição (anual, €)
  ss: number;                    // SS total (independente, ou empresa+gerente)
  imposto: number;               // IRS ou IRC (sem derrama/TA)
  derramaTA: number;
  impostoDividendos: number;
  custosAdmin: number;           // contabilidade
  custoIvaNaoDeduzido: number;   // isenção 53.º: IVA suportado vira custo
  compensacaoForfetaria: number; // forfetário agrícola: 6% pedido à AT (0 nos outros)
  disponivel: number;            // disponibilidade líquida anual do empresário
  lucroRetido: number;           // só sociedades
  ivaSaldoAnual: number;         // liquidado − dedutível (0 na isenção)
  ivaPicoTesouraria: number;     // IVA acumulado por entregar no pico do ciclo
  obrigacoes: number;            // n.º estimado de obrigações declarativas/ano
}

const ANO_RED = (ano: 1 | 2 | 3, r1: number, r2: number) => (ano === 1 ? 1 - r1 : ano === 2 ? 1 - r2 : 1);

/** Coeficientes IRS simplificado com reduções de início de atividade (art. 31.º
 *  n.º 10: alíneas b), c) e f) — 50%/25% nos dois primeiros períodos) e dedução
 *  das contribuições SS do n.º 2 (excesso sobre 10% dos rendimentos brutos b/c). */
export function rendColetavelIrsSimplificado(rend: RendimentosPorNatureza, ano: 1 | 2 | 3, gastosReais: number, contribuicoesSS?: number): { rc: number; acrescimo15: number } {
  const P = PARAMS_2026;
  const f = ANO_RED(ano, P.reducaoCoefIRS.ano1, P.reducaoCoefIRS.ano2);
  const rcBC = (rend.servicosProf * P.coefIRS.servicosProf + rend.outrosServicos * P.coefIRS.outrosServicos) * f;
  let rc = rend.vendas * P.coefIRS.vendas
    + rcBC
    + (rend.subsidiosExploracao * P.coefIRS.subsidiosExploracao + rend.restantes * P.coefIRS.restantes) * f;
  // Art. 31.º n.º 2: deduzem-se as contribuições obrigatórias SS conexas com as
  // atividades b)/c) na parte que exceda 10% dos respetivos rendimentos brutos,
  // até à concorrência do rendimento líquido dessas atividades.
  const servicos = rend.servicosProf + rend.outrosServicos;
  const ssContrib = contribuicoesSS ?? ssIndependente(rend, ano);
  const dedSS = Math.min(rcBC, Math.max(0, ssContrib - servicos * 0.10));
  rc -= dedSS;
  // Regra dos 15% (art. 31.º n.º 13): justificado = despesas + o maior entre a
  // dedução específica e as contribuições SS não deduzidas ao abrigo do n.º 2.
  let acrescimo15 = 0;
  if (servicos > 0) {
    const exigido = servicos * 0.15;
    const justificado = gastosReais + Math.max(DED_ESPECIFICA_CAT_A_2026, ssContrib - dedSS);
    if (justificado < exigido) { acrescimo15 = exigido - justificado; rc += acrescimo15; }
  }
  return { rc, acrescimo15 };
}

/** Matéria coletável IRC simplificado com reduções (vendas e restantes serviços). */
export function materiaColetavelIrcSimplificado(rend: RendimentosPorNatureza, ano: 1 | 2 | 3): number {
  const P = PARAMS_2026.ircSimplificado;
  const f = ANO_RED(ano, P.reducao.ano1, P.reducao.ano2);
  // Art. 86.º-B n.º 1 c): subsídios destinados à exploração entram nos 0,10
  // (com redução de início de atividade, n.º 5). Os subsídios não destinados
  // (al. d), 0,30) não são distinguidos neste motor.
  return rend.vendas * P.coef.vendas * f
    + rend.servicosProf * P.coef.servicosProf
    + (rend.outrosServicos + rend.restantes + rend.subsidiosExploracao) * P.coef.restantesServicos * f;
}

/** SS de independente: base 70% serviços + 20% vendas × 21,4%, com teto mensal
 *  de 12×IAS (o mesmo limite de `calcSelfSSContribution`). Antes não havia teto,
 *  o que inflacionava a SS acima de ~110 k€/ano face ao simulador fiscal. */
export function ssIndependente(rend: RendimentosPorNatureza, anoAtividade: 1 | 2 | 3 = 3, lucroOrganizado?: number, opcoesSS?: { ajustePct?: number; acumulaDependente?: boolean }): number {
  // Art. 164.º CRCSPSS: isenção nos primeiros 12 meses de atividade.
  if (anoAtividade === 1) return 0;
  // Contabilidade organizada (empresário em nome individual): base = lucro/12
  // limitada entre 1,5×IAS e 12×IAS, taxa 25,2% (CRCSPSS arts. 162.º–163.º).
  if (lucroOrganizado !== undefined) {
    return calcSelfSSOrganizado(Math.max(0, lucroOrganizado)).anual;
  }
  const servicos = rend.servicosProf + rend.outrosServicos + rend.subsidiosExploracao + rend.restantes;
  const tetoBaseAnual = 12 * IAS_2026 * 12; // teto mensal × 12 meses
  // O teto é sobre a BASE TOTAL, não sobre cada parcela em separado (aplicá-lo
  // duas vezes duplicava o máximo em quem tem serviços + vendas).
  let baseAnual = servicos * 0.70 + rend.vendas * 0.20;
  // Acumulação (CRC art. 163.º n.º 4): rendimento relevante mensal ≥4×IAS →
  // base só sobre o excesso (sem opção de ajuste nem mínimo de €20).
  const baseMensalMedia = baseAnual / 12;
  if (opcoesSS?.acumulaDependente && baseMensalMedia >= 4 * IAS_2026) {
    baseAnual = Math.max(0, baseAnual - 4 * IAS_2026 * 12);
    return Math.min(baseAnual, tetoBaseAnual) * PARAMS_2026.ss.independente;
  }
  if (opcoesSS?.ajustePct) {
    const aj = Math.max(-25, Math.min(25, opcoesSS.ajustePct));
    baseAnual *= 1 + aj / 100;
  }
  baseAnual = Math.min(baseAnual, tetoBaseAnual);
  // Mínimo €20/mês (CRCSPSS art. 163.º n.º 2) — também com inexistência de
  // rendimentos (exceto 1.º ano, isento acima).
  return Math.max(20 * 12, baseAnual * PARAMS_2026.ss.independente);
}

/** IRS marginal sobre o rendimento da atividade, dado o resto do agregado.
 *  A dedução por dependentes e o mínimo de existência aplicam-se ao imposto
 *  TOTAL do agregado (como no Modelo 3) — o marginal é a diferença com/sem
 *  esta atividade já com esses limites aplicados dos dois lados. */
function irsMarginal(rcAtividade: number, outros: number, nrDep: number, elegivelMinimo = true): number {
  const depDed = calcDependentsDeduction(nrDep);
  const aplicar = (gross: number, imp: number) => elegivelMinimo
    ? aplicarMinimoExistencia2026(gross, imp, nrDep)
    : imp;
  const impostoTotal = aplicar(outros + rcAtividade, Math.max(0, calculateIRS(outros + rcAtividade) - depDed));
  const impostoBase = aplicar(outros, Math.max(0, calculateIRS(outros) - depDed));
  return Math.max(0, impostoTotal - impostoBase);
}

export interface ResultadoEnq2026 {
  validacao: ValidacaoRegimes;
  cenarios: CenarioEnq[];                      // só os elegíveis, ordenados por disponível desc
  excluidos: { label: string; motivos: string[] }[];
  alertas: string[];
  recomendacao: { melhor: CenarioEnq; diferencaVsSegundo: number; motivo: string } | null;
}

const LABEL_REND: Record<RegimeRendimento, string> = {
  'eni-simplificado': 'ENI · IRS simplificado',
  'eni-organizada': 'ENI · contabilidade organizada',
  'soc-irc-normal': 'Sociedade · IRC normal',
  'soc-irc-simplificado': 'Sociedade · IRC simplificado',
  'soc-transparencia': 'Sociedade · Transparência fiscal',
};
const LABEL_IVA: Record<RegimeIva, string> = {
  isencao53: 'IVA isento (art. 53.º)',
  pequenosRetalhistas: 'IVA pequenos retalhistas (art. 60.º)',
  forfetarioAgricola: 'IVA forfetário agrícola (arts. 59.º-A/B)',
  trimestral: 'IVA trimestral',
  mensal: 'IVA mensal',
};

// Obrigações declarativas estimadas por ano (ordem de grandeza, não exaustivo):
// ENI: Mod. 3 (1) + declarações trimestrais SS (4) [+ IES se organizada] + IVA (0/4/12)
// SOC: Mod22 (1) + IES (1) + DMR IRS mensal (12) + declaração remunerações SS
//      mensal (12) + IVA (0/4/12)
function contarObrigacoes(rendimento: RegimeRendimento, iva: RegimeIva): number {
  // Forfetário: sem declarações periódicas de IVA (como a isenção); pequenos
  // retalhistas: confirmação trimestral da declaração provisória (art. 67.º).
  const ivaN = iva === 'isencao53' || iva === 'forfetarioAgricola' ? 0 : iva === 'pequenosRetalhistas' || iva === 'trimestral' ? 4 : 12;
  if (rendimento === 'eni-simplificado') return 1 + 4 + ivaN;
  if (rendimento === 'eni-organizada') return 1 + 4 + 1 + ivaN;
  return 1 + 1 + 12 + 12 + ivaN;
}

export function compararEnquadramento2026(i: InputEnq2026): ResultadoEnq2026 {
  const P = PARAMS_2026;
  const v = validarRegimes(i);
  const fat = faturacaoTotal(i.rend);
  const alertas: string[] = [];

  // ── Camada económica por regime de rendimento ──
  const accSimplAno = i.accMensalSimplificado * 12;
  const accOrgAno = i.accMensalOrganizada * 12;

  type NucleoRend = { ss: number; imposto: number; derramaTA: number; impostoDividendos: number; custosAdmin: number; disponivel: number; lucroRetido: number };
  const nucleos = new Map<RegimeRendimento, NucleoRend>();

  const elegivelMinimoEni = i.rend.servicosProf > 0 || i.outrosRendimentos >= fat;
  // IRS Jovem (cat. B): deduz do coletável antes do IRS marginal.
  // anoAtividade 1|2|3 → anos completos 0|1|2 para o escalonamento da isenção.
  const irsJovemDe = (rc: number): number =>
    (i.beneficioJovem && (i.idade ?? 99) <= 35) ? calcIRSJovem(i.anoAtividade - 1, rc, i.idade ?? 99) : 0;

  // A. ENI — IRS simplificado
  if (v.irsSimplificado.elegivel) {
    const { rc } = rendColetavelIrsSimplificado(i.rend, i.anoAtividade, i.gastosReais, i.contribuicoesSSCatB);
    const ss = ssIndependente(i.rend, i.anoAtividade, undefined, { ajustePct: i.ajusteBaseSSPct, acumulaDependente: i.acumulaTrabalhoDependente });
    const irs = irsMarginal(Math.max(0, rc - irsJovemDe(rc)), i.outrosRendimentos, i.nrDependentes, elegivelMinimoEni);
    nucleos.set('eni-simplificado', {
      ss, imposto: irs, derramaTA: 0, impostoDividendos: 0, custosAdmin: accSimplAno,
      disponivel: fat - i.gastosReais - accSimplAno - ss - irs, lucroRetido: 0,
    });
  }

  // B. ENI — contabilidade organizada (gastos de contabilidade são dedutíveis)
  {
    const rc = Math.max(0, fat - i.gastosReais - accOrgAno);
    const ss = ssIndependente(i.rend, i.anoAtividade, rc); // organizada: lucro/12 × 25,2% (1,5–12×IAS)
    const irs = irsMarginal(Math.max(0, rc - irsJovemDe(rc)), i.outrosRendimentos, i.nrDependentes, elegivelMinimoEni);
    nucleos.set('eni-organizada', {
      ss, imposto: irs, derramaTA: 0, impostoDividendos: 0, custosAdmin: accOrgAno,
      disponivel: fat - i.gastosReais - accOrgAno - ss - irs, lucroRetido: 0,
    });
  }

  // C/D. Sociedade — comum: remuneração do gerente (MOE 34,75%: 23,75 empresa + 11 próprio)
  const remAnual = i.remGerenteMensal * 14;
  // MOE (CRCSPSS art. 66.º n.º 1): base mínima de 1×IAS/mês sobre a remuneração
  // declarada (só quando há remuneração; sem ela, o sócio-gerente que não exerce
  // de facto está excluído — art. 63.º al. b)).
  const remBaseAnual = i.remGerenteMensal > 0 ? Math.max(i.remGerenteMensal, IAS_2026) * 14 : 0;
  const ssEmpresa = remBaseAnual * P.ss.moeEmpresa;
  const ssGerente = remBaseAnual * P.ss.moeGerente;
  // Cat. A: dedução específica OU contribuições SS, se superiores (art. 25.º CIRS).
  const dedGerente = Math.max(DED_ESPECIFICA_CAT_A_2026, ssGerente);
  const irsGerente = irsMarginal(Math.max(0, remAnual - dedGerente), i.outrosRendimentos, i.nrDependentes);
  const gerenteLiquido = remAnual - ssGerente - irsGerente;
  const lucroContab = fat - i.gastosReais - accOrgAno - remAnual - ssEmpresa;

  const nucleoSociedade = (irc: number, derrama: number): NucleoRend => {
    const aposImposto = lucroContab - irc - derrama - i.taManual;
    const distribuido = Math.max(0, aposImposto) * Math.min(1, Math.max(0, i.pctLucroDistribuido));
    const retido = Math.max(0, aposImposto) - distribuido;
    // Englobamento: os dividendos somam-se ao resto do agregado (marginal por
    // cima de outros rendimentos + salário do gerente já deduzida a específica);
    // sem englobamento: taxa liberatória de 28%.
    const impostoDiv = i.dividendosEnglobados
      ? irsMarginal(distribuido, i.outrosRendimentos + Math.max(0, remAnual - dedGerente), 0)
      : distribuido * P.dividendos;
    return {
      ss: ssEmpresa + ssGerente, imposto: irc + irsGerente, derramaTA: derrama + i.taManual,
      impostoDividendos: impostoDiv, custosAdmin: accOrgAno,
      disponivel: gerenteLiquido + (distribuido - impostoDiv) + Math.min(0, aposImposto),
      lucroRetido: retido,
    };
  };

  // C. Sociedade — IRC normal (lucro real)
  {
    const lt = Math.max(0, lucroContab);
    const irc = calculateIRC(lt);
    const derrama = lt * i.taxaDerramaMunicipal;
    nucleos.set('soc-irc-normal', nucleoSociedade(irc, derrama));
  }

  // D. Sociedade — IRC simplificado (matéria coletável por coeficientes)
  if (v.ircSimplificado.elegivel) {
    const mc = materiaColetavelIrcSimplificado(i.rend, i.anoAtividade);
    const irc = calculateIRC(mc);
    const derrama = mc * i.taxaDerramaMunicipal; // ⚠ base da derrama no simplificado a confirmar
    nucleos.set('soc-irc-simplificado', nucleoSociedade(irc, derrama));
  }

  // E. Sociedade — transparência fiscal (art. 6.º CIRC): sem IRC nem retenção
  // sobre dividendos; o lucro (por quota) é tributado em IRS nos sócios.
  if (i.transparenciaFiscal) {
    const nrSocios = Math.max(1, i.nrSocios ?? 1);
    const quota = lucroContab / nrSocios;
    const colGerente = Math.max(0, remAnual - dedGerente);
    const impostoTranspUm = quota > 0
      ? irsMarginal(quota, i.outrosRendimentos + colGerente, 0, elegivelMinimoEni)
      : 0;
    const impostoTransp = impostoTranspUm * nrSocios;
    nucleos.set('soc-transparencia', {
      ss: ssEmpresa + ssGerente, imposto: irsGerente + impostoTransp, derramaTA: i.taManual,
      impostoDividendos: 0, custosAdmin: accOrgAno,
      disponivel: gerenteLiquido + lucroContab - impostoTransp - i.taManual,
      lucroRetido: 0,
    });
  }

  // ── Eixo IVA (tesouraria, não poupança) ──
  // Autoliquidação (construção): o cliente/sujeito passivo a jusante liquida o
  // IVA nas subempreitadas — o saldo/pica de tesouraria do modelo normal não
  // se aplica a essa parcela; tratamos o eixo como ≈ 0 e avisamos na UI.
  const ivaLiquidado = i.autoliquidacaoIVA ? 0 : fat * i.taxaIvaMedia; // ⚠ assume tudo à taxa média indicada
  const ivaDedutivelEfetivo = i.autoliquidacaoIVA ? 0 : i.ivaDedutivelCompras;
  // Negativo = crédito de IVA a recuperar (não esconder com max(0,...)).
  const ivaSaldo = ivaLiquidado - ivaDedutivelEfetivo;
  // Regime de caixa (art. 111.º CIVA): IVA só é exigível na receção — não há
  // pico de tesouraria de IVA. Elegível com VN do ano anterior ≤ 2 000 000 €
  // (limite desde jul/2025; antes 500 000 €).
  const caixaElegivel = !!i.regimeCaixaIva && (i.faturacaoAnoAnterior || 0) <= 2_000_000;
  const regimesIva: { id: RegimeIva; ok: boolean }[] = [
    { id: 'isencao53', ok: v.ivaIsencao53.elegivel },
    { id: 'pequenosRetalhistas', ok: v.ivaPequenosRetalhistas.elegivel },
    { id: 'forfetarioAgricola', ok: v.ivaForfetarioAgricola.elegivel },
    { id: 'trimestral', ok: v.ivaTrimestral.elegivel },
    { id: 'mensal', ok: true },
  ];
  // Pequenos retalhistas (art. 60.º): sem liquidação nas vendas; paga ao Estado
  // 25% do IVA suportado nas compras para revenda (e materiais, n.º 7),
  // deduzido o IVA de bens de investimento/outros para uso da empresa (n.º 2).
  // IVA do retalho não deduzido = IVA pago ao fornecedor (revenda) + pagamento
  // ao Estado — mesma convenção da isenção (IVA suportado vira custo), comparando
  // com a faturação sem IVA: nas vendas não há IVA destacado.
  const ivaRevenda = i.ivaSuportadoRevenda ?? i.ivaDedutivelCompras;
  const ivaOutrosDedutivel = Math.max(0, i.ivaDedutivelCompras - ivaRevenda);
  const pagamentoPequenos = P.iva.pequenosRetalhistasCoef * ivaRevenda - ivaOutrosDedutivel;
  const compensacaoForf = (() => {
    const base = i.vendasAgricolasElegiveis ?? 0;
    const c = base * P.iva.forfetarioTaxaCompensacao;
    return c >= P.iva.forfetarioMinimoCompensacao ? c : 0;
  })();

  const cenarios: CenarioEnq[] = [];
  for (const [rg, n] of nucleos) {
    for (const rv of regimesIva) {
      if (!rv.ok || !combinacaoPermitida(rg, rv.id)) continue;
      const isento = rv.id === 'isencao53' || rv.id === 'forfetarioAgricola';
      // Isenção 53.º / forfetário: não liquida nem deduz — o IVA das compras vira custo.
      // Pequenos retalhistas: custo = IVA da revenda pago ao fornecedor + pagamento
      // ao Estado (25% − dedução de investimento/outros).
      const custoIva = isento ? i.ivaDedutivelCompras
        : rv.id === 'pequenosRetalhistas' ? i.ivaDedutivelCompras + pagamentoPequenos : 0;
      const comp = rv.id === 'forfetarioAgricola' ? compensacaoForf : 0;
      cenarios.push({
        id: `${rg}|${rv.id}`,
        rendimento: rg, iva: rv.id,
        label: `${LABEL_REND[rg]} + ${LABEL_IVA[rv.id]}`,
        ss: n.ss, imposto: n.imposto, derramaTA: n.derramaTA, impostoDividendos: n.impostoDividendos,
        custosAdmin: n.custosAdmin, custoIvaNaoDeduzido: custoIva,
        compensacaoForfetaria: comp,
        disponivel: n.disponivel - custoIva + comp,
        lucroRetido: n.lucroRetido,
        ivaSaldoAnual: isento ? 0 : rv.id === 'pequenosRetalhistas' ? pagamentoPequenos : ivaSaldo,
        // Pico de IVA acumulado por entregar: ~3 meses no trimestral, ~1 mês no mensal
        // (entrega até dia 20 do 2.º mês seguinte). ⚠ modelo simplificado de tesouraria.
        // Saldo negativo (crédito) ou autoliquidação → pico 0.
        ivaPicoTesouraria: isento || caixaElegivel ? 0
          : rv.id === 'pequenosRetalhistas' ? (pagamentoPequenos > 0 ? pagamentoPequenos / 4 : 0)
          : ivaSaldo <= 0 ? 0 : rv.id === 'trimestral' ? ivaSaldo / 4 : ivaSaldo / 12,
        obrigacoes: contarObrigacoes(rg, rv.id),
      });
    }
  }
  cenarios.sort((a, b) => b.disponivel - a.disponivel);

  if (i.regimeCaixaIva && !caixaElegivel) {
    alertas.push('Regime de caixa do IVA assinalado mas volume de negócios do ano anterior acima de 2 000 000 € — não elegível (art. 111.º CIVA); o pico de tesouraria segue o modelo normal.');
  }

  // ── Excluídos (com motivo) ──
  const excluidos: { label: string; motivos: string[] }[] = [];
  if (!v.irsSimplificado.elegivel) excluidos.push({ label: LABEL_REND['eni-simplificado'], motivos: v.irsSimplificado.motivos });
  if (!v.ircSimplificado.elegivel) excluidos.push({ label: LABEL_REND['soc-irc-simplificado'], motivos: v.ircSimplificado.motivos });
  if (!v.ivaIsencao53.elegivel) excluidos.push({ label: LABEL_IVA.isencao53, motivos: v.ivaIsencao53.motivos });
  if (!v.ivaPequenosRetalhistas.elegivel) excluidos.push({ label: LABEL_IVA.pequenosRetalhistas, motivos: v.ivaPequenosRetalhistas.motivos });
  else excluidos.push({ label: 'Pequenos retalhistas + outros regimes de rendimento', motivos: ['Só pessoa singular sem contabilidade organizada (art. 60.º n.º 1) — combina apenas com ENI · IRS simplificado.'] });
  if (!v.ivaForfetarioAgricola.elegivel) excluidos.push({ label: LABEL_IVA.forfetarioAgricola, motivos: v.ivaForfetarioAgricola.motivos });
  if (!v.ivaTrimestral.elegivel) excluidos.push({ label: LABEL_IVA.trimestral, motivos: v.ivaTrimestral.motivos });

  // ── Alertas ──
  const L = P.iva;
  // Conformidade primeiro (empresa que já opera): regime atual incorreto é o
  // destaque principal, antes de qualquer otimização.
  if (i.regimeIvaAtual) {
    if (v.ivaMensalObrigatorio && i.regimeIvaAtual !== 'mensal') {
      alertas.push(`O regime atual está incorreto: o volume de negócios do ano anterior (≥ ${L.mensalObrigatorioVN.toLocaleString('pt-PT')} €) obriga ao IVA mensal — está registado como "${i.regimeIvaAtual}". Regularizar a periodicidade e os prazos de comunicação.`);
    } else if (i.regimeIvaAtual === 'pequenos_retalhistas' && !v.ivaPequenosRetalhistas.elegivel) {
      alertas.push('O regime atual está incorreto: está registado nos pequenos retalhistas mas os pressupostos do art. 60.º não se verificam (compras até 50 000 €, retalho sem transformação, sem operações intracomunitárias) — ver "Excluídos" acima.');
    } else if (i.regimeIvaAtual === 'isento' && !v.ivaIsencao53.elegivel) {
      alertas.push('O regime atual está incorreto: está registado na isenção do art. 53.º mas os pressupostos não se verificam (volume de negócios/operações) — ver "Excluídos" acima.');
    }
  }
  // Classificação suspeita dos rendimentos (ex.: tudo em 75/78 sem vendas/prestações).
  if (fat > 0 && i.rend.vendas === 0 && i.rend.servicosProf === 0 && i.rend.outrosServicos === 0) {
    alertas.push('Classificação de rendimentos suspeita: todos os rendimentos estão em subsídios/outros (75/78) e nada em vendas ou prestações de serviços. Rever o mapeamento SAF-T → categorias antes de decidir — coeficientes do simplificado e elegibilidades do IVA dependem disso.');
  }
  // Prejuízo: prioridade = viabilidade; reporte só na organizada/IRC.
  if (fat > 0 && fat - i.gastosReais < 0) {
    alertas.push(`Prejuízo operacional estimado (${Math.abs(fat - i.gastosReais).toLocaleString('pt-PT', { maximumFractionDigits: 0 })} €): no regime simplificado o IRS incide sobre rendimento presumido apesar da perda. O reporte de prejuízos fiscais só existe na contabilidade organizada/IRC e tem valor nos anos seguintes — numa empresa em arranque com prejuízo, isso pesa a favor da organizada/sociedade. Verificar também os capitais próprios (perda de metade do capital — art. 35.º CSC).`);
  }
  if (v.ivaPequenosRetalhistas.elegivel) {
    alertas.push('Pequenos retalhistas (art. 60.º): sem IVA liquidado nas vendas; paga 25% do IVA das compras para revenda ao Estado e só deduz o IVA de investimento/outros bens. Pressupõe prestações de serviços não isentas ≤ 250 €/ano e sem bens/serviços do anexo E (n.º 8) — não modelados aqui.');
  }
  if (v.ivaForfetarioAgricola.elegivel && !i.vendasAgricolasElegiveis) {
    alertas.push('Forfetário agrícola: indique o valor das vendas/prestações agrícolas a sujeitos passivos fora do regime — a compensação de 6% (pedida à AT até 31 de março) só incide sobre essas operações (art. 59.º-B).');
  }
  if (i.autoliquidacaoIVA) {
    alertas.push('Autoliquidação de IVA na construção (art. 2.º, n.º 1, al. j) do CIVA): nas subempreitadas quem liquida é o cliente — o pico de tesouraria do IVA acima não segue o modelo normal e pode haver crédito permanente de IVA.');
  }
  if (i.temOperacoesIntracomunitarias) {
    alertas.push('Operações intracomunitárias: prever declarações recapitulativas e Intrastat conforme os limiares — não modelados neste ecrã.');
  }
  if (v.ivaIsencao53.elegivel && fat > L.isencao53Limite * 0.9 && fat <= L.saidaImediata) {
    alertas.push(`Faturação prevista próxima de ${L.isencao53Limite.toLocaleString('pt-PT')} € — simular a saída da isenção do art. 53.º.`);
  }
  if (v.ivaIsencao53.elegivel && fat > L.saidaImediata) {
    alertas.push(`A faturação prevista ultrapassa ${L.saidaImediata.toLocaleString('pt-PT')} € — a saída da isenção do art. 53.º é IMEDIATA durante o ano.`);
  }
  if (v.irsSimplificado.elegivel && fat > P.irsSimplificadoLimite * (1 + P.irsSimplificadoSaltoPct)) {
    alertas.push(`Faturação prevista acima de ${Math.round(P.irsSimplificadoLimite * 1.25).toLocaleString('pt-PT')} € (limite +25%) — a contabilidade organizada torna-se obrigatória no período seguinte.`);
  } else if (v.irsSimplificado.elegivel && fat > P.irsSimplificadoLimite) {
    alertas.push('Faturação prevista acima de 200 000 € — se acontecer em dois anos consecutivos, a contabilidade organizada torna-se obrigatória.');
  }
  if (v.ivaMensalObrigatorio) alertas.push('IVA mensal obrigatório (volume de negócios ≥ 650 000 €).');
  {
    const servicos = i.rend.servicosProf;
    if (servicos > 0 && i.gastosReais > faturacaoTotal(i.rend) * 0.25) {
      alertas.push('Gastos dedutíveis acima de 25% da faturação — a contabilidade organizada pode ser mais vantajosa do que a dedução presumida do simplificado.');
    }
  }
  if (i.pctLucroDistribuido >= 0.9 && lucroContab > 0) {
    alertas.push('Distribuição quase total dos lucros — os 28% sobre dividendos pesam na comparação; considerar reter parte do lucro na empresa.');
  }
  if (i.taManual === 0 && i.gastosReais > 0) {
    alertas.push('Tributações autónomas a 0 € — se existirem viaturas ou despesas de representação, validar com a contabilista.');
  }
  if ((i.maiorClientePct ?? 0) > 0.5) {
    const taxaContratante = i.maiorClientePct! > 0.8 ? '10%' : '7%';
    alertas.push(`Maior cliente com ${Math.round(i.maiorClientePct! * 100)}% dos rendimentos: se no ano civil beneficiar de mais de 50% da atividade, é entidade contratante (art. 140.º CRCSPSS) e deve contribuir ${taxaContratante} sobre os valores pagos — custo do cliente, não deduzido à disponibilidade do ENI aqui.`);
  }
  if (i.clientesParticularesPct >= 0.5 && !v.ivaIsencao53.elegivel) {
    alertas.push('Clientes maioritariamente particulares: o IVA liquidado encarece o preço final ou comprime a margem — avaliar o impacto comercial.');
  }
  if (lucroContab > 0 && i.taxaDerramaMunicipal === 0) {
    alertas.push(`Derrama municipal a 0%${i.municipio ? ` (${i.municipio})` : ''} — confirmar a taxa do concelho na deliberação da câmara; a 0% as sociedades ficam artificialmente mais baratas nesta comparação.`);
  }

  // ── Recomendação ──
  let recomendacao: ResultadoEnq2026['recomendacao'] = null;
  if (cenarios.length >= 1) {
    const melhor = cenarios[0];
    const segundo = cenarios[1] ?? null;
    const dif = segundo ? melhor.disponivel - segundo.disponivel : 0;
    let motivo = 'Único cenário elegível.';
    if (segundo) {
      if (melhor.rendimento !== segundo.rendimento) {
        const cargaMelhor = melhor.imposto + melhor.ss + melhor.derramaTA + melhor.impostoDividendos;
        const cargaSeg = segundo.imposto + segundo.ss + segundo.derramaTA + segundo.impostoDividendos;
        motivo = cargaMelhor < cargaSeg
          ? 'Carga fiscal e contributiva total inferior à da segunda opção.'
          : 'Vantagem vem dos custos administrativos/IVA, não da carga fiscal.';
      } else {
        motivo = melhor.iva === 'isencao53'
          ? 'Mesmo regime de rendimento; a isenção do art. 53.º evita perder o IVA das compras face ao ganho de liquidar.'
          : melhor.iva === 'pequenosRetalhistas'
            ? 'Mesmo regime de rendimento; nos pequenos retalhistas o imposto devido é 25% do IVA das compras para revenda (art. 60.º), sem IVA liquidado nas vendas.'
            : melhor.iva === 'forfetarioAgricola'
              ? 'Mesmo regime de rendimento; no forfetário agrícola soma-se a compensação de 6% pedida à AT sobre as vendas elegíveis (art. 59.º-B).'
              : 'Mesmo regime de rendimento; diferença é de tesouraria e carga administrativa do IVA, não de imposto.';
      }
    }
    recomendacao = { melhor, diferencaVsSegundo: dif, motivo };
  }

  return { validacao: v, cenarios, excluidos, alertas, recomendacao };
}

/** Projeção a 3 anos para ideia de negócio: mesmos rendimentos/gastos, com o
 *  ano de atividade a avançar (ano 1 com coef. reduzidos + isenção SS,
 *  anos 2–3 com o custo real). Nos anos 2–3 a faturação do ano anterior
 *  passa a ser a faturação projetada. */
export function projetarAnosEnq2026(i: InputEnq2026): { ano: 1 | 2 | 3; resultado: ResultadoEnq2026 }[] {
  const fat = faturacaoTotal(i.rend);
  return ([1, 2, 3] as const).map((ano) => ({
    ano,
    resultado: compararEnquadramento2026({
      ...i,
      anoAtividade: ano,
      faturacaoAnoAnterior: ano === 1 ? i.faturacaoAnoAnterior : Math.max(i.faturacaoAnoAnterior, fat),
    }),
  }));
}
