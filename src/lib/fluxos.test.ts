// Testes do documento word:fluxos (Demonstração de Fluxos de Caixa).
// Correr: node --import tsx src/lib/fluxos.test.ts
//
// Regras protegidas (auditoria 28-dez-2026):
//  - desconhecido → — (traço único); zero explícito → 0,00; nunca célula vazia;
//  - totais só fecham com todas as rubricas da secção conhecidas;
//  - "Preenchido" (completo) só com as 10 rubricas canónicas;
//  - variação reconciliada com os saldos (e divergência avisada);
//  - nota de origem verdadeira (SAF-T vs manual) e AO90 ("método direto");
//  - HTML pronto para .doc (lang, thead/scope/caption, assinaturas com espaço).
import {
  buildFluxosCaixa, fillStatusFor, makeEditableHtml,
} from './wordDocs';
import { stripAtPage, stripAtMedia } from './printPaged';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}

const office = {
  tipo: 'sociedade', nome: 'Gabinete Fictício & Associados, Lda', nif: '509999999',
  cedulaProfissional: '12345', contabilistaResponsavel: 'Marta Fictícia', localidade: 'Leiria',
  email: 'geral@gabinete-ficticio.pt', telefone: '244 000 000', corPrimaria: '#0677FF',
} as unknown as OfficeSettings;

const mkEmp = (contabilidade: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  id: 'e-ficticia', nome: 'Empresa Fictícia, Lda', nif: '501234567', createdAt: 1, updatedAt: 1,
  profile: {
    nomeCliente: 'Empresa Fictícia, Lda', nif: '501234567', contabilidade,
    ...(extra.profile as Record<string, unknown> | undefined),
  },
  previsa: { periodo: 2026, ...(extra.previsa as Record<string, unknown> | undefined) },
  sims: {},
  ...extra,
}) as unknown as EmpresaRecord;

// ── Fixtures da auditoria ────────────────────────────────────────────────────
const completo = {
  caixaInicio: 10000, caixaDepositos: 71500,
  fcRecebimentosClientes: 260000, fcPagamentosFornecedores: 84000, fcPagamentosPessoal: 92000,
  fcImpostoRendimento: 12500, fcOutrosOperacionais: 3000, fcPagamentosInvestimento: 18000,
  fcRecebimentosInvestimento: 2500, fcFinanciamentosObtidos: 12000, fcPagamentosFinanciamento: 9500,
  fcRealizacoesCapital: 0,
};
const incoerente = { ...completo, caixaDepositos: 23500 };
const saftZero = {
  ...completo,
  fcFinanciamentosObtidos: 0, fcPagamentosFinanciamento: 0, fcRealizacoesCapital: 0,
};
const parciais2 = {
  caixaInicio: 5000, caixaDepositos: 6800,
  fcRecebimentosClientes: 40000, fcPagamentosFornecedores: 15000,
};
const parciais3 = { ...parciais2, fcPagamentosPessoal: 9000 };
const soCaixa = { caixaInicio: 1000, caixaDepositos: 500 };
const variacaoZero = {
  caixaInicio: 5000, caixaDepositos: 5000,
  fcRecebimentosClientes: 40000, fcPagamentosFornecedores: 15000, fcPagamentosPessoal: 9000,
  fcOutrosOperacionais: 0, fcPagamentosInvestimento: 2000,
};
const zeroExato = {
  caixaInicio: 5000, caixaDepositos: 5000,
  fcRecebimentosClientes: 40000, fcPagamentosFornecedores: 30000, fcPagamentosPessoal: 10000,
};

// ── Helpers de leitura do HTML ───────────────────────────────────────────────
const ENT: Record<string, string> = {
  '&mdash;': '—', '&#8212;': '—', '&aacute;': 'á', '&agrave;': 'à', '&acirc;': 'â',
  '&atilde;': 'ã', '&ccedil;': 'ç', '&eacute;': 'é', '&ecirc;': 'ê', '&iacute;': 'í',
  '&oacute;': 'ó', '&ocirc;': 'ô', '&otilde;': 'õ', '&uacute;': 'ú', '&laquo;': '«',
  '&raquo;': '»', '&middot;': '·', '&nbsp;': ' ', '&euro;': '€', '&amp;': '&',
};
const txt = (s: string) => s
  .replace(/<[^>]+>/g, '')
  .replace(/&(?:mdash|aacute|agrave|acirc|atilde|ccedil|eacute|ecirc|iacute|oacute|ocirc|otilde|uacute|laquo|raquo|middot|nbsp|euro|amp);|&#8212;/g, (m) => ENT[m] ?? m)
  .replace(/\s+/g, ' ').trim();

interface Row { label: string; valor: string; tot: boolean; sec: boolean }
function rowsOf(html: string): Row[] {
  const table = html.match(/<table class="dr">([\s\S]*?)<\/table>/)?.[1] ?? '';
  const out: Row[] = [];
  for (const tr of table.matchAll(/<tr([^>]*)>([\s\S]*?)<\/tr>/g)) {
    const attrs = tr[1];
    if (/<th[\s>]/.test(tr[2])) continue; // cabeçalho da tabela
    const tds = [...tr[2].matchAll(/<td([^>]*)>([\s\S]*?)<\/td>/g)];
    if (tds.length === 0) continue;
    if (tds.length === 1 && /colspan="3"/.test(tds[0][1])) {
      out.push({ label: txt(tds[0][2]), valor: '', tot: true, sec: true });
      continue;
    }
    out.push({
      label: txt(tds[0]?.[2] ?? ''),
      valor: txt(tds[2]?.[2] ?? ''),
      tot: /class="tot"/.test(attrs),
      sec: false,
    });
  }
  return out;
}
const valOf = (rows: Row[], labelPart: string) => {
  const row = rows.find((r) => !r.sec && r.label.includes(labelPart));
  if (!row) throw new Error(`linha não encontrada: ${labelPart}`);
  return row.valor;
};
const chartVals = (html: string) =>
  [...html.matchAll(/<span class="val">([\s\S]*?)<\/span>/g)].map((m) => txt(m[1]));

function semCelulasVazias(nome: string, html: string): Row[] {
  const rows = rowsOf(html);
  const vazias = rows.filter((r) => !r.sec && r.valor === '');
  ok(`${nome}: nenhuma célula de valor em branco`, vazias.length === 0);
  const validos = rows.filter((r) => !r.sec);
  ok(`${nome}: 18 linhas de valores`, validos.length === 18);
  return rows;
}

// ── completo ─────────────────────────────────────────────────────────────────
{
  const emp = mkEmp(completo);
  const html = buildFluxosCaixa(emp, office);
  ok('completo: badge completo', fillStatusFor('fluxos', emp, office) === 'completo');
  const rows = semCelulasVazias('completo', html);
  ok('completo: Recebimentos 260.000,00', valOf(rows, 'Recebimentos de clientes') === '260.000,00');
  ok('completo: Pag. fornecedores (84.000,00)', valOf(rows, 'Pagamentos a fornecedores') === '(84.000,00)');
  ok('completo: Caixa gerada 84.000,00', valOf(rows, 'Caixa gerada') === '84.000,00');
  ok('completo: Total operacional 74.500,00', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '74.500,00');
  ok('completo: Subsídios/juros = — (nunca vazio)', valOf(rows, 'Subsídios ao investimento') === '—');
  ok('completo: Total investimento (15.500,00)', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '(15.500,00)');
  ok('completo: Realizações de capital 0,00 (zero explícito)', valOf(rows, 'Realizações de capital') === '0,00');
  ok('completo: Total financiamento 2.500,00', valOf(rows, 'Total fluxos de caixa das atividades de financiamento') === '2.500,00');
  ok('completo: Variação 61.500,00 (= Σ atividades)', valOf(rows, 'Variação de caixa') === '61.500,00');
  ok('completo: Caixa início 10.000,00', valOf(rows, 'início do período') === '10.000,00');
  ok('completo: Caixa fim 71.500,00', valOf(rows, 'fim do período') === '71.500,00');
  ok('completo: sem aviso de parcial', !html.includes('Documento parcial'));
  ok('completo: sem nota de reconciliação', !html.includes('reconciliação') && !html.includes('reconciliável'));
  ok('completo: nota de origem manual (não afirma SAF-T)',
    txt(html).includes('manualmente') && !txt(html).includes('derivados automaticamente'));
  ok('completo: rubrica sem valor registado é explicada', txt(html).includes('Subsídios ao investimento / juros e rendimentos') && txt(html).includes('não tem valor registado'));
  ok('completo: AO90 método direto', html.includes('direto') && !/directo/i.test(html));
  ok('completo: lang pt-PT', /<html[^>]*lang="pt-PT"/.test(html));
  ok('completo: tabela com thead/scope/caption',
    /<thead>/.test(html) && /scope="col"/.test(html) && /<caption/.test(html));
  ok('completo: assinaturas com espaço ≥18 mm (54pt)', html.includes('padding-top:54pt'));
  ok('completo: nomes do gerente e do CC', txt(html).includes('Marta Fictícia') && txt(html).includes('Cédula 12345'));
  ok('completo: gráfico com 3 valores formatados',
    JSON.stringify(chartVals(html)) === JSON.stringify(['74.500,00', '(15.500,00)', '2.500,00']));
  ok('completo: CSS de impressão sobrevive ao strip (sem engolir body)',
    (() => {
      const style = html.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
      const limpo = stripAtPage(stripAtMedia(stripAtMedia(style, 'print'), 'screen'));
      return limpo.includes('body { font-family') && !/@page\s*\{/.test(limpo);
    })());
  ok('completo: corpo 10.5pt e cabeçalhos ≥8pt', html.includes('font-size: 10.5pt') && html.includes('font-size: 8.5pt'));
  ok('completo: .doc editável continua possível', makeEditableHtml(html).includes('contenteditable="true"'));
  ok('completo: HTML .doc completo', /<\/body>\s*<\/html>\s*$/.test(html));
}

// ── incoerente: variação não reconcilia com os saldos ────────────────────────
{
  const emp = mkEmp(incoerente);
  const html = buildFluxosCaixa(emp, office);
  const rows = semCelulasVazias('incoerente', html);
  ok('incoerente: Variação = Σ atividades 61.500,00', valOf(rows, 'Variação de caixa') === '61.500,00');
  ok('incoerente: nota de reconciliação com os dois valores',
    txt(html).includes('reconciliação') && txt(html).includes('61.500,00') && txt(html).includes('13.500,00'));
  ok('incoerente: avisa movimentos por explicar', txt(html).includes('movimentos por explicar'));
}

// ── saftZero: zeros explícitos contam como dados ─────────────────────────────
{
  const emp = mkEmp(saftZero);
  const html = buildFluxosCaixa(emp, office);
  ok('saftZero: badge completo', fillStatusFor('fluxos', emp, office) === 'completo');
  const rows = semCelulasVazias('saftZero', html);
  ok('saftZero: Financiamentos obtidos 0,00', valOf(rows, 'Financiamentos obtidos') === '0,00');
  ok('saftZero: Pag. financiamento 0,00', valOf(rows, 'Pagamentos: financiamentos') === '0,00');
  ok('saftZero: Total financiamento 0,00', valOf(rows, 'Total fluxos de caixa das atividades de financiamento') === '0,00');
  ok('saftZero: Total investimento (15.500,00)', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '(15.500,00)');
  ok('saftZero: sem parcial', !html.includes('Documento parcial'));
}

// ── parciais2: caso obrigatório da auditoria ─────────────────────────────────
{
  const emp = mkEmp(parciais2);
  const html = buildFluxosCaixa(emp, office);
  ok('parciais2: badge parcial', fillStatusFor('fluxos', emp, office) === 'parcial');
  const rows = semCelulasVazias('parciais2', html);
  ok('parciais2: Recebimentos 40.000,00', valOf(rows, 'Recebimentos de clientes') === '40.000,00');
  ok('parciais2: Pag. fornecedores (15.000,00)', valOf(rows, 'Pagamentos a fornecedores') === '(15.000,00)');
  ok('parciais2: Pag. pessoal —', valOf(rows, 'Pagamentos ao pessoal') === '—');
  ok('parciais2: Caixa gerada 25.000,00', valOf(rows, 'Caixa gerada') === '25.000,00');
  ok('parciais2: imposto —', valOf(rows, 'imposto sobre o rendimento') === '—');
  ok('parciais2: outros —', valOf(rows, 'Outros recebimentos/pagamentos') === '—');
  ok('parciais2: Total operacional — (não fecha com 2/5)', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '—');
  ok('parciais2: pag investimento —', valOf(rows, 'Pagamentos respeitantes') === '—');
  ok('parciais2: rec investimento —', valOf(rows, 'Recebimentos provenientes') === '—');
  ok('parciais2: subsídios/juros —', valOf(rows, 'Subsídios ao investimento') === '—');
  ok('parciais2: Total investimento —', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '—');
  ok('parciais2: Total financiamento —', valOf(rows, 'Total fluxos de caixa das atividades de financiamento') === '—');
  ok('parciais2: Variação — (não mostra 1.800 fechado)', valOf(rows, 'Variação de caixa') === '—');
  ok('parciais2: Caixa início 5.000,00', valOf(rows, 'início do período') === '5.000,00');
  ok('parciais2: Caixa fim 6.800,00', valOf(rows, 'fim do período') === '6.800,00');
  const dashCells = rows.filter((r) => !r.sec && r.valor === '—').length;
  const numCells = rows.filter((r) => !r.sec && r.valor !== '—').length;
  ok('parciais2: 13 traços e 5 números (nenhuma célula vazia)', dashCells === 13 && numCells === 5);
  ok('parciais2: aviso Documento parcial visível', txt(html).includes('Documento parcial') && txt(html).includes('8 de 10 rubricas'));
  ok('parciais2: aviso lista rubricas em falta', txt(html).includes('Pagamentos ao pessoal') && txt(html).includes('Recebimentos de investimento'));
  ok('parciais2: nota de saldos não reconciliável', txt(html).includes('não reconciliável com os fluxos disponíveis') && txt(html).includes('1.800,00'));
  ok('parciais2: gráfico sem barras para dados ausentes',
    JSON.stringify(chartVals(html)) === JSON.stringify(['—', '—', '—']) && /style="width:0%"/.test(html));
  ok('parciais2: nota manual, sem prometer balancete', txt(html).includes('manualmente') && !txt(html).includes('balancete'));
}

// ── parciais3: 3 rubricas continua parcial (antes dizia completo) ────────────
{
  const emp = mkEmp(parciais3);
  const html = buildFluxosCaixa(emp, office);
  ok('parciais3: badge parcial', fillStatusFor('fluxos', emp, office) === 'parcial');
  const rows = semCelulasVazias('parciais3', html);
  ok('parciais3: Caixa gerada 16.000,00', valOf(rows, 'Caixa gerada') === '16.000,00');
  ok('parciais3: Total operacional —', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '—');
  ok('parciais3: aviso de parcial', txt(html).includes('Documento parcial'));
}

// ── variacaoZero e zeroExato: zeros explícitos nunca apagados ───────────────
{
  const emp = mkEmp(variacaoZero);
  const html = buildFluxosCaixa(emp, office);
  ok('variacaoZero: badge parcial', fillStatusFor('fluxos', emp, office) === 'parcial');
  const rows = semCelulasVazias('variacaoZero', html);
  ok('variacaoZero: Outros operacionais 0,00', valOf(rows, 'Outros recebimentos/pagamentos') === '0,00');
  ok('variacaoZero: Variação 0,00', valOf(rows, 'Variação de caixa') === '0,00');
  ok('variacaoZero: Total operacional —', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '—');
  ok('variacaoZero: Total investimento —', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '—');
}
{
  const emp = mkEmp(zeroExato);
  const html = buildFluxosCaixa(emp, office);
  ok('zeroExato: badge parcial', fillStatusFor('fluxos', emp, office) === 'parcial');
  const rows = semCelulasVazias('zeroExato', html);
  ok('zeroExato: Caixa gerada 0,00', valOf(rows, 'Caixa gerada') === '0,00');
  ok('zeroExato: Variação 0,00', valOf(rows, 'Variação de caixa') === '0,00');
  ok('zeroExato: Total operacional — (imposto/outros em falta)', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '—');
  ok('zeroExato: sem barras mínimas para dados em falta', /style="width:0%"/.test(html) && !/width:1\.5%/.test(html));
}

// ── soCaixa / vazio: sem fluxos, nota honesta ────────────────────────────────
{
  const emp = mkEmp(soCaixa);
  const html = buildFluxosCaixa(emp, office);
  ok('soCaixa: badge parcial (só caixa)', fillStatusFor('fluxos', emp, office) === 'parcial');
  const rows = semCelulasVazias('soCaixa', html);
  ok('soCaixa: linhas de fluxo com traço único', rows.filter((r) => !r.sec && r.valor === '—').length === 15);
  ok('soCaixa: Variação (500,00)', valOf(rows, 'Variação de caixa') === '(500,00)');
  ok('soCaixa: Caixa início 1.000,00', valOf(rows, 'início do período') === '1.000,00');
  ok('soCaixa: Caixa fim 500,00', valOf(rows, 'fim do período') === '500,00');
  ok('soCaixa: nota não fala de balancete/classificação/SAF-T',
    !txt(html).includes('balancete') && !txt(html).includes('classifica') && !txt(html).includes('SAF-T'));
  ok('soCaixa: sem documento parcial (não há fluxos nenhuns)', !html.includes('Documento parcial'));
}
{
  const emp = mkEmp({});
  const html = buildFluxosCaixa(emp, office);
  ok('vazio: badge modelo', fillStatusFor('fluxos', emp, office) === 'modelo');
  const rows = semCelulasVazias('vazio', html);
  ok('vazio: todas as linhas de valor com —', rows.filter((r) => !r.sec).every((r) => r.valor === '—'));
  ok('vazio: nota não fala de balancete', !txt(html).includes('balancete'));
  ok('vazio: sem traço de 7 em-dashes', !html.includes('&#8212;&#8212;'));
}

// ── Subsídios/juros (campo novo) e origens ───────────────────────────────────
{
  const emp = mkEmp({ ...completo, fcSubsidiosJurosInvestimento: 700 });
  const html = buildFluxosCaixa(emp, office);
  const rows = semCelulasVazias('subsídios', html);
  ok('subsídios: linha recebe 700,00', valOf(rows, 'Subsídios ao investimento') === '700,00');
  ok('subsídios: Total investimento soma (14.800,00)', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '(14.800,00)');
  ok('subsídios: completo com 11 valores conhecidos', fillStatusFor('fluxos', emp, office) === 'completo');
  ok('subsídios: sem nota de rubrica sem valor', !txt(html).includes('não tem valor registado'));
}
{
  // Parcial com a secção de investimento toda conhecida (inclui subsídios).
  const emp = mkEmp({
    fcRecebimentosClientes: 100, fcRecebimentosInvestimento: 2500,
    fcPagamentosInvestimento: 18000, fcSubsidiosJurosInvestimento: 700,
  });
  const rows = semCelulasVazias('investimento parcial', buildFluxosCaixa(emp, office));
  ok('investimento parcial: total da secção fecha (14.800,00)', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '(14.800,00)');
  ok('investimento parcial: total operacional —', valOf(rows, 'Total fluxos de caixa das atividades operacionais') === '—');
}
{
  // Parcial sem o campo de subsídios: não soma a ausência no total de investimento.
  const emp = mkEmp({
    fcRecebimentosClientes: 100, fcRecebimentosInvestimento: 2500, fcPagamentosInvestimento: 18000,
  });
  const rows = semCelulasVazias('investimento sem subsídios', buildFluxosCaixa(emp, office));
  ok('investimento sem subsídios: total investimento —', valOf(rows, 'Total fluxos de caixa das atividades de investimento') === '—');
  ok('investimento sem subsídios: linha —', valOf(rows, 'Subsídios ao investimento') === '—');
}
{
  // Origem SAF-T (novo campo ou perfil legado importado) → aviso de heurística.
  const emp = mkEmp({ ...completo, fluxosOrigem: 'saft' });
  const t = txt(buildFluxosCaixa(emp, office));
  ok('origem saft: nota diz derivados dos diários do SAF-T', t.includes('derivados automaticamente') && t.includes('SAF-T'));
  ok('origem saft: avisa classificação automática e revisão', t.includes('contrapartida dominante') && t.includes('reveja a classificação'));
  ok('origem saft: AO90 método direto', t.includes('método direto') && !t.includes('directo'));
  const legado = txt(buildFluxosCaixa(mkEmp({ ...completo, saftImportado: true }), office));
  ok('origem legado: saftImportado sem fluxosOrigem → SAF-T', legado.includes('derivados automaticamente'));
  const manual = txt(buildFluxosCaixa(mkEmp({ ...completo, saftImportado: true, fluxosOrigem: 'manual' }), office));
  ok('origem manual: edição manual prevalece sobre saftImportado', manual.includes('manualmente') && !manual.includes('derivados automaticamente'));
}

// ── Layout do gráfico e da folha (auditoria visual 28-dez-2026) ──────────────
{
  const html = buildFluxosCaixa(mkEmp(completo), office);
  ok('gráfico: cada barra vive numa caixa própria .barc (não é o table-cell)',
    (html.match(/<span class="barc"><span class="bar"><i /g) ?? []).length === 3
    && !/<span class="bar"><i/.test(html.replace(/<span class="barc"><span class="bar"><i /g, '')));
  ok('gráfico: .bar é bloco de altura fixa 4.2pt (não estica com a linha)',
    html.includes('.chart .bar { display: block; width: 100%; height: 4.2pt;')
    && html.includes('.chart .bar i { display: block; height: 4.2pt;'));
  ok('gráfico: rótulo com 150pt e sem quebra (não parte «Atividades de investimento»)',
    html.includes('.chart .row > span:first-child { width: 150pt; white-space: nowrap; }'));
  ok('documento: wrapper .doc-fluxos + título a 14pt (uma linha, sem «2025» órfão)',
    html.includes('<div class="doc-fluxos">') && html.includes('.doc-fluxos h1.title { font-size: 14pt; }'));
  ok('documento: linhas da tabela compactas para as assinaturas caberem na folha',
    html.includes('.doc-fluxos table.dr td, .doc-fluxos table.dr th { padding-top: 1.6pt; padding-bottom: 1.6pt; }'));
  ok('documento: rodapé continua dentro do wrapper .doc-fluxos',
    /<\/div><\/body>/i.test(html) && html.lastIndexOf('class="ftr"') < html.lastIndexOf('</div></body>'));
  ok('documento: assinaturas mantêm ≥18 mm livres (54pt)', html.includes('padding-top:54pt'));
  ok('documento: NIF do cabeçalho sem quebra (white-space: nowrap)', /\.hdr \.r \{[^}]*white-space: nowrap; \}/.test(html));
  const parcial = buildFluxosCaixa(mkEmp(parciais2), office);
  ok('parcial: mesmo gráfico com caixa própria nas 3 linhas',
    (parcial.match(/<span class="barc"><span class="bar"><i /g) ?? []).length === 3
    && JSON.stringify(chartVals(parcial)) === JSON.stringify(['—', '—', '—']));
}

// ── fillStatusFor: outros estados não regridem ───────────────────────────────
{
  const emp = mkEmp({ fcRecebimentosClientes: 0, ...completo });
  ok('fillStatus: zeros explícitos contam para completo', fillStatusFor('fluxos', emp, office) === 'completo');
  const soSub = mkEmp({ fcSubsidiosJurosInvestimento: 700 });
  ok('fillStatus: só subsídios → parcial', fillStatusFor('fluxos', soSub, office) === 'parcial');
}

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes dos Fluxos de Caixa passaram.');
