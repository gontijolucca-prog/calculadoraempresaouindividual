/**
 * Exportação SAF-T (PT) da contabilidade — versão 1.04_01 (Portaria n.º
 * 302/2016, de 2 de dezembro, com a redação da Declaração de Retificação
 * n.º 2-A/2017).
 *
 * O ficheiro é gerado a partir dos processamentos reais da aplicação. Antes de
 * gerar, todas as tabelas e campos obrigatórios são validados: se existir
 * qualquer erro, a exportação é recusada (requisito h) da Portaria 293/2017).
 */
import { calcularBalancete, dataValida, formatarEurSaft, validarAbertura, validarDiarios, validarLancamento, validarPlano } from './motor';
import type { ContabilidadeEmpresa, LancamentoContabil } from './tipos';

export const SAFT_VERSAO = '1.04_01';
export const SAFT_NAMESPACE = 'urn:OECD:StandardAuditFile-Tax:PT_1.04_01';

export interface OpcoesSaft {
  /** Data de criação do ficheiro (AAAA-MM-DD); por omissão, hoje. */
  dataCriacao?: string;
  headerComment?: string;
}

export interface ResultadoSaft {
  ok: boolean;
  xml?: string;
  erros?: string[];
}

function escaparXml(valor: string): string {
  return String(valor ?? '')
    // Remove caracteres de controlo proibidos em XML 1.0.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const tag = (nome: string, valor: string): string => `<${nome}>${escaparXml(valor)}</${nome}>`;

function hojeIso(): string {
  const d = new Date();
  const dois = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
}

export function validarParaSaft(contab: ContabilidadeEmpresa): string[] {
  const erros: string[] = [];
  const eq = contab?.exercicio;
  if (!eq) return ['Faltam os dados do exercício.'];
  if (!Number.isInteger(eq.ano) || eq.ano < 2000 || eq.ano > 9999) erros.push('Ano do exercício inválido (2000 a 9999).');
  const inicioValido = /^\d{4}-\d{2}-\d{2}$/.test(eq.inicio ?? '') && dataValida(eq.inicio ?? '');
  const fimValido = /^\d{4}-\d{2}-\d{2}$/.test(eq.fim ?? '') && dataValida(eq.fim ?? '');
  if (!inicioValido) erros.push('Data de início do exercício inválida (AAAA-MM-DD).');
  if (!fimValido) erros.push('Data de fim do exercício inválida (AAAA-MM-DD).');
  if (eq.inicio && eq.fim && eq.inicio > eq.fim) erros.push('A data de início do exercício é posterior à data de fim.');
  if (eq.inicio && /^\d{4}/.test(eq.inicio) && Number(eq.inicio.slice(0, 4)) !== eq.ano) {
    erros.push('O ano do exercício tem de coincidir com o ano da data de início.');
  }
  const companyId = (eq.companyId ?? '').trim();
  if (!companyId) erros.push('Falta a identificação do registo comercial (CompanyID).');
  else if (companyId.length > 50) erros.push('CompanyID excede 50 caracteres.');
  else if (!/^([0-9]{9}|[^\^]+ [0-9/]+)$/.test(companyId)) {
    erros.push('CompanyID inválido: use o NIF (9 algarismos) ou "Conservatória do Registo Comercial N.º/registo" (ex.: "5ª Conservatória de Lisboa 3452/23").');
  }
  if (!/^[0-9]{9}$/.test((eq.nif ?? '').trim())) erros.push('NIF da empresa inválido (9 algarismos, sem prefixo).');
  if (!eq.nome?.trim()) erros.push('Falta o nome da empresa (denominação social).');
  else if (eq.nome.trim().length > 100) erros.push('O nome da empresa excede 100 caracteres.');
  if (!eq.enderecoDetalhe?.trim()) erros.push('Falta a morada da empresa (morada detalhada).');
  else if (eq.enderecoDetalhe.trim().length > 210) erros.push('A morada detalhada excede 210 caracteres.');
  if (!eq.localidade?.trim()) erros.push('Falta a localidade da empresa.');
  else if (eq.localidade.trim().length > 50) erros.push('A localidade excede 50 caracteres.');
  if (!eq.codigoPostal?.trim()) erros.push('Falta o código postal da empresa.');
  else if (eq.codigoPostal.trim().length > 8) erros.push('O código postal tem de ter no máximo 8 caracteres (ex.: 4700-000).');
  if (eq.regiao && eq.regiao.trim().length > 50) erros.push('A região/distrito excede 50 caracteres.');
  if (!['S', 'M', 'N', 'O'].includes(contab.taxonomia)) erros.push('Referencial de taxonomia inválido.');

  const cfg = contab.configSaft;
  if (!/^[0-9]{9}$/.test((cfg?.productCompanyTaxID ?? '').trim())) {
    erros.push('Falta o NIF (9 algarismos) da entidade produtora do software (ProductCompanyTaxID).');
  }
  if (!cfg?.productID?.trim()) erros.push('Falta o nome da aplicação produtora (ProductID).');
  else if (cfg.productID.trim().length > 255) erros.push('ProductID excede 255 caracteres.');
  else if (!/^[^/]+\/[^/]+$/.test(cfg.productID.trim())) erros.push('ProductID deve ter o formato "Nome da aplicação/Nome da empresa produtora".');
  if (!cfg?.productVersion?.trim()) erros.push('Falta a versão da aplicação (ProductVersion).');
  else if (cfg.productVersion.trim().length > 30) erros.push('ProductVersion excede 30 caracteres.');
  if (!Number.isInteger(cfg?.softwareCertificateNumber) || cfg.softwareCertificateNumber < 0) {
    erros.push('SoftwareCertificateNumber inválido (use 0 se não aplicável).');
  }

  erros.push(...validarPlano(contab.contas, contab.taxonomia));
  erros.push(...validarDiarios(contab.diarios));
  erros.push(...validarAbertura(contab));

  const contas = new Set(contab.contas.map((c) => c.id));
  const diarios = new Set(contab.diarios.map((d) => d.id));
  if (!contab.lancamentos.length) erros.push('Não há movimentos contabilísticos publicados para exportar.');

  const vistos = new Set<string>();
  for (const l of contab.lancamentos) {
    if (vistos.has(l.transactionId)) erros.push(`TransactionID duplicado: ${l.transactionId}.`);
    vistos.add(l.transactionId);
    if (!diarios.has(l.diarioId)) erros.push(`Movimento ${l.transactionId}: diário inexistente (${l.diarioId}).`);
    for (const linha of l.linhas) {
      if (!contas.has(linha.contaId)) erros.push(`Movimento ${l.transactionId}: conta inexistente (${linha.contaId}).`);
    }
    erros.push(...validarLancamento(contab, l, l.id, { permitirPeriodoFechado: true }));
  }
  return [...new Set(erros)];
}

function xmlConta(c: { contaId: string; descricao: string; aberturaDebito: number; aberturaCredito: number; fechoDebito: number; fechoCredito: number; categoria: string; agrupadora?: string; taxonomia?: string }): string {
  const linhas: string[] = [];
  linhas.push(`      <Account>`);
  linhas.push(`        ${tag('AccountID', c.contaId)}`);
  linhas.push(`        ${tag('AccountDescription', c.descricao)}`);
  linhas.push(`        ${tag('OpeningDebitBalance', formatarEurSaft(c.aberturaDebito))}`);
  linhas.push(`        ${tag('OpeningCreditBalance', formatarEurSaft(c.aberturaCredito))}`);
  linhas.push(`        ${tag('ClosingDebitBalance', formatarEurSaft(c.fechoDebito))}`);
  linhas.push(`        ${tag('ClosingCreditBalance', formatarEurSaft(c.fechoCredito))}`);
  linhas.push(`        ${tag('GroupingCategory', c.categoria)}`);
  if (c.categoria !== 'GR' && c.agrupadora) linhas.push(`        ${tag('GroupingCode', c.agrupadora)}`);
  if (c.categoria === 'GM' && c.taxonomia) linhas.push(`        ${tag('TaxonomyCode', c.taxonomia)}`);
  linhas.push(`      </Account>`);
  return linhas.join('\n');
}

function xmlLinha(l: { id: string; contaId: string; debito: number; credito: number; descricao: string }, sistemaEm: string, lado: 'D' | 'C'): string {
  const tagLinha = lado === 'D' ? 'DebitLine' : 'CreditLine';
  const tagValor = lado === 'D' ? 'DebitAmount' : 'CreditAmount';
  return [
    `          <${tagLinha}>`,
    `            ${tag('RecordID', l.id)}`,
    `            ${tag('AccountID', l.contaId)}`,
    `            ${tag('SystemEntryDate', sistemaEm)}`,
    `            ${tag('Description', l.descricao)}`,
    `            ${tag(tagValor, formatarEurSaft(lado === 'D' ? l.debito : l.credito))}`,
    `          </${tagLinha}>`,
  ].join('\n');
}

function xmlTransacao(l: LancamentoContabil): string {
  const linhas: string[] = [];
  linhas.push(`      <Transaction>`);
  linhas.push(`        ${tag('TransactionID', l.transactionId)}`);
  linhas.push(`        ${tag('Period', String(l.periodo))}`);
  linhas.push(`        ${tag('TransactionDate', l.dataDocumento)}`);
  linhas.push(`        ${tag('SourceID', l.sourceId)}`);
  linhas.push(`        ${tag('Description', l.descricao)}`);
  linhas.push(`        ${tag('DocArchivalNumber', l.docArquivo)}`);
  linhas.push(`        ${tag('TransactionType', l.tipo)}`);
  linhas.push(`        ${tag('GLPostingDate', l.dataMovimento)}`);
  linhas.push(`        <Lines>`);
  for (const linha of l.linhas) {
    if (linha.debito > 0) linhas.push(xmlLinha(linha, l.sistemaEm, 'D'));
    else linhas.push(xmlLinha(linha, l.sistemaEm, 'C'));
  }
  linhas.push(`        </Lines>`);
  linhas.push(`      </Transaction>`);
  return linhas.join('\n');
}

export function gerarSaftXml(contab: ContabilidadeEmpresa, opcoes: OpcoesSaft = {}): ResultadoSaft {
  const erros = validarParaSaft(contab);
  const dataCriacao = (opcoes.dataCriacao ?? hojeIso()).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dataCriacao) || !dataValida(dataCriacao)) erros.push('Data de criação inválida (AAAA-MM-DD).');
  if (opcoes.headerComment && opcoes.headerComment.length > 255) erros.push('HeaderComment excede 255 caracteres.');
  if (erros.length) return { ok: false, erros: [...new Set(erros)] };

  const eq = contab.exercicio;
  const cfg = contab.configSaft;
  const balancete = calcularBalancete(contab);
  const contasPorId = new Map(contab.contas.map((c) => [c.id, c]));
  const totalDebito = contab.lancamentos.reduce((s, l) => s + l.linhas.reduce((x, ln) => x + ln.debito, 0), 0);
  const totalCredito = contab.lancamentos.reduce((s, l) => s + l.linhas.reduce((x, ln) => x + ln.credito, 0), 0);

  const partes: string[] = [];
  partes.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  partes.push(`<AuditFile xmlns="${SAFT_NAMESPACE}">`);
  partes.push(`  <Header>`);
  partes.push(`    ${tag('AuditFileVersion', SAFT_VERSAO)}`);
  partes.push(`    ${tag('CompanyID', eq.companyId.trim())}`);
  partes.push(`    ${tag('TaxRegistrationNumber', eq.nif.replace(/\D/g, ''))}`);
  partes.push(`    ${tag('TaxAccountingBasis', 'C')}`);
  partes.push(`    ${tag('CompanyName', eq.nome.trim())}`);
  partes.push(`    <CompanyAddress>`);
  partes.push(`      ${tag('AddressDetail', eq.enderecoDetalhe.trim())}`);
  partes.push(`      ${tag('City', eq.localidade.trim())}`);
  partes.push(`      ${tag('PostalCode', eq.codigoPostal.trim())}`);
  if (eq.regiao?.trim()) partes.push(`      ${tag('Region', eq.regiao.trim())}`);
  partes.push(`      ${tag('Country', 'PT')}`);
  partes.push(`    </CompanyAddress>`);
  partes.push(`    ${tag('FiscalYear', String(eq.ano))}`);
  partes.push(`    ${tag('StartDate', eq.inicio)}`);
  partes.push(`    ${tag('EndDate', eq.fim)}`);
  partes.push(`    ${tag('CurrencyCode', 'EUR')}`);
  partes.push(`    ${tag('DateCreated', dataCriacao)}`);
  partes.push(`    ${tag('TaxEntity', 'Sede')}`);
  partes.push(`    ${tag('ProductCompanyTaxID', cfg.productCompanyTaxID.trim())}`);
  partes.push(`    ${tag('SoftwareCertificateNumber', String(cfg.softwareCertificateNumber))}`);
  partes.push(`    ${tag('ProductID', cfg.productID.trim())}`);
  partes.push(`    ${tag('ProductVersion', cfg.productVersion.trim())}`);
  if (opcoes.headerComment?.trim()) partes.push(`    ${tag('HeaderComment', opcoes.headerComment.trim())}`);
  partes.push(`  </Header>`);
  partes.push(`  <MasterFiles>`);
  partes.push(`    <GeneralLedgerAccounts>`);
  partes.push(`      ${tag('TaxonomyReference', contab.taxonomia)}`);
  const ordemContas = [...balancete.linhas].sort((a, b) => a.contaId.localeCompare(b.contaId, 'pt', { numeric: true }));
  for (const linha of ordemContas) {
    const original = contasPorId.get(linha.contaId);
    partes.push(xmlConta({ ...linha, agrupadora: original?.agrupadora, taxonomia: original?.taxonomia }));
  }
  partes.push(`    </GeneralLedgerAccounts>`);
  partes.push(`  </MasterFiles>`);
  partes.push(`  <GeneralLedgerEntries>`);
  partes.push(`    ${tag('NumberOfEntries', String(contab.lancamentos.length))}`);
  partes.push(`    ${tag('TotalDebit', formatarEurSaft(totalDebito))}`);
  partes.push(`    ${tag('TotalCredit', formatarEurSaft(totalCredito))}`);
  // Diários: os que têm movimentos, pela ordem definida no plano de diários.
  for (const diario of contab.diarios) {
    const trans = contab.lancamentos
      .filter((l) => l.diarioId === diario.id)
      .sort((a, b) => (a.dataDocumento === b.dataDocumento ? a.transactionId.localeCompare(b.transactionId, 'pt') : a.dataDocumento.localeCompare(b.dataDocumento)));
    if (!trans.length) continue;
    partes.push(`    <Journal>`);
    partes.push(`      ${tag('JournalID', diario.id)}`);
    partes.push(`      ${tag('Description', diario.descricao)}`);
    for (const t of trans) partes.push(xmlTransacao(t));
    partes.push(`    </Journal>`);
  }
  partes.push(`  </GeneralLedgerEntries>`);
  partes.push(`</AuditFile>`);
  return { ok: true, xml: partes.join('\n') + '\n' };
}
