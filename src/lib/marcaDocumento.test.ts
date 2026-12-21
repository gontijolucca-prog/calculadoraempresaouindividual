// Marca dos documentos: logo do escritório quando existe; sem logo, o NOME do
// escritório (nunca a marca genérica "360"/"Estudo 360").
// Correr: node --import tsx src/lib/marcaDocumento.test.ts
import { nomeMarcaDocumento, temMarcaPropria } from './marcaDocumento';

let fails = 0;
function eq(label: string, got: unknown, exp: unknown) {
  if (JSON.stringify(got) !== JSON.stringify(exp)) {
    fails++;
    console.error(`✗ ${label}: esperado ${JSON.stringify(exp)}, obteve ${JSON.stringify(got)}`);
  } else {
    console.log(`✓ ${label}`);
  }
}

// 1. Nome definido nas Definições do Escritório tem prioridade.
eq('nome do escritório definido', nomeMarcaDocumento({ nome: 'Pereira & Associados, Lda' }), 'Pereira & Associados, Lda');
eq('espaços à volta são ignorados', nomeMarcaDocumento({ nome: '  Gabinete X  ' }), 'Gabinete X');

// 2. Sem nome nas definições → fallback (nunca "Estudo 360").
eq('sem nome usa fallback genérico', nomeMarcaDocumento({ nome: '' }), 'Escritório');
eq('sem office usa fallback genérico', nomeMarcaDocumento(null), 'Escritório');
eq('fallback personalizado', nomeMarcaDocumento(null, 'Por preencher'), 'Por preencher');

// 3. Nome do gabinete em cache local serve de fallback quando as definições estão vazias.
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'window', {
  value: { localStorage: {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  } },
  configurable: true,
});
store.set('estudo360:v1:gabinete:activeId', JSON.stringify({ v: 1, data: 'gab_teste' }));
store.set('estudo360:v1:gabinete:nome:gab_teste', JSON.stringify({ v: 1, data: 'Gabinete Teste' }));
eq('sem nome nas definições usa o nome do gabinete em cache', nomeMarcaDocumento({ nome: '' }), 'Gabinete Teste');
eq('nome das definições continua a ganhar ao cache', nomeMarcaDocumento({ nome: 'Nome Próprio' }), 'Nome Próprio');

// 4. Marca própria = logo OU nome configurados.
eq('sem logo nem nome não tem marca própria', temMarcaPropria({ nome: '', logoDataUrl: '' }), false);
eq('com nome tem marca própria', temMarcaPropria({ nome: 'Gabinete', logoDataUrl: '' }), true);
eq('com logo tem marca própria', temMarcaPropria({ nome: '', logoDataUrl: 'data:image/png;base64,AAAA' }), true);

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes da marca dos documentos passaram.');
