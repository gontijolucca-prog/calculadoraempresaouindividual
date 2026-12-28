// Testes da paginação da ficha do cliente (P1.4): linhas de honorários/escritório
// nunca passam do rodapé, e valores longos mostram TODAS as linhas (sem truncar).
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import {
  ALTURA_LINHA_ESCRITORIO,
  desenharEmPaginas,
  medirLinhaEscritorio,
} from './fichaClientePdf';

describe('desenharEmPaginas', () => {
  it('sem itens devolve o cursor inicial', () => {
    const y = desenharEmPaginas({
      itens: [], y: 50, limite: 281, altura: () => 8,
      novaPagina: () => { throw new Error('não devia abrir página'); },
      desenhar: () => { throw new Error('não devia desenhar'); },
    });
    assert.equal(y, 50);
  });

  it('fronteira: item que termina exatamente no limite NÃO abre página', () => {
    let paginas = 0;
    const desenhados: number[] = [];
    const y = desenharEmPaginas({
      itens: ['a'], y: 261, limite: 281, altura: () => 20,
      novaPagina: () => { paginas++; return 20; },
      desenhar: (_it, _i, yy) => { desenhados.push(yy); },
    });
    assert.equal(paginas, 0);
    assert.deepEqual(desenhados, [261]);
    assert.equal(y, 281);
  });

  it('item 0,1 mm acima do limite abre página nova e desenha no topo', () => {
    let paginas = 0;
    const desenhados: number[] = [];
    const y = desenharEmPaginas({
      itens: ['a'], y: 261.1, limite: 281, altura: () => 20,
      novaPagina: () => { paginas++; return 20; },
      desenhar: (_it, _i, yy) => { desenhados.push(yy); },
    });
    assert.equal(paginas, 1);
    assert.deepEqual(desenhados, [20]);
    assert.equal(y, 40);
  });

  it('linhas de honorários: quebra a meio da lista e nenhuma invade o rodapé', () => {
    const itens = [0, 1, 2, 3, 4, 5]; // 6 linhas de 8 mm
    let paginas = 1;
    const desenhados: Array<{ i: number; y: number; pagina: number }> = [];
    let cursor = 60; // sobra muito espaço até 281: as 6 linhas cabem todas na página 1
    const yFinal = desenharEmPaginas({
      itens, y: cursor, limite: 281, altura: () => 8,
      novaPagina: () => { paginas++; cursor = 20; return cursor; },
      desenhar: (_it, i, yy) => {
        assert.ok(yy + 8 <= 281, `linha ${i} desenhada em y=${yy} invade o rodapé`);
        desenhados.push({ i, y: yy, pagina: paginas });
      },
    });
    assert.equal(paginas, 1);
    assert.equal(yFinal, 60 + 6 * 8);
    assert.deepEqual(desenhados.map((d) => d.y), [60, 68, 76, 84, 92, 100]);

    // Agora com o cursor perto do fim: a 4.ª linha (250+3*8=274; 274+8=282 > 281)
    // salta para a página seguinte; as 3 primeiras ficam na página 1.
    paginas = 1;
    const segunda: Array<{ i: number; y: number; pagina: number }> = [];
    const y2 = desenharEmPaginas({
      itens, y: 250, limite: 281, altura: () => 8,
      novaPagina: () => { paginas++; cursor = 20; return cursor; },
      desenhar: (_it, i, yy) => {
        assert.ok(yy + 8 <= 281, `linha ${i} desenhada em y=${yy} invade o rodapé`);
        segunda.push({ i, y: yy, pagina: paginas });
      },
    });
    assert.equal(paginas, 2);
    assert.deepEqual(segunda, [
      { i: 0, y: 250, pagina: 1 }, { i: 1, y: 258, pagina: 1 },
      { i: 2, y: 266, pagina: 1 },
      { i: 3, y: 20, pagina: 2 }, { i: 4, y: 28, pagina: 2 },
      { i: 5, y: 36, pagina: 2 },
    ]);
    assert.equal(y2, 44);
  });

  it('grelha de escritório: linhas de altura variável continuam na página seguinte', () => {
    const itens = [
      { h: 8 }, { h: 8 }, { h: 11.6 }, // 3.º item (contacto/morada longo) tem 2 linhas
      { h: 8 }, { h: 8 }, { h: 11.6 },
    ];
    let paginas = 1;
    const vistos: Array<{ i: number; y: number; pagina: number }> = [];
    const y = desenharEmPaginas({
      itens, y: 250, limite: 281, altura: (it) => it.h,
      novaPagina: () => { paginas++; return 20; },
      desenhar: (_it, i, yy) => { vistos.push({ i, y: yy, pagina: paginas }); },
    });
    assert.equal(paginas, 2);
    assert.deepEqual(vistos, [
      { i: 0, y: 250, pagina: 1 },
      { i: 1, y: 258, pagina: 1 },
      { i: 2, y: 266, pagina: 1 },
      { i: 3, y: 20, pagina: 2 },
      { i: 4, y: 28, pagina: 2 },
      { i: 5, y: 36, pagina: 2 },
    ]);
    assert.equal(y, 47.6);
  });
});

describe('medirLinhaEscritorio', () => {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const colW = 178 / 2 - 6;
  const moradaLonga =
    'Avenida da República, n.º 1234, Edifício Ateneu, Escritório 5.3, Piso 12, Bloco Nascente, ' +
    'Freguesia de Lordelo do Ouro e Massarelos, 4000-123, Porto e Vila Nova de Gaia, Portugal';

  it('morada longa quebra em várias linhas e devolve TODAS (não só a primeira)', () => {
    const m = medirLinhaEscritorio(doc, ['Morada', moradaLonga], ['NIF', '509123456'], colW);
    assert.ok(m.leftLines.length > 1, `esperava várias linhas, obteve ${m.leftLines.length}`);
    assert.ok(m.leftLines.join(' ').includes('Portugal'), 'a última parte da morada foi perdida');
    assert.ok(m.leftLines.join(' ').includes('Avenida da República'));
    assert.deepEqual(m.rightLines, ['509123456']);
    assert.equal(m.altura, 8 + (m.leftLines.length - 1) * ALTURA_LINHA_ESCRITORIO);
  });

  it('contacto e morada longos na mesma linha: altura segue a coluna mais alta', () => {
    const contactoLongo = 'contabilidade@atlantico-equipamentos-industriais.pt · +351 220 111 222 · +351 912 345 678';
    const m = medirLinhaEscritorio(doc, ['Contacto', contactoLongo], ['Morada', moradaLonga], colW);
    assert.ok(m.leftLines.length > 1);
    assert.ok(m.rightLines.length > 1);
    const n = Math.max(m.leftLines.length, m.rightLines.length);
    assert.equal(m.altura, 8 + (n - 1) * ALTURA_LINHA_ESCRITORIO);
    assert.ok(m.leftLines.join(' ').includes('912 345 678'));
    assert.ok(m.rightLines.join(' ').includes('Portugal'));
  });

  it('texto curto mantém a altura original de 8 mm', () => {
    const m = medirLinhaEscritorio(doc, ['NIF', '509123456'], ['Escritório', 'Gabinete Teste'], colW);
    assert.deepEqual(m.leftLines, ['509123456']);
    assert.deepEqual(m.rightLines, ['Gabinete Teste']);
    assert.equal(m.altura, 8);
  });

  it('sem coluna direita devolve rightLines vazio', () => {
    const m = medirLinhaEscritorio(doc, ['Escritório', 'Gabinete Teste'], undefined, colW);
    assert.deepEqual(m.leftLines, ['Gabinete Teste']);
    assert.deepEqual(m.rightLines, []);
    assert.equal(m.altura, 8);
  });

  it('valor vazio não rebenta e devolve uma linha vazia', () => {
    const m = medirLinhaEscritorio(doc, ['NIF', ''], undefined, colW);
    assert.deepEqual(m.leftLines, ['']);
    assert.equal(m.altura, 8);
  });
});

describe('bloco Escritório em jsPDF real (multi-página, sem truncagem)', () => {
  it('todas as linhas da morada longa são escritas dentro da zona útil', () => {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const ph = doc.internal.pageSize.getHeight();
    const colW = 178 / 2 - 6;
    const moradaLonga =
      'Avenida da República, n.º 1234, Edifício Ateneu, Escritório 5.3, Piso 12, Bloco Nascente, ' +
      'Freguesia de Lordelo do Ouro e Massarelos, 4000-1230, Porto e Vila Nova de Gaia, Portugal';
    const rows: Array<{ left: [string, string]; right?: [string, string] }> = [
      { left: ['Escritório', 'Gabinete Teste'], right: ['NIF', '509123456'] },
      { left: ['Cédula / OCC', '12345 · OCC 1234'], right: ['Contabilista responsável', 'Ana Pereira'] },
      { left: ['Contacto', 'geral@teste.pt · 220 000 000'], right: ['Morada', moradaLonga] },
    ];

    // Espia o texto desenhado (página, y e conteúdo) sem alterar o desenho.
    const escritos: Array<{ pagina: number; y: number; texto: string }> = [];
    const textOriginal = doc.text.bind(doc);
    doc.text = ((texto: unknown, x: number, y: number, opts?: unknown) => {
      const t = Array.isArray(texto) ? texto.join(' ') : String(texto);
      const pagina = doc.getNumberOfPages();
      escritos.push({ pagina, y, texto: t });
      return (textOriginal as unknown as (...a: unknown[]) => unknown)(texto, x, y, opts);
    }) as typeof doc.text;

    const yFinal = desenharEmPaginas({
      itens: rows,
      y: 258, limite: ph - 16,
      altura: (par) => medirLinhaEscritorio(doc, par.left, par.right, colW).altura,
      novaPagina: () => { doc.addPage(); return 20; },
      desenhar: (par, i, yy) => {
        const m = medirLinhaEscritorio(doc, par.left, par.right, colW);
        if (i % 2 === 0) doc.rect(16, yy, 178, m.altura, 'F');
        doc.setFontSize(6.2); doc.text(par.left[0].toUpperCase(), 19, yy + 2.8);
        if (par.right) doc.text(par.right[0].toUpperCase(), 19 + 178 / 2, yy + 2.8);
        doc.setFontSize(7.4);
        m.leftLines.forEach((line, li) => doc.text(line, 19, yy + 6.1 + li * ALTURA_LINHA_ESCRITORIO));
        if (par.right) m.rightLines.forEach((line, li) => doc.text(line, 19 + 178 / 2, yy + 6.1 + li * ALTURA_LINHA_ESCRITORIO));
      },
    });

    assert.ok(doc.getNumberOfPages() >= 2, 'o bloco devia ter passado para uma 2.ª página');
    // Nenhuma linha desenhada entra na zona do rodapé (ph - 16 = 281 mm).
    for (const e of escritos) assert.ok(e.y <= ph - 16, `texto "${e.texto}" em y=${e.y} invade o rodapé`);
    // A última parte da morada longa tem de aparecer (não foi truncada na 1.ª linha).
    assert.ok(escritos.some((e) => e.texto.includes('Portugal')), 'faltam linhas da morada');
    assert.ok(escritos.some((e) => e.texto.includes('Massarelos')));
    // E nenhuma linha da morada pode ficar na página errada face ao cursor final.
    assert.ok(yFinal <= ph - 16);
  });
});
