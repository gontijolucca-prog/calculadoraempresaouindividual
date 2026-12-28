/**
 * Dados reais de fecho de contas — agregação pura, sem inventar nada.
 *
 * Só entram valores que existem: previsão IRC guardada da empresa (motor
 * `previsaCalc`), obrigações do gabinete, tarefas e simulações guardadas.
 * Campo sem origem fica `undefined` e a UI mostra "sem dados".
 */
import { calculate, impostoEstimado } from '../previsaCalc';
import { defaultPreviSaState, type PreviSaState } from '../../previSaState';

export interface FechoObrigacaoResumo {
  tipo: string;
  total: number;
  entregues: number;
  pendentes: number;
  atrasadas: number;
}

export interface FechoDados {
  exercicio: number;
  volumeNegociosMilhares?: number;
  raiMilhares?: number;
  resultadoLiquidoMilhares?: number;
  ircEstimadoMilhares?: number;
  taMilhares?: number;
  obrigacoes: FechoObrigacaoResumo[];
  tarefasAtrasadas?: number;
  simulacoesResumo?: { tipo: string; resumo: string }[];
  recomendacoes?: string[];
}

export interface FechoObrigacaoInput {
  tipo: string;
  estado: string;
  clienteId?: string;
  origem?: string;
  deletedAt?: number;
}

export interface FechoTarefaInput {
  estado: string;
  clienteId?: string;
  arquivada?: boolean;
  deletedAt?: number;
}

export interface FechoSimulacaoInput {
  tipo: string;
  resumo: string;
}

export interface AgregarFechoInput {
  ano: number;
  clienteId?: string;
  /** Estado da previsão IRC guardado na empresa (parcial). */
  previsa?: Partial<PreviSaState> | null;
  /** Faturação anual da ficha do gabinete (€) — só usada se não houver previsão. */
  faturacaoAnual?: number;
  obrigacoes?: FechoObrigacaoInput[];
  tarefas?: FechoTarefaInput[];
  simulacoes?: FechoSimulacaoInput[];
}

const TIPO_LABEL: Record<string, string> = {
  iva: 'IVA',
  ppc: 'Pagamentos por conta',
  ies: 'IES',
  modelo22: 'Modelo 22',
  ss: 'Segurança Social',
  retencao: 'Retenções',
  dossier: 'Dossiê fiscal',
  outro: 'Outros',
};

export function obrigacaoLabel(tipo: string): string {
  return TIPO_LABEL[tipo] ?? tipo;
}

function milhares(v: number): number {
  return Math.round(v / 1000);
}

function numeroFinito(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A previsão guardada tem dados suficientes para calcular? */
export function previsaUtil(previsa?: Partial<PreviSaState> | null): boolean {
  if (!previsa || typeof previsa !== 'object') return false;
  const keys: (keyof PreviSaState)[] = [
    'volumeNegocios', 'c701_rai', 'useRaiCalc', 'rai_711', 'rai_712', 'rai_72', 'rai_cmv', 'rai_62', 'rai_63',
  ];
  return keys.some((k) => {
    const v = previsa[k];
    return typeof v === 'number' && Number.isFinite(v) && (v !== 0 || k === 'useRaiCalc') ;
  });
}

export function agregarFecho(input: AgregarFechoInput): FechoDados {
  const { ano } = input;
  const out: FechoDados = { exercicio: ano, obrigacoes: [] };

  // ── Números do exercício (previsão IRC guardada) ──────────────────────────
  if (previsaUtil(input.previsa)) {
    const state: PreviSaState = { ...defaultPreviSaState(), ...(input.previsa as Partial<PreviSaState>) };
    let calc: ReturnType<typeof calculate> | null = null;
    try { calc = calculate(state); } catch { calc = null; }
    if (calc) {
      const volume = state.volumeNegocios > 0 ? state.volumeNegocios : calc.totalRendimentos;
      const rai = calc.effectiveRai;
      const irc = numeroFinito(calc.c358) ?? numeroFinito(impostoEstimado(state));
      const ta = numeroFinito(calc.taTotal);
      if (Number.isFinite(volume) && volume > 0) out.volumeNegociosMilhares = milhares(volume);
      if (Number.isFinite(rai)) out.raiMilhares = milhares(rai);
      if (irc !== null) out.ircEstimadoMilhares = milhares(irc);
      if (ta !== null) out.taMilhares = milhares(ta);
      const resultado = rai - (irc ?? 0) - (ta ?? 0);
      if (Number.isFinite(resultado)) out.resultadoLiquidoMilhares = milhares(resultado);
    }
  } else if (typeof input.faturacaoAnual === 'number' && Number.isFinite(input.faturacaoAnual) && input.faturacaoAnual > 0) {
    out.volumeNegociosMilhares = milhares(input.faturacaoAnual);
  }

  // ── Obrigações do cliente (agrupadas por tipo) ────────────────────────────
  const porTipo = new Map<string, FechoObrigacaoResumo>();
  const clienteId = input.clienteId;
  for (const o of input.obrigacoes ?? []) {
    if (o.deletedAt) continue;
    if (clienteId && o.clienteId && o.clienteId !== clienteId) continue;
    if (clienteId && !o.clienteId) continue;
    if (o.estado === 'nao_aplica' || o.estado === 'dispensada') continue;
    const r = porTipo.get(o.tipo) ?? { tipo: o.tipo, total: 0, entregues: 0, pendentes: 0, atrasadas: 0 };
    r.total += 1;
    if (o.estado === 'entregue') r.entregues += 1;
    else if (o.estado === 'atrasada') r.atrasadas += 1;
    else if (o.estado === 'pendente') r.pendentes += 1;
    porTipo.set(o.tipo, r);
  }
  out.obrigacoes = [...porTipo.values()].sort((a, b) => b.total - a.total);

  // ── Tarefas em atraso ─────────────────────────────────────────────────────
  if (input.tarefas) {
    let atrasadas = 0;
    for (const t of input.tarefas) {
      if (t.deletedAt || t.arquivada) continue;
      if (clienteId && t.clienteId && t.clienteId !== clienteId) continue;
      if (clienteId && !t.clienteId) continue;
      if (t.estado === 'atrasada') atrasadas += 1;
    }
    out.tarefasAtrasadas = atrasadas;
  }

  // ── Simulações guardadas (resumo curto, sem dados pessoais) ───────────────
  const sims = (input.simulacoes ?? [])
    .filter((s) => typeof s?.resumo === 'string' && s.resumo.trim())
    .slice(0, 6)
    .map((s) => ({ tipo: String(s.tipo || 'simulacao').slice(0, 40), resumo: s.resumo.trim().slice(0, 140) }));
  if (sims.length) out.simulacoesResumo = sims;

  // ── Recomendações derivadas apenas dos dados reais ────────────────────────
  const rec: string[] = [];
  const atrasadas = out.obrigacoes.filter((o) => o.atrasadas > 0);
  if (atrasadas.length) {
    rec.push(`Regularizar as obrigações em atraso: ${atrasadas.map((o) => obrigacaoLabel(o.tipo)).join(', ')}.`);
  }
  const pendentes = out.obrigacoes.filter((o) => o.pendentes > 0);
  if (pendentes.length) {
    rec.push(`Concluir as obrigações pendentes: ${pendentes.map((o) => obrigacaoLabel(o.tipo)).join(', ')}.`);
  }
  if ((out.tarefasAtrasadas ?? 0) > 0) rec.push('Fechar as tarefas em atraso da equipa antes do próximo fecho.');
  if (typeof out.resultadoLiquidoMilhares === 'number' && out.resultadoLiquidoMilhares < 0) {
    rec.push('Rever o plano de recuperação do resultado negativo com o cliente.');
  }
  if (typeof out.ircEstimadoMilhares === 'number' && out.ircEstimadoMilhares > 0) {
    rec.push('Confirmar a estimativa de IRC antes da entrega do Modelo 22.');
  }
  if (rec.length) out.recomendacoes = rec;

  return out;
}

/** Há dados reais suficientes para gerar um fecho de contas? */
export function temDadosFecho(f: FechoDados | null | undefined): boolean {
  if (!f) return false;
  const numeros = [f.volumeNegociosMilhares, f.raiMilhares, f.resultadoLiquidoMilhares, f.ircEstimadoMilhares, f.taMilhares]
    .some((v) => typeof v === 'number' && Number.isFinite(v));
  return numeros || f.obrigacoes.length > 0 || typeof f.tarefasAtrasadas === 'number' || (f.simulacoesResumo?.length ?? 0) > 0;
}

/** Etiquetas do que falta no fecho, para mostrar no passo 3 do wizard. */
export function faltasFecho(f: FechoDados): string[] {
  const faltas: string[] = [];
  if (typeof f.volumeNegociosMilhares !== 'number') faltas.push('Volume de negócios (previsão IRC ou faturação da ficha)');
  if (typeof f.raiMilhares !== 'number') faltas.push('RAI / resultado do exercício (previsão IRC)');
  if (!f.obrigacoes.length) faltas.push('Obrigações fiscais do cliente');
  if (typeof f.tarefasAtrasadas !== 'number') faltas.push('Tarefas do gabinete');
  if (!f.simulacoesResumo?.length) faltas.push('Simulações guardadas (opcional)');
  return faltas;
}
