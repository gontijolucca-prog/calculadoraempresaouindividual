import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  erroPareceApiNaoAtiva,
  errosGraphql,
  listaVendus,
  mapEmpresasMoloni,
  mapEmpresasMoloniOn,
  mapInvoiceXpressCustomer,
  mapInvoiceXpressV3Customer,
  mapMoloniClassicoCustomer,
  mapMoloniOnCustomer,
  mapVendusCustomer,
  normalizarContaInvoiceXpress,
  paginasVendus,
  urlInvoiceXpressV2,
  urlInvoiceXpressV3,
  urlMoloniClientes,
  urlVendusClientes,
} from './_fornecedores';

describe('fornecedores — InvoiceXpress', () => {
  it('normaliza o nome da conta ou o endereço completo', () => {
    assert.equal(normalizarContaInvoiceXpress('minha-empresa'), 'minha-empresa');
    assert.equal(normalizarContaInvoiceXpress('https://minha-empresa.app.invoicexpress.com/'), 'minha-empresa');
    assert.equal(normalizarContaInvoiceXpress('Minha-Empresa.app.invoicexpress.com'), 'minha-empresa');
    assert.equal(normalizarContaInvoiceXpress('https://mal.example.com'), null);
    assert.equal(normalizarContaInvoiceXpress('empresa/sub'), null);
    assert.equal(normalizarContaInvoiceXpress(''), null);
  });

  it('constrói URLs v2 e v3 com a chave', () => {
    const u2 = urlInvoiceXpressV2('alfa', 'chave x', 3);
    assert.ok(u2.startsWith('https://alfa.app.invoicexpress.com/clients.json?'));
    assert.ok(u2.includes('api_key=chave+x'));
    assert.ok(u2.includes('page=3'));
    const u3 = urlInvoiceXpressV3('chave', 2);
    assert.ok(u3.startsWith('https://api-v3.app.invoicexpress.com/api/v3/clients?'));
    assert.ok(u3.includes('status=all'));
    assert.ok(u3.includes('page=2'));
  });

  it('mapeia cliente v2 com morada, telefone e contacto', () => {
    const c = mapInvoiceXpressCustomer({
      id: 77, name: 'Alfa, Lda', fiscal_id: '501 234 567', email: 'a@alfa.pt', phone: '210000000',
      website: 'https://alfa.pt', address: 'Rua 1', city: 'Lisboa', postal_code: '1000-001', country: 'Portugal',
      observations: 'nota', preferred_contact: { name: 'Ana', email: 'ana@alfa.pt', phone: '210000001', mobile: '912345678' },
    });
    assert.equal(c.tocId, 'invoicexpress:77');
    assert.equal(c.nome, 'Alfa, Lda');
    assert.equal(c.nif, '501234567');
    assert.equal(c.telefone, '210000000');
    assert.equal(c.telefone2, '912345678');
    assert.equal(c.localidade, 'Lisboa');
    assert.equal(c.contacto, 'Ana');
    assert.equal(c.origemImportacao, 'API InvoiceXpress');
  });

  it('mapeia cliente v3 (campos básicos)', () => {
    const c = mapInvoiceXpressV3Customer({ id: 3, name: 'Beta', fiscal_id: '502345678', email: 'b@beta.pt' });
    assert.equal(c.nome, 'Beta');
    assert.equal(c.nif, '502345678');
    assert.equal(c.email, 'b@beta.pt');
    assert.equal(c.morada, undefined);
  });
});

describe('fornecedores — Vendus', () => {
  it('constrói URL e lê paginação do header', () => {
    const u = urlVendusClientes(2);
    assert.ok(u.startsWith('https://www.vendus.pt/ws/v1.1/clients/?'));
    assert.ok(u.includes('per_page=1000') && u.includes('page=2'));
    assert.equal(paginasVendus(new Headers({ 'X-Paginator-Pages': '3' })), 3);
    assert.equal(paginasVendus(new Headers()), null);
  });

  it('mapeia cliente e aceita resposta em array ou objeto', () => {
    const raw = {
      id: 12345, fiscal_id: '501234567', name: 'Alberto Lopes', address: 'Av. Sousa Magalhães, 126',
      city: 'Lisboa', postalcode: '4100-039', phone: '210 192 930', mobile: '918 876 546',
      email: 'alberto@ex.pt', website: 'https://ex.pt', country: 'PT', notes: 'nota',
    };
    const c = mapVendusCustomer(raw);
    assert.equal(c.tocId, 'vendus:12345');
    assert.equal(c.nome, 'Alberto Lopes');
    assert.equal(c.nif, '501234567');
    assert.equal(c.telefone, '210 192 930');
    assert.equal(c.telefone2, '918 876 546');
    assert.equal(c.codigoPostal, '4100-039');
    assert.equal(c.origemImportacao, 'API Vendus');
    assert.equal(listaVendus([raw]).length, 1);
    assert.equal(listaVendus({ data: [raw, raw] }).length, 2);
    assert.deepEqual(listaVendus({ nada: true }), []);
  });
});

describe('fornecedores — Moloni ON', () => {
  it('mapeia cliente e empresa', () => {
    const c = mapMoloniOnCustomer({
      customerId: 42, name: 'Acme', vat: '501234567', email: 'a@acme.pt', phone: '210000000',
      address: 'Rua 1', city: 'Lisboa', zipCode: '1000-001', website: 'https://acme.pt',
      contactName: 'Ana', notes: 'nota', number: 'C001',
    }, 9);
    assert.equal(c.tocId, 'moloni_on:9:42');
    assert.equal(c.nome, 'Acme');
    assert.equal(c.nif, '501234567');
    assert.equal(c.localidade, 'Lisboa');
    assert.equal(c.contacto, 'Ana');
    assert.equal(c.origemImportacao, 'API Moloni ON');
    const emps = mapEmpresasMoloniOn({
      data: { me: { data: { userCompanies: [{ companyId: 9, name: 'Minha Empresa' }, { companyId: 'x', name: 'Má' }] } } },
    });
    assert.deepEqual(emps, [{ id: 9, nome: 'Minha Empresa' }]);
  });

  it('lê erros GraphQL e detecta falta do módulo de API', () => {
    assert.deepEqual(errosGraphql({ errors: [{ message: 'Unauthenticated.' }] }), ['Unauthenticated.']);
    assert.deepEqual(errosGraphql({ data: { customers: { errors: [{ field: 'companyId', msg: 'API access module is not enabled' }] } } }, 'customers'), ['API access module is not enabled']);
    assert.equal(erroPareceApiNaoAtiva('API access module is not enabled'), true);
    assert.equal(erroPareceApiNaoAtiva('Invalid VAT'), false);
  });
});

describe('fornecedores — Moloni clássico', () => {
  it('mapeia cliente e empresas', () => {
    const c = mapMoloniClassicoCustomer({
      customer_id: 5, name: 'Empresa Z', vat: '501234567', email: 'z@ex.pt', phone: '210000000',
      contact_phone: '912345678', website: 'https://z.pt', address: 'Rua 2', city: 'Fátima',
      zip_code: '2495-000', contact_name: 'Rui', notes: 'nota', country: { iso_3166_1: 'PT' },
    }, 3);
    assert.equal(c.tocId, 'moloni_classico:3:5');
    assert.equal(c.telefone2, '912345678');
    assert.equal(c.localidade, 'Fátima');
    assert.equal(c.pais, 'PT');
    assert.equal(c.origemImportacao, 'API Moloni clássico');
    assert.deepEqual(mapEmpresasMoloni([{ company_id: 3, name: 'Empresa Z' }, { company_id: null, name: 'x' }]), [{ id: 3, nome: 'Empresa Z' }]);
  });

  it('URL de clientes inclui paginação e empresa', () => {
    const u = urlMoloniClientes('tok', 3, 100);
    assert.ok(u.startsWith('https://api.moloni.pt/v1/customers/getAll/?'));
    assert.ok(u.includes('company_id=3') && u.includes('offset=100') && u.includes('qty=50'));
  });
});
