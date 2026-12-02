/**
 * Rótulos do Cofre — puros, testáveis sem browser.
 */

/** Domínio legível para o campo "Site" (o nome da empresa já está na lista). */
export function urlCurto(u: string): string {
  if (!u) return '';
  try {
    return new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
}

export interface AcessoRotulo {
  empresa: string;
  titulo: string;
}

/**
 * Rótulo da lista do cofre: "Empresa · Serviço".
 * O nome da empresa vem da ficha (id manda); o gravado na entrada é fallback.
 */
export function rotuloAcesso(
  entrada: { titulo?: string; clienteId?: string; clienteNome?: string },
  clientes: { id: string; nome: string }[],
): AcessoRotulo {
  const porId = entrada.clienteId ? clientes.find(c => c.id === entrada.clienteId)?.nome : undefined;
  return {
    empresa: (porId || entrada.clienteNome || '').trim(),
    titulo: (entrada.titulo || '').trim(),
  };
}
