/**
 * Clientes nos mapas (Fiscal, Contabilidade, RH).
 *
 * Dois problemas reais que isto resolve:
 *  - Cópias "fantasma" da mesma ficha (importações repetidas do SAF-T deixavam
 *    o mesmo cliente com NIF igual e ids diferentes → a linha aparecia 5×).
 *  - Ordem imprevisível: a ordem de chegada do Firestore mudava entre sessões.
 *
 * Regra de duplicado (por força): mesmo NIF de 9 dígitos → mesmo email/telefone
 * → mesmo nome de um único cliente com NIF → mesmo nome + contacto → só mesmo
 * nome (marcado como fraco). Dois NIFs diferentes nunca são o mesmo cliente.
 */
import type { GabineteCliente } from './gabinete';
import { nifDigitos, nifAgrupavel } from './nif';

export { nifDigitos };

/** Ordem alfabética pt-PT, sem distinguir maiúsculas. */
export function ordenarClientes<T extends { nome?: string }>(lista: T[]): T[] {
  return [...lista].sort((a, b) =>
    (a.nome || '').localeCompare(b.nome || '', 'pt', { sensitivity: 'base', numeric: true }),
  );
}

export interface GrupoClientes<T extends GabineteCliente> {
  /** NIF usado para o grupo ('' quando o grupo é por nome/contacto). */
  nif: string;
  /** Porque é que as fichas foram consideradas o mesmo cliente. */
  motivo: 'nif' | 'contacto' | 'nome';
  /** true = agrupamento fraco (só nome igual, sem NIF nem contacto). */
  fraco: boolean;
  /** true = mesmo nome de empresa mas NIFs diferentes (um está errado). */
  conflitoNif?: boolean;
  /** NIFs encontrados no grupo (para avisar no conflito). */
  nifs?: string[];
  /** A ficha que fica (a mais completa). */
  manter: T;
  /** Cópias a esconder/fundir. */
  apagar: T[];
}

export interface ClientesUnicos<T extends GabineteCliente> {
  /** Uma ficha por cliente (a mais completa), por ordem alfabética. */
  visiveis: T[];
  /** Fichas repetidas (as que ficam escondidas). */
  duplicados: T[];
  /** Grupos com 2+ fichas, para o utilizador poder fundir. */
  grupos: GrupoClientes<T>[];
  /** Id de uma cópia → id da ficha que fica (para os menus que guardam clienteId). */
  idUnico: Map<string, string>;
}

/** Nome comparável: sem acentos, minúsculas, espaços colapsados. */
export function normalizarNome(nome?: string): string {
  return (nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    // Pontuação não pode separar o mesmo nome: "Sandrine, Lda" = "Sandrine Lda".
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Nomes genéricos não identificam ninguém — nunca agrupar só por eles. */
const NOMES_GENERICOS = new Set(['cliente', 'clientes', 'sem nome', 'consumidor final', 'desconhecido', 'empresa']);
const nomeServeParaAgrupar = (n: string): boolean => n.length >= 3 && !NOMES_GENERICOS.has(n);

/** Quantos campos úteis estão preenchidos — desempate entre fichas do mesmo NIF. */
function completude(c: GabineteCliente): number {
  const campos: unknown[] = [
    c.email, c.telefone, c.municipio, c.caes, c.caeDescricao, c.inicioAtividade,
    c.regimeContab, c.territorio, c.gerentes, c.contactos, c.empresaId,
    c.responsavelInterno, c.supervisor, c.situacaoAtual, c.tags,
  ];
  return campos.reduce<number>((n, v) => {
    if (v === undefined || v === null || v === '') return n;
    if (Array.isArray(v)) return v.length ? n + 1 : n;
    if (typeof v === 'object') return Object.keys(v as object).length ? n + 1 : n;
    return n + 1;
  }, 0);
}

/** Preferir a ficha com mais dados; empate → a mais antiga (id estável). */
function melhorFicha<T extends GabineteCliente>(a: T, b: T): T {
  // A ficha ligada a uma empresa do registo é a que tem SAF-T, simulações e
  // sincronização com o perfil. As cópias antigas não têm `empresaId`: ficam
  // como duplicadas mesmo que tenham mais campos preenchidos.
  if (!!a.empresaId !== !!b.empresaId) return a.empresaId ? a : b;
  const ca = completude(a), cb = completude(b);
  if (ca !== cb) return ca > cb ? a : b;
  return (a.createdAt || 0) <= (b.createdAt || 0) ? a : b;
}

/**
 * Filtros de cliente partilhados pelos 3 mapas (Fiscal, Contabilidade, RH).
 *
 * Antes, o filtro "Gestor" comparava o ID do colaborador com os NOMES dos
 * responsáveis e nunca encontrava ninguém (a lista ficava vazia). Agora resolve
 * o colaborador pelo id e compara também com o nome, mais os ids gravados.
 */
export interface FiltroClientes {
  texto?: string;
  gestorId?: string;
  /** Nome do colaborador escolhido — as fichas antigas só têm o nome. */
  gestorNome?: string;
  grupo?: string;
  regime?: string;
}

export function filtrarClientesBase<T extends GabineteCliente>(lista: T[], f: FiltroClientes): T[] {
  let list = lista;

  const t = (f.texto || '').trim().toLowerCase();
  if (t) {
    list = list.filter(c =>
      [c.nome, c.nif, c.email, c.caes, c.caeDescricao, ...((c.tags || []) as string[])]
        .join(' ').toLowerCase().includes(t),
    );
  }

  if (f.gestorId) {
    const alvo = normalizarNome(f.gestorNome);
    list = list.filter(c => {
      const ids = [c.responsavelId, c.supervisorId, c.apoioId].filter(Boolean) as string[];
      if (ids.includes(f.gestorId!)) return true;
      if (!alvo) return false;
      const nomes = [c.responsavelInterno?.nome, c.supervisor?.nome, c.apoioAdministrativo?.nome]
        .filter(Boolean) as string[];
      // Igualdade, não substring: "Ana Silva" não pode apanhar "Joana Silva".
      return nomes.some(n => normalizarNome(n) === alvo);
    });
  }

  if (f.grupo) list = list.filter(c => (c.tags || []).includes(f.grupo!));
  if (f.regime) list = list.filter(c => c.regimeIva === f.regime);

  return list;
}

/** Resolve o nome do colaborador escolhido no filtro Gestor. */
export function nomeGestor(colabs: { id: string; nome?: string }[], id?: string): string {
  if (!id) return '';
  return colabs.find(c => c.id === id)?.nome || '';
}

/**
 * Antes de fundir, os mapas têm de mostrar as obrigações ativas de todas as
 * cópias. Se uma delas não tem lista (= todas), o cliente sintético também não
 * tem; caso contrário, une as listas sem repetir.
 */
export function unirObrigacoesAtivas<T extends GabineteCliente>(manter: T, copias: T[]): T {
  const todos = [manter, ...copias];
  if (todos.some((c) => !c.obrigacoesAtivas)) {
    return { ...manter, obrigacoesAtivas: undefined };
  }
  const ativas = [...new Set(todos.flatMap((c) => c.obrigacoesAtivas || []))];
  return { ...manter, obrigacoesAtivas: ativas };
}

/**
 * Registos de fichas apagadas (Lixeira) não aparecem em lado nenhum.
 * Sem isto, apagar um cliente deixava as tarefas/obrigações dele nas listas,
 * órfãs e sem forma de as alcançar.
 */
export function semRegistosApagados<T extends { clienteId?: string }>(
  lista: T[],
  idsApagados: Set<string>,
): T[] {
  if (idsApagados.size === 0) return lista;
  return lista.filter(x => !x.clienteId || !idsApagados.has(x.clienteId));
}

/**
 * Registos guardados com o id de uma cópia passam a apontar para a ficha que
 * fica. Assim, esconder a cópia não faz desaparecer as tarefas/obrigações dos
 * mapas antes de o utilizador fundir.
 */
export function resolverClientesEmRegistos<T extends { clienteId?: string }>(
  lista: T[],
  idUnico: Map<string, string>,
): T[] {
  if (idUnico.size === 0) return lista;
  return lista.map((x) => {
    const alvo = x.clienteId ? idUnico.get(x.clienteId) : undefined;
    return alvo ? { ...x, clienteId: alvo } : x;
  });
}

const emailNorm = (e?: string): string => (e || '').trim().toLowerCase();
const telNorm = (t?: string): string => {
  const d = (t || '').replace(/\D/g, '');
  return d.length >= 9 ? d.slice(-9) : '';
};

function pushMap<T>(map: Map<string, T[]>, chave: string, valor: T): void {
  const lista = map.get(chave);
  if (lista) lista.push(valor); else map.set(chave, [valor]);
}

const SUFIXO_EMPRESA = /\b(lda|limitada|unipessoal|sociedade|cooperativa|eirl|sa)\b/;
/** Nome com forma jurídica — permite juntar o mesmo nome mesmo com NIF diferente. */
function ehNomeDeEmpresa(nome: string): boolean {
  return SUFIXO_EMPRESA.test(nome);
}

function melhorDe<T extends GabineteCliente>(membros: T[]): T {
  return membros.reduce((acc, x) => (x === acc ? acc : melhorFicha(x, acc)), membros[0]);
}

/**
 * Colapsa fichas que são o mesmo cliente, sem tocar na cloud, e devolve os
 * grupos para o utilizador fundir de vez.
 *
 * Regras (por ordem de força):
 *  1. Mesmo NIF de 9 dígitos (não exige checksum — um erro de digitação no
 *     dígito de controlo não faz aparecer o cliente duas vezes).
 *  2. Ficha sem NIF que partilha o email ou telefone com um grupo único.
 *  3. Ficha sem NIF e com o mesmo nome de um único grupo com NIF.
 *  4. Sem NIF: mesmo nome + mesmo email/telefone; ou só mesmo nome (fraco).
 *
 * Nunca junta dois NIFs de 9 dígitos diferentes, mesmo com o mesmo nome.
 */
export function clientesUnicos<T extends GabineteCliente>(lista: T[]): ClientesUnicos<T> {
  const ativos = lista.filter(c => !c.deletedAt);

  // 1. Grupos por NIF (singulares incluídos — podem receber cópias sem NIF).
  const porNif = new Map<string, T[]>();
  for (const c of ativos) {
    const nif = nifAgrupavel(c.nif);
    if (nif) pushMap(porNif, nif, c);
  }
  let gruposNif: GrupoClientes<T>[] = [];
  for (const [nif, membros] of porNif) {
    const manter = melhorDe(membros);
    gruposNif.push({
      nif, motivo: 'nif', fraco: false, manter,
      apagar: membros.filter(x => x.id !== manter.id),
    });
  }

  // Duas fichas com o MESMO nome de empresa e NIFs diferentes são o mesmo
  // cliente (uma empresa não pode existir duas vezes com o mesmo nome). Junta
  // os grupos e marca o conflito para o utilizador confirmar qual é o NIF.
  const empresaPorNome = new Map<string, number[]>();
  gruposNif.forEach((g, i) => {
    const nome = normalizarNome(g.manter.nome);
    if (ehNomeDeEmpresa(nome)) pushMap(empresaPorNome, nome, i);
  });
  const absorvidos = new Set<number>();
  for (const [nome, idxs] of empresaPorNome) {
    if (idxs.length < 2) continue;
    const nifs = [...new Set(idxs.map(i => gruposNif[i].nif).filter(Boolean))];
    if (nifs.length < 2) continue;
    const membros = idxs.flatMap(i => [gruposNif[i].manter, ...gruposNif[i].apagar]);
    const manter = melhorDe(membros);
    gruposNif.push({
      nif: nifAgrupavel(manter.nif) || nifs[0],
      motivo: 'nome', fraco: false, conflitoNif: true, nifs,
      manter, apagar: membros.filter(x => x.id !== manter.id),
    });
    for (const i of idxs) absorvidos.add(i);
  }
  gruposNif = gruposNif.filter((_, i) => !absorvidos.has(i));

  // Índices para ligar fichas sem NIF a um grupo existente.
  const porEmail = new Map<string, GrupoClientes<T>[]>();
  const porTel = new Map<string, GrupoClientes<T>[]>();
  const porNome = new Map<string, GrupoClientes<T>[]>();
  for (const g of gruposNif) {
    for (const m of [g.manter, ...g.apagar]) {
      const e = emailNorm(m.email);
      const t = telNorm(m.telefone);
      const n = normalizarNome(m.nome);
      if (e) pushMap(porEmail, e, g);
      if (t) pushMap(porTel, t, g);
      if (n) pushMap(porNome, n, g);
    }
  }

  // 2/3. Fichas sem NIF: tentar email → telefone → nome único.
  const pendentes: T[] = [];
  for (const c of ativos) {
    if (nifAgrupavel(c.nif)) continue;
    const e = emailNorm(c.email);
    const t = telNorm(c.telefone);
    const n = normalizarNome(c.nome);
    let alvo: GrupoClientes<T> | undefined;
    if (e && porEmail.get(e)?.length === 1) alvo = porEmail.get(e)![0];
    else if (t && porTel.get(t)?.length === 1) alvo = porTel.get(t)![0];
    else if (!e && !t && nomeServeParaAgrupar(n) && porNome.get(n)?.length === 1) alvo = porNome.get(n)![0];
    if (alvo) alvo.apagar.push(c);
    else pendentes.push(c);
  }

  // 4. Sem NIF: agrupar por nome + contacto (ou só nome, marcado como fraco).
  const fracos = new Map<string, T[]>();
  for (const c of pendentes) {
    const nome = normalizarNome(c.nome);
    if (!nome || !nomeServeParaAgrupar(nome)) continue;
    const e = emailNorm(c.email);
    const t = telNorm(c.telefone);
    const chave = e ? `nome:${nome}|email:${e}` : t ? `nome:${nome}|tel:${t}` : `nome:${nome}`;
    pushMap(fracos, chave, c);
  }
  const gruposFracos: GrupoClientes<T>[] = [];
  for (const membros of fracos.values()) {
    if (membros.length < 2) continue;
    const manter = melhorDe(membros);
    const temContacto = !!emailNorm(manter.email) || !!telNorm(manter.telefone);
    gruposFracos.push({
      nif: '', motivo: temContacto ? 'contacto' : 'nome', fraco: !temContacto,
      manter, apagar: membros.filter(x => x.id !== manter.id),
    });
  }

  // Só os grupos com cópias contam (um grupo singular não esconde nada).
  const grupos = [...gruposNif, ...gruposFracos]
    .filter(g => g.apagar.length > 0)
    .sort((a, b) => b.apagar.length - a.apagar.length || normalizarNome(a.manter.nome).localeCompare(normalizarNome(b.manter.nome)));

  const idUnico = new Map<string, string>();
  const emGrupo = new Set<string>();
  for (const g of grupos) {
    emGrupo.add(g.manter.id);
    for (const x of g.apagar) { emGrupo.add(x.id); idUnico.set(x.id, g.manter.id); }
  }
  const manterIds = new Set(grupos.map(g => g.manter.id));
  const visiveis = ativos.filter(c => !emGrupo.has(c.id) || manterIds.has(c.id));

  return {
    visiveis: ordenarClientes(visiveis),
    duplicados: grupos.flatMap(g => g.apagar),
    grupos,
    idUnico,
  };
}

/**
 * Fichas órfãs: existem no gabinete (e aparecem nos mapas) mas já não estão
 * na Lista de Empresas. Acontece ao apagar uma empresa da Lista sem tocar na
 * ficha — a ficha fica e continua a aparecer no mapa de RH, Controlo, etc.
 * Também apanha restos antigos/demo sem ligação nenhuma ao registo.
 *
 * Regra conservadora: só é órfã quem NÃO consegue religar-se sozinho. Uma ficha
 * com o NIF ainda presente no registo nunca conta (ativa o cliente e ela liga-se
 * à empresa certa), mesmo que o `empresaId` gravado já não exista.
 *
 * Não toca em fichas já apagadas (Lixeira) — essas já estão escondidas.
 */
export function ehFichaOrfa(
  c: GabineteCliente,
  empresasIds: Set<string>,
  nifsRegisto: Set<string>,
): boolean {
  if (c.deletedAt) return false;
  if (c.empresaId && empresasIds.has(c.empresaId)) return false;
  const nif = nifAgrupavel(c.nif);
  return !nif || !nifsRegisto.has(nif);
}

export function fichasOrfas<T extends GabineteCliente>(
  fichas: T[],
  empresasIds: Set<string>,
  nifsRegisto: Set<string>,
): T[] {
  return fichas.filter(c => ehFichaOrfa(c, empresasIds, nifsRegisto));
}

/**
 * Índices do registo (Lista de Empresas) para decidir quem aparece no site.
 * A regra do produto: só os clientes da Lista podem aparecer em qualquer vista.
 */
export interface RegistoRef {
  ids: Set<string>;
  nifs: Set<string>;
}

export function refsDoRegisto(empresas: { id: string; nif?: string }[]): RegistoRef {
  return {
    ids: new Set(empresas.map(e => e.id)),
    nifs: new Set(empresas.map(e => nifAgrupavel(e.nif)).filter((n): n is string => !!n)),
  };
}

/** Fichas que pertencem ao registo. Registo ainda vazio (a sincronizar) não filtra nada. */
export function filtrarPeloRegisto<T extends GabineteCliente>(fichas: T[], ref: RegistoRef): T[] {
  if (ref.ids.size === 0) return fichas;
  return fichas.filter(c => !ehFichaOrfa(c, ref.ids, ref.nifs));
}

/** Ids de fichas fora do registo — os seus registos não aparecem nas listas. */
export function idsForaDoRegisto(fichas: GabineteCliente[], ref: RegistoRef): Set<string> {
  if (ref.ids.size === 0) return new Set();
  return new Set(fichas.filter(c => ehFichaOrfa(c, ref.ids, ref.nifs)).map(c => c.id));
}
