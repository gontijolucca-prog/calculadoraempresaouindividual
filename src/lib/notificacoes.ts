/**
 * Prazos notificáveis — obrigações, alertas e datas SAF-T.
 * Cálculo puro (testável): dias por data local, sem horas, para evitar o
 * clássico off-by-one de vencimentos às 00:00.
 */
import type { AlertaGabinete, GabineteCliente, Obrigacao } from './gabinete';
import type { Tarefa } from './gabineteTipos';
import { chaveObrigacao, chavesFechadas } from './obrigacaoIdentidade';
import { normalizarHora } from './tarefaEdit';

export type Severidade = 'atrasado' | 'hoje' | 'proximo' | 'futuro';
export type TipoPrazo = 'obrigacao' | 'alerta' | 'saft' | 'calendario' | 'tarefa';

export interface PrazoNotificavel {
  chave: string;
  tipo: TipoPrazo;
  id: string;
  titulo: string;
  clienteId?: string;
  cliente?: string;
  vencimento: number;
  dias: number;
  severidade: Severidade;
  /** Só em tarefas/lembretes com hora: HH:MM. */
  hora?: string;
}

export function diaLocal(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function diaChave(ms: number = Date.now()): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Dias de calendário até ao vencimento (negativo = atrasado). */
export function diasAte(vencimento: number, hoje: number = Date.now()): number {
  return Math.round((diaLocal(vencimento) - diaLocal(hoje)) / 86400000);
}

export function severidadeDe(dias: number, janelaDias = 7): Severidade {
  if (dias < 0) return 'atrasado';
  if (dias === 0) return 'hoje';
  if (dias <= janelaDias) return 'proximo';
  return 'futuro';
}

export function chaveNotificacao(p: Pick<PrazoNotificavel, 'tipo' | 'id'>): string {
  return `${p.tipo}|${p.id}`;
}

export interface EntradaPrazos {
  clientes?: GabineteCliente[];
  obrigacoes: Obrigacao[];
  alertas?: AlertaGabinete[];
  hoje?: number;
  janelaDias?: number;
}

function tituloCurto(t: string, max = 90): string {
  const s = (t || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** Prazos em atraso ou a vencer dentro da janela, ordenados do mais urgente. */
export function prazosNotificaveis({
  clientes = [], obrigacoes, alertas = [], hoje = Date.now(), janelaDias = 7,
}: EntradaPrazos): PrazoNotificavel[] {
  const out: PrazoNotificavel[] = [];
  const nomePorId = new Map(clientes.map(c => [c.id, c.nome]));
  // Uma obrigação feita numa célula do mapa não pode voltar a avisar como
  // atrasada por causa do registo automático da mesma obrigação.
  const fechadas = chavesFechadas(obrigacoes);
  // A mesma obrigação real pode ter 2-3 registos (automática, célula, espelho):
  // a campainha mostra UM aviso, não três. Guarda o registo mais cedo (prazo)
  // e, em empate, o registo "real" (sem mapa), cujo título é o natural.
  const porChave = new Map<string, Obrigacao>();

  const candidatas = obrigacoes.filter(o => {
    if (o.deletedAt) return false;
    if (o.origem === 'calendario_fiscal') return false;
    if (o.estado === 'entregue' || o.estado === 'dispensada') return false;
    const chaveReal = chaveObrigacao(o);
    if (chaveReal && fechadas.has(chaveReal)) return false;
    return !!o.vencimento;
  });
  for (const o of candidatas) {
    const k = chaveObrigacao(o);
    if (!k) { porChave.set(`id:${o.id}`, o); continue; }
    const atual = porChave.get(k);
    if (!atual) { porChave.set(k, o); continue; }
    const maisCedo = o.vencimento < atual.vencimento;
    const empate = o.vencimento === atual.vencimento;
    const oEhReal = !o.mapa && !o.pilarId;
    const atualEhReal = !atual.mapa && !atual.pilarId;
    if (maisCedo || (empate && oEhReal && !atualEhReal)) porChave.set(k, o);
  }

  for (const o of porChave.values()) {
    const dias = diasAte(o.vencimento, hoje);
    if (dias > janelaDias) continue;
    const tipo: TipoPrazo = o.catalogoId === 'saft' ? 'saft' : 'obrigacao';
    out.push({
      chave: chaveNotificacao({ tipo, id: o.id }),
      tipo,
      id: o.id,
      titulo: tituloCurto(o.titulo),
      clienteId: o.clienteId,
      cliente: o.clienteNome || nomePorId.get(o.clienteId),
      vencimento: o.vencimento,
      dias,
      severidade: severidadeDe(dias, janelaDias),
    });
  }

  for (const a of alertas) {
    if (a.deletedAt) continue;
    if ((a.estado ?? 'aberto') !== 'aberto') continue;
    if (!a.vencimento) continue;
    const dias = diasAte(a.vencimento, hoje);
    if (dias > janelaDias) continue;
    out.push({
      chave: chaveNotificacao({ tipo: 'alerta', id: a.id }),
      tipo: 'alerta',
      id: a.id,
      titulo: tituloCurto(a.texto),
      clienteId: a.clienteId,
      cliente: a.clienteNome || nomePorId.get(a.clienteId),
      vencimento: a.vencimento,
      dias,
      severidade: severidadeDe(dias, janelaDias),
    });
  }

  return out.sort((x, y) => x.vencimento - y.vencimento);
}

/**
 * Momento em que a tarefa vence: data local + hora (HH:MM), se existir.
 * Sem data → null. Sem hora (ou hora inválida) → início do dia local.
 */
export function dataHoraTarefa(t: Pick<Tarefa, 'dataVencimento' | 'horaVencimento'>): number | null {
  if (typeof t.dataVencimento !== 'number' || !Number.isFinite(t.dataVencimento)) return null;
  const d = new Date(t.dataVencimento);
  const hora = normalizarHora(t.horaVencimento);
  if (!hora) return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const [h, m] = hora.split(':').map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0).getTime();
}

/**
 * Lembretes/tarefas com hora já vencidos e ainda não feitos.
 *
 * - Só tarefas/lembretes com `horaVencimento` válida: sem hora não há aviso
 *   cronometrado (continuam como antes, sem notificação do sistema).
 * - `origem === 'obrigacao_auto'` fica de fora: é espelho de obrigação e
 *   duplicaria o aviso da obrigação.
 * - A chave inclui a data+hora do vencimento: mudar a hora gera lembrete novo
 *   e, no mesmo dia, `marcarLida` impede repetir (avaliado a cada minuto).
 */
export function lembretesTarefasNotificaveis(tarefas: Tarefa[], agora: number = Date.now()): PrazoNotificavel[] {
  const out: PrazoNotificavel[] = [];
  for (const t of tarefas) {
    if (!t || t.deletedAt || t.arquivada) continue;
    if (t.estado === 'done') continue;
    if (t.origem === 'obrigacao_auto') continue;
    const hora = normalizarHora(t.horaVencimento);
    if (!hora) continue;
    const quando = dataHoraTarefa(t);
    if (quando === null || quando > agora) continue;
    const dias = diasAte(quando, agora);
    out.push({
      chave: `tarefa|${t.id}|${diaChave(quando)}T${hora}`,
      tipo: 'tarefa',
      id: t.id,
      titulo: tituloCurto(t.titulo),
      clienteId: t.clienteId,
      cliente: t.clienteNome,
      vencimento: quando,
      dias,
      severidade: severidadeDe(dias),
      hora,
    });
  }
  return out.sort((a, b) => a.vencimento - b.vencimento);
}

export function resumoBadge(lista: PrazoNotificavel[]): { total: number; atrasados: number; hoje: number } {
  return {
    total: lista.length,
    atrasados: lista.filter(p => p.severidade === 'atrasado').length,
    hoje: lista.filter(p => p.severidade === 'hoje').length,
  };
}

/** Só os ainda não vistos hoje (por chave). */
export function porLer(
  lista: PrazoNotificavel[],
  lidas: Record<string, string>,
  hoje: number = Date.now(),
): PrazoNotificavel[] {
  const dia = diaChave(hoje);
  return lista.filter(p => lidas[p.chave] !== dia);
}

/** Próximas datas de SAF-T online (dia 5 do mês seguinte). */
export function proximosSaft(obrigacoes: Obrigacao[], hoje: number = Date.now(), limite = 3): PrazoNotificavel[] {
  const fechadas = chavesFechadas(obrigacoes);
  return obrigacoes
    .filter(o => o.catalogoId === 'saft' && !o.deletedAt && o.origem !== 'calendario_fiscal')
    .filter(o => {
      const k = chaveObrigacao(o);
      return !(k && fechadas.has(k));
    })
    .map(o => {
      const dias = diasAte(o.vencimento, hoje);
      return {
        chave: chaveNotificacao({ tipo: 'saft', id: o.id }),
        tipo: 'saft' as const,
        id: o.id,
        titulo: o.titulo,
        clienteId: o.clienteId,
        cliente: o.clienteNome,
        vencimento: o.vencimento,
        dias,
        severidade: severidadeDe(dias),
      };
    })
    .filter(p => p.dias >= 0)
    .sort((a, b) => a.vencimento - b.vencimento)
    .slice(0, limite);
}

// ─── Preferência do utilizador (localStorage) ────────────────────────────────
const CHAVE_LIDAS = 'estudo360:notif:lidas';
const CHAVE_ATIVAS = 'estudo360:notif:ativas';

export function lerLidas(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CHAVE_LIDAS);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
  } catch { return {}; }
}

export function marcarLida(p: PrazoNotificavel, hoje: number = Date.now()): void {
  try {
    const atuais = lerLidas();
    atuais[p.chave] = diaChave(hoje);
    // poda: guarda só os últimos 60 dias de chaves
    const limite = diaChave(hoje - 60 * 86400000);
    const podado = Object.fromEntries(Object.entries(atuais).filter(([, v]) => v >= limite));
    localStorage.setItem(CHAVE_LIDAS, JSON.stringify(podado));
  } catch {}
}

export function notificacoesAtivas(): boolean {
  try { return localStorage.getItem(CHAVE_ATIVAS) === '1'; } catch { return false; }
}

export function setNotificacoesAtivas(v: boolean): void {
  try { localStorage.setItem(CHAVE_ATIVAS, v ? '1' : '0'); } catch {}
}

export function permissaoNotificacoes(): 'granted' | 'denied' | 'default' | 'indisponivel' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'indisponivel';
  return Notification.permission;
}

export function pedirPermissaoNotificacoes(): Promise<NotificationPermission | 'indisponivel'> {
  if (typeof window === 'undefined' || !('Notification' in window)) return Promise.resolve('indisponivel');
  return Notification.requestPermission();
}

/** Texto do corpo da notificação do sistema (puro, testável). */
export function corpoNotificacao(p: PrazoNotificavel): string {
  const cliente = p.cliente ? ` · ${p.cliente}` : '';
  if (p.tipo === 'tarefa') {
    const hora = p.hora ? ` às ${p.hora}` : '';
    return p.dias < 0
      ? `Tarefa em atraso${hora}${cliente}`
      : `Tarefa para hoje${hora}${cliente}`;
  }
  const quando = p.dias === 0 ? 'vence hoje' : p.dias === 1 ? 'vence amanhã' : `vence em ${p.dias} dias`;
  return p.dias < 0
    ? `Atrasado ${Math.abs(p.dias)} dia(s)${cliente}`
    : `${quando}${cliente}`;
}

/**
 * Dispara notificações do sistema para prazos/lembretes ainda não vistos hoje.
 * `lembretes` (tarefas com hora já vencidas) entram à frente dos prazos.
 */
export function enviarNotificacoes(
  lista: PrazoNotificavel[],
  hoje: number = Date.now(),
  lembretes: PrazoNotificavel[] = [],
): number {
  if (!notificacoesAtivas() || permissaoNotificacoes() !== 'granted') return 0;
  const todas = lembretes.length ? [...lembretes, ...lista] : lista;
  const novas = porLer(todas, lerLidas(), hoje).filter(p => p.severidade !== 'futuro');
  let n = 0;
  for (const p of novas.slice(0, 3)) {
    try {
      new Notification(p.titulo, { body: corpoNotificacao(p), tag: p.chave, lang: 'pt-PT' });
      marcarLida(p, hoje);
      n++;
    } catch {}
  }
  return n;
}
