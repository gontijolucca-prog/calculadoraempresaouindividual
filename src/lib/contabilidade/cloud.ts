/**
 * Contabilidade na nuvem: leitura em tempo real do Firestore e escrita
 * exclusivamente através da API autenticada `/api/contabilidade`.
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

/**
 * Abre os quatro listeners (config, lançamentos, auditoria, fechos).
 * Só entrega o primeiro estado quando os quatro já responderam, para nunca
 * mostrar um livro vazio ou parcial por uns instantes.
 */
export function observarContabilidadeRemota(
  empresaId: string,
  observador: ObservadorContabilidade,
): () => void {
  const uid = auth.currentUser?.uid;
  const gid = getGabineteOfficeId();
  if (!uid || !gid || gid === 'shared') {
    observador.onErro('sem_sessao');
    return () => {};
  }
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
