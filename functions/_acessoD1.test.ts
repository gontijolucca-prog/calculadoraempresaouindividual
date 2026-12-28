/**
 * Matriz de autorização D1 (_acessoD1.ts) — espelho de firestore.rules.
 * Inclui testes negativos obrigatórios: shared, não-membro, estagiária/cofre,
 * cargo custom com gerir-equipa (sem escalada), lixeira/restauro/purga,
 * validações de tamanho e criação/alteração de gabinetes.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  carregarGabinete, metaLegadoDono, gabIsUser, papelDoMembro, permissoesDoCargo, temPermissao,
  podeVerCofre, podeEditarCol, podeApagarCol, podeLixeira, isColRestrita, isColLixeira,
  isLixeiraChange, isValidGabineteDoc, podeLer, podeEscrever, podeApagar,
  resolverAcessoContabilidade, podeVerContabilidade, podeEditarContabilidade, podeRestaurarContabilidade,
  podeCriarGabinete, podeAtualizarEquipa, podeRemoverMembro, colApiValida, idDocValido,
  COLECOES_API, ID_DOC_RE, GAB_ID_RE,
} from './_acessoD1';
import type { GabineteMeta } from './_acessoD1';
import { FakeD1 } from './_d1Fake';
import { CHARS_DOC_COFRE, CHARS_DOC_PADRAO } from './_d1';

const GID = 'gab_abc12345';

function metaBase(): GabineteMeta {
  return {
    id: GID,
    nome: 'Gabinete Teste',
    nif: '500000000',
    ownerUid: 'u_dono',
    ownerEmail: 'dono@exemplo.invalid',
    createdAt: 1,
    updatedAt: 2,
    memberUids: ['u_dono', 'u_admin', 'u_contab', 'u_estag', 'u_cofre', 'u_leitura', 'u_apagar', 'u_restaurar', 'u_equipa', 'u_legado'],
    members: {
      u_dono: { role: 'admin', addedAt: 1, email: '' },
      u_admin: { role: 'admin', addedAt: 1, email: '' },
      u_contab: { role: 'contabilista', addedAt: 1, email: '' },
      u_estag: { role: 'estagiaria', addedAt: 1, email: '' },
      u_cofre: { role: 'custom:cofre', addedAt: 1, email: '' },
      u_leitura: { role: 'custom:leit', addedAt: 1, email: '' },
      u_apagar: { role: 'custom:apag', addedAt: 1, email: '' },
      u_restaurar: { role: 'custom:rest', addedAt: 1, email: '' },
      u_equipa: { role: 'custom:equipa', addedAt: 1, email: '' },
    },
    customRoles: {
      'custom:cofre': { nome: 'Cofre', permissoes: ['ver-cofre', 'editar-cofre'] },
      'custom:leit': { nome: 'Leitura contab', permissoes: ['ver-contabilidade'] },
      'custom:apag': { nome: 'Apagar', permissoes: ['apagar'] },
      'custom:rest': { nome: 'Restaurar', permissoes: ['restaurar'] },
      'custom:equipa': { nome: 'Gestor equipa', permissoes: ['gerir-equipa', 'editar-operacional'] },
    },
    extra: {},
  };
}

describe('_acessoD1 — papéis e permissões', () => {
  const meta = metaBase();

  it('dono e id legado são admin; membro em memberUids sem entrada é contabilista', () => {
    assert.equal(papelDoMembro(meta, 'u_dono'), 'admin');
    const legado = metaLegadoDono('u_solo', 'u_solo');
    assert.equal(papelDoMembro(legado, 'u_solo'), 'admin');
    assert.equal(gabIsUser(legado, 'u_solo'), true);
    assert.equal(papelDoMembro(meta, 'u_legado'), 'contabilista');
    assert.equal(papelDoMembro(meta, 'u_contab'), 'contabilista');
    assert.equal(papelDoMembro(meta, 'u_estag'), 'estagiaria');
    assert.equal(papelDoMembro(meta, 'u_equipa'), 'custom:equipa');
  });

  it('não-membro, uid vazio e shared são sempre negados', () => {
    assert.equal(papelDoMembro(meta, 'u_intruso'), null);
    assert.equal(papelDoMembro(meta, ''), null);
    assert.equal(gabIsUser(meta, 'u_intruso'), false);
    const shared = { ...meta, id: 'shared' };
    assert.equal(gabIsUser(shared, 'u_dono'), false);
    assert.equal(papelDoMembro(shared, 'u_dono'), null);
    for (const col of COLECOES_API) {
      assert.equal(podeLer(shared, 'u_dono', col), false, `shared/${col} nunca é legível`);
      assert.equal(podeEscrever(shared, 'u_dono', col, null, { titulo: 'x' }), false);
      assert.equal(podeApagar(shared, 'u_dono', col), false);
    }
  });

  it('colunas: whitelist e contabilidade fora do endpoint genérico', () => {
    assert.equal(colApiValida('clientes'), true);
    assert.equal(colApiValida('meta'), true);
    assert.equal(colApiValida('contabilidade'), false);
    assert.equal(colApiValida('assuntosGeral'), false); // legado não exposto
    assert.equal(colApiValida('employee_credentials'), false);
    assert.equal(colApiValida('outra'), false);
    assert.equal(podeLer(meta, 'u_dono', 'contabilidade'), false);
    assert.equal(podeEscrever(meta, 'u_dono', 'contabilidade', null, { x: 1 }), false);
    assert.equal(podeApagar(meta, 'u_dono', 'contabilidade'), false);
    assert.equal(podeLer(meta, 'u_dono', 'naoexiste'), false);
    assert.equal(podeLer(meta, 'u_dono', 'clientes'), true);
    assert.equal(podeLer(meta, 'u_intruso', 'clientes'), false);
    assert.equal(idDocValido('abc_123-X'), true);
    assert.equal(idDocValido('a b'), false);
    assert.equal(idDocValido('../x'), false);
    assert.equal(idDocValido('x'.repeat(129)), false);
    assert.equal(idDocValido(''), false);
    assert.equal(ID_DOC_RE.test('x'.repeat(128)), true);
  });

  it('cofre: só ver-cofre/admin/contabilista lê; estagiária nem por API', () => {
    assert.equal(podeVerCofre(meta, 'u_dono'), true);
    assert.equal(podeVerCofre(meta, 'u_admin'), true);
    assert.equal(podeVerCofre(meta, 'u_contab'), true);
    assert.equal(podeVerCofre(meta, 'u_cofre'), true);
    assert.equal(podeVerCofre(meta, 'u_estag'), false);
    assert.equal(podeVerCofre(meta, 'u_leitura'), false);
    assert.equal(podeVerCofre(meta, 'u_intruso'), false);
    assert.equal(podeLer(meta, 'u_estag', 'cofre'), false);
    assert.equal(podeLer(meta, 'u_cofre', 'cofre'), true);
    assert.equal(podeLer(meta, 'u_leitura', 'cofre'), false);
    // estagiária lê as restantes; custom só-ver-contabilidade também não vê cofre
    assert.equal(podeLer(meta, 'u_estag', 'tarefas'), true);
    assert.equal(podeLer(meta, 'u_leitura', 'tarefas'), true);
  });

  it('colunas restritas (clientes/obrigações/cofre): estagiária não cria nem edita', () => {
    for (const col of ['cofre', 'clientes', 'obrigacoes']) {
      assert.equal(isColRestrita(col), true);
      assert.equal(podeEscrever(meta, 'u_estag', col, null, { titulo: 'x' }), false, `estagiária não cria ${col}`);
      assert.equal(podeEscrever(meta, 'u_estag', col, { titulo: 'a' }, { titulo: 'b' }), false, `estagiária não edita ${col}`);
      assert.equal(podeEscrever(meta, 'u_contab', col, null, { titulo: 'x' }), true);
      assert.equal(podeEscrever(meta, 'u_admin', col, null, { titulo: 'x' }), true);
    }
    // custom cofre: edita cofre (tem editar-cofre), não clientes
    assert.equal(podeEditarCol(meta, 'u_cofre', 'cofre'), true);
    assert.equal(podeEscrever(meta, 'u_cofre', 'cofre', null, { titulo: 'x' }), true);
    assert.equal(podeEscrever(meta, 'u_cofre', 'clientes', null, { titulo: 'x' }), false);
    // estagiária cria/edita colunas não restritas
    assert.equal(podeEscrever(meta, 'u_estag', 'tarefas', null, { titulo: 'x' }), true);
    assert.equal(podeEscrever(meta, 'u_estag', 'tarefas', { titulo: 'a' }, { titulo: 'b' }), true);
    assert.equal(podeEscrever(meta, 'u_estag', 'actas', null, { titulo: 'x' }), true);
  });

  it('lixeira: soft-delete/restauro exige admin/contabilista/restaurar/apagar', () => {
    const antes = { titulo: 'a', deletedAt: 0 };
    const apagado = { titulo: 'a', deletedAt: 1700000000000 };
    assert.equal(isColLixeira('tarefas'), true);
    assert.equal(isColLixeira('cofre'), false);
    assert.equal(isLixeiraChange(antes, apagado), true);
    assert.equal(isLixeiraChange(apagado, { titulo: 'a', deletedAt: 0 }), true);
    assert.equal(isLixeiraChange(apagado, { titulo: 'a' }), true);
    assert.equal(isLixeiraChange(antes, { titulo: 'b', deletedAt: 0 }), false);
    // estagiária não apaga nem restaura na lixeira
    assert.equal(podeEscrever(meta, 'u_estag', 'tarefas', antes, apagado), false);
    assert.equal(podeEscrever(meta, 'u_estag', 'tarefas', apagado, { titulo: 'a', deletedAt: 0 }), false);
    // edição normal continua permitida
    assert.equal(podeEscrever(meta, 'u_estag', 'tarefas', antes, { titulo: 'b', deletedAt: 0 }), true);
    // contabilista/admin e custom com restaurar/apagar podem
    assert.equal(podeEscrever(meta, 'u_contab', 'tarefas', antes, apagado), true);
    assert.equal(podeEscrever(meta, 'u_restaurar', 'tarefas', apagado, { titulo: 'a', deletedAt: 0 }), true);
    assert.equal(podeEscrever(meta, 'u_apagar', 'tarefas', antes, apagado), true);
    assert.equal(podeEscrever(meta, 'u_leitura', 'tarefas', antes, apagado), false);
    assert.equal(podeLixeira(meta, 'u_estag'), false);
    assert.equal(podeLixeira(meta, 'u_restaurar'), true);
  });

  it('apagar/purga: lixeira só admin/purgar; restantes admin/contab/apagar/purgar', () => {
    // colunas de lixeira: purga definitiva só admin ou purgar
    assert.equal(podeApagar(meta, 'u_dono', 'tarefas'), true);
    assert.equal(podeApagar(meta, 'u_admin', 'clientes'), true);
    assert.equal(podeApagar(meta, 'u_contab', 'clientes'), false);
    assert.equal(podeApagar(meta, 'u_apagar', 'tarefas'), false); // apagar não dá purga
    assert.equal(podeApagar(meta, 'u_restaurar', 'tarefas'), false);
    assert.equal(podeApagar(meta, 'u_estag', 'tarefas'), false);
    // colunas sem lixeira: admin/contab ou apagar/purgar
    assert.equal(podeApagar(meta, 'u_contab', 'actas'), true);
    assert.equal(podeApagar(meta, 'u_apagar', 'actas'), true);
    assert.equal(podeApagar(meta, 'u_restaurar', 'actas'), false);
    assert.equal(podeApagar(meta, 'u_estag', 'actas'), false);
    assert.equal(podeApagar(meta, 'u_equipa', 'actas'), false);
    // cofre: exige poder ver o cofre
    assert.equal(podeApagar(meta, 'u_cofre', 'cofre'), true);
    assert.equal(podeApagar(meta, 'u_leitura', 'cofre'), false);
    assert.equal(podeApagar(meta, 'u_apagar', 'cofre'), false); // não vê cofre → não apaga
    assert.equal(podeApagar(meta, 'u_estag', 'cofre'), false);
    assert.equal(podeApagarCol(meta, 'u_dono', 'cofre'), true);
  });

  it('validações de conteúdo (isValidGabineteDoc) e tamanhos', () => {
    assert.equal(isValidGabineteDoc({ titulo: 'ok', _updatedAt: 123 }, 'tarefas'), true);
    assert.equal(isValidGabineteDoc(null, 'tarefas'), false);
    assert.equal(isValidGabineteDoc([], 'tarefas'), false);
    assert.equal(isValidGabineteDoc({ _updatedAt: '2026-01-01' }, 'tarefas'), false);
    assert.equal(isValidGabineteDoc({ titulo: 'x'.repeat(300) }, 'tarefas'), false);
    assert.equal(isValidGabineteDoc({ titulo: 'x'.repeat(299) }, 'tarefas'), true);
    assert.equal(isValidGabineteDoc({ nome: 'x'.repeat(200) }, 'clientes'), false);
    assert.equal(isValidGabineteDoc({ segredo: 'x'.repeat(500) }, 'cofre'), false);
    assert.equal(isValidGabineteDoc({ cipher: 'x'.repeat(800) }, 'cofre'), false);
    assert.equal(isValidGabineteDoc({ cipher: { iv: 'a', ciphertext: 'b' } }, 'cofre'), true);
    assert.equal(isValidGabineteDoc({ cipher: 123 }, 'cofre'), false);
    assert.equal(isValidGabineteDoc({ username: 'x'.repeat(300) }, 'cofre'), false);
    assert.equal(isValidGabineteDoc({ url: 'x'.repeat(500) }, 'documentos'), false);
    const muitasChaves: Record<string, unknown> = {};
    for (let i = 0; i < 200; i++) muitasChaves[`k${i}`] = 1;
    assert.equal(isValidGabineteDoc(muitasChaves, 'tarefas'), false);
    const quase = Object.fromEntries(Array.from({ length: 199 }, (_, i) => [`k${i}`, 1]));
    assert.equal(isValidGabineteDoc(quase, 'tarefas'), true);
  });

  it('limites de tamanho: cofre ≤ 950k, restantes ≤ 900k', () => {
    // payload quase no limite (JSON.stringify acresce ~12 chars de chaves)
    const grandePadrao = { blob: 'x'.repeat(CHARS_DOC_PADRAO - 20) };
    assert.ok(JSON.stringify(grandePadrao).length <= CHARS_DOC_PADRAO);
    assert.equal(isValidGabineteDoc(grandePadrao, 'tarefas'), true);
    const grandeCofre = { blob: 'x'.repeat(CHARS_DOC_COFRE - 20) };
    assert.equal(isValidGabineteDoc(grandeCofre, 'cofre'), true);
    const excedidoPadrao = { blob: 'x'.repeat(CHARS_DOC_PADRAO) };
    assert.equal(isValidGabineteDoc(excedidoPadrao, 'tarefas'), false);
    assert.equal(isValidGabineteDoc({ blob: 'x'.repeat(CHARS_DOC_COFRE) }, 'cofre'), false);
    // estagiária não consegue abusar de cofre de qualquer forma; admin também não acima do limite
    assert.equal(podeEscrever(meta, 'u_dono', 'tarefas', null, excedidoPadrao), false);
    assert.equal(podeEscrever(meta, 'u_dono', 'cofre', null, { blob: 'x'.repeat(CHARS_DOC_PADRAO + 1000) }), true); // <=950k
  });

  it('custom com gerir-equipa não altera membros/cargos nem se promove a admin', () => {
    // tem a permissão gerir-equipa...
    assert.equal(temPermissao(meta, 'u_equipa', 'gerir-equipa'), true);
    assert.equal(temPermissao(meta, 'u_dono', 'gerir-equipa'), true);
    assert.equal(temPermissao(meta, 'u_contab', 'gerir-equipa'), false);
    assert.equal(temPermissao(meta, 'u_estag', 'gerir-equipa'), false);
    // ...mas não pode alterar members nem customRoles
    const antes = { ownerUid: 'u_dono', members: { a: { role: 'estagiaria' } }, customRoles: { r1: { permissoes: [] } } };
    const membrosMudados = { ownerUid: 'u_dono', members: { a: { role: 'admin' } }, customRoles: antes.customRoles };
    const cargosMudados = { ownerUid: 'u_dono', members: antes.members, customRoles: { r1: { permissoes: ['gerir-equipa'] } } };
    assert.equal(podeAtualizarEquipa(meta, 'u_equipa', antes, membrosMudados), false);
    assert.equal(podeAtualizarEquipa(meta, 'u_equipa', antes, cargosMudados), false);
    assert.equal(podeAtualizarEquipa(meta, 'u_equipa', antes, antes), true); // sem mudar equipa pode
    // admin/dono podem
    assert.equal(podeAtualizarEquipa(meta, 'u_admin', antes, membrosMudados), true);
    assert.equal(podeAtualizarEquipa(meta, 'u_admin', antes, cargosMudados), true);
    // não pode mudar ownerUid (nem admin)
    assert.equal(podeAtualizarEquipa(meta, 'u_admin', antes, { ...antes, ownerUid: 'u_admin' }), false);
    assert.equal(podeAtualizarEquipa(meta, 'u_dono', antes, { ...antes, ownerUid: 'u_admin' }), true);
    // contabilista/estagiária não alteram
    assert.equal(podeAtualizarEquipa(meta, 'u_contab', antes, antes), false);
    assert.equal(podeAtualizarEquipa(meta, 'u_estag', antes, antes), false);
  });

  it('criar gabinete: regras de id, dono e conta técnica', () => {
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'u1', ownerUid: 'u1' }), true);
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'gab_abcd1234', ownerUid: 'u1' }), true);
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'gab_curto', ownerUid: 'u1' }), false);
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'gab_MAIUSC123', ownerUid: 'u1' }), false);
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'shared', ownerUid: 'u1' }), false);
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'u2', ownerUid: 'u1' }), false); // id de outra pessoa
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'gab_abcd1234', ownerUid: 'u2' }), false); // owner tem de ser o uid
    assert.equal(podeCriarGabinete({ uid: 'u1', gid: 'gab_abcd1234', ownerUid: 'u1', employeeOnly: true }), false);
    assert.equal(podeCriarGabinete({ uid: '', gid: 'gab_abcd1234', ownerUid: '' }), false);
    assert.equal(GAB_ID_RE.test('gab_12345678'), true);
    assert.equal(GAB_ID_RE.test('gab_1234567'), false);
  });

  it('remover membro: nunca o dono; só admin/gerir-equipa; admin não remove outro admin', () => {
    assert.equal(podeRemoverMembro(meta, 'u_admin', 'u_dono'), false);
    assert.equal(podeRemoverMembro(meta, 'u_dono', 'u_estag'), true);
    assert.equal(podeRemoverMembro(meta, 'u_admin', 'u_estag'), true);
    assert.equal(podeRemoverMembro(meta, 'u_equipa', 'u_estag'), true);
    assert.equal(podeRemoverMembro(meta, 'u_contab', 'u_estag'), false);
    assert.equal(podeRemoverMembro(meta, 'u_estag', 'u_contab'), false);
    assert.equal(podeRemoverMembro(meta, 'u_admin', 'u_admin'), false); // admin não remove admin (só o dono)
    assert.equal(podeRemoverMembro(meta, 'u_dono', 'u_admin'), true);
    assert.equal(podeRemoverMembro(meta, 'u_intruso', 'u_estag'), false);
  });
});

describe('_acessoD1 — contabilidade', () => {
  const meta = metaBase();
  it('admin/contabilista veem e editam; estagiária nunca', () => {
    for (const uid of ['u_dono', 'u_admin', 'u_contab']) {
      assert.equal(podeVerContabilidade(meta, uid), true, `${uid} vê`);
      assert.equal(podeEditarContabilidade(meta, uid), true, `${uid} edita`);
    }
    assert.equal(podeVerContabilidade(meta, 'u_estag'), false);
    assert.equal(podeEditarContabilidade(meta, 'u_estag'), false);
    assert.equal(podeVerContabilidade(meta, 'u_intruso'), false);
    assert.equal(podeEditarContabilidade(meta, 'u_intruso'), false);
  });

  it('custom só-leitura vê mas não edita nem restaura', () => {
    const a = resolverAcessoContabilidade(meta, 'u_leitura');
    assert.deepEqual(a, { membro: true, role: 'custom:leit', ver: true, editar: false, restaurar: false });
    assert.equal(podeRestaurarContabilidade(meta, 'u_leitura'), false);
  });

  it('restaurar só admin ou gerir-gabinete; contabilista não restaura', () => {
    assert.equal(podeRestaurarContabilidade(meta, 'u_dono'), true);
    assert.equal(podeRestaurarContabilidade(meta, 'u_admin'), true);
    assert.equal(podeRestaurarContabilidade(meta, 'u_contab'), false);
    assert.equal(podeRestaurarContabilidade(meta, 'u_estag'), false);
    const metaG = { ...meta, customRoles: { ...meta.customRoles, 'custom:gg': { nome: 'GG', permissoes: ['gerir-gabinete', 'editar-contabilidade'] } }, memberUids: [...meta.memberUids, 'u_gg'], members: { ...meta.members, u_gg: { role: 'custom:gg', addedAt: 1, email: '' } } };
    assert.equal(podeRestaurarContabilidade(metaG, 'u_gg'), true);
    assert.equal(podeEditarContabilidade(metaG, 'u_gg'), true);
  });

  it('permissoesDoCargo base e custom (com e sem prefixo custom:)', () => {
    assert.deepEqual(permissoesDoCargo(meta, 'estagiaria'), ['editar-operacional']);
    assert.ok(permissoesDoCargo(meta, 'admin').includes('purgar'));
    assert.ok(!permissoesDoCargo(meta, 'contabilista').includes('purgar'));
    assert.deepEqual(permissoesDoCargo(meta, 'custom:cofre'), ['ver-cofre', 'editar-cofre']);
    assert.deepEqual(permissoesDoCargo(meta, 'cofre'), []); // sem prefixo custom: não é cargo personalizado
    assert.deepEqual(permissoesDoCargo(meta, 'custom:inexistente'), []);
    assert.deepEqual(permissoesDoCargo(meta, null), []);
  });
});

describe('_acessoD1 — carregarGabinete (D1 real/fake)', () => {
  it('monta GabineteMeta a partir de gabinetes + gab_membros + gab_custom_roles', async () => {
    const db = new FakeD1();
    db.semearGabinete(metaBase());
    const meta = await carregarGabinete(db, GID);
    assert.ok(meta);
    assert.equal(meta.id, GID);
    assert.equal(meta.ownerUid, 'u_dono');
    assert.equal(meta.nome, 'Gabinete Teste');
    assert.equal(meta.nif, '500000000');
    assert.deepEqual(meta.memberUids.sort(), metaBase().memberUids.slice().sort());
    assert.equal(meta.members.u_estag.role, 'estagiaria');
    assert.equal(meta.members.u_legado.role, 'contabilista');
    assert.deepEqual(meta.customRoles['custom:cofre'].permissoes, ['ver-cofre', 'editar-cofre']);
    assert.deepEqual(meta.extra, {});
    assert.equal(papelDoMembro(meta, 'u_estag'), 'estagiaria');
    assert.equal(podeLer(meta, 'u_estag', 'cofre'), false);
  });

  it('devolve null para gabinete inexistente, shared ou id inválido', async () => {
    const db = new FakeD1();
    db.semearGabinete(metaBase());
    assert.equal(await carregarGabinete(db, 'gab_naoexiste1'), null);
    assert.equal(await carregarGabinete(db, 'shared'), null);
    assert.equal(await carregarGabinete(db, 'id com espaço'), null);
    assert.equal(await carregarGabinete(db, ''), null);
  });
});
