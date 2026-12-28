/**
 * Rótulos legíveis para documentos (PDF, histórico): nunca imprimir os slugs
 * internos do perfil/estado ("lda", "organizada", "servicos", "casado_1titular").
 * Cada helper aceita qualquer valor e devolve uma etiqueta em PT-PT; valores
 * desconhecidos são humanizados (underscores → espaços, inicial maiúscula) em
 * vez de desaparecerem ou saírem em bruto.
 */

const texto = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function humanizar(raw: string): string {
  const limpo = raw.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return limpo ? limpo.charAt(0).toUpperCase() + limpo.slice(1) : '';
}

function porMapa(mapa: Record<string, string>, v: unknown, fallback: string): string {
  const raw = texto(v);
  if (!raw) return fallback;
  return mapa[raw.toLowerCase()] ?? (humanizar(raw) || fallback);
}

const TIPO_ENTIDADE: Record<string, string> = {
  eni: 'ENI',
  lda: 'Lda.',
  unipessoal: 'Unipessoal Lda.',
  sa: 'SA',
  socio_unico: 'Sócio Único',
};

const REGIME_CONTABILIDADE: Record<string, string> = {
  simplificado: 'Simplificado',
  organizada: 'Organizada',
  transparencia_fiscal: 'Transparência fiscal',
  nao_residente: 'Não residente',
  retgs: 'RETGS',
};

const ATIVIDADE_PRINCIPAL: Record<string, string> = {
  servicos: 'Serviços',
  bens: 'Bens',
  servicos_listados: 'Serviços — art. 151.º',
  servicos_outros: 'Outros serviços',
  vendas_restauracao: 'Vendas e restauração',
  mining_cripto: 'Cripto-mineração',
};

const ESTADO_CIVIL: Record<string, string> = {
  solteiro: 'Solteiro / Não casado',
  casado_1titular: 'Casado — 1 titular',
  casado_2titulares: 'Casado — 2 titulares',
};

const LOCALIZACAO: Record<string, string> = {
  continente: 'Continente',
  madeira: 'Madeira',
  acores: 'Açores',
};

const TIPO_SUBSIDIO: Record<string, string> = {
  cartao: 'cartão eletrónico',
  dinheiro: 'dinheiro / transferência',
};

// Fonte oficial das tabelas I–VII de retenção na fonte de 2026, por região.
const FONTE_RETENCAO: Record<string, string> = {
  continente: 'Despacho SEAF de 05/01/2026',
  madeira: 'Despacho n.º 19/2026 (AT-RAM)',
  acores: 'Despacho n.º 1179/2026',
};

export const rotuloTipoEntidade = (v: unknown): string => porMapa(TIPO_ENTIDADE, v, 'Por definir');
export const rotuloRegimeContabilidade = (v: unknown): string => porMapa(REGIME_CONTABILIDADE, v, 'Por definir');
export const rotuloAtividadePrincipal = (v: unknown): string => porMapa(ATIVIDADE_PRINCIPAL, v, 'Por definir');
export const rotuloEstadoCivil = (v: unknown): string => porMapa(ESTADO_CIVIL, v, 'Solteiro / Não casado');
export const rotuloLocalizacao = (v: unknown): string => porMapa(LOCALIZACAO, v, 'Continente');
export const rotuloTipoSubsidio = (v: unknown): string => porMapa(TIPO_SUBSIDIO, v, 'cartão eletrónico');
export const rotuloFonteRetencao = (v: unknown): string => FONTE_RETENCAO[texto(v).toLowerCase()] ?? FONTE_RETENCAO.continente;
