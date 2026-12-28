// Testes da Ata de Assembleia Geral. Correr: node --import tsx src/lib/wordDocs.test.ts
//
// Regra que este ficheiro protege: a Ata é assinada por clientes reais e não
// pode afirmar factos que a app não tem (data inventada, presenças, unanimidade,
// votação, destino do resultado). Se voltar a afirmar, o teste falha.
import {
  buildActaAG, buildDeclaracaoResponsabilidade, buildDemonstracaoResultados, fillStatusFor, DOC_TYPES,
  pendenciasDeclaracao, gerentesDeclaracao, dataPorExtenso, dataIsoParaDate,
} from './wordDocs';
import type { EmpresaRecord } from './empresas';
import type { OfficeSettings } from './officeSettings';

let fails = 0;
function ok(label: string, cond: boolean, got?: string) {
  if (!cond) { fails++; console.error(`✗ ${label}${got ? `  [obtido: ${got}]` : ''}`); } else console.log(`✓ ${label}`);
}
function naoContem(label: string, html: string, agulha: string) {
  ok(`${label}: não afirma "${agulha}"`, !html.toLowerCase().includes(agulha.toLowerCase()));
}

// ── Descodificar entidades HTML para comparar texto visível ─────────────────
const ENT: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ordm: 'º', ordf: 'ª',
  ccedil: 'ç', atilde: 'ã', otilde: 'õ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  acirc: 'â', ecirc: 'ê', ocirc: 'ô', agrave: 'à', euro: '€', mdash: '—', ndash: '–', hellip: '…', middot: '·',
};
const dec = (s: string) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n.toLowerCase()] ?? m);
const texto = (html: string) => dec((html.split('<body>')[1] ?? html)
  .replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const corpo = (html: string) => html.split('<body>')[1] ?? '';

// ── Fixtures 100% fictícias ─────────────────────────────────────────────────
const escritorio = {
  tipo: 'sociedade', nome: 'Gabinete Aurora & Associados, Lda', nif: '509111222',
  cedulaProfissional: '12345', contabilistaResponsavel: 'Marta Sousa',
  localidade: 'Leiria', email: 'geral@aurora.pt', telefone: '244 000 000', corPrimaria: '#0F6E5C',
} as unknown as OfficeSettings;

const CONT_CAPITAL_FICHA = { capitalRealizado: 50000, resultadoLiquido: 12500, reservasResultadosTransitados: 3000 };

function empresa(extraSoc: Record<string, unknown> = {}, cont: Record<string, unknown> | undefined = CONT_CAPITAL_FICHA, extraProfile: Record<string, unknown> = {}): EmpresaRecord {
  return {
    id: 'ficticia-1', nome: 'Padaria Aurora, Lda', nif: '509876543', createdAt: 0, updatedAt: 0,
    previsa: { periodo: 2024 },
    profile: {
      nomeCliente: 'Padaria Aurora, Lda', nif: '509876543', localidade: 'Lisboa', morada: 'Rua Fictícia 1',
      societaria: {
        capitalSocial: 5000, numeroSocios: 2, gerencia: 'um', gerenteNome: 'Ana Silva',
        socios: [{ nome: 'Ana Silva', percentagem: 60 }, { nome: 'Rui Costa', percentagem: 40 }],
        ...extraSoc,
      },
      contabilidade: cont ?? {},
      ...extraProfile,
    },
    sims: {},
  } as unknown as EmpresaRecord;
}

const ACTA_COMPLETA = {
  actaData: '2025-03-28', actaHora: '18:30', actaNumero: '1/2025', actaDispensaConvocatoria: 'sim',
  actaVotacao: 'unanimidade', actaAplicacao: 'reservas_legais', actaPresidente: 'Ana Silva',
};

// ── A. Fixture rica SEM os campos novos de AG (modo seguro) ─────────────────
{
  const html = buildActaAG(empresa(), escritorio);
  const t = texto(html);
  ok('A1 data da AG não é o literal 31 de março', !/31 de mar(ç|c)/i.test(t), t.match(/31 de mar\S+ de \d{4}/)?.[0]);
  ok('A2 sem campo de data → não inventa data no fecho', !/Leiria, 31/.test(t) && !/de \d{4}\./.test(t.slice(t.indexOf('E nada mais'), t.indexOf('Os Sócios,'))), t.slice(t.indexOf('Os Sócios,')));
  ok('A3 capital efetivo = contabilidade (50.000,00), não a ficha (5.000,00)', t.includes('50.000,00') && !t.includes('5.000,00'), t.match(/Totalidade do Capital[^.]*\./)?.[0]);
  ok('A4 quotas calculadas sobre o capital efetivo (30.000 / 20.000)', t.includes('30.000,00') && t.includes('20.000,00'), t.match(/valor nominal de[^)]*\)/)?.[0]);
  ok('A5 sem pontilhados enganadores (class="fill")', !html.includes('class="fill"'));
  ok('A6 sem "ATA N.º ……" quando não há número', !/ATA N\.º\s*…/.test(t) && /ATA DA ASSEMBLEIA GERAL DE S[Óó]CIOS/i.test(t), t.match(/ATA [A-Z][^ ]*/)?.[0]);
  ok('A7 não afirma transferência para Resultados Transitados sem escolha', !/transferir o montante total/i.test(t) && !/Resultados Transitados/i.test(t));
  ok('A8 local da AG = sede do cliente (Lisboa), não a localidade do escritório (Leiria)', t.includes('Lisboa') && !t.includes('Leiria'));
  ok('A9 identidade do escritório no topo inclui nome, NIF e cédula', t.slice(0, 200).includes('Gabinete Aurora & Associados, Lda') && t.slice(0, 200).includes('509111222') && t.slice(0, 200).includes('12345'));
  ok('A10 badge não diz "completo" com campos da AG por preencher', fillStatusFor('acta', empresa(), escritorio) === 'parcial', fillStatusFor('acta', empresa(), escritorio));
  ok('A11 assinaturas com nome + qualidade (Sócio · %)', /Ana Silva\s+Sócio · 60%/.test(t) && /Rui Costa\s+Sócio · 40%/.test(t), t.slice(t.indexOf('Os Sócios')));
  ok('A12 sem "Os Sócios presentes" nem concordância sem dados de presença', !/Os Sócios presentes/.test(t) && !/plena concordância/i.test(t));
  ok('A13 sem data nem hora: linha "por indicar" e fecho só com local', /Data de realização da AG de sócios: por indicar\./.test(t) && /Lisboa\./.test(t), t.slice(t.indexOf('Data de realização'), t.indexOf('Data de realização') + 90));
  ok('A14 sem data inventada nem "pelas ……"', !/, pelas\s*(?:…|\.)/.test(t));
  naoContem('A15 empresa com dados', html, 'Estudo 360');
  ok('A16 sem aprovação afirmada quando a votação está em branco', !/aprovad/i.test(t) && !/Aprovar/i.test(t));
  ok('A17 sem "ata n.º" quando não há número', !/Ata n\.º/i.test(t) && !/ATA N\.º/.test(t));
}

// ── B. Fixture rica COM os campos de AG preenchidos ─────────────────────────
{
  const e = empresa(ACTA_COMPLETA);
  const html = buildActaAG(e, escritorio);
  const t = texto(html);
  ok('B1 data do campo aparece (forma extensa) no corpo', /28 de março de 2025/.test(t), t.slice(t.indexOf('Data e hora'), t.indexOf('Data e hora') + 70));
  ok('B2 mesma data no parágrafo de fecho', /Lisboa, 28 de março de 2025\./.test(t), t.slice(t.indexOf('Lisboa,'), t.indexOf('Lisboa,') + 34));
  ok('B3 hora 18h30', /18h30/.test(t));
  ok('B4 número da ata "ATA N.º 1/2025"', /ATA N\.º 1\/2025/.test(t), t.slice(0, 80));
  ok('B5 dispensa de convocatória afirmada (sim)', /dispensa[^.]{0,120}sim/i.test(t), t.match(/Dispensa[^.]*\./)?.[0]);
  ok('B6 votação "aprovadas por unanimidade"', /aprovadas por unanimidade/i.test(t), t.match(/Deliberações[^)]*\)/)?.[0]);
  ok('B7 aplicação escolhida (Reserva Legal) e não RT', /Reserva Legal/i.test(t) && !/Resultados Transitados \(RT\)/.test(t), t.match(/nos termos seguintes:[^.]*\./)?.[0]);
  ok('B8 zero pontilhados e zero travessões decorativos', !html.includes('class="fill"') && !html.includes('class="dash"'));
  ok('B9 badge "completo" quando tudo preenchido', fillStatusFor('acta', e, escritorio) === 'completo', fillStatusFor('acta', e, escritorio));
  ok('B10 dispensa booleana legada (true) continua a contar como sim', /dispensa[^.]{0,120}sim/i.test(texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaDispensaConvocatoria: true }), escritorio))));
  ok('B11 descrição do tipo atualizada menciona dados da AG', (DOC_TYPES.find(d => d.id === 'acta')?.descricao ?? '').includes('AG'));
}

// ── C. Casos de fronteira ───────────────────────────────────────────────────
{
  const zero = empresa({ actaData: '2025-03-28' }, { capitalRealizado: 50000, resultadoLiquido: 0 });
  const t = texto(buildActaAG(zero, escritorio));
  ok('C1 RL = 0 mostra € 0,00 (não travessão)', /€ 0,00/.test(t) && !/€\s*—/.test(t), t.match(/no valor de[^,]*/)?.[0]);
}
{
  const prej = empresa({ actaData: '2025-03-28' }, { capitalRealizado: 50000, resultadoLiquido: -3200 });
  const t = texto(buildActaAG(prej, escritorio));
  ok('C2 RL negativo → fala de prejuízo/negativo, não "no valor de € -…"', /prejuízo/i.test(t) && /negativo/i.test(t) && /€ 3\.200,00/.test(t) && !/€\s*-/.test(t), t.match(/Resultado Líquido[^.]*\./)?.[0]);
}
{
  const semCont = empresa({ actaData: '2025-03-28' }, {});
  const t = texto(buildActaAG(semCont, escritorio));
  ok('C3 sem contabilidade → fallback capital da ficha (5.000,00) e quotas 3.000/2.000', t.includes('5.000,00') && t.includes('3.000,00') && t.includes('2.000,00'));
}
{
  // Ficha normalizada traz contabilidade.capitalRealizado = 0 por omissão (sem SAF-T).
  const normalizada = empresa({ actaData: '2025-03-28' }, { capitalRealizado: 0, resultadoLiquido: 12500 });
  const t = texto(buildActaAG(normalizada, escritorio));
  ok('C3b capital 0 na contabilidade (omissão) → usa capital da ficha', t.includes('5.000,00') && t.includes('3.000,00'), t.match(/Totalidade do Capital[^.]*\./)?.[0]);
}
{
  const vazia: unknown = { id: 'ficticia-2', nome: 'Sociedade Vazia, Lda', nif: '500000000', createdAt: 0, updatedAt: 0, profile: {}, sims: {} };
  const vaziaOffice = { ...escritorio, localidade: '', email: '', telefone: '' } as unknown as OfficeSettings;
  const html = buildActaAG(vazia as EmpresaRecord, vaziaOffice);
  const t = texto(html);
  ok('C4 empresa vazia: sem linhas de assinatura sem nome', !/Os Sócios presentes/.test(t) && !/_{5,}/.test(t) && /Assinaturas: sócios por indicar na ficha do cliente\./.test(t), t.slice(t.indexOf('Os Sócios')));
  ok('C5 empresa vazia: não afirma presenças/concordância', !/plena concordância|todos os Sócios que nela estiveram presentes/i.test(t));
  ok('C6 empresa vazia: sem marca "Estudo 360"', !t.includes('Estudo 360'));
  ok('C7 empresa vazia: sem NIF inventado nem "NIF: ………"', !/NIF:\s*…/.test(t));
  ok('C8 empresa vazia: badge "modelo"', fillStatusFor('acta', vazia as EmpresaRecord, vaziaOffice) === 'modelo', fillStatusFor('acta', vazia as EmpresaRecord, vaziaOffice));
  ok('C9 empresa vazia: sem data inventada', !/31 de mar/.test(t) && /Data de realização da AG de sócios: por indicar\./.test(t) && /Local e data: por indicar\./.test(t));
}
{
  // Data inválida e hora sem data não inventam nada
  const invalida = empresa({ actaData: '2025-02-30', actaHora: '18:30' });
  const t = texto(buildActaAG(invalida, escritorio));
  ok('C10 data inválida → por indicar; hora omitida sem data', /Data de realização da AG de sócios: por indicar\./.test(t) && !/18h30/.test(t) && !/fevereiro/.test(t));
  const soHora = texto(buildActaAG(empresa({ actaHora: '18:30' }), escritorio));
  ok('C11 hora sem data → não escreve "pelas"', !/pelas/.test(soHora) && /por indicar/.test(soHora));
}
{
  // Divergência de capital e soma das percentagens → notas discretas
  const div = texto(buildActaAG(empresa(), escritorio));
  ok('C12 divergência de capital gera nota', /Capital conforme à contabilidade \(SAF-T\);[^.]*divergência a confirmar\./.test(div), div.match(/Capital conforme[^.]*\./)?.[0]);
  ok('C12b nota de divergência não imprime o valor antigo da ficha', !div.includes('5.000,00'));
  const pct = texto(buildActaAG(empresa({ socios: [{ nome: 'Ana Silva', percentagem: 70 }, { nome: 'Rui Costa', percentagem: 20 }] }), escritorio));
  ok('C13 soma das percentagens ≠ 100% gera nota', /As quotas dos sócios somam 90% \(devem somar 100%\)\./.test(pct), pct.match(/As quotas[^.]*\./)?.[0]);
}
{
  // Dispensa: vazia omite; 'nao' mostra convocatória
  const sem = texto(buildActaAG(empresa(), escritorio));
  ok('C14 dispensa vazia → linha ausente', !/Dispensa de formalidades/i.test(sem) && !/Convocatória: convocada/i.test(sem));
  const nao = texto(buildActaAG(empresa({ actaDispensaConvocatoria: 'nao', actaDataConvocatoria: '2025-03-15' }), escritorio));
  ok('C15 dispensa "nao" → convocada em 15 de março de 2025', /Convocatória: convocada em 15 de março de 2025 \(art\. 54\.º CSC\)\./.test(nao), nao.match(/Convocatória[^.]*\./)?.[0]);
}
{
  // Votação rejeitada e maioria
  const rej = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaVotacao: 'rejeitada', actaAplicacao: 'resultados_transitados' }), escritorio));
  ok('C16 votação rejeitada → "A proposta foi rejeitada." sem aprovação nem destino', /rejeitadas/.test(rej) && (rej.match(/A proposta foi rejeitada\./g) ?? []).length === 2 && !/Aprovar/i.test(rej) && !/transferir o montante total/i.test(rej), rej.match(/Deliberações[^)]*\)/)?.[0]);
  const maj = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaVotacao: 'maioria' }), escritorio));
  ok('C17 votação maioria → "aprovadas por maioria"', /aprovadas por maioria/i.test(maj));
}
{
  // Aplicações do resultado
  const rt = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaAplicacao: 'resultados_transitados' }), escritorio));
  ok('C18 aplicação RT → transferir para Resultados Transitados (RT)', /transferir o montante total/i.test(rt) && /Resultados Transitados \(RT\)/.test(rt) && /€ 12\.500,00/.test(rt));
  const divd = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaAplicacao: 'dividendos' }), escritorio));
  ok('C19 aplicação dividendos → distribuir dividendos', /distribuir dividendos no montante total de € 12\.500,00\./.test(divd));
  const outra = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaAplicacao: 'outra', actaAplicacaoDetalhe: 'Cobrir prejuízos anteriores' }), escritorio));
  ok('C20 aplicação outra → texto livre', /Cobrir prejuízos anteriores\./.test(outra));
  const outraVazia = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaAplicacao: 'outra' }), escritorio));
  ok('C21 aplicação outra sem detalhe → por indicar, sem inventar', /aplicação do resultado por indicar\./.test(outraVazia));
}
{
  // Presenças e presidente não sócio
  const todos = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaPresencas: 'todos_presentes' }), escritorio));
  ok('C22 presenças todos_presentes → título e fecho de presença', /Os Sócios presentes,/.test(todos) && /todos os Sócios que nela estiveram presentes/.test(todos));
  const alguns = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaPresencas: 'alguns_representados' }), escritorio));
  ok('C23 presenças alguns_representados → título próprio', /Os Sócios presentes e representados,/.test(alguns));
  const anexa = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaPresencas: 'lista_anexa' }), escritorio));
  ok('C24 presenças lista_anexa → título próprio', /Os Sócios \(lista de presenças em anexo\),/.test(anexa));
  const presNaoSocio = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaPresidente: 'Carla Mendes' }), escritorio));
  ok('C25 presidente não sócio → linha própria "Presidente da Mesa"', /Carla Mendes\s+Presidente da Mesa/.test(presNaoSocio), presNaoSocio.slice(presNaoSocio.indexOf('Os Sócios,')));
  const presSocio = texto(buildActaAG(empresa({ ...ACTA_COMPLETA, actaPresidente: 'Rui Costa' }), escritorio));
  ok('C26 presidente sócio → não duplica linha', !/Presidente da Mesa/.test(presSocio));
}
{
  // Badge: falta um campo → parcial; completo sem actaPresencas continua completo
  const semHora = empresa({ ...ACTA_COMPLETA, actaHora: '' });
  ok('C27 falta a hora → badge parcial', fillStatusFor('acta', semHora, escritorio) === 'parcial', fillStatusFor('acta', semHora, escritorio));
  const semDispensa = empresa({ ...ACTA_COMPLETA, actaDispensaConvocatoria: '' });
  ok('C28 falta a dispensa → badge parcial', fillStatusFor('acta', semDispensa, escritorio) === 'parcial', fillStatusFor('acta', semDispensa, escritorio));
  const semVot = empresa({ ...ACTA_COMPLETA, actaVotacao: '' });
  ok('C29 falta a votação → badge parcial', fillStatusFor('acta', semVot, escritorio) === 'parcial', fillStatusFor('acta', semVot, escritorio));
  const semApl = empresa({ ...ACTA_COMPLETA, actaAplicacao: '' });
  ok('C30 falta a aplicação → badge parcial', fillStatusFor('acta', semApl, escritorio) === 'parcial', fillStatusFor('acta', semApl, escritorio));
  ok('C31 completo sem actaPresencas (opcional)', fillStatusFor('acta', empresa(ACTA_COMPLETA), escritorio) === 'completo');
  const soCapital = empresa({}, { capitalRealizado: 50000 });
  ok('C32 só capital → badge parcial', fillStatusFor('acta', soCapital, escritorio) === 'parcial');
}
{
  // Design / estrutura P1
  const html = buildActaAG(empresa(), escritorio);
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
  ok('D1 preset P1: @page margens 25mm topo/fundo e 30mm lados', /@page\s*\{[^}]*margin:\s*25mm\s+30mm\s+25mm\s+30mm/.test(style), /@page\s*\{[^}]*\}/.exec(style)?.[0]);
  ok('D2 corpo ≥ 11,5pt (P1 jurídico)', /body\s*\{[^}]*font-size:\s*1[12](\.\d+)?pt/.test(style), /body\s*\{[^}]*font-size:[^;]*/.exec(style)?.[0]);
  ok('D3 lang="pt-PT" e hyphens:auto (justificado legal)', /lang="pt-PT"/.test(html) && /hyphens:\s*auto/.test(style));
  ok('D4 sem famílias banidas (Arial/Helvetica/system-ui) no corpo', !/body\s*\{[^}]*font-family:[^;]*(Arial|Helvetica|system-ui)/.test(style), /body\s*\{[^}]*font-family:[^;]*/.exec(style)?.[0]);
  ok('D5 1 página sem "Página 1 de 1"', !/Página\s+1\s+de\s+1/.test(texto(html)));
  ok('D6 sem barra de controlo nem "(em euros)"', !style.includes('doc-control') && !texto(html).includes('(em euros)'));
  ok('D7 assinaturas em tabela (compatível com Word), sem grid/gap no bloco', /<table class="sigs">/.test(corpo(html)) && !/\.sigs[^}]*\b(grid|gap)\b/.test(style));
  ok('D8 nome 10,5 pt e qualidade 9,5 pt nas assinaturas', /\.sig-nome\s*\{[^}]*font-size:\s*10\.5pt/.test(style) && /\.sig-qual\s*\{[^}]*font-size:\s*9\.5pt/.test(style));
  ok('D9 bloco fecho+assinaturas com break-inside: avoid', /\.ata-fecho\s*\{[^}]*break-inside:\s*avoid/.test(style));
  ok('D10 logo da Ata limitado a 30 mm de largura', /\.ata-topo img\s*\{[^}]*max-width:\s*30mm/.test(style));
  const comLogo = { ...escritorio, logoDataUrl: 'data:image/png;base64,AAAA' } as unknown as OfficeSettings;
  const comLogoHtml = buildActaAG(empresa(), comLogo);
  ok('D11 logo presente → imagem no topo e identidade mantida', /<img src="data:image\/png/.test(corpo(comLogoHtml)) && texto(comLogoHtml).slice(0, 160).includes('509111222'));
}

// ── E. Declaração de Responsabilidade (regressão: escritório no topo) ───────
{
  const semSocios = { id: 'teste', nome: 'Empresa Sem Sócios, Lda', nif: '123456789', createdAt: 0, updatedAt: 0, profile: {}, sims: {} } as unknown as EmpresaRecord;
  const declaracao = buildDeclaracaoResponsabilidade(semSocios, escritorio);
  ok('E1 Declaração: nome do escritório no topo', texto(declaracao).slice(0, 160).includes('Gabinete Aurora & Associados, Lda'));
  ok('E2 sem marca genérica Estudo 360', !declaracao.includes('Estudo 360') && !buildActaAG(empresa(), escritorio).includes('Estudo 360'));
}

const semSociosTop = { id: 'teste', nome: 'Empresa Sem Socios, Lda', nif: '123456789', createdAt: 0, updatedAt: 0, profile: {}, sims: {} } as unknown as EmpresaRecord;
// ── DR sem valores: o traço dos mini-gráficos (7 travessões) tem de caber na
// coluna de 62pt (com letter-spacing de 1px transbordava para a margem direita).
const drVazio = buildDemonstracaoResultados(semSociosTop, escritorio);
ok('DR vazio: mini-gráficos usam o traço .dash', /class="val"><span class="dash">/.test(drVazio));
ok('DR: CSS do traço nos gráficos sem letter-spacing', drVazio.includes('.chart .val .dash { letter-spacing: 0; }'));
ok('DR: coluna de valores dos gráficos com 68pt (7 travessões a 9pt = 63pt cabem)', drVazio.includes('grid-template-columns: 118pt 1fr 68pt'));

// ═══════════════════════════════════════════════════════════════════════════
// Declaração de Responsabilidade Final de Exercício — auditoria 28-dez-2026
// ═══════════════════════════════════════════════════════════════════════════

const officeFull = {
  tipo: 'sociedade',
  nome: 'Pereira & Associados, Sociedade de Contabilidade, Lda.',
  nif: '509999999',
  cedulaProfissional: '12345',
  contabilistaResponsavel: 'Marta Silva',
  localidade: 'Fátima',
  telefone: '249 111 222',
  email: 'geral@pereira-associados.pt',
  logoDataUrl: '',
  corPrimaria: '#0677FF',
} as unknown as OfficeSettings;

const officeVazio = { nome: '', corPrimaria: '#0677FF' } as unknown as OfficeSettings;

const semSocios = { id: 'teste', nome: 'Empresa Sem Sócios, Lda', nif: '123456789', createdAt: 0, updatedAt: 0, profile: {}, sims: {} } as unknown as EmpresaRecord;

const empFull = {
  id: 'e1', nome: 'Comércio de Bicicletas e Acessórios do Centro, Lda.', nif: '501234567',
  createdAt: 1, updatedAt: 1,
  profile: {
    nomeCliente: 'Comércio de Bicicletas e Acessórios do Centro, Lda.', nif: '501234567',
    societaria: {
      capitalSocial: 50000, gerenteNome: 'Ana Martins',
      socios: [{ nome: 'Ana Martins', percentagem: 60 }, { nome: 'Rui Martins', percentagem: 40 }],
    },
  },
  previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

const empMulti = {
  ...empFull,
  profile: {
    ...empFull.profile,
    societaria: {
      ...empFull.profile!.societaria,
      gerentes: [{ nome: 'Rui Martins', cargo: 'Administrador' }],
    },
  },
} as unknown as EmpresaRecord;

const empVazio = {
  id: 'vazio', nome: '', nif: '', createdAt: 0, updatedAt: 0, profile: {}, sims: {},
  previsa: { periodo: 2025 },
} as unknown as EmpresaRecord;

// ── Modo final (por omissão): sem marca, sem pontilhados, texto do modelo
const declFinal = buildDeclaracaoResponsabilidade(empFull, officeFull);
const corpoDeclFinal = declFinal.split('<body>')[1] ?? '';

ok('Declaração final: sem (PROPOSTA)', !declFinal.includes('PROPOSTA') && !corpoDeclFinal.includes('PROPOSTA'));
ok('Declaração final: sem pontilhados … nem .fill', !declFinal.includes('&#8230;') && !corpoDeclFinal.includes('……') && !corpoDeclFinal.includes('class="fill"'));
ok('Declaração final: sem "(entidade)" literal agarrado ao nome', !declFinal.includes('(entidade)'));
ok('Declaração final: vírgula do modelo em «declara-se, como é nosso dever, que:»', declFinal.includes('declara-se, como &eacute; nosso dever, que:'));
ok('Declaração final: contabilista certificado + cédula', declFinal.includes('contabilista certificado Marta Silva') && declFinal.includes('c&eacute;dula profissional n.&ordm; 12345'));
ok('Declaração final: entidade + NIF + exercício', corpoDeclFinal.includes('Comércio de Bicicletas e Acessórios do Centro, Lda., NIF/NIPC 501234567') && declFinal.includes('exerc&iacute;cio fiscal de 2025'));
ok('Declaração final: escritório com & escapado', declFinal.includes('Pereira &amp; Associados'));
ok('Declaração final: sem «designadamente:» nem «quaisquer» extra', !corpoDeclFinal.includes('designadamente:') && !corpoDeclFinal.includes('quaisquer documentos'));
ok('Declaração final: 10 afirmações numa lista única', (corpoDeclFinal.match(/<li>/g) ?? []).length === 10 && (corpoDeclFinal.match(/<li>&ndash; /g) ?? []).length === 10);
for (const frase of [
  'N&atilde;o foram omitidos documentos',
  'N&atilde;o foram ocultados, omitidos, viciados ou destru&iacute;dos',
  'Foram transmitidos todos os compromissos',
  'lit&iacute;gio ou conflito esperado',
  'compensa&ccedil;&otilde;es de saldos',
  'despesas n&atilde;o documentadas',
  'irregularidades envolvendo os &oacute;rg&atilde;os sociais',
  'continuidade das opera&ccedil;&otilde;es da empresa',
  'comunicadas em devido tempo',
  'esclarecimentos solicitados pelo contabilista certificado',
]) ok(`Declaração: afirmação do modelo presente (${frase.slice(0, 28)}…)`, declFinal.includes(frase));

// ── Data e local escolhidos (nunca o dia da geração por omissão)
const declData = buildDeclaracaoResponsabilidade(empFull, officeFull, { local: 'Lisboa', data: new Date(2026, 0, 15) });
ok('Declaração: local e data escolhidos', declData.includes('Lisboa, 15 de janeiro de 2026'));
const hojeTxt = dataPorExtenso(new Date());
ok('Declaração: não imprime implicitamente o dia de hoje', hojeTxt === '15 de janeiro de 2026' || !declData.includes(hojeTxt));
ok('dataPorExtenso: mês por extenso', dataPorExtenso(new Date(2026, 2, 9)) === '9 de mar&ccedil;o de 2026');
ok('dataIsoParaDate: AAAA-MM-DD válida', dataIsoParaDate('2026-01-15')?.getDate() === 15 && dataIsoParaDate('2026-01-15')?.getMonth() === 0);
ok('dataIsoParaDate: rejeita datas inválidas', dataIsoParaDate('2026-02-31') === undefined && dataIsoParaDate('') === undefined && dataIsoParaDate('15/01/2026') === undefined);

// ── Assinaturas: todos os gerentes, cargo e espaço para assinar à mão
const declMulti = buildDeclaracaoResponsabilidade(empMulti, officeFull);
ok('Declaração: lista todos os gerentes (gerenteNome + gerentes)', declMulti.includes('Ana Martins') && declMulti.includes('Rui Martins') && declMulti.includes('Administrador'));
ok('Declaração: um bloco .assinante por assinante', (declMulti.match(/class="assinante"/g) ?? []).length === 2);
ok('Declaração: bloco de fecho com título, linha e espaço', declMulti.includes('A Ger&ecirc;ncia/Administra&ccedil;&atilde;o') && declMulti.includes('class="linha"') && declMulti.includes('class="espaco"'));
ok('gerentesDeclaracao: sem dados não inventa gerentes', gerentesDeclaracao(empVazio).length === 0);
ok('gerentesDeclaracao: gerenteNome único → Gerente', gerentesDeclaracao(empFull).length === 1 && gerentesDeclaracao(empFull)[0].cargo === 'Gerente');
ok('gerentesDeclaracao: gerenteNome com «;» aceita vários', gerentesDeclaracao({ ...empFull, profile: { ...empFull.profile, societaria: { ...empFull.profile!.societaria, gerenteNome: 'Ana Martins; Rui Martins', gerentes: [] } } } as EmpresaRecord).length === 2);
ok('gerentesDeclaracao: não duplica o mesmo nome', gerentesDeclaracao({ ...empFull, profile: { ...empFull.profile, societaria: { ...empFull.profile!.societaria, gerentes: [{ nome: 'ana martins', cargo: 'Administrador' }] } } } as EmpresaRecord).length === 1);

// ── Rascunho vs final com campos em falta
const declRascunho = buildDeclaracaoResponsabilidade(empVazio, officeVazio, { modo: 'rascunho', local: '' });
const declFinalVazio = buildDeclaracaoResponsabilidade(empVazio, officeVazio, { local: '' });
ok('Rascunho: marca «RASCUNHO» visível', declRascunho.includes('>RASCUNHO<'));
ok('Rascunho: campos rotulados em branco', declRascunho.includes('c&eacute;dula profissional n.&ordm; ______') && declRascunho.includes('Local: ______'));
ok('Rascunho: nunca pontilhados … nem (PROPOSTA)', !declRascunho.includes('&#8230;') && !declRascunho.includes('PROPOSTA'));
ok('Final incompleto: sem marca RASCUNHO e sem pontilhados', !declFinalVazio.includes('RASCUNHO') && !declFinalVazio.includes('&#8230;') && !declFinalVazio.includes('PROPOSTA') && !declFinalVazio.includes('class="fill"'));

// ── Pendências e badge honesto
ok('pendências: ficha completa não tem pendências', pendenciasDeclaracao(empFull, officeFull).length === 0);
const pendVazio = pendenciasDeclaracao(empVazio, officeVazio, { data: new Date('data-invalida') });
for (const campo of [
  'Nome da entidade', 'NIF/NIPC da entidade', 'Nome do contabilista certificado',
  'Cédula profissional do contabilista certificado', 'Local da assinatura',
  'Data da assinatura', 'Gerente(s) / administrador(es) assinantes',
]) ok(`pendências: assinala «${campo}»`, pendVazio.includes(campo));
ok('pendências: local escolhido na UI conta como preenchido', !pendenciasDeclaracao(empVazio, officeVazio, { local: 'Porto' }).includes('Local da assinatura'));
ok('pendências: sem gerente é pendência', pendenciasDeclaracao(semSocios, officeFull).includes('Gerente(s) / administrador(es) assinantes'));
ok('pendências: data preenchida não é pendência', !pendenciasDeclaracao(empFull, officeFull, { data: new Date(2026, 0, 15) }).includes('Data da assinatura'));

ok('badge: ficha completa → Preenchido', fillStatusFor('declaracao', empFull, officeFull) === 'completo');
ok('badge: sem localidade não é Preenchido', fillStatusFor('declaracao', empFull, { ...officeFull, localidade: '' } as OfficeSettings) === 'parcial');
ok('badge: sem gerente não é Preenchido', fillStatusFor('declaracao', semSocios, officeFull) === 'parcial');
ok('badge: sem dados → Modelo', fillStatusFor('declaracao', empVazio, officeVazio) === 'modelo');

// ── Formatação/impressão: P1 jurídico, preto, hifenização, quebras sãs
const cssDecl = declFinal.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
ok('Declaração: html lang pt-PT', declFinal.includes('<html lang="pt-PT"'));
ok('Declaração: @page A4 com margens P1 25/30/25/30 mm', /@page\s*\{[^}]*margin:\s*2\.5cm 3cm 2\.5cm 3cm/.test(cssDecl));
ok('Declaração: corpo 11–12 pt preto (não azul)', /\.declaracao\s*\{[^}]*font-size:\s*11(?:\.5)?pt/.test(cssDecl) && /\.declaracao\s*\{[^}]*color:\s*#111111/.test(cssDecl));
ok('Declaração: hifenização no corpo e nos itens', /\.declaracao p\s*\{[^}]*hyphens:\s*auto/.test(cssDecl) && /\.declaracao ul\.afirmacoes li\s*\{[^}]*hyphens:\s*auto/.test(cssDecl));
ok('Declaração: título 15 pt (13–16 pt do manual)', /\.declaracao h1\.title\s*\{[^}]*font-size:\s*15pt/.test(cssDecl));
ok('Declaração: lista com avanço pendente e itens sem quebra; bloco pode paginar', /\.declaracao ul\.afirmacoes\s*\{[^}]*break-inside:\s*auto/.test(cssDecl) && /\.declaracao ul\.afirmacoes li\s*\{[^}]*text-indent:\s*-16pt/.test(cssDecl));
ok('Declaração: intro não fica órfã no fundo', /\.declaracao p\.lead\s*\{[^}]*break-after:\s*avoid/.test(cssDecl));
ok('Declaração: fecho e assinaturas nunca partem entre páginas', /\.declaracao \.fecho\s*\{[^}]*break-inside:\s*avoid/.test(cssDecl) && /\.declaracao \.assinante\s*\{[^}]*break-inside:\s*avoid/.test(cssDecl));
ok('Declaração: espaço de assinatura 24 mm (22–28 mm)', /\.assinante \.espaco\s*\{[^}]*height:\s*24mm/.test(cssDecl));
ok('DOC_TYPES: builder da declaração sai em modo final', !DOC_TYPES.find(d => d.id === 'declaracao')!.build(empFull, officeFull).includes('PROPOSTA'));

if (fails) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes da Ata e da Declaração passaram.');
