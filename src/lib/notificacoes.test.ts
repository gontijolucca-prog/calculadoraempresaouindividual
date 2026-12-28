// Testes de prazos/notificações. Correr: npx tsx src/lib/notificacoes.test.ts
import {
  diasAte, diaChave, severidadeDe, prazosNotificaveis, resumoBadge, porLer,
  proximosSaft, marcarLida, lerLidas, dataHoraTarefa, lembretesTarefasNotificaveis,
  corpoNotificacao, enviarNotificacoes,
} from './notificacoes';
import type { AlertaGabinete, GabineteCliente, Obrigacao } from './gabinete';
import type { Tarefa } from './gabineteTipos';

let fails = 0;
function is(label: string, got: unknown, exp: unknown) {
  if (got !== exp) { fails++; console.error(`✗ ${label}: esperado ${exp}, obteve ${got}`); }
  else console.log(`✓ ${label}`);
}
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`); }

// 2026-03-10 12:00 local
const HOJE = new Date(2026, 2, 10, 12, 0, 0).getTime();
const dia = (d: number) => new Date(2026, 2, d, 9, 0, 0).getTime();

const cli = (id: string, nome: string): GabineteCliente => ({
  id, nome, nif: '123456789', tipoEntidade: 'LDA', regimeIva: 'trimestral', estado: 'ativo', createdAt: 1, updatedAt: 1,
});

const obr = (p: Partial<Obrigacao> & Pick<Obrigacao, 'id' | 'clienteId' | 'vencimento'>): Obrigacao => ({
  tipo: 'iva', titulo: `Obrigação ${p.id}`, periodo: '2026-03', estado: 'pendente', createdAt: 1, updatedAt: 1, ...p,
});

const clientes = [cli('c1', 'Empresa A'), cli('c2', 'Empresa B')];

// ── A: matemática de dias por data local
{
  is('A: hoje = 0', diasAte(dia(10), HOJE), 0);
  is('A: ontem = -1', diasAte(dia(9), HOJE), -1);
  is('A: amanhã = 1', diasAte(dia(11), HOJE), 1);
  is('A: 7 dias', diasAte(dia(17), HOJE), 7);
  is('A: atrasado', severidadeDe(-1), 'atrasado');
  is('A: hoje', severidadeDe(0), 'hoje');
  is('A: próximo', severidadeDe(3), 'proximo');
  is('A: futuro', severidadeDe(8), 'futuro');
  is('A: chave do dia', diaChave(HOJE), '2026-03-10');
}

// ── B: lista junta obrigações e alertas, ignora concluídas/calendário/fora da janela
{
  const obrigacoes = [
    obr({ id: 'o1', clienteId: 'c1', vencimento: dia(12) }),                                     // 2 dias
    obr({ id: 'o2', clienteId: 'c1', periodo: '2026-02', vencimento: dia(8), estado: 'atrasada' }), // atrasada
    obr({ id: 'o3', clienteId: 'c2', vencimento: dia(9), estado: 'entregue' }),                   // ignorada
    obr({ id: 'o4', clienteId: 'c2', vencimento: dia(10), estado: 'dispensada' }),                // ignorada
    obr({ id: 'o5', clienteId: 'c2', vencimento: dia(30) }),                                      // fora
    obr({ id: 'o6', clienteId: 'c2', vencimento: dia(11), origem: 'calendario_fiscal' }),         // ignorada
    obr({ id: 'o7', clienteId: 'c2', vencimento: dia(10), catalogoId: 'saft' }),                  // SAF-T hoje
  ];
  const alertas: AlertaGabinete[] = [
    { id: 'a1', clienteId: 'c1', texto: 'Confirmar NIF', vencimento: dia(11), estado: 'aberto' } as AlertaGabinete,
    { id: 'a2', clienteId: 'c1', texto: 'Resolvido', vencimento: dia(10), estado: 'resolvido' } as AlertaGabinete,
    { id: 'a3', clienteId: 'c2', texto: 'Sem prazo' } as AlertaGabinete,
  ];
  const lista = prazosNotificaveis({ clientes, obrigacoes, alertas, hoje: HOJE, janelaDias: 7 });
  is('B: total', lista.length, 4);
  is('B: primeiro é a atrasada', lista[0].id, 'o2');
  is('B: tipo SAF-T', lista.find(p => p.id === 'o7')?.tipo, 'saft');
  is('B: cliente preenchido', lista.find(p => p.id === 'o1')?.cliente, 'Empresa A');
  is('B: alerta incluído', !!lista.find(p => p.id === 'a1'), true);
  is('B: ordenado por vencimento', lista.map(p => p.id).join(','), 'o2,o7,a1,o1');
  const badge = resumoBadge(lista);
  is('B: atrasados no badge', badge.atrasados, 1);
  is('B: hoje no badge', badge.hoje, 1);
}

// ── C: dedupe diário
{
  const lista = prazosNotificaveis({
    clientes,
    obrigacoes: [obr({ id: 'o1', clienteId: 'c1', vencimento: dia(11) })],
    hoje: HOJE,
  });
  is('C: sem lidas → 1', porLer(lista, {}, HOJE).length, 1);
  const lidas = { [lista[0].chave]: diaChave(HOJE) };
  is('C: lida hoje → 0', porLer(lista, lidas, HOJE).length, 0);
  is('C: lida ontem → 1', porLer(lista, { [lista[0].chave]: '2026-03-09' }, HOJE).length, 1);
}

// ── D: SAF-T dia 5 do mês seguinte
{
  const saftFev = obr({
    id: 's1', clienteId: 'c1', tipo: 'dossier', catalogoId: 'saft', periodo: '2026-02',
    vencimento: new Date(2026, 2, 5).getTime(), titulo: 'SAF-T Faturação 02/2026 — Empresa A',
  });
  const saftMar = obr({
    id: 's2', clienteId: 'c1', tipo: 'dossier', catalogoId: 'saft', periodo: '2026-03',
    vencimento: new Date(2026, 3, 5).getTime(), titulo: 'SAF-T Faturação 03/2026 — Empresa A',
  });
  const prox = proximosSaft([saftFev, saftMar], HOJE, 3);
  is('D: próxima SAF-T é a de março', prox[0].id, 's2');
  is('D: dias até 05/04', prox[0].dias, 26);
  ok('D: a de fevereiro já passou e não entra', !prox.some(p => p.id === 's1'));
}

// ── E: marcar como lida persiste (localStorage do node não existe → não rebenta)
{
  marcarLida({ chave: 'obrigacao|x', tipo: 'obrigacao', id: 'x', titulo: 'T', vencimento: HOJE, dias: 0, severidade: 'hoje' }, HOJE);
  ok('E: leitura de lidas sobrevive sem localStorage', typeof lerLidas() === 'object');
}

// ── F: data+hora da tarefa (fuso local)
const tarefa = (p: Partial<Tarefa> & Pick<Tarefa, 'id'>): Tarefa => ({
  titulo: `Tarefa ${p.id}`, tipo: 'tarefa', estado: 'todo', prioridade: 'media',
  origem: 'manual', createdAt: 1, updatedAt: 1, ...p,
});
const hoje10 = new Date(2026, 2, 10, 10, 0, 0).getTime();
const hoje12 = HOJE; // 12:00
{
  is('F: sem data → null', dataHoraTarefa({}), null);
  is('F: data sem hora → início do dia local', dataHoraTarefa({ dataVencimento: new Date(2026, 2, 10, 15, 30).getTime() }), new Date(2026, 2, 10).getTime());
  is('F: data + hora → momento exato', dataHoraTarefa({ dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '09:30' }), new Date(2026, 2, 10, 9, 30).getTime());
  is('F: hora inválida → início do dia', dataHoraTarefa({ dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '99:99' }), new Date(2026, 2, 10).getTime());
}

// ── G: lembretes de tarefas com hora já vencidos e não feitos
{
  const tarefas: Tarefa[] = [
    tarefa({ id: 'devida', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00', clienteNome: 'Empresa A', tipo: 'lembrete' }),
    tarefa({ id: 'agora', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '12:00' }),
    tarefa({ id: 'futura', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '12:01' }),
    tarefa({ id: 'feita', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00', estado: 'done' }),
    tarefa({ id: 'ontem', dataVencimento: new Date(2026, 2, 9).getTime(), horaVencimento: '10:00' }),
    tarefa({ id: 'semhora', dataVencimento: new Date(2026, 2, 10).getTime() }),
    tarefa({ id: 'horainvalida', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '25:00' }),
    tarefa({ id: 'apagada', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00', deletedAt: 5 }),
    tarefa({ id: 'arquivada', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00', arquivada: true }),
    tarefa({ id: 'espelho', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00', origem: 'obrigacao_auto', tipo: 'obrigacao' }),
  ];
  const lem = lembretesTarefasNotificaveis(tarefas, HOJE);
  is('G: só os vencidos e abertos', lem.map((p) => p.id).join(','), 'ontem,devida,agora');
  is('G: tipo tarefa', lem.every((p) => p.tipo === 'tarefa'), true);
  is('G: devida mantém a hora', lem.find((p) => p.id === 'devida')?.hora, '10:00');
  is('G: devida hoje às 10h é "hoje"', lem.find((p) => p.id === 'devida')?.severidade, 'hoje');
  is('G: a de ontem é atrasada', lem.find((p) => p.id === 'ontem')?.severidade, 'atrasado');
  is('G: cliente preenchido', lem.find((p) => p.id === 'devida')?.cliente, 'Empresa A');
  is('G: vencimento exato (10:00)', lem.find((p) => p.id === 'devida')?.vencimento, hoje10);
  ok('G: chave inclui data+hora', lem.find((p) => p.id === 'devida')?.chave === 'tarefa|devida|2026-03-10T10:00');
  // um minuto antes do meio-dia ainda não está vencida
  const antes = lembretesTarefasNotificaveis(tarefas, HOJE - 60000);
  ok('G: às 11:59 a das 12:00 ainda não avisa', !antes.some((p) => p.id === 'agora'));
  ok('G: às 11:59 a das 10:00 já avisa', antes.some((p) => p.id === 'devida'));
  // sem hora → não entra (comportamento de hoje)
  ok('G: tarefa sem hora não gera lembrete', !lem.some((p) => p.id === 'semhora'));
  ok('G: espelho de obrigação não duplica', !lem.some((p) => p.id === 'espelho'));
}

// ── H: não duplica no mesmo dia; muda a hora → lembrete novo
{
  const t = tarefa({ id: 'x', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00' });
  const lem = lembretesTarefasNotificaveis([t], HOJE);
  ok('H: sem lidas → 1 por ler', porLer(lem, {}, HOJE).length === 1);
  const chave = lem[0].chave;
  ok('H: lida hoje → 0', porLer(lem, { [chave]: diaChave(HOJE) }, HOJE).length === 0);
  ok('H: lida ontem → 1', porLer(lem, { [chave]: '2026-03-09' }, HOJE).length === 1);
  const outraHora = lembretesTarefasNotificaveis([{ ...t, horaVencimento: '11:30' }], HOJE);
  ok('H: chave muda com a hora', outraHora[0].chave !== chave && outraHora[0].chave === 'tarefa|x|2026-03-10T11:30');
  ok('H: corpo com hora', corpoNotificacao(lem[0]) === 'Tarefa para hoje às 10:00');
  const ontem = lembretesTarefasNotificaveis([tarefa({ id: 'y', dataVencimento: new Date(2026, 2, 9).getTime(), horaVencimento: '08:00' })], HOJE);
  ok('H: corpo de atrasada', corpoNotificacao(ontem[0]).startsWith('Tarefa em atraso às 08:00'));
}

// ── I: enviarNotificacoes com lembretes dispara à hora e não repete no mesmo dia
{
  const g = globalThis as unknown as Record<string, unknown>;
  const store = new Map<string, string>();
  const fakeLs = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
  const enviadas: { titulo: string; body?: string; tag?: string }[] = [];
  class FakeNotification {
    static permission = 'granted';
    static requestPermission = async () => 'granted';
    constructor(public titulo: string, opts?: { body?: string; tag?: string }) { enviadas.push({ titulo, ...opts }); }
  }
  const lsAntigo = g.localStorage;
  const notifAntiga = g.Notification;
  const winAntigo = g.window;
  try {
    g.localStorage = fakeLs;
    g.Notification = FakeNotification;
    g.window = { Notification: FakeNotification };

    const tarefas = [
      tarefa({ id: 'reuniao', titulo: 'Reunião com cliente', dataVencimento: new Date(2026, 2, 10).getTime(), horaVencimento: '10:00' }),
    ];
    const antes = lembretesTarefasNotificaveis(tarefas, new Date(2026, 2, 10, 9, 59).getTime());
    is('I: 09:59 ainda não há lembrete', antes.length, 0);
    is('I: desligado não envia', enviarNotificacoes([], HOJE, antes), 0);

    const lem = lembretesTarefasNotificaveis(tarefas, HOJE);
    is('I: 10:00 já há lembrete', lem.length, 1);
    // ligar notificações (mesma chave usada por setNotificacoesAtivas)
    fakeLs.setItem('estudo360:notif:ativas', '1');
    is('I: primeira chamada envia 1', enviarNotificacoes([], HOJE, lem), 1);
    is('I: notificação com tag da chave', enviadas[0]?.tag, 'tarefa|reuniao|2026-03-10T10:00');
    is('I: corpo com a hora', enviadas[0]?.body, 'Tarefa para hoje às 10:00');
    is('I: mesma chamada outra vez não duplica', enviarNotificacoes([], HOJE, lem), 0);
    is('I: um minuto depois (mesmo dia) não duplica', enviarNotificacoes([], HOJE + 60000, lembretesTarefasNotificaveis(tarefas, HOJE + 60000)), 0);
    is('I: total enviado ficou em 1', enviadas.length, 1);
  } finally {
    if (lsAntigo === undefined) delete g.localStorage; else g.localStorage = lsAntigo;
    if (notifAntiga === undefined) delete g.Notification; else g.Notification = notifAntiga;
    if (winAntigo === undefined) delete g.window; else g.window = winAntigo;
  }
}

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes de notificações passaram.');
