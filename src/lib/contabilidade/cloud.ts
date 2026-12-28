/**
 * Contabilidade na nuvem: leitura do livro e escrita exclusivamente através da
 * API autenticada `/api/contabilidade`.
 *
 * - Backend `firestore` (omissão): quatro listeners em tempo real, como antes.
 * - Backend `d1`: `GET /api/contabilidade` inicial + polling incremental por
 *   `rev` (5 s com aba visível / 30 s escondida, backoff em erro, `reset` →
 *   recarga total). A projeção (`montarContabilidadeRemota`) é a mesma.
 *
 * As regras do Firestore só deixam ler a quem tem permissão no gabinete e
 * recusam todas as escritas de clientes. O servidor valida o cargo, executa o
 * motor contabilístico e grava config + movimento + auditoria + fecho.
 */
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import { getGabineteOfficeId } from '../gabineteInfra';
import {
  backendEmCache,
  DataError,
  lerBackend,
  obterContabilidadeApi,
  type BackendNome,
  type ContabilidadeRemotaResposta,
} from '../dataClient';
import { proximoIntervaloMs } from '../syncEngine';
import type { ContabilidadeEmpresa } from './tipos';
import {
  ErroContabilidade,
  montarContabilidadeRemota,
  type DocSnapshotData,
} from './projecao';

export {
  ErroContabilidade,
  mensagemErroContabilidade,
  montarContabilidadeRemota,
  type DocSnapshotData,
} from './projecao';

function lerDocs(snap: { docs: Array<{ id: string; data: () => DocumentData }> }): DocSnapshotData[] {
  return snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
}

function codigoErroFirestore(erro: unknown): 'sem_permissao' | 'erro' {
  const code = String((erro as { code?: string })?.code || '');
  return code === 'permission-denied' ? 'sem_permissao' : 'erro';
}

export interface ObservadorContabilidade {
  onEstado: (contab: ContabilidadeEmpresa | null, info: { fromCache: boolean }) => void;
  onErro: (codigo: 'sem_sessao' | 'sem_permissao' | 'erro') => void;
}

export type AbrirContabilidadeFirestore = (
  empresaId: string,
  gid: string,
  observador: ObservadorContabilidade,
) => () => void;

export interface ContabilidadeDeps {
  abrirFirestore: AbrirContabilidadeFirestore;
}

/**
 * Abre os quatro listeners Firestore (config, lançamentos, auditoria, fechos).
 * Só entrega o primeiro estado quando os quatro já responderam, para nunca
 * mostrar um livro vazio ou parcial por uns instantes.
 */
function abrirContabilidadeFirestore(
  empresaId: string,
  gid: string,
  observador: ObservadorContabilidade,
): () => void {
  const base = `gabinete/${gid}/contabilidade/${empresaId}`;
  let ativo = true;
  let iniciado = false;
  let config: { data: Record<string, unknown> } | null | undefined;
  let lancDocs: DocSnapshotData[] = [];
  let auditDocs: DocSnapshotData[] = [];
  let fechoDocs: DocSnapshotData[] = [];
  const primeiro: Record<'config' | 'lanc' | 'audit' | 'fecho', boolean> = {
    config: false, lanc: false, audit: false, fecho: false,
  };
  let fromCache = true;
  const unsubs: Unsubscribe[] = [];

  const parar = () => {
    ativo = false;
    for (const u of unsubs.splice(0)) {
      try { u(); } catch { /* noop */ }
    }
  };

  const falhar = (erro: unknown) => {
    if (!ativo) return;
    parar();
    observador.onErro(codigoErroFirestore(erro));
  };

  const emitir = () => {
    if (!ativo) return;
    if (!iniciado) {
      if (!primeiro.config || !primeiro.lanc || !primeiro.audit || !primeiro.fecho) return;
      iniciado = true;
    }
    if (config === null) {
      observador.onEstado(null, { fromCache });
      return;
    }
    if (config === undefined) return;
    const contab = montarContabilidadeRemota(config.data, lancDocs, auditDocs, fechoDocs, empresaId);
    observador.onEstado(contab, { fromCache });
  };

  try {
    unsubs.push(onSnapshot(doc(db, base), { includeMetadataChanges: true }, (snap) => {
      primeiro.config = true;
      fromCache = snap.metadata.fromCache;
      config = snap.exists() ? { data: snap.data() as Record<string, unknown> } : null;
      emitir();
    }, falhar));
    unsubs.push(onSnapshot(collection(db, base, 'lancamentos'), (snap) => {
      primeiro.lanc = true;
      lancDocs = lerDocs(snap);
      emitir();
    }, falhar));
    unsubs.push(onSnapshot(collection(db, base, 'auditoria'), (snap) => {
      primeiro.audit = true;
      auditDocs = lerDocs(snap);
      emitir();
    }, falhar));
    unsubs.push(onSnapshot(collection(db, base, 'fechos'), (snap) => {
      primeiro.fecho = true;
      fechoDocs = lerDocs(snap);
      emitir();
    }, falhar));
  } catch (erro) {
    falhar(erro);
  }

  return parar;
}

function depsContabilidadePadrao(): ContabilidadeDeps {
  return { abrirFirestore: abrirContabilidadeFirestore };
}

let contabilidadeDeps: ContabilidadeDeps = depsContabilidadePadrao();

/** Substitui dependências Firestore (testes). `null` repõe as reais. */
export function configurarContabilidadeDeps(parcial: Partial<ContabilidadeDeps> | null): void {
  contabilidadeDeps = parcial ? { ...depsContabilidadePadrao(), ...parcial } : depsContabilidadePadrao();
}

/** Opções do polling D1 (injetáveis nos testes; por omissão usa timers/document). */
export interface OpcoesObservadorD1 {
  agendar?: (fn: () => void, ms: number) => unknown;
  cancelarAgendamento?: (id: unknown) => void;
  visivel?: () => boolean;
  aoMudarVisibilidade?: (cb: () => void) => () => void;
}

function agendarPadrao(fn: () => void, ms: number): unknown {
  return setTimeout(fn, ms);
}

function cancelarPadrao(id: unknown): void {
  clearTimeout(id as ReturnType<typeof setTimeout>);
}

function visivelPadrao(): boolean {
  return typeof document === 'undefined' ? true : document.visibilityState !== 'hidden';
}

function aoMudarVisibilidadePadrao(cb: () => void): () => void {
  if (typeof document === 'undefined' || typeof document.addEventListener !== 'function') return () => {};
  document.addEventListener('visibilitychange', cb);
  return () => {
    try { document.removeEventListener('visibilitychange', cb); } catch { /* noop */ }
  };
}

function objetoPlano(valor: unknown): valor is Record<string, unknown> {
  return !!valor && typeof valor === 'object' && !Array.isArray(valor);
}

function idDeDoc(o: Record<string, unknown>): string {
  const bruto = o.id;
  if (typeof bruto === 'string' && bruto) return bruto;
  if (typeof bruto === 'number' && Number.isFinite(bruto)) return String(bruto);
  return '';
}

function chavesDeEnvelope(o: Record<string, unknown>): boolean {
  return Object.keys(o).every((k) => k === 'id' || k === 'data' || k === 'updatedAt' || k === 'rev');
}

function lerDataDeEnvelope(bruto: unknown): Record<string, unknown> | null {
  let d = bruto;
  if (typeof d === 'string') {
    try { d = JSON.parse(d); } catch { return null; }
  }
  return objetoPlano(d) ? d : null;
}

/**
 * Normaliza a lista de `lancamentos`/`auditoria` da API para `DocSnapshotData[]`.
 * Aceita tanto documentos planos (`{id, ...campos}`) como envelopes (`{id, data}`).
 */
function normalizarDocsContab(raw: unknown): DocSnapshotData[] {
  if (!Array.isArray(raw)) return [];
  const out: DocSnapshotData[] = [];
  for (const item of raw) {
    if (!objetoPlano(item)) continue;
    const id = idDeDoc(item);
    if (!id) continue;
    if (chavesDeEnvelope(item) && 'data' in item) {
      const dados = lerDataDeEnvelope(item.data);
      if (dados) {
        out.push({ id, data: dados });
        continue;
      }
    }
    const { id: _id, ...resto } = item;
    out.push({ id, data: { ...resto, id } });
  }
  return out;
}

/** Normaliza `fechos` (mapa `chave → documento` ou envelope `{id,data}`) para `DocSnapshotData[]`. */
function normalizarFechosContab(raw: unknown): DocSnapshotData[] {
  if (!objetoPlano(raw)) return [];
  const out: DocSnapshotData[] = [];
  for (const [chave, valor] of Object.entries(raw)) {
    if (!objetoPlano(valor)) continue;
    let dados: Record<string, unknown> | null = null;
    if (chavesDeEnvelope(valor) && 'data' in valor) {
      dados = lerDataDeEnvelope(valor.data);
    }
    if (!dados) dados = valor;
    out.push({
      id: chave,
      data: { ...dados, chave: typeof dados.chave === 'string' && dados.chave ? dados.chave : chave },
    });
  }
  return out;
}

function fundirDocsPorId(atuais: DocSnapshotData[], novos: DocSnapshotData[]): DocSnapshotData[] {
  if (novos.length === 0) return atuais;
  const mapa = new Map(atuais.map((d) => [d.id, d]));
  for (const d of novos) mapa.set(d.id, d);
  return [...mapa.values()];
}

function configDeResposta(empresaId: string, raw: unknown): DocSnapshotData | null {
  return objetoPlano(raw) ? { id: empresaId, data: raw } : null;
}

/**
 * Observador D1: GET inicial (`desde` ausente) e depois GET com `desde=rev`.
 * `fromCache:false` para respostas do servidor; em erro de rede reemite a última
 * cópia conhecida com `fromCache:true` (como o Firestore offline) e continua a
 * tentar com backoff. 403/401 param e avisam `onErro` (sem_permissao/sem_sessao).
 */
function abrirContabilidadeD1(
  empresaId: string,
  gid: string,
  observador: ObservadorContabilidade,
  opts: OpcoesObservadorD1 = {},
): () => void {
  const agendar = opts.agendar ?? agendarPadrao;
  const cancelar = opts.cancelarAgendamento ?? cancelarPadrao;
  const visivel = opts.visivel ?? visivelPadrao;
  const aoMudarVisibilidade = opts.aoMudarVisibilidade ?? aoMudarVisibilidadePadrao;

  let parado = false;
  let rev: number | null = null;
  let config: DocSnapshotData | null = null;
  let lancDocs: DocSnapshotData[] = [];
  let auditDocs: DocSnapshotData[] = [];
  let fechoDocs: DocSnapshotData[] = [];
  let jaEmitiu = false;
  let emCopiaLocal = false;
  let reportouErroInicial = false;
  let falhas = 0;
  let timer: unknown = null;
  let aConsultar = false;
  let limparVisibilidade: (() => void) | null = null;

  const cancelarTimer = () => {
    if (timer !== null) {
      try { cancelar(timer); } catch { /* noop */ }
      timer = null;
    }
  };

  const parar = () => {
    if (parado) return;
    parado = true;
    cancelarTimer();
    if (limparVisibilidade) {
      try { limparVisibilidade(); } catch { /* noop */ }
      limparVisibilidade = null;
    }
  };

  const programar = (ms?: number) => {
    if (parado) return;
    cancelarTimer();
    const atraso = ms ?? proximoIntervaloMs(visivel(), falhas);
    timer = agendar(() => {
      timer = null;
      void ciclo();
    }, atraso);
  };

  const emitir = (fromCache: boolean) => {
    if (parado) return;
    if (!config) {
      observador.onEstado(null, { fromCache });
      return;
    }
    const contab = montarContabilidadeRemota(config.data, lancDocs, auditDocs, fechoDocs, empresaId);
    observador.onEstado(contab, { fromCache });
  };

  const aplicarCompleto = (resp: ContabilidadeRemotaResposta<Record<string, unknown>>) => {
    rev = typeof resp.rev === 'number' && Number.isFinite(resp.rev) ? resp.rev : 0;
    config = configDeResposta(empresaId, resp.config);
    lancDocs = normalizarDocsContab(resp.lancamentos);
    auditDocs = normalizarDocsContab(resp.auditoria);
    fechoDocs = normalizarFechosContab(resp.fechos);
  };

  const ciclo = async (): Promise<void> => {
    if (parado) return;
    if (aConsultar) { programar(); return; }
    aConsultar = true;
    try {
      const desde = rev;
      let mudou = false;
      if (desde === null) {
        const resp = await obterContabilidadeApi<Record<string, unknown>>(gid, empresaId);
        if (parado) return;
        aplicarCompleto(resp);
        mudou = true;
      } else {
        const resp = await obterContabilidadeApi<Record<string, unknown>>(gid, empresaId, desde);
        if (parado) return;
        if (resp.reset) {
          const completo = await obterContabilidadeApi<Record<string, unknown>>(gid, empresaId);
          if (parado) return;
          aplicarCompleto(completo);
          mudou = true;
        } else {
          const novoConfig = configDeResposta(empresaId, resp.config);
          if (JSON.stringify(novoConfig) !== JSON.stringify(config)) {
            config = novoConfig;
            mudou = true;
          }
          const novosLanc = normalizarDocsContab(resp.lancamentos);
          const novosAudit = normalizarDocsContab(resp.auditoria);
          const novosFechos = normalizarFechosContab(resp.fechos);
          if (novosLanc.length || novosAudit.length || novosFechos.length) mudou = true;
          lancDocs = fundirDocsPorId(lancDocs, novosLanc);
          auditDocs = fundirDocsPorId(auditDocs, novosAudit);
          fechoDocs = fundirDocsPorId(fechoDocs, novosFechos);
          const revResp = typeof resp.rev === 'number' && Number.isFinite(resp.rev) ? resp.rev : desde;
          const novaRev = Math.max(desde, revResp);
          if (novaRev !== desde) {
            rev = novaRev;
            mudou = true;
          }
        }
      }
      falhas = 0;
      reportouErroInicial = false;
      const precisaEmitir = mudou || !jaEmitiu || emCopiaLocal;
      emCopiaLocal = false;
      jaEmitiu = true;
      if (precisaEmitir) emitir(false);
    } catch (erro) {
      if (parado) return;
      const status = erro instanceof DataError ? erro.status : 0;
      const codigo = erro instanceof DataError ? erro.codigo : '';
      if (status === 403 || codigo === 'permission-denied') {
        parar();
        observador.onErro('sem_permissao');
        return;
      }
      if (status === 401 || codigo === 'nao_autenticado') {
        parar();
        observador.onErro('sem_sessao');
        return;
      }
      falhas = Math.min(1000, falhas + 1);
      if (jaEmitiu) {
        if (!emCopiaLocal) {
          emCopiaLocal = true;
          emitir(true);
        }
      } else if (!reportouErroInicial) {
        reportouErroInicial = true;
        observador.onErro('erro');
      }
    } finally {
      aConsultar = false;
      if (!parado) programar();
    }
  };

  limparVisibilidade = aoMudarVisibilidade(() => {
    if (!parado && !aConsultar) programar();
  });
  void ciclo();
  return parar;
}

/**
 * Observa o livro remoto da empresa. Escolhe o motor pelo interruptor de
 * backend do gabinete (`lerBackend`): Firestore (omissão, código habitual) ou
 * D1 (GET inicial + polling incremental por `rev`).
 */
export function observarContabilidadeRemota(
  empresaId: string,
  observador: ObservadorContabilidade,
  opts?: OpcoesObservadorD1,
): () => void {
  const uid = auth.currentUser?.uid;
  const gid = getGabineteOfficeId();
  if (!uid || !gid || gid === 'shared') {
    observador.onErro('sem_sessao');
    return () => {};
  }
  let parado = false;
  let pararAtual: (() => void) | null = null;
  const iniciar = (backend: BackendNome) => {
    if (parado) return;
    if (backend === 'd1') {
      pararAtual = abrirContabilidadeD1(empresaId, gid, observador, opts ?? {});
    } else {
      pararAtual = contabilidadeDeps.abrirFirestore(empresaId, gid, observador);
    }
  };
  const emCache = backendEmCache(gid);
  if (emCache === 'd1' || emCache === 'firestore') {
    iniciar(emCache);
  } else {
    void lerBackend(gid)
      .then((backend) => iniciar(backend))
      .catch(() => iniciar('firestore'));
  }
  return () => {
    parado = true;
    try { pararAtual?.(); } catch { /* noop */ }
    pararAtual = null;
  };
}

export type AcaoContabilidade =
  | 'configurar'
  | 'abertura'
  | 'adicionar_conta'
  | 'publicar'
  | 'reverter'
  | 'fechar'
  | 'registar_exportacao'
  | 'restaurar';

/**
 * Pede uma operação à API autenticada. Devolve o estado confirmado pelo
 * servidor; se a rede ou o servidor recusarem, lança ErroContabilidade.
 */
export async function pedirAcaoContabilidade(
  empresaId: string,
  action: AcaoContabilidade,
  payload?: unknown,
): Promise<ContabilidadeEmpresa> {
  const user = auth.currentUser;
  const gabineteId = getGabineteOfficeId();
  if (!user) throw new ErroContabilidade('nao_autenticado', 401);
  if (!gabineteId || gabineteId === 'shared') throw new ErroContabilidade('sem_sessao', 401);
  let token: string;
  try {
    token = await user.getIdToken();
  } catch {
    throw new ErroContabilidade('nao_autenticado', 401);
  }
  const body: Record<string, unknown> = { gabineteId, empresaId, action };
  if (action === 'restaurar') {
    body.backup = payload;
  } else if (action === 'configurar') {
    body.payload = payload;
  } else if (action !== 'registar_exportacao') {
    body.payload = payload;
  }
  let res: Response;
  try {
    res = await fetch('/api/contabilidade', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ErroContabilidade('sem_ligacao');
  }
  let data: { ok?: boolean; erro?: string; erros?: string[]; contab?: ContabilidadeEmpresa } = {};
  try { data = await res.json(); } catch { /* resposta inválida */ }
  if (!res.ok || !data.ok || !data.contab) {
    throw new ErroContabilidade(
      data.erro || (res.status === 401 ? 'nao_autenticado' : res.status === 403 ? 'sem_permissao_contabilidade' : 'falha_servidor'),
      res.status,
      Array.isArray(data.erros) ? data.erros : [],
    );
  }
  return data.contab;
}
