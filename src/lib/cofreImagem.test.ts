import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validarFicheiroImagem, estimarGuardado, nomeFicheiroImagem,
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
