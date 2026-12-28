import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  can, deriveRole, tabsGabinete, setCustomRolesCache,
  cargoValido, cargoInicial, cargoAposMeta, podeExportarDocumentos, estadoAcesso,
} from './permissions';

describe('permissions — matriz por cargo', () => {
  it('admin pode tudo', () => {
    for (const a of ['editar-operacional','editar-clientes','gerir-obrigacoes','ver-cofre','editar-cofre','apagar','restaurar','purgar','gerir-equipa','gerir-acessos','gerir-gabinete','ver-contabilidade','editar-contabilidade'] as const) {
      assert.equal(can('admin', a), true, a);
    }
  });

  it('contabilista apaga e restaura, mas não purga nem gere equipa', () => {
    assert.equal(can('contabilista', 'apagar'), true);
    assert.equal(can('contabilista', 'restaurar'), true);
    assert.equal(can('contabilista', 'editar-clientes'), true);
    assert.equal(can('contabilista', 'gerir-obrigacoes'), true);
    assert.equal(can('contabilista', 'purgar'), false);
    assert.equal(can('contabilista', 'gerir-equipa'), false);
    assert.equal(can('contabilista', 'gerir-acessos'), false);
    assert.equal(can('contabilista', 'gerir-gabinete'), false);
    assert.equal(can('contabilista', 'ver-contabilidade'), true);
    assert.equal(can('contabilista', 'editar-contabilidade'), true);
  });

  it('estagiária só edita operacional — sem apagar, sem cofre, sem ficha/obrigações', () => {
    assert.equal(can('estagiaria', 'editar-operacional'), true);
    assert.equal(can('estagiaria', 'apagar'), false);
    assert.equal(can('estagiaria', 'ver-cofre'), false);
    assert.equal(can('estagiaria', 'editar-clientes'), false);
    assert.equal(can('estagiaria', 'gerir-obrigacoes'), false);
    assert.equal(can('estagiaria', 'ver-contabilidade'), false);
    assert.equal(can('estagiaria', 'editar-contabilidade'), false);
  });

  it('sem cargo não há permissões', () => {
    assert.equal(can(null, 'editar-operacional'), false);
    assert.equal(can(undefined, 'ver-cofre'), false);
  });
});

describe('permissions — deriveRole', () => {
  it('dono é admin', () => {
    assert.equal(deriveRole({ ownerUid: 'u1', memberUids: ['u1'], members: {} }, 'u1'), 'admin');
  });
  it('usa o role do mapa members', () => {
    assert.equal(deriveRole({ ownerUid: 'u1', memberUids: ['u1','u2'], members: { u2: { role: 'estagiaria' } } }, 'u2'), 'estagiaria');
  });
  it('membro legado sem role conta como contabilista', () => {
    assert.equal(deriveRole({ ownerUid: 'u1', memberUids: ['u1','u3'], members: {} }, 'u3'), 'contabilista');
  });
  it('quem não é membro não tem role', () => {
    assert.equal(deriveRole({ ownerUid: 'u1', memberUids: ['u1'], members: {} }, 'zzz'), null);
  });
});

/**
 * Matriz completa, célula a célula. Se alguém alargar um cargo por engano, este
 * teste falha e obriga a olhar para as firestore.rules antes de mexer.
 */
describe('permissions — matriz completa (espelho das firestore.rules)', () => {
  const acoes = [
    'editar-operacional', 'editar-clientes', 'gerir-obrigacoes',
    'ver-cofre', 'editar-cofre', 'apagar', 'restaurar', 'purgar',
    'gerir-equipa', 'gerir-acessos', 'gerir-gabinete',
    'ver-contabilidade', 'editar-contabilidade',
  ] as const;

  const esperado: Record<string, Record<string, boolean>> = {
    admin: Object.fromEntries(acoes.map(a => [a, true])),
    contabilista: {
      'editar-operacional': true, 'editar-clientes': true, 'gerir-obrigacoes': true,
      'ver-cofre': true, 'editar-cofre': true, 'apagar': true, 'restaurar': true,
      'purgar': false, 'gerir-equipa': false, 'gerir-gabinete': false,
      'gerir-acessos': false,
      'ver-contabilidade': true, 'editar-contabilidade': true,
    },
    estagiaria: {
      'editar-operacional': true, 'editar-clientes': false, 'gerir-obrigacoes': false,
      'ver-cofre': false, 'editar-cofre': false, 'apagar': false, 'restaurar': false,
      'purgar': false, 'gerir-equipa': false, 'gerir-gabinete': false,
      'gerir-acessos': false,
      'ver-contabilidade': false, 'editar-contabilidade': false,
    },
  };

  for (const [cargo, linha] of Object.entries(esperado)) {
    it(`${cargo}: ${Object.entries(linha).filter(([, v]) => v).map(([k]) => k).join(', ') || 'nada'}`, () => {
      for (const acao of acoes) {
        assert.equal(
          can(cargo as 'admin' | 'contabilista' | 'estagiaria', acao),
          linha[acao],
          `${cargo} × ${acao}`,
        );
      }
    });
  }
});

describe('permissions — cargo desconhecido não abre nada', () => {
  it('role fora da lista é negado', () => {
    assert.equal(can('estagiario' as never, 'editar-operacional'), false);
    assert.equal(can('' as never, 'editar-operacional'), false);
  });
  it('deriveRole ignora role inválido e cai no membro legado', () => {
    assert.equal(
      deriveRole({ ownerUid: 'u1', memberUids: ['u1', 'u2'], members: { u2: { role: 'chefe' as never } } }, 'u2'),
      'contabilista',
    );
  });
});

describe('permissions — tabs do gabinete', () => {
  it('admin vê tudo o que está visível (sem as 3 abas removidas)', () => {
    const t = tabsGabinete('admin')!;
    assert.deepEqual(t, ['mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'agenda', 'cofre', 'equipa', 'lixeira']);
    for (const oculta of ['visao-geral', 'tarefas', 'obrigacoes']) assert.ok(!t.includes(oculta), oculta);
    assert.ok(t.includes('agenda'), 'a Agenda passa a ser a casa das tarefas');
  });
  it('contabilista vê cofre e lixeira, não vê equipa', () => {
    const t = tabsGabinete('contabilista')!;
    assert.ok(t.includes('cofre') && t.includes('lixeira'));
    assert.ok(!t.includes('equipa'));
    for (const oculta of ['visao-geral', 'tarefas', 'obrigacoes']) assert.ok(!t.includes(oculta), oculta);
  });
  it('estagiária só vê o operacional', () => {
    const t = tabsGabinete('estagiaria')!;
    assert.deepEqual(t, ['mapa-geral', 'dashboard', 'mapa-controlo', 'mapa-rh', 'agenda']);
    for (const escondida of ['cofre', 'equipa', 'lixeira', 'visao-geral', 'tarefas', 'obrigacoes']) assert.ok(!t.includes(escondida));
  });
  it('sem cargo não mostra nada até resolver (fail-closed)', () => {
    assert.deepEqual(tabsGabinete(null), []);
    assert.deepEqual(tabsGabinete(undefined), []);
  });
});

describe('permissions — cargos personalizados', () => {
  it('permissões do cargo personalizado valem e as outras não', () => {
    setCustomRolesCache({ 'custom:gestor': { nome: 'Gestor', permissoes: ['ver-cofre', 'editar-clientes'] } });
    const role = 'custom:gestor' as const;
    assert.equal(can(role, 'ver-cofre'), true);
    assert.equal(can(role, 'editar-clientes'), true);
    assert.equal(can(role, 'purgar'), false);
    assert.equal(can(role, 'gerir-equipa'), false);
    setCustomRolesCache({});
  });
  it('cargo personalizado inexistente não concede nada', () => {
    setCustomRolesCache({});
    assert.equal(can('custom:nao-existe' as const, 'ver-cofre'), false);
  });
  it('cargo personalizado apagado não promove a contabilista', () => {
    setCustomRolesCache({});
    const meta = { ownerUid: 'u1', memberUids: ['u2'], members: { u2: { role: 'custom:apagado' } } };
    assert.equal(deriveRole(meta as never, 'u2'), null);
  });

  it('deriveRole reconhece o cargo personalizado do membro', () => {
    const meta = { ownerUid: 'u1', memberUids: ['u2'], members: { u2: { role: 'custom:gestor' as const } }, customRoles: { 'custom:gestor': { nome: 'Gestor', permissoes: [] } } };
    assert.equal(deriveRole(meta as never, 'u2'), 'custom:gestor');
  });
});

describe('permissions — cargo do gabinete: a carregar ≠ sem permissão', () => {
  it('dono de gabinete legado (id = uid) é admin mesmo sem rede', () => {
    const inicial = cargoInicial('uid-dono', 'uid-dono', null);
    assert.equal(inicial.role, 'admin');
    assert.equal(inicial.estado, 'a-carregar'); // provisório até o documento confirmar
    const offline = cargoAposMeta('uid-dono', 'uid-dono', null, { estado: 'erro' });
    assert.equal(offline.role, 'admin');
    assert.equal(can(offline.role, 'gerir-gabinete'), true);
    assert.equal(podeExportarDocumentos(offline.role), true);
  });

  it('sem cache e sem resposta → a-carregar (nunca "sem permissão")', () => {
    const s = cargoAposMeta('gab_x', 'u2', null, { estado: 'erro' });
    assert.equal(s.role, null);
    assert.equal(s.estado, 'a-carregar');
    assert.equal(estadoAcesso(s.role, can(s.role, 'gerir-gabinete'), s.estado === 'a-carregar'), 'a-carregar');
  });

  it('erro de rede depois de resolvido mantém o cargo em cache local', () => {
    assert.equal(cargoInicial('gab_x', 'u2', 'admin').role, 'admin');
    const s = cargoAposMeta('gab_x', 'u2', 'admin', { estado: 'erro' });
    assert.equal(s.role, 'admin');
    assert.equal(s.estado, 'a-carregar'); // ainda sem confirmação do servidor
    assert.equal(estadoAcesso(s.role, podeExportarDocumentos(s.role), s.estado === 'a-carregar'), 'permitido');
  });

  it('documento lido: dono é admin, membro tem o seu cargo, não-membro fica sem cargo', () => {
    const meta = {
      ownerUid: 'u1',
      memberUids: ['u1', 'u2', 'u3'],
      members: { u2: { role: 'estagiaria' as const }, u3: { role: 'custom:gestor' as const } },
      customRoles: { 'custom:gestor': { nome: 'Gestor', permissoes: ['ver-contabilidade'] } },
    };
    assert.deepEqual(cargoAposMeta('gab_x', 'u1', null, { estado: 'ok', meta }), { gabineteId: 'gab_x', role: 'admin', estado: 'pronto' });
    const est = cargoAposMeta('gab_x', 'u2', null, { estado: 'ok', meta });
    assert.equal(est.role, 'estagiaria');
    assert.equal(est.estado, 'pronto');
    assert.equal(podeExportarDocumentos(est.role), false);
    // cache antiga de admin não sobrevive a um documento que diz que já não é membro
    const removido = cargoAposMeta('gab_x', 'zzz', 'admin', { estado: 'ok', meta });
    assert.deepEqual(removido, { gabineteId: 'gab_x', role: null, estado: 'pronto' });
    assert.equal(estadoAcesso(removido.role, podeExportarDocumentos(removido.role), false), 'sem-permissao');
  });

  it('cargo personalizado válido na cache; string inválida é ignorada', () => {
    assert.equal(cargoValido('custom:gestor'), 'custom:gestor');
    assert.equal(cargoValido('custom:'), null);
    assert.equal(cargoValido('super-admin'), null);
    assert.equal(cargoValido(null), null);
    assert.equal(cargoValido(42), null);
    assert.equal(cargoInicial('gab_x', 'u2', 'lixo').role, null);
    assert.equal(cargoInicial('gab_x', 'u2', 'custom:gestor').role, 'custom:gestor');
  });

  it('documento inexistente: legado (id = uid) fica admin; outro fica sem cargo confirmado', () => {
    assert.deepEqual(cargoAposMeta('u1', 'u1', null, { estado: 'sem-documento' }), { gabineteId: 'u1', role: 'admin', estado: 'pronto' });
    assert.deepEqual(cargoAposMeta('gab_x', 'u2', 'admin', { estado: 'sem-documento' }), { gabineteId: 'gab_x', role: null, estado: 'pronto' });
  });

  it('sem uid (sessão por resolver) não aproveita cargo de outra pessoa', () => {
    const s = cargoAposMeta('gab_x', null, 'admin', { estado: 'erro' });
    assert.equal(s.role, null);
    assert.equal(s.estado, 'a-carregar');
  });

  it('sem gabinete ativo → pronto sem cargo', () => {
    assert.deepEqual(cargoInicial(null, 'u1', 'admin'), { gabineteId: null, role: null, estado: 'pronto' });
    assert.deepEqual(
      cargoAposMeta(null, 'u1', 'admin', { estado: 'ok', meta: { ownerUid: 'u1' } }),
      { gabineteId: null, role: null, estado: 'pronto' },
    );
  });

  it('podeExportarDocumentos: ver OU editar contabilidade', () => {
    for (const r of ['admin', 'contabilista'] as const) assert.equal(podeExportarDocumentos(r), true, r);
    assert.equal(podeExportarDocumentos('estagiaria'), false);
    assert.equal(podeExportarDocumentos(null), false);
    assert.equal(podeExportarDocumentos(undefined), false);
    setCustomRolesCache({
      'custom:contab': { nome: 'Contab', permissoes: ['ver-contabilidade'] },
      'custom:editor': { nome: 'Editor', permissoes: ['editar-contabilidade'] },
      'custom:leitura': { nome: 'Leitura', permissoes: ['editar-operacional'] },
    });
    assert.equal(podeExportarDocumentos('custom:contab' as const), true);
    assert.equal(podeExportarDocumentos('custom:editor' as const), true);
    assert.equal(podeExportarDocumentos('custom:leitura' as const), false);
    setCustomRolesCache({});
  });

  it('estadoAcesso distingue a carregar de sem permissão', () => {
    assert.equal(estadoAcesso(null, false, true), 'a-carregar');
    assert.equal(estadoAcesso(null, false, false), 'sem-permissao');
    assert.equal(estadoAcesso(undefined, false), 'sem-permissao');
    assert.equal(estadoAcesso('admin', true, true), 'permitido'); // permissão confirmada ganha ao "a carregar"
    assert.equal(estadoAcesso('estagiaria', can('estagiaria', 'gerir-gabinete'), true), 'a-carregar');
    assert.equal(estadoAcesso('estagiaria', can('estagiaria', 'gerir-gabinete'), false), 'sem-permissao');
  });
});
