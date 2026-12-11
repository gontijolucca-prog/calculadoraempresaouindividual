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
import { calcSalarioLiquido } from './salario';
import { simular, toSimState, type IRSState } from './irs';
import { compararEnquadramentos } from './fiscal';
import { raiFromPrevisão, totalRendimentosClasse7, totalGastosClasse6 } from './previsaCalc';

const eur = (n: number) =>
  new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number.isFinite(n) ? n : 0);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

type Profileish = { beneficioJovem?: boolean; idade?: number; nrDependentes?: number; atividadePrincipal?: string };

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
      case 'salario': {
        if (num(s.salarioBruto) <= 0) return [];
        const r = calcSalarioLiquido({
          salarioBruto: num(s.salarioBruto), estadoCivil: s.estadoCivil ?? 'solteiro',
          nrDependentes: num(s.nrDependentes), localizacao: s.localizacao ?? 'continente',
          duodecimos: !!s.duodecimos, subsidioAlimentacaoDiario: num(s.subsidioAlimentacaoDiario),
          tipoSubsidio: s.tipoSubsidio ?? 'cartao', diasSubsidio: num(s.diasSubsidio) || 22,
          irsJovem: !!s.irsJovem, anosAtividade: num(s.anosAtividade), idade: num(s.idade) || 30,
          // O estado guarda a taxa em %, o cálculo espera fração (1 → 0,01).
          taxaSeguroTrabalho: (num(s.taxaSeguroTrabalho) || 0) / 100,
          deficiente: !!s.deficiente,
        });
        return [
          { label: 'Líquido mensal', valor: eur(r.salarioLiquido) },
          { label: 'Custo empregador', valor: eur(r.custoEmpregadorReal ?? r.custoEmpregador) },
        ];
      }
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
