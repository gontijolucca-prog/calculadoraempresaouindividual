/**
 * Relatório PDF do simulador IMT (sim:imt) — dedicado.
 *
 * Diferenças face ao relatório genérico (P1.1/P0.3/P0.4):
 *  • sem bloco «Enquadramento da empresa» (não se aplica a uma aquisição
 *    pessoal): em seu lugar, «Pressupostos do imóvel e do comprador»;
 *  • parâmetros e resultados vêm da fonte única `imtResumo` (os mesmos
 *    números do ecrã e do histórico);
 *  • «Como se calcula» mostra a memória de cálculo do caso (tabela, escalão,
 *    taxa, parcela a abater, IMT, Imposto de Selo, IMT Jovem e base legal);
 *  • destaques com «Total de impostos» primeiro e poupança em isenção total.
 */
import { RelatorioPdf } from './reportPdf';
import { nomeMarcaDocumento } from './marcaDocumento';
import { imtResumo } from './imtResumo';
import type { OfficeSettings } from './officeSettings';

export interface ImtPdfOptions {
  state: unknown;
  cliente?: string;
  nif?: string;
  escritorio?: Partial<OfficeSettings>;
  nomeFicheiro?: string;
}

/** Rodapé curto do documento IMT (um único aviso legal com a caixa de pressupostos). */
export const IMT_RODAPE = 'Estimativa indicativa — não substitui o Contabilista Certificado.';

/** Caixa «Pressupostos e limitações» (C11): estimativa, fonte das tabelas, IMT Jovem e limites não modelados. */
export const IMT_PRESSUPOSTOS =
  'Pressupostos e limitações: base de cálculo = valor de aquisição indicado (o simulador não verifica o VPT nem outros ónus); '
  + 'comprador residente em Portugal; um comprador. O relatório cobre apenas IMT e Imposto do Selo: não inclui honorários, '
  + 'escritura, registo predial, comissão imobiliária nem IMI. Tabelas de 2026 (OE 2026 / Ofício Circulado n.º 40129/2026), '
  + 'CIMT arts. 17.º e 11.º-A (DL n.º 48-A/2024). IMT Jovem: o simulador só testa a idade (18 a 35 anos), o tipo HPP e a '
  + '1.ª habitação; o benefício depende de mais condições legais (não ser dependente, não ter tido habitação própria nos 3 anos '
  + 'anteriores, residência fiscal, prazos de 6 meses/6 anos). Limites não modelados: não residentes (taxa única de 7,5%), '
  + 'compropriedade (benefício só na quota do jovem) e VPT superior ao preço. '
  + 'Os resultados são estimativas dependentes dos pressupostos assumidos e dos dados introduzidos e não constituem proposta, '
  + 'garantia de resultado nem aconselhamento fiscal ou jurídico; não substituem o Contabilista Certificado.';

export const IMT_PDF_TITULO = 'Simulação de IMT e Imposto do Selo';

export function construirRelatorioImt(opts: ImtPdfOptions): RelatorioPdf {
  const resumo = imtResumo(opts.state);
  if (!resumo) throw new Error('Simulação IMT sem valor de aquisição.');
  const o = (opts.escritorio ?? {}) as Partial<OfficeSettings>;

  const pdf = new RelatorioPdf({
    titulo: IMT_PDF_TITULO,
    subtitulo: 'Relatório resumido da simulação efetuada.',
    cliente: opts.cliente?.trim() || 'Por preencher',
    nif: opts.nif?.trim() || 'Por preencher',
    escritorio: { nome: o.nome, corPrimaria: o.corPrimaria, logoDataUrl: o.logoDataUrl },
    nomeFicheiro: opts.nomeFicheiro || 'Simulacao_IMT',
    multipagina: true,
    rodape: IMT_RODAPE,
  });

  pdf.destaques(resumo.destaques);
  pdf.seccao('Parâmetros da simulação').tabela(resumo.inputs);
  pdf.seccao('Resultado da simulação').tabela(resumo.resultados).paragrafo(resumo.jovem.motivo);
  pdf.seccao('Pressupostos do imóvel e do comprador').tabela(resumo.pressupostos);
  pdf.seccao('Escritório').tabela([
    { label: 'Nome', valor: nomeMarcaDocumento(o, 'Por preencher') },
    { label: 'NIF', valor: o.nif || 'Por preencher' },
    { label: 'Cédula / OCC', valor: [o.cedulaProfissional, o.numeroInscricaoOCC].filter(Boolean).join(' · ') || 'Por preencher' },
    { label: 'Contacto', valor: [o.email, o.telefone].filter(Boolean).join(' · ') || 'Por preencher' },
    { label: 'Morada', valor: [o.morada, o.codigoPostal, o.localidade].filter(Boolean).join(', ') || 'Por preencher' },
  ]);
  pdf.seccao('Como se calcula');
  for (const linha of resumo.metodo) pdf.paragrafo(linha);
  const baseLegal = resumo.baseLegal.replace(/\.+$/, '');
  if (baseLegal) pdf.paragrafo(`Base legal: ${baseLegal}.`);
  pdf.nota(IMT_PRESSUPOSTOS);
  return pdf;
}
