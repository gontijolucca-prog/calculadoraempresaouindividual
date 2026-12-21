/**
 * Fornecedores de clientes suportados pela API de importação — helpers puros.
 *
 * Cada software tem uma forma própria de autenticar e de devolver clientes;
 * aqui ficam os construtores de URL, validações e mapeamentos testáveis sem rede.
 * O endpoint `functions/api/importar-clientes.ts` usa estes helpers.
 */

export interface ClienteImportado {
  /** Identificador externo, com prefixo do fornecedor (guardado em toc.id). */
  tocId?: string;
  nome: string;
  nif: string;
  email?: string;
  telefone?: string;
  telefone2?: string;
  website?: string;
  morada?: string;
  localidade?: string;
  codigoPostal?: string;
  regiao?: string;
  pais?: string;
  contacto?: string;
  observacoes?: string;
  origemImportacao: string;
}

export interface EmpresaFornecedor {
  id: number;
  nome: string;
}

const texto = (v: unknown): string => String(v ?? '').trim();
const nifLimpo = (v: unknown): string => String(v ?? '').replace(/\D/g, '').slice(0, 30);

function comCampos(base: ClienteImportado, extras: Partial<ClienteImportado>): ClienteImportado {
  const out: ClienteImportado = { ...base };
  for (const [k, v] of Object.entries(extras)) {
    if (typeof v === 'string' && v.trim()) (out as unknown as Record<string, unknown>)[k] = v.trim();
  }
  return out;
}

// ── InvoiceXpress ─────────────────────────────────────────────────────────

const CONTA_INVOICEXPRESS_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Aceita o nome da conta ou o endereço completo da conta (ex.:
 * `https://empresa.app.invoicexpress.com`) e devolve apenas o subdomínio.
 */
export function normalizarContaInvoiceXpress(valor: string): string | null {
  let s = texto(valor).toLowerCase().replace(/^https?:\/\//, '');
  if (s.includes('/')) {
    const [host, ...resto] = s.split('/');
    if (resto.some((parte) => parte !== '')) return null;
    s = host;
  }
  if (s.endsWith('.app.invoicexpress.com')) s = s.slice(0, -'.app.invoicexpress.com'.length);
  s = s.replace(/\.app\.invoicexpress\.com$/, '');
  return CONTA_INVOICEXPRESS_RE.test(s) ? s : null;
}

export function urlInvoiceXpressV2(conta: string, apiKey: string, pagina: number, porPagina = 30): string {
  const qs = new URLSearchParams({
    api_key: apiKey,
    page: String(pagina),
    per_page: String(porPagina),
  });
  return `https://${conta}.app.invoicexpress.com/clients.json?${qs.toString()}`;
}

export function urlInvoiceXpressV3(apiKey: string, pagina: number, porPagina = 100): string {
  const qs = new URLSearchParams({
    api_key: apiKey,
    status: 'all',
    page: String(pagina),
    per_page: String(porPagina),
  });
  return `https://api-v3.app.invoicexpress.com/api/v3/clients?${qs.toString()}`;
}

export function mapInvoiceXpressCustomer(it: any): ClienteImportado {
  const pc = it?.preferred_contact && typeof it.preferred_contact === 'object' ? it.preferred_contact : {};
  const telefone = texto(it?.phone) || texto(pc.phone);
  const movel = texto(pc.mobile);
  const base: ClienteImportado = {
    tocId: it?.id != null ? `invoicexpress:${it.id}` : undefined,
    nome: texto(it?.name),
    nif: nifLimpo(it?.fiscal_id),
    origemImportacao: 'API InvoiceXpress',
  };
  return comCampos(base, {
    email: texto(it?.email) || texto(pc.email),
    telefone,
    telefone2: movel && movel !== telefone ? movel : undefined,
    website: texto(it?.website),
    morada: texto(it?.address),
    localidade: texto(it?.city),
    codigoPostal: texto(it?.postal_code),
    pais: texto(it?.country),
    contacto: texto(pc.name),
    observacoes: texto(it?.observations),
  });
}

export function mapInvoiceXpressV3Customer(it: any): ClienteImportado {
  const base: ClienteImportado = {
    tocId: it?.id != null ? `invoicexpress:${it.id}` : undefined,
    nome: texto(it?.name),
    nif: nifLimpo(it?.fiscal_id),
    origemImportacao: 'API InvoiceXpress',
  };
  return comCampos(base, {
    email: texto(it?.email),
  });
}

// ── Vendus ────────────────────────────────────────────────────────────────

export function urlVendusClientes(pagina: number, porPagina = 1000): string {
  const qs = new URLSearchParams({ per_page: String(porPagina), page: String(pagina) });
  return `https://www.vendus.pt/ws/v1.1/clients/?${qs.toString()}`;
}

export function mapVendusCustomer(it: any): ClienteImportado {
  const telefone = texto(it?.phone) || texto(it?.mobile);
  const movel = texto(it?.mobile);
  const base: ClienteImportado = {
    tocId: it?.id != null ? `vendus:${it.id}` : undefined,
    nome: texto(it?.name),
    nif: nifLimpo(it?.fiscal_id),
    origemImportacao: 'API Vendus',
  };
  return comCampos(base, {
    email: texto(it?.email),
    telefone,
    telefone2: movel && movel !== telefone ? movel : undefined,
    website: texto(it?.website),
    morada: texto(it?.address),
    localidade: texto(it?.city),
    codigoPostal: texto(it?.postalcode),
    pais: texto(it?.country),
    observacoes: texto(it?.notes),
  });
}

/** Extrai a lista de clientes de uma resposta Vendus (array ou objeto com data/clients). */
export function listaVendus(j: any): any[] {
  if (Array.isArray(j)) return j;
  if (Array.isArray(j?.data)) return j.data;
  if (Array.isArray(j?.clients)) return j.clients;
  return [];
}

/** Lê o total de páginas dos headers do paginador Vendus. */
export function paginasVendus(headers: Headers): number | null {
  const raw = headers.get('X-Paginator-Pages') ?? headers.get('x-paginator-pages');
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}

// ── Moloni ON (GraphQL) ───────────────────────────────────────────────────

export const MOLONI_ON_GRAPHQL_URL = 'https://api.molonion.pt/v1';

export const MOLONI_ON_ME_QUERY = `query {
  me {
    errors { field msg }
    data {
      userId
      name
      email
      userCompanies { companyId name slug isOwner }
    }
  }
}`;

export const MOLONI_ON_CUSTOMERS_QUERY = `query Clientes($companyId: Int!, $page: Int!, $qty: Int!) {
  customers(companyId: $companyId, options: { pagination: { page: $page, qty: $qty } }) {
    errors { field msg }
    data {
      customerId
      number
      name
      vat
      email
      phone
      address
      city
      zipCode
      website
      contactName
      notes
    }
    options {
      pagination { page qty count }
    }
  }
}`;

export function mapMoloniOnCustomer(it: any, companyId: number | string): ClienteImportado {
  const base: ClienteImportado = {
    tocId: it?.customerId != null ? `moloni_on:${companyId}:${it.customerId}` : undefined,
    nome: texto(it?.name),
    nif: nifLimpo(it?.vat),
    origemImportacao: 'API Moloni ON',
  };
  return comCampos(base, {
    email: texto(it?.email),
    telefone: texto(it?.phone),
    website: texto(it?.website),
    morada: texto(it?.address),
    localidade: texto(it?.city),
    codigoPostal: texto(it?.zipCode),
    contacto: texto(it?.contactName),
    observacoes: texto(it?.notes),
  });
}

/** Junta erros GraphQL (topo ou dentro da entidade) numa mensagem legível. */
export function errosGraphql(j: any, entidade?: string): string[] {
  const out: string[] = [];
  const push = (arr: any) => {
    if (!Array.isArray(arr)) return;
    for (const e of arr) {
      const msg = texto(e?.msg ?? e?.message ?? e?.field);
      if (msg) out.push(msg);
    }
  };
  push(j?.errors);
  if (entidade) push(j?.data?.[entidade]?.errors);
  return Array.from(new Set(out));
}

// ── Moloni clássico (REST v1) ─────────────────────────────────────────────

export const MOLONI_CLASSICO_API = 'https://api.moloni.pt/v1';

export function urlMoloniGrant(params: Record<string, string>): string {
  return `${MOLONI_CLASSICO_API}/grant/?${new URLSearchParams(params).toString()}`;
}

export function urlMoloniEmpresas(accessToken: string): string {
  const qs = new URLSearchParams({ access_token: accessToken, json: 'true' });
  return `${MOLONI_CLASSICO_API}/companies/getAll/?${qs.toString()}`;
}

export function urlMoloniClientes(accessToken: string, companyId: number | string, offset: number, qty = 50): string {
  const qs = new URLSearchParams({
    access_token: accessToken,
    company_id: String(companyId),
    qty: String(qty),
    offset: String(offset),
    json: 'true',
  });
  return `${MOLONI_CLASSICO_API}/customers/getAll/?${qs.toString()}`;
}

export function mapMoloniClassicoCustomer(it: any, companyId: number | string): ClienteImportado {
  const pais = texto(it?.country?.iso_3166_1) || texto(it?.country?.country);
  const telefone = texto(it?.phone) || texto(it?.contact_phone);
  const contactoTelefone = texto(it?.contact_phone);
  const base: ClienteImportado = {
    tocId: it?.customer_id != null ? `moloni_classico:${companyId}:${it.customer_id}` : undefined,
    nome: texto(it?.name),
    nif: nifLimpo(it?.vat),
    origemImportacao: 'API Moloni clássico',
  };
  return comCampos(base, {
    email: texto(it?.email) || texto(it?.contact_email),
    telefone,
    telefone2: contactoTelefone && contactoTelefone !== telefone ? contactoTelefone : undefined,
    website: texto(it?.website),
    morada: texto(it?.address),
    localidade: texto(it?.city),
    codigoPostal: texto(it?.zip_code),
    pais,
    contacto: texto(it?.contact_name),
    observacoes: texto(it?.notes) || texto(it?.field_notes),
  });
}

export function listaMoloni(j: any): any[] {
  if (Array.isArray(j)) return j;
  if (Array.isArray(j?.data)) return j.data;
  return [];
}

export function mapEmpresasMoloni(j: any): EmpresaFornecedor[] {
  const arr = listaMoloni(j);
  return arr
    .map((c: any) => ({
      id: Number(c?.company_id ?? c?.id),
      nome: texto(c?.name ?? c?.nome) || `Empresa ${c?.company_id ?? c?.id ?? ''}`.trim(),
    }))
    .filter((e) => Number.isFinite(e.id));
}

export function mapEmpresasMoloniOn(j: any): EmpresaFornecedor[] {
  const arr = j?.data?.me?.data?.userCompanies;
  if (!Array.isArray(arr)) return [];
  return arr
    .map((c: any) => ({
      id: Number(c?.companyId),
      nome: texto(c?.name) || `Empresa ${c?.companyId ?? ''}`.trim(),
    }))
    .filter((e) => Number.isFinite(e.id));
}

/** Traduz a mensagem de erro do Moloni ON quando falta o módulo de API. */
export function erroPareceApiNaoAtiva(mensagem: string): boolean {
  return /api\s*access|api\s*module|module.*api|api.*(disabled|not enabled|add-on)|sem\s*acesso\s*à\s*api/i.test(mensagem);
}
