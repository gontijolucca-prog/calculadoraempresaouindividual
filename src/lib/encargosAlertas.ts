/**
 * Sincroniza os alertas automáticos de IUC/IMI de um cliente.
 *
 * Idempotente: os ids são determinísticos (`alr_enc_<cliente>_<encargo>_<ano>_<mês>`),
 * por isso abrir a ficha várias vezes ou em dois dispositivos não duplica nada.
 * O que deixa de estar configurado (encargo apagado ou desativado) é movido
 * para a Lixeira — nunca apagado de vez.
 */
import {
  listAlertasCache, upsertAlertaGabinete, deleteAlertaGabinete,
  type GabineteCliente,
} from './gabinete';
import { alertasDeEncargos, prefixoAlertasEncargos } from './encargosAnuais';

export interface ResultadoAlertasEncargos {
  criados: number;
  atualizados: number;
  removidos: number;
}

export async function sincronizarAlertasEncargos(
  cliente: GabineteCliente,
  ano: number = new Date().getFullYear(),
): Promise<ResultadoAlertasEncargos> {
  const out: ResultadoAlertasEncargos = { criados: 0, atualizados: 0, removidos: 0 };
  if (!cliente?.id) return out;

  const desejados = alertasDeEncargos(cliente, ano);
  const existentes = listAlertasCache().filter(a => !a.deletedAt);
  const porId = new Map(existentes.map(a => [a.id, a]));

  for (const d of desejados) {
    const atual = porId.get(d.id);
    if (!atual) {
      await upsertAlertaGabinete({
        id: d.id,
        clienteId: cliente.id,
        clienteNome: cliente.nome,
        texto: d.texto,
        vencimento: d.vencimento,
        estado: 'aberto',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      out.criados++;
      continue;
    }
    if (atual.texto !== d.texto || atual.vencimento !== d.vencimento) {
      // Mudou a data/descrição: volta a abrir (o prazo é novo).
      await upsertAlertaGabinete({
        ...atual,
        clienteNome: cliente.nome,
        texto: d.texto,
        vencimento: d.vencimento,
        estado: 'aberto',
        resolvidoEm: undefined,
      });
      out.atualizados++;
    }
  }

  const prefixo = prefixoAlertasEncargos(cliente.id);
  const manter = new Set(desejados.map(d => d.id));
  for (const a of existentes) {
    if (!a.id.startsWith(prefixo)) continue;
    if (manter.has(a.id)) continue;
    await deleteAlertaGabinete(a.id);
    out.removidos++;
  }

  return out;
}
