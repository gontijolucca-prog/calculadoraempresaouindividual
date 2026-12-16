import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Invariante de persistência dos simuladores.
 *
 * O efeito que grava os simuladores na empresa lista 11 chaves. Se uma delas
 * não for reposta ao trocar de cliente, os valores do cliente anterior ficam
 * no ecrã e são gravados no cliente novo (foi o caso da Aquisição).
 *
 * Este teste lê o App.tsx e compara as três listas — não depende de browser.
 */
const fonte = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');

function bloco(inicio: string, fim: string): string {
  const i = fonte.indexOf(inicio);
  assert.ok(i >= 0, `não encontrei "${inicio}"`);
  const j = fonte.indexOf(fim, i);
  assert.ok(j > i, `não encontrei o fim de "${inicio}"`);
  return fonte.slice(i, j);
}

const payload = bloco('const simsPayload = {', '};');
const chaves = [...payload.matchAll(/(\w+):\s*\w+State/g)].map(m => m[1]);

const load = bloco('function loadEmpresaIntoState(', '\n  };');
const seed = bloco('const seedFreshFromProfile = (', '\n  };');

const SETTER: Record<string, string> = {
  tax: 'setTaxState',
  vehicle: 'setVehicleState',
  ticket: 'setTicketState',
  selfss: 'setSSState',
  diagnostico: 'setDiagnosticoState',
  imoveis: 'setImoveisState',
  imt: 'setImtState',
  salario: 'setSalarioState',
  irs: 'setIrsState',
  aquisicao: 'setAquisicaoState',
  custos: 'setCustosState',
};

describe('simuladores — persistência por cliente', () => {
  it('o efeito de gravação cobre os 11 simuladores (inclui Custos)', () => {
    assert.deepEqual(chaves.sort(), Object.keys(SETTER).sort());
  });

  it('trocar de empresa repõe todos os simuladores gravados', () => {
    for (const k of chaves) {
      assert.ok(load.includes(`sims.${k}`), `loadEmpresaIntoState não repõe "${k}"`);
    }
  });

  it('cliente novo não herda nenhum simulador do anterior', () => {
    for (const [k, setter] of Object.entries(SETTER)) {
      assert.ok(chaves.includes(k), `"${k}" não está no payload`);
      assert.ok(seed.includes(`${setter}(`), `seedFreshFromProfile não repõe "${k}" (${setter})`);
    }
  });

  it('a aquisição é reposta com os defaults (semeada da ficha), não com o estado anterior', () => {
    assert.ok(/setAquisicaoState\(\{\s*\.\.\.defaultAquisicaoState/.test(load));
    assert.ok(/setAquisicaoState\(\{\s*\.\.\.defaultAquisicaoState,\s*\.\.\.seedAquisicaoFromProfile/.test(seed));
  });
});
