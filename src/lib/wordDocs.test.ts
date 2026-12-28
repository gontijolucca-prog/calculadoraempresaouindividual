// Testes da Ata de Assembleia Geral. Correr: npx tsx src/lib/wordDocs.test.ts
//
// Regra que este ficheiro protege: a Ata é assinada por clientes reais e não
// pode afirmar factos que a app não tem (presenças, unanimidade, votação).
// Se voltar a afirmar, o teste falha.
import {
  buildActaAG, buildDeclaracaoResponsabilidade, DOC_TYPES, fillStatusFor,
  pendenciasDeclaracao, gerentesDeclaracao, dataPorExtenso, dataIsoParaDate,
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
