// Testes da Ata de Assembleia Geral. Correr: npx tsx src/lib/wordDocs.test.ts
//
// Regra que este ficheiro protege: a Ata é assinada por clientes reais e não
// pode afirmar factos que a app não tem (presenças, unanimidade, votação).
// Se voltar a afirmar, o teste falha.
import {
  buildActaAG, buildDeclaracaoResponsabilidade, buildDemonstracaoResultados,
  fillStatusFor, hasPrevisãoData, valorContab, temDadosPrevisao,
} from './wordDocs';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`);
}
function naoContem(label: string, html: string, agulha: string) {
  ok(`${label}: não afirma "${agulha}"`, !html.toLowerCase().includes(agulha.toLowerCase()));
}

const escritorio = { nome: 'Gabinete Teste', corPrimaria: '#0677FF', localEscritorio: 'Leiria' } as unknown as OfficeSettings;

// ── Empresa sem sócios preenchidos: o pior caso, o que sai impresso hoje
const semSocios = {
  id: 'teste', nome: 'Empresa Sem Sócios, Lda', nif: '123456789',
  createdAt: 0, updatedAt: 0, profile: {}, sims: {},
} as unknown as EmpresaRecord;

const vazia = buildActaAG(semSocios, escritorio);

naoContem('empresa sem sócios', vazia, 'Todos os Sócios estiveram presentes');
naoContem('empresa sem sócios', vazia, 'estão todos os Sócios presentes');
naoContem('empresa sem sócios', vazia, 'por unanimidade');
naoContem('empresa sem sócios', vazia, 'todos os Sócios presentes');
// O espaço para preencher é o span .fill (………) — o mesmo que já se usa no presidente.
ok('empresa sem sócios: deliberações ficam em branco', /Delibera[^<]*<\/strong>|Delibera[\s\S]{0,80}class="fill"/.test(vazia) && vazia.includes('class="fill"'));
ok('empresa sem sócios: dispensa de formalidades em branco', /Dispensa de formalidades pr&eacute;vias de convocat&oacute;ria[\s\S]{0,120}class="fill"/.test(vazia));

// ── Empresa com sócios: os dados aparecem, as afirmações continuam a não existir
const comSocios = {
  id: 'teste2', nome: 'Empresa Com Sócios, Lda', nif: '987654321',
  createdAt: 0, updatedAt: 0, sims: {},
  profile: {
    societaria: {
      capitalSocial: 5000,
      gerenteNome: 'Ana Silva',
      socios: [{ nome: 'Ana Silva', percentagem: 60 }, { nome: 'Rui Costa', percentagem: 40 }],
    },
  },
} as unknown as EmpresaRecord;

const cheia = buildActaAG(comSocios, escritorio);

ok('com sócios: nome do sócio presente', cheia.includes('Ana Silva'));
ok('com sócios: nome do segundo sócio presente', cheia.includes('Rui Costa'));
ok('com sócios: capital total', cheia.includes('5.000,00'));
naoContem('com sócios', cheia, 'Todos os Sócios estiveram presentes');
naoContem('com sócios', cheia, 'por unanimidade');
naoContem('com sócios', cheia, 'todos os Sócios presentes');

// ── Ata continua a ser um documento com assinaturas
ok('tem bloco de assinaturas', cheia.includes('_______________________________'));

// ── Marca do escritório no topo (logo ou, sem logo, o nome) — nunca "Estudo 360"
const corpoAta = cheia.split('<body>')[1] || '';
ok('Ata: nome do escritório no topo', corpoAta.slice(0, 500).includes('Gabinete Teste'));
const declaracao = buildDeclaracaoResponsabilidade(semSocios, escritorio);
const corpoDecl = declaracao.split('<body>')[1] || '';
ok('Declaração: nome do escritório no topo', corpoDecl.slice(0, 500).includes('Gabinete Teste'));
ok('sem marca genérica Estudo 360', !vazia.includes('Estudo 360') && !cheia.includes('Estudo 360') && !declaracao.includes('Estudo 360'));

// ═══════════════════════════════════════════════════════════════════════════
// Demonstração dos Resultados por Naturezas (word:dr) — 28-dez-2026
// Regras protegidas: zero real ≠ ausente ≠ estimativa; N-1 só com
// drAnoAnterior (senão 3 colunas + nota); caixa de origem; aviso no topo sem
// Previsão; reconciliação RAI − imposto vs RL; gráfico só se reconciliar;
// Word-safe (sem grid/flex, fontes ≥ 8 pt, thead real).
// ═══════════════════════════════════════════════════════════════════════════

const officeDR = {
  tipo: 'sociedade', nome: 'Escritório Modelo, Lda.', nif: '509999999',
  cedulaProfissional: '12345', contabilistaResponsavel: 'Marta Silva',
  localidade: 'Fátima', email: 'geral@escritorio.pt', telefone: '249 111 222',
  corPrimaria: '#0677FF',
} as unknown as OfficeSettings;

const contRicoDR: Record<string, unknown> = {
  ativoFixoTangivel: 78000, ativoIntangivel: 12000, investimentosFinanceiros: 15000,
  inventarios: 22000, clientes: 64000, estadoOutrosAtivo: 8500, outrosAtivosCorrentes: 3500,
  caixaDepositos: 47000, capitalRealizado: 50000, reservasResultadosTransitados: 38000,
  outrasVariacoesCapital: 5000, resultadoLiquido: 58500, financiamentosObtidos: 42000,
  fornecedores: 29500, estadoOutrosPassivo: 14800, outrosPassivos: 7200,
  impostoRendimento: 12500, caixaInicio: 39000, saftImportado: true,
};

// Previsão "carimbado" pelo SAF-T (useRaiCalc:true) — rubricas reais.
const prevRicoDR: Record<string, unknown> = {
  periodo: 2025, volumeNegocios: 285000, regime: 'geral', isPME: true,
  territorio: 'continental', taxaDerramaMunicipal: 0.015, useRaiCalc: true,
  rai_711: 235000, rai_712: 20000, rai_72: 30000, rai_75: 0, rai_74: 0,
  rai_cmv: 22000, rai_cmc: 0, rai_62: 68000, rai_63: 92000, rai_64: 19000,
  rai_65: 0, rai_66: 6000, rai_67: 0, rai_68: 0, rai_69: 5200,
  rai_76: 0, rai_77: 0, rai_78: 0, rai_79: 0, c701_rai: 72800,
};

const profileRicoDR = () => ({
  nomeCliente: 'Empresa Exemplo, Lda.', nif: '501234567',
  contabilidade: { ...contRicoDR },
  societaria: { capitalSocial: 50000, gerenteNome: 'Ana Martins' },
});
const empDR = (over: Record<string, unknown> = {}) => ({
  id: 'dr', nome: 'Empresa Exemplo, Lda.', nif: '501234567',
  createdAt: 1, updatedAt: 1, sims: {},
  profile: profileRicoDR(),
  previsa: { ...prevRicoDR },
  ...over,
} as unknown as EmpresaRecord);

/** Texto da 1.ª célula numérica (ano corrente) a seguir a um rótulo da tabela. */
function valorLinha(html: string, frag: string): string {
  const i = html.indexOf(frag);
  if (i < 0) return '';
  const m = html.slice(i).match(/<td class="num">([\s\S]*?)<\/td>/);
  return m ? m[1].replace(/<[^>]+>/g, '').replace(/&mdash;/g, '—').trim() : '';
}
/** Texto da 2.ª célula numérica (coluna do ano anterior) a seguir a um rótulo. */
function valorLinhaAnt(html: string, frag: string): string {
  const i = html.indexOf(frag);
  if (i < 0) return '';
  const m = [...html.slice(i).matchAll(/<td class="num">([\s\S]*?)<\/td>/g)];
  if (m.length < 2) return '';
  return m[1][1].replace(/<[^>]+>/g, '').replace(/&mdash;/g, '—').trim();
}
const texto = (html: string) => html
  .replace(/<style>[\s\S]*?<\/style>/g, '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ')
  .replace(/&mdash;/g, '—')
  .replace(/&ccedil;/g, 'ç').replace(/&atilde;/g, 'ã').replace(/&ecirc;/g, 'ê')
  .replace(/&iacute;/g, 'í').replace(/&otilde;/g, 'õ').replace(/&agrave;/g, 'à')
  .replace(/&aacute;/g, 'á').replace(/&ordm;/g, 'º').replace(/&eacute;/g, 'é');

// ── valorContab / temDadosPrevisao ──────────────────────────────────────────
{
  const zeros = { impostoRendimento: 0, resultadoLiquido: 0, saftImportado: false } as unknown as Parameters<typeof valorContab>[0];
  ok('valorContab: bloco de zeros sem SAF-T = ausente', valorContab(zeros, 'impostoRendimento').existe === false);
  const saft = { impostoRendimento: 0, resultadoLiquido: 0, saftImportado: true } as unknown as Parameters<typeof valorContab>[0];
  const rSaft = valorContab(saft, 'impostoRendimento');
  ok('valorContab: zero real com SAF-T existe e vale 0', rSaft.existe && rSaft.valor === 0);
  const manual = { impostoRendimento: 0, resultadoLiquido: 0, capitalRealizado: 50000, saftImportado: false } as unknown as Parameters<typeof valorContab>[0];
  ok('valorContab: zero real com outro campo preenchido existe', valorContab(manual, 'impostoRendimento').existe);
  ok('temDadosPrevisao: RAI manual (c701_rai) conta', temDadosPrevisao({ c701_rai: 1000 } as never));
  ok('temDadosPrevisao: tudo zero não conta', !temDadosPrevisao({ c701_rai: 0, rai_711: 0 } as never));
  ok('hasPrevisãoData: inclui c701_rai manual', hasPrevisãoData({ nome: 'X', previsa: { c701_rai: 500 } } as never));
}

// ── A-rica: tudo real, reconciliação e sem a palavra estimativa ─────────────
const drA = buildDemonstracaoResultados(empDR(), officeDR);
ok('A-rica: badge completo', fillStatusFor('dr', empDR(), officeDR) === 'completo');
ok('A-rica: título oficial', drA.includes('DEMONSTRA&Ccedil;&Atilde;O DOS RESULTADOS POR NATUREZAS'));
ok('A-rica: data de referência e unidade', drA.includes('EM 31 DE DEZEMBRO DE 2025') && drA.includes('Valores em euros (EUR)'));
ok('A-rica: RAI 72.800,00', valorLinha(drA, 'Total resultado antes de impostos') === '72.800,00');
ok('A-rica: imposto (12.500,00)', valorLinha(drA, 'Imposto sobre o rendimento do per&iacute;odo') === '(12.500,00)');
ok('A-rica: RL 58.500,00', valorLinha(drA, 'Total resultado l&iacute;quido do per&iacute;odo') === '58.500,00');
ok('A-rica: nota de reconciliação 60.300,00', drA.includes('60.300,00'));
ok('A-rica: nota de reconciliação (1.800,00)', drA.includes('diferença (1.800,00)'));
naoContem('A-rica (tudo real)', drA, 'estimativa');
ok('A-rica: caixa de origem SAF-T + contas 812/818',
  drA.includes('Origem dos dados') && drA.includes('SAF-T (contas 6/7)')
  && drA.includes('Contabilidade — conta 812') && drA.includes('Contabilidade — conta 818'));
ok('A-rica: gráfico omitido por não reconciliar', !drA.includes('<table class="charttbl">') && drA.includes('Gráfico omitido'));
ok('A-rica: 19 rubricas na tabela', (() => {
  const t = drA.match(/<table class="dr">[\s\S]*?<\/table>/)?.[0] ?? '';
  return (t.match(/<tr/g) ?? []).length === 20 && (t.match(/<td class="ind">|<td class="(?:tot)?">|<td class="">/g) ?? []).length >= 19;
})());
ok('A-rica: thead e tbody reais', /<table class="dr">\s*<thead>[\s\S]*?<\/thead>\s*<tbody>/.test(drA));
ok('A-rica: KPIs com origem', drA.includes('Contabilidade (818)') && /class="kpi-val">58\.500,00</.test(drA));
ok('A-rica: rodapé com contactos do escritório', /class="ftr">Escritório Modelo, Lda\. · geral@escritorio\.pt · 249 111 222 · Fátima</.test(drA));
ok('A-rica: assinaturas com nomes/cédula/local', drA.includes('Gerência — Ana Martins')
  && drA.includes('Contabilista Certificado — Marta Silva, cédula n.º 12345') && drA.includes('Fátima, '));

// ── B-zeros-reais: zero real ganha à estimativa ─────────────────────────────
{
  const empB = empDR({ profile: { ...profileRicoDR(), contabilidade: { ...contRicoDR, impostoRendimento: 0, resultadoLiquido: 0 } } });
  const hB = buildDemonstracaoResultados(empB, officeDR);
  ok('B-zeros: imposto 0,00 real', valorLinha(hB, 'Imposto sobre o rendimento do per&iacute;odo') === '0,00');
  ok('B-zeros: Total RL 0,00 real', valorLinha(hB, 'Total resultado l&iacute;quido do per&iacute;odo') === '0,00');
  ok('B-zeros: KPI RL 0,00 com origem 818', /Resultado l&iacute;quido<\/div><div class="kpi-val">0,00<\/div><div class="kpi-orig">Contabilidade \(818\)/.test(hB));
  naoContem('B-zeros (não troca por estimativa)', hB, '13.652,00');
  naoContem('B-zeros (não troca por derivado)', hB, '59.148,00');
  naoContem('B-zeros (sem palavra estimativa)', hB, 'estimativa');
  ok('B-zeros: margem 0,0%', hB.includes('0,0% do volume de vendas'));
  ok('B-zeros: reconciliação com a diferença (72.800,00)', hB.includes('diferença (72.800,00)'));
  ok('B-zeros: gráfico omitido (RL 0 não reconcilia)', !hB.includes('<table class="charttbl">') && hB.includes('Gráfico omitido'));
  ok('B-zeros: badge completo (DR real + SAF-T)', fillStatusFor('dr', empB, officeDR) === 'completo');
}

// ── D-zero-real-com-prejuízo: RL real 0 e RAI negativo ──────────────────────
{
  const empD = empDR({
    previsa: {
      ...prevRicoDR, useRaiCalc: false, c701_rai: 0, rai_711: 50000, rai_712: 0, rai_72: 0,
      rai_cmv: 10000, rai_62: 30000, rai_63: 40000, rai_64: 5000, rai_66: 0, rai_69: 0,
    },
    profile: { ...profileRicoDR(), contabilidade: { ...contRicoDR, impostoRendimento: 0, resultadoLiquido: 0 } },
  });
  const hD = buildDemonstracaoResultados(empD, officeDR);
  ok('D-prejuízo: RAI (35.000,00) calculado (c701_rai=0 não é manual)',
    valorLinha(hD, 'Total resultado antes de impostos').startsWith('(35.000,00)'));
  ok('D-prejuízo: imposto 0,00', valorLinha(hD, 'Imposto sobre o rendimento do per&iacute;odo') === '0,00');
  ok('D-prejuízo: Total RL 0,00 (não vazio nem —)', valorLinha(hD, 'Total resultado l&iacute;quido do per&iacute;odo') === '0,00');
  ok('D-prejuízo: KPI RL 0,00', /Resultado l&iacute;quido<\/div><div class="kpi-val">0,00<\/div>/.test(hD));
}

// ── C-sem-previsa: aviso no topo, mini-tabela, sem gráfico, badge parcial ───
{
  const empC = empDR({ previsa: {} });
  const hC = buildDemonstracaoResultados(empC, officeDR);
  ok('C-sem-previsa: aviso no topo', hC.includes('Demonstração incompleta:')
    && hC.includes('os rendimentos e gastos do exercício não estão preenchidos no Previsão.')
    && hC.includes('Só é apresentado o imposto (conta 812) e o resultado líquido (conta 818).'));
  ok('C-sem-previsa: aviso antes dos KPIs', hC.indexOf('Demonstração incompleta:') < hC.indexOf('class="kpis"'));
  ok('C-sem-previsa: mini-tabela só com dados da contabilidade',
    hC.includes('Dados dispon&iacute;veis da contabilidade')
    && valorLinha(hC, 'Imposto sobre o rendimento do per&iacute;odo') === '(12.500,00)'
    && valorLinha(hC, 'Total resultado l&iacute;quido do per&iacute;odo') === '58.500,00');
  ok('C-sem-previsa: nenhuma linha inventada com 0,00', !/>0,00</.test(hC) && !hC.includes('Custo das mercadorias vendidas'));
  ok('C-sem-previsa: sem gráfico/barras', !hC.includes('<table class="charttbl">'));
  ok('C-sem-previsa: KPI RL 58.500,00 com origem Contabilidade (818)',
    /Resultado l&iacute;quido<\/div><div class="kpi-val">58\.500,00<\/div><div class="kpi-orig">Contabilidade \(818\)/.test(hC));
  ok('C-sem-previsa: badge parcial (não modelo)', fillStatusFor('dr', empC, officeDR) === 'parcial');
}

// ── E-sem-dados: tudo — (ausente), aviso, badge modelo ──────────────────────
{
  const empE = {
    id: 'e', nome: 'Empresa Vazia, Lda.', nif: '123456789',
    createdAt: 1, updatedAt: 1, sims: {}, profile: {}, previsa: {},
  } as unknown as EmpresaRecord;
  const hE = buildDemonstracaoResultados(empE, officeDR);
  ok('E-sem-dados: caixa Sem dados', hE.includes('Sem dados de rendimentos e gastos nem de contabilidade para 2025.'));
  ok('E-sem-dados: 4 KPIs —', (hE.match(/class="kpi-val">&mdash;<\/div>/g) ?? []).length === 4);
  ok('E-sem-dados: tabela oficial com — em todas as células', (() => {
    const t = hE.match(/<table class="dr">[\s\S]*?<\/table>/)?.[0] ?? '';
    const cels = [...t.matchAll(/<td class="num">([\s\S]*?)<\/td>/g)].map((m) => m[1]);
    return cels.length === 19 && cels.every((c) => c.includes('&mdash;'));
  })());
  ok('E-sem-dados: sem 0,00 nem gráfico', !/>0,00</.test(hE) && !hE.includes('<table class="charttbl">'));
  ok('E-sem-dados: badge modelo', fillStatusFor('dr', empE, officeDR) === 'modelo');
}

// ── A-estimativa: Previsão manual sem contabilidade ─────────────────────────
{
  const empEst = empDR({
    previsa: { ...prevRicoDR, useRaiCalc: false, c701_rai: 72800 },
    profile: { ...profileRicoDR(), contabilidade: {} },
  });
  const hEst = buildDemonstracaoResultados(empEst, officeDR);
  ok('A-estimativa: imposto estimado (13.652,00) marcado (est.)', valorLinha(hEst, 'Imposto sobre o rendimento do per&iacute;odo') === '(13.652,00) (est.)');
  ok('A-estimativa: RL derivado 59.148,00 (est.)', valorLinha(hEst, 'Total resultado l&iacute;quido do per&iacute;odo') === '59.148,00 (est.)');
  ok('A-estimativa: caixa de origem diz Estimativa — Previsão', hEst.includes('Estimativa — Previsão (valores de planeamento, não conferidos com a contabilidade)'));
  ok('A-estimativa: origem imposto/RL', hEst.includes('Estimativa — IRC liquidado + tributações autónomas (Previsão)')
    && hEst.includes('Derivado: RAI − imposto estimado'));
  ok('A-estimativa: gráfico desenhado (reconcilia)', hEst.includes('<table class="charttbl">') && hEst.includes('Rendimentos totais'));
  ok('A-estimativa: badge parcial', fillStatusFor('dr', empEst, officeDR) === 'parcial');
}

// ── Caso ZERO (5.1): tudo zero real no ano corrente ─────────────────────────
{
  const empZ = empDR({
    previsa: {
      ...prevRicoDR, useRaiCalc: true, c701_rai: 0, rai_711: 50000, rai_712: 0, rai_72: 0,
      rai_75: 0, rai_74: 0, rai_cmv: 10000, rai_cmc: 0, rai_62: 30000, rai_63: 5000,
      rai_64: 5000, rai_65: 0, rai_66: 0, rai_67: 0, rai_68: 0, rai_69: 0,
      rai_76: 0, rai_77: 0, rai_78: 0, rai_79: 0,
    },
    profile: {
      ...profileRicoDR(),
      contabilidade: {
        impostoRendimento: 0, resultadoLiquido: 0, caixaDepositos: 12000,
        clientes: 8000, capitalRealizado: 20000, fornecedores: 0, saftImportado: true,
      },
    },
  });
  const hZ = buildDemonstracaoResultados(empZ, officeDR);
  ok('ZERO: KPI vendas 50.000,00 / EBITDA 5.000,00', /Vendas e servi&ccedil;os<\/div><div class="kpi-val">50\.000,00</.test(hZ)
    && /EBITDA<\/div><div class="kpi-val">5\.000,00</.test(hZ));
  ok('ZERO: RAI 0,00 e RL 0,00', valorLinha(hZ, 'Total resultado antes de impostos') === '0,00'
    && valorLinha(hZ, 'Total resultado l&iacute;quido do per&iacute;odo') === '0,00');
  ok('ZERO: imposto 0,00', valorLinha(hZ, 'Imposto sobre o rendimento do per&iacute;odo') === '0,00');
  ok('ZERO: EBITDA 5.000,00 / Operacional 0,00', valorLinha(hZ, 'Total resultado antes de deprecia&ccedil;&otilde;es') === '5.000,00'
    && valorLinha(hZ, 'Total resultado operacional') === '0,00');
  ok('ZERO: linhas zero mostram 0,00 (não —)', valorLinha(hZ, 'Subs&iacute;dios &agrave; explora&ccedil;&atilde;o') === '0,00'
    && valorLinha(hZ, 'Imparidade') === '0,00');
  ok('ZERO: rubrica 73 fica — + nota (não 0,00 inventado)', valorLinha(hZ, 'Varia&ccedil;&atilde;o nos invent&aacute;rios') === '—'
    && hZ.includes('Rubrica 73'));
  naoContem('ZERO (sem estimativa)', hZ, 'estimativa');
  ok('ZERO: margem 0,0%', hZ.includes('0,0% do volume de vendas'));
  ok('ZERO: gráfico reconciliado com barra RL a 0%', hZ.includes('<table class="charttbl">') && hZ.includes('width:0%') && !hZ.includes('Gráfico omitido'));
  ok('ZERO: badge completo', fillStatusFor('dr', empZ, officeDR) === 'completo');
}

// ── Ano anterior: só com drAnoAnterior; senão 3 colunas + nota ──────────────
{
  const rubricas2024 = {
    rai_711: 228000, rai_712: 20000, rai_72: 0, rai_74: 0, rai_75: 0, rai_76: 2500,
    rai_77: 0, rai_78: 0, rai_79: 500, rai_cmv: 19500, rai_cmc: 0, rai_62: 61000,
    rai_63: 84500, rai_64: 17000, rai_65: 0, rai_66: 0, rai_67: 0, rai_68: 4000, rai_69: 4800,
  };
  const empAnt = empDR({
    profile: {
      ...profileRicoDR(),
      drAnoAnterior: { ano: 2024, origem: 'arquivo', rubricas: rubricas2024, impostoRendimento: 9500, resultadoLiquido: 50700 },
    },
  });
  const hAnt = buildDemonstracaoResultados(empAnt, officeDR);
  ok('Ano anterior: cabeçalho 2024 presente', /<th class="num" style="width:19\.5%">2024<\/th>/.test(hAnt));
  ok('Ano anterior: 4 colunas no thead', (() => {
    const th = hAnt.match(/<table class="dr">\s*<thead>([\s\S]*?)<\/thead>/)?.[1] ?? '';
    return (th.match(/<th/g) ?? []).length === 4;
  })());
  ok('Ano anterior: vendas 2024 248.000,00 (2025 intacto)',
    valorLinhaAnt(hAnt, 'Vendas e servi&ccedil;os prestados') === '248.000,00'
    && valorLinha(hAnt, 'Vendas e servi&ccedil;os prestados') === '285.000,00');
  ok('Ano anterior: outros rendimentos 2.500,00', valorLinhaAnt(hAnt, 'Outros rendimentos') === '2.500,00');
  ok('Ano anterior: CMV (19.500,00)', valorLinhaAnt(hAnt, 'Custo das mercadorias vendidas') === '(19.500,00)');
  ok('Ano anterior: FSE (61.000,00) / Pessoal (84.500,00)',
    valorLinhaAnt(hAnt, 'Fornecimentos e servi&ccedil;os externos') === '(61.000,00)'
    && valorLinhaAnt(hAnt, 'Gastos com o pessoal') === '(84.500,00)');
  ok('Ano anterior: outros gastos (4.000,00)', valorLinhaAnt(hAnt, 'Outros gastos') === '(4.000,00)');
  ok('Ano anterior: EBITDA 81.500,00', valorLinhaAnt(hAnt, 'Total resultado antes de deprecia&ccedil;&otilde;es') === '81.500,00');
  ok('Ano anterior: depreciação (17.000,00) / operacional 64.500,00',
    valorLinhaAnt(hAnt, 'Gastos / revers&otilde;es de deprecia') === '(17.000,00)'
    && valorLinhaAnt(hAnt, 'Total resultado operacional') === '64.500,00');
  ok('Ano anterior: juros 500,00 / (4.800,00)', valorLinhaAnt(hAnt, 'Juros e rendimentos similares obtidos') === '500,00'
    && valorLinhaAnt(hAnt, 'Juros e gastos similares suportados') === '(4.800,00)');
  ok('Ano anterior: RAI 60.200,00', valorLinhaAnt(hAnt, 'Total resultado antes de impostos') === '60.200,00');
  ok('Ano anterior: imposto (9.500,00) / RL 50.700,00',
    valorLinhaAnt(hAnt, 'Imposto sobre o rendimento do per&iacute;odo') === '(9.500,00)'
    && valorLinhaAnt(hAnt, 'Total resultado l&iacute;quido do per&iacute;odo') === '50.700,00');
  ok('Ano anterior: linhas zero em 2024 mostram 0,00', valorLinhaAnt(hAnt, 'Subs&iacute;dios &agrave; explora&ccedil;&atilde;o') === '0,00'
    && valorLinhaAnt(hAnt, 'Imparidade') === '0,00');
  ok('Ano anterior: sem nota de ano em falta', !hAnt.includes('não disponível'));

  const hSem = buildDemonstracaoResultados(empDR(), officeDR);
  ok('Sem ano anterior: não há cabeçalho 2024', !/<th[^>]*>2024<\/th>/.test(hSem));
  ok('Sem ano anterior: 3 colunas', (() => {
    const t = hSem.match(/<table class="dr">[\s\S]*?<\/table>/)?.[0] ?? '';
    const thead = t.match(/<thead>([\s\S]*?)<\/thead>/)?.[1] ?? '';
    const body = t.match(/<tbody>([\s\S]*?)<\/tbody>/)?.[1] ?? '';
    const linhas = body.split('<tr').slice(1);
    return (thead.match(/<th/g) ?? []).length === 3 && linhas.length === 19
      && linhas.every((l) => (l.match(/<td/g) ?? []).length === 3);
  })());
  ok('Sem ano anterior: nota discreta', hSem.includes('Ano anterior (2024) não disponível — não foi importado nem preenchido.'));
}

// ── drContabil: prioridade sobre o Previsão e rubrica 73 recolhida ──────────
{
  const empDC = empDR({
    previsa: { periodo: 2025, rai_711: 1, useRaiCalc: false },
    profile: {
      ...profileRicoDR(),
      contabilidade: {
        ...contRicoDR,
        drContabil: {
          vendas: 285000, subsidios: 0, variacaoInventarios: 0, trabalhosProprios: 0,
          cmv: 22000, cmc: 0, fse: 68000, pessoal: 92000, imparidade: 0, provisoes: 0,
          outrosRendimentos: 0, outrosGastos: 6000, depreciacoes: 19000, jurosObtidos: 0,
          jurosSuportados: 5200, impostoRendimento: 12500, resultadoLiquido: 58500,
          origem: 'saft', importadoEm: '2026-12-28',
        },
      },
    },
  });
  const hDC = buildDemonstracaoResultados(empDC, officeDR);
  ok('drContabil: origem Contabilidade (SAF-T)', hDC.includes('Contabilidade (SAF-T)'));
  ok('drContabil: vendas vêm do snapshot (285.000,00)', valorLinha(hDC, 'Vendas e servi&ccedil;os prestados') === '285.000,00');
  ok('drContabil: variação 73 real 0,00 (sem nota de não recolhida)',
    valorLinha(hDC, 'Varia&ccedil;&atilde;o nos invent&aacute;rios') === '0,00' && !hDC.includes('Rubrica 73'));
  ok('drContabil: badge completo', fillStatusFor('dr', empDC, officeDR) === 'completo');
}

// ── Estrutura Word-safe e CSS mínimo (8 pt, sem grid/flex, @page) ───────────
{
  const estilo = drA.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
  ok('CSS: sem display:grid nem display:flex', !/display\s*:\s*(grid|flex)/i.test(drA));
  ok('CSS: @page A4 presente', /@page\s*\{[^}]*21cm 29\.7cm/.test(estilo));
  ok('CSS: fontes nunca abaixo de 8 pt', (() => {
    const sizes = [...estilo.matchAll(/font-size:\s*([\d.]+)pt/g)].map((m) => Number(m[1]));
    return sizes.length > 0 && Math.min(...sizes) >= 8;
  })());
  ok('HTML: barra de controlo e KPIs em tabelas', drA.includes('<table class="doc-control">') && drA.includes('<table class="kpis">'));
  ok('HTML: tabela com cabeçalho repetível (thead)', (drA.match(/<thead>/g) ?? []).length === 1);
  ok('HTML: sem placeholder/undefined/NaN na tabela', (() => {
    const t = drA.match(/<table class="dr">[\s\S]*?<\/table>/)?.[0] ?? '';
    return !/undefined|NaN|\[object/.test(t);
  })());
}

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes da Ata e da DR passaram.');
