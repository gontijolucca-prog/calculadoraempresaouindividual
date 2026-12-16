/**
 * Auto-preenchimento da "Análise completa de enquadramento 2026" a partir do
 * SAF-T da empresa ativa. O parser do SAF-T já alimenta `emp.previsa`
 * (rendimentos por conta 71/72/75/78 e gastos classe 6) e o balanço do perfil
 * — aqui só MAPEAMOS esses valores para os inputs do motor, sem inventar nada:
 *  - vendas = contas 711+712; prestações (72) vão para serviços do art. 151.º
 *    ou "outros serviços" consoante a atividade do perfil;
 *  - gastos = classe 6 SÓ rubricas de caixa dedutíveis (CMV/CMC/62/63/68/69 —
 *    excluímos 64-67, não-cash, para a disponibilidade não sair distorcida);
 *  - tributações autónomas = motor do Previsão (calculate().taTotal), testado;
 *  - total do balanço = soma do ativo (mesma fórmula do Diagnóstico).
 * Valores guardados pelo utilizador (enq2026) têm SEMPRE precedência.
 */
import type { ClientProfile } from '../ClientProfile';
import type { EmpresaRecord } from './empresas';
import { defaultPreviSaState, type PreviSaState } from '../previSaState';
import { calculate } from './previsaCalc';
import { sugerirAtividadeDeCae } from './caeAtividade';
import type { InputEnq2026 } from './enquadramento2026';

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const r2 = (v: number) => Math.round(v * 100) / 100;

export interface SaftSeedResult {
  seed: Partial<InputEnq2026>;
  /** O que foi pré-preenchido (mostrado ao utilizador como proveniência). */
  preenchidos: string[];
}

export function seedEnqFromSaft(emp: EmpresaRecord | null | undefined, profile: ClientProfile | undefined): SaftSeedResult {
  const seed: Partial<InputEnq2026> = {};
  const preenchidos: string[] = [];
  if (!emp) return { seed, preenchidos };

  const pv = (emp.previsa ?? {}) as Partial<PreviSaState>;

  // ── Rendimentos por natureza ──
  const vendas = r2(n(pv.rai_711) + n(pv.rai_712));
  const prest72 = r2(n(pv.rai_72));
  // Subsídios e outros: 74 + 75 + 76 + 77 + 79 → subsídios à exploração;
  // 78 → outros rendimentos (coeficiente próprio). Nada se perde do SAF-T.
  const subsidiosExploracao = r2(n(pv.rai_74) + n(pv.rai_75) + n(pv.rai_76) + n(pv.rai_77) + n(pv.rai_79));
  const restantes = r2(n(pv.rai_78));
  // Art. 151.º só com evidência explícita: categoria do perfil OU sugestão do
  // CAE (códigos de 4 dígitos). O legacy 'servicos' (omissão antiga) NÃO chega
  // — era isso que classificava construção/indústria como profissionais 0,75.
  const sugestaoCae = sugerirAtividadeDeCae(profile?.cae);
  const servProf151 = profile?.atividadePrincipal === 'servicos_listados'
    || sugestaoCae?.atividade === 'servicos_listados';
  // Construção (CAE divisões 41–43): autoliquidação de IVA nas subempreitadas.
  const caeDigits = (profile?.cae ?? '').replace(/\D/g, '');
  const caeDiv = caeDigits.length >= 2 ? parseInt(caeDigits.slice(0, 2), 10) : 0;
  if (caeDiv >= 41 && caeDiv <= 43) {
    seed.autoliquidacaoIVA = true;
    preenchidos.push('autoliquidação de IVA na construção (CAE da ficha)');
  }
  // Agricultura/silvicultura/pesca (CAE divisões 01–03): produtor agrícola
  // para o regime forfetário (arts. 59.º-A/B) — a base da compensação fica
  // para o utilizador indicar (só contam vendas a SP fora do regime).
  if (caeDiv >= 1 && caeDiv <= 3) {
    seed.atividadeAgricola = true;
    preenchidos.push('produtor agrícola (CAE da ficha) — regime forfetário disponível');
  }
  // Ano de atividade derivado da data de início da ficha (nunca fixo no 1.º ano).
  if (profile?.inicioAtividade && profile.inicioAtividade > 0) {
    const ano = Math.min(3, Math.max(1, new Date().getFullYear() - profile.inicioAtividade + 1)) as 1 | 2 | 3;
    seed.anoAtividade = ano;
    preenchidos.push(`ano de atividade: ${ano}.º ano (data de início da ficha)`);
  }
  if (vendas || prest72 || subsidiosExploracao || restantes) {
    seed.rend = {
      vendas,
      servicosProf: servProf151 ? prest72 : 0,
      outrosServicos: servProf151 ? 0 : prest72,
      subsidiosExploracao,
      restantes,
    };
    if (vendas) preenchidos.push('vendas (contas 711/712)');
    if (prest72) preenchidos.push(`prestações de serviços (72) → ${servProf151 ? 'art. 151.º (atividade/CAE da ficha)' : 'outros serviços'}`);
    if (restantes || subsidiosExploracao) preenchidos.push('subsídios e outros rendimentos (74–79)');
    if (!vendas && !prest72 && (subsidiosExploracao || restantes)) {
      preenchidos.push('⚠ classificação suspeita: rendimentos só em 74–79, sem vendas (711/712) nem prestações (72) — rever o mapeamento do SAF-T');
    }
    // O SAF-T é do exercício do ficheiro — serve de base às validações de
    // elegibilidade como ano anterior; se o ficheiro for do ano corrente, a
    // proveniência avisa para corrigir.
    seed.faturacaoAnoAnterior = r2(vendas + prest72 + subsidiosExploracao + restantes);
    preenchidos.push('faturação do exercício do SAF-T (usada como ano anterior — corrige se o ficheiro for do ano corrente)');
  }

  // ── Gastos: rubricas de caixa dedutíveis (sem 64-67, não-cash) ──
  const gastos = r2(n(pv.rai_cmv) + n(pv.rai_cmc) + n(pv.rai_62) + n(pv.rai_63) + n(pv.rai_68) + n(pv.rai_69));
  if (gastos) {
    seed.gastosReais = gastos;
    preenchidos.push('gastos reais (CMV/CMC + FSE 62 + pessoal 63 + outros 68/69; sem depreciações/provisões)');
  }

  // ── Tributações autónomas: motor do Previsão (sem duplicar fórmulas) ──
  // Viaturas: o parser guarda em profile.veiculos (não em previsa.viaturas).
  const viaturasSaft = (profile as unknown as { veiculos?: unknown[] } | undefined)?.veiculos ?? [];
  if (n(pv.ta_representacao) || n(pv.ta_ajadasCusto) || n(pv.ta_despNaoDocPrincipal) || (pv.viaturas?.length ?? 0) > 0 || viaturasSaft.length > 0) {
    const ta = calculate({ ...defaultPreviSaState(), ...pv }).taTotal;
    if (ta > 0) {
      seed.taManual = r2(ta);
      preenchidos.push('tributações autónomas (motor do Previsão sobre o SAF-T)');
    }
  }

  // ── Total do balanço: soma do ativo (mesma fórmula do Diagnóstico) ──
  const k = (profile?.contabilidade ?? {}) as Partial<ClientProfile['contabilidade']>;
  const ativoTotal = r2(
    n(k.inventarios) + n(k.clientes) + n(k.estadoOutrosAtivo) + n(k.outrosAtivosCorrentes) + n(k.caixaDepositos)
    + n(k.ativoFixoTangivel) + n(k.ativoIntangivel) + n(k.investimentosFinanceiros),
  );
  if (ativoTotal) {
    seed.totalBalanco = ativoTotal;
    preenchidos.push('total do balanço (ativo do SAF-T/perfil)');
  }

  return { seed, preenchidos };
}
