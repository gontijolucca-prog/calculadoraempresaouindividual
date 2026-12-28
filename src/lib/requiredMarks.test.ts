import test from 'node:test';
import assert from 'node:assert/strict';
import { destinoDaMarca, type VizinhoRotulo } from './requiredMarks';

// Regressão (QA visual): no login (AuthView) o <label> envolve o input e o
// requiredMarks.ts fazia label.appendChild(span), deixando o asterisco depois
// da caixa do input (y=390 com inputBottom=389) em vez de junto ao rótulo.

const rotulo = (temTexto = true): VizinhoRotulo => ({ tipo: 'elemento', contemCampo: false, temTexto });
const caixa = (temTexto = false): VizinhoRotulo => ({ tipo: 'elemento', contemCampo: true, temTexto });
const texto = (temTexto = true): VizinhoRotulo => ({ tipo: 'texto', contemCampo: false, temTexto });

test('rótulo externo (for=) ou irmão: asterisco continua no fim do label', () => {
  assert.deepEqual(destinoDaMarca(false, [rotulo()]), { onde: 'fim' });
  assert.deepEqual(destinoDaMarca(false, []), { onde: 'fim' });
});

test('AuthView: <label><span>Email</span><div><input/></div></label> → asterisco dentro do span do rótulo', () => {
  assert.deepEqual(destinoDaMarca(true, [rotulo(), caixa()]), { onde: 'elemento', indice: 0 });
});

test('label envolvente com ícone sem texto antes do rótulo: salta o ícone', () => {
  assert.deepEqual(destinoDaMarca(true, [rotulo(false), rotulo(), caixa()]), { onde: 'elemento', indice: 1 });
});

test('label envolvente com texto solto antes da caixa: asterisco logo depois do texto', () => {
  assert.deepEqual(destinoDaMarca(true, [texto(), caixa()]), { onde: 'depoisDoTexto', indice: 0 });
});

test('label envolvente <label><input/> Texto</label>: asterisco no fim, junto ao texto', () => {
  assert.deepEqual(destinoDaMarca(true, [caixa(), texto()]), { onde: 'depoisDoTexto', indice: 1 });
});

test('espaços em branco não contam como texto do rótulo', () => {
  assert.deepEqual(destinoDaMarca(true, [texto(false), rotulo(), caixa()]), { onde: 'elemento', indice: 1 });
});

test('elemento que envolve o campo nunca recebe o asterisco (mesmo com texto lá dentro)', () => {
  assert.deepEqual(destinoDaMarca(true, [caixa(true)]), { onde: 'fim' });
  assert.deepEqual(destinoDaMarca(true, [texto(false), caixa(true)]), { onde: 'fim' });
});

test('label envolvente sem texto próprio: fallback no fim (não perde o asterisco)', () => {
  assert.deepEqual(destinoDaMarca(true, [caixa()]), { onde: 'fim' });
  assert.deepEqual(destinoDaMarca(true, []), { onde: 'fim' });
});
