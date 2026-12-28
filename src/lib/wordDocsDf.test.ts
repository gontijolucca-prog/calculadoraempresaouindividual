// Testes da Demonstração Financeira — Síntese (word:df).
// Correr: node --import tsx src/lib/wordDocsDf.test.ts
//
// Regras que este ficheiro protege:
//  - zero REAL (0,00) nunca é confundido com valor ausente nem substituído por estimativa;
//  - estimativas do Previsão aparecem assinaladas (Balanço, DR, DACP) e são no máximo "parcial";
//  - Balanço (Ativo = CP + Passivo), DACP (início + movimentos = fim) e DR (RAI − imposto = RL)
//    são coerentes com as linhas visíveis; quando não fecham, o documento avisa;
//  - fluxos de caixa reconciliam com caixaInicio (fallback abertura) e nunca imprimem "()";
//  - layout editorial: <thead> real, quebras de página explícitas, sem coluna "Peça" nem .compact;
//  - texto de âmbito: não promete substituir as DF completas nem caber "numa página A4".
import { buildDemonstracoesFinanceiras, DOC_TYPES, fillStatusFor } from './wordDocs';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}

const office = {
  tipo: 'sociedade', nome: 'Pereira & Associados, Sociedade de Contabilidade, Lda.',
  nif: '509999999', cedulaProfissional: '12345', contabilistaResponsavel: 'Marta Silva',
  localidade: 'Fátima', telefone: '249 111 222', email: 'geral@pereira-associados.pt',
  logoDataUrl: '', corPrimaria: '#0677FF',
} as unknown as OfficeSettings;

const previsaFull = {
  periodo: 2025, useRaiCalc: true,
  rai_711: 180000, rai_712: 60000, rai_72: 80000, rai_74: 0, rai_75: 4000,
  rai_76: 1500, rai_77: 0, rai_78: 2500, rai_79: 300,
  rai_cmv: 120000, rai_cmc: 10000, rai_62: 52000, rai_63: 90000, rai_64: 14000,
  rai_65: 0, rai_66: 1000, rai_67: 0, rai_68: 3000, rai_69: 22800,
};

const contFull = {
  ativoFixoTangivel: 85000, ativoIntangivel: 5000, investimentosFinanceiros: 2000,
  inventarios: 40000, clientes: 55000, estadoOutrosAtivo: 4000, outrosAtivosCorrentes: 3000,
  caixaDepositos: 26000, capitalRealizado: 50000, reservasResultadosTransitados: 20000,
  resultadoLiquido: 12500, outrasVariacoesCapital: 0, financiamentosObtidos: 60000,
  fornecedores: 45000, estadoOutrosPassivo: 12500, outrosPassivos: 20000, provisoes: 0,
  impostoRendimento: 3000, caixaInicio: 18000, saftImportado: true,
  fcRecebimentosClientes: 310000, fcPagamentosFornecedores: 180000, fcPagamentosPessoal: 85000,
  fcImpostoRendimento: 3000, fcOutrosOperacionais: -4000, fcPagamentosInvestimento: 12000,
  fcRecebimentosInvestimento: 0, fcFinanciamentosObtidos: 10000, fcPagamentosFinanciamento: 28000,
  fcRealizacoesCapital: 0,
};
const aberturaFull = {
  ativoFixoTangivel: 78000, ativoIntangivel: 0, investimentosFinanceiros: 2000,
  inventarios: 35000, clientes: 48000, estadoOutrosAtivo: 3000, outrosAtivosCorrentes: 2000,
  caixaDepositos: 18000, capitalRealizado: 50000, reservasResultadosTransitados: 15000,
  resultadoLiquido: 11000, outrasVariacoesCapital: 0, financiamentosObtidos: 55000,
  fornecedores: 38000, estadoOutrosPassivo: 9000, outrosPassivos: 8000,
};

const empCompleto = {
  id: 'e1', nome: 'Comércio de Bicicletas e Acessórios do Centro, Lda.', nif: '501234567',
  createdAt: 1, updatedAt: 1, profile: { contabilidade: contFull, contabilidadeAbertura: aberturaFull }, previsa: previsaFull,
} as unknown as EmpresaRecord;

// RL real = 0, imposto real = 0, outrosPassivos 32.500 para o Passivo real ser 150.000.
const empZeroReal = {
  id: 'e2', nome: 'Sociedade Sem Resultado, Lda.', nif: '502222222',
  createdAt: 1, updatedAt: 1,
  profile: { contabilidade: { ...contFull, resultadoLiquido: 0, impostoRendimento: 0, outrosPassivos: 32500 } },
  previsa: { ...previsaFull },
} as unknown as EmpresaRecord;

// Sem RL nem imposto reais: vêm estimados do Previsão.
const contEst: Record<string, unknown> = { ...contFull };
delete contEst.resultadoLiquido; delete contEst.impostoRendimento;
const empEstimativa = {
  id: 'e3', nome: 'Laboratório de Ensaios do Centro, Lda.', nif: '503333333',
  createdAt: 1, updatedAt: 1, profile: { contabilidade: contEst, contabilidadeAbertura: aberturaFull }, previsa: previsaFull,
} as unknown as EmpresaRecord;

// Sem fluxos fc*, com caixaInicio no perfil (não em abertura).
const contSemFc = { ativoFixoTangivel: 10000, clientes: 5000, caixaDepositos: 26000, caixaInicio: 5000,
  capitalRealizado: 50000, reservasResultadosTransitados: 0, resultadoLiquido: -9000, fornecedores: 0 };
const empSemFc = {
  id: 'e4', nome: 'Sem Fluxos, Lda.', nif: '504444444', createdAt: 1, updatedAt: 1,
  profile: { contabilidade: contSemFc }, previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

// Sem fluxos, abertura com caixa 0 explícito.
const contSemFcAb = { ativoFixoTangivel: 10000, clientes: 5000, caixaDepositos: 26000,
  capitalRealizado: 41000, resultadoLiquido: 0 };
const abSemCaixa = { ativoFixoTangivel: 8000, clientes: 4000, capitalRealizado: 41000, caixaDepositos: 0 };
const empSemFcAb = {
  id: 'e5', nome: 'Abertura Sem Caixa, Lda.', nif: '505555555', createdAt: 1, updatedAt: 1,
  profile: { contabilidade: contSemFcAb, contabilidadeAbertura: abSemCaixa }, previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

const empVazio = {
  id: 'e6', nome: 'Vazia, Lda.', nif: '506666666', createdAt: 1, updatedAt: 1, profile: {}, previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

// Sem fluxos, mas com abertura de 18.000 de caixa.
const empSemFcComAb = {
  id: 'e7', nome: 'Sem Fluxos Com Abertura, Lda.', nif: '507777777', createdAt: 1, updatedAt: 1,
  profile: { contabilidade: contSemFc, contabilidadeAbertura: aberturaFull }, previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

// Fluxos somam 16.000 mas os saldos variam 8.000.
const empDesvio = {
  id: 'e8', nome: 'Desvio de Caixa, Lda.', nif: '508888888', createdAt: 1, updatedAt: 1,
  profile: { contabilidade: { ...contFull, fcPagamentosFinanciamento: 20000 }, contabilidadeAbertura: aberturaFull }, previsa: previsaFull,
} as unknown as EmpresaRecord;

// ── Helpers de leitura do HTML ───────────────────────────────────────────────
const ENT: Record<string, string> = {
  '&aacute;': 'á', '&eacute;': 'é', '&iacute;': 'í', '&oacute;': 'ó', '&uacute;': 'ú',
  '&acirc;': 'â', '&ecirc;': 'ê', '&ocirc;': 'ô', '&atilde;': 'ã', '&otilde;': 'õ',
  '&ccedil;': 'ç', '&agrave;': 'à', '&ordm;': 'º', '&ordf;': 'ª', '&mdash;': '—',
  '&ndash;': '–', '&laquo;': '«', '&raquo;': '»', '&amp;': '&', '&quot;': '"',
  '&#8212;': '—', '&hellip;': '…', '&euro;': '€', '&nbsp;': ' ',
};
function decodifica(s: string): string {
  return s.replace(/&[a-zA-Z#0-9]+;/g, (m) => ENT[m] ?? m);
}
function corpo(html: string): string {
  return html.split('<body>')[1] || '';
}
function texto(html: string): string {
  return decodifica(corpo(html).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' | '))
    .replace(/\s*\|\s*(\|\s*)+/g, ' | ')
    .replace(/\s+/g, ' ');
}
function linhas(html: string): string[] {
  return [...corpo(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) =>
    decodifica(m[1].replace(/<[^>]+>/g, ' | ')).replace(/\s*\|\s*(\|\s*)+/g, ' | ').replace(/\s+/g, ' ').trim(),
  );
}
function linha(html: string, contem: string): string | undefined {
  return linhas(html).find((l) => l.includes(contem));
}
function todas(html: string, contem: string): string[] {
  return linhas(html).filter((l) => l.includes(contem));
}

// ── 1. DF-Completo ───────────────────────────────────────────────────────────
const completo = buildDemonstracoesFinanceiras(empCompleto, office);
const tCompleto = texto(completo);

ok('completo: Total do ativo = 220.000,00 (N) e 186.000,00 (N-1)',
  /Total do ativo \| 220\.000,00 \| [^|]*186\.000,00/.test(tCompleto));
ok('completo: Total do capital próprio = 82.500,00',
  /Total do capital próprio \| 82\.500,00/.test(tCompleto));
ok('completo: Total do passivo = 137.500,00',
  /Total do passivo \| 137\.500,00/.test(tCompleto));
ok('completo: Total do CP e do passivo = 220.000,00',
  /Total do capital próprio e do passivo \| 220\.000,00/.test(tCompleto));
ok('completo: Balanço fecha (sem aviso "Balanço não fecha")', !tCompleto.includes('Balanço não fecha'));
ok('completo: linha de Provisões presente (campo provisoes)', !!linha(completo, 'Provisões'));
ok('completo: coluna N-1 no Balanço (ano 2024)', !!linha(completo, 'Clientes')?.includes('48.000,00'));

ok('completo: DACP mostra "Outras movimentações por detalhar" 5.000,00',
  /Outras movimentações por detalhar[^|]*\| 5\.000,00/.test(tCompleto));
ok('completo: DACP Total do CP no fim = 82.500,00 (igual ao Balanço)',
  /Total do capital próprio no fim do período \| 82\.500,00/.test(tCompleto));
ok('completo: DACP início 50.000 + 15.000', /Capital realizado no início do período \| 50\.000,00/.test(tCompleto)
  && /Reservas e resultados transitados no início do período \| 15\.000,00/.test(tCompleto));

ok('completo: DR EBITDA 52.000,00', /EBITDA\) \| 52\.000,00/.test(tCompleto));
ok('completo: DR resultado operacional 38.000,00', /Resultado operacional[^|]*\| 38\.000,00/.test(tCompleto));
ok('completo: DR mostra juros obtidos 300,00', /Juros e rendimentos similares obtidos \| 300,00/.test(tCompleto));
ok('completo: DR mostra juros suportados (22.800,00)', /Juros e gastos similares suportados \| \(22\.800,00\)/.test(tCompleto));
ok('completo: DR RAI 15.500,00', /Resultado antes de impostos \| 15\.500,00/.test(tCompleto));
ok('completo: DR RL 12.500,00', /Resultado líquido do período \| 12\.500,00/.test(tCompleto));
ok('completo: DR fecha RAI − imposto = RL (sem aviso)', !tCompleto.includes('Resultado líquido não fecha'));
ok('completo: DR mostra outros rendimentos 4.000,00 e outros gastos (4.000,00)',
  /Outros rendimentos \| 4\.000,00/.test(tCompleto)
  && /Outros gastos \| \(4\.000,00\)/.test(tCompleto));

ok('completo: Fluxos operacionais 38.000,00', /Total fluxos de caixa das atividades operacionais \| 38\.000,00/.test(tCompleto));
ok('completo: Fluxos investimento (12.000,00)', /Total fluxos de caixa das atividades de investimento \| \(12\.000,00\)/.test(tCompleto));
ok('completo: Fluxos financiamento (18.000,00)', /Total fluxos de caixa das atividades de financiamento \| \(18\.000,00\)/.test(tCompleto));
ok('completo: variação de caixa 8.000,00', /Variação de caixa e seus equivalentes \| 8\.000,00/.test(tCompleto));
ok('completo: caixa no início 18.000,00 e no fim 26.000,00',
  /Caixa e seus equivalentes no início do período \| 18\.000,00/.test(tCompleto)
  && /Caixa e seus equivalentes no fim do período \| 26\.000,00/.test(tCompleto));
ok('completo: fluxos reconciliam (sem nota de desvio)', !tCompleto.includes('não bate certo'));
ok('completo: sem qualquer marca de estimativa', !completo.includes('(estimativa)') && !completo.includes('Estimativas do Previs'));

// Layout / Word / impressão
ok('completo: 4 tabelas com <thead> real', (corpo(completo).match(/<thead>/g) || []).length === 4);
ok('completo: título a 14pt (cabe numa linha; sem «2025» órfão)', completo.includes('h1.title { font-size: 14pt; }'));
ok('completo: tabelas usam .dr df-tab (NÃO .compact)', corps(completo));
function corps(html: string): boolean {
  const b = corpo(html);
  return (b.match(/class="dr df-tab"/g) || []).length === 4 && !b.includes('dr compact');
}
ok('completo: sem coluna "Peça" repetida', !corpo(completo).includes('>Pe&ccedil;a<'));
ok('completo: quebra de página explícita antes de DACP/Fluxos', corpo(completo).includes('class="pgbreak"'));
ok('completo: rodapé Word real com campos PAGE/NUMPAGES',
  corpo(completo).includes('mso-element:footer') && corpo(completo).includes('mso-field-code:PAGE') && corpo(completo).includes('mso-field-code:NUMPAGES'));
ok('completo: âmbito — não substitui DF completas nem Anexo', tCompleto.includes('Não substitui as demonstrações financeiras completas nem o Anexo'));
ok('completo: sem promessa "numa página A4" nem "mesmos dados das peças detalhadas"',
  !tCompleto.includes('numa página A4') && !tCompleto.includes('mesmos dados das peças detalhadas'));

// ── 2. Zero real ≠ ausente ───────────────────────────────────────────────────
const zero = buildDemonstracoesFinanceiras(empZeroReal, office);
const tZero = texto(zero);
const rlZero = todas(zero, 'Resultado líquido do período');
ok('zeroreal: RL aparece 3 vezes (Balanço, DR, DACP) = 0,00', rlZero.length === 3 && rlZero.every((l) => l.includes('0,00')));
ok('zeroreal: imposto = 0,00 (sem estimativa)', /Imposto sobre o rendimento do período \| 0,00/.test(tZero) && !zero.includes('(estimativa)'));
ok('zeroreal: NÃO aparece 13.020,00', !tZero.includes('13.020,00'));
ok('zeroreal: Total do CP = 70.000,00', /Total do capital próprio \| 70\.000,00/.test(tZero));
ok('zeroreal: Total do passivo = 150.000,00', /Total do passivo \| 150\.000,00/.test(tZero));
ok('zeroreal: Total do CP e passivo = 220.000,00 = Ativo', /Total do capital próprio e do passivo \| 220\.000,00/.test(tZero));
ok('zeroreal: Balanço fecha (sem "Balanço não fecha")', !tZero.includes('Balanço não fecha'));
ok('zeroreal: DR avisa que RL (0,00) não fecha com RAI − imposto (15.500,00)', tZero.includes('Resultado líquido não fecha com o RAI'));

// ── 3. Estimativas assinaladas ───────────────────────────────────────────────
const est = buildDemonstracoesFinanceiras(empEstimativa, office);
const tEst = texto(est);
const rlEst = todas(est, 'Resultado líquido do período');
ok('estimativa: RL estimado 13.020,00 nas 3 secções com "(estimativa)"',
  rlEst.length === 3 && rlEst.every((l) => l.includes('13.020,00') && l.includes('(estimativa)')));
ok('estimativa: imposto estimado (2.480,00) marcado "(estimativa)"',
  (linha(est, 'Imposto sobre o rendimento do período') ?? '').includes('(2.480,00)')
  && (linha(est, 'Imposto sobre o rendimento do período') ?? '').includes('(estimativa)'));
ok('estimativa: nota final de estimativas', tEst.includes('Estimativas do Previsão'));
ok('estimativa: Total do CP = 83.020,00', /Total do capital próprio \| 83\.020,00/.test(tEst));
ok('estimativa: Balanço não fecha → aviso visível com a diferença 520,00',
  tEst.includes('Balanço não fecha') && tEst.includes('520,00'));
ok('estimativa: fillStatusFor(df) desce para parcial', fillStatusFor('df', empEstimativa, office) === 'parcial');
ok('completo: fillStatusFor(df) = completo', fillStatusFor('df', empCompleto, office) === 'completo');

// ── 4. Vazio: tudo presente, totais com traço, sem crash ─────────────────────
const vazio = buildDemonstracoesFinanceiras(empVazio, office);
const tVazio = texto(vazio);
ok('vazio: Total do ativo presente com traço (nunca vazio)',
  !!linha(vazio, 'Total do ativo') && /Total do ativo \| —/.test(tVazio));
ok('vazio: Total do CP presente com traço', /Total do capital próprio \| —/.test(tVazio));
ok('vazio: Total do passivo presente com traço', /Total do passivo \| —/.test(tVazio));
ok('vazio: 4 secções e 4 tabelas', (corpo(vazio).match(/<table/g) || []).length === 4
  && ['Balanço', 'Demonstração dos Resultados', 'Alterações no Capital Próprio', 'Fluxos de Caixa'].every((s) => tVazio.includes(s)));
ok('vazio: sem aviso de Balanço (não há dados para comparar)', !tVazio.includes('Balanço não fecha'));

// ── 4b. Coluna N-1 sem dados: traço (—), nunca célula vazia ──────────────────
{
  const semAb = buildDemonstracoesFinanceiras(empSemFc, office);
  const tabs = [...corpo(semAb).matchAll(/<table class="dr df-tab">([\s\S]*?)<\/table>/g)].map((m) => m[1]);
  ok('sem-abertura: 4 tabelas', tabs.length === 4);
  for (const [i, nome] of [[0, 'Balanço'], [1, 'DR']] as [number, string][]) {
    const dados = [...tabs[i].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
      .map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].trim()))
      .filter((c) => c.length === 4);
    ok(`sem-abertura: ${nome} — linhas de valores com 4 células`, dados.length > 10);
    ok(`sem-abertura: ${nome} — nenhuma célula vazia na coluna N-1`, dados.every((c) => c[3].length > 0));
    ok(`sem-abertura: ${nome} — coluna N-1 usa o traço (—)`, dados.every((c) => c[3].includes('class="dash"')));
  }
  // Com abertura, a coluna N-1 continua a mostrar os números reais (não vira traço).
  const comAb = [...corpo(completo).matchAll(/<table class="dr df-tab">([\s\S]*?)<\/table>/g)].map((m) => m[1]);
  const clientes = [...comAb[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)]
    .map((m) => [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((c) => c[1].trim()))
    .filter((c) => c.length === 4)
    .find((c) => c[0].includes('Clientes'));
  ok('com-abertura: Balanço Clientes N-1 = 48.000,00', !!clientes && clientes[3] === '48.000,00');
}

// ── 5. Fluxos em falta / reconciliação ───────────────────────────────────────
const semFc = buildDemonstracoesFinanceiras(empSemFc, office);
const tSemFc = texto(semFc);
ok('semfluxos: "Fluxos não disponíveis (—)"', tSemFc.includes('Fluxos não disponíveis (—)'));
ok('semfluxos: caixa no início 5.000,00 (cont.caixaInicio) e fim 26.000,00',
  /Caixa e seus equivalentes no início do período \| 5\.000,00/.test(tSemFc)
  && /Caixa e seus equivalentes no fim do período \| 26\.000,00/.test(tSemFc));
ok('semfluxos: nota com diferença de saldos 21.000,00 e sem "()" vazio',
  tSemFc.includes('21.000,00') && !tSemFc.includes('()'));
ok('semfluxos: variação de caixa fica em traço (não inventa 0,00)',
  /Variação de caixa e seus equivalentes \| —/.test(tSemFc));

const semFcAb = buildDemonstracoesFinanceiras(empSemFcAb, office);
const tSemFcAb = texto(semFcAb);
ok('semfluxos-abertura: caixa inicial 0,00 é zero REAL (não salta a reconciliação)',
  /Caixa e seus equivalentes no início do período \| 0,00/.test(tSemFcAb));
ok('semfluxos-abertura: nota com diferença 26.000,00 e sem "()"', tSemFcAb.includes('26.000,00') && !tSemFcAb.includes('()'));
ok('semfluxos-abertura: RL real 0,00', rlTodas(semFcAb).length === 3 && rlTodas(semFcAb).every((l) => l.includes('0,00')));
function rlTodas(html: string): string[] { return todas(html, 'Resultado líquido do período'); }

const semFcComAb = buildDemonstracoesFinanceiras(empSemFcComAb, office);
const tSemFcComAb = texto(semFcComAb);
ok('semfluxos-comabertura: cont.caixaInicio (5.000,00) prevalece sobre a abertura e diferença 21.000,00 sem "()"',
  /Caixa e seus equivalentes no início do período \| 5\.000,00/.test(tSemFcComAb)
  && tSemFcComAb.includes('21.000,00') && !tSemFcComAb.includes('()'));

// Sem caixaInicio no perfil: cai para a abertura do SAF-T (caixa 18.000).
const contSemFcSemIni: Record<string, unknown> = { ...contSemFc };
delete contSemFcSemIni.caixaInicio;
const empFallbackAb = {
  id: 'e9', nome: 'Fallback Abertura, Lda.', nif: '509999998', createdAt: 1, updatedAt: 1,
  profile: { contabilidade: contSemFcSemIni, contabilidadeAbertura: aberturaFull }, previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;
const fallbackAb = buildDemonstracoesFinanceiras(empFallbackAb, office);
const tFallbackAb = texto(fallbackAb);
ok('semfluxos fallback: usa abertura 18.000,00 → diferença 8.000,00 sem "()"',
  /Caixa e seus equivalentes no início do período \| 18\.000,00/.test(tFallbackAb)
  && tFallbackAb.includes('Fluxos não disponíveis (—)') && tFallbackAb.includes('8.000,00') && !tFallbackAb.includes('()'));

const desvio = buildDemonstracoesFinanceiras(empDesvio, office);
const tDesvio = texto(desvio);
ok('desvio: nota mantém variação apurada 16.000,00 vs saldos 8.000,00',
  tDesvio.includes('não bate certo') && tDesvio.includes('16.000,00') && tDesvio.includes('8.000,00'));
ok('desvio: Total financiamento = (10.000,00)', /Total fluxos de caixa das atividades de financiamento \| \(10\.000,00\)/.test(tDesvio));

// ── 6. Metadados do tipo de documento ────────────────────────────────────────
const dfDef = DOC_TYPES.find((d) => d.id === 'df');
ok('DOC_TYPES[df].descricao: várias páginas e não substitui as DF completas',
  !!dfDef && dfDef.descricao.includes('várias páginas') && !dfDef.descricao.includes('numa página') && dfDef.descricao.includes('não substitui'));
ok('DOC_TYPES[df].filename mantém-se', !!dfDef && dfDef.filename(empCompleto) === 'Demonstracoes_Financeiras_Comercio_de_Bicicletas_e_Acessorios_do_Centro_Lda');

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes da síntese DF passaram.');
