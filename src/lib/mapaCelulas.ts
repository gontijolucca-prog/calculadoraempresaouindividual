/**
 * Identidade de célula nos mapas (Quadro Resumo, Mapa RH, Mapa Controlo).
 *
 * Antes, uma célula era "qualquer obrigação cujo `tipo` esteja nos tipos do
 * pilar". Vários pilares partilham os mesmos tipos (Salários e Pagamentos usam
 * ss+retencao), por isso marcar uma célula acendia várias e a escolha entre
 * elas era arbitrária. Agora cada obrigação sabe a que célula pertence
 * (`catalogoId` no Quadro; `mapa` + `pilarId` nos mapas) e o legado é
 * atribuído a um único pilar de forma determinística.
 */
import type { Obrigacao, ObrigacaoEstado, ObrigacaoTipo } from './gabinete';

export type MapaCelula = 'quadro' | 'controlo' | 'rh';
export type CelulaStatus = 'concluido' | 'nao_aplica' | 'sem_dados';

export interface CellKey {
  clienteId: string;
  mapa: MapaCelula;
  refId: string;
  ano: number;
  mes: number;
}

export interface PilarRef {
  id: string;
  label: string;
  labelFull?: string;
  tipos: readonly ObrigacaoTipo[];
}

/** Pilar cuja obrigação é trimestral (o nome diz isso — convenção existente). */
export function ehPilarTrimestral(p: { id: string; label?: string; labelFull?: string; labelShort?: string }): boolean {
  return /trimestral/i.test(`${p.id} ${p.label ?? ''} ${p.labelFull ?? ''} ${p.labelShort ?? ''}`);
}

/** Trimestral só grava nas células de fecho (mar/jun/set/dez). */
export function mesPermitidoNaCelula(
  p: { id: string; label?: string; labelFull?: string; labelShort?: string },
  mes: number,
): boolean {
  if (!ehPilarTrimestral(p)) return true;
  return mes === 3 || mes === 6 || mes === 9 || mes === 12;
}

export function chaveCelula(k: CellKey): string {
  return `${k.clienteId}|${k.mapa}|${k.refId}|${k.ano}-${String(k.mes).padStart(2, '0')}`;
}

const mesmoPeriodo = (o: Obrigacao, ano: number, mes: number): boolean => {
  // O `periodo` (AAAA-MM) é a identidade da célula. O `vencimento` é o prazo e
  // pode cair no mês seguinte (ex.: IVA de janeiro paga-se em fevereiro) — usar
  // o vencimento fazia o clique numa célula alterar a célula seguinte.
  const mm = String(mes).padStart(2, '0');
  const periodo = String(o.periodo || '').trim();
  if (/^\d{4}-\d{2}$/.test(periodo)) return periodo === `${ano}-${mm}`;
  // IVA trimestral: a célula é o último mês do trimestre (mar/jun/set/dez),
  // não o mês do vencimento.
  const trim = /^(\d{4})-T([1-4])$/.exec(periodo);
  if (trim) return Number(trim[1]) === ano && mes === Number(trim[2]) * 3;
  const d = new Date(o.vencimento);
  return d.getFullYear() === ano && d.getMonth() + 1 === mes;
};

/** Um só pilar por obrigação legada: o que tem menos tipos (mais específico) e, em empate, o primeiro. */
export function resolverPilarLegado(
  obrigacoes: Obrigacao[],
  pilares: PilarRef[],
): Map<string, string> {
  const out = new Map<string, string>();
  for (const o of obrigacoes) {
    if (o.pilarId) continue;
    if (o.catalogoId) continue;
    let melhor: PilarRef | null = null;
    for (const p of pilares) {
      if (!p.tipos.includes(o.tipo)) continue;
      if (!melhor || p.tipos.length < melhor.tipos.length) melhor = p;
    }
    if (melhor) out.set(o.id, melhor.id);
  }
  return out;
}

/** A obrigação pertence a esta célula? */
export function correspondeCelula(
  o: Obrigacao,
  k: CellKey,
  tiposLegado: readonly ObrigacaoTipo[] = [],
  legado?: Map<string, string>,
): boolean {
  if (o.clienteId !== k.clienteId) return false;
  if (o.deletedAt) return false;
  if (!mesmoPeriodo(o, k.ano, k.mes)) return false;

  if (k.mapa === 'quadro') {
    if (o.catalogoId) return o.catalogoId === k.refId;
    if (o.mapa && o.pilarId) return false; // célula de mapa, não do quadro
    // Legado: só a linha atribuída (a mais específica) pode reclamar a obrigação.
    if (legado) return legado.get(o.id) === k.refId;
    if (tiposLegado.length === 0) return false;
    return tiposLegado.includes(o.tipo);
  }

  if (o.mapa && o.pilarId) return o.mapa === k.mapa && o.pilarId === k.refId;
  if (o.pilarId) return o.pilarId === k.refId;
  if (o.catalogoId) return false;
  if (tiposLegado.length === 0) return false;
  if (legado) return legado.get(o.id) === k.refId;
  return tiposLegado.includes(o.tipo);
}

const prioridade = (s: ObrigacaoEstado): number => (s === 'entregue' ? 0 : s === 'atrasada' || s === 'nao_aplica' ? 1 : 2);

/** Todas as obrigações que reclamam a célula (duplicados antigos incluídos). */
export function obterObrigacoesCelula(
  obrigacoes: Obrigacao[],
  k: CellKey,
  tiposLegado: readonly ObrigacaoTipo[] = [],
  legado?: Map<string, string>,
): Obrigacao[] {
  return obrigacoes
    .filter(o => correspondeCelula(o, k, tiposLegado, legado))
    // Último a gravar ganha: se dois dispositivos mexeram na mesma célula, vale
    // o `updatedAt` mais recente. O estado só desempata gravações no mesmo ms.
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || prioridade(a.estado) - prioridade(b.estado));
}

/** A obrigação efectiva da célula, com desempate estável (entregue > não-aplica/atrasada > pendente). */
export function obterObrigacaoCelula(
  obrigacoes: Obrigacao[],
  k: CellKey,
  tiposLegado: readonly ObrigacaoTipo[] = [],
  legado?: Map<string, string>,
): Obrigacao | undefined {
  return obterObrigacoesCelula(obrigacoes, k, tiposLegado, legado)[0];
}

const periodoParaAnoMes = (o: Obrigacao): { ano: number; mes: number } => {
  const periodo = String(o.periodo || '').trim();
  const m = /^(\d{4})-(\d{2})$/.exec(periodo);
  if (m) return { ano: Number(m[1]), mes: Number(m[2]) };
  const trim = /^(\d{4})-T([1-4])$/.exec(periodo);
  if (trim) return { ano: Number(trim[1]), mes: Number(trim[2]) * 3 };
  const d = new Date(o.vencimento);
  return { ano: d.getFullYear(), mes: d.getMonth() + 1 };
};

function legadoCandidatos(
  o: Obrigacao,
  refs: PilarRef[],
  legadoPorCliente?: Map<string, Map<string, string>>,
): string[] {
  if (!legadoPorCliente) return refs.filter(r => r.tipos.includes(o.tipo)).map(r => r.id);
  const refId = legadoPorCliente.get(o.clienteId)?.get(o.id);
  return refId ? [refId] : [];
}

/**
 * Índice célula → obrigação efectiva, construído 1× sobre a lista toda.
 * Substitui a procura por célula (filtrava a lista inteira em cada célula
 * da grelha). Mesma semântica de `obterObrigacaoCelula`: último `updatedAt`
 * ganha; em empate, entregue > atrasada/nao_aplica > resto.
 */
export function construirIndiceCelulas(
  obrigacoes: Obrigacao[],
  mapa: MapaCelula,
  refs: PilarRef[],
  legadoPorCliente?: Map<string, Map<string, string>>,
): Map<string, Obrigacao> {
  const refIds = new Set(refs.map(r => r.id));
  const indice = new Map<string, Obrigacao>();
  const melhorQue = (cand: Obrigacao, atual: Obrigacao): boolean =>
    (cand.updatedAt || 0) > (atual.updatedAt || 0)
    || ((cand.updatedAt || 0) === (atual.updatedAt || 0) && prioridade(cand.estado) < prioridade(atual.estado));
  for (const o of obrigacoes) {
    if (o.deletedAt || !o.clienteId) continue;
    let candidatos: string[] = [];
    if (mapa === 'quadro') {
      if (o.catalogoId) { if (refIds.has(o.catalogoId)) candidatos = [o.catalogoId]; }
      else if (!(o.mapa && o.pilarId)) candidatos = legadoCandidatos(o, refs, legadoPorCliente);
    } else if (o.mapa && o.pilarId) {
      if (o.mapa === mapa && refIds.has(o.pilarId)) candidatos = [o.pilarId];
    } else if (o.pilarId) {
      if (refIds.has(o.pilarId)) candidatos = [o.pilarId];
    } else if (!o.catalogoId) {
      candidatos = legadoCandidatos(o, refs, legadoPorCliente);
    }
    if (!candidatos.length) continue;
    const { ano, mes } = periodoParaAnoMes(o);
    for (const refId of candidatos) {
      const chave = chaveCelula({ clienteId: o.clienteId, mapa, refId, ano, mes });
      const atual = indice.get(chave);
      if (!atual || melhorQue(o, atual)) indice.set(chave, o);
    }
  }
  return indice;
}

/**
 * Pendente = ainda sem decisão → mostra neutro (—).
 * 'nao_aplica' é o ⊘ (não se aplica neste mês). Registo antigo 'atrasada'
 * (o ✕ vermelho de antes) passa a mostrar também ⊘ nos mapas.
 */
export function estadoCelula(o?: Obrigacao): CelulaStatus {
  if (!o) return 'sem_dados';
  if (o.estado === 'entregue') return 'concluido';
  if (o.estado === 'atrasada' || o.estado === 'nao_aplica') return 'nao_aplica';
  return 'sem_dados';
}

/**
 * Ciclo de 3 estados ao clicar: — → ✓ → ⊘ → — .
 * O neutro mantém o registo como 'pendente' (não apaga a obrigação).
 */
export function proximoEstado(status: CelulaStatus): ObrigacaoEstado {
  if (status === 'concluido') return 'nao_aplica';
  if (status === 'nao_aplica') return 'pendente';
  return 'entregue';
}

const tituloMap: Record<string, string> = {
  modelo44: 'Modelo 44', saft: 'Envio SAF-T', iva: 'IVA', ies: 'IES',
  modelo10: 'Modelo 10', dmr: 'DMR', ss: 'Segurança Social',
};

/**
 * Identidade da célula de uma obrigação. `null` = legado/sem identidade (nunca
 * é deduplicado, porque não sabemos a que linha pertence).
 */
export function identidadeCelula(o: Obrigacao): string | null {
  if (o.deletedAt) return null;
  if (!o.clienteId || !o.periodo) return null;
  if (o.catalogoId) return `${o.clienteId}|quadro|${o.catalogoId}|${o.periodo}`;
  if (o.mapa && o.pilarId) return `${o.clienteId}|${o.mapa}|${o.pilarId}|${o.periodo}`;
  return null;
}

/**
 * Duas gravações offline da mesma célula criam dois documentos. Na leitura fica
 * só o mais recente (último a gravar ganha); os outros não desaparecem — são
 * movidos para a Lixeira no próximo clique nessa célula.
 */
export function deduplicarCelulas(obrigacoes: Obrigacao[]): { lista: Obrigacao[]; removidos: number } {
  const vencedor = new Map<string, Obrigacao>();
  for (const o of obrigacoes) {
    const id = identidadeCelula(o);
    if (!id) continue;
    const atual = vencedor.get(id);
    if (!atual || (o.updatedAt || 0) > (atual.updatedAt || 0)) vencedor.set(id, o);
  }
  if (vencedor.size === 0) return { lista: obrigacoes, removidos: 0 };
  const manter = new Set(Array.from(vencedor.values()).map(o => o.id));
  const lista = obrigacoes.filter(o => {
    const id = identidadeCelula(o);
    return !id || manter.has(o.id);
  });
  return { lista, removidos: obrigacoes.length - lista.length };
}

export interface ClienteRef { id: string; nome: string }

/**
 * Payload da obrigação de uma célula. Preserva id/createdAt quando já existe e
 * grava sempre a identidade da célula (catalogoId ou mapa+pilarId).
 */
export function construirObrigacaoDaCelula(
  k: CellKey,
  pilar: PilarRef,
  cli: ClienteRef,
  existente?: Obrigacao,
  agora: number = Date.now(),
): Obrigacao {
  const mm = String(k.mes).padStart(2, '0');
  const trimestral = ehPilarTrimestral(pilar);
  const trimestre = Math.ceil(k.mes / 3);
  // IVA trimestral: identidade 2026-Tn e prazo no 2.º mês seguinte ao trimestre.
  const periodoCell = trimestral ? `${k.ano}-T${trimestre}` : `${k.ano}-${mm}`;
  const vencFallback = trimestral
    ? new Date(k.ano, trimestre * 3 + 1, 20).getTime()
    // Mensal: o prazo cai no mês seguinte ao período (20.º dia). Antes usava o
    // próprio mês da célula, o que marcava a obrigação como atrasada ao criar.
    : new Date(k.ano, k.mes, 20).getTime();
  // Preserva o prazo real já existente; o fallback é só para criação.
  const venc = existente?.vencimento || vencFallback;
  const label = pilar.labelFull?.trim() || pilar.label || pilar.id;
  const tituloBase = k.mapa === 'quadro' ? (tituloMap[pilar.id] || pilar.label) : label;
  const payload: Obrigacao = {
    ...(existente ?? {}),
    id: existente?.id || `obr_${Math.random().toString(36).slice(2, 9)}${agora.toString(36).slice(-4)}`,
    tipo: (pilar.tipos[0] as ObrigacaoTipo) || existente?.tipo || 'outro',
    titulo: `${tituloBase} ${mm}/${k.ano} — ${cli.nome}`,
    clienteId: cli.id,
    clienteNome: cli.nome,
    periodo: periodoCell,
    vencimento: venc,
    estado: proximoEstado(existente ? estadoCelula(existente) : 'sem_dados'),
    origem: existente?.origem ?? 'cliente',
    createdAt: existente?.createdAt || agora,
    updatedAt: agora,
  };
  if (k.mapa === 'quadro') {
    payload.catalogoId = pilar.id;
    delete payload.mapa;
    delete payload.pilarId;
  } else {
    payload.mapa = k.mapa;
    payload.pilarId = pilar.id;
  }
  return payload;
}
