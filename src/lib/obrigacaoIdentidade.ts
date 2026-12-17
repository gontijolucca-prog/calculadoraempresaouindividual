/**
 * Identidade única de uma obrigação real.
 *
 * A mesma obrigação (ex.: IVA de janeiro de uma empresa) existe hoje em vários
 * registos separados:
 *  - a obrigação automática (`gerarObrigacoesParaCliente`), com `tipo`;
 *  - a célula do mapa (Quadro/Mapa RH/Mapa Controlo), com `catalogoId`/`pilarId`;
 *  - a tarefa espelho (`origem: 'obrigacao_auto'`).
 *
 * Marcar ✓ num sítio não fechava os outros, por isso a campainha continuava a
 * avisar de uma obrigação já feita. Aqui a identidade é calculada de forma
 * determinística e a partir dela se propagam os estados.
 *
 * Regras:
 *  - `catalogoId`/`pilarId` mandam sobre `tipo` (Salários e DMR partilham tipos;
 *    agrupar por tipo fecharia a DMR ao marcar Salários).
 *  - Aliases conhecidos: `modelo22` ≡ `modelo44`, `dossier` ≡ `saft`.
 *  - O período é `AAAA-MM`, `AAAA-Tn` ou `AAAA`; sem período, deriva-se do
 *    vencimento (nunca do dia, para não partir entre meses).
 */
import type { Obrigacao, ObrigacaoEstado, Tarefa } from './gabinete';
import { ehPilarTrimestral } from './mapaCelulas';

/** Aliases entre nomes usados pela geração automática e pelos catálogos. */
const ALIAS: Record<string, string> = {
  modelo22: 'modelo44',
  modelo44: 'modelo44',
  dossier: 'saft',
  saft: 'saft',
};

/** Período canónico da obrigação. */
export function periodoDaObrigacao(o: Pick<Obrigacao, 'periodo' | 'vencimento'>): string {
  const p = String(o.periodo || '').trim();
  if (/^\d{4}-\d{2}$/.test(p) || /^\d{4}-T[1-4]$/.test(p) || /^\d{4}$/.test(p)) return p;
  if (o.vencimento) {
    const d = new Date(o.vencimento);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return '';
}

/** Família da obrigação: catálogo/pilar (se houver) ou tipo, com aliases. */
export function familiaObrigacao(o: Pick<Obrigacao, 'tipo' | 'catalogoId' | 'pilarId'>): string {
  const bruto = String(o.catalogoId || o.pilarId || o.tipo || '').trim().toLowerCase();
  if (!bruto) return '';
  return ALIAS[bruto] || bruto;
}

/** Chave da obrigação real. `null` = sem cliente ou sem período (não agrupa). */
export function chaveObrigacao(o: Obrigacao): string | null {
  if (!o.clienteId) return null;
  const familia = familiaObrigacao(o);
  const periodo = periodoDaObrigacao(o);
  if (!familia || !periodo) return null;
  return `${o.clienteId}|${familia}|${periodo}`;
}

/** Agrupa as obrigações vivas pela chave real. */
export function agruparObrigacoes(lista: Obrigacao[]): Map<string, Obrigacao[]> {
  const out = new Map<string, Obrigacao[]>();
  for (const o of lista) {
    if (o.deletedAt) continue;
    const k = chaveObrigacao(o);
    if (!k) continue;
    const atual = out.get(k);
    if (atual) atual.push(o); else out.set(k, [o]);
  }
  return out;
}

/**
 * Estado efetivo do grupo. "Feita em qualquer lado" vale em todo o lado:
 * entregue > dispensada > não-aplica > atrasada > pendente.
 */
export function estadoEfetivo(registos: Obrigacao[]): ObrigacaoEstado {
  if (registos.some(r => r.estado === 'entregue')) return 'entregue';
  if (registos.some(r => r.estado === 'dispensada')) return 'dispensada';
  if (registos.some(r => r.estado === 'nao_aplica')) return 'nao_aplica';
  if (registos.some(r => r.estado === 'atrasada')) return 'atrasada';
  return 'pendente';
}

/** Estado efetivo por chave — leitura das vistas e da campainha. */
export function estadosPorChave(lista: Obrigacao[]): Map<string, ObrigacaoEstado> {
  const out = new Map<string, ObrigacaoEstado>();
  for (const [k, registos] of agruparObrigacoes(lista)) out.set(k, estadoEfetivo(registos));
  return out;
}

/** Chaves já resolvidas — não devem gerar notificação de atraso. */
export function chavesFechadas(lista: Obrigacao[]): Set<string> {
  const out = new Set<string>();
  for (const [k, estado] of estadosPorChave(lista)) {
    if (estado === 'entregue' || estado === 'dispensada' || estado === 'nao_aplica') out.add(k);
  }
  return out;
}

/** Todos os registos da chave do alvo (para gravar o mesmo estado em todos). */
export function registosDaChave(lista: Obrigacao[], alvo: Obrigacao): Obrigacao[] {
  const k = chaveObrigacao(alvo);
  if (!k) return [alvo];
  const iguais = lista.filter(o => !o.deletedAt && chaveObrigacao(o) === k);
  if (!iguais.some(o => o.id === alvo.id)) iguais.push(alvo);
  return iguais;
}

const diaLocal = (ms: number): number => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};
const mesmoMes = (a?: number, b?: number): boolean => {
  if (!a || !b) return false;
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth();
};

/**
 * Tarefas espelho de um conjunto de obrigações: mesma empresa e mesmo título
 * (a geração automática copia o título) ou vencimento no mesmo mês.
 */
export function tarefasEspelho(tarefas: Tarefa[], obrigacoes: Obrigacao[]): Tarefa[] {
  if (obrigacoes.length === 0) return [];
  const alvoIds = new Set(obrigacoes.map(o => o.clienteId).filter(Boolean) as string[]);
  const titulos = new Set(obrigacoes.map(o => o.titulo).filter(Boolean));
  const vencs = obrigacoes.map(o => o.vencimento);
  return tarefas.filter(t => {
    if (t.deletedAt || t.origem !== 'obrigacao_auto') return false;
    if (!t.clienteId || !alvoIds.has(t.clienteId)) return false;
    if (t.titulo && titulos.has(t.titulo)) return true;
    return vencs.some(v => mesmoMes(v, t.dataVencimento));
  });
}

/** Obrigações reais correspondentes a uma tarefa espelho (para marcar do lado das tarefas). */
export function obrigacoesDaTarefa(tarefa: Tarefa, obrigacoes: Obrigacao[]): Obrigacao[] {
  if (!tarefa.clienteId) return [];
  const vivas = obrigacoes.filter(o => !o.deletedAt && o.clienteId === tarefa.clienteId);
  const porTitulo = tarefa.titulo ? vivas.filter(o => o.titulo === tarefa.titulo) : [];
  if (porTitulo.length) return porTitulo;
  return vivas.filter(o => mesmoMes(o.vencimento, tarefa.dataVencimento));
}

/**
 * Chave real de uma célula de mapa. O período segue a mesma regra de
 * `construirObrigacaoDaCelula` (trimestral → último mês do trimestre).
 */
export function chaveDaCelula(
  clienteId: string,
  pilar: { id: string; label?: string; labelFull?: string; labelShort?: string; tipos?: readonly string[] },
  ano: number,
  mes: number,
): string | null {
  const trimestral = ehPilarTrimestral(pilar);
  const periodo = trimestral ? `${ano}-T${Math.ceil(mes / 3)}` : `${ano}-${String(mes).padStart(2, '0')}`;
  const familia = familiaObrigacao({
    tipo: (pilar.tipos?.[0] || 'outro') as Obrigacao['tipo'],
    pilarId: pilar.id,
  });
  if (!familia) return null;
  return `${clienteId}|${familia}|${periodo}`;
}

export { diaLocal };
