/**
 * Contexto mínimo seguro enviado à IA (`/api/proposta-ia`).
 *
 * Regras (defesa em profundidade — o servidor volta a validar):
 * - NUNCA entram NIF/NIPC, IBAN, email, telefone, morada/CP, nomes de pessoas,
 *   XML SAF-T, lançamentos, credenciais nem dados de outros clientes.
 * - Valores em € arredondados a milhares; o nome comercial do cliente pode ser
 *   omitido pela UI (o renderer repõe sempre o nome real).
 * - O preço (totais) vai como texto já calculado por `pricingFor()`: o modelo
 *   só copia; no cliente o card de preço é sempre reinjetado.
 * - JSON serializado ≤ 6.000 caracteres.
 */
import type { OfficeSettings } from '../officeSettings';
import type { HonorariosConfig } from '../honorarios';
import { pricingFor, type DeckCliente } from './build';
import type { BriefingCliente } from './tailoring';
import type { Finalidade } from './finalidades';
import type { FechoDados } from './fecho';

export const CONTEXTO_MAX_CHARS = 6000;
export const CONTEXTO_MAX_SERVICOS = 8;
export const CONTEXTO_MAX_SIMS = 6;
export const CONTEXTO_MAX_RECOMENDACOES = 8;

export const CHAVES_PROIBIDAS = [
  'nif', 'nipc', 'iban', 'email', 'telefone', 'telemovel', 'morada',
  'codigopostal', 'saftxml', 'password', 'token', 'owneruid', 'uid',
] as const;

export interface PropostaContexto {
  finalidade: Finalidade;
  escritorio: {
    nome: string;
    tipo: 'individual' | 'sociedade';
    historia?: string;
    anoFundacao?: number;
    localidade?: string;
    website?: string;
    cedulaProfissional?: string;
    numeroInscricaoOCC?: string;
    corPrimaria?: string;
  };
  cliente?: {
    ref: string;
    nome?: string;
    setor?: string;
    cae?: string;
    tipoEntidade?: string;
    regimeIva?: string;
    regimeContabilidade?: string;
    regimeIrc?: string;
    territorio?: string;
    municipio?: string;
    anoInicio?: number;
    faturacaoAnualMilhares?: number;
    nrTrabalhadores?: number;
    avencaMensal?: number;
    avencaPeriodicidade?: string;
    estado?: 'ativo' | 'arquivado';
    briefing?: { setor?: string; dimensao?: string; faturacao?: string; objetivo?: string };
  };
  fecho?: {
    exercicio: number;
    volumeNegociosMilhares?: number;
    raiMilhares?: number;
    resultadoLiquidoMilhares?: number;
    ircEstimadoMilhares?: number;
    taMilhares?: number;
    obrigacoes: { tipo: string; total: number; entregues: number; pendentes: number; atrasadas: number }[];
    tarefasAtrasadas?: number;
    simulacoesResumo?: { tipo: string; resumo: string }[];
    recomendacoes?: string[];
  };
  servicos: { nome: string; descricao?: string; precoMensal: number }[];
  totais?: { mesSemIva: string; linhas: { label: string; value: string }[] };
  limites: { maxChars: number; maxCards: number };
}

/** Dados extra do gabinete que podem enriquecer o contexto (sem PII). */
export interface ContextoClienteExtra {
  setor?: string;
  cae?: string;
  regimeIva?: string;
  regimeIrc?: string;
  territorio?: string;
  municipio?: string;
  anoInicio?: number;
  nrTrabalhadores?: number;
  avencaMensal?: number;
  avencaPeriodicidade?: string;
  estado?: 'ativo' | 'arquivado';
  faturacaoAnual?: number;
}

export interface BuildContextoInput {
  finalidade: Finalidade;
  office: OfficeSettings;
  honorarios: HonorariosConfig;
  cliente?: DeckCliente | null;
  clienteExtra?: ContextoClienteExtra | null;
  briefing?: BriefingCliente | null;
  fecho?: FechoDados | null;
  servicosIds?: string[];
  /** false = não enviar o nome comercial do cliente (pseudónimo "Cliente A"). */
  incluirNomeCliente?: boolean;
  /**
   * true = modo privacidade: além do nome, omite CAE, município, território,
   * faturação anual (da ficha e do briefing) — usado pelo editor de propostas
   * para que nenhum dado identificativo do cliente saia para modelos externos.
   */
  omitirIdentificacaoCliente?: boolean;
}

const txt = (v: unknown, max = 200): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : undefined;
};

const num = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;

const milhares = (v: unknown): number | undefined => {
  const n = num(v);
  return n === undefined ? undefined : Math.round(n / 1000);
};

function compact<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    out[k] = v;
  }
  return out as T;
}

export function buildPropostaContexto(input: BuildContextoInput): PropostaContexto {
  const { finalidade, office, honorarios, cliente } = input;
  const profile = (cliente?.profile ?? {}) as Record<string, unknown>;
  const extra = input.clienteExtra ?? {};
  const omitir = input.omitirIdentificacaoCliente === true;
  const ocultarNome = omitir || input.incluirNomeCliente === false;

  const escritorio = compact({
    nome: (txt(office.nome, 120) ?? 'Escritório'),
    tipo: office.tipo === 'sociedade' ? ('sociedade' as const) : ('individual' as const),
    historia: txt(office.historia, 900),
    anoFundacao: num(office.anoFundacao),
    localidade: txt(office.localidade, 80),
    website: txt(office.website, 120),
    cedulaProfissional: txt(office.cedulaProfissional, 40),
    numeroInscricaoOCC: txt(office.numeroInscricaoOCC, 40),
    corPrimaria: txt(office.corPrimaria, 16),
  });

  let ctxCliente: PropostaContexto['cliente'];
  if (cliente || input.briefing) {
    const briefingRaw = input.briefing ?? {};
    const briefing = compact({
      setor: txt(briefingRaw.setor, 120),
      dimensao: txt(briefingRaw.dimensao, 80),
      faturacao: omitir ? undefined : txt(briefingRaw.faturacao, 80),
      objetivo: txt(briefingRaw.objetivo, 300),
    });
    ctxCliente = compact({
      ref: 'Cliente A',
      nome: ocultarNome ? undefined : txt(cliente?.nome, 120),
      setor: txt(extra.setor, 120) ?? txt(profile.atividadePrincipal, 120),
      cae: omitir ? undefined : (txt(extra.cae, 12) ?? txt(profile.cae, 12)),
      tipoEntidade: txt(profile.tipoEntidade, 24),
      regimeIva: txt(extra.regimeIva, 40),
      regimeContabilidade: txt(profile.regimeContabilidade, 40),
      regimeIrc: txt(extra.regimeIrc, 40),
      territorio: omitir ? undefined : txt(extra.territorio, 24),
      municipio: omitir ? undefined : txt(extra.municipio, 80),
      anoInicio: num(extra.anoInicio),
      faturacaoAnualMilhares: omitir
        ? undefined
        : (milhares(profile.faturaçaoAnualPrevista) ?? milhares(extra.faturacaoAnual)),
      nrTrabalhadores: num(profile.nrFuncionarios) ?? num(extra.nrTrabalhadores),
      avencaMensal: num(extra.avencaMensal),
      avencaPeriodicidade: txt(extra.avencaPeriodicidade, 20),
      estado: extra.estado,
      briefing: Object.keys(briefing).length ? briefing : undefined,
    });
  }

  let fecho: PropostaContexto['fecho'];
  if (finalidade === 'fecho_contas' && input.fecho) {
    const f = input.fecho;
    fecho = compact({
      exercicio: f.exercicio,
      volumeNegociosMilhares: f.volumeNegociosMilhares,
      raiMilhares: f.raiMilhares,
      resultadoLiquidoMilhares: f.resultadoLiquidoMilhares,
      ircEstimadoMilhares: f.ircEstimadoMilhares,
      taMilhares: f.taMilhares,
      obrigacoes: f.obrigacoes.slice(0, 12).map((o) => ({
        tipo: String(o.tipo).slice(0, 30),
        total: o.total,
        entregues: o.entregues,
        pendentes: o.pendentes,
        atrasadas: o.atrasadas,
      })),
      tarefasAtrasadas: f.tarefasAtrasadas,
      simulacoesResumo: (f.simulacoesResumo ?? []).slice(0, CONTEXTO_MAX_SIMS).map((s) => ({
        tipo: String(s.tipo).slice(0, 30),
        resumo: String(s.resumo).slice(0, 140),
      })),
      recomendacoes: (f.recomendacoes ?? []).slice(0, CONTEXTO_MAX_RECOMENDACOES).map((r) => String(r).slice(0, 200)),
    });
  }

  const servicos = honorarios.servicosExtra
    .filter((s) => s.precoMensal > 0)
    .slice(0, CONTEXTO_MAX_SERVICOS)
    .map((s) => compact({
      nome: String(s.nome || '').slice(0, 90),
      descricao: txt(s.descricao, 180),
      precoMensal: Math.round(s.precoMensal),
    }))
    .filter((s) => s.nome);

  const pricing = pricingFor({ office, honorarios, cliente: cliente ?? null, servicosIds: input.servicosIds });

  const base: PropostaContexto = {
    finalidade,
    escritorio,
    ...(ctxCliente ? { cliente: ctxCliente } : {}),
    ...(fecho ? { fecho } : {}),
    servicos,
    totais: {
      mesSemIva: pricing.subtitle,
      linhas: pricing.items.slice(0, 10).map((l) => ({ label: l.label, value: l.value })),
    },
    limites: { maxChars: CONTEXTO_MAX_CHARS, maxCards: 8 },
  };

  return limitarContexto(base);
}

/**
 * Contexto usado pelo editor de propostas (`PropostaEditor`): é o ÚNICO ponto
 * de entrada para a IA a partir da UI e força o modo privacidade — nome do
 * cliente, CAE, município, território e faturação nunca saem para o modelo.
 * O renderer repõe sempre o nome real do cliente a partir do deck local.
 */
export function buildContextoEditorProposta(
  input: Omit<BuildContextoInput, 'incluirNomeCliente' | 'omitirIdentificacaoCliente'>,
): PropostaContexto {
  return buildPropostaContexto({ ...input, incluirNomeCliente: false, omitirIdentificacaoCliente: true });
}

/**
 * Garante JSON ≤ 6.000 chars cortando primeiro o que é acessório (história,
 * simulações, recomendações, descrições de serviços) — nunca os totais.
 */
export function limitarContexto(ctx: PropostaContexto): PropostaContexto {
  const copy: PropostaContexto = JSON.parse(JSON.stringify(ctx)) as PropostaContexto;
  const size = () => JSON.stringify(copy).length;
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.escritorio.historia) {
    copy.escritorio.historia = copy.escritorio.historia.slice(0, 400);
  }
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.fecho?.simulacoesResumo) {
    copy.fecho.simulacoesResumo = copy.fecho.simulacoesResumo.slice(0, 3).map((s) => ({ ...s, resumo: s.resumo.slice(0, 80) }));
  }
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.fecho?.recomendacoes) copy.fecho.recomendacoes = copy.fecho.recomendacoes.slice(0, 4).map((r) => r.slice(0, 120));
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  copy.escritorio.historia = undefined;
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  copy.servicos = copy.servicos.map((s) => ({ ...s, descricao: s.descricao ? s.descricao.slice(0, 60) : undefined }));
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.fecho) {
    delete copy.fecho.simulacoesResumo;
    delete copy.fecho.recomendacoes;
  }
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.cliente?.briefing) {
    for (const k of ['objetivo', 'faturacao', 'dimensao', 'setor'] as const) {
      const v = copy.cliente.briefing[k];
      if (v) copy.cliente.briefing[k] = v.slice(0, 80);
    }
  }
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  // Último recurso: reduz serviços e linhas de preço mantendo o total mensal.
  copy.servicos = copy.servicos.slice(0, 4);
  if (size() <= CONTEXTO_MAX_CHARS) return copy;
  if (copy.totais) copy.totais.linhas = copy.totais.linhas.slice(0, 6);
  return copy;
}

/** Nome de chave proibido em qualquer nível do objeto? */
export function contemChaveProibida(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(contemChaveProibida);
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const lower = k.toLowerCase();
    if ((CHAVES_PROIBIDAS as readonly string[]).some((p) => lower === p || lower.endsWith(p))) return true;
    if (lower.includes('saft')) return true;
    if (contemChaveProibida(v)) return true;
  }
  return false;
}

/** JSON do contexto, sempre ≤ 6.000 caracteres. */
export function contextoJson(ctx: PropostaContexto): string {
  return JSON.stringify(limitarContexto(ctx));
}

/** Resumo legível para o passo 3 do wizard (o que vai ser usado). */
export function resumoContexto(ctx: PropostaContexto): { label: string; value: string }[] {
  const linhas: { label: string; value: string }[] = [];
  linhas.push({ label: 'Escritório', value: ctx.escritorio.nome });
  if (ctx.cliente) {
    linhas.push({ label: 'Cliente', value: ctx.cliente.nome || 'Cliente A (sem nome)' });
    const setor = ctx.cliente.setor || ctx.cliente.briefing?.setor;
    if (setor) linhas.push({ label: 'Setor', value: setor });
    const fat = ctx.cliente.faturacaoAnualMilhares;
    if (fat !== undefined) linhas.push({ label: 'Faturação', value: `≈ ${fat.toLocaleString('pt-PT')} mil €/ano` });
    const trab = ctx.cliente.nrTrabalhadores;
    if (trab !== undefined) linhas.push({ label: 'Trabalhadores', value: String(trab) });
    if (ctx.cliente.briefing?.objetivo) linhas.push({ label: 'Objetivo', value: ctx.cliente.briefing.objetivo });
  } else {
    linhas.push({ label: 'Cliente', value: 'Sem cliente — versão geral do escritório' });
  }
  if (ctx.fecho) {
    linhas.push({ label: 'Exercício do fecho', value: String(ctx.fecho.exercicio) });
    linhas.push({ label: 'Obrigações consideradas', value: String(ctx.fecho.obrigacoes.reduce((n, o) => n + o.total, 0)) });
  }
  linhas.push({ label: 'Serviços no catálogo', value: String(ctx.servicos.length) });
  if (ctx.totais) linhas.push({ label: 'Preço mensal', value: ctx.totais.mesSemIva });
  return linhas;
}
