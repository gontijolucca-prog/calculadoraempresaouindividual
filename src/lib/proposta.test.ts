// Testes do documento Proposta (markup React → o que sai impresso/PDF).
// Correr: node --import tsx src/lib/proposta.test.ts
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Proposta from '../Proposta';
import { defaultHonorariosConfig, PRAZO_PROPOSTA_DIAS } from './honorarios';
import { defaultProfile } from './profileDefaults';

let fails = 0;
function ok(label: string, cond: boolean) { if (!cond) { fails++; console.error(`✗ ${label}`); } else console.log(`✓ ${label}`); }

const office = {
  tipo: 'individual', nome: 'Gabinete Teste', nif: '509123456', cedulaProfissional: '12345', numeroInscricaoOCC: '1',
  contabilistaResponsavel: '', representanteLegal: '', morada: 'Rua 1', codigoPostal: '1250-000', localidade: 'Lisboa',
  telefone: '210000000', email: 'geral@teste.pt', website: '', iban: 'PT50 0000 0000 0000 0000 0000 0', foroComarca: 'Lisboa',
  logoDataUrl: '', corPrimaria: '#0677FF',
};
const profile = { ...defaultProfile, nomeCliente: 'Empresa Teste, Lda.', nif: '501234567', tipoEntidade: 'lda', faturaçaoAnualPrevista: 100000, nrFuncionarios: 2 };
const html = renderToStaticMarkup(React.createElement(Proposta as any, { profile, office, honorarios: defaultHonorariosConfig }));

ok('Proposta: sem placeholder literal {PRAZO_PROPOSTA_DIAS}', !html.includes('{PRAZO_PROPOSTA_DIAS}') && !/\{[A-Z_]{4,}\}/.test(html));
ok(`Proposta: condições dizem «válida por ${PRAZO_PROPOSTA_DIAS} dias»`, html.includes(`válida por ${PRAZO_PROPOSTA_DIAS} dias`));
ok('Proposta: sem "undefined" / "NaN" no markup', !html.includes('undefined') && !html.includes('NaN'));
ok('Proposta: rótulos dos cartões a 8pt (mínimo do manual, não 7pt)', !html.includes('font-size:7pt') && html.includes('text-transform:uppercase') && html.includes('font-size:8pt'));

if (fails > 0) { console.error(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTodos os testes da Proposta passaram.');
