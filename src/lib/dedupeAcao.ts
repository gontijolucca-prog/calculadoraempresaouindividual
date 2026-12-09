// Executa a limpeza de empresas duplicadas: funde os registos, reaponta as
// fichas do gabinete, funde fichas com o mesmo NIF e publica na cloud.
//
// Fica separado de `empresasDedupe.ts` (lógica pura, testável sem Firebase)
// porque este módulo toca no gabinete, no Firestore e no cliente ativo.
import {
  listEmpresas, saveEmpresas, getCurrentEmpresaId, setCurrentEmpresaId,
  saveEmpresasToFirestore,
} from './empresas';
import { gruposDuplicadas, juntarEmpresas } from './empresasDedupe';
import { listClientesCache, upsertCliente, fundirClientesDuplicados, deleteCliente, type GabineteCliente } from './gabinete';
import { nifDigitos, nifAgrupavel } from './nif';
import { normalizarNome, fichasOrfas } from './mapaClientes';
import { apagarFichas, fundirFantasmas, type GrupoFantasmas, type ResultadoFusaoFantasmas } from './fantasmas';

export interface ResultadoFusao {
  apagadas: number;
  fichasReapontadas: number;
  registosMovidos: number;
}

/** Funde todas as empresas do grupo (`chave`) no registo `manterId`. */
export async function fundirEmpresasDuplicadas(chave: string, manterId: string): Promise<ResultadoFusao> {
  const list = listEmpresas();
  const grupo = gruposDuplicadas(list).find((g) => g.chave === chave);
  const vazio: ResultadoFusao = { apagadas: 0, fichasReapontadas: 0, registosMovidos: 0 };
  if (!grupo) return vazio;

  const manter = grupo.empresas.find((e) => e.id === manterId) ?? grupo.empresas[0];
  const apagar = grupo.empresas.filter((e) => e.id !== manter.id);
  if (!apagar.length) return vazio;
  const idsApagar = new Set(apagar.map((e) => e.id));

  const merged = juntarEmpresas(manter, apagar);
  saveEmpresas(
    list
      .map((e) => (e.id === manter.id ? { ...merged, updatedAt: Date.now() } : e))
      .filter((e) => !idsApagar.has(e.id)),
  );

  const ativa = getCurrentEmpresaId();
  if (ativa && idsApagar.has(ativa)) setCurrentEmpresaId(manter.id);

  // Fichas do gabinete: reapontar e depois fundir as que têm o mesmo NIF.
  let fichasReapontadas = 0;
  for (const c of listClientesCache()) {
    if (c.empresaId && idsApagar.has(c.empresaId) && c.empresaId !== manter.id) {
      await upsertCliente({ ...c, empresaId: manter.id });
      fichasReapontadas++;
    }
  }

  let registosMovidos = 0;
  // Encontrar as fichas do gabinete deste grupo: por empresaId (o laço fiável),
  // pelo NIF do grupo, ou pelo nome quando o grupo é fraco (sem NIF).
  const idsEmpresas = new Set(grupo.empresas.map((e) => e.id));
  const nomeGrupo = normalizarNome(manter.nome);
  const clientesGrupo = listClientesCache().filter((c) => !c.deletedAt && (
    (!!c.empresaId && idsEmpresas.has(c.empresaId)) ||
    (!!grupo.nif && nifDigitos(c.nif) === grupo.nif) ||
    (grupo.fraco && normalizarNome(c.nome) === nomeGrupo)
  ));
  if (clientesGrupo.length > 1) {
    const base = clientesGrupo.find((c) => c.empresaId === manter.id)
      ?? clientesGrupo.find((c) => nifDigitos(c.nif) === grupo.nif)
      ?? clientesGrupo[0];
    registosMovidos = await fundirClientesDuplicados(
      base.id,
      clientesGrupo.filter((c) => c.id !== base.id).map((c) => c.id),
    );
  }

  try {
    await saveEmpresasToFirestore(undefined, listEmpresas());
  } catch {
    // Sem rede: a próxima sincronização leva a lista já limpa (stamp local é mais novo).
  }

  return { apagadas: apagar.length, fichasReapontadas, registosMovidos };
}

/**
 * Funde fichas fantasma do gabinete (mesmo NIF) — usado pelos mapas.
 * A orquestração vive em `fantasmas.ts` (testada); aqui só se liga ao Firestore.
 */
export async function fundirClientesFantasma(
  grupos: GrupoFantasmas<GabineteCliente>[],
): Promise<ResultadoFusaoFantasmas> {
  return fundirFantasmas(grupos, (manterId, apagarIds) => fundirClientesDuplicados(manterId, apagarIds));
}

/** Apaga (soft delete) fichas fantasma sem password no cofre. */
export async function apagarClientesFantasma(candidatos: GabineteCliente[]): Promise<{ apagadas: number; falhas: string[] }> {
  return apagarFichas(candidatos, (id) => deleteCliente(id));
}

/**
 * Manda para a Lixeira as fichas órfãs: as que estão no gabinete mas já não
 * estão na Lista de Empresas (vão para os mapas na mesma). Reversível.
 */
export async function apagarFichasOrfas(): Promise<{ apagadas: number; falhas: string[] }> {
  const empresas = listEmpresas();
  const candidatas = fichasOrfas(
    listClientesCache(),
    new Set(empresas.map(e => e.id)),
    new Set(empresas.map(e => nifAgrupavel(e.nif)).filter((n): n is string => !!n)),
  );
  return apagarFichas(candidatas, (id) => deleteCliente(id));
}

/** Corre a fusão para os grupos indicados (nif → id que fica). */
export async function limparDuplicadas(escolhas: Record<string, string>): Promise<{
  grupos: number;
  apagadas: number;
  fichasReapontadas: number;
  registosMovidos: number;
}> {
  let gruposFeitos = 0, apagadas = 0, fichasReapontadas = 0, registosMovidos = 0;
  for (const [chave, manterId] of Object.entries(escolhas)) {
    const r = await fundirEmpresasDuplicadas(chave, manterId);
    if (r.apagadas) gruposFeitos++;
    apagadas += r.apagadas;
    fichasReapontadas += r.fichasReapontadas;
    registosMovidos += r.registosMovidos;
  }
  return { grupos: gruposFeitos, apagadas, fichasReapontadas, registosMovidos };
}
