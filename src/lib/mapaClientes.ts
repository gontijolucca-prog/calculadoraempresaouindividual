/**
 * Clientes nos mapas (Fiscal, Contabilidade, RH).
 *
 * Dois problemas reais que isto resolve:
 *  - Cópias "fantasma" da mesma ficha (importações repetidas do SAF-T deixavam
 *    o mesmo cliente com NIF igual e ids diferentes → a linha aparecia 5×).
 *  - Ordem imprevisível: a ordem de chegada do Firestore mudava entre sessões.
 *
 * Regra de duplicado: só o MESMO NIF válido (9 dígitos). Fichas sem NIF nunca
 * são escondidas — podem ser clientes diferentes ainda por preencher.
 */
import type { GabineteCliente } from './gabinete';
import { nifDigitos, nifIdentificavel } from './nif';

export { nifDigitos };

/** Ordem alfabética pt-PT, sem distinguir maiúsculas. */
export function ordenarClientes<T extends { nome?: string }>(lista: T[]): T[] {
  return [...lista].sort((a, b) =>
    (a.nome || '').localeCompare(b.nome || '', 'pt', { sensitivity: 'base', numeric: true }),
  );
}

export interface ClientesUnicos<T extends GabineteCliente> {
  /** Uma ficha por NIF (a mais completa) + todas as sem NIF, por ordem alfabética. */
  visiveis: T[];
  /** Fichas repetidas do mesmo NIF (as que ficam escondidas). */
  duplicados: T[];
  /** Grupos com 2+ fichas, para fundir de uma vez. */
  grupos: { nif: string; manter: T; apagar: T[] }[];
}

/** Nome comparável: sem acentos, minúsculas, espaços colapsados. */
export function normalizarNome(nome?: string): string {
  return (nome || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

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
  const ca = completude(a), cb = completude(b);
  if (ca !== cb) return ca > cb ? a : b;
  if (a.empresaId && !b.empresaId) return a;
  if (b.empresaId && !a.empresaId) return b;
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
 * Colapsa fichas com o mesmo NIF numa só (sem tocar na cloud) e devolve os
 * grupos para o utilizador poder fundir de vez.
 */
export function clientesUnicos<T extends GabineteCliente>(lista: T[]): ClientesUnicos<T> {
  const ativos = lista.filter(c => !c.deletedAt);
  const porNif = new Map<string, T[]>();
  for (const c of ativos) {
    const nif = nifDigitos(c.nif);
    if (!nifIdentificavel(nif)) continue;
    const g = porNif.get(nif);
    if (g) g.push(c); else porNif.set(nif, [c]);
  }
  const visiveis: T[] = [];
  const duplicados: T[] = [];
  const grupos: { nif: string; manter: T; apagar: T[] }[] = [];
  for (const c of ativos) {
    const nif = nifDigitos(c.nif);
    if (!nifIdentificavel(nif)) { visiveis.push(c); continue; }
    const g = porNif.get(nif)!;
    if (g.length === 1) { visiveis.push(c); continue; }
    const manter = g.reduce((acc, x) => (x === acc ? acc : melhorFicha(x, acc)), g[0]);
    if (c === manter) visiveis.push(c); else duplicados.push(c);
    if (!grupos.some(x => x.nif === nif)) {
      grupos.push({ nif, manter, apagar: g.filter(x => x.id !== manter.id) });
    }
  }
  return { visiveis: ordenarClientes(visiveis), duplicados, grupos };
}
