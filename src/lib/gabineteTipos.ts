/**
 * Gabinete — tipos, catálogo de obrigações, pilares dos mapas e sincronização
 * de metadados (extraído de gabinete.ts; ver gabineteInfra.ts para a camada
 * de persistência).
 */
import { doc, setDoc, onSnapshot, type Unsubscribe } from 'firebase/firestore';
import { db } from './firebase';
import { loadFromStorage, saveToStorage } from './storage';
import { logAudit } from './audit';
import { getGabineteOfficeId } from './gabineteInfra';
import { backendEmCache, enviarOps, lerBackend, prepararPayloadD1, type BackendNome } from './dataClient';
import { assinarMeta } from './syncEngine';
// Pilares por cliente persistem via upsertCliente do CRUD (gabinete.ts) — circular só de funções.
import { listClientesCache, upsertCliente } from './gabinete';

export interface ContactoQuadro {
  id: string;
  nome: string;
  cargo?: string; // ex: Gerente, TOC, Administrativo
  email?: string;
  telefone?: string;
  nif?: string;
  principal?: boolean;
}

// Cliente 360 — espelho leve do EmpresaRecord + gestão
export type ClienteEstado = 'ativo' | 'arquivado';
export type ClienteRegimeIva = 'isencao53' | 'trimestral' | 'mensal';
export type ClienteTipoEntidade = 'ENI' | 'LDA' | 'UNIPESSOAL' | 'OUTRO';
export interface GabineteCliente {
  id: string;
  nome: string;
  nif: string; // 9 dígitos
  email?: string;
  telefone?: string;
  tipoEntidade: ClienteTipoEntidade;
  regimeIva: ClienteRegimeIva;
  regimeContab?: 'simplificado' | 'organizada' | 'nao_aplicavel';
  territorio?: 'continente' | 'madeira' | 'acores';
  municipio?: string;
  caes?: string;
  caeDescricao?: string;
  /** CAE secundários (além do principal). Sem limite legal; a app sugere até 3. */
  caesSecundarios?: string[];
  regimeIrc?: 'geral' | 'simplificado' | 'transparencia';
  tipoSociedade?: string;
  gerentes?: string[];
  nrTrabalhadores?: number;
  inicioAtividade?: number;
  responsavelInterno?: { nome: string; initials: string };
  apoioAdministrativo?: { nome: string; initials: string };
  supervisor?: { nome: string; initials: string };
  orientacoes?: string;
  situacaoAtual?: { texto: string; cor: 'red' | 'green' | 'orange' }[];
  faturacaoAnual?: number;
  responsavelId?: string; // colaborador
  apoioId?: string;
  supervisorId?: string;
  estado: ClienteEstado;
  tags?: string[];
  empresaId?: string; // link para EmpresaRecord existente
  observacoes?: string;
  /** IUC e IMI deste cliente: cada veículo/prédio gera alertas anuais. */
  encargosAnuais?: EncargoAnual[];
  // Fase 1 — novos campos
  contactos?: ContactoQuadro[];
  alertas?: {
    iuc?: number; // ms timestamp do próximo vencimento
    imi?: number;
    seguros?: number;
    certidaoPermanente?: number;
  };
  projectos?: string[];
  avencaMensal?: number;
  avencaPeriodicidade?: 'mensal' | 'trimestral' | 'anual';
  /** Obrigações fiscais ativas deste cliente (ids do OBRIGACOES_CATALOGO). Ausente = todas. */
  obrigacoesAtivas?: string[];
  /** Pilares próprios dos mapas (copy-on-write do catálogo global). Ausente = usa o global. */
  mapas?: { controlo?: PilarCliente[]; rh?: PilarCliente[] };
  /** NIFs encontrados nas cópias fundidas (para confirmar qual é o correto). */
  nifsAlternativos?: string[];
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  deletedAt?: number;
}

// ——— Visão Geral — novas coleções por cliente ———
export interface ContactoGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  nome: string;
  cargo?: string;
  telefone?: string;
  email?: string;
  initials?: string;
  isGerente?: boolean;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}
export interface AlertaGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  texto: string;
  vencimento?: number; // ms — prazo do alerta
  estado?: 'aberto' | 'resolvido'; // ausente em docs antigos = aberto
  resolvidoEm?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

/** Encargo anual do cliente (IUC por veículo, IMI por prédio). */
export interface EncargoAnual {
  id: string;
  tipo: 'iuc' | 'imi';
  /** Matrícula (IUC) ou identificação do prédio (IMI). */
  descricao: string;
  /** IUC: mês do aniversário da matrícula (1-12). */
  mesMatricula?: number;
  /** Valor anual estimado, em euros (decide as prestações de 2027/2028). */
  valor?: number;
  ativo?: boolean;
}
export interface OcorrenciaGabinete {
  id: string;
  clienteId: string;
  clienteNome?: string;
  data: number;
  autorNome: string;
  autorInitials: string;
  descricao: string;
  createdAt: number;
  deletedAt?: number;
}

// Tarefa / Obrigação
export type TarefaEstado = 'todo' | 'doing' | 'done' | 'atrasada';
export type TarefaTipo = 'tarefa' | 'obrigacao' | 'lembrete';
export type TarefaPrioridade = 'baixa' | 'media' | 'alta' | 'urgente';
export interface Tarefa {
  id: string;
  titulo: string;
  descricao?: string;
  tipo: TarefaTipo;
  estado: TarefaEstado;
  prioridade: TarefaPrioridade;
  clienteId?: string;
  clienteNome?: string;
  responsavelId?: string;
  responsavelNome?: string;
  dataVencimento?: number; // ms
  /** Hora do lembrete no formato HH:MM (24h); opcional. */
  horaVencimento?: string;
  dataConclusao?: number;
  recorrencia?: 'unica' | 'mensal' | 'trimestral' | 'anual';
  origem: 'manual' | 'obrigacao_auto';
  createdAt: number;
  updatedAt: number;
  createdBy?: string;
  /** Tarefa concluída movida para o arquivo (desaparece do kanban). */
  arquivada?: boolean;
  // compat: campo antigo
  tags?: string[];
  deletedAt?: number;
}

// Obrigação fiscal — catálogo + instância por cliente/periodo
export type ObrigacaoEstado = 'pendente' | 'entregue' | 'atrasada' | 'dispensada' | 'nao_aplica';
export type ObrigacaoTipo = 'iva' | 'ppc' | 'ies' | 'modelo22' | 'ss' | 'retencao' | 'dossier' | 'outro';

// Catálogo único de obrigações fiscais do Quadro Resumo (PEC abolido — sem entrada 'pec').
// Usado pelo Quadro, pela ficha do cliente e pela geração automática — uma só fonte.
export interface ObrigacaoDef { id: string; label: string; tipos: ObrigacaoTipo[] }
export const OBRIGACOES_CATALOGO_DEFAULT: ObrigacaoDef[] = [
  { id: 'modelo44', label: 'Modelo 44', tipos: ['modelo22', 'dossier'] },
  { id: 'saft', label: 'Envio SAFT', tipos: ['dossier', 'outro'] },
  { id: 'iva', label: 'IVA', tipos: ['iva'] },
  { id: 'ies', label: 'IES', tipos: ['ies'] },
  { id: 'modelo10', label: 'Modelo 10', tipos: ['retencao'] },
  { id: 'dmr', label: 'DMR', tipos: ['retencao', 'ss'] },
  { id: 'ss', label: 'Segurança Social', tipos: ['ss'] },
];
// Compat: export legado mantém default para imports antigos; novo código usa getCatalogo()
export const OBRIGACOES_CATALOGO: ObrigacaoDef[] = OBRIGACOES_CATALOGO_DEFAULT;

// ─── Meta (catálogos + filtros) — persistência real + leitura live ───────────
// Estes 6 documentos gravavam em Firestore mas nunca eram lidos de volta: num
// browser novo (ou depois de limpar o cache) pilares e filtros desapareciam.
// Agora há subscrição live de `gabinete/{officeId}/meta/*` (ver startGabineteMetaSync).
export type MetaDocName =
  | 'catalogoObrigacoes' | 'catalogoMapaControlo' | 'catalogoMapaRH'
  | 'quadroVisiveis' | 'mapaControloVisiveis' | 'mapaRHVisiveis';

const META_EVENTOS: Record<MetaDocName, string> = {
  catalogoObrigacoes: 'estudo360:catalogo-updated',
  catalogoMapaControlo: 'estudo360:mapa-controlo-updated',
  catalogoMapaRH: 'estudo360:mapa-rh-updated',
  quadroVisiveis: 'estudo360:quadro-visiveis-updated',
  mapaControloVisiveis: 'estudo360:mapa-controlo-visiveis-updated',
  mapaRHVisiveis: 'estudo360:mapa-rh-visiveis-updated',
};
const META_DOCS = Object.keys(META_EVENTOS) as MetaDocName[];
const ehVisiveis = (n: MetaDocName) => n.endsWith('Visiveis');

function metaLsKey(n: MetaDocName): string {
  try { return `gabinete:${getGabineteOfficeId()}:${n}`; } catch { return `gabinete:shared:${n}`; }
}
function metaTsLsKey(n: MetaDocName): string { return `${metaLsKey(n)}:ts`; }

/** Lê o valor meta em localStorage (array; null = nunca gravado neste browser). */
function readMetaLs<T>(n: MetaDocName): T[] | null {
  try {
    const raw = localStorage.getItem(metaLsKey(n));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : null;
  } catch { return null; }
}

/**
 * Zero visíveis explícito: `null` (nunca gravado / lista vazia antiga) = todas;
 * `[]` = nenhuma. Como o formato antigo gravava [] para "todas", o zero é
 * guardado com este sentinela e normalizado para [] só na leitura.
 */
export const VISIVEIS_NENHUMA = '__zero__';

function normalizeVisiveis(ids: unknown): string[] | null {
  if (!Array.isArray(ids)) return null;
  const clean = ids.filter((x): x is string => typeof x === 'string');
  if (clean.includes(VISIVEIS_NENHUMA)) return [];
  return clean.length ? clean : null;
}

/** null → [] antigo ("todas"); [] → sentinela ("nenhuma"); resto igual. */
function paraGravarVisiveis(ids: string[] | null): string[] {
  if (ids === null) return [];
  return ids.length ? ids : [VISIVEIS_NENHUMA];
}

function dispatchMeta(n: MetaDocName, list: unknown[] | null): void {
  try {
    const detail = ehVisiveis(n) ? { ids: normalizeVisiveis(list) } : { items: list ?? [] };
    window.dispatchEvent(new CustomEvent(META_EVENTOS[n], { detail } as unknown as Event));
  } catch {}
}

/** Empurra um valor local para o servidor (Firestore ou D1; sem tocar em localStorage/eventos). */
function pushMeta(n: MetaDocName, list: unknown[]): void {
  try {
    const officeId = getGabineteOfficeId();
    const payload = ehVisiveis(n) ? { ids: list } : { items: list };
    const gravarFirestore = () => {
      try {
        setDoc(doc(db, `gabinete/${officeId}/meta`, n), { ...payload, updatedAt: Date.now(), _updatedAt: Date.now() } as unknown as Record<string, unknown>, { merge: true }).catch(()=>{});
      } catch {}
    };
    const gravarD1 = () => {
      if (!officeId || officeId === 'shared') return;
      // Sem serverTimestamp nem _updatedAtServer no corpo D1; `_updatedAt` numérico mantém o LWW.
      const dados = prepararPayloadD1({ ...payload, updatedAt: Date.now() });
      void enviarOps(officeId, [{ kind: 'set', col: 'meta', id: n, data: dados }]).catch(() => {});
    };
    const emCache = backendEmCache(officeId);
    if (emCache === 'd1') { gravarD1(); return; }
    if (emCache === 'firestore') { gravarFirestore(); return; }
    void lerBackend(officeId).then((b) => { if (b === 'd1') gravarD1(); else gravarFirestore(); }).catch(() => gravarFirestore());
  } catch {}
}

/** Grava meta nos 3 sítios: localStorage + Firestore + evento para a UI. */
export function writeMeta(n: MetaDocName, list: unknown[]): void {
  try {
    localStorage.setItem(metaLsKey(n), JSON.stringify(list));
    localStorage.setItem(metaTsLsKey(n), String(Date.now()));
  } catch {}
  dispatchMeta(n, list);
  pushMeta(n, list);
}

/** Aplica um doc meta remoto (Firestore ou D1) — lógica comum às duas origens. */
function aplicarMetaRemota(
  name: MetaDocName,
  data: { items?: unknown[]; ids?: unknown[]; _updatedAt?: number } | null | undefined,
): void {
  const local = readMetaLs<unknown>(name);
  // sem doc remoto: empurra o que existe localmente (nada se perde)
  if (!data) { if (local && local.length) pushMeta(name, local); return; }
  const incoming = ehVisiveis(name) ? data.ids : data.items;
  if (!Array.isArray(incoming)) return;
  if (JSON.stringify(incoming) === (local ? JSON.stringify(local) : null)) return;
  const localTs = Number(localStorage.getItem(metaTsLsKey(name)) || 0);
  const remoteTs = Number(data._updatedAt || 0);
  // remoto mais antigo do que uma alteração local ainda não sincronizada:
  // mantém o local e volta a empurrá-lo
  if (local && local.length && localTs && remoteTs && remoteTs < localTs) { pushMeta(name, local); return; }
  try {
    localStorage.setItem(metaLsKey(name), JSON.stringify(incoming));
    localStorage.setItem(metaTsLsKey(name), String(Math.max(localTs, remoteTs) || Date.now()));
  } catch {}
  dispatchMeta(name, incoming);
}

/** Liga a leitura live dos 6 docs meta (Firestore ou D1). Devolve a função que desliga. */
export function startGabineteMetaSync(): Unsubscribe {
  const unsubs: Unsubscribe[] = [];
  let cancelado = false;
  const gid = getGabineteOfficeId();
  const iniciar = (backend: BackendNome) => {
    if (cancelado) return;
    if (backend === 'd1') {
      for (const name of META_DOCS) {
        try {
          const unsub = assinarMeta(name, (data) => {
            aplicarMetaRemota(name, (data ?? undefined) as { items?: unknown[]; ids?: unknown[]; _updatedAt?: number } | undefined);
          });
          unsubs.push(unsub);
        } catch (e) {
          console.warn(`[gabinete] meta ${name} subscribe D1 falhou:`, e);
        }
      }
      return;
    }
    for (const name of META_DOCS) {
      try {
        const ref = doc(db, `gabinete/${gid}/meta`, name);
        const unsub = onSnapshot(ref, (snap) => {
          aplicarMetaRemota(name, snap.data() as { items?: unknown[]; ids?: unknown[]; _updatedAt?: number } | undefined);
        }, (err) => console.warn(`[gabinete] meta ${name} onSnapshot:`, err));
        unsubs.push(unsub);
      } catch (e) {
        console.warn(`[gabinete] meta ${name} subscribe falhou:`, e);
      }
    }
  };
  const emCache = backendEmCache(gid);
  if (emCache === 'd1') iniciar('d1');
  else if (emCache === 'firestore') iniciar('firestore');
  else {
    void lerBackend(gid)
      .then((b) => iniciar(b))
      .catch(() => iniciar('firestore'));
  }
  return () => {
    cancelado = true;
    for (const u of unsubs.splice(0)) { try { u(); } catch {} }
  };
}

// ─── Catálogo persistente (localStorage + Firestore meta) ────────────────────
export function getCatalogo(): ObrigacaoDef[] {
  const parsed = readMetaLs<ObrigacaoDef>('catalogoObrigacoes');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown) => x && typeof (x as ObrigacaoDef).id === 'string' && typeof (x as ObrigacaoDef).label === 'string' && Array.isArray((x as ObrigacaoDef).tipos));
    if (valid.length) return valid;
  }
  return [...OBRIGACOES_CATALOGO_DEFAULT];
}
export function setCatalogo(list: ObrigacaoDef[]): void {
  const clean = list.filter(x => x && typeof x.id === 'string' && typeof x.label === 'string');
  writeMeta('catalogoObrigacoes', clean);
}
export async function addCatalogoDef(label: string): Promise<ObrigacaoDef> {
  const cleanLabel = label.trim();
  if (!cleanLabel) throw new Error('Nome vazio');
  if (cleanLabel.length > 40) throw new Error('Nome muito longo (máx 40)');
  const cur = getCatalogo();
  const slug = cleanLabel.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,24) || `obr_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===slug)) throw new Error('Já existe obrigação com esse id');
  if (cur.some(c=>c.label.toLowerCase()===cleanLabel.toLowerCase())) throw new Error('Já existe obrigação com esse nome');
  const def: ObrigacaoDef = { id: slug, label: cleanLabel, tipos: ['outro'] as ObrigacaoTipo[] };
  const next = [...cur, def];
  setCatalogo(next);
  // Propaga aos clientes e ao filtro global: sem isto, um cliente com lista
  // explícita de obrigações nunca mostraria a linha nova no quadro.
  try {
    for (const cli of listClientesCache()) {
      const ativas = [...new Set([...getObrigacoesAtivas(cli), slug])];
      await upsertCliente({ ...cli, obrigacoesAtivas: ativas });
    }
  } catch {}
  try {
    const vis = getQuadroVisiveis();
    if (vis && !vis.includes(slug)) setQuadroVisiveis([...vis, slug]);
  } catch {}
  try { logAudit('add_catalogo', cleanLabel, { id: slug }); } catch {}
  return def;
}
export async function deleteCatalogoDef(id: string): Promise<void> {
  const cur = getCatalogo();
  if (cur.length <= 1) throw new Error('Tem de ficar pelo menos uma obrigação');
  const next = cur.filter(c=>c.id!==id);
  if (next.length===cur.length) throw new Error('Não encontrada');
  setCatalogo(next);
  try {
    const clientes = listClientesCache();
    for (const cli of clientes) {
      if (cli.obrigacoesAtivas?.includes(id)) {
        const cleaned = cli.obrigacoesAtivas.filter(x=>x!==id);
        await upsertCliente({ ...cli, obrigacoesAtivas: cleaned });
      }
    }
  } catch {}
  try { logAudit('delete_catalogo', id); } catch {}
}
export function resetCatalogo(): void { setCatalogo([...OBRIGACOES_CATALOGO_DEFAULT]); try { logAudit('reset_catalogo', `${OBRIGACOES_CATALOGO_DEFAULT.length} itens`); } catch {} }

// ─── Mapas — catálogos persistentes dos pilares ──────────────────────────────
export interface MapaPilarDef { id: string; labelShort: string; labelFull: string; tipos: ObrigacaoTipo[] }
/** Pilar no contexto de um cliente: pode ser desligado sem apagar. */
export interface PilarCliente extends MapaPilarDef { ativo: boolean }
export const MAPA_CONTROLO_DEFAULT: MapaPilarDef[] = [
  { id:'docfalta',  labelShort:'Gestão Doc.',  labelFull:'Gestão Doc. em Falta',     tipos:['dossier','outro'] },
  { id:'vendas',    labelShort:'Vendas',       labelFull:'Vendas/Recebimentos',      tipos:['iva','dossier'] },
  { id:'compras',   labelShort:'Compras',      labelFull:'Compras/Pagamentos',       tipos:['iva','dossier'] },
  { id:'salarios',  labelShort:'Salários',     labelFull:'Interface Salários',       tipos:['retencao','ss'] },
  { id:'aft',       labelShort:'AFT',          labelFull:'AFT - Aquisição/Alienação',tipos:['dossier','outro'] },
  { id:'banco',     labelShort:'Banco',        labelFull:'Rec. Bancária',            tipos:['dossier','outro'] },
  { id:'balancete', labelShort:'Balancete',    labelFull:'Verificação do Balancete Analítico', tipos:['ies','modelo22','dossier'] },
];
export const MAPA_RH_DEFAULT: MapaPilarDef[] = [
  { id:'salarios',   labelShort:'Salários',    labelFull:'Salários',                         tipos:['retencao','ss'] },
  { id:'ticket',     labelShort:'Ticket',      labelFull:'Carregamento Ticket',              tipos:['dossier','outro'] },
  { id:'irs_guia',   labelShort:'Guia IRS',    labelFull:'Guia de IRS/Retenções (Pessoal, indep, rendas)', tipos:['retencao','dossier'] },
  { id:'dmr_at',     labelShort:'DMR-AT',      labelFull:'DMR - AT',                         tipos:['retencao'] },
  { id:'dmr_ss',     labelShort:'DMR-SS',      labelFull:'DMR - SS',                         tipos:['ss'] },
  { id:'pagamentos', labelShort:'Pagamentos',  labelFull:'Pagamentos Encargos Mensais SS + Retenções', tipos:['ss','retencao'] },
];
export function getMapaControloPilares(): MapaPilarDef[] {
  const parsed = readMetaLs<MapaPilarDef>('catalogoMapaControlo');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown)=> x && typeof (x as MapaPilarDef).id==='string' && typeof (x as MapaPilarDef).labelShort==='string');
    if (valid.length) return valid;
  }
  return [...MAPA_CONTROLO_DEFAULT];
}
export function setMapaControloPilares(list: MapaPilarDef[]): void {
  const clean = list.filter(x=> x && typeof x.id==='string' && typeof x.labelShort==='string');
  writeMeta('catalogoMapaControlo', clean);
}
export async function addMapaControloPilar(labelShort: string, labelFull?: string): Promise<MapaPilarDef> {
  const s = labelShort.trim(); if (!s) throw new Error('Nome curto vazio'); if (s.length>28) throw new Error('Nome curto máx 28');
  const f = (labelFull?.trim() || s);
  const cur = getMapaControloPilares();
  const id = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22) || `pilar_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===id)) throw new Error('Já existe pilar com esse id');
  if (cur.some(c=>c.labelShort.toLowerCase()===s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: MapaPilarDef = { id, labelShort: s, labelFull: f, tipos: ['outro'] };
  setMapaControloPilares([...cur, def]);
  try { const vis = getMapaControloVisiveis(); if (vis && !vis.includes(def.id)) setMapaControloVisiveis([...vis, def.id]); } catch {}
  try { logAudit('add_mapa_controlo', s, { id }); } catch {}
  return def;
}
/** Remove pilares apagados da lista própria do cliente (se a tinha). Puro — não grava. */
export function removerPilaresDeCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh', ids: string[]): GabineteCliente | null {
  const propria = cli.mapas?.[mapa];
  if (!propria || !propria.length) return null;
  const set = new Set(ids);
  if (!propria.some(p => set.has(p.id))) return null;
  const next = propria.filter(p => !set.has(p.id));
  return { ...cli, mapas: { ...(cli.mapas || {}), [mapa]: next } };
}
async function limparPilaresDosClientes(mapa: 'controlo' | 'rh', ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    for (const cli of listClientesCache()) {
      const limpo = removerPilaresDeCliente(cli, mapa, ids);
      if (limpo) await upsertCliente(limpo);
    }
  } catch {}
}
export async function deleteMapaControloPilar(id: string): Promise<void> {
  const cur = getMapaControloPilares(); if (cur.length<=1) throw new Error('Tem de ficar pelo menos um pilar'); const next=cur.filter(c=>c.id!==id); if(next.length===cur.length) throw new Error('Não encontrado'); setMapaControloPilares(next);
  await limparPilaresDosClientes('controlo', [id]);
  try { logAudit('delete_mapa_controlo', id); } catch {}
}
export async function resetMapaControloPilares(): Promise<void> {
  const cur = getMapaControloPilares();
  const ids = new Set(MAPA_CONTROLO_DEFAULT.map(p => p.id));
  setMapaControloPilares([...MAPA_CONTROLO_DEFAULT]);
  await limparPilaresDosClientes('controlo', cur.map(p => p.id).filter(id => !ids.has(id)));
  try { logAudit('reset_mapa_controlo', `${MAPA_CONTROLO_DEFAULT.length} itens`); } catch {}
}
export function getMapaControloVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('mapaControloVisiveis')); }
export function setMapaControloVisiveis(ids: string[] | null): void { writeMeta('mapaControloVisiveis', paraGravarVisiveis(ids)); }
export function getMapaRHVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('mapaRHVisiveis')); }
export function setMapaRHVisiveis(ids: string[] | null): void { writeMeta('mapaRHVisiveis', paraGravarVisiveis(ids)); }
export function getMapaRHPilares(): MapaPilarDef[] {
  const parsed = readMetaLs<MapaPilarDef>('catalogoMapaRH');
  if (parsed && parsed.length) {
    const valid = parsed.filter((x: unknown)=> x && typeof (x as MapaPilarDef).id==='string' && typeof (x as MapaPilarDef).labelShort==='string');
    if (valid.length) return valid;
  }
  return [...MAPA_RH_DEFAULT];
}
// ─── Pilares por cliente (mapas RH/Controlo) ─────────────────────────────────
// Cliente sem `mapas.<mapa>` usa o catálogo global. Ao editar pela primeira vez,
// copia o global para o cliente (copy-on-write) — os outros não mudam.
export function getPilaresCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh'): PilarCliente[] {
  const globais = mapa === 'controlo' ? getMapaControloPilares() : getMapaRHPilares();
  const visiveis = mapa === 'controlo' ? getMapaControloVisiveis() : getMapaRHVisiveis();
  const propria = cli.mapas?.[mapa];
  if (propria && propria.length) {
    const meus = propria.filter(p => p && typeof p.id === 'string' && typeof p.labelShort === 'string')
      .map(p => ({ ...p, ativo: p.ativo !== false }));
    // Pilar novo no gabinete TEM de aparecer em todos, mesmo nos clientes que
    // já têm lista própria (copy-on-write). Sem isto, adicionar um pilar ao
    // mapa nunca chegava a essas empresas. Os desligados continuam na lista
    // (removePilarCliente marca ativo:false nos globais) e não voltam.
    const ids = new Set(meus.map(p => p.id));
    const emFalta = globais.filter(g => !ids.has(g.id))
      .map(g => ({ ...g, ativo: visiveis === null || visiveis.includes(g.id) }));
    return [...meus, ...emFalta];
  }
  return globais.map(p => ({ ...p, ativo: visiveis === null || visiveis.includes(p.id) }));
}

export async function setPilaresCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', lista: PilarCliente[],
): Promise<GabineteCliente> {
  const clean = lista
    .filter(p => p && typeof p.id === 'string' && typeof p.labelShort === 'string' && p.labelShort.trim())
    .map(p => ({ ...p, labelShort: p.labelShort.trim(), labelFull: (p.labelFull || p.labelShort).trim() }));
  const next = await upsertCliente({ ...cli, mapas: { ...(cli.mapas || {}), [mapa]: clean } });
  try { logAudit('save_pilares_cliente', `${cli.nome}: ${mapa} (${clean.filter(p=>p.ativo).length} ativos)`, { mapa, ids: clean.map(p=>p.id) }, cli.id); } catch {}
  return next;
}

function slugPilar(label: string, existentes: PilarCliente[]): string {
  const base = label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 22) || `pilar_${Date.now().toString(36)}`;
  let id = base; let n = 2;
  while (existentes.some(p => p.id === id)) id = `${base}_${n++}`;
  return id;
}

export async function addPilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', labelShort: string, labelFull?: string,
): Promise<GabineteCliente> {
  const s = labelShort.trim();
  if (!s) throw new Error('Nome curto vazio');
  if (s.length > 28) throw new Error('Nome curto máximo 28 caracteres');
  const cur = getPilaresCliente(cli, mapa);
  if (cur.some(p => p.labelShort.toLowerCase() === s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: PilarCliente = { id: slugPilar(s, cur), labelShort: s, labelFull: (labelFull?.trim() || s), tipos: ['outro'], ativo: true };
  return setPilaresCliente(cli, mapa, [...cur, def]);
}

export async function renamePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string, labelShort: string, labelFull?: string,
): Promise<GabineteCliente> {
  const s = labelShort.trim();
  if (!s) throw new Error('Nome curto vazio');
  if (s.length > 28) throw new Error('Nome curto máximo 28 caracteres');
  const cur = getPilaresCliente(cli, mapa);
  if (cur.some(p => p.id !== id && p.labelShort.toLowerCase() === s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  let achou = false;
  const next = cur.map(p => {
    if (p.id !== id) return p;
    achou = true;
    return { ...p, labelShort: s, labelFull: (labelFull?.trim() || s) };
  });
  if (!achou) throw new Error('Pilar não encontrado');
  return setPilaresCliente(cli, mapa, next);
}

export async function togglePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string,
): Promise<GabineteCliente> {
  const cur = getPilaresCliente(cli, mapa);
  const next = cur.map(p => (p.id === id ? { ...p, ativo: !(p.ativo !== false) } : p));
  return setPilaresCliente(cli, mapa, next);
}

export async function removePilarCliente(
  cli: GabineteCliente, mapa: 'controlo' | 'rh', id: string,
): Promise<GabineteCliente> {
  const cur = getPilaresCliente(cli, mapa);
  const globais = mapa === 'controlo' ? getMapaControloPilares() : getMapaRHPilares();
  if (globais.some(g => g.id === id)) {
    return setPilaresCliente(cli, mapa, cur.map(p => (p.id === id ? { ...p, ativo: false } : p)));
  }
  if (cur.length <= 1) throw new Error('Tem de ficar pelo menos um pilar');
  const next = cur.filter(p => p.id !== id);
  if (next.length === cur.length) throw new Error('Pilar não encontrado');
  return setPilaresCliente(cli, mapa, next);
}

export async function resetPilaresCliente(cli: GabineteCliente, mapa: 'controlo' | 'rh'): Promise<GabineteCliente> {
  const next = { ...(cli.mapas || {}) };
  delete next[mapa];
  const saved = await upsertCliente({ ...cli, mapas: (Object.keys(next).length ? next : null) as never });
  try { logAudit('reset_pilares_cliente', `${cli.nome}: ${mapa} volta ao global`, { mapa }, cli.id); } catch {}
  return saved;
}

export function setMapaRHPilares(list: MapaPilarDef[]): void {
  const clean = list.filter(x=> x && typeof x.id==='string' && typeof x.labelShort==='string');
  writeMeta('catalogoMapaRH', clean);
}
export async function addMapaRHPilar(labelShort: string, labelFull?: string): Promise<MapaPilarDef> {
  const s = labelShort.trim(); if (!s) throw new Error('Nome curto vazio'); if (s.length>28) throw new Error('Nome curto máx 28');
  const f = (labelFull?.trim() || s);
  const cur = getMapaRHPilares();
  const id = s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,22) || `pilar_${Date.now().toString(36)}`;
  if (cur.some(c=>c.id===id)) throw new Error('Já existe pilar com esse id');
  if (cur.some(c=>c.labelShort.toLowerCase()===s.toLowerCase())) throw new Error('Já existe pilar com esse nome');
  const def: MapaPilarDef = { id, labelShort: s, labelFull: f, tipos: ['outro'] };
  setMapaRHPilares([...cur, def]);
  try { const vis = getMapaRHVisiveis(); if (vis && !vis.includes(def.id)) setMapaRHVisiveis([...vis, def.id]); } catch {}
  try { logAudit('add_mapa_rh', s, { id }); } catch {}
  return def;
}
export async function deleteMapaRHPilar(id: string): Promise<void> {
  const cur = getMapaRHPilares(); if (cur.length<=1) throw new Error('Tem de ficar pelo menos um pilar'); const next=cur.filter(c=>c.id!==id); if(next.length===cur.length) throw new Error('Não encontrado'); setMapaRHPilares(next);
  await limparPilaresDosClientes('rh', [id]);
  try { logAudit('delete_mapa_rh', id); } catch {}
}
export async function resetMapaRHPilares(): Promise<void> {
  const cur = getMapaRHPilares();
  const ids = new Set(MAPA_RH_DEFAULT.map(p => p.id));
  setMapaRHPilares([...MAPA_RH_DEFAULT]);
  await limparPilaresDosClientes('rh', cur.map(p => p.id).filter(id => !ids.has(id)));
  try { logAudit('reset_mapa_rh', `${MAPA_RH_DEFAULT.length} itens`); } catch {}
}
// Filtro global do quadro (quais obrigações mostrar) — null = todas
export function getQuadroVisiveis(): string[] | null { return normalizeVisiveis(readMetaLs('quadroVisiveis')); }
export function setQuadroVisiveis(ids: string[] | null): void { writeMeta('quadroVisiveis', paraGravarVisiveis(ids)); }
/** Obrigações ativas do cliente; clientes antigos (sem campo) têm todas. Lista vazia explícita = nenhuma. */
export function getObrigacoesAtivas(cli: GabineteCliente): string[] {
  const catalogo = getCatalogo();
  if (!cli.obrigacoesAtivas) return catalogo.map(o => o.id);
  if (cli.obrigacoesAtivas.length === 0) return [];
  const valid = new Set(catalogo.map(o => o.id));
  const filtradas = cli.obrigacoesAtivas.filter(id => valid.has(id));
  // Se o catálogo mudou e nenhuma sobrevive, mostrar todas em vez de uma
  // arbitrária — o quadro nunca fica vazio sem o utilizador pedir.
  return filtradas.length ? filtradas : catalogo.map(o => o.id);
}
export async function setObrigacoesAtivas(cli: GabineteCliente, ids: string[]): Promise<GabineteCliente> {
  const catalogo = getCatalogo();
  const valid = new Set(catalogo.map(o => o.id));
  const clean = [...new Set(ids)].filter(id => valid.has(id));
  const saved = await upsertCliente({ ...cli, obrigacoesAtivas: clean });
  try {
    logAudit('save_obrigacoes_cliente', cli.nome, {
      antes: cli.obrigacoesAtivas ?? null, depois: clean,
    }, cli.id);
  } catch {}
  return saved;
}
