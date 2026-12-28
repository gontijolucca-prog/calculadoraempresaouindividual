/**
 * Prova rapida dos gates criticos do Estudo 360 (sem rede, sem browser).
 *
 * Uso: node --import tsx scripts/verificar-gates.ts
 * Sai com codigo 0 se todos os gates se comportarem como esperado, 1 caso contrario.
 *
 * Cobre: permissoes por cargo, privacidade (NIF/IBAN antes de providers free),
 * autenticacao dos endpoints de admin (fail-closed), bearer token, campos
 * obrigatorios dos simuladores, triagem local do chat e tabs do gabinete.
 */
import { can, deriveRole, tabsGabinete } from '../src/lib/permissions';
import { mascararDados, pareceTerDadosCliente } from '../functions/_privacidade';
import { autorizado } from '../functions/_adminAuth';
import { bearerToken, verifyFirebaseRequest } from '../functions/_auth';
import { isSimReady } from '../src/lib/simRequired';
import { triageQuestion } from '../src/lib/layaGate';

let falhas = 0;
let total = 0;

function ok(condicao: boolean, label: string): void {
  total++;
  if (condicao) {
    console.log(`PASS ${label}`);
  } else {
    falhas++;
    console.log(`FAIL ${label}`);
  }
}

// 1. Permissoes por cargo: admin tudo, cargos inferiores nunca escalam, sem cargo = nada.
ok(can('admin', 'purgar') && can('admin', 'gerir-equipa') && can('admin', 'gerir-acessos'), 'permissoes: admin pode tudo');
ok(
  !can('contabilista', 'gerir-equipa') && !can('contabilista', 'gerir-acessos') && !can('contabilista', 'purgar'),
  'permissoes: contabilista nao gere equipa/acessos nem purga',
);
ok(
  !can('estagiaria', 'editar-clientes') && !can('estagiaria', 'ver-cofre') && !can('estagiaria', 'apagar'),
  'permissoes: estagiaria sem clientes/cofre/apagar',
);
ok(!can(null, 'editar-operacional') && !can(undefined, 'ver-cofre'), 'permissoes: sem cargo nao ha permissoes');
ok(
  deriveRole({ ownerUid: 'dono-teste', memberUids: ['dono-teste'] }, 'dono-teste') === 'admin' &&
    deriveRole({ memberUids: ['u-colab'], members: { 'u-colab': { role: 'estagiaria' } } }, 'u-colab') === 'estagiaria' &&
    deriveRole({ memberUids: ['u-legado'] }, 'u-legado') === 'contabilista',
  'permissoes: deriveRole distingue dono, cargo explicito e membro legado',
);
const tabsSemCargo = tabsGabinete(null);
ok(
  Array.isArray(tabsSemCargo) && !tabsSemCargo.includes('cofre') && !tabsSemCargo.includes('equipa'),
  'permissoes: tabsGabinete sem cargo nao mostra cofre nem equipa',
);

// 2. Privacidade: NIF/NIPC e IBAN sao detetados e mascarados antes de sair para providers free.
const perguntaComNif = [{ role: 'user', content: 'O cliente 501234567 tem IVA em atraso?' }];
ok(pareceTerDadosCliente(perguntaComNif), 'privacidade: deteta NIF na mensagem');
ok(pareceTerDadosCliente([{ role: 'user', content: 'resumo' }], 'NIF: 502.345.678'), 'privacidade: deteta NIF no contexto');
ok(pareceTerDadosCliente([{ role: 'user', content: 'IBAN PT50 0002 0123 1234 5678 9015 4' }]), 'privacidade: deteta IBAN');
ok(
  !pareceTerDadosCliente([{ role: 'user', content: 'Quando entrega o IVA trimestral de uma Lda?' }]),
  'privacidade: pergunta normal passa',
);
const mascarado = mascararDados('Cliente 501.234.567, IBAN PT50 0002 0123 1234 5678 9015 4, tem IVA?');
ok(
  !/\d{9}/.test(mascarado.replace(/[ .]/g, '')) && !/PT50/i.test(mascarado) && mascarado.includes('[NIF]') && mascarado.includes('[IBAN]'),
  'privacidade: mascararDados remove NIF e IBAN',
);

// 3. Endpoints de admin: fail-closed sem segredos configurados e com chave errada.
const pedidoSemAuth = new Request('https://estudo360.pt/api/tickets');
const pedidoChaveCerta = new Request('https://estudo360.pt/api/tickets', { headers: { 'x-admin-secret': 'valor-de-teste' } });
const pedidoChaveErrada = new Request('https://estudo360.pt/api/tickets', { headers: { 'x-admin-secret': 'errado' } });
const envComSegredo = { AI_ADMIN_SECRET: 'valor-de-teste' };
ok(autorizado(pedidoChaveCerta, {}) === 'nao-configurado', 'admin: sem segredos configurados = nao-configurado (fail-closed)');
ok(autorizado(pedidoSemAuth, envComSegredo) === 'nao', 'admin: sem chave = negado');
ok(autorizado(pedidoChaveErrada, envComSegredo) === 'nao', 'admin: chave errada = negada');
ok(autorizado(pedidoChaveCerta, envComSegredo) === 'ok', 'admin: chave certa = autorizado');

// 4. Autenticacao Firebase: bearer token so aceita Bearer; sem token nao chama a rede.
ok(
  bearerToken(new Request('https://estudo360.pt', { headers: { Authorization: 'Bearer abc.def' } })) === 'abc.def' &&
    bearerToken(new Request('https://estudo360.pt')) === '' &&
    bearerToken(new Request('https://estudo360.pt', { headers: { Authorization: 'Basic abc' } })) === '',
  'auth: bearerToken le apenas Authorization: Bearer',
);

// 5. Gate dos simuladores: sem campos obrigatorios nao calcula.
ok(
  !isSimReady('ticket', { tipoTicket: 'restaurante', employees: 0, ticketValue: 0, daysPerMonth: 22, months: 12 }) &&
    isSimReady('ticket', { tipoTicket: 'restaurante', employees: 5, ticketValue: 10.46, daysPerMonth: 22, months: 12 }),
  'simuladores: gate bloqueia ticket sem obrigatorios e deixa passar com eles',
);
ok(!isSimReady('vehicle', { price: 0 }) && isSimReady('vehicle', { price: 30000 }), 'simuladores: gate do vehicle exige custo de aquisicao');

// 6. Triagem local do chat: pergunta vazia e bloqueada sem chamar o modelo.
const triagemVazia = await triageQuestion('   ');
ok(triagemVazia.ok === false && triagemVazia.reason === 'vazio', 'chat: triagem local bloqueia pergunta vazia');

const semToken = await verifyFirebaseRequest(new Request('https://estudo360.pt'), {});
ok(semToken === null, 'auth: pedido sem token devolve null');

console.log(`\nGates: ${total - falhas}/${total} PASS, ${falhas} FAIL`);
if (falhas > 0) process.exit(1);
