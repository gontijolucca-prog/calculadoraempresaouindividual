/**
 * Projeção pura do estado da contabilidade a partir dos documentos do
 * Firestore e erros tipados da API. Sem dependências de browser/Firebase para
 * poder ser testada em Node.
 */
import type {
  ContabilidadeEmpresa,
  DadosExercicio,
  EventoAuditoriaContabil,
  LancamentoContabil,
  PeriodoFechado,
} from './tipos';
import { VERSAO_CONTABILIDADE } from './tipos';

export interface DocSnapshotData {
  id: string;
  data: Record<string, unknown>;
}

export class ErroContabilidade extends Error {
  constructor(
    public readonly codigo: string,
    public readonly status = 0,
    public readonly erros: string[] = [],
  ) {
    super(codigo);
    this.name = 'ErroContabilidade';
  }
}

/** Mensagem curta em PT-PT para mostrar ao utilizador. */
export function mensagemErroContabilidade(erro: unknown): string {
  if (erro instanceof ErroContabilidade) {
    if (erro.erros.length > 0) return erro.erros[0];
    switch (erro.codigo) {
      case 'sem_ligacao':
        return 'Sem ligação ao servidor. A operação não foi guardada; tenta novamente quando houver rede.';
      case 'nao_autenticado':
      case 'sem_sessao':
        return 'A sessão expirou. Volta a entrar para continuar.';
      case 'sem_permissao_contabilidade':
      case 'sem_permissao_edicao_contabilidade':
      case 'sem_permissao_restauro':
        return 'O teu perfil não tem permissão para esta operação de contabilidade.';
      case 'contabilidade_nao_inicializada':
        return 'Guarda primeiro os dados do exercício e do cabeçalho SAF-T.';
      case 'servico_contabilidade_indisponivel':
        return 'O serviço de contabilidade está temporariamente indisponível. Tenta novamente dentro de momentos.';
      default:
        return 'Não foi possível concluir a operação. Tenta novamente.';
    }
  }
  return erro instanceof Error && erro.message ? erro.message : 'Não foi possível concluir a operação.';
}

function semMeta(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const remover = new Set(['_uid', '_atualizadoEm']);
  for (const [k, v] of Object.entries(obj)) if (!remover.has(k)) out[k] = v;
  return out;
}

/** Reconstrói o estado da contabilidade a partir dos documentos do Firestore. */
export function montarContabilidadeRemota(
  config: Record<string, unknown>,
  lancamentosDocs: DocSnapshotData[],
  auditoriaDocs: DocSnapshotData[],
  fechosDocs: DocSnapshotData[],
  empresaId: string,
): ContabilidadeEmpresa {
  const cfg = semMeta(config);
  const lancamentos = lancamentosDocs
    .map((d) => {
      const l = semMeta(d.data) as unknown as LancamentoContabil;
      return { ...l, id: d.id };
    })
    .sort((a, b) => (a.criadoEm - b.criadoEm) || a.id.localeCompare(b.id));
  const auditoria = auditoriaDocs
    .map((d) => {
      const e = semMeta(d.data) as unknown as EventoAuditoriaContabil;
      return { ...e, id: d.id };
    })
    .sort((a, b) => (a.em - b.em) || a.id.localeCompare(b.id));
  const periodosFechados: Record<string, PeriodoFechado> = {};
  for (const d of fechosDocs) {
    const f = d.data as Partial<PeriodoFechado>;
    periodosFechados[d.id] = {
      fechadoEm: typeof f.fechadoEm === 'number' ? f.fechadoEm : 0,
      fechadoPor: typeof f.fechadoPor === 'string' ? f.fechadoPor : '',
    };
  }
  return {
    versao: VERSAO_CONTABILIDADE,
    empresaId,
    exercicio: cfg.exercicio as DadosExercicio,
    taxonomia: cfg.taxonomia as ContabilidadeEmpresa['taxonomia'],
    contas: (cfg.contas as ContabilidadeEmpresa['contas']) || [],
    diarios: (cfg.diarios as ContabilidadeEmpresa['diarios']) || [],
    saldosAbertura: (cfg.saldosAbertura as ContabilidadeEmpresa['saldosAbertura']) || {},
    lancamentos,
    periodosFechados,
    auditoria,
    configSaft: cfg.configSaft as ContabilidadeEmpresa['configSaft'],
    atualizadoEm: typeof cfg.atualizadoEm === 'number' ? cfg.atualizadoEm : 0,
  };
}
