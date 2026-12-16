/**
 * Motor de comparação fiscal ENI vs Lda — extraído do TaxSimulator para uma
 * função pura (testável e reutilizável). Não toca em DOM nem em estado React.
 *
 * ENI = regime simplificado (coeficiente art.31 CIRS × faturação, com a regra de
 * justificação dos 15% do n.º13) + SS de independente + IRS marginal sobre o
 * rendimento já existente do sócio.
 * Lda = remuneração do gerente (gross-up do que precisa de levantar) + IRC PME
 * 15%/19% (ou transparência fiscal art.6.º CIRC) + (novo) derrama municipal e a
 * hipótese de distribuição de dividendos (retenção 28%, CIRS art.71.º).
 *
 * ⚠ Valores fiscais a confirmar por um contabilista — ver docs/AUDITORIA-FISCAL-PENDENTE.md.
 */
import {
  calculateIRS, calculateIRC, calcIRSJovem, calcDependentsDeduction,
  calcSelfSSContribution, calcSelfSSOrganizado, SS_RATE_EMPLOYER, SS_RATE_EMPLOYEE, IAS_2026, aplicarMinimoExistencia2026,
} from './pt2026';

// Dedução específica Cat A 2026 — 8,54 × IAS (art. 25.º CIRS).
export const DED_ESPECIFICA_CAT_A_2026 = Math.round(8.54 * IAS_2026 * 100) / 100; // 4587.09
// Regra dos 15% (art. 31.º n.º 13): sem limiar de rendimentos na lei — ver pt2026.
// Retenção liberatória sobre dividendos distribuídos — CIRS art.71.º.
const TAXA_DIVIDENDOS = 0.28;

export interface FiscalInput {
  profSit: string;
  currentInc: number;
  isMainAct: boolean;
  monthlyNeed: number;
  isServices: boolean;
  rev: number;
  invEquip: number;
  invLic: number;
  invWorks: number;
  invFundo: number;
  fixedMo: number;
  varYr: number;
  accMoLda: number;
  accMoEni: number;
  anosAtividade: number;
  transparenciaFiscal: boolean;
  /** Coeficiente do art.31 (do perfil); se ausente, 0,75 serviços / 0,15 bens. */
  coefArt31?: number;
  beneficioJovem: boolean;
  idade: number;
  nrDependentes: number;
  /** Taxa de derrama municipal (fração, ex. 0.015 = 1,5%). Default 0. ⚠ por município. */
  taxaDerramaMunicipal?: number;
  /** N.º de sócios/pessoas no projeto (1 = unipessoal). Afeta elegibilidades. */
  nrSocios?: number;
  /** Atividade exclusivamente profissional do art. 151.º CIRS (médicos, advogados,
   *  engenheiros, consultores…). Liga o aviso de transparência fiscal obrigatória
   *  e a retenção na fonte (só atividades do art. 151.º retêm 11,5% por defeito). */
  atividadeArt151?: boolean;
  /** Taxa de retenção na fonte ENI (fração). Default 11,5% quando art. 151.º. */
  taxaRetencaoFonte?: number;
  /** IRS do ano anterior (€) — base dos PPC. Sem isto usa-se o IRS deste ano
   *  como estimativa; no 1.º ano de atividade o PPC é sempre 0. */
  irsAnoAnterior?: number;
  /** Faturação/rendimentos do ano anterior (€) — base dos limites de 200 mil €.
   *  Sem isto usa-se `rev` (projeção) como aproximação. */
  faturacaoAnoAnterior?: number;
  /** Prática operações intracomunitárias/exportações — afasta a isenção do art. 53.º. */
  temOperacoesIntracomunitarias?: boolean;
}

export interface FiscalResult {
  totalInv: number;
  beEni: number;
  beLda: number;
  irsJovemDeduction: number;
  depsDeduction: number;
  ppc: number;
  retencaoFonte: number;
  transparenciaFiscal: boolean;
  transparenciaIRSOnProfit: number;
  derramaMunicipal: number;
  eni: { ss: number; irs: number; net: number; cashFlow: number; costs: number; rendColetavel: number };
  lda: {
    ssComp: number; ssEmp: number; irc: number; irs: number;
    net: number; cashFlow: number; profit: number; costs: number;
    /** Líquido se o lucro for distribuído como dividendos (−28%). */
    netDistribuido: number;
    /** Imposto sobre os dividendos distribuídos. */
    impostoDividendos: number;
  };
}

export interface EnquadramentoInfo {
  id: string;
  nome: string;
  /** 'simulado' aparece nos cartões com números; 'info' é orientação qualitativa. */
  tipo: 'simulado' | 'info';
  quando: string;
  nota?: string;
}

export interface EnquadramentosResult extends FiscalResult {
  /** ENI em CONTABILIDADE ORGANIZADA: lucro real em vez de coeficiente. */
  eniOrganizada: { ss: number; irs: number; net: number; rendColetavel: number; custosConsiderados: number };
  /** Simplificado indisponível acima de 200 k€ (art. 86.º-A — aplica a ENI; ⚠ confirmar). */
  eniSimplificadoDisponivel: boolean;
  /** Avisos de enquadramento gerados pelos inputs (transparência obrigatória, IVA, SA…). */
  avisos: string[];
  /** Outros enquadramentos a considerar (qualitativos, sem números inventados). */
  outros: EnquadramentoInfo[];
}

/**
 * Comparação alargada de enquadramentos: ENI simplificado + ENI organizada +
 * Sociedade (Lda/Unipessoal/SA — fiscalmente idênticas no essencial) com
 * avisos de elegibilidade e os enquadramentos especiais em modo informativo.
 * ⚠ Regras qualitativas a validar pela contabilista (ver AUDITORIA-FISCAL-PENDENTE.md).
 */
export function compararEnquadramentos(i: FiscalInput): EnquadramentosResult {
  const base = compararEniLda(i);
  const nrSocios = Math.max(1, i.nrSocios ?? 1);

  // ── ENI em contabilidade organizada: lucro real (rev − custos documentados −
  // depreciação aceite, mesma convenção do cálculo da sociedade) ──
  const fixedYr = i.fixedMo * 12;
  const accYrEni = i.accMoEni * 12;
  const custosConsiderados = fixedYr + i.varYr + accYrEni + (i.invEquip + i.invLic + i.invWorks) * 0.25;
  let orgRC = Math.max(0, i.rev - custosConsiderados);
  if (i.beneficioJovem && i.idade <= 35) {
    orgRC = Math.max(0, orgRC - calcIRSJovem(i.anosAtividade, orgRC, i.idade));
  }
  const orgIRS = Math.max(0,
    aplicarMinimoExistencia2026(i.currentInc + orgRC, Math.max(0, calculateIRS(i.currentInc + orgRC) - calcDependentsDeduction(i.nrDependentes)), i.nrDependentes)
    - aplicarMinimoExistencia2026(i.currentInc, Math.max(0, calculateIRS(i.currentInc) - calcDependentsDeduction(i.nrDependentes)), i.nrDependentes));
  // SS da organizada: empresário em nome individual — lucro/12 limitada
  // entre 1,5×IAS e 12×IAS a 25,2% (CRCSPSS arts. 162.º–163.º).
  const orgSS = calcSelfSSOrganizado(Math.max(0, i.rev - custosConsiderados), i.anosAtividade < 1).anual;
  const orgNet = i.rev - (fixedYr + i.varYr + accYrEni) - orgSS - orgIRS;
  const eniOrganizada = { ss: orgSS, irs: orgIRS, net: orgNet, rendColetavel: orgRC, custosConsiderados };

  // ── Avisos de enquadramento ──
  const avisos: string[] = [];
  // Limites de 200 mil €/art. 53.º olham para o ANO ANTERIOR; sem esse valor
  // usa-se a projeção deste ano como aproximação explícita.
  const fatBaseLimites = i.faturacaoAnoAnterior ?? i.rev;
  const eniSimplificadoDisponivel = fatBaseLimites <= 200_000;
  if (!eniSimplificadoDisponivel) {
    avisos.push('Faturação acima de 200 000 € — o regime simplificado deixa de estar disponível: como ENI terias de passar a contabilidade organizada (compara com a coluna ENI organizada).');
  }
  if (i.atividadeArt151 && nrSocios >= 2) {
    avisos.push('Sociedade de profissionais (atividade do art. 151.º): pode cair OBRIGATORIAMENTE no regime de transparência fiscal quando todos os sócios pessoas singulares são profissionais dessa atividade, ou quando >75% dos rendimentos vêm de atividades do art. 151.º com ≤5 sócios e ≥75% do capital detido por profissionais que exercem através da sociedade (art. 6.º n.º 4 CIRC). Liga a opção "Transparência fiscal" para veres esse cenário.');
  }
  if (i.temOperacoesIntracomunitarias) {
    avisos.push('Operações intracomunitárias/exportações: a isenção de IVA do art. 53.º não está disponível e há declarações periódicas/recapitulativas — o IVA entra na análise.');
  } else if (fatBaseLimites > 0 && fatBaseLimites <= 15_000) {
    avisos.push('Faturação até 15 000 € — possível isenção de IVA (art. 53.º CIVA), em qualquer dos enquadramentos.');
  }
  // Prejuízo: a prioridade deixa de ser "qual o regime mais barato" e passa a
  // ser a viabilidade + o valor do reporte de prejuízos (só organizada/IRC).
  const lucroOperacional = i.rev - (i.fixedMo * 12 + i.varYr + i.accMoEni * 12);
  if (i.rev > 0 && lucroOperacional < 0) {
    avisos.push(`Prejuízo operacional estimado (${Math.abs(lucroOperacional).toLocaleString('pt-PT', { maximumFractionDigits: 0 })} €): no regime simplificado o IRS incide sobre rendimento presumido apesar da perda; o reporte de prejuízos fiscais só existe na contabilidade organizada/IRC e tem valor nos anos seguintes. Verificar também os capitais próprios (perda de metade do capital — art. 35.º CSC).`);
  }

  // ── Outros enquadramentos (informativos — sem números inventados) ──
  const outros: EnquadramentoInfo[] = [
    {
      id: 'sa', nome: 'Sociedade Anónima (SA)', tipo: 'info',
      quando: 'Projetos com vários investidores, entrada de capital externa ou necessidade de transmitir ações livremente. Fiscalmente o IRC é o mesmo da Lda — a diferença está nos requisitos (capital mínimo 50 000 €, órgãos sociais e custos de contexto maiores).',
      nota: nrSocios >= 5 ? 'Com 5+ pessoas no projeto, a SA é uma alternativa real à Lda.' : 'Em regra exige 5 acionistas (ou 1, se for uma sociedade) — com menos pessoas, a Lda costuma servir melhor.',
    },
    {
      id: 'cooperativa', nome: 'Cooperativa', tipo: 'info',
      quando: 'Projetos coletivos (mín. 3 cooperadores) onde os membros são simultaneamente donos e utilizadores — produção, serviços, habitação, agrícolas. Tem regime fiscal próprio (Código Cooperativo) com benefícios nas operações com os membros.',
      nota: 'Regras fiscais específicas — avaliar caso a caso com a contabilista.',
    },
    {
      id: 'associacao', nome: 'Associação / IPSS', tipo: 'info',
      quando: 'Fins não lucrativos (culturais, sociais, desportivos). Só os rendimentos comerciais são tributados em IRC; quotas e donativos têm tratamento próprio. Não serve para distribuir lucros aos fundadores.',
    },
    {
      id: 'ace', nome: 'ACE / AEIE', tipo: 'info',
      quando: 'Agrupamento de empresas JÁ existentes para um fim comum (consórcio estável, partilha de custos). Não é um veículo para começar uma atividade nova.',
    },
    {
      id: 'heranca', nome: 'Herança indivisa', tipo: 'info',
      quando: 'Continuação da atividade de um empresário falecido pelos herdeiros, enquanto a partilha não é feita. Tributação em IRS na esfera de cada herdeiro (Cat. B).',
    },
    {
      id: 'eirl', nome: 'EIRL', tipo: 'info',
      quando: 'Já NÃO é possível constituir (extinto para novas constituições). Quem procura responsabilidade limitada a título individual usa a Sociedade Unipessoal por Quotas.',
      nota: '⚠ Data/diploma da extinção a confirmar pela contabilista.',
    },
  ];

  return { ...base, eniOrganizada, eniSimplificadoDisponivel, avisos, outros };
}

export function compararEniLda(i: FiscalInput): FiscalResult {
  const totalInv = i.invEquip + i.invLic + i.invWorks + i.invFundo;
  const invCapex = i.invEquip + i.invLic + i.invWorks;
  const fixedYr = i.fixedMo * 12;
  const accYrLda = i.accMoLda * 12;
  const accYrEni = i.accMoEni * 12;
  const dpNaoAceite = invCapex * 0.25;
  const costsLdaOutPocket = fixedYr + i.varYr + accYrLda;
  const costsEniOutPocket = fixedYr + i.varYr + accYrEni;

  // ── ENI ──
  let eniSS = 0;
  if (i.profSit === 'tco' && !i.isMainAct && i.rev <= 20000) {
    eniSS = 0; // ENI complementar isento (art. 168.º-A CRCSPSS)
  } else {
    eniSS = calcSelfSSContribution(i.rev / 12, i.isServices ? 'servicos' : 'bens', i.anosAtividade < 1).anual;
  }

  const coefArt31 = i.coefArt31 ?? (i.isServices ? 0.75 : 0.15);
  let eniRendColetavel = i.rev * coefArt31;
  const aplicaJustificacao = coefArt31 === 0.75 || coefArt31 === 0.35;
  if (aplicaJustificacao) {
    const requiredJustDocs = i.rev * 0.15;
    const justDocsPresented = costsEniOutPocket + DED_ESPECIFICA_CAT_A_2026;
    if (justDocsPresented < requiredJustDocs) {
      eniRendColetavel += (requiredJustDocs - justDocsPresented);
    }
  }

  let irsJovemDeduction = 0;
  if (i.beneficioJovem && i.idade <= 35) {
    irsJovemDeduction = calcIRSJovem(i.anosAtividade, eniRendColetavel, i.idade);
    eniRendColetavel = Math.max(0, eniRendColetavel - irsJovemDeduction);
  }

  const eniIRS_Total = calculateIRS(i.currentInc + eniRendColetavel);
  const eniIRS_Current = calculateIRS(i.currentInc);
  const depsDeduction = calcDependentsDeduction(i.nrDependentes);
  // IRS marginal com mínimo de existência aplicado ao total (como no Modelo 3):
  // o imposto nunca reduz o rendimento global abaixo do mínimo do agregado.
  const eniIRS = Math.max(0,
    aplicarMinimoExistencia2026(i.currentInc + eniRendColetavel, Math.max(0, eniIRS_Total - depsDeduction), i.nrDependentes)
    - aplicarMinimoExistencia2026(i.currentInc, Math.max(0, eniIRS_Current - depsDeduction), i.nrDependentes));

  // Retenção na fonte ENI (art. 101.º n.º 1 CIRS, redação Lei 45-A/2024):
  // profissões do art. 151.º = 23% (al. b); outras prestações de serviços
  // Cat. B = 11,5% (al. c); venda de bens = 0. Só informativa (não entra no líquido).
  const aplicaRetencao = i.atividadeArt151 !== undefined ? i.atividadeArt151 : coefArt31 === 0.75;
  const taxaRetencao = i.taxaRetencaoFonte ?? (aplicaRetencao ? 0.23 : i.isServices ? 0.115 : 0);
  const retencaoFonte = i.rev * taxaRetencao;

  // PPC (pagamentos por conta): NÃO há no 1.º ano de atividade (a base é o
  // imposto do ano anterior) e há dispensa quando o imposto de referência é
  // ≤ 200 €. Taxa 80% (VN ≤ 500 mil €) / 95% acima, como no Previsa (art. 105.º).
  // Sem `irsAnoAnterior`, usa-se o IRS deste ano como estimativa explícita —
  // nunca pode exceder o próprio imposto de referência (art. 107.º por construção).
  const impostoRefPPC = i.irsAnoAnterior ?? eniIRS;
  const ppcTaxa = i.rev <= 500_000 ? 0.80 : 0.95;
  const ppc = i.anosAtividade < 1 || impostoRefPPC <= 200 ? 0 : Math.min(impostoRefPPC * ppcTaxa, impostoRefPPC);
  const eniNet = i.rev - costsEniOutPocket - eniSS - eniIRS;
  const eniCashFlow = eniNet - totalInv;

  // ── Lda ──
  // Remuneração do gerente resolvida por procura binária: o bruto que, depois
  // de SS (11%) e IRS, deixa exatamente `monthlyNeed × 12` no bolso. Substitui
  // o chute `necessidade / 0,70` (que sobrestimava o custo da sociedade).
  // MOE: base mínima de 1×IAS/mês quando há remuneração declarada (CRCSPSS art. 66.º).
  const baseGerenteDe = (gross: number): number => (gross > 0 ? Math.max(gross, IAS_2026 * 14) : 0);
  const irsGerenteDe = (gross: number): number => {
    const ssEmp = baseGerenteDe(gross) * SS_RATE_EMPLOYEE;
    const coletavel = Math.max(0, gross - Math.max(DED_ESPECIFICA_CAT_A_2026, ssEmp));
    return aplicarMinimoExistencia2026(gross, Math.max(0, calculateIRS(coletavel) - depsDeduction), i.nrDependentes);
  };
  const liquidoGerenteDe = (gross: number): number =>
    gross - baseGerenteDe(gross) * SS_RATE_EMPLOYEE - irsGerenteDe(gross);
  let grossSalaryYr = 0;
  {
    const alvo = Math.max(0, i.monthlyNeed) * 12;
    if (alvo > 0) {
      let lo = 0;
      let hi = alvo * 3 + 100_000;
      for (let k = 0; k < 60; k++) {
        const mid = (lo + hi) / 2;
        if (liquidoGerenteDe(mid) < alvo) lo = mid; else hi = mid;
      }
      grossSalaryYr = (lo + hi) / 2;
    }
  }
  const ldaSSCompany = baseGerenteDe(grossSalaryYr) * SS_RATE_EMPLOYER; // 23,75% (base mínima 1 IAS)
  const ldaSSManager = baseGerenteDe(grossSalaryYr) * SS_RATE_EMPLOYEE; // 11%
  // Cat. A: deduz a dedução específica (8,54×IAS) ou as contribuições SS, se superiores.
  // O gerente tem os mesmos dependentes que o ENI no cenário comparado.
  const ldaIRSManager = irsGerenteDe(grossSalaryYr);
  const profit = i.rev - costsLdaOutPocket - dpNaoAceite - grossSalaryYr - ldaSSCompany;

  let irc = 0;
  let transparenciaIRSOnProfit = 0;
  let derramaMunicipal = 0;
  if (i.transparenciaFiscal) {
    if (profit > 0) {
      // Transparência (art. 6.º CIRC): o lucro é tributado em IRS na esfera de
      // cada sócio na proporção da quota — divide-se o lucro pelos sócios.
      const nrSocios = Math.max(1, i.nrSocios ?? 1);
      const quota = profit / nrSocios;
      const coletavelGerente = Math.max(0, grossSalaryYr - Math.max(DED_ESPECIFICA_CAT_A_2026, grossSalaryYr * SS_RATE_EMPLOYEE));
      const porSocio = Math.max(0, calculateIRS(coletavelGerente + quota) - calculateIRS(coletavelGerente));
      transparenciaIRSOnProfit = porSocio * nrSocios;
    }
  } else if (profit > 0) {
    irc = calculateIRC(profit);
    derramaMunicipal = profit * (i.taxaDerramaMunicipal ?? 0); // ⚠ taxa por município
  }

  const companyNetEarnings = profit - irc - derramaMunicipal - transparenciaIRSOnProfit;
  const ldaBusinessNet = companyNetEarnings + (i.monthlyNeed * 12);
  const ldaCashFlow = (companyNetEarnings + dpNaoAceite) - totalInv;

  // Hipótese: lucro retido vs distribuído como dividendos (retenção 28%).
  // Em transparência fiscal não há dividendos tributável de novo: o lucro já
  // foi tributado em IRS na esfera dos sócios.
  const impostoDividendos = i.transparenciaFiscal ? 0 : Math.max(0, companyNetEarnings) * TAXA_DIVIDENDOS;
  const ldaNetDistribuido = (i.transparenciaFiscal
    ? companyNetEarnings
    : Math.max(0, companyNetEarnings) - impostoDividendos) + (i.monthlyNeed * 12);

  // Sem faturação não há ponto de equilíbrio — devolver 0 em vez de um
  // número gigante vindo de uma margem fictícia de 1%.
  const varMargin = i.rev > 0 ? (i.rev - i.varYr) / i.rev : 0;
  const beEni = varMargin > 0 ? (fixedYr + accYrEni) / varMargin : 0;
  const beLda = varMargin > 0 ? (fixedYr + accYrLda + grossSalaryYr + ldaSSCompany) / varMargin : 0;

  return {
    totalInv, beEni, beLda, irsJovemDeduction, depsDeduction, ppc, retencaoFonte,
    transparenciaFiscal: i.transparenciaFiscal, transparenciaIRSOnProfit, derramaMunicipal,
    eni: { ss: eniSS, irs: eniIRS, net: eniNet, cashFlow: eniCashFlow, costs: costsEniOutPocket, rendColetavel: eniRendColetavel },
    lda: {
      ssComp: ldaSSCompany, ssEmp: ldaSSManager, irc, irs: ldaIRSManager,
      net: ldaBusinessNet, cashFlow: ldaCashFlow, profit: companyNetEarnings, costs: costsLdaOutPocket,
      netDistribuido: ldaNetDistribuido, impostoDividendos,
    },
  };
}
