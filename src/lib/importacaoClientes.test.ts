import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { strToU8, zipSync } from 'fflate';
import {
  analisarFicheiroClientes,
  descodificarTexto,
  estadoClientesImportacao,
  mapearClientes,
  parseCsv,
  sugerirMapeamento,
  type AnaliseFicheiroClientes,
} from './importacaoClientes';

const enc = (s: string) => new TextEncoder().encode(s);

describe('importação de clientes — CSV', () => {
  it('lê CSV com ponto e vírgula, aspas, quebras de linha e deteta o cabeçalho', () => {
    const csv = [
      'Lista de clientes exportada em 20/12/2026;;;',
      'Nome;NIF;Email;Telefone;Morada;Localidade;Código Postal;Distrito',
      '"Restaurante Alfa, Lda";501 234 567;geral@alfa.pt;912345678;"Rua 1, n.º 2";Fátima;2495-000;Santarém',
      '"Beta; & Companhia";502345678;beta@ex.pt;;"Rua ""B"", 3";Leiria;2400-000;Leiria',
      ';;;;;;;',
      'Sem NIF Lda;;semnif@ex.pt;249111222;Praça 1;Ourém;2490-000;;',
    ].join('\r\n');
    const r = analisarFicheiroClientes('clientes.csv', enc(csv), 'primavera');
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.formato, 'csv');
    assert.deepEqual(r.cabecalho.slice(0, 4), ['Nome', 'NIF', 'Email', 'Telefone']);
    assert.equal(r.totalLinhas, 3);
    const m = mapearClientes(r);
    assert.equal(m.clientes.length, 3);
    assert.equal(m.clientes[0].nome, 'Restaurante Alfa, Lda');
    assert.equal(m.clientes[0].nif, '501234567');
    assert.equal(m.clientes[0].email, 'geral@alfa.pt');
    assert.equal(m.clientes[0].localidade, 'Fátima');
    assert.equal(m.clientes[0].origemImportacao, 'Ficheiro Primavera');
    assert.equal(m.clientes[1].nome, 'Beta; & Companhia');
    assert.equal(m.clientes[1].morada, 'Rua "B", 3');
    assert.equal(m.clientes[2].nif, '');
    assert.equal(m.clientes[2].telefone, '249111222');
    assert.equal(m.clientes[2].localidade, 'Ourém');
  });

  it('reconhece cabeçalhos ingleses (InvoiceXpress) e normaliza NIF com +351', () => {
    const csv = 'Name;Fiscal ID;Email;Phone;Address;City;Postal Code;Country\nAcme Ltd;+351 501234567;hello@acme.pt;210000000;Rua A;Lisboa;1000-001;PT';
    const r = analisarFicheiroClientes('invoicexpress.csv', enc(csv), 'invoicexpress');
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const mapa = sugerirMapeamento(r.cabecalho);
    assert.equal(mapa.nome, 0);
    assert.equal(mapa.nif, 1);
    assert.equal(mapa.localidade, 5);
    const c = mapearClientes(r).clientes[0];
    assert.equal(c.nome, 'Acme Ltd');
    assert.equal(c.nif, '501234567');
    assert.equal(c.codigoPostal, '1000-001');
    assert.equal(c.pais, 'PT');
  });

  it('aceita Windows-1252 e tabulações', () => {
    const bytes = new Uint8Array([0x4e, 0x6f, 0x6d, 0x65, 0x09, 0x4c, 0x6f, 0x63, 0x61, 0x6c, 0x69, 0x64, 0x61, 0x64, 0x65, 0x0a, 0x43, 0x6f, 0x6e, 0x63, 0x65, 0x69, 0xe7, 0xe3, 0x6f, 0x09, 0x46, 0xe1, 0x74, 0x69, 0x6d, 0x61]);
    assert.equal(descodificarTexto(bytes).split('\n')[1], 'Conceição\tFátima');
    const r = analisarFicheiroClientes('clientes.tsv', bytes, 'outro');
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.formato, 'tsv');
    assert.equal(mapearClientes(r).clientes[0].nome, 'Conceição');
    assert.equal(mapearClientes(r).clientes[0].localidade, 'Fátima');
  });

  it('permite corrigir o mapeamento manualmente e ignora linhas vazias', () => {
    const csv = 'Código;Designação;Identificação;Contacto telefónico;Nota\n1;Cliente Um;501234567;912345678;bom pagador\n2;;;;\n3;Cliente Três;502345678;249111222;';
    const r = analisarFicheiroClientes('generico.csv', enc(csv), 'outro');
    assert.equal(r.ok, true);
    if (!r.ok) return;
    const mapa = { ...r.mapeamento, nome: 1, nif: 2, telefone: 3, observacoes: 4 };
    const m = mapearClientes(r, mapa);
    assert.equal(m.clientes.length, 2);
    assert.equal(m.clientes[0].nome, 'Cliente Um');
    assert.equal(m.clientes[0].observacoes, 'bom pagador');
    assert.equal(m.clientes[1].nome, 'Cliente Três');
    assert.equal(m.ignoradasVazias, 1);
  });

  it('recusa ficheiros vazios e .xls antigo com mensagem acionável', () => {
    const vazio = analisarFicheiroClientes('vazio.csv', new Uint8Array());
    assert.equal(vazio.ok, false);
    if (!vazio.ok) assert.match(vazio.erro, /vazio/);
    const xls = analisarFicheiroClientes('clientes.xls', enc('não é xlsx'));
    assert.equal(xls.ok, false);
    if (!xls.ok) assert.match(xls.erro, /CSV ou Excel \(\.xlsx\)/);
  });

  it('parser CSV mantém vírgulas e aspas dentro de campos', () => {
    const rows = parseCsv('a,b,c\n"1, 2","diz ""olá""","linha\nnova"', ',');
    assert.deepEqual(rows, [['a', 'b', 'c'], ['1, 2', 'diz "olá"', 'linha\nnova']]);
  });
});

function xlsxMinimo(rows: string[][]): Uint8Array {
  const shared: string[] = [];
  const sheetRows = rows.map((row, r) => {
    const cells = row.map((val, c) => {
      const col = String.fromCharCode(65 + c);
      if (val === '') return '';
      if (/^\d+$/.test(val)) return `<c r="${col}${r + 1}"><v>${val}</v></c>`;
      shared.push(val);
      return `<c r="${col}${r + 1}" t="s"><v>${shared.length - 1}</v></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`;
  const ss = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${shared.map((s) => `<si><t>${s}</t></si>`).join('')}</sst>`;
  const wb = '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Clientes" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>';
  const zip = zipSync({
    'xl/workbook.xml': strToU8(wb),
    'xl/_rels/workbook.xml.rels': strToU8(rels),
    'xl/sharedStrings.xml': strToU8(ss),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  });
  return zip;
}

describe('importação de clientes — Excel (.xlsx)', () => {
  it('lê a primeira folha com sharedStrings, colunas em falta e células numéricas', () => {
    const bytes = xlsxMinimo([
      ['Nome', 'NIF', 'Email', 'Código Postal'],
      ['Cliente X, Lda', '501234567', 'x@ex.pt', '2495-000'],
      ['Cliente Y', '', '', ''],
    ]);
    const r = analisarFicheiroClientes('clientes.xlsx', bytes, 'sage');
    assert.equal(r.ok, true);
    if (!r.ok) return;
    assert.equal(r.formato, 'xlsx');
    const m = mapearClientes(r);
    assert.equal(m.clientes.length, 2);
    assert.equal(m.clientes[0].nome, 'Cliente X, Lda');
    assert.equal(m.clientes[0].nif, '501234567');
    assert.equal(m.clientes[0].email, 'x@ex.pt');
    assert.equal(m.clientes[0].codigoPostal, '2495-000');
    assert.equal(m.clientes[1].nome, 'Cliente Y');
    assert.equal(m.clientes[1].nif, '');
  });

  it('recusa um .xlsx que não seja um ZIP válido', () => {
    const r = analisarFicheiroClientes('mau.xlsx', enc('não é zip'));
    assert.equal(r.ok, false);
    if (!r.ok) assert.match(r.erro, /Excel/);
  });
});

describe('importação de clientes — estados face à carteira', () => {
  const base = { nome: '', nif: '' };
  const cliente = (nome: string, nif = '', extra: Record<string, unknown> = {}) => ({ ...base, nome, nif, ...extra });
  it('marca novos, existentes, repetidos e sem nome', () => {
    const lista = [
      cliente('Novo Um', '501234567'),
      cliente('Já Existe', '502345678'),
      cliente('Repetido', '501234567'),
      cliente('Sem nome', '503456789'),
      cliente('', '504567890'),
      cliente('Sem NIF Novo'),
      cliente('Sem NIF Existente'),
      cliente('Sem NIF Novo'), // nome repetido dentro do lote
    ];
    const existingNifs = new Set(['502345678']);
    const existingNames = new Set(['sem nif existente']);
    const e = estadoClientesImportacao(lista as never, existingNifs, existingNames);
    assert.deepEqual(e.map((x) => x.estado), ['novo', 'existe', 'repetido', 'novo', 'sem-nome', 'novo', 'existe', 'repetido']);
  });
});

describe('importação de clientes — utilidades', () => {
  it('sugere mapeamento para cabeçalhos PT com acentos e variantes', () => {
    const m = sugerirMapeamento(['N.º Contribuinte', 'Nome do Cliente', 'E-mail', 'Telemóvel', 'Código Postal', 'Localidade', 'Endereço', 'Observações']);
    assert.equal(m.nif, 0);
    assert.equal(m.nome, 1);
    assert.equal(m.email, 2);
    assert.equal(m.telefone, 3);
    assert.equal(m.codigoPostal, 4);
    assert.equal(m.localidade, 5);
    assert.equal(m.morada, 6);
    assert.equal(m.observacoes, 7);
  });

  it('não confunde coluna de código interno com NIF', () => {
    const m = sugerirMapeamento(['Código', 'Nome', 'NIF']);
    assert.equal(m.nif, 2);
    assert.equal(m.nome, 1);
  });

  it('analise é serializável e mantém software escolhido', () => {
    const r: AnaliseFicheiroClientes = { ok: true, formato: 'csv', software: 'phc', cabecalho: ['Nome'], linhas: [['A']], mapeamento: { nome: 0 }, totalLinhas: 1, avisos: [] };
    assert.equal(JSON.parse(JSON.stringify(r)).software, 'phc');
  });

  it('o modal unificado de importação renderiza a escolha de software', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: Modal } = await import('../components/ImportarClientesModal');
    const html = renderToStaticMarkup(React.createElement(Modal, {
      onClose: () => {},
      onImport: () => 0,
      existingNifs: new Set<string>(),
    }));
    assert.ok(html.includes('Importar clientes'));
    assert.ok(html.includes('TOConline'));
    assert.ok(html.includes('Moloni ON'));
    assert.ok(html.includes('InvoiceXpress'));
    assert.ok(html.includes('Vendus'));
    assert.ok(html.includes('Primavera'));
    assert.ok(html.includes('Sage'));
    assert.ok(html.includes('PHC'));
    assert.ok(html.includes('API + ficheiro'));
    assert.ok(html.includes('Ficheiro'));
  });

  it('o modal unificado abre no TOConline com tutorial e campos da API', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: Modal } = await import('../components/ImportarClientesModal');
    const html = renderToStaticMarkup(React.createElement(Modal, {
      onClose: () => {},
      onImport: () => 0,
      existingNifs: new Set<string>(),
      initialFonte: 'toconline',
    }));
    assert.ok(html.includes('Importar do TOConline'));
    assert.ok(html.includes('Ligação direta (API)'));
    assert.ok(html.includes('Ficheiro CSV/Excel'));
    assert.ok(html.includes('Empresa › Configurações › Dados API'));
  });

  it('o modal unificado abre no Primavera com o tutorial de exportação', async () => {
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { default: Modal } = await import('../components/ImportarClientesModal');
    const html = renderToStaticMarkup(React.createElement(Modal, {
      onClose: () => {},
      onImport: () => 0,
      existingNifs: new Set<string>(),
      initialFonte: 'primavera',
    }));
    assert.ok(html.includes('Importar do Primavera'));
    assert.ok(html.includes('Vendas › Clientes'));
    assert.ok(html.includes('Arraste o ficheiro de clientes'));
  });
});
