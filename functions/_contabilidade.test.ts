import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ContabError,
  calcularEscritas,
  calcularEscritasRestauro,
  resolverAcessoContabilidade,
  validarConfigInput,
  validarContaInput,
  validarLancamentoInput,
  validarSaldosAberturaInput,
  type EstadoRemoto,
} from './_contabilidade';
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

describe('contabilidade (servidor) — escritas append-only e restauro', () => {
  it('publicar escreve só o movimento e o evento novos e atualiza a config', () => {
    let c = criarContabilidadeInicial('emp_1', { nome: 'Empresa, Lda', nif: '509123456', ano: 2026 });
    c = atualizarConfiguracao(c, configValida.exercicio as never, 'S', configValida.configSaft as never, 'ana', 10);
    const ab = definirSaldosAbertura(c, { '111': { debito: 10000, credito: 0 }, '511': { debito: 0, credito: 10000 } }, 'ana', 20);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
    const r = publicarLancamento(c, {
      diarioId: 'G', dataDocumento: '2026-01-10', docArquivo: 'D1', descricao: 'Serviço',
      linhas: [{ contaId: '6224', debito: 1000, credito: 0, descricao: 'Serviço' }, { contaId: '111', debito: 0, credito: 1000, descricao: 'Pagamento' }],
    }, { utilizador: 'ana', agora: 30 });
    if (!r.ok || !r.contab || !r.lancamento) throw new Error('publicar');

    const escritas = calcularEscritas('gabinete/g1/contabilidade/emp_1', c, r.contab, 'u_1', 30, { updateTime: '2026-12-20T15:00:00Z' });
    const paths = escritas.map((w) => w.path);
    assert.equal(paths.length, 3);
    assert.ok(paths.includes('gabinete/g1/contabilidade/emp_1'));
    assert.deepEqual(escritas[0].precondition, { updateTime: '2026-12-20T15:00:00Z' });
    // Só a config leva a pré-condição de concorrência; os documentos novos são criações.
    assert.equal(escritas.slice(1).some((w) => w.precondition), false);
    assert.ok(paths.includes(`gabinete/g1/contabilidade/emp_1/lancamentos/${r.lancamento.id}`));
    assert.ok(paths.some((p) => p.startsWith('gabinete/g1/contabilidade/emp_1/auditoria/')));
    assert.equal(r.lancamento.id, r.lancamento.id.replace(/[^a-z0-9_]/gi, ''));
    // Nenhum documento antigo é reescrito ou apagado.
    assert.equal(escritas.some((w) => w.data === null), false);
    assert.equal(paths.some((p) => p.endsWith('/fechos/2026-01')), false);
  });

  it('cópia exportada continua válida e o restauro apaga movimentos que não estão na cópia', () => {
    let c = criarContabilidadeInicial('emp_1', { nome: 'Empresa, Lda', nif: '509123456', ano: 2026 });
    c = atualizarConfiguracao(c, configValida.exercicio as never, 'S', configValida.configSaft as never, 'ana', 10);
    const ab = definirSaldosAbertura(c, { '111': { debito: 10000, credito: 0 }, '511': { debito: 0, credito: 10000 } }, 'ana', 20);
    if (!ab.ok || !ab.contab) throw new Error('abertura');
    c = ab.contab;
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

    const estadoAtual: EstadoRemoto = {
      base: 'gabinete/g1/contabilidade/emp_1',
      contab: c,
      docs: {
        lancamentos: [{ path: `gabinete/g1/contabilidade/emp_1/lancamentos/${r.lancamento.id}`, data: { ...r.lancamento } }],
        auditoria: c.auditoria.map((e) => ({ path: `gabinete/g1/contabilidade/emp_1/auditoria/${e.id}`, data: { ...e } })),
        fechos: [{ path: 'gabinete/g1/contabilidade/emp_1/fechos/2026-01', data: { chave: '2026-01' } }],
      },
    };
    const backup = val.contab!;
    const restaurado = { ...backup, empresaId: 'emp_1', auditoria: [...backup.auditoria, { id: 'ev_restauro', em: 50, utilizador: 'ana', acao: 'restaurar_backup', detalhe: 'teste' }], atualizadoEm: 50 };
    const escritas = calcularEscritasRestauro(estadoAtual.base, estadoAtual, restaurado, 'u_1', 50);
    const apagados = escritas.filter((w) => w.data === null).map((w) => w.path);
    assert.ok(apagados.includes(`gabinete/g1/contabilidade/emp_1/lancamentos/${r.lancamento.id}`));
    assert.ok(apagados.includes('gabinete/g1/contabilidade/emp_1/fechos/2026-01'));
    // O evento de restauro é escrito e a config é atualizada.
    assert.ok(escritas.some((w) => w.path === 'gabinete/g1/contabilidade/emp_1/auditoria/ev_restauro'));
    assert.ok(escritas.some((w) => w.path === 'gabinete/g1/contabilidade/emp_1'));
  });
});
