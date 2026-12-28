/**
 * Relatório PDF do simulador de Salário Líquido (sim:salario) — dedicado.
 *
 * Fonte única dos números: salarioParamsFromState → calcSalarioLiquido (via
 * simSummary/simResults), pelo que o PDF mostra exatamente o que o ecrã mostra.
 * Multi-página (nunca encolhe nem trunca), com:
 *  • destaques (líquido mensal, custo empregador mensal, custo total anual);
 *  • parâmetros completos e legíveis;
 *  • resultado detalhado (composição mensal, encargos, perspectiva anual,
 *    tabela aplicada e IRS Jovem);
 *  • «Como se calcula» completo (R5) e um único aviso legal (R7);
 *  • rodapé curto próprio (não repete «Cálculos indicativos»).
 */
import { RelatorioPdf } from './reportPdf';
import { nomeMarcaDocumento } from './marcaDocumento';
import { detailSimulacao } from './simSummary';
import { destaquesSalario, resultSimulacao } from './simResults';
import {
  rotuloAtividadePrincipal, rotuloRegimeContabilidade, rotuloTipoEntidade,
} from './rotulosDocumento';
import {
  SALARIO_METODO, SALARIO_PDF_SUBTITULO, SALARIO_PDF_TITULO,
  nomeFicheiroSalario, notaSalario, rodapeSalario,
} from './salarioRelatorio';
import type { OfficeSettings } from './officeSettings';
import type { ClientProfile } from '../ClientProfile';

export interface SalarioPdfOptions {
  state: unknown;
  /** Nome do cliente/empresa tal como sai no cabeçalho (vazio → «Por preencher»). */
  cliente?: string;
  nif?: string;
  escritorio?: Partial<OfficeSettings>;
  profile?: Partial<ClientProfile>;
}

const eurOuPorPreencher = (x: unknown): string => (typeof x === 'number' && Number.isFinite(x) && x > 0
  ? new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(x)
  : 'Por preencher');

export function construirRelatorioSalario(opts: SalarioPdfOptions): RelatorioPdf {
  const o = (opts.escritorio ?? {}) as Partial<OfficeSettings>;
  const perfil = (opts.profile ?? {}) as Record<string, unknown>;
  const state = opts.state;

  const pdf = new RelatorioPdf({
    titulo: SALARIO_PDF_TITULO,
    subtitulo: SALARIO_PDF_SUBTITULO,
    cliente: opts.cliente?.trim() || 'Por preencher',
    nif: opts.nif?.trim() || 'Por preencher',
    escritorio: { nome: o.nome, corPrimaria: o.corPrimaria, logoDataUrl: o.logoDataUrl },
    nomeFicheiro: nomeFicheiroSalario(
      typeof perfil.nomeCliente === 'string' && perfil.nomeCliente.trim() ? perfil.nomeCliente : opts.cliente,
    ),
    multipagina: true,
    rodape: rodapeSalario(o),
  });

  const escolhidos = destaquesSalario(state);
  if (escolhidos.length >= 2) pdf.destaques(escolhidos);
  pdf.seccao('Parâmetros da simulação').tabela(detailSimulacao('salario', state));
  pdf.seccao('Resultado da simulação').tabela(resultSimulacao('salario', state, perfil));

  // Enquadramento e identificação (contexto do empregador; etiquetas legíveis).
  pdf.seccao('Enquadramento da empresa').tabela([
    { label: 'Tipo de entidade', valor: rotuloTipoEntidade(perfil.tipoEntidade) },
    { label: 'Regime de contabilidade', valor: rotuloRegimeContabilidade(perfil.regimeContabilidade) },
    { label: 'Atividade principal', valor: rotuloAtividadePrincipal(perfil.atividadePrincipal) },
    { label: 'Faturação anual prevista', valor: eurOuPorPreencher(perfil['faturaçaoAnualPrevista'] ?? perfil.faturacaoAnualPrevista) },
    { label: 'Nº de funcionários', valor: String(perfil.nrFuncionarios ?? '—') },
    { label: 'Ano fiscal', valor: '2026 (OE 2026)' },
  ]);

  pdf.seccao('Escritório').tabela([
    { label: 'Nome', valor: nomeMarcaDocumento(o, 'Por preencher') },
    { label: 'NIF', valor: o.nif || 'Por preencher' },
    { label: 'Cédula / OCC', valor: [o.cedulaProfissional, o.numeroInscricaoOCC].filter(Boolean).join(' · ') || 'Por preencher' },
    { label: 'Contacto', valor: [o.email, o.telefone].filter(Boolean).join(' · ') || 'Por preencher' },
    { label: 'Morada', valor: [o.morada, o.codigoPostal, o.localidade].filter(Boolean).join(', ') || 'Por preencher' },
  ]);

  pdf.seccao('Como se calcula').paragrafo(SALARIO_METODO);
  pdf.nota(notaSalario(state));
  return pdf;
}
