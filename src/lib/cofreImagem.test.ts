import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validarFicheiroImagem, estimarGuardado, nomeFicheiroImagem,
  retirarImagemParaReciclagem, restaurarImagemDaReciclagem, purgarImagemDaReciclagem,
  contarImagensNaReciclagem,
  MAX_FICHEIRO_IMAGEM, MAX_IMAGEM_BYTES, MAX_TOTAL_IMAGENS_BYTES,
} from './cofreImagem';

describe('cofreImagem — validação', () => {
  it('aceita JPG/PNG/WebP dentro do limite', () => {
    assert.equal(validarFicheiroImagem({ type: 'image/jpeg', size: 2_000_000 }), null);
    assert.equal(validarFicheiroImagem({ type: 'image/png', size: 1000 }), null);
    assert.equal(validarFicheiroImagem({ type: 'image/webp', size: 1000 }), null);
  });

  it('recusa o que não é imagem', () => {
    assert.match(validarFicheiroImagem({ type: 'application/pdf', size: 1000 }) || '', /não é uma imagem/i);
    assert.match(validarFicheiroImagem(null) || '', /Escolhe uma imagem/i);
  });

  it('recusa SVG por segurança', () => {
    assert.match(validarFicheiroImagem({ type: 'image/svg+xml', size: 1000 }) || '', /SVG/i);
  });

  it('recusa ficheiros vazios e acima de 20 MB', () => {
    assert.match(validarFicheiroImagem({ type: 'image/jpeg', size: 0 }) || '', /vazia/i);
    assert.match(validarFicheiroImagem({ type: 'image/jpeg', size: MAX_FICHEIRO_IMAGEM + 1 }) || '', /demasiado grande/i);
  });
});

describe('cofreImagem — tamanho guardado', () => {
  it('base64 ocupa cerca de 4/3 dos bytes', () => {
    assert.equal(estimarGuardado(300_000), 400_000);
  });

  it('uma imagem no limite cabe num documento Firestore (1 MiB)', () => {
    // ciphertext base64 + metadados + restantes campos da entrada
    assert.ok(estimarGuardado(MAX_IMAGEM_BYTES) < 500_000);
    assert.ok(MAX_TOTAL_IMAGENS_BYTES <= 2_500_000);
  });
});

describe('cofreImagem — nome do ficheiro', () => {
  it('normaliza acentos, espaços e símbolos', () => {
    assert.equal(nomeFicheiroImagem('Mapa de Códigos — Banco!'), 'mapa-de-codigos-banco.jpg');
  });
  it('sem título usa um nome seguro', () => {
    assert.equal(nomeFicheiroImagem('   '), 'mapa-codigos.jpg');
  });
});

describe('cofreImagem — reciclagem', () => {
  const img = (id: string, bytes = 1000) => ({ id, bytes, mime: 'image/jpeg' });

  it('eliminar move a ativa para a reciclagem com data', () => {
    const r = retirarImagemParaReciclagem({ imagem: img('a'), imagemLixeira: [] }, 123);
    assert.equal(r.imagem, undefined);
    assert.equal(r.imagemLixeira?.length, 1);
    assert.equal(r.imagemLixeira?.[0].eliminadaEm, 123);
  });

  it('eliminar acumula sem perder as anteriores', () => {
    const r = retirarImagemParaReciclagem({ imagem: img('b'), imagemLixeira: [{ ...img('a'), eliminadaEm: 1 }] }, 2);
    assert.equal(r.imagemLixeira?.length, 2);
  });

  it('restaurar repõe a imagem e guarda a ativa que lá estava', () => {
    const r = restaurarImagemDaReciclagem(
      { imagem: img('nova'), imagemLixeira: [{ ...img('velha'), eliminadaEm: 5 }] }, 0, 9,
    );
    assert.equal((r.imagem as { id: string }).id, 'velha');
    assert.equal(r.imagemLixeira?.length, 1);
    assert.equal((r.imagemLixeira?.[0] as { id: string }).id, 'nova');
  });

  it('restaurar com índice inválido não mexe', () => {
    const e = { imagem: img('a'), imagemLixeira: [] as never[] };
    assert.deepEqual(restaurarImagemDaReciclagem(e, 3), e);
  });

  it('apagar definitivo remove só essa', () => {
    const r = purgarImagemDaReciclagem(
      { imagemLixeira: [{ ...img('a'), eliminadaEm: 1 }, { ...img('b'), eliminadaEm: 2 }] }, 0,
    );
    assert.equal(r.imagemLixeira?.length, 1);
    assert.equal((r.imagemLixeira?.[0] as { id: string }).id, 'b');
  });

  it('conta as imagens na reciclagem de várias entradas', () => {
    assert.equal(contarImagensNaReciclagem([
      { imagemLixeira: [img('a')] }, { imagem: img('b') }, { imagemLixeira: [img('c'), img('d')] },
    ]), 3);
  });
});
