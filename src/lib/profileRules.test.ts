// Testes das regras fiscais duras do perfil. Correr com: npx tsx src/lib/profileRules.test.ts
// Garantem que o utilizador (ou o AI Contabilista) nunca consegue gravar uma
// combinação ilegal (ex.: regime isento a faturar > 15.000€).
import { ivaForFat, allowedIvaRegimes, allowedIvaRegimesForProfile, regimeContabForFat, enforceProfileRules } from './profileRules';
import { defaultProfile } from '../ClientProfile';

let fails = 0;
function eq(label: string, got: unknown, exp: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(exp);
  if (!ok) { fails++; console.error(`✗ ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`); }
  else console.log(`✓ ${label}`);
}

// IVA por faturação
eq('isento permitido até 15.000', ivaForFat('isento', 10000), 'isento');
eq('isento bloqueado > 15.000 → trimestral', ivaForFat('isento', 20000), 'normal_trimestral');
eq('opções > 15.000 sem isento', allowedIvaRegimes(20000).includes('isento'), false);
eq('faixa intermédia mantém trimestral', ivaForFat('normal_trimestral', 100000), 'normal_trimestral');
eq('faixa intermédia mantém mensal voluntário', ivaForFat('normal_mensal', 100000), 'normal_mensal');
eq('> 650.000 força mensal', ivaForFat('normal_trimestral', 700000), 'normal_mensal');
eq('> 650.000 só permite mensal', allowedIvaRegimes(700000), ['normal_mensal']);

// Contabilidade do ENI e sociedades (art. 86.º-A CIRC)
eq('ENI simplificado > 200.000 → organizada', regimeContabForFat('eni', 'simplificado', 250000), 'organizada');
eq('ENI simplificado <= 200.000 mantém', regimeContabForFat('eni', 'simplificado', 150000), 'simplificado');
eq('sociedade simplificada > 200k → organizada (art.86-A)', regimeContabForFat('lda', 'simplificado', 250000), 'organizada');
eq('sociedade <= 200k já não pode ficar simplificada', regimeContabForFat('lda', 'simplificado', 150000), 'organizada');
eq('sociedade em transparencia fiscal >200k mantém (não simplificado)', regimeContabForFat('lda', 'transparencia_fiscal', 250000), 'transparencia_fiscal');
eq('sociedade em retgs >200k mantém (não simplificado)', regimeContabForFat('sa', 'retgs', 250000), 'retgs');

// Guarda-rede central
const ilegal = { ...defaultProfile, regimeIva: 'isento' as const, faturaçaoAnualPrevista: 20000 };
eq('enforce corrige isento ilegal', enforceProfileRules(ilegal).regimeIva, 'normal_trimestral');

const big = { ...defaultProfile, regimeIva: 'isento' as const, faturaçaoAnualPrevista: 700000, tipoEntidade: 'eni' as const, regimeContabilidade: 'simplificado' as const };
const once = enforceProfileRules(big);
eq('enforce idempotente', enforceProfileRules(once), once);
eq('enforce > 650k → mensal', once.regimeIva, 'normal_mensal');
eq('enforce ENI grande → organizada', once.regimeContabilidade, 'organizada');

// Pequenos retalhistas (art. 60.º): só ENI sem organizada, venda de bens, compras ≤50k
{
  const retalhista = { ...defaultProfile, tipoEntidade: 'eni' as const, atividadePrincipal: 'bens' as const, regimeContabilidade: 'simplificado' as const, custos: { ...defaultProfile.custos, mercadorias: 20000 } };
  eq('ENI bens compras 20k → pequenos permitido', allowedIvaRegimesForProfile(retalhista).includes('pequenos_retalhistas'), true);
  eq('compras >50k → pequenos bloqueado na UI', allowedIvaRegimesForProfile({ ...retalhista, custos: { ...defaultProfile.custos, mercadorias: 60000 } }).includes('pequenos_retalhistas'), false);
  eq('sociedade → pequenos bloqueado', allowedIvaRegimesForProfile({ ...retalhista, tipoEntidade: 'lda' as const }).includes('pequenos_retalhistas'), false);
  eq('serviços → pequenos bloqueado', allowedIvaRegimesForProfile({ ...retalhista, atividadePrincipal: 'servicos' as const }).includes('pequenos_retalhistas'), false);
  eq('enforce corrige pequenos ilegal (compras >50k)', enforceProfileRules({ ...retalhista, regimeIva: 'pequenos_retalhistas' as const, custos: { ...defaultProfile.custos, mercadorias: 80000 } }).regimeIva, 'normal_trimestral');
  eq('enforce mantém pequenos legal', enforceProfileRules({ ...retalhista, regimeIva: 'pequenos_retalhistas' as const }).regimeIva, 'pequenos_retalhistas');
}

if (fails > 0) { console.error(`\n${fails} teste(s) falhou(aram).`); process.exit(1); }
else console.log('\nTodos os testes passaram.');
