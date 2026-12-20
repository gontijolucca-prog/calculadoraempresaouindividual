/**
 * Importação de clientes a partir de ficheiros CSV/TSV/Excel (.xlsx).
 *
 * Serve para trazer a carteira de clientes de outros softwares de faturação
 * ou contabilidade (TOConline, Primavera, Sage, PHC, Moloni, InvoiceXpress,
 * Vendus, …): as colunas são reconhecidas automaticamente por cabeçalhos
 * habituais em PT/EN e o utilizador pode corrigir o mapeamento no ecrã antes
 * de importar. Não depende de nenhuma API desses programas.
 */
import { strFromU8, unzipSync } from 'fflate';
import type { TocCustomerDraft } from './toconline';
import { nifAgrupavel } from './nif';
import { normalizarNome } from './mapaClientes';

export type SoftwareOrigem =
  | 'toconline' | 'primavera' | 'sage' | 'phc' | 'moloni'
  | 'invoicexpress' | 'vendus' | 'outro';

export interface SoftwareImportacao {
  id: SoftwareOrigem;
  nome: string;
  nota: string;
}

export const SOFTWARES_IMPORTACAO: SoftwareImportacao[] = [
  { id: 'toconline', nome: 'TOConline', nota: 'CSV ou Excel exportado' },
  { id: 'primavera', nome: 'Primavera', nota: 'ERP / Professional' },
  { id: 'sage', nome: 'Sage', nota: 'Sage 50 / Objetivo' },
  { id: 'phc', nome: 'PHC', nota: 'PHC CS / Advance' },
  { id: 'moloni', nome: 'Moloni', nota: 'Lista de clientes' },
  { id: 'invoicexpress', nome: 'InvoiceXpress', nota: 'Lista de clientes' },
  { id: 'vendus', nome: 'Vendus', nota: 'Lista de clientes' },
  { id: 'outro', nome: 'Outro / CSV genérico', nota: 'Qualquer ficheiro com cabeçalho' },
];

export function rotuloSoftware(id: SoftwareOrigem): string {
  return SOFTWARES_IMPORTACAO.find((s) => s.id === id)?.nome || 'Outro';
}

export type CampoImportacao =
  | 'nome' | 'nif' | 'email' | 'telefone' | 'telefone2' | 'morada'
  | 'localidade' | 'codigoPostal' | 'regiao' | 'pais' | 'contacto'
  | 'observacoes' | 'website';

export const CAMPOS_IMPORTACAO: Array<{ id: CampoImportacao; label: string; obrigatorio?: boolean }> = [
  { id: 'nome', label: 'Nome / denominação', obrigatorio: true },
  { id: 'nif', label: 'NIF / NIPC' },
  { id: 'email', label: 'Email' },
  { id: 'telefone', label: 'Telefone / telemóvel' },
  { id: 'morada', label: 'Morada' },
  { id: 'localidade', label: 'Localidade' },
  { id: 'codigoPostal', label: 'Código postal' },
  { id: 'regiao', label: 'Distrito / região' },
  { id: 'pais', label: 'País' },
  { id: 'contacto', label: 'Pessoa de contacto' },
  { id: 'telefone2', label: 'Telefone alternativo' },
  { id: 'website', label: 'Website' },
  { id: 'observacoes', label: 'Observações' },
];

export type MapeamentoColunas = Partial<Record<CampoImportacao, number>>;

export interface AnaliseFicheiroClientes {
  ok: true;
  formato: 'csv' | 'tsv' | 'xlsx';
  software: SoftwareOrigem;
  cabecalho: string[];
  linhas: string[][];
  mapeamento: MapeamentoColunas;
  totalLinhas: number;
  avisos: string[];
}

export type ResultadoAnaliseFicheiro = AnaliseFicheiroClientes | { ok: false; erro: string };

function normalizarAlvo(valor: string): string {
  return valor
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const ALIASES: Record<CampoImportacao, string[]> = {
  nome: [
    'nome', 'nome cliente', 'nome do cliente', 'cliente', 'nome comercial', 'designacao',
    'designacao social', 'razao social', 'business name', 'name', 'customer', 'customer name',
    'entidade', 'terceiro', 'nome terceiro', 'utente',
  ],
  nif: [
    'nif', 'nipc', 'numero de contribuinte', 'numero contribuinte', 'num contribuinte',
    'n contribuinte', 'n contribuinte', 'contribuinte', 'nif nipc', 'nif nipc', 'tax registration number',
    'fiscal id', 'fiscal number', 'vat', 'vat number', 'tax id', 'tin', 'nif cliente',
  ],
  email: ['email', 'e mail', 'correio eletronico', 'email principal', 'main email', 'email address'],
  telefone: [
    'telefone', 'telefone principal', 'telemovel', 'telefone movel', 'contacto telefonico',
    'phone', 'phone number', 'mobile', 'mobile number', 'telefone contacto',
  ],
  telefone2: ['telefone 2', 'telefone2', 'telefone alternativo', 'fax', 'phone 2', 'mobile 2'],
  morada: [
    'morada', 'morada principal', 'endereco', 'endereco detalhado', 'address', 'address detail',
    'rua', 'rua numero', 'logradouro', 'endereco completo',
  ],
  localidade: ['localidade', 'cidade', 'concelho', 'city', 'locality', 'localidade principal'],
  codigoPostal: ['codigo postal', 'codigo postal principal', 'cp', 'postcode', 'postal code', 'zip code', 'zipcode', 'cep'],
  regiao: ['regiao', 'distrito', 'distrito regiao', 'region', 'district'],
  pais: ['pais', 'country', 'country iso alpha 2', 'pais iso'],
  contacto: ['contacto', 'pessoa contacto', 'nome contacto', 'contacto principal', 'contact name', 'contact person'],
  observacoes: ['observacoes', 'notas', 'notas internas', 'observacoes internas', 'observations', 'notes'],
  website: ['website', 'site', 'site web', 'url', 'web'],
};

const ALIAS_EXATO: Record<string, CampoImportacao> = (() => {
  const out: Record<string, CampoImportacao> = {};
  for (const campo of Object.keys(ALIASES) as CampoImportacao[]) {
    for (const alias of ALIASES[campo]) {
      const n = normalizarAlvo(alias);
      if (n && out[n] === undefined) out[n] = campo;
    }
  }
  return out;
})();

/** Normaliza um cabeçalho (minúsculas, sem acentos nem pontuação). */
export function normalizarCabecalho(valor: string): string {
  return normalizarAlvo(String(valor ?? ''));
}

function campoPorHeuristica(n: string): CampoImportacao | undefined {
  if (!n) return undefined;
  if (/(codigo\s*postal|postcode|postal\s*code|zip\s*code|zipcode|\bcp\b|cep)/.test(n)) return 'codigoPostal';
  if (/(email|e\s*mail|correio\s*eletronico)/.test(n)) return 'email';
  if (/(fax|telefone\s*2|phone\s*2|telefone\s*alternativo)/.test(n)) return 'telefone2';
  if (/(telefone|telemovel|phone|mobile)/.test(n)) return 'telefone';
  if (/(nif|nipc|contribuinte|fiscal\s*id|fiscal\s*number|vat\s*number|tax\s*id|\btin\b)/.test(n) && !/(motivo|regime|isencao)/.test(n)) return 'nif';
  if (/(pessoa\s*contacto|nome\s*contacto|contact\s*name|contact\s*person|^contacto\b)/.test(n)) return 'contacto';
  if (/(morada|endereco|address|logradouro|\brua\b)/.test(n)) return 'morada';
  if (/(localidade|cidade|concelho|\bcity\b|locality)/.test(n)) return 'localidade';
  if (/(regiao|distrito|region|district)/.test(n)) return 'regiao';
  if (/(pais|country)/.test(n)) return 'pais';
  if (/(observac|notes?\b)/.test(n)) return 'observacoes';
  if (/(website|site\s*web|\burl\b|\bweb\b)/.test(n)) return 'website';
  if (/(nome|designacao|razao\s*social|business\s*name|customer|\bname\b|entidade|terceiro|cliente)/.test(n) && !/(contacto|telefone|email|morada|localidade|contribuinte)/.test(n)) return 'nome';
  return undefined;
}

/** Mapeia automaticamente os cabeçalhos conhecidos para os campos do cliente. */
export function sugerirMapeamento(cabecalho: string[]): MapeamentoColunas {
  const out: MapeamentoColunas = {};
  for (let i = 0; i < cabecalho.length; i++) {
    const n = normalizarCabecalho(cabecalho[i]);
    if (!n) continue;
    const campo = ALIAS_EXATO[n] ?? campoPorHeuristica(n);
    if (campo && out[campo] === undefined) out[campo] = i;
  }
  return out;
}

function contarDelimitador(linha: string, delim: string): number {
  let dentro = false;
  let total = 0;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (dentro && linha[i + 1] === '"') i++;
      else dentro = !dentro;
    } else if (!dentro && ch === delim) total++;
  }
  return total;
}

/** Escolhe o delimitador mais provável a partir das primeiras linhas. */
export function detetarDelimitador(texto: string): string {
  const amostra = texto.split(/\r?\n/).filter((l) => l.trim()).slice(0, 8).join('\n');
  const candidatos = [';', '\t', ',', '|'];
  let melhor = ';';
  let max = -1;
  for (const d of candidatos) {
    const total = contarDelimitador(amostra, d);
    if (total > max) { max = total; melhor = d; }
  }
  return max > 0 ? melhor : ';';
}

/** Parser CSV/TSV com aspas (aspas duplas, `""` para escapar) e quebras dentro de campo. */
export function parseCsv(texto: string, delimitador?: string): string[][] {
  const delim = delimitador || detetarDelimitador(texto);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let dentro = false;
  const input = texto.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (dentro) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++; }
        else dentro = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      dentro = true;
    } else if (ch === delim) {
      row.push(cell); cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((v) => v.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    if (row.some((v) => v.trim() !== '')) rows.push(row);
  }
  return rows;
}

/** UTF-8 com fallback para Windows-1252 (exportações antigas em Portugal). */
export function descodificarTexto(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes).replace(/^\uFEFF/, '');
  }
}

function decodificarXml(valor: string): string {
  return valor
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function letrasParaIndice(letras: string): number {
  let n = 0;
  for (const ch of letras.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

function caminhoFolhaXlsx(zip: Record<string, Uint8Array>): string | null {
  const sheets = Object.keys(zip).filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));
  if (sheets.length === 0) return null;
  try {
    const wb = strFromU8(zip['xl/workbook.xml'] || new Uint8Array());
    const rels = strFromU8(zip['xl/_rels/workbook.xml.rels'] || new Uint8Array());
    const sheetTag = /<sheet\b[^>]*>/i.exec(wb)?.[0] || '';
    const rid = /\br:id="([^"]+)"/i.exec(sheetTag)?.[1] || '';
    const relTag = rid
      ? new RegExp(`<Relationship\\b[^>]*Id="${rid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i').exec(rels)?.[0]
        || new RegExp(`<Relationship\\b[^>]*Target="[^"]*"[^>]*Id="${rid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"[^>]*>`, 'i').exec(rels)?.[0]
      : '';
    const target = relTag ? /\bTarget="([^"]+)"/i.exec(relTag)?.[1] || '' : '';
    if (target) {
      const limpo = target.replace(/^\//, '');
      const caminho = limpo.startsWith('xl/') ? limpo : `xl/${limpo.replace(/^\.\.\//, '')}`;
      if (zip[caminho]) return caminho;
    }
  } catch { /* usa a primeira folha encontrada */ }
  return sheets.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))[0];
}

/** Lê a primeira folha de um .xlsx (ZIP+XML) como matriz de texto. */
export function parseXlsx(bytes: Uint8Array): string[][] {
  let zip: Record<string, Uint8Array>;
  try { zip = unzipSync(bytes); } catch { throw new Error('O ficheiro Excel não é um .xlsx válido.'); }
  const sheetPath = caminhoFolhaXlsx(zip);
  if (!sheetPath) throw new Error('O ficheiro Excel não tem folhas legíveis.');
  const shared: string[] = [];
  if (zip['xl/sharedStrings.xml']) {
    const xml = strFromU8(zip['xl/sharedStrings.xml']);
    const reSi = /<si\b[^>]*>([\s\S]*?)<\/si>/gi;
    let m: RegExpExecArray | null;
    while ((m = reSi.exec(xml))) {
      const partes: string[] = [];
      const reT = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
      let t: RegExpExecArray | null;
      while ((t = reT.exec(m[1]))) partes.push(decodificarXml(t[1]));
      shared.push(partes.join(''));
    }
  }
  const xml = strFromU8(zip[sheetPath]);
  const rows: string[][] = [];
  const reRow = /<row\b[^>]*>([\s\S]*?)<\/row>/gi;
  let rm: RegExpExecArray | null;
  while ((rm = reRow.exec(xml))) {
    const cells: string[] = [];
    const reCell = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gi;
    let cm: RegExpExecArray | null;
    while ((cm = reCell.exec(rm[1]))) {
      const attrs = cm[1] || '';
      const body = cm[2] || '';
      const ref = /\br="([A-Z]+)\d+"/i.exec(attrs)?.[1] || '';
      const tipo = /\bt="([^"]+)"/i.exec(attrs)?.[1] || '';
      let valor = '';
      if (tipo === 'inlineStr') {
        const reT = /<t\b[^>]*>([\s\S]*?)<\/t>/gi;
        let tm: RegExpExecArray | null;
        while ((tm = reT.exec(body))) valor += decodificarXml(tm[1]);
      } else {
        const v = /<v\b[^>]*>([\s\S]*?)<\/v>/i.exec(body)?.[1] ?? '';
        if (tipo === 's') {
          const idx = Number(v);
          valor = Number.isInteger(idx) ? (shared[idx] ?? '') : '';
        } else if (tipo === 'b') {
          valor = v.trim() === '1' ? 'VERDADEIRO' : 'FALSO';
        } else {
          valor = decodificarXml(v);
        }
      }
      const idx = ref ? letrasParaIndice(ref) : cells.length;
      while (cells.length < idx) cells.push('');
      cells[idx] = valor.trim();
    }
    if (cells.some((c) => c.trim() !== '')) rows.push(cells);
  }
  return rows;
}

function escolherLinhaCabecalho(linhas: string[][]): { indice: number; mapeamento: MapeamentoColunas } {
  let melhor = { indice: 0, mapeamento: sugerirMapeamento(linhas[0] ?? []), score: -1 };
  const limite = Math.min(linhas.length, 8);
  for (let i = 0; i < limite; i++) {
    const mapeamento = sugerirMapeamento(linhas[i]);
    const campos = Object.keys(mapeamento).length;
    const score = campos + (mapeamento.nome !== undefined ? 3 : 0) + (mapeamento.nif !== undefined ? 2 : 0);
    if (score > melhor.score) melhor = { indice: i, mapeamento, score };
  }
  return { indice: melhor.indice, mapeamento: melhor.mapeamento };
}

/**
 * Lê um ficheiro de clientes de qualquer software suportado.
 * .xlsx é lido como ZIP; .csv/.tsv/.txt usa deteção de delimitador e encoding.
 */
export function analisarFicheiroClientes(
  nomeArquivo: string,
  bytes: Uint8Array,
  software: SoftwareOrigem = 'outro',
): ResultadoAnaliseFicheiro {
  if (!bytes || bytes.length === 0) return { ok: false, erro: 'O ficheiro está vazio.' };
  if (bytes.length > 15_000_000) return { ok: false, erro: 'O ficheiro é demasiado grande (máximo 15 MB).' };
  const ext = (nomeArquivo.split('.').pop() || '').toLowerCase();
  const assinaturaZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  let linhas: string[][];
  let formato: AnaliseFicheiroClientes['formato'];
  if (ext === 'xlsx' || (assinaturaZip && ext !== 'csv')) {
    try { linhas = parseXlsx(bytes); } catch (e) {
      return { ok: false, erro: e instanceof Error ? e.message : 'Não foi possível ler o ficheiro Excel.' };
    }
    formato = 'xlsx';
  } else {
    if (ext === 'xls') return { ok: false, erro: 'O formato .xls antigo não é suportado. No software, exporte como CSV ou Excel (.xlsx).' };
    const texto = descodificarTexto(bytes);
    const delim = detetarDelimitador(texto);
    linhas = parseCsv(texto, delim);
    formato = delim === '\t' ? 'tsv' : 'csv';
  }
  linhas = linhas.filter((r) => r.some((v) => String(v ?? '').trim() !== ''));
  if (linhas.length === 0) return { ok: false, erro: 'O ficheiro não tem linhas para importar.' };
  const cab = escolherLinhaCabecalho(linhas);
  const cabecalho = (linhas[cab.indice] || []).map((v) => String(v ?? '').trim());
  const dados = linhas.slice(cab.indice + 1);
  const avisos: string[] = [];
  if (dados.length > 10_000) {
    avisos.push('O ficheiro tem mais de 10 000 linhas; só serão importadas as primeiras 10 000.');
    dados.length = 10_000;
  }
  if (cab.mapeamento.nome === undefined) {
    avisos.push('Não foi reconhecida a coluna do nome. Indique-a no mapeamento abaixo.');
  }
  return {
    ok: true,
    formato,
    software,
    cabecalho,
    linhas: dados,
    mapeamento: cab.mapeamento,
    totalLinhas: dados.length,
    avisos,
  };
}

function limparCelula(valor: unknown): string {
  return String(valor ?? '').replace(/\u00A0/g, ' ').replace(/\s+/g, ' ').trim();
}

function limparNif(valor: unknown): string {
  let s = limparCelula(valor).replace(/^['\s]+/, '').replace(/\.0+$/, '');
  if (/^\d+(?:[.,]\d+)?e\+\d+$/i.test(s)) {
    try { s = BigInt(Math.round(Number(s.replace(',', '.')))).toString(); } catch { /* mantém */ }
  }
  return nifAgrupavel(s) ?? '';
}

export interface ResultadoMapeamentoClientes {
  clientes: TocCustomerDraft[];
  totalLinhas: number;
  ignoradasVazias: number;
  semNome: number;
}

/** Converte as linhas do ficheiro em clientes usando o mapeamento de colunas. */
export function mapearClientes(
  analise: AnaliseFicheiroClientes,
  mapeamento: MapeamentoColunas = analise.mapeamento,
): ResultadoMapeamentoClientes {
  const clientes: TocCustomerDraft[] = [];
  let ignoradasVazias = 0;
  let semNome = 0;
  const get = (row: string[], campo: CampoImportacao): string => {
    const idx = mapeamento[campo];
    return idx === undefined ? '' : limparCelula(row[idx]);
  };
  for (const row of analise.linhas) {
    const nome = get(row, 'nome');
    const nif = limparNif(mapeamento.nif === undefined ? '' : row[mapeamento.nif ?? -1]);
    const email = get(row, 'email');
    const telefone = get(row, 'telefone');
    const telefone2 = get(row, 'telefone2');
    const morada = get(row, 'morada');
    const localidade = get(row, 'localidade');
    const codigoPostal = get(row, 'codigoPostal');
    const regiao = get(row, 'regiao');
    const pais = get(row, 'pais');
    const contacto = get(row, 'contacto');
    const website = get(row, 'website');
    const observacoes = get(row, 'observacoes');
    if (!nome && !nif && !email && !telefone && !morada && !localidade && !codigoPostal && !regiao && !pais && !contacto && !website && !observacoes) {
      ignoradasVazias++;
      continue;
    }
    if (!normalizarNome(nome)) semNome++;
    clientes.push({
      nome: nome.slice(0, 200),
      nif,
      ...(email ? { email: email.toLowerCase() } : {}),
      ...(telefone ? { telefone } : {}),
      ...(telefone2 ? { telefone2 } : {}),
      ...(website ? { website } : {}),
      ...(morada ? { morada } : {}),
      ...(localidade ? { localidade } : {}),
      ...(codigoPostal ? { codigoPostal } : {}),
      ...(regiao ? { regiao } : {}),
      ...(pais ? { pais: pais.length <= 3 ? pais.toUpperCase() : pais } : {}),
      ...(contacto ? { contacto } : {}),
      ...(observacoes ? { observacoes } : {}),
      origemImportacao: `Ficheiro ${rotuloSoftware(analise.software)}`,
    });
  }
  return { clientes, totalLinhas: analise.totalLinhas, ignoradasVazias, semNome };
}

export type EstadoClienteImportacao = 'novo' | 'existe' | 'repetido' | 'sem-nome';

export interface ClienteAvaliado {
  indice: number;
  cliente: TocCustomerDraft;
  estado: EstadoClienteImportacao;
  chave: string;
}

/**
 * Classifica cada cliente da lista face à carteira atual e aos restantes da
 * própria importação. Clientes sem NIF só são considerados novos se o nome
 * ainda não existir e não se repetir dentro do lote.
 */
export function estadoClientesImportacao(
  clientes: TocCustomerDraft[],
  existingNifs: Set<string>,
  existingNames: Set<string> = new Set(),
): ClienteAvaliado[] {
  const nifsVistos = new Set<string>();
  const nomesVistos = new Set<string>();
  return clientes.map((cliente, indice) => {
    const nomeChave = normalizarNome(cliente.nome);
    const nif = nifAgrupavel(cliente.nif) ?? '';
    const chave = nif || nomeChave;
    if (!nomeChave) return { indice, cliente, estado: 'sem-nome', chave };
    if (nif) {
      if (existingNifs.has(nif)) return { indice, cliente, estado: 'existe', chave };
      if (nifsVistos.has(nif)) return { indice, cliente, estado: 'repetido', chave };
      nifsVistos.add(nif);
      return { indice, cliente, estado: 'novo', chave };
    }
    if (existingNames.has(nomeChave)) return { indice, cliente, estado: 'existe', chave };
    if (nomesVistos.has(nomeChave)) return { indice, cliente, estado: 'repetido', chave };
    nomesVistos.add(nomeChave);
    return { indice, cliente, estado: 'novo', chave };
  });
}
