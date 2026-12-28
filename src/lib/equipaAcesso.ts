import { doc, getDoc, onSnapshot } from 'firebase/firestore';
import { auth, db } from './firebase';
import type { Colaborador, ColaboradorRole } from './gabinete';
import { backendEmCache, DataError, lerBackend, obterPerfilTecnicoApi } from './dataClient';
import { getActiveGabineteId } from './gabinetes';

export interface EmployeeAccessProfile {
  credentialId: string;
  gabineteId: string;
  nome: string;
  email: string;
  role: string;
  status: 'active' | 'revoked' | 'error';
  createdAt: number;
  updatedAt: number;
}

export interface EmployeeClaims {
  employeeOnly?: boolean;
  credentialId?: string;
  gabineteId?: string;
  [key: string]: unknown;
}

interface ErroApi {
  erro?: string;
}

const MENSAGENS: Record<string, string> = {
  email_invalido: 'Indique um utilizador (3 a 40 caracteres) ou um email.',
  identificador_invalido: 'Indique um utilizador (3 a 40 caracteres: letras, números, ponto, hífen ou _) ou um email.',
  email_reservado: 'Este identificador é interno e não pode ser usado como acesso de colaborador.',
  email_do_dono: 'O identificador do dono do gabinete não pode ser usado como acesso de colaborador.',
  email_ja_tem_acesso: 'Este utilizador já tem acesso ativo a este gabinete.',
  acesso_a_ser_criado: 'Este acesso está a ser criado. Aguarde alguns segundos e atualize a página.',
  password_fraca: 'A password deve ter pelo menos 8 caracteres, incluir uma letra, um número e não começar nem terminar com espaços.',
  password_atual_incorreta: 'A password atual não está correta.',
  password_obrigatoria: 'Indique a password criada pelo gabinete.',
  nome_invalido: 'Indique o nome completo do colaborador.',
  cargo_invalido: 'O cargo escolhido já não existe. Atualize a página e tente novamente.',
  cargo_superior_ao_seu: 'Só pode gerir acessos iguais ou inferiores às permissões do seu próprio cargo.',
  sem_permissao_acessos: 'A sua conta não tem permissão para gerir acessos neste gabinete.',
  sessao_invalida: 'A sessão expirou. Volte a entrar.',
  credenciais_invalidas: 'Email ou password incorretos.',
  credenciais_ambiguas: 'Este email tem mais de um acesso com a mesma password. Peça ao gabinete para repor a password.',
  demasiadas_tentativas: 'Demasiadas tentativas. Aguarde um minuto e tente novamente.',
  acesso_revogado: 'Este acesso foi removido pelo gabinete.',
  servico_acessos_indisponivel: 'O serviço de acessos está temporariamente indisponível. Tente novamente.',
  nao_foi_possivel_criar_acesso: 'Não foi possível criar o acesso. Tente novamente.',
  credencial_nao_encontrada: 'Este acesso já não existe. Atualize a página.',
  utilizador_em_uso: 'Já existe um acesso com esse utilizador neste gabinete. Escolha outro.',
  dono_nao_pode_ser_removido: 'O dono do gabinete não pode ser removido.',
  origem_nao_autorizada: 'Este pedido não foi feito a partir do Estudo360.',
};

export class EquipaAcessoError extends Error {
  constructor(public readonly codigo: string, mensagem?: string) {
    super(mensagem || MENSAGENS[codigo] || 'Não foi possível concluir esta operação.');
  }
}

async function idTokenObrigatorio(forcar = false): Promise<string> {
  const token = await auth.currentUser?.getIdToken(forcar);
  if (!token) throw new EquipaAcessoError('sessao_invalida');
  return token;
}

async function postApi<T>(path: string, body: Record<string, unknown>, comSessao = true, repetir = true): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (comSessao) headers.Authorization = `Bearer ${await idTokenObrigatorio()}`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(path, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({})) as T & ErroApi;
    if (!response.ok) {
      // Sessão caducada a meio (>1h com a tab aberta): renova o token e tenta
      // uma única vez antes de mandar o utilizador entrar outra vez.
      if (repetir && comSessao && (data.erro === 'sessao_invalida' || response.status === 401)) {
        try {
          headers.Authorization = `Bearer ${await idTokenObrigatorio(true)}`;
          const retry = await fetch(path, {
            method: 'POST',
            headers,
            body: JSON.stringify(body),
          });
          const retryData = await retry.json().catch(() => ({})) as T & ErroApi;
          if (retry.ok) return retryData;
          throw new EquipaAcessoError(retryData.erro || 'sessao_invalida');
        } catch (e) {
          if (e instanceof EquipaAcessoError) throw e;
          throw new EquipaAcessoError(data.erro || 'sessao_invalida');
        }
      }
      throw new EquipaAcessoError(data.erro || 'falha_servidor');
    }
    return data;
  } catch (error) {
    if (error instanceof EquipaAcessoError) throw error;
    throw new EquipaAcessoError('servico_acessos_indisponivel');
  } finally {
    window.clearTimeout(timer);
  }
}

export function criarAcessoEquipa(input: {
  gabineteId: string;
  nome: string;
  email: string;
  password: string;
  role: ColaboradorRole;
}): Promise<{ ok: true; colaborador: Colaborador; credencialId: string; loginEmail: string }> {
  return postApi('/api/equipa-contas', { action: 'criar', ...input });
}

export function atualizarAcessoEquipa(input: {
  credentialId: string;
  nome: string;
  role: ColaboradorRole;
  identificador?: string;
}): Promise<{ ok: true; colaborador: Colaborador }> {
  return postApi('/api/equipa-contas', { action: 'atualizar', ...input });
}

export function reporPasswordEquipa(input: {
  credentialId: string;
  password: string;
}): Promise<{ ok: true; credencialId: string; loginEmail: string; updatedAt: number }> {
  return postApi('/api/equipa-contas', { action: 'repor_password', ...input });
}

export function removerAcessoEquipa(credentialId: string): Promise<{ ok: true; credencialId: string; status: 'revoked' }> {
  return postApi('/api/equipa-contas', { action: 'remover', credentialId });
}

export function alterarPasswordTecnica(passwordAtual: string, passwordNova: string): Promise<{ ok: true }> {
  return postApi('/api/equipa-contas', {
    action: 'alterar_password',
    passwordAtual,
    passwordNova,
  });
}

export function migrarConvitesLegados(): Promise<{
  ok: true;
  convitesRemovidos: number;
  gabinetesLimpos: number;
}> {
  return postApi('/api/equipa-contas', { action: 'migrar_convites' });
}

export function loginTecnico(email: string, password: string): Promise<{
  ok: true;
  token: string;
  credentialId: string;
  gabineteId: string;
  status: 'active' | 'revoked';
}> {
  return postApi('/api/colaborador-login', { email, password }, false);
}

export async function vincularContaNormal(password: string): Promise<{ ok: true; gabinetesVinculados: string[] }> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 8000);
  const tentar = async (forcar: boolean) => fetch('/api/vincular-conta', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await idTokenObrigatorio(forcar)}`,
    },
    body: JSON.stringify({ password }),
    signal: controller.signal,
  });
  try {
    let response = await tentar(false);
    let data = await response.json().catch(() => ({})) as { ok?: boolean; gabinetesVinculados?: string[]; erro?: string };
    if ((!response.ok || !data.ok) && (data.erro === 'sessao_invalida' || response.status === 401)) {
      response = await tentar(true);
      data = await response.json().catch(() => ({})) as { ok?: boolean; gabinetesVinculados?: string[]; erro?: string };
    }
    if (!response.ok || !data.ok) throw new EquipaAcessoError(data.erro || 'falha_vinculacao');
    return { ok: true, gabinetesVinculados: data.gabinetesVinculados || [] };
  } catch (error) {
    if (error instanceof EquipaAcessoError) throw error;
    throw new EquipaAcessoError('servico_acessos_indisponivel');
  } finally {
    window.clearTimeout(timer);
  }
}

export function claimsTecnicas(claims: Record<string, unknown> | null | undefined): EmployeeClaims | null {
  if (!claims || claims.employeeOnly !== true) return null;
  if (typeof claims.credentialId !== 'string' || typeof claims.gabineteId !== 'string') return null;
  return claims as EmployeeClaims;
}

// ─── Perfil técnico (employeeProfiles) ────────────────────────────────────────
// Backend firestore: getDoc/onSnapshot em `employeeProfiles/{uid}` (como antes).
// Backend d1: GET /api/perfil-tecnico + polling 30 s (o endpoint devolve o
// perfil do próprio token; o uid recebido mantém-se na assinatura pública).

const INTERVALO_PERFIL_TECNICO_MS = 30_000;

function normalizarPerfilTecnico(data: Record<string, unknown>): EmployeeAccessProfile {
  return {
    ...(data as Partial<EmployeeAccessProfile>),
    credentialId: String(data.credentialId || ''),
    gabineteId: String(data.gabineteId || ''),
    nome: String(data.nome || ''),
    email: String(data.email || ''),
    role: String(data.role || ''),
    status: data.status === 'revoked' ? 'revoked' : data.status === 'error' ? 'error' : 'active',
    createdAt: Number(data.createdAt || 0),
    updatedAt: Number(data.updatedAt || 0),
  };
}

export interface EquipaAcessoDeps {
  lerPerfilFirestore: (uid: string) => Promise<EmployeeAccessProfile | null>;
  subscreverPerfilFirestore: (
    uid: string,
    onData: (profile: EmployeeAccessProfile | null) => void,
    onError?: (error: unknown) => void,
  ) => () => void;
}

async function lerPerfilFirestorePadrao(uid: string): Promise<EmployeeAccessProfile | null> {
  const snapshot = await getDoc(doc(db, 'employeeProfiles', uid));
  if (!snapshot.exists()) return null;
  return normalizarPerfilTecnico(snapshot.data() as Record<string, unknown>);
}

function subscreverPerfilFirestorePadrao(
  uid: string,
  onData: (profile: EmployeeAccessProfile | null) => void,
  onError?: (error: unknown) => void,
): () => void {
  return onSnapshot(
    doc(db, 'employeeProfiles', uid),
    (snapshot) => {
      const data = snapshot.exists() ? snapshot.data() : null;
      onData(data ? normalizarPerfilTecnico(data as Record<string, unknown>) : null);
    },
    (error) => onError?.(error),
  );
}

function depsEquipaAcessoPadrao(): EquipaAcessoDeps {
  return {
    lerPerfilFirestore: lerPerfilFirestorePadrao,
    subscreverPerfilFirestore: subscreverPerfilFirestorePadrao,
  };
}

let equipaAcessoDeps: EquipaAcessoDeps = depsEquipaAcessoPadrao();

/** Substitui dependências Firestore do perfil técnico (testes). `null` repõe as reais. */
export function configurarEquipaAcessoDeps(parcial: Partial<EquipaAcessoDeps> | null): void {
  equipaAcessoDeps = parcial ? { ...depsEquipaAcessoPadrao(), ...parcial } : depsEquipaAcessoPadrao();
}

export interface OpcoesPerfilTecnicoD1 {
  intervaloMs?: number;
  agendar?: (fn: () => void, ms: number) => unknown;
  cancelarAgendamento?: (id: unknown) => void;
}

function subscreverPerfilD1(
  onData: (profile: EmployeeAccessProfile | null) => void,
  onError?: (error: unknown) => void,
  opts: OpcoesPerfilTecnicoD1 = {},
): () => void {
  const intervalo = typeof opts.intervaloMs === 'number' && opts.intervaloMs > 0
    ? opts.intervaloMs
    : INTERVALO_PERFIL_TECNICO_MS;
  const agendar = opts.agendar ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancelar = opts.cancelarAgendamento ?? ((id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>));
  let parado = false;
  let timer: unknown = null;
  let ultimoJson: string | null = null;
  let primeira = true;

  const cancelarTimer = () => {
    if (timer !== null) {
      try { cancelar(timer); } catch { /* noop */ }
      timer = null;
    }
  };
  const parar = () => {
    parado = true;
    cancelarTimer();
  };
  const programar = () => {
    if (parado) return;
    cancelarTimer();
    timer = agendar(() => { timer = null; void consultar(); }, intervalo);
  };
  const consultar = async (): Promise<void> => {
    if (parado) return;
    try {
      const perfil = await obterPerfilTecnicoApi();
      if (parado) return;
      const normalizado = perfil
        ? normalizarPerfilTecnico(perfil as unknown as Record<string, unknown>)
        : null;
      const json = JSON.stringify(normalizado);
      if (primeira || json !== ultimoJson) {
        primeira = false;
        ultimoJson = json;
        onData(normalizado);
      }
      programar();
    } catch (erro) {
      if (parado) return;
      const status = erro instanceof DataError ? erro.status : 0;
      const codigo = erro instanceof DataError ? erro.codigo : '';
      if (status === 401 || status === 403 || codigo === 'nao_autenticado' || codigo === 'permission-denied') {
        parar();
        onError?.(erro);
        return;
      }
      // Rede/5xx: mantém o polling (como o Firestore, que espera pela rede).
      programar();
    }
  };
  void consultar();
  return parar;
}

function gidParaPerfilTecnico(): string | null {
  try {
    const gid = getActiveGabineteId();
    return gid && gid !== 'shared' ? gid : null;
  } catch {
    return null;
  }
}

export function subscreverPerfilTecnico(
  uid: string,
  onData: (profile: EmployeeAccessProfile | null) => void,
  onError?: (error: unknown) => void,
  opts?: OpcoesPerfilTecnicoD1,
): () => void {
  const gid = gidParaPerfilTecnico();
  if (!gid) return equipaAcessoDeps.subscreverPerfilFirestore(uid, onData, onError);
  const iniciarFirestore = () => equipaAcessoDeps.subscreverPerfilFirestore(uid, onData, onError);
  const iniciarD1 = () => subscreverPerfilD1(onData, onError, opts);
  const emCache = backendEmCache(gid);
  if (emCache === 'd1') return iniciarD1();
  if (emCache === 'firestore') return iniciarFirestore();
  let cancelado = false;
  let parar: () => void = () => {};
  void lerBackend(gid)
    .then((backend) => {
      if (cancelado) return;
      parar = backend === 'd1' ? iniciarD1() : iniciarFirestore();
    })
    .catch(() => { if (!cancelado) parar = iniciarFirestore(); });
  return () => {
    cancelado = true;
    try { parar(); } catch { /* noop */ }
  };
}

export async function lerPerfilTecnico(uid: string): Promise<EmployeeAccessProfile | null> {
  const gid = gidParaPerfilTecnico();
  if (gid && (await lerBackend(gid)) === 'd1') {
    const perfil = await obterPerfilTecnicoApi();
    return perfil ? normalizarPerfilTecnico(perfil as unknown as Record<string, unknown>) : null;
  }
  return equipaAcessoDeps.lerPerfilFirestore(uid);
}
