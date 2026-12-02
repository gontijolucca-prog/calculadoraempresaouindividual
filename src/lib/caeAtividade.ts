/**
 * Sugestão da categoria de atividade (art. 31.º do CIRS) a partir do CAE.
 *
 * Serve para os simuladores partirem da atividade real do cliente em vez de um
 * valor por omissão. Só se sugere o que a lei diz de forma explícita:
 *
 *  - CIRS art. 31.º n.º 2 al. b): 0,75 para atividades profissionais da tabela
 *    do art. 151.º → códigos de 4 dígitos da Portaria 1011/2001.
 *  - CIRS art. 31.º n.º 2 al. a): 0,15 para vendas de mercadorias e produtos e
 *    para hotelaria/restauração → CAE de produção, comércio, agricultura,
 *    utilities e divisões 55–56.
 *
 * Tudo o resto devolve `null` de propósito: não há base legal para adivinhar
 * (construção, transportes, serviços genéricos variam com o caso concreto).
 * A escolha fica sempre com o utilizador e é revista pelo TOC.
 */
export type AtividadeSugerida = 'vendas_restauracao' | 'servicos_listados';

export interface SugestaoAtividade {
  atividade: AtividadeSugerida;
  /** Frase curta para mostrar ao lado do campo. */
  motivo: string;
}

const div = (codigo: string): number => parseInt(codigo.slice(0, 2), 10);

export function sugerirAtividadeDeCae(codigoBruto: string | undefined): SugestaoAtividade | null {
  const codigo = (codigoBruto || '').replace(/\D/g, '');
  if (!codigo) return null;

  // Tabela do art. 151.º do CIRS — 4 dígitos (ex.: 1001 Arquitetos).
  if (codigo.length === 4) {
    return {
      atividade: 'servicos_listados',
      motivo: 'Atividade da tabela do art. 151.º do CIRS — coeficiente 0,75 (art. 31.º n.º 2 al. b)).',
    };
  }

  if (codigo.length !== 5) return null;
  const d = div(codigo);

  // Agricultura, produção animal, floresta e pesca.
  if (d >= 1 && d <= 3) {
    return { atividade: 'vendas_restauracao', motivo: 'Produção/venda de produtos (CAE divisão ' + d + ') — coeficiente 0,15 (art. 31.º n.º 2 al. a)).' };
  }
  // Indústrias extrativas e transformadoras.
  if (d >= 5 && d <= 33) {
    return { atividade: 'vendas_restauracao', motivo: 'Indústria transformadora (CAE divisão ' + d + ') — venda de produtos, coeficiente 0,15.' };
  }
  // Eletricidade, gás, água, saneamento.
  if (d >= 35 && d <= 39) {
    return { atividade: 'vendas_restauracao', motivo: 'Produção e venda de utilities (CAE divisão ' + d + ') — coeficiente 0,15.' };
  }
  // Comércio por grosso e a retalho.
  if (d >= 45 && d <= 47) {
    return { atividade: 'vendas_restauracao', motivo: 'Comércio (CAE divisão ' + d + ') — venda de mercadorias, coeficiente 0,15.' };
  }
  // Alojamento e restauração.
  if (d === 55 || d === 56) {
    return { atividade: 'vendas_restauracao', motivo: 'Alojamento/restauração (CAE divisão ' + d + ') — coeficiente 0,15 (art. 31.º n.º 2 al. a)).' };
  }

  return null;
}

/** Texto legível da categoria sugerida (para o aviso na interface). */
export function etiquetaAtividade(a: AtividadeSugerida): string {
  return a === 'vendas_restauracao' ? 'Vendas / restauração (0,15)' : 'Profissional do art. 151.º (0,75)';
}
