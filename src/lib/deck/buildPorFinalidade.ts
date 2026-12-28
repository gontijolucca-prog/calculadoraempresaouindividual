/**
 * Construção determinística por finalidade — o fallback que nunca falha.
 *
 * - proposta: proposta comercial para cliente novo (ou geral do escritório);
 * - fecho_contas: relatório de fecho com números REAIS (bloqueia sem dados);
 * - apresentacao: apresentação institucional do escritório.
 *
 * Determinismo: os ids dos cards são fixos por finalidade/índice e as datas
 * derivam de `now` (o chamador pode fixá-lo nos testes). Preços vêm sempre de
 * `pricingFor()`.
 */
import type { OfficeSettings } from '../officeSettings';
import type { HonorariosConfig } from '../honorarios';
import { pricingFor, type DeckCliente, type DeckInput } from './build';
import type { BriefingCliente } from './tailoring';
import { obrigacaoLabel, temDadosFecho, type FechoDados } from './fecho';
import type { Finalidade } from './finalidades';
import type { DeckTemplateId } from './templates';
import { newCardId, type DeckCard, type DeckDoc, type DeckTheme } from './types';

export class FechoSemDadosError extends Error {
  constructor() {
    super('Sem dados reais suficientes para gerar o fecho de contas.');
    this.name = 'FechoSemDadosError';
  }
}

export interface BuildFinalidadeInput extends DeckInput {
  briefing?: BriefingCliente | null;
  fecho?: FechoDados | null;
  /** ms — data usada nas capas (determinístico nos testes). */
  now?: number;
}

export interface BuildPropostaInicialInput extends BuildFinalidadeInput {
  id: string;
  finalidade: Finalidade;
  template: DeckTemplateId;
  ownerUid: string;
  gabineteId: string;
  tema?: DeckTheme;
  cliente: DeckCliente | null;
}

export function dataLonga(now = Date.now()): string {
  return new Intl.DateTimeFormat('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(now));
}

function milhoesTexto(milhares: number): string {
  return `${milhares.toLocaleString('pt-PT')} mil €`;
}

function contactItems(office: OfficeSettings): { label: string; value: string }[] {
  const items: { label: string; value: string }[] = [];
  const contacto = [office.email, office.telefone].filter(Boolean).join(' · ');
  if (contacto) items.push({ label: 'Contacto', value: contacto });
  if (office.website) items.push({ label: 'Website', value: office.website });
  const sede = [office.morada, office.codigoPostal, office.localidade].filter(Boolean).join(', ');
  if (sede) items.push({ label: 'Sede', value: sede });
  if (office.cedulaProfissional) items.push({ label: 'Cédula profissional', value: office.cedulaProfissional });
  return items.length ? items : [{ label: 'Escritório', value: office.nome || 'Escritório' }];
}

function sobreTexto(office: OfficeSettings): string {
  const nome = office.nome || 'O nosso escritório';
  const historia = office.historia?.trim();
  if (historia) return historia;
  const quem = office.tipo === 'individual' ? 'contabilista certificado' : 'escritório de contabilidade certificado';
  const onde = office.localidade ? ` em ${office.localidade}` : ' em Portugal';
  return `${nome} é ${quem}${onde}.${office.anoFundacao ? ` Acompanha clientes desde ${office.anoFundacao}.` : ''}`;
}

function briefingItems(briefing?: BriefingCliente | null): { label: string; value: string }[] {
  if (!briefing) return [];
  const out: { label: string; value: string }[] = [];
  const setor = briefing.setor?.trim();
  const dimensao = briefing.dimensao?.trim();
  const faturacao = briefing.faturacao?.trim();
  const objetivo = briefing.objetivo?.trim();
  if (setor) out.push({ label: 'Setor', value: setor });
  if (dimensao) out.push({ label: 'Dimensão', value: dimensao });
  if (faturacao) out.push({ label: 'Faturação anual', value: faturacao });
  if (objetivo) out.push({ label: 'Objetivo a 12 meses', value: objetivo });
  return out;
}

export function buildCardsFinalidade(finalidade: Finalidade, input: BuildFinalidadeInput): DeckCard[] {
  const { office, honorarios, cliente, briefing, fecho } = input;
  const nome = office.nome?.trim() || 'o escritório';
  const clienteNome = cliente?.nome?.trim() || '';
  const now = input.now ?? Date.now();
  const pricing = pricingFor(input);
  const data = dataLonga(now);
  const cid = (i: number) => `c_${finalidade}_${i}`;

  if (finalidade === 'fecho_contas') {
    if (!fecho || !temDadosFecho(fecho)) throw new FechoSemDadosError();
    const ano = fecho.exercicio;
    const cards: DeckCard[] = [];

    cards.push({
      id: cid(cards.length),
      kind: 'cover',
      title: `Fecho de contas ${ano}`,
      subtitle: `${clienteNome ? `${clienteNome} · ` : ''}${nome}`,
      body: data,
    });

    // Sumário executivo — só factos que existem no fecho.
    const resumo: string[] = [];
    if (typeof fecho.volumeNegociosMilhares === 'number') resumo.push(`Volume de negócios de ${milhoesTexto(fecho.volumeNegociosMilhares)}`);
    if (typeof fecho.raiMilhares === 'number') resumo.push(`resultado antes de impostos de ${milhoesTexto(fecho.raiMilhares)}`);
    if (typeof fecho.resultadoLiquidoMilhares === 'number') resumo.push(`resultado líquido estimado de ${milhoesTexto(fecho.resultadoLiquidoMilhares)}`);
    if (typeof fecho.ircEstimadoMilhares === 'number') resumo.push(`IRC estimado de ${milhoesTexto(fecho.ircEstimadoMilhares)}`);
    const totalObr = fecho.obrigacoes.reduce((n, o) => n + o.total, 0);
    const entregues = fecho.obrigacoes.reduce((n, o) => n + o.entregues, 0);
    const atrasadas = fecho.obrigacoes.reduce((n, o) => n + o.atrasadas, 0);
    const partesResumo = [...resumo];
    if (totalObr > 0) partesResumo.push(`${entregues} de ${totalObr} obrigações entregues${atrasadas > 0 ? ` e ${atrasadas} em atraso` : ''}`);
    if ((fecho.tarefasAtrasadas ?? 0) > 0) partesResumo.push(`${fecho.tarefasAtrasadas} tarefa(s) em atraso`);
    const resumoBody = partesResumo.length
      ? `No exercício ${ano}, ${partesResumo.join('; ')}.`
      : `Fecho do exercício ${ano} de ${clienteNome || 'cliente'}.`;
    cards.push({
      id: cid(cards.length),
      kind: 'section',
      title: 'Sumário executivo',
      subtitle: `Exercício ${ano}`,
      body: resumoBody,
    });

    const kpis: { label: string; value: string; note?: string }[] = [];
    if (typeof fecho.volumeNegociosMilhares === 'number') kpis.push({ label: 'Volume de negócios', value: milhoesTexto(fecho.volumeNegociosMilhares) });
    if (typeof fecho.raiMilhares === 'number') kpis.push({ label: 'Resultado antes de impostos', value: milhoesTexto(fecho.raiMilhares) });
    if (typeof fecho.resultadoLiquidoMilhares === 'number') kpis.push({ label: 'Resultado líquido estimado', value: milhoesTexto(fecho.resultadoLiquidoMilhares) });
    if (typeof fecho.ircEstimadoMilhares === 'number') {
      kpis.push({
        label: 'IRC estimado',
        value: milhoesTexto(fecho.ircEstimadoMilhares),
        ...(typeof fecho.taMilhares === 'number' ? { note: `TA ${milhoesTexto(fecho.taMilhares)}` } : {}),
      });
    } else if (typeof fecho.taMilhares === 'number') {
      kpis.push({ label: 'Tributações autónomas', value: milhoesTexto(fecho.taMilhares) });
    }
    if (kpis.length) {
      cards.push({ id: cid(cards.length), kind: 'stats', title: 'Resultados do exercício', items: kpis.slice(0, 4) });
    }

    if (fecho.obrigacoes.length) {
      cards.push({
        id: cid(cards.length),
        kind: 'bullets',
        title: 'Obrigações fiscais',
        subtitle: `Situação no fecho de ${ano}`,
        items: fecho.obrigacoes.slice(0, 8).map((o) => ({
          label: obrigacaoLabel(o.tipo),
          value: `${o.entregues}/${o.total} entregues`,
          note: [
            o.pendentes > 0 ? `${o.pendentes} pendente(s)` : '',
            o.atrasadas > 0 ? `${o.atrasadas} em atraso` : '',
          ].filter(Boolean).join(' · ') || 'Sem pendências',
        })),
      });
    }

    if (fecho.recomendacoes?.length) {
      cards.push({
        id: cid(cards.length),
        kind: 'bullets',
        title: 'Recomendações e próximos passos',
        items: fecho.recomendacoes.slice(0, 6).map((r, i) => ({ label: `${String(i + 1).padStart(2, '0')}. ${r}` })),
      });
    }

    cards.push({
      id: cid(cards.length),
      kind: 'contact',
      title: 'Próximo passo',
      subtitle: `Vamos rever o fecho de ${ano} e combinar o que fazer a seguir.`,
      items: contactItems(office),
    });
    return cards;
  }

  if (finalidade === 'apresentacao') {
    const servicos = honorarios.servicosExtra.filter((s) => s.precoMensal > 0).slice(0, 6);
    const ambito = servicos.length
      ? servicos.map((s) => ({ label: s.nome, ...(s.descricao ? { note: s.descricao } : {}) }))
      : pricing.items.map((i) => ({ label: i.label, value: i.value }));
    const local = [office.anoFundacao ? `Desde ${office.anoFundacao}` : '', office.localidade].filter(Boolean).join(' · ');
    return [
      {
        id: cid(0),
        kind: 'cover',
        title: 'Apresentação do escritório',
        subtitle: nome,
        body: local || data,
      },
      {
        id: cid(1),
        kind: 'section',
        title: 'Quem somos',
        subtitle: office.tipo === 'sociedade' ? 'Sociedade de contabilidade' : 'Contabilista certificado',
        body: sobreTexto(office),
      },
      {
        id: cid(2),
        kind: 'bullets',
        title: 'O que fazemos',
        subtitle: 'Serviços de contabilidade e apoio ao negócio',
        items: ambito,
      },
      {
        id: cid(3),
        kind: 'timeline',
        title: 'Como trabalhamos',
        items: [
          { label: '01', value: 'Primeiro contacto', note: 'Conversa inicial para conhecer o negócio e as necessidades.' },
          { label: '02', value: 'Diagnóstico', note: 'Análise da situação fiscal e contabilística.' },
          { label: '03', value: 'Proposta ajustada', note: 'Âmbito, prazos e investimento definidos por escrito.' },
        ],
      },
      {
        id: cid(4),
        kind: 'pricing',
        title: 'Investimento',
        subtitle: pricing.subtitle,
        items: pricing.items,
      },
      {
        id: cid(5),
        kind: 'contact',
        title: 'Próximo passo',
        subtitle: 'Falamos sobre o que o seu negócio precisa.',
        items: contactItems(office),
      },
    ];
  }

  // ── proposta ────────────────────────────────────────────────────────────────
  const bItems = briefingItems(briefing);
  const cards: DeckCard[] = [
    {
      id: cid(0),
      kind: 'cover',
      title: 'Proposta de Serviços de Contabilidade',
      subtitle: `${nome}${clienteNome ? ` · ${clienteNome}` : ''}`,
      body: data,
    },
  ];
  if (bItems.length) {
    cards.push({
      id: cid(cards.length),
      kind: 'bullets',
      title: 'Diagnóstico',
      subtitle: clienteNome ? `O ponto de partida — ${clienteNome}` : 'O ponto de partida',
      items: bItems,
    });
  }
  cards.push({
    id: cid(cards.length),
    kind: 'section',
    title: 'Sobre nós',
    subtitle: office.localidade ? `Escritório em ${office.localidade}` : 'Quem somos',
    body: sobreTexto(office),
  });
  cards.push({
    id: cid(cards.length),
    kind: 'bullets',
    title: 'Âmbito da proposta',
    subtitle: 'Serviços incluídos e valores mensais',
    items: pricing.items.slice(0, 8).map((i) => ({ label: i.label, value: i.value })),
  });
  cards.push({
    id: cid(cards.length),
    kind: 'pricing',
    title: 'Investimento',
    subtitle: pricing.subtitle,
    items: pricing.items,
  });
  cards.push({
    id: cid(cards.length),
    kind: 'timeline',
    title: 'Arranque',
    subtitle: 'Primeiros passos',
    items: [
      { label: '01', value: 'Validação da proposta', note: 'Esclarecemos dúvidas e ajustamos o âmbito.' },
      { label: '02', value: 'Reunião de arranque', note: 'Recolha de acessos, documentos e calendário de obrigações.' },
      { label: '03', value: 'Início do acompanhamento', note: 'Contabilidade e obrigações em curso.' },
    ],
  });
  cards.push({
    id: cid(cards.length),
    kind: 'contact',
    title: 'Próximo passo',
    subtitle: `Responda a esta proposta${clienteNome ? ` e damos início ao acompanhamento de ${clienteNome}` : ''}.`,
    items: contactItems(office),
  });
  return cards;
}

export function buildPropostaInicial(input: BuildPropostaInicialInput): DeckDoc {
  const now = input.now ?? Date.now();
  const cards = buildCardsFinalidade(input.finalidade, { ...input, now });
  const clienteNome = input.cliente?.nome?.trim() || undefined;
  const titulo = input.finalidade === 'fecho_contas'
    ? `Fecho de contas ${input.fecho?.exercicio ?? new Date(now).getFullYear()}${clienteNome ? ` — ${clienteNome}` : ''}`
    : input.finalidade === 'apresentacao'
      ? `Apresentação — ${input.office.nome || 'Escritório'}`
      : clienteNome
        ? `Proposta — ${clienteNome}`
        : 'Proposta de Serviços';
  return {
    v: 1,
    id: input.id,
    titulo,
    clienteId: input.cliente?.id ?? null,
    ...(clienteNome ? { clienteNome } : {}),
    tema: input.tema ?? 'claro',
    template: input.template,
    finalidade: input.finalidade,
    cards,
    ownerUid: input.ownerUid,
    gabineteId: input.gabineteId,
    createdAt: now,
    updatedAt: now,
    ...(input.briefing && Object.values(input.briefing).some((v) => typeof v === 'string' && v.trim())
      ? {
          respostas: {
            ...(input.briefing.setor?.trim() ? { setor: input.briefing.setor.trim() } : {}),
            ...(input.briefing.dimensao?.trim() ? { dimensao: input.briefing.dimensao.trim() } : {}),
            ...(input.briefing.faturacao?.trim() ? { faturacao: input.briefing.faturacao.trim() } : {}),
            ...(input.briefing.objetivo?.trim() ? { objetivo: input.briefing.objetivo.trim() } : {}),
          },
        }
      : {}),
  };
}

export function newDeckId(): string {
  return newCardId().replace(/^c_/, 'd_');
}
