/**
 * Ensaio de aceitação SVAT em produção — variante Firestore (stack atual até
 * ao cutover; requisitos a e c da Portaria 293/2017). Para a variante D1 ver
 * `scripts/svat-aceitacao-d1.ts`.
 *
 * Cria contas reais temporárias (admin/dono, contabilista, estagiária e dois
 * cargos personalizados — só leitura e edição), um gabinete isolado e duas
 * empresas de teste; exercita a API `/api/contabilidade` e as regras do
 * Firestore; testa concorrência com duas sessões reais; e limpa tudo no fim.
 *
 * Requer FIREBASE_SERVICE_ACCOUNT_JSON (segredo do GitHub Actions).
 * Uso: node --import tsx scripts/svat-aceitacao.ts
 */
import crypto from 'node:crypto';
import {
  createAuthUser,
  deleteAuthUser,
  deleteFirestoreDoc,
  firestoreList,
  patchFirestoreDoc,
  signInAuthPassword,
} from '../functions/_firebaseAdmin';

type Env = Record<string, unknown>;
const SERVICE_JSON = String(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '');
const API_BASE = String(process.env.SVAT_API_BASE || 'https://estudo360.pt').replace(/\/$/, '');
const PROJECT = 'estudo360-app';
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
if (!SERVICE_JSON) {
  console.error('Falta FIREBASE_SERVICE_ACCOUNT_JSON.');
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
async function api(token: string | null, body: unknown): Promise<ApiRes> {
  const res = await fetch(`${API_BASE}/api/contabilidade`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({})) as Record<string, unknown>;
  return { status: res.status, json };
}

async function fsGet(token: string, path: string): Promise<number> {
  const res = await fetch(`${FS_BASE}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  return res.status;
}

async function fsPatch(token: string, path: string, fields: Record<string, unknown>): Promise<number> {
  const res = await fetch(`${FS_BASE}/${path}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return res.status;
}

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
    // Se a conta ficou parcialmente criada (ex.: falha ao definir claims), tentar limpar.
    await deleteAuthUser(env, uid).catch(() => {});
    throw e;
  }
  uidsCriados.push(uid);
  const login = await signInAuthPassword(env, email, password);
  if (!login?.idToken) throw new Error(`login falhou para ${papel}`);
  return { papel, uid, email, token: login.idToken, role };
}

async function limparEmpresa(empresaId: string) {
  const base = `gabinete/${gid}/contabilidade/${empresaId}`;
  let apagados = 0;
  let falhas = 0;
  for (const col of ['lancamentos', 'auditoria', 'fechos']) {
    let docs: Array<{ path: string; data: Record<string, unknown> }> = [];
    try {
      docs = await firestoreList(env, `${base}/${col}`);
    } catch {
      falhas++;
      continue;
    }
    for (const d of docs) {
      if (!d.path) continue;
      try { await deleteFirestoreDoc(env, d.path); apagados++; } catch { falhas++; }
    }
  }
  try { await deleteFirestoreDoc(env, base); } catch { falhas++; }
  return { apagados, falhas };
}

try {
  console.log(`Ensaio SVAT em ${API_BASE} — gabinete temporário ${gid}`);
  contas.admin = await criarConta('admin', 'admin');
  contas.contabilista = await criarConta('contabilista', 'contabilista');
  contas.estagiaria = await criarConta('estagiaria', 'estagiaria');
  contas.ver = await criarConta('ver', 'custom:svat_ver');
  contas.edita = await criarConta('edita', 'custom:svat_edita');

  const now = Date.now();
  const members: Record<string, { role: string; email: string; addedAt: number }> = {};
  for (const c of Object.values(contas)) members[c.uid] = { role: c.role, email: c.email, addedAt: now };
  await patchFirestoreDoc(env, `gabinetes/${gid}`, {
    id: gid,
    nome: 'Gabinete Aceitação SVAT',
    ownerUid: contas.admin.uid,
    ownerEmail: contas.admin.email,
    createdAt: now,
    updatedAt: now,
    memberUids: Object.keys(members),
    members,
    customRoles: {
      'custom:svat_ver': { nome: 'Contabilidade — só leitura', permissoes: ['ver-contabilidade'], createdAt: now },
      'custom:svat_edita': { nome: 'Contabilidade — edição', permissoes: ['editar-contabilidade'], createdAt: now },
    },
  });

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
  const base = `gabinete/${gid}/contabilidade/${emp}`;
  const req = (conta: Conta | null, action: string, payload?: unknown, extra: Record<string, unknown> = {}) =>
    api(conta?.token || null, { gabineteId: gid, empresaId: emp, action, ...(payload !== undefined ? { payload } : {}), ...extra });
  const detalhe = (r: ApiRes) => `HTTP ${r.status}${r.json.erro ? ` ${String(r.json.erro)}` : ''}${Array.isArray(r.json.erros) && r.json.erros.length ? ` — ${(r.json.erros as unknown[]).slice(0, 2).map(String).join('; ')}` : ''}`;
  const lanc = (docArquivo: string, dia: string, linhas: unknown[], descricao = 'Movimento de teste SVAT') =>
    ({ diarioId: 'G', dataDocumento: dia, dataMovimento: dia, docArquivo, descricao, linhas });
  const linha = (contaId: string, debito: number, credito: number) => ({ contaId, debito, credito, descricao: 'Teste SVAT' });

  // ── a) perfis: API e regras Firestore ─────────────────────────────────────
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
    check(rAdmin.status === 200, 'admin restaura uma cópia válida na API', `HTTP ${rAdmin.status}`);
  } else {
    check(false, 'admin restaura uma cópia válida na API', 'resposta sem estado contabilístico');
  }

  // Leituras diretas ao Firestore (regras publicadas).
  const leituras: Array<[string, Conta, number[]]> = [
    ['admin lê contabilidade no Firestore', contas.admin, [200]],
    ['contabilista lê contabilidade no Firestore', contas.contabilista, [200]],
    ['estagiária não lê contabilidade no Firestore', contas.estagiaria, [403]],
    ['cargo só leitura lê contabilidade no Firestore', contas.ver, [200]],
    ['cargo de edição lê contabilidade no Firestore', contas.edita, [200]],
  ];
  for (const [label, conta, esperados] of leituras) {
    const status = await fsGet(conta.token, base);
    check(esperados.includes(status), label, `HTTP ${status}`);
  }
  const escrita = await fsPatch(contas.admin.token, base, { hack: { stringValue: 'x' } });
  check(escrita === 403, 'escrita direta ao Firestore é negada mesmo ao admin', `HTTP ${escrita}`);
  const semTokenLeitura = await fsGet('', base);
  check(semTokenLeitura === 401 || semTokenLeitura === 403, 'leitura sem sessão ao Firestore é negada', `HTTP ${semTokenLeitura}`);

  const lancDocs = await firestoreList(env, `${base}/lancamentos`);
  const auditDocs = await firestoreList(env, `${base}/auditoria`);
  check(lancDocs.length === 3, 'livro tem exatamente 3 movimentos (tentativas recusadas não gravaram)', `${lancDocs.length}`);
  check(auditDocs.some((d) => d.data.acao === 'restaurar_backup'), 'trilha de auditoria registou o restauro');

  // ── c) concorrência com duas sessões reais ────────────────────────────────
  const empC = empresas.concurrencia;
  const baseC = `gabinete/${gid}/contabilidade/${empC}`;
  const reqC = (token: string, action: string, payload?: unknown) =>
    api(token, { gabineteId: gid, empresaId: empC, action, ...(payload !== undefined ? { payload } : {}) });
  const cfgC = await reqC(contas.admin.token, 'configurar', config);
  const abC = await reqC(contas.admin.token, 'abertura', { '121': { debito: 1_000_000, credito: 0 }, '511': { debito: 0, credito: 1_000_000 } });
  check(cfgC.status === 200 && abC.status === 200, 'empresa de concorrência preparada', `config HTTP ${cfgC.status}, abertura HTTP ${abC.status}`);

  const sessaoA = await signInAuthPassword(env, contas.admin.email, password);
  const sessaoB = await signInAuthPassword(env, contas.contabilista.email, password);
  if (!sessaoA?.idToken || !sessaoB?.idToken) throw new Error('não foi possível abrir as duas sessões reais');
  const [concA, concB] = await Promise.all([
    api(sessaoA.idToken, { gabineteId: gid, empresaId: empC, action: 'publicar', payload: lanc('CONC-A', '2026-01-20', [linha('6224', 5000, 0), linha('2211', 0, 5000)]) }),
    api(sessaoB.idToken, { gabineteId: gid, empresaId: empC, action: 'publicar', payload: lanc('CONC-B', '2026-01-20', [linha('632', 7000, 0), linha('2312', 0, 7000)]) }),
  ]);
  check(concA.status === 200 && concB.status === 200, 'duas sessões publicam em simultâneo (sem perder nenhum)', `${detalhe(concA)} | ${detalhe(concB)}`);
  const docsC = await firestoreList(env, `${baseC}/lancamentos`);
  const tids = new Set(docsC.map((d) => String(d.data.transactionId || '')));
  check(docsC.length === 2 && tids.has('2026-01-20 G CONC-A') && tids.has('2026-01-20 G CONC-B'),
    'concorrência: os dois movimentos ficaram gravados (nenhum se perdeu)', `${docsC.length} movimento(s)`);
  const auditC = await firestoreList(env, `${baseC}/auditoria`);
  check(auditC.filter((d) => d.data.acao === 'publicar_lancamento').length === 2, 'concorrência: auditoria regista as duas publicações');
} catch (error) {
  failCount++;
  console.error('✗ exceção no ensaio:', (error as Error)?.message || String(error));
} finally {
  // Limpeza: apaga os dados temporários e as contas criadas; falhas contam.
  let apagados = 0;
  let falhasLimpeza = 0;
  for (const empresaId of Object.values(empresas)) {
    const r = await limparEmpresa(empresaId);
    apagados += r.apagados;
    falhasLimpeza += r.falhas;
  }
  try { await deleteFirestoreDoc(env, `gabinetes/${gid}`); } catch { falhasLimpeza++; }
  let contasApagadas = 0;
  for (const uid of uidsCriados) {
    try { await deleteAuthUser(env, uid); contasApagadas++; } catch { falhasLimpeza++; }
  }
  console.log(`Limpeza: ${apagados} documento(s) de contabilidade, gabinete e ${contasApagadas}/${uidsCriados.length} conta(s) temporária(s) removidos${falhasLimpeza ? ` — ${falhasLimpeza} falha(s) de limpeza` : ''}.`);
  if (falhasLimpeza) failCount++;
}

console.log(`\nRESULTADO: ${okCount} verificação(ões) passaram, ${failCount} falharam.`);
process.exit(failCount ? 1 : 0);
