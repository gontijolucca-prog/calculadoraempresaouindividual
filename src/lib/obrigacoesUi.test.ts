import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { alternarId, fantasmasSemSenha, gruposFantasmaSemSenha, filtrarLinhasObrigacao, visiveisOuTodas } from './obrigacoesUi';

const linhas = [
  { id: 'saft', label: 'Envio SAFT' },
  { id: 'iva', label: 'IVA' },
  { id: 'ies', label: 'IES' },
];

describe('obrigacoesUi — filtro das linhas do quadro', () => {
  it('a obrigação escolhida manda, mesmo com "todas" ligado', () => {
    assert.deepEqual(
      filtrarLinhasObrigacao(linhas, { filtroObrigacao: 'iva', todas: true, visiveis: null }).map(l => l.id),
      ['iva'],
    );
  });

  it('sem escolha e com "todas" devolve tudo', () => {
    assert.equal(filtrarLinhasObrigacao(linhas, { todas: true }).length, 3);
  });

  it('sem "todas" respeita as visíveis persistidas', () => {
    assert.deepEqual(
      filtrarLinhasObrigacao(linhas, { todas: false, visiveis: ['iva', 'ies'] }).map(l => l.id),
      ['iva', 'ies'],
    );
  });

  it('lista de visíveis vazia explícita esconde tudo (zero obrigações)', () => {
    assert.equal(filtrarLinhasObrigacao(linhas, { todas: false, visiveis: [] }).length, 0);
  });

  it('uma escolha que não existe devolve vazio (sem inventar)', () => {
    assert.deepEqual(filtrarLinhasObrigacao(linhas, { filtroObrigacao: 'nao-existe' }), []);
  });

  it('não altera o array original', () => {
    const copia = [...linhas];
    filtrarLinhasObrigacao(linhas, { filtroObrigacao: 'iva' });
    assert.deepEqual(linhas, copia);
  });
});

describe('obrigacoesUi — ativar/desativar', () => {
  it('liga e desliga', () => {
    assert.deepEqual(alternarId(['a'], 'b'), ['a', 'b']);
    assert.deepEqual(alternarId(['a', 'b'], 'a'), ['b']);
  });

  it('é reversível (ligar duas vezes volta ao início)', () => {
    assert.deepEqual(alternarId(alternarId(['a'], 'b'), 'b'), ['a']);
  });
});

describe('obrigacoesUi — fantasmas sem password', () => {
  const grupos = [
    { apagar: [{ id: 'g1' }, { id: 'g2' }] },
    { apagar: [{ id: 'g3' }] },
  ];

  it('só devolve as cópias sem acesso guardado', () => {
    assert.deepEqual(fantasmasSemSenha(grupos, ['g2']).map(c => c.id), ['g1', 'g3']);
  });

  it('sem passwords em lado nenhum devolve todas as cópias', () => {
    assert.equal(fantasmasSemSenha(grupos, []).length, 3);
  });

  it('ignora ids vazios na lista de senhas', () => {
    assert.equal(fantasmasSemSenha(grupos, [undefined, '']).length, 3);
  });
});

describe('obrigacoesUi — visíveis ou todas', () => {
  it('usa a lista persistida quando existe', () => {
    assert.deepEqual(visiveisOuTodas(['a'], ['a', 'b']), ['a']);
  });
  it('cai para todas quando não há lista', () => {
    assert.deepEqual(visiveisOuTodas(null, ['a', 'b']), ['a', 'b']);
    assert.deepEqual(visiveisOuTodas([], ['a', 'b']), []);
  });
});

describe('obrigacoesUi — grupos de fantasmas para fundir', () => {
  const g = (nif: string, manter: string, apagar: string[]) => ({
    nif,
    manter: { id: manter },
    apagar: apagar.map(id => ({ id })),
  });

  it('mantém o grupo e a ficha que fica, só com cópias sem senha', () => {
    const grupos = [g('501', 'kept', ['a', 'b'])];
    const r = gruposFantasmaSemSenha(grupos, ['b']);
    assert.equal(r.length, 1);
    assert.equal(r[0].manter.id, 'kept');
    assert.deepEqual(r[0].apagar.map(x => x.id), ['a']);
  });

  it('descarta grupos em que todas as cópias têm senha', () => {
    assert.deepEqual(gruposFantasmaSemSenha([g('501', 'k', ['a'])], ['a']), []);
  });

  it('fantasmasSemSenha continua a devolver a lista plana', () => {
    assert.deepEqual(fantasmasSemSenha([g('501', 'k', ['a', 'b'])], ['b']).map(x => x.id), ['a']);
  });
});
