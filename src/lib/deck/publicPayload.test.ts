// Testes do snapshot público — campos novos, compatibilidade e fallback legado.
// Correr: node --import tsx src/lib/deck/publicPayload.test.ts
import { buildPublicPayload } from './publicPayload';
import type { DeckDoc } from './types';
import type { OfficeSettings } from '../officeSettings';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const office: OfficeSettings = {
  tipo: 'individual', nome: 'Escritório Alfa', nif: '123456789', cedulaProfissional: '', contabilistaResponsavel: '',
  numeroInscricaoOCC: '', representanteLegal: '', morada: 'Rua A', codigoPostal: '1000-001', localidade: 'Lisboa',
  telefone: '912345678', email: 'geral@alfa.pt', website: 'https://alfa.pt', iban: '', foroComarca: 'Lisboa',
  logoDataUrl: 'data:image/png;base64,AAA', corPrimaria: '#0B3B5E',
};
const cards = [
  { id: 'c1', kind: 'cover' as const, title: 'Proposta' },
  { id: 'c2', kind: 'section' as const, title: 'Sobre', body: 'Texto' },
  { id: 'c3', kind: 'contact' as const, title: 'Contacto' },
];
const deckNovo: DeckDoc = {
  v: 1, id: 'd1', titulo: 'Proposta — Café', clienteId: 'e1', clienteNome: 'Café Central', tema: 'claro',
  template: 'horizonte', finalidade: 'proposta', cards, ownerUid: 'u1', gabineteId: 'g1', createdAt: 1, updatedAt: 2,
};
const deckAntigo: DeckDoc = {
  v: 1, id: 'd2', titulo: 'Proposta antiga', clienteId: null, tema: 'escuro', cards, ownerUid: 'u1', gabineteId: 'g1', createdAt: 1, updatedAt: 2,
};

const novo = buildPublicPayload(deckNovo, office, { slug: 'abc123456', expiresAt: 999, ownerUid: 'u1', updatedAt: 500 });
check('payload novo inclui template e finalidade', novo.template === 'horizonte' && novo.finalidade === 'proposta');
check('payload novo mantém campos compatíveis', novo.tema === 'claro' && novo.cards.length === 3 && novo.slug === 'abc123456' && novo.ownerUid === 'u1');
check('escritório público mantém contactos e marca', novo.escritorio.nome === 'Escritório Alfa' && novo.escritorio.corPrimaria === '#0B3B5E' && novo.escritorio.email === 'geral@alfa.pt');
check('escritório público NÃO leva NIF/IBAN/foro', !JSON.stringify(novo.escritorio).includes('123456789') && !JSON.stringify(novo.escritorio).toLowerCase().includes('iban'));

const legado = buildPublicPayload(deckNovo, office, { slug: 'abc123456', expiresAt: 999, ownerUid: 'u1', legado: true });
check('payload legado omite template/finalidade', !('template' in legado) && !('finalidade' in legado));
check('payload legado mantém o resto', legado.titulo === deckNovo.titulo && legado.cards.length === 3 && legado.tema === 'claro');
const chavesAntigas = ['slug', 'titulo', 'cards', 'tema', 'clienteNome', 'escritorio', 'expiresAt', 'updatedAt', 'ownerUid'];
check('payload legado só tem chaves aceites pelas regras antigas', Object.keys(legado).every((k) => chavesAntigas.includes(k)));

const antigo = buildPublicPayload(deckAntigo, office, { slug: 'x', expiresAt: 1, ownerUid: 'u1' });
check('deck antigo sem template não inventa campos', !('template' in antigo) && !('finalidade' in antigo));
check('deck antigo sem cliente não tem clienteNome', !('clienteNome' in antigo));

// ── Regras Firestore: o link público tem de aceitar template/finalidade ──────
// (sem isto o create era rejeitado por chave desconhecida e o publish caía no
// payload legado, perdendo o modelo escolhido no link público)
import { readFileSync } from 'node:fs';
const rules = readFileSync(new URL('../../../firestore.rules', import.meta.url), 'utf8');
const fnMatch = /function isPublicDeck\(d, slug\) \{([\s\S]*?)\n\}/.exec(rules);
const fn = fnMatch?.[1] ?? '';
check('firestore.rules: isPublicDeck existe', fn.length > 0);
check('firestore.rules: hasOnly aceita template e finalidade', /hasOnly\(\[[^\]]*'template'[^\]]*'finalidade'[^\]]*\]\)/.test(fn));
check('firestore.rules: mantém chaves antigas (payload legado continua válido)', ['slug', 'titulo', 'cards', 'tema', 'clienteNome', 'escritorio', 'expiresAt', 'updatedAt', 'ownerUid'].every((k) => fn.includes(`'${k}'`)));
check('firestore.rules: template validado contra os 7 modelos', ['primeira-pagina', 'grelha-12', 'sala-conselho', 'caderno-projeto', 'a-mesa', 'horizonte', 'riso-razao'].every((t) => fn.includes(`'${t}'`)));
check('firestore.rules: finalidade validada contra as 3 finalidades', ['proposta', 'fecho_contas', 'apresentacao'].every((f) => fn.includes(`'${f}'`)));
check('firestore.rules: template/finalidade são opcionais (snapshots antigos)', fn.includes("!('template' in d)") && fn.includes("!('finalidade' in d)"));
check('firestore.rules: payload novo do teste passaria a lista de chaves', Object.keys(novo).every((k) => fn.includes(`'${k}'`)));

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes do snapshot público passaram.');
