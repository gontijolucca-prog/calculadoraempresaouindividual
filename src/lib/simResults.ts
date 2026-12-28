/**
 * Resultados-chave calculados por simulação, para o histórico permitir COMPARAR
 * resultados (não só inputs) sem reabrir cada uma. Reutiliza as libs de cálculo
 * (pt2026, salario) e, no caso ENI vs Lda, replica o núcleo do PDFPreviewEditor.
 *
 * Devolve [{label, valor}] — gravado em SimulationRecord.detalhes ao auto-guardar.
 */
import {
  calcTicketSavings, calcSelfSSContribution, calculateIRC, coefFromProfile,
} from './pt2026';
import { calcSalarioLiquido, descricaoIrsJovem, salarioParamsFromState } from './salario';
import { rotuloFonteRetencao, rotuloLocalizacao } from './rotulosDocumento';
import { simular, toSimState, type IRSState } from './irs';
import { compararEnquadramentos } from './fiscal';
import { raiFromPrevisão, totalRendimentosClasse7, totalGastosClasse6 } from './previsaCalc';
import { imtResumo } from './imtResumo';

const eur = (n: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
/** Euros com separador de milhares também em 4 dígitos ("1 614,30 €") — resultado do salário. */
const eurSalario = (n: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true }).format(Number.isFinite(n) ? n : 0);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const pct1 = (v: number): string => `${((Number.isFinite(v) ? v : 0) * 100).toFixed(1).replace('.', ',')}%`;
const taxaPct = (fracao: number): string =>
  `${new Intl.NumberFormat('pt-PT', { maximumFractionDigits: 2 }).format(Number.isFinite(fracao) ? fracao * 100 : 0)} %`;

type Profileish = { beneficioJovem?: boolean; idade?: number; nrDependentes?: number; atividadePrincipal?: string };

export interface LinhaSimulacao { label: string; valor: string }

/**
 * Salário líquido detalhado — MESMO motor e MESMOS parâmetros do ecrã
 * (salarioParamsFromState → calcSalarioLiquido). Composição mensal, encargos
 * do empregador e perspectiva anual; as linhas "Total — …" saem em negrito no
 * PDF (prefixo reconhecido pelo motor de relatórios).
 */
function resultadoSalario(state: unknown): LinhaSimulacao[] {
  const s = (state ?? {}) as Record<string, unknown>;
  if (num(s.salarioBruto) <= 0) return [];
  const p = salarioParamsFromState(s);
  const r = calcSalarioLiquido(p);
  const linhas: LinhaSimulacao[] = [];

  // ── Composição mensal ────────────────────────────────────────────────
  linhas.push({ label: 'Salário bruto', valor: eurSalario(r.salarioBruto) });
  if (p.duodecimos) {
    linhas.push({ label: 'Duodécimos férias/Natal (2/12)', valor: `+ ${eurSalario((r.salarioBruto * 2) / 12)}` });
  }
  linhas.push({ label: 'SS Trabalhador (11%)', valor: `- ${eurSalario(r.ssTrabalhador)}` });
  const retLabel = r.retencaoOficial && r.tabelaRetencao
    ? `Retenção IRS — Tabela ${r.tabelaRetencao}`
    : 'Retenção IRS (estimativa)';
  linhas.push({ label: retLabel, valor: `- ${eurSalario(r.retencaoIRS)}` });
  if (r.retencaoOficial && r.tabelaRetencao) {
    // R5: tabela aplicada e respetiva fonte oficial, geradas a partir do motor.
    linhas.push({
      label: 'Tabela de retenção aplicada',
      valor: `Tabela ${r.tabelaRetencao} · ${rotuloFonteRetencao(p.localizacao)}`,
    });
  }
  if (r.irsJovemIsencao > 0) {
    linhas.push({ label: 'IRS Jovem (isenção mensal)', valor: `+ ${eurSalario(r.irsJovemIsencao)}` });
  }
  if (p.irsJovem) {
    // R5: IRS Jovem (art. 12.º-B) explicado no resultado (isenção aplicada ou motivo).
    linhas.push({ label: 'IRS Jovem (art. 12.º-B)', valor: descricaoIrsJovem(p) });
  }
  if (r.subsidioAlimentacaoIsento > 0) {
    linhas.push({ label: 'Subsídio de alimentação isento', valor: `+ ${eurSalario(r.subsidioAlimentacaoIsento)}` });
  }
  if (r.subsidioAlimentacaoTributavel > 0) {
    linhas.push({ label: 'Subsídio de alimentação tributável', valor: `+ ${eurSalario(r.subsidioAlimentacaoTributavel)}` });
  }
  linhas.push({ label: 'Total — Salário líquido mensal', valor: eurSalario(r.salarioLiquido) });
  linhas.push({
    label: 'Taxa efetiva de desconto',
    valor: pct1(p.salarioBruto > 0 ? (r.ssTrabalhador + r.retencaoIRS) / p.salarioBruto : 0),
  });
  linhas.push({
    label: `Acerto anual estimado (${r.acertoEstimado >= 0 ? 'a pagar' : 'a receber'})`,
    valor: eurSalario(Math.abs(r.acertoEstimado)),
  });
  linhas.push({ label: 'Nota', valor: 'A retenção mensal não é o IRS final — o acerto faz-se na declaração anual.' });
  if (!r.retencaoOficial) {
    linhas.push({
      label: 'Aviso',
      valor: `Retenção estimada (${rotuloLocalizacao(p.localizacao)}) — região sem tabelas oficiais publicadas para 2026.`,
    });
  }

  // ── Custo para o empregador ──────────────────────────────────────────
  linhas.push({ label: 'Salário bruto (custo empregador)', valor: eurSalario(r.salarioBruto) });
  linhas.push({ label: 'SS Patronal (23,75%)', valor: `+ ${eurSalario(r.ssPatronal)}` });
  if (r.seguroTrabalho > 0) {
    linhas.push({ label: `Seguro de acidentes de trabalho (${taxaPct(p.taxaSeguroTrabalho)})`, valor: `+ ${eurSalario(r.seguroTrabalho)}` });
  }
  linhas.push({ label: 'Subtotal custo salarial', valor: eurSalario(r.custoSalarial) });
  if (r.subsidioAlimentacao > 0) {
    linhas.push({ label: 'Subsídio de alimentação (total)', valor: `+ ${eurSalario(r.subsidioAlimentacao)}` });
  }
  linhas.push({ label: 'Total — Custo Total Mensal', valor: eurSalario(r.custoEmpregadorReal) });
  linhas.push({ label: 'Total — Custo Total Anual', valor: eurSalario(r.totalAnual) });

  // ── Perspectiva anual ────────────────────────────────────────────────
  linhas.push({ label: 'Bruto anual', valor: eurSalario(r.brutoAnual) });
  linhas.push({ label: 'SS anual', valor: `- ${eurSalario(r.ssAnual)}` });
  linhas.push({ label: 'IRS retido anual', valor: `- ${eurSalario(r.retencaoAnual)}` });
  linhas.push({ label: 'Total — Líquido anual', valor: eurSalario(r.salarioLiquidoAnual) });

  return linhas;
}

/**
 * Três números-chave para a faixa de destaques: distintos (nunca repetir
 * rótulo), com valor numérico, dando prioridade a líquidos/totais/custos.
 * Devolve 0–3 itens; o PDF só desenha a faixa com pelo menos 2.
 */
export function escolherDestaques(resultados: LinhaSimulacao[]): LinhaSimulacao[] {
  const vistos = new Set<string>();
  const comValor = resultados.filter((r) => {
    const chave = String(r.label).trim().toLowerCase();
    if (!/\d/.test(r.valor) || !chave || vistos.has(chave)) return false;
    vistos.add(chave);
    return true;
  });
  const preferidos = comValor.filter((r) => /l[ií]quido|total|diferen|poupan|custo|mensalidade|imposto|resultado/i.test(r.label));
  const pool = preferidos.length >= 3 ? preferidos : [...preferidos, ...comValor];
  return pool.slice(0, 3);
}

/** Destaques específicos do salário — 3 cartões com métricas distintas. */
export function destaquesSalario(state: unknown): LinhaSimulacao[] {
  const s = (state ?? {}) as Record<string, unknown>;
  if (num(s.salarioBruto) <= 0) return [];
  const r = calcSalarioLiquido(salarioParamsFromState(s));
  const itens: LinhaSimulacao[] = [
    { label: 'Líquido mensal', valor: eurSalario(r.salarioLiquido) },
    { label: 'Custo empregador mensal', valor: eurSalario(r.custoEmpregadorReal) },
    { label: 'Custo total anual', valor: eurSalario(r.totalAnual) },
  ];
  return escolherDestaques(itens);
}

/**
 * Destaques do IMT — mesma fonte única do histórico e do PDF (`imtResumo`):
 * «Total de impostos» primeiro; em isenção total mostra a poupança em vez de
 * três zeros; em redução parcial mostra Total, IMT e Poupança.
 */
export function destaquesImt(state: unknown): LinhaSimulacao[] {
  return imtResumo(state)?.destaques ?? [];
}

/** ENI vs Lda — MESMO motor do simulador (compararEnquadramentos): o histórico
 *  mostra os mesmos números que o ecrã, sem cópia própria do cálculo. */
function resultadoFiscal(s: any, profile: Profileish): { label: string; valor: string }[] {
  const r = compararEnquadramentos({
    profSit: s.profSit ?? 'outro', currentInc: num(s.currentInc),
    isMainAct: !!s.isMainAct, monthlyNeed: num(s.monthlyNeed),
    isServices: !!s.isServices, rev: num(s.rev),
    invEquip: num(s.invEquip), invLic: num(s.invLic), invWorks: num(s.invWorks), invFundo: num(s.invFundo),
    fixedMo: num(s.fixedMo), varYr: num(s.varYr), accMoLda: num(s.accMoLda), accMoEni: num(s.accMoEni),
    anosAtividade: num(s.anosAtividade), transparenciaFiscal: !!s.transparenciaFiscal,
    coefArt31: profile.atividadePrincipal ? coefFromProfile(profile.atividadePrincipal) : undefined,
    beneficioJovem: !!profile.beneficioJovem, idade: num(profile.idade), nrDependentes: num(profile.nrDependentes),
    taxaDerramaMunicipal: num(s.taxaDerramaMunicipal), nrSocios: num(s.nrSocios) || 1,
    atividadeArt151: !!s.atividadeArt151,
  });
  const eniNet = r.eni.net;
  const ldaNet = r.lda.netDistribuido; // no bolso do sócio (não lucro retido)
  const winner = (num(s.nrSocios) >= 2 || ldaNet > eniNet) ? 'Sociedade' : 'ENI';
  return [
    { label: 'Melhor regime', valor: winner },
    { label: 'Líquido ENI', valor: eur(eniNet) },
    { label: 'Líquido Sociedade (no bolso)', valor: eur(ldaNet) },
    { label: 'Diferença/ano', valor: eur(Math.abs(ldaNet - eniNet)) },
  ];
}

export function resultSimulacao(tipo: string, state: unknown, profile?: Profileish): { label: string; valor: string }[] {
  const s = (state ?? {}) as any;
  const p = profile ?? {};
  try {
    switch (tipo) {
      case 'tax':
        return num(s.rev) > 0 ? resultadoFiscal(s, p) : [];
      case 'selfss': {
        const r = calcSelfSSContribution(num(s.income), s.tipoRendimento === 'bens' ? 'bens' : 'servicos', !!s.primeiroAno);
        return r.isento
          ? [{ label: 'Contribuição', valor: 'Isento (1.º ano)' }]
          : [{ label: 'Contribuição mensal', valor: eur(r.mensal) }, { label: 'Anual', valor: eur(r.anual) }];
      }
      case 'ticket': {
        const r = calcTicketSavings(num(s.employees), num(s.ticketValue), num(s.daysPerMonth), num(s.months));
        return [{ label: 'Poupança SS/ano', valor: eur(r.savings) }, { label: 'Custo dedutível', valor: eur(r.custoDedutivelEmpresa) }];
      }
      case 'salario':
        return resultadoSalario(state);
      case 'imt':
        // Fonte única (imtResumo): IMT, Selo, Total, Total de aquisição,
        // taxa marginal, taxa efetiva, estado do IMT Jovem e poupança.
        return imtResumo(s)?.resultados ?? [];
      case 'irs': {
        // Mesmo motor do ecrã (simular), não o cálculo simplificado antigo:
        // o relatório tem de mostrar os mesmos números que o simulador.
        const r = simular(toSimState(s as IRSState));
        if (!(r.rendGlobal > 0)) return [];
        return [
          { label: r.apurado < 0 ? 'IRS a reembolsar' : 'IRS a pagar', valor: eur(Math.abs(r.apurado)) },
          { label: 'Taxa efetiva', valor: `${(r.taxaEfetiva * 100).toFixed(2)}%` },
        ];
      }
      case 'previsa': {
        const rend = totalRendimentosClasse7(s as any);
        const gastos = totalGastosClasse6(s as any);
        const rai = s.useRaiCalc ? raiFromPrevisão(s as any) : num(s.c701_rai);
        if (rend === 0 && gastos === 0 && !num(s.c701_rai)) return [];
        const lucro = Math.max(0, rai);
        return [
          { label: rai >= 0 ? 'Lucro (RAI)' : 'Prejuízo (RAI)', valor: eur(Math.abs(rai)) },
          { label: 'IRC estimado', valor: eur(calculateIRC(lucro)) },
        ];
      }
      default:
        return [];
    }
  } catch {
    return [];
  }
}
