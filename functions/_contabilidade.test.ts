import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ContabError,
  resolverAcessoContabilidade,
  validarConfigInput,
  validarContaInput,
  validarLancamentoInput,
  validarSaldosAberturaInput,
} from './_contabilidade';
import {
  gravarAcaoD1,
  lerContabilidadeD1,
  carregarEstadoRemotoD1,
} from './_contabD1';
import { FakeD1 } from './_d1Fake';
import {
  atualizarConfiguracao,
  criarContabilidadeInicial,
  definirSaldosAbertura,
  fecharPeriodo,
  publicarLancamento,
} from '../src/lib/contabilidade/motor';
import { exportarBackupJson, validarBackupJson } from '../src/lib/contabilidade/backup';

const metaBase = {
  id: 'gab_1',
  ownerUid: 'u_owner',
  memberUids: ['u_owner', 'u_cont', 'u_est', 'u_legado', 'u_custom'],
  members: {
    u_owner: { role: 'admin' },
    u_cont: { role: 'contabilista' },
    u_est: { role: 'estagiaria' },
    u_custom: { role: 'custom:contab' },
  },
  customRoles: {
    'custom:contab': { nome: 'Contab. externa', permissoes: ['ver-contabilidade'] },
    'custom:edita': { nome: 'Contab. editor', permissoes: ['editar-contabilidade'] },
  },
};

const configValida = {
  exercicio: {
    ano: 2026, inicio: '2026-01-01', fim: '2026-12-31',
    companyId: '509123456', nif: '509123456', nome: 'Empresa Teste, Lda',
    enderecoDetalhe: 'Rua 1', localidade: 'Lisboa', codigoPostal: '1000-001',
  },
  taxonomia: 'S',
  configSaft: {
    productCompanyTaxID: '509123456',
    productID: 'Estudo360/Teste',
    productVersion: '1.0.0',
    softwareCertificateNumber: 0,
  },
};

describe('contabilidade (servidor) — permissões por cargo', () => {
  it('dono/admin pode ver, editar e restaurar', () => {
    const a = resolverAcessoContabilidade(metaBase as never, 'u_owner');
    assert.deepEqual(a, { membro: true, role: 'admin', ver: true, editar: true, restaurar: true });
  });
  it('contabilista vê e edita, mas não restaura', () => {
    const a = resolverAcessoContabilidade(metaBase as never, 'u_cont');
    assert.equal(a.ver, true);
    assert.equal(a.editar, true);
    assert.equal(a.restaurar, false);
  });
  it('estagiária não acede à contabilidade', () => {
    const a = resolverAcessoContabilidade(metaBase as never, 'u_est');
    assert.equal(a.membro, true);
    assert.equal(a.ver, false);
    assert.equal(a.editar, false);
  });
  it('membro legado sem role é contabilista', () => {
    const a = resolverAcessoContabilidade(metaBase as never, 'u_legado');
    assert.equal(a.role, 'contabilista');
    assert.equal(a.ver, true);
  });
  it('cargo personalizado só com ver não edita', () => {
    const a = resolverAcessoContabilidade(metaBase as never, 'u_custom');
    assert.equal(a.ver, true);
    assert.equal(a.editar, false);
  });
  it('cargo personalizado com editar-contabilidade implica ver', () => {
    const meta = {
      ...metaBase,
      ownerUid: 'u_other',
      members: { ...metaBase.members, u_custom: { role: 'custom:edita' } },
      memberUids: ['u_other', 'u_custom'],
    };
    const a = resolverAcessoContabilidade(meta as never, 'u_custom');
    assert.equal(a.ver, true);
    assert.equal(a.editar, true);
    assert.equal(a.restaurar, false);
  });
  it('cargo personalizado inexistente ou não-membro fica sem acesso', () => {
    const meta = { ...metaBase, members: { ...metaBase.members, u_custom: { role: 'custom:apagado' } } };
    assert.equal(resolverAcessoContabilidade(meta as never, 'u_custom').ver, false);
    assert.equal(resolverAcessoContabilidade(metaBase as never, 'intruso').membro, false);
  });
});

describe('contabilidade (servidor) — validação de payloads', () => {
  it('configuração válida é normalizada e campos desconhecidos não passam', () => {
    const c = validarConfigInput({ ...configValida, extra: 'ignorado', exercicio: { ...configValida.exercicio, nome: '  Empresa Teste, Lda  ', regiao: '  Lisboa ' } });
    assert.equal(c.exercicio.nome, 'Empresa Teste, Lda');
    assert.equal(c.exercicio.regiao, 'Lisboa');
    assert.equal('extra' in c, false);
    assert.equal(c.taxonomia, 'S');
  });
  it('recusa configuração com datas inválidas, taxonomia desconhecida ou certificado negativo', () => {
    assert.throws(() => validarConfigInput({ ...configValida, taxonomia: 'Z' }), (e: unknown) => e instanceof ContabError && e.codigo === 'configuracao_invalida');
    assert.throws(() => validarConfigInput({ ...configValida, exercicio: { ...configValida.exercicio, inicio: '2026-02-30' } }), ContabError);
    assert.throws(() => validarConfigInput({ ...configValida, configSaft: { ...configValida.configSaft, softwareCertificateNumber: -1 } }), ContabError);
    assert.throws(() => validarConfigInput({ ...configValida, configSaft: { ...configValida.configSaft, productID: '' } }), ContabError);
  });
  it('saldos de abertura só aceitam inteiros não negativos e ignoram contas a zero', () => {
    assert.deepEqual(validarSaldosAberturaInput({ '111': { debito: 1000, credito: 0 }, '511': { debito: 0, credito: 1000 }, '121': { debito: 0, credito: 0 } }), {
      '111': { debito: 1000, credito: 0 }, '511': { debito: 0, credito: 1000 },
    });
    assert.throws(() => validarSaldosAberturaInput({ '111': { debito: -1, credito: 0 } }), ContabError);
    assert.throws(() => validarSaldosAberturaInput({ '111': { debito: 1.5, credito: 0 } }), ContabError);
  });
  it('lançamento ignora campos injetados (id, sourceId, criadoPor) e limita o tipo', () => {
    const l = validarLancamentoInput({
      id: 'forjado', sourceId: 'admin', criadoPor: 'outro', diarioId: 'G', dataDocumento: '2026-01-10',
      dataMovimento: '2026-01-10', docArquivo: 'D1', descricao: 'Teste', tipo: 'X',
      linhas: [{ contaId: '6224', debito: 100, credito: 0, descricao: 'a', extra: 1 }, { contaId: '111', debito: 0, credito: 100 }],
    });
    assert.equal(l.tipo, 'N');
    assert.equal('id' in l, false);
    assert.equal('sourceId' in l, false);
    assert.equal(l.linhas.length, 2);
  });
  it('conta normaliza código e descrição', () => {
    const c = validarContaInput({ id: '6263', descricao: '  seguros  ', agrupadora: '626', taxonomia: '379' });
    assert.deepEqual(c, { id: '6263', descricao: 'SEGUROS', agrupadora: '626', taxonomia: '379' });
  });
});

async function gravar(db: FakeD1, depois: Parameters<typeof gravarAcaoD1>[1]['depois'], opcoes: { restauro?: boolean; uid?: string; agora?: number } = {}) {
  const estado = await carregarEstadoRemotoD1(db, 'g1', 'emp_1');
  return gravarAcaoD1(db, {
    gabineteId: 'g1',
    empresaId: 'emp_1',
    estado,
    depois,
    uid: opcoes.uid ?? 'u_1',
    agoraMs: opcoes.agora ?? Date.now(),
    restauro: opcoes.restauro,
  });
}

describe('contabilidade (servidor) — escritas append-only e restauro em D1', () => {
  it('publicar grava só o movimento e o evento novos e atualiza a config (rev sobe)', async () => {
    const db = new FakeD1();
    let c = criarContabilidadeInicial('emp_1', { nome: 'Empresa, Lda', nif: '509123456', ano: 2026 });
    c = atualizarConfiguracao(c, configValida.exercicio as never, 'S', configValida.configSaft as never, 'ana', 10);
    const ab = definirSaldosAbertura(c, { '111': { debito: 10000, credito: 0 }, '511': { debito: 0, credito: 10000 } }, 'ana', 20);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
    const primeira = await gravar(db, c, { agora: 20 });
    assert.equal(primeira.rev, 1);
    const antesLanc = db.contabLanc.size;
    const antesAud = db.contabAud.size;

    const r = publicarLancamento(c, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'D1', descricao: 'Serviço',
      linhas: [{ contaId: '6224', debito: 1000, credito: 0, descricao: 'Serviço' }, { contaId: '111', debito: 0, credito: 1000, descricao: 'Pagamento' }],
    }, { utilizador: 'ana', agora: 30 });
    if (!r.ok || !r.contab || !r.lancamento) throw new Error('publicar');
    const segunda = await gravar(db, r.contab, { agora: 30 });
    assert.equal(segunda.rev, 2);

    assert.equal(db.contabLanc.size, antesLanc + 1);
    assert.equal(db.contabAud.size, antesAud + 1);
    assert.equal(db.contabFechos.size, 0);
    assert.equal(r.lancamento.id, r.lancamento.id.replace(/[^a-z0-9_]/gi, ''));
    const linhaLanc = [...db.contabLanc.values()].find((row) => row.id === r.lancamento.id)!;
    assert.equal(linhaLanc.rev, 2);
    assert.ok(db.changeLog.some((row) => row.col === 'contabilidade' && row.doc_id === 'emp_1'));
    const lido = await lerContabilidadeD1(db, 'g1', 'emp_1');
    assert.equal(lido.rev, 2);
    assert.equal(lido.lancamentos.length, 1);
  });

  it('cópia exportada continua válida e o restauro apaga movimentos que não estão na cópia (reset=1)', async () => {
    const db = new FakeD1();
    let c = criarContabilidadeInicial('emp_1', { nome: 'Empresa, Lda', nif: '509123456', ano: 2026 });
    c = atualizarConfiguracao(c, configValida.exercicio as never, 'S', configValida.configSaft as never, 'ana', 10);
    const ab = definirSaldosAbertura(c, { '111': { debito: 10000, credito: 0 }, '511': { debito: 0, credito: 10000 } }, 'ana', 20);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
    await gravar(db, c, { agora: 20 });
    const backupTexto = exportarBackupJson(c);
    const val = validarBackupJson(backupTexto);
    assert.equal(val.ok, true);

    const r = publicarLancamento(c, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'D1', descricao: 'Depois da cópia',
      linhas: [{ contaId: '6224', debito: 1000, credito: 0, descricao: 'a' }, { contaId: '111', debito: 0, credito: 1000, descricao: 'b' }],
    }, { utilizador: 'ana', agora: 30 });
    if (!r.ok || !r.contab || !r.lancamento) throw new Error('publicar');
    c = r.contab;
    const f = fecharPeriodo(c, 2026, 1, 'ana', 40);
    if (!f.ok || !f.contab) throw new Error('fecho');
    c = f.contab;
    await gravar(db, c, { agora: 40 });
    assert.equal(db.contabLanc.size, 1);
    assert.equal(db.contabFechos.size, 1);

    const backup = val.contab!;
    const estadoAtual = await carregarEstadoRemotoD1(db, 'g1', 'emp_1');
    const restaurado = {
      ...backup,
      empresaId: 'emp_1',
      auditoria: [
        ...(estadoAtual.contab?.auditoria ?? []),
        { id: 'ev_restauro', em: 50, utilizador: 'ana', acao: 'restaurar_backup' as const, detalhe: 'teste' },
      ],
      atualizadoEm: 50,
    };
    const resultado = await gravar(db, restaurado, { restauro: true, agora: 50 });
    assert.equal(resultado.reset, 1);
    assert.equal(resultado.rev, 3);
    assert.equal(db.contabLanc.size, 0);
    assert.equal(db.contabFechos.size, 0);
    assert.ok([...db.contabAud.values()].some((row) => JSON.parse(String(row.data)).id === 'ev_restauro'));
    const lido = await lerContabilidadeD1(db, 'g1', 'emp_1');
    assert.equal(lido.reset, 1);
    assert.equal(lido.rev, 3);
  });
});
