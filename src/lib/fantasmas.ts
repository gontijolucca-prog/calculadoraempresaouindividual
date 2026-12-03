/**
 * Orquestração da limpeza de fichas fantasma — sem Firebase, para ser testada.
 *
 * As funções recebem as operações por parâmetro (injecção), por isso os testes
 * conseguem simular falhas, ids inválidos e contagens sem tocar em dados reais.
 */

export interface GrupoFantasmas<T> {
  nif: string;
  manter: T;
  apagar: T[];
}

export interface ResultadoFusaoFantasmas {
  grupos: number;
  apagadas: number;
  movidos: number;
  falhas: string[];
}

/**
 * Funde cada grupo na ficha `manter`. Uma falha num grupo não impede os outros
 * (devolve a lista de falhas para a UI poder avisar).
 */
export async function fundirFantasmas<T extends { id: string }>(
  grupos: GrupoFantasmas<T>[],
  fundir: (manterId: string, apagarIds: string[]) => Promise<number>,
): Promise<ResultadoFusaoFantasmas> {
  const out: ResultadoFusaoFantasmas = { grupos: 0, apagadas: 0, movidos: 0, falhas: [] };
  for (const g of grupos) {
    const ids = (g.apagar || []).map(x => x?.id).filter((id): id is string => !!id && id !== g.manter?.id);
    if (!g.manter?.id || ids.length === 0) continue;
    try {
      out.movidos += (await fundir(g.manter.id, ids)) || 0;
      out.apagadas += ids.length;
      out.grupos++;
    } catch (e) {
      out.falhas.push(`${g.nif || g.manter.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

export interface ResultadoApagar {
  apagadas: number;
  falhas: string[];
}

/**
 * Apaga (soft delete na UI) uma lista de fichas, continuando mesmo que uma
 * falhe — nunca deixa o utilizador a meio sem saber o que ficou.
 */
export async function apagarFichas<T extends { id: string }>(
  candidatos: T[],
  apagar: (id: string) => Promise<void>,
): Promise<ResultadoApagar> {
  const out: ResultadoApagar = { apagadas: 0, falhas: [] };
  for (const c of candidatos) {
    if (!c?.id) continue;
    try {
      await apagar(c.id);
      out.apagadas++;
    } catch (e) {
      out.falhas.push(`${c.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}
