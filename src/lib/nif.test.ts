import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { nifDigitos, nifValidoPT, nifIdentificavel } from './nif';

describe('NIF — dígitos', () => {
  it('remove espaços e pontuação', () => {
    assert.equal(nifDigitos('518 123 456'), '518123456');
    assert.equal(nifDigitos('NIF: 518123456.'), '518123456');
    assert.equal(nifDigitos(null), '');
  });
});

describe('NIF — validação', () => {
  it('aceita NIF real com checksum válido', () => {
    assert.equal(nifValidoPT('518123456'), true);
  });

  it('rejeita checksum errado', () => {
    assert.equal(nifValidoPT('518123457'), false);
  });

  it('rejeita menos de 9 dígitos e primeiro dígito 0', () => {
    assert.equal(nifValidoPT('51812345'), false);
    assert.equal(nifValidoPT('018123456'), false);
  });

  it('rejeita tudo a zeros', () => {
    assert.equal(nifValidoPT('000000000'), false);
  });
});

describe('NIF — identificação para fundir duplicados', () => {
  it('aceita um NIF real', () => {
    assert.equal(nifIdentificavel('518123456'), true);
  });

  it('recusa o NIF de teste 123456789 (passa o checksum mas não é real)', () => {
    assert.equal(nifValidoPT('123456789'), true); // checksum por coincidência
    assert.equal(nifIdentificavel('123456789'), false);
  });

  it('recusa dígitos repetidos (000000000, 999999999)', () => {
    assert.equal(nifIdentificavel('000000000'), false);
    assert.equal(nifIdentificavel('999999999'), false);
  });

  it('recusa o NIF de consumidor final do SAF-T (999999990)', () => {
    assert.equal(nifIdentificavel('999999990'), false);
  });

  it('recusa NIF inválido', () => {
    assert.equal(nifIdentificavel('518123457'), false);
    assert.equal(nifIdentificavel(''), false);
  });
});
