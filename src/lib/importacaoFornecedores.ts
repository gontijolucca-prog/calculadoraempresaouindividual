/**
 * Importação de clientes por API de outros softwares (além do TOConline).
 *
 * As credenciais são do GABINETE e ficam só neste computador (localStorage
 * isolado por gabinete), nunca vão para o Firestore. O browser fala apenas
 * com `/api/importar-clientes`; os segredos seguem por TLS para o nosso
 * servidor, que fala com as APIs oficiais (evita CORS e exposição no bundle).
 */
import { loadFromStorage, saveToStorage, clearStorage } from './storage';
import { getActiveGabineteId } from './gabinetes';
import { nifAgrupavel } from './nif';
import type { TocCustomerDraft } from './toconline';

export type FornecedorApi = 'moloni_on' | 'moloni_classico' | 'invoicexpress' | 'vendus';

export interface EmpresaApi {
  id: number;
  nome: string;
}

export interface MoloniOnConfig {
  apiKey: string;
  companyId?: number;
  companyName?: string;
}

export interface TokensMoloni {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

export interface MoloniClassicoConfig {
  clientId: string;
  clientSecret: string;
  username: string;
  companyId?: number;
  companyName?: string;
  tokens?: TokensMoloni;
}

export interface InvoiceXpressConfig {
  conta: string;
  apiKey: string;
}

export interface VendusConfig {
  apiKey: string;
}

export interface ConfigPorFornecedor {
  moloni_on: MoloniOnConfig;
  moloni_classico: MoloniClassicoConfig;
  invoicexpress: InvoiceXpressConfig;
  vendus: VendusConfig;
}

const SEM_GABINETE = 'sem-gabinete';
function scope(): string {
  try { return getActiveGabineteId() || SEM_GABINETE; } catch { return SEM_GABINETE; }
}
function chave(fornecedor: FornecedorApi): string {
  return `importacao:${fornecedor}:config:${scope()}`;
}

export function getFornecedorConfig<F extends FornecedorApi>(fornecedor: F): ConfigPorFornecedor[F] | null {
  try { return loadFromStorage<ConfigPorFornecedor[F] | null>(chave(fornecedor), null); } catch { return null; }
}

export function saveFornecedorConfig<F extends FornecedorApi>(fornecedor: F, config: ConfigPorFornecedor[F]): void {
  saveToStorage(chave(fornecedor), config);
}

export function clearFornecedorConfig(fornecedor: FornecedorApi): void {
  try { clearStorage(chave(fornecedor)); } catch { /* noop */ }
}

export interface RespostaClientesApi {
  data: TocCustomerDraft[];
  aviso?: string;
  debug?: Record<string, unknown>;
}

interface ErroProxy extends Error {
  codigo?: string;
  mensagem?: string;
  status?: number;
}

async function callProxy(payload: Record<string, unknown>): Promise<any> {
  const { auth } = await import('./firebase');
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) throw new Error('A sessão expirou. Entre novamente para importar clientes.');
  const r = await fetch('/api/importar-clientes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify(payload),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(String(j?.error || `falha_${r.status}`)) as ErroProxy;
    err.codigo = j?.error ? String(j.error) : undefined;
    err.mensagem = j?.mensagem ? String(j.mensagem) : undefined;
    err.status = r.status;
    throw err;
  }
  return j;
}

function normalizarLista(lista: unknown, origemFallback: string): TocCustomerDraft[] {
  if (!Array.isArray(lista)) return [];
  return (lista as TocCustomerDraft[]).map((c) => ({
    ...c,
    nome: String(c?.nome || '').trim(),
    nif: nifAgrupavel(c?.nif) ?? '',
    origemImportacao: c?.origemImportacao || origemFallback,
  }));
}

/** Traduz códigos do proxy em mensagens acionáveis em PT-PT. */
export function mensagemErroImportacao(e: unknown): string {
  const err = e as ErroProxy | undefined;
  const codigo = String(err?.codigo || err?.message || '');
  const detalhe = err?.mensagem ? ` (${err.mensagem})` : '';
  switch (codigo) {
    case 'sem_sessao':
      return 'A sessão expirou. Volte a entrar e tente novamente.';
    case 'rate_limit':
    case 'limite_pedidos':
      return 'Foram feitos demasiados pedidos em pouco tempo. Aguarde um minuto e tente novamente.';
    case 'credenciais_invalidas':
      return 'O software recusou as credenciais. Confirme os dados copiados e tente novamente.';
    case 'api_nao_ativa':
      return `A API não está ativa nesta empresa. No Moloni ON, confirme o módulo de API (plano Max); no Moloni clássico, ative a API em Configurações → Developers.${detalhe}`;
    case 'conta_invalida':
      return 'Nome da conta inválido. Copie apenas o nome da conta (ex.: a-minha-empresa), sem https:// nem .app.invoicexpress.com.';
    case 'nao_autorizado':
      return 'A ligação expirou. Volte a ligar a conta para renovar o acesso.';
    case 'empresa_invalida':
      return 'Escolha uma empresa da lista.';
    case 'sem_empresas':
      return 'A conta não tem empresas acessíveis. Confirme se o utilizador tem acesso a pelo menos uma empresa.';
    case 'parametros_em_falta':
      return 'Faltam dados. Preencha todos os campos obrigatórios.';
    case 'rede':
      return `Não foi possível contactar o software. Verifique a ligação à Internet e tente novamente.${detalhe}`;
    case 'fornecedor_erro':
      return `O software respondeu com um erro${detalhe}. Tente novamente dentro de momentos.`;
    case 'acao_invalida':
      return 'Pedido inválido. Atualize a página e tente novamente.';
    default:
      return err?.message ? `Não foi possível importar: ${err.message}${detalhe}` : 'Não foi possível importar clientes. Tente novamente.';
  }
}

// ── Moloni ON ────────────────────────────────────────────────────────────

export async function empresasMoloniOn(apiKey: string): Promise<EmpresaApi[]> {
  const j = await callProxy({ action: 'moloni_on', apiKey });
  return Array.isArray(j?.empresas) ? j.empresas : [];
}

export async function clientesMoloniOn(apiKey: string, companyId: number): Promise<RespostaClientesApi> {
  const j = await callProxy({ action: 'moloni_on', apiKey, companyId });
  return { data: normalizarLista(j?.data, 'API Moloni ON'), debug: j?.debug };
}

// ── Moloni clássico ──────────────────────────────────────────────────────

function tokensDe(j: any, anterior?: TokensMoloni): TokensMoloni {
  return {
    accessToken: String(j?.access_token || ''),
    refreshToken: String(j?.refresh_token || anterior?.refreshToken || ''),
    expiresAt: Date.now() + (Number(j?.expires_in) || 3600) * 1000,
  };
}

export async function grantMoloniClassico(dados: {
  clientId: string; clientSecret: string; username: string; password: string;
}): Promise<TokensMoloni> {
  const j = await callProxy({ action: 'moloni_classico_grant', ...dados });
  if (!j?.access_token) throw new Error('O Moloni não devolveu o token de acesso.');
  return tokensDe(j);
}

export async function refreshMoloniClassico(dados: {
  clientId: string; clientSecret: string; refreshToken: string;
}): Promise<TokensMoloni> {
  const j = await callProxy({ action: 'moloni_classico_refresh', ...dados });
  if (!j?.access_token) throw new Error('O Moloni não renovou o token de acesso.');
  return tokensDe(j);
}

export async function empresasMoloniClassico(accessToken: string): Promise<EmpresaApi[]> {
  const j = await callProxy({ action: 'moloni_classico_empresas', accessToken });
  return Array.isArray(j?.empresas) ? j.empresas : [];
}

export async function clientesMoloniClassico(accessToken: string, companyId: number): Promise<RespostaClientesApi> {
  const j = await callProxy({ action: 'moloni_classico_clientes', accessToken, companyId });
  return { data: normalizarLista(j?.data, 'API Moloni clássico'), debug: j?.debug };
}

// ── InvoiceXpress ────────────────────────────────────────────────────────

export async function clientesInvoiceXpress(conta: string, apiKey: string): Promise<RespostaClientesApi> {
  const j = await callProxy({ action: 'invoicexpress', conta, apiKey });
  const modo = j?.debug?.modo;
  const aviso = modo === 'v3'
    ? 'A API v2 do InvoiceXpress não respondeu; os clientes vieram pela API v3 apenas com nome, NIF e email. Pode completar a morada e o telefone na ficha.'
    : undefined;
  return { data: normalizarLista(j?.data, 'API InvoiceXpress'), aviso, debug: j?.debug };
}

// ── Vendus ───────────────────────────────────────────────────────────────

export async function clientesVendus(apiKey: string): Promise<RespostaClientesApi> {
  const j = await callProxy({ action: 'vendus', apiKey });
  return { data: normalizarLista(j?.data, 'API Vendus'), debug: j?.debug };
}
