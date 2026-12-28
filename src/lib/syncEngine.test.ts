import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SyncEngine, CANAL_DB, calcularBackoffMs, proximoIntervaloMs, mesclarPendentes, ordenarItens,
  chaveDesde, type CanalDb, type StorageLike, type SyncEngineDeps,
} from './syncEngine';
import type { OutboxOp } from './sync';
import type { SnapshotDoc, SnapshotParams, SnapshotResposta } from './dataClient';

function criarStorage(): StorageLike & { mapa: Map<string, string> } {
  const mapa = new Map<string, string>();
  return {
    mapa,
    getItem: (k) => mapa.get(k) ?? null,
    setItem: (k, v) => { mapa.set(k, v); },
    removeItem: (k) => { mapa.delete(k); },
  };
}

function lerCache(storage: StorageLike, gid: string, col: string): Array<Record<string, unknown>> | null {
  const raw = storage.getItem(`estudo360:v1:gabinete:${gid}:${col}`);
  if (!raw) return null;
  return (JSON.parse(raw) as { data?: Array<Record<string, unknown>> }).data ?? null;
}

function gravarCache(storage: StorageLike, gid: string, col: string, items: unknown[]): void {
  storage.setItem(`estudo360:v1:gabinete:${gid}:${col}`, JSON.stringify({ v: 1, data: items }));
}

function doc(col: string, id: string, data: Record<string, unknown> | null, op: 'set' | 'delete' = 'set', updatedAt = 1): SnapshotDoc {
  return { col, id, data, updatedAt, op };
}

function op(partial: Partial<OutboxOp>): OutboxOp {
  return { id: 'op1', at: 1, tries: 0, kind: 'set', path: 'gabinete/g1/clientes', docId: 'c1', ...partial };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function depsBase(over: Partial<SyncEngineDeps>): SyncEngineDeps {
  return {
    obterSnapshot: async () => ({ seq: 0, docs: [], hasMore: false }),
    listOps: () => [],
    gidAtual: () => 'g1',
    storage: criarStorage(),
    agora: () => 1_000_000,
    agendar: () => 1,
    cancelarAgendamento: () => {},
    criarCanal: () => null,
    aoNotificarLocal: () => {},
    visivel: () => true,
    idAleatorio: () => 'tab-a',
    ...over,
  };
}

class BusCanais {
  private readonly grupos = new Map<string, Set<{ entregar: (msg: unknown) => void }>>();
  constructor(private readonly nome: string) {}
  criar(): CanalDb {
    const ouvintes = new Set<(msg: unknown) => void>();
    const reg = { entregar: (msg: unknown) => { for (const cb of [...ouvintes]) cb(msg); } };
    const grupo = this.grupos.get(this.nome) ?? new Set<{ entregar: (msg: unknown) => void }>();
    grupo.add(reg);
    this.grupos.set(this.nome, grupo);
    return {
      enviar: (msg) => {
        queueMicrotask(() => {
          for (const outro of [...grupo]) if (outro !== reg) outro.entregar(msg);
        });
      },
      aoReceber: (cb) => { ouvintes.add(cb); },
      fechar: () => { grupo.delete(reg); ouvintes.clear(); },
    };
  }
}

describe('syncEngine — helpers puros', () => {
  it('mesclarPendentes: set pendente ganha ao servidor, delete pendente remove, outros gabinetes/cols ignorados', () => {
    const itens = [
      { id: 'c1', nome: 'Servidor' },
      { id: 'c2', nome: 'Outro' },
    ];
    const ops: OutboxOp[] = [
      op({ id: '1', kind: 'set', docId: 'c1', data: { nome: 'Local', _updatedAt: 9 } }),
      op({ id: '2', kind: 'delete', docId: 'c2' }),
      op({ id: '3', kind: 'set', docId: 'c9', data: { nome: 'Novo' } }),
      op({ id: '4', path: 'gabinete/g2/clientes', docId: 'c3', data: { nome: 'Outro gabinete' } }),
      op({ id: '5', path: 'gabinete/g1/tarefas', docId: 't1', data: { titulo: 'Outra col' } }),
    ];
    const out = mesclarPendentes(itens, 'clientes', 'g1', ops);
    const porId = new Map(out.map((x) => [x.id, x]));
    assert.equal(porId.size, 2);
    assert.equal(porId.get('c1')?.nome, 'Local');
    assert.equal(porId.has('c2'), false);
    assert.equal(porId.get('c9')?.nome, 'Novo');
    assert.equal(porId.has('c3'), false);
    assert.equal(porId.has('t1'), false);
  });

  it('calcularBackoffMs: 2 s → 60 s com teto; proximoIntervaloMs: 5 s visível / 30 s escondido', () => {
    assert.equal(calcularBackoffMs(0), 0);
    assert.equal(calcularBackoffMs(1), 2_000);
    assert.equal(calcularBackoffMs(2), 4_000);
    assert.equal(calcularBackoffMs(3), 8_000);
    assert.equal(calcularBackoffMs(4), 16_000);
    assert.equal(calcularBackoffMs(5), 32_000);
    assert.equal(calcularBackoffMs(6), 60_000);
    assert.equal(calcularBackoffMs(7), 60_000);
    assert.equal(calcularBackoffMs(50), 60_000);
    assert.equal(proximoIntervaloMs(true, 0), 5_000);
    assert.equal(proximoIntervaloMs(false, 0), 30_000);
    assert.equal(proximoIntervaloMs(true, 1), 2_000);
    assert.equal(proximoIntervaloMs(false, 6), 60_000);
  });

  it('ordenarItens ordena por _updatedAt/updatedAt desc e id como desempate', () => {
    const out = ordenarItens([
      { id: 'b', _updatedAt: 5 },
      { id: 'a', _updatedAt: 5 },
      { id: 'c', updatedAt: 9 },
      { id: 'd' },
    ]);
    assert.deepEqual(out.map((x) => x.id), ['c', 'a', 'b', 'd']);
  });

  it('chaveDesde segue o formato estudo360:v1:dbseq:{gid}', () => {
    assert.equal(chaveDesde('g1'), 'estudo360:v1:dbseq:g1');
  });
});

describe('syncEngine — snapshot, delta, outbox e reset', () => {
  it('snapshot completo paginado: grava cache, ordena, persiste desde e notifica subscritores', async () => {
    const storage = criarStorage();
    const chamadas: SnapshotParams[] = [];
    const eventos: string[] = [];
    const respostas: SnapshotResposta[] = [
      {
        seq: 10,
        hasMore: true,
        cursor: 'cur-1',
        docs: [
          doc('clientes', 'c1', { nome: 'Ana', _updatedAt: 5 }, 'set', 5),
          doc('meta', 'quadroVisiveis', { ids: ['iva'], _updatedAt: 4 }, 'set', 4),
        ],
      },
      {
        seq: 10,
        hasMore: false,
        docs: [doc('clientes', 'c2', { nome: 'Beto', _updatedAt: 6 }, 'set', 6)],
      },
    ];
    const engine = new SyncEngine(depsBase({
      storage,
      aoNotificarLocal: (col) => eventos.push(col),
      obterSnapshot: async (p) => {
        chamadas.push(p);
        return respostas.shift() as SnapshotResposta;
      },
    }));
    const recebidos: Array<Array<Record<string, unknown>>> = [];
    const unsub = engine.assinarColecao<Record<string, unknown>>('clientes', (items) => recebidos.push(items));
    assert.deepEqual(recebidos[0], []);

    assert.equal(await engine.poll(), true);
    assert.equal(chamadas.length, 2);
    assert.equal(chamadas[0].gabinete, 'g1');
    assert.equal(chamadas[0].desde, undefined);
    assert.equal(chamadas[0].cursor, undefined);
    assert.equal(chamadas[0].limit, 500);
    assert.equal(chamadas[1].cursor, 'cur-1');
    assert.equal(chamadas[1].desde, undefined);

    const cache = lerCache(storage, 'g1', 'clientes');
    assert.ok(cache);
    assert.deepEqual(cache?.map((c) => c.id), ['c2', 'c1']);
    assert.equal(cache?.[0].nome, 'Beto');
    assert.equal(lerCache(storage, 'g1', 'meta')?.[0].id, 'quadroVisiveis');
    assert.equal(storage.getItem('estudo360:v1:dbseq:g1'), '10');
    assert.equal(engine.estado().desde, 10);
    assert.equal(engine.estado().seq, 10);
    assert.deepEqual(recebidos.at(-1)?.map((c) => c.id), ['c2', 'c1']);
    assert.ok(eventos.includes('clientes'));
    unsub();
  });

  it('delta seguinte usa desde persistido, aplica set/delete e nunca recua o seq', async () => {
    const storage = criarStorage();
    gravarCache(storage, 'g1', 'clientes', [
      { id: 'c1', nome: 'Ana', _updatedAt: 5 },
      { id: 'c2', nome: 'Beto', _updatedAt: 6 },
    ]);
    storage.setItem('estudo360:v1:dbseq:g1', '10');
    const chamadas: SnapshotParams[] = [];
    let resposta: SnapshotResposta = {
      seq: 11,
      hasMore: false,
      docs: [
        doc('clientes', 'c1', null, 'delete', 11),
        doc('clientes', 'c3', { nome: 'Carla', _updatedAt: 11 }, 'set', 11),
      ],
    };
    const engine = new SyncEngine(depsBase({
      storage,
      obterSnapshot: async (p) => { chamadas.push(p); return resposta; },
    }));
    assert.equal(engine.estado().desde, 10);
    assert.equal(await engine.poll(), true);
    assert.equal(chamadas[0].desde, 10);
    assert.deepEqual(lerCache(storage, 'g1', 'clientes')?.map((c) => c.id), ['c3', 'c2']);
    assert.equal(storage.getItem('estudo360:v1:dbseq:g1'), '11');
    assert.equal(engine.estado().desde, 11);

    // O servidor responde com seq menor por engano: o cursor não recua.
    resposta = { seq: 5, hasMore: false, docs: [] };
    assert.equal(await engine.poll(), true);
    assert.equal(chamadas[1].desde, 11);
    assert.equal(engine.estado().desde, 11);
    assert.equal(storage.getItem('estudo360:v1:dbseq:g1'), '11');
  });

  it('delta paginado: continua com o seq devolvido até hasMore=false', async () => {
    const storage = criarStorage();
    storage.setItem('estudo360:v1:dbseq:g1', '7');
    const chamadas: SnapshotParams[] = [];
    const respostas: SnapshotResposta[] = [
      { seq: 8, hasMore: true, docs: [doc('tarefas', 't1', { titulo: 'A', _updatedAt: 8 }, 'set', 8)] },
      { seq: 9, hasMore: false, docs: [doc('tarefas', 't2', { titulo: 'B', _updatedAt: 9 }, 'set', 9)] },
    ];
    const engine = new SyncEngine(depsBase({
      storage,
      obterSnapshot: async (p) => { chamadas.push(p); return respostas.shift() as SnapshotResposta; },
    }));
    assert.equal(await engine.poll(), true);
    assert.deepEqual(chamadas.map((c) => c.desde), [7, 8]);
    assert.deepEqual(lerCache(storage, 'g1', 'tarefas')?.map((t) => t.id), ['t2', 't1']);
    assert.equal(engine.estado().desde, 9);
  });

  it('outbox pendente é fundida por cima do snapshot e do delta (set ganha, delete remove)', async () => {
    const storage = criarStorage();
    let ops: OutboxOp[] = [
      op({ id: 'o1', kind: 'set', path: 'gabinete/g1/clientes', docId: 'cLocal', data: { nome: 'Local', _updatedAt: 100 } }),
      op({ id: 'o2', kind: 'delete', path: 'gabinete/g1/tarefas', docId: 't1' }),
    ];
    const engine = new SyncEngine(depsBase({
      storage,
      listOps: () => ops,
      obterSnapshot: async () => ({
        seq: 3,
        hasMore: false,
        docs: [
          doc('clientes', 'cLocal', { nome: 'Velho', _updatedAt: 1 }, 'set', 1),
          doc('clientes', 'c2', { nome: 'Servidor', _updatedAt: 2 }, 'set', 2),
          doc('tarefas', 't1', { titulo: 'Para apagar local', _updatedAt: 1 }, 'set', 1),
          doc('tarefas', 't2', { titulo: 'Fica', _updatedAt: 2 }, 'set', 2),
        ],
      }),
    }));
    assert.equal(await engine.poll(), true);
    const clientes = lerCache(storage, 'g1', 'clientes') || [];
    assert.equal(clientes.find((c) => c.id === 'cLocal')?.nome, 'Local');
    assert.ok(clientes.some((c) => c.id === 'c2'));
    const tarefas = lerCache(storage, 'g1', 'tarefas') || [];
    assert.deepEqual(tarefas.map((t) => t.id), ['t2']);

    // Depois de a outbox drenar, o delta seguinte já aceita o valor do servidor.
    ops = [];
    const engine2 = new SyncEngine(depsBase({
      storage,
      listOps: () => ops,
      obterSnapshot: async () => ({
        seq: 4,
        hasMore: false,
        docs: [doc('clientes', 'cLocal', { nome: 'Servidor Novo', _updatedAt: 200 }, 'set', 4)],
      }),
    }));
    assert.equal(await engine2.poll(), true);
    assert.equal(lerCache(storage, 'g1', 'clientes')?.find((c) => c.id === 'cLocal')?.nome, 'Servidor Novo');
  });

  it('reset:true relê snapshot completo e apaga documentos que já não existem', async () => {
    const storage = criarStorage();
    gravarCache(storage, 'g1', 'clientes', [{ id: 'antigo', nome: 'Antigo' }]);
    gravarCache(storage, 'g1', 'tarefas', [{ id: 'tAntiga', titulo: 'Antiga' }]);
    storage.setItem('estudo360:v1:dbseq:g1', '5');
    const chamadas: SnapshotParams[] = [];
    const respostas: SnapshotResposta[] = [
      { seq: 12, hasMore: false, reset: true, docs: [] },
      {
        seq: 20,
        hasMore: false,
        docs: [doc('clientes', 'novo', { nome: 'Novo', _updatedAt: 20 }, 'set', 20)],
      },
    ];
    const engine = new SyncEngine(depsBase({
      storage,
      obterSnapshot: async (p) => { chamadas.push(p); return respostas.shift() as SnapshotResposta; },
    }));
    assert.equal(await engine.poll(), true);
    assert.equal(chamadas.length, 2);
    assert.equal(chamadas[0].desde, 5);
    assert.equal(chamadas[1].desde, undefined);
    assert.equal(chamadas[1].cursor, undefined);
    assert.deepEqual(lerCache(storage, 'g1', 'clientes')?.map((c) => c.id), ['novo']);
    assert.deepEqual(lerCache(storage, 'g1', 'tarefas'), []);
    assert.equal(storage.getItem('estudo360:v1:dbseq:g1'), '20');
    assert.equal(engine.estado().desde, 20);
  });
});

describe('syncEngine — backoff, líder multi-aba e ciclo de vida', () => {
  it('backoff cresce 2 s→60 s em erro e volta ao normal após sucesso', async () => {
    let visivel = true;
    let falhar = true;
    let chamadas = 0;
    const engine = new SyncEngine(depsBase({
      visivel: () => visivel,
      obterSnapshot: async () => {
        chamadas++;
        if (falhar) throw new Error('rede');
        return { seq: 1, hasMore: false, docs: [] };
      },
    }));
    assert.equal(engine.proximoAtrasoMs(), 5_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.estado().falhas, 1);
    assert.equal(engine.proximoAtrasoMs(), 2_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 4_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 8_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 16_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 32_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 60_000);
    assert.equal(await engine.poll(), false);
    assert.equal(engine.proximoAtrasoMs(), 60_000);

    falhar = false;
    assert.equal(await engine.poll(), true);
    assert.equal(engine.estado().falhas, 0);
    assert.equal(engine.proximoAtrasoMs(), 5_000);
    visivel = false;
    assert.equal(engine.proximoAtrasoMs(), 30_000);
    assert.equal(chamadas, 8);
  });

  it('líder multi-aba: uma aba faz polling, a outra recebe o lote e assume quando a líder sai', async () => {
    const storage = criarStorage();
    const bus = new BusCanais(CANAL_DB);
    const chamadasA: SnapshotParams[] = [];
    const chamadasB: SnapshotParams[] = [];
    const engineA = new SyncEngine(depsBase({
      storage,
      criarCanal: () => bus.criar(),
      idAleatorio: () => 'tab-a',
      obterSnapshot: async (p) => {
        chamadasA.push(p);
        return {
          seq: 3,
          hasMore: false,
          docs: [doc('clientes', 'c1', { nome: 'Da aba A', _updatedAt: 3 }, 'set', 3)],
        };
      },
    }));
    const engineB = new SyncEngine(depsBase({
      storage,
      criarCanal: () => bus.criar(),
      idAleatorio: () => 'tab-b',
      obterSnapshot: async (p) => {
        chamadasB.push(p);
        return {
          seq: 4,
          hasMore: false,
          docs: [doc('clientes', 'c2', { nome: 'Da aba B', _updatedAt: 4 }, 'set', 4)],
        };
      },
    }));
    const recebidosB: Array<Array<Record<string, unknown>>> = [];
    engineB.assinarColecao<Record<string, unknown>>('clientes', (items) => recebidosB.push(items));

    assert.equal(await engineA.poll(), true);
    assert.equal(engineA.estado().lider, true);
    assert.equal(chamadasA.length, 1);

    // B tenta sincronizar mas há líder válida: não faz pedido.
    assert.equal(await engineB.poll(), false);
    assert.equal(chamadasB.length, 0);
    assert.equal(engineB.estado().lider, false);

    // B recebe o lote da líder e notifica os subscritores.
    await tick();
    assert.deepEqual(lerCache(storage, 'g1', 'clientes')?.map((c) => c.id), ['c1']);
    assert.deepEqual(recebidosB.at(-1)?.map((c) => c.id), ['c1']);

    // A sai: liberta o lock, avisa e B assume (delta desde=3).
    engineA.parar();
    await tick();
    await tick();
    assert.equal(chamadasB.length, 1);
    assert.equal(chamadasB[0].desde, 3);
    assert.equal(engineB.estado().lider, true);
    assert.deepEqual(lerCache(storage, 'g1', 'clientes')?.map((c) => c.id), ['c2', 'c1']);
    engineB.parar();
  });

  it('troca de gabinete reinicia o estado e usa o desde de cada gabinete; logout limpa', async () => {
    const storage = criarStorage();
    storage.setItem('estudo360:v1:dbseq:g1', '9');
    storage.setItem('estudo360:v1:dbseq:g2', '2');
    const chamadas: SnapshotParams[] = [];
    const engine = new SyncEngine(depsBase({
      storage,
      obterSnapshot: async (p) => {
        chamadas.push(p);
        return { seq: (p.desde ?? 0) + 1, hasMore: false, docs: [] };
      },
    }));
    assert.equal(engine.gabineteId, 'g1');
    assert.equal(engine.estado().desde, 9);
    assert.equal(await engine.poll(), true);
    assert.equal(chamadas[0].gabinete, 'g1');
    assert.equal(chamadas[0].desde, 9);
    assert.equal(engine.estado().desde, 10);

    engine.trocarGabinete('g2');
    assert.equal(engine.gabineteId, 'g2');
    assert.equal(engine.estado().desde, 2);
    assert.equal(engine.estado().seq, 2);
    assert.equal(await engine.poll(), true);
    assert.equal(chamadas[1].gabinete, 'g2');
    assert.equal(chamadas[1].desde, 2);
    assert.equal(engine.estado().desde, 3);
    assert.equal(storage.getItem('estudo360:v1:dbseq:g2'), '3');
    assert.equal(storage.getItem('estudo360:v1:dbseq:g1'), '10');

    engine.sairDaSessao();
    assert.equal(engine.gabineteId, null);
    assert.equal(engine.estado().desde, null);
    assert.equal(await engine.poll(), false);
    assert.equal(chamadas.length, 2);
  });

  it('kickSync força um poll imediato e fetchAll devolve a cache sincronizada', async () => {
    const storage = criarStorage();
    let chamadas = 0;
    const engine = new SyncEngine(depsBase({
      storage,
      obterSnapshot: async () => {
        chamadas++;
        return {
          seq: 2,
          hasMore: false,
          docs: [doc('clientes', 'c1', { nome: 'Ana', _updatedAt: 2 }, 'set', 2)],
        };
      },
    }));
    await engine.kickSync();
    assert.equal(chamadas, 1);
    assert.equal(engine.estado().falhas, 0);
    await engine.kickSync();
    assert.equal(chamadas, 2);
    const todos = await engine.fetchAll<{ id: string }>('clientes');
    assert.deepEqual(todos.map((c) => c.id), ['c1']);
    assert.equal(chamadas, 3);
  });

  it('iniciar agenda o primeiro ciclo (0 ms), reagenda com o intervalo e parar limpa o timer', async () => {
    const agendados: number[] = [];
    const cancelados: unknown[] = [];
    let guardado: (() => void) | null = null;
    const engine = new SyncEngine(depsBase({
      agendar: (fn, ms) => { agendados.push(ms); guardado = fn; return agendados.length; },
      cancelarAgendamento: (id) => cancelados.push(id),
      obterSnapshot: async () => ({ seq: 1, hasMore: false, docs: [] }),
    }));
    engine.iniciar();
    assert.equal(engine.estado().ativo, true);
    assert.deepEqual(agendados, [0]);
    assert.ok(guardado);
    guardado();
    await tick();
    assert.equal(agendados.length, 2);
    assert.equal(agendados[1], 5_000);
    engine.iniciar(); // idempotente
    assert.equal(agendados.length, 2);
    engine.parar();
    assert.equal(engine.estado().ativo, false);
    assert.ok(cancelados.length >= 1);
  });
});
