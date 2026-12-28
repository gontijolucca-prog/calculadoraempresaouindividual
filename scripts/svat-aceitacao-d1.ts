/**
 * Ensaio de aceitação SVAT — variante D1 (F3, docs/MIGRACAO-D1.md §3.4/§7.1).
 *
 * Mesmos 24 casos do `svat-aceitacao.ts` (Firestore), mas contra a API
 * `/api/contabilidade` ligada à D1 (`DATA_DB`) e com leituras/limpeza feitas
 * diretamente na D1 via API REST da Cloudflare. Não usa Firestore.
 *
 * Requer:
 *   FIREBASE_SERVICE_ACCOUNT_JSON  (Identity Toolkit: contas temporárias)
 *   CLOUDFLARE_API_TOKEN           (D1 Edit/Read)
 *   CLOUDFLARE_ACCOUNT_ID
 * Opcional:
 *   D1_DATABASE_ID, D1_API_BASE, SVAT_API_BASE (ex.: URL do preview com D1)
 *
 * Uso: node --import tsx scripts/svat-aceitacao-d1.ts
 * (Não correr contra produção antes do cutover; usar um preview com DATA_DB.)
 */
import crypto from 'node:crypto';
import {
  createAuthUser,
  deleteAuthUser,
  signInAuthPassword,
} from '../functions/_firebaseAdmin';
import { configD1, d1Query, d1LerTudo } from './lib/d1-rest.mjs';

type Env = Record<string, unknown>;
const SERVICE_JSON = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
const API_BASE = String(process.env.SVAT_API_BASE || 'https://estudo360.pt').replace(/\/$/, '');
const PROJECT = 'estudo360-app';
if (!SERVICE_JSON) {
  console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON.');
  process.exit(2);
}
let cfgD1: ReturnType<typeof configD1>;
try {
  cfgD1 = configD1(process.env);
} catch (error) {
  console.error(`Configuração D1 em falta: ${(error as Error)?.message || String(error)}`);
  process.exit(2);
}
const env: Env = { FIREBASE_SERVICE_ACCOUNT_JSON: SERVICE_JSON, FIREBASE_PROJECT_ID: PROJECT };
const ORIGIN = 'https://estudo360.pt';

let okCount = 0;
let failCount = 0;
function check(cond: boolean, label: string, detail = '') {
  if (cond) { okCount++; console.log(`✓ ${label}${detail ? ` — ${detail}` : ''}`); }
  else { failCount++; console.log(`✗ ${label}${detail ? ` — ${detail}` : ''}`); }
}

interface ApiRes { status: number; json: Record<string, unknown>; }
async function api(method: 'GET' | 'POST', token: string | null, body?: unknown, query?: Record<string, string | number>): Promise<ApiRes> {
  const qs = query ? `?${new URLSearchParams(Object.fromEntries(Object.entries(query).map(([k, v]) => [k, String(v)]))).toString()}` : '';
  const res = await fetch(`${API_BASE}/api/contabilidade${qs}`, {
    method,
    headers: {
      ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      Origin: ORIGIN,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, json };
}
const obter = (token: string | null, gabinete: string, empresa: string, desde?: number) =>
  api('GET', token, undefined, { gabinete, empresa, ...(desde !== undefined ? { desde } : {}) });

const stamp = Date.now().toString(36);
const gid = `gab_svat${stamp}`;
const emailDe = (papel: string) => `svat.${papel}.${stamp}@estudo360.pt`;
// Password aleatória por execução (nunca derivada do gid impresso no log).
const password = `Svat!${crypto.randomBytes(24).toString('base64url')}9a`;
const uidsCriados: string[] = [];
const empresas = { aceitacao: `emp_svat_${stamp}`, concurrencia: `emp_conc_${stamp}` };

interface Conta { papel: string; uid: string; email: string; token: string; role: string; }
const contas: Record<string, Conta> = {};

async function criarConta(papel: string, role: string): Promise<Conta> {
  const email = emailDe(papel);
  const uid = `svat_${stamp}_${papel}`;
  try {
    await createAuthUser(env, { localId: uid, email, password, displayName: `SVAT ${papel}`, claims: {} });
  } catch (e) {
    await deleteAuthUser(env, uid).catch(() => {});
    throw e;
  }
  uidsCriados.push(uid);
  const login = await signInAuthPassword(env, email, password);
  if (!login?.idToken) throw new Error(`login falhou para ${papel}`);
  return { papel, uid, email, token: login.idToken, role };
}

async function semearEquipa(): Promise<void> {
  const now = Date.now();
  await d1Query(cfgD1, 'INSERT INTO gabinetes (id, nome, nif, owner_uid, owner_email, created_at, updated_at, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    gid, 'Gabinete Aceitação SVAT D1', '500000000', contas.admin.uid, contas.admin.email, now, now, '{}',
  ]);
  for (const c of Object.values(contas)) {
    await d1Query(cfgD1, 'INSERT INTO gab_membros (gabinete_id, uid, role, email, added_at) VALUES (?, ?, ?, ?, ?)', [
      gid, c.uid, c.role, c.email, now,
    ]);
  }
  await d1Query(cfgD1, 'INSERT INTO gab_custom_roles (gabinete_id, role_id, nome, permissoes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', [
    gid, 'custom:svat_ver', 'Contabilidade — só leitura', JSON.stringify(['ver-contabilidade']), now, contas.admin.uid,
  ]);
  await d1Query(cfgD1, 'INSERT INTO gab_custom_roles (gabinete_id, role_id, nome, permissoes, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)', [
    gid, 'custom:svat_edita', 'Contabilidade — edição', JSON.stringify(['editar-contabilidade']), now, contas.admin.uid,
  ]);
}

async function contarLancamentos(empresaId: string): Promise<{ total: number; transacoes: Set<string> }> {
  const rows = await d1LerTudo(
    cfgD1,
    'SELECT id, data FROM contab_lancamentos WHERE gabinete_id = ? AND empresa_id = ?',
    [gid, empresaId],
  );
  const transacoes = new Set<string>();
  for (const row of rows) {
    try {
      const data = JSON.parse(String((row as { data?: unknown }).data || '{}')) as { transactionId?: unknown };
      if (typeof data.transactionId === 'string') transacoes.add(data.transactionId);
    } catch { /* ignora linha inválida */ }
  }
  return { total: rows.length, transacoes };
}

async function acoesAuditoria(empresaId: string): Promise<string[]> {
  const rows = await d1LerTudo(
    cfgD1,
    'SELECT data FROM contab_auditoria WHERE gabinete_id = ? AND empresa_id = ?',
    [gid, empresaId],
  );
  const acoes: string[] = [];
  for (const row of rows) {
    try {
      const data = JSON.parse(String((row as { data?: unknown }).data || '{}')) as { acao?: unknown };
      if (typeof data.acao === 'string') acoes.push(data.acao);
    } catch { /* ignora */ }
  }
  return acoes;
}

async function limparD1(): Promise<{ apagados: number; falhas: number }> {
  let apagados = 0;
  let falhas = 0;
  const queries: Array<[string, unknown[]]> = [
    ['DELETE FROM contab_lancamentos WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM contab_auditoria WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM contab_fechos WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM contab_config WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM change_log WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM gab_docs WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM gab_membros WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM gab_custom_roles WHERE gabinete_id = ?', [gid]],
    ['DELETE FROM gabinetes WHERE id = ?', [gid]],
    ['DELETE FROM audit_events WHERE empresa_id = ?', [gid]],
  ];
  for (const [sql, params] of queries) {
    try {
      const r = await d1Query(cfgD1, sql, params);
      apagados += Number(r.changes) || 0;
    } catch {
      falhas++;
    }
  }
  return { apagados, falhas };
}

try {
  console.log(`Ensaio SVAT D1 em ${API_BASE} — gabinete temporário ${gid}`);
  contas.admin = await criarConta('admin', 'admin');
  contas.contabilista = await criarConta('contabilista', 'contabilista');
  contas.estagiaria = await criarConta('estagiaria', 'estagiaria');
  contas.ver = await criarConta('ver', 'custom:svat_ver');
  contas.edita = await criarConta('edita', 'custom:svat_edita');
  await semearEquipa();

  const config = {
    exercicio: {
      ano: 2026, inicio: '2026-01-01', fim: '2026-12-31',
      companyId: '509123456', nif: '509123456', nome: 'Sociedade Aceitação SVAT, Lda',
      enderecoDetalhe: 'Rua de Teste 1', localidade: 'Lisboa', codigoPostal: '1000-001',
    },
    taxonomia: 'S',
    configSaft: {
      productCompanyTaxID: '509123456',
      productID: 'Estudo 360/Entidade Produtora (teste)',
      productVersion: '1.0.0',
      softwareCertificateNumber: 0,
    },
  };
  const emp = empresas.aceitacao;
  const req = (conta: Conta | null, action: string, payload?: unknown, extra: Record<string, unknown> = {}) =>
    api('POST', conta?.token || null, { gabineteId: gid, empresaId: emp, action, ...(payload !== undefined ? { payload } : {}), ...extra });
  const detalhe = (r: ApiRes) => `HTTP ${r.status}${r.json.erro ? ` ${String(r.json.erro)}` : ''}${Array.isArray(r.json.erros) && r.json.erros.length ? ` — ${(r.json.erros as unknown[]).slice(0, 2).map(String).join('; ')}` : ''}`;
  const lanc = (docArquivo: string, dia: string, linhas: unknown[], descricao = 'Movimento de teste SVAT') =>
    ({ diarioId: 'G', dataDocumento: dia, dataMovimento: dia, docArquivo, descricao, linhas });
  const linha = (contaId: string, debito: number, credito: number) => ({ contaId, debito, credito, descricao: 'Teste SVAT' });

  // ── a) perfis: API (POST e GET) ───────────────────────────────────────────
  const c1 = await req(contas.admin, 'configurar', config);
  check(c1.status === 200, 'admin configura o exercício na API', `HTTP ${c1.status}`);
  const c2 = await req(contas.admin, 'abertura', { '121': { debito: 1_000_000, credito: 0 }, '511': { debito: 0, credito: 1_000_000 } });
  check(c2.status === 200, 'admin guarda a abertura na API', `HTTP ${c2.status}`);

  const pAdmin = await req(contas.admin, 'publicar', lanc('A1', '2026-01-10', [linha('6224', 1000, 0), linha('2211', 0, 1000)]));
  check(pAdmin.status === 200, 'admin publica lançamento na API', detalhe(pAdmin));
  const pCont = await req(contas.contabilista, 'publicar', lanc('C1', '2026-01-11', [linha('632', 2000, 0), linha('2312', 0, 2000)]));
  check(pCont.status === 200, 'contabilista publica lançamento na API', detalhe(pCont));
  const pEst = await req(contas.estagiaria, 'publicar', lanc('E1', '2026-01-12', [linha('6224', 3000, 0), linha('2211', 0, 3000)]));
  check(pEst.status === 403 && pEst.json.erro === 'sem_permissao_contabilidade', 'estagiária não acede à contabilidade na API', `HTTP ${pEst.status} ${String(pEst.json.erro || '')}`);
  const pVer = await req(contas.ver, 'publicar', lanc('V1', '2026-01-12', [linha('6224', 3000, 0), linha('2211', 0, 3000)]));
  check(pVer.status === 403 && pVer.json.erro === 'sem_permissao_edicao_contabilidade', 'cargo só leitura não edita na API', `HTTP ${pVer.status} ${String(pVer.json.erro || '')}`);
  const pEdita = await req(contas.edita, 'publicar', lanc('D1', '2026-01-12', [linha('642', 4000, 0), linha('438', 0, 4000)]));
  check(pEdita.status === 200, 'cargo personalizado com editar-contabilidade publica na API', detalhe(pEdita));
  const rCont = await req(contas.contabilista, 'restaurar', undefined, { backup: '{}' });
  check(rCont.status === 403 && rCont.json.erro === 'sem_permissao_restauro', 'contabilista não restaura', `HTTP ${rCont.status} ${String(rCont.json.erro || '')}`);
  const rEdita = await req(contas.edita, 'restaurar', undefined, { backup: '{}' });
  check(rEdita.status === 403 && rEdita.json.erro === 'sem_permissao_restauro', 'cargo de edição não restaura', `HTTP ${rEdita.status} ${String(rEdita.json.erro || '')}`);
  const semSessao = await req(null, 'publicar', lanc('X1', '2026-01-12', [linha('6224', 3000, 0), linha('2211', 0, 3000)]));
  check(semSessao.status === 401, 'API recusa pedido sem sessão autenticada', `HTTP ${semSessao.status}`);

  // Restauro válido pelo admin (usa o estado devolvido pela API).
  const contabAtual = pEdita.json.contab as Record<string, unknown> | undefined;
  if (contabAtual) {
    const backup = JSON.stringify({ formato: 'estudo360-contabilidade-backup', versao: 1, exportadoEm: new Date().toISOString(), contabilidade: contabAtual });
    const rAdmin = await req(contas.admin, 'restaurar', undefined, { backup });
    check(rAdmin.status === 200, 'admin restaura uma cópia válida na API (reset=1)', `HTTP ${rAdmin.status}`);
  } else {
    check(false, 'admin restaura uma cópia válida na API (reset=1)', 'resposta sem estado contabilístico');
  }

  // Leituras pela API (substituem as leituras diretas às regras Firestore).
  const gAdmin = await obter(contas.admin.token, gid, emp);
  const estado = gAdmin.json as {
    config?: unknown; lancamentos?: unknown[]; auditoria?: unknown[]; fechos?: Record<string, unknown>;
    rev?: number; reset?: number;
  };
  check(gAdmin.status === 200 && !!estado.config && Array.isArray(estado.lancamentos)
    && Array.isArray(estado.auditoria) && !!estado.fechos && typeof estado.rev === 'number',
  'admin lê o estado completo (GET /api/contabilidade)', `HTTP ${gAdmin.status} rev ${String(estado.rev ?? '?')}`);
  const gCont = await obter(contas.contabilista.token, gid, emp);
  check(gCont.status === 200, 'contabilista lê contabilidade na API', `HTTP ${gCont.status}`);
  const gEst = await obter(contas.estagiaria.token, gid, emp);
  check(gEst.status === 403 && gEst.json.erro === 'sem_permissao_contabilidade', 'estagiária não lê contabilidade na API', `HTTP ${gEst.status}`);
  const gVer = await obter(contas.ver.token, gid, emp);
  check(gVer.status === 200, 'cargo só leitura lê contabilidade na API', `HTTP ${gVer.status}`);
  const gEdita = await obter(contas.edita.token, gid, emp);
  check(gEdita.status === 200, 'cargo de edição lê contabilidade na API', `HTTP ${gEdita.status}`);

  const gSem = await obter(null, gid, emp);
  check(gSem.status === 401, 'leitura sem sessão é recusada', `HTTP ${gSem.status}`);
  const delta = await obter(contas.admin.token, gid, emp, Number(estado.rev ?? 0));
  const deltaJson = delta.json as { lancamentos?: unknown[]; auditoria?: unknown[]; reset?: number };
  check(delta.status === 200 && Array.isArray(deltaJson.lancamentos) && deltaJson.lancamentos.length === 0
    && Array.isArray(deltaJson.auditoria) && deltaJson.auditoria.length === 0 && deltaJson.reset === 0,
  'delta desde=rev atual não devolve linhas antigas', `HTTP ${delta.status} reset ${String(deltaJson.reset)}`);

  const movimentos = await contarLancamentos(emp);
  check(movimentos.total === 3, 'livro na D1 tem exatamente 3 movimentos (tentativas recusadas não gravaram)', `${movimentos.total}`);
  const acoes = await acoesAuditoria(emp);
  check(acoes.includes('restaurar_backup'), 'trilha de auditoria na D1 registou o restauro', `${acoes.length} eventos`);

  // ── c) concorrência com duas sessões reais ────────────────────────────────
  const empC = empresas.concurrencia;
  const reqC = (token: string, action: string, payload?: unknown) =>
    api('POST', token, { gabineteId: gid, empresaId: empC, action, ...(payload !== undefined ? { payload } : {}) });
  const cfgC = await reqC(contas.admin.token, 'configurar', config);
  const abC = await reqC(contas.admin.token, 'abertura', { '121': { debito: 1_000_000, credito: 0 }, '511': { debito: 0, credito: 1_000_000 } });
  check(cfgC.status === 200 && abC.status === 200, 'empresa de concorrência preparada', `config HTTP ${cfgC.status}, abertura HTTP ${abC.status}`);

  const sessaoA = await signInAuthPassword(env, contas.admin.email, password);
  const sessaoB = await signInAuthPassword(env, contas.contabilista.email, password);
  if (!sessaoA?.idToken || !sessaoB?.idToken) throw new Error('não foi possível abrir as duas sessões reais');
  const [concA, concB] = await Promise.all([
    api('POST', sessaoA.idToken, { gabineteId: gid, empresaId: empC, action: 'publicar', payload: lanc('CONC-A', '2026-01-20', [linha('6224', 5000, 0), linha('2211', 0, 5000)]) }),
    api('POST', sessaoB.idToken, { gabineteId: gid, empresaId: empC, action: 'publicar', payload: lanc('CONC-B', '2026-01-20', [linha('632', 7000, 0), linha('2312', 0, 7000)]) }),
  ]);
  check(concA.status === 200 && concB.status === 200, 'duas sessões publicam em simultâneo (sem perder nenhum)', `${detalhe(concA)} | ${detalhe(concB)}`);
  const movC = await contarLancamentos(empC);
  check(movC.total === 2 && movC.transacoes.has('2026-01-20 G CONC-A') && movC.transacoes.has('2026-01-20 G CONC-B'),
    'concorrência: os dois movimentos ficaram gravados na D1 (nenhum se perdeu)', `${movC.total} movimento(s)`);
  const acoesC = await acoesAuditoria(empC);
  check(acoesC.filter((a) => a === 'publicar_lancamento').length === 2, 'concorrência: auditoria na D1 regista as duas publicações', `${acoesC.length} eventos`);
} catch (error) {
  failCount++;
  console.error('✗ exceção no ensaio:', (error as Error)?.message || String(error));
} finally {
  // Limpeza: apaga os dados temporários e as contas criadas; falhas contam.
  let apagados = 0;
  let falhasLimpeza = 0;
  try {
    const r = await limparD1();
    apagados = r.apagados;
    falhasLimpeza += r.falhas;
  } catch {
    falhasLimpeza++;
  }
  let contasApagadas = 0;
  for (const uid of uidsCriados) {
    try { await deleteAuthUser(env, uid); contasApagadas++; } catch { falhasLimpeza++; }
  }
  console.log(`Limpeza D1: ${apagados} linha(s) removida(s), ${contasApagadas}/${uidsCriados.length} conta(s) temporária(s) removida(s)${falhasLimpeza ? ` — ${falhasLimpeza} falha(s) de limpeza` : ''}.`);
  if (falhasLimpeza) failCount++;
}

console.log(`\nRESULTADO: ${okCount} verificação(ões) passaram, ${failCount} falharam.`);
process.exit(failCount ? 1 : 0);
