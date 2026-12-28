#!/usr/bin/env node
/**
 * Harness de verificacao do Estudo 360 para Windows/PowerShell (tambem corre em macOS/Linux).
 *
 * Etapas:
 *   1. Ficheiros criticos        - existem e nao estao vazios
 *   2. Lint                      - npm run lint (tsc --noEmit)
 *   3. Gates                     - scripts/verificar-gates.ts (permissoes, privacidade, auth, simuladores)
 *   4. Testes TS                 - todos os *.test.ts (node --import tsx), em paralelo
 *   5. Segredos e PII            - audit:segredos + logs + console.* em codigo de producao
 *   6. Build                     - npm run build
 *   7. version.json e artefactos - buildId == commit, timestamp, bundle, dist sem segredos
 *
 * Uso: node scripts/verificar-tudo.mjs [--workers=N] [--timeout=SEG] [--etapas=a,b] [--testes=TEXTO] [--verbose]
 * Sai com codigo 0 se tudo passar, 1 se alguma etapa falhar, 2 em erro de argumentos.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ─────────────────────────── argumentos ───────────────────────────

const ETAPAS_VALIDAS = ['ficheiros', 'lint', 'gates', 'testes', 'segredos', 'build', 'versao'];

function ajuda() {
  console.log(`Uso: node scripts/verificar-tudo.mjs [opcoes]

  --workers=N      ficheiros de teste em paralelo (defeito: 4)
  --timeout=SEG    tempo maximo por ficheiro de teste, em segundos (defeito: 600)
  --etapas=a,b     correr so estas etapas: ${ETAPAS_VALIDAS.join(', ')}
  --testes=TEXTO   correr so os testes cujo caminho contem TEXTO (com --etapas=testes ou na lista)
  --verbose        mostrar a saida completa das etapas que falham
  --help           mostrar esta ajuda

Exemplos:
  npm run verificar
  node scripts/verificar-tudo.mjs --workers=6
  node scripts/verificar-tudo.mjs --etapas=segredos,gates
  node scripts/verificar-tudo.mjs --etapas=testes --testes=cofreCrypto`);
}

function erroArgs(msg) {
  console.error(`Erro: ${msg}`);
  console.error('Use --help para ver as opcoes.');
  process.exit(2);
}

function parseArgs(argv) {
  const opcoes = {
    workers: Math.min(4, Math.max(1, os.availableParallelism() - 1)),
    timeout: 600,
    etapas: [...ETAPAS_VALIDAS],
    testes: '',
    verbose: false,
  };
  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') { ajuda(); process.exit(0); }
    else if (arg === '--verbose' || arg === '-v') opcoes.verbose = true;
    else if (arg.startsWith('--workers=')) {
      const n = Number(arg.slice('--workers='.length));
      if (!Number.isInteger(n) || n < 1 || n > 16) erroArgs('--workers tem de ser um inteiro entre 1 e 16');
      opcoes.workers = n;
    } else if (arg.startsWith('--timeout=')) {
      const n = Number(arg.slice('--timeout='.length));
      if (!Number.isFinite(n) || n < 5) erroArgs('--timeout tem de ser um numero de segundos >= 5');
      opcoes.timeout = n;
    } else if (arg.startsWith('--etapas=')) {
      const lista = arg.slice('--etapas='.length).split(',').map((s) => s.trim()).filter(Boolean);
      if (!lista.length) erroArgs('--etapas esta vazio');
      const invalidas = lista.filter((e) => !ETAPAS_VALIDAS.includes(e));
      if (invalidas.length) erroArgs(`etapa desconhecida: ${invalidas.join(', ')} (validas: ${ETAPAS_VALIDAS.join(', ')})`);
      opcoes.etapas = ETAPAS_VALIDAS.filter((e) => lista.includes(e));
    } else if (arg.startsWith('--testes=')) {
      opcoes.testes = arg.slice('--testes='.length).trim();
    } else {
      erroArgs(`argumento desconhecido: ${arg}`);
    }
  }
  return opcoes;
}

// ─────────────────────────── utilitarios ───────────────────────────

const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;

function limpar(texto) {
  return String(texto).replace(ANSI_RE, '').replace(/\r\n?/g, '\n');
}

/** Nunca imprimir segredos mesmo que um subprocesso os tente mostrar. */
function redigir(texto) {
  return String(texto)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[CHAVE PRIVADA REDIGIDA]')
    .replace(/((?:client[_-]?secret|access[_-]?token|refresh[_-]?token|api[_-]?secret|webhook[_-]?secret)\s*[:=]\s*["'`])[^"'`\s]{8,}(["'`])/gi, '$1***$2');
}

function formatarDur(ms) {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${Math.round(s - m * 60)}s`;
}

function ultimasLinhas(texto, n) {
  const linhas = redigir(texto).split('\n').map((l) => l.replace(/\s+$/, ''));
  while (linhas.length && linhas[linhas.length - 1] === '') linhas.pop();
  return linhas.slice(-n);
}

function saidaFalha(texto, opcoes, n) {
  const linhas = opcoes.verbose ? redigir(texto).split('\n') : ultimasLinhas(texto, n);
  return linhas.map((l) => `  ${l}`);
}

function git(args) {
  try {
    const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true });
    return r.status === 0 ? String(r.stdout).trim() : null;
  } catch {
    return null;
  }
}

function listarFicheiros(dirRel, filtro) {
  const out = [];
  const base = path.join(ROOT, dirRel);
  if (!existsSync(base)) return out;
  const walk = (dir) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (ent.name !== 'node_modules') walk(abs); }
      else if (ent.isFile() && filtro(abs, ent.name)) out.push(abs);
    }
  };
  walk(base);
  return out;
}

function rel(abs) {
  return path.relative(ROOT, abs).split(path.sep).join('/');
}

// ─────────────────────────── processos ───────────────────────────

const ativos = new Set();

function matarArvore(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try { spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ja morreu */ }
  } else {
    try { child.kill('SIGKILL'); } catch { /* ja morreu */ }
  }
}

function runProcess(cmd, args, { timeoutMs = 0, cwd = ROOT, shell = false } = {}) {
  return new Promise((resolve) => {
    const inicio = Date.now();
    let out = '';
    let timedOut = false;
    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        shell,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      resolve({ code: -1, timedOut: false, output: '', durationMs: 0, error: String(e && e.message || e) });
      return;
    }
    ativos.add(child);
    const juntar = (buf) => {
      out += buf.toString('utf8');
      // Guardar so o fim: chega para diagnosticar e evita memoria a crescer sem limite.
      if (out.length > 600_000) out = out.slice(-400_000);
    };
    child.stdout.on('data', juntar);
    child.stderr.on('data', juntar);
    let timer = null;
    if (timeoutMs > 0) {
      timer = setTimeout(() => { timedOut = true; matarArvore(child); }, timeoutMs);
    }
    let terminado = false;
    const terminar = (code, error) => {
      if (terminado) return;
      terminado = true;
      if (timer) clearTimeout(timer);
      ativos.delete(child);
      resolve({
        code: typeof code === 'number' ? code : (timedOut ? 124 : 1),
        timedOut,
        output: limpar(out),
        durationMs: Date.now() - inicio,
        error,
      });
    };
    child.on('error', (err) => terminar(-1, String(err && err.message || err)));
    child.on('close', (code) => terminar(code));
  });
}

function comandoNpm() {
  const candidatos = [
    path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(path.dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidatos) if (existsSync(c)) return { cmd: process.execPath, args: [c], shell: false };
  // Ultimo recurso: npm do PATH (no Windows precisa de shell para .cmd).
  return { cmd: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: [], shell: process.platform === 'win32' };
}

function runNpm(args, timeoutMs) {
  const n = comandoNpm();
  return runProcess(n.cmd, [...n.args, ...args], { timeoutMs, shell: n.shell });
}

// ─────────────────────────── etapas ───────────────────────────

function etapaFicheiros(opcoes) {
  const obrigatorios = [
    'package.json', 'package-lock.json', 'tsconfig.json', 'vite.config.ts', 'vite-plugin-version.ts', 'index.html',
    'src/main.tsx', 'src/App.tsx',
    'src/lib/permissions.ts', 'src/lib/simRequired.ts', 'src/lib/layaGate.ts', 'src/lib/version-checker.ts', 'src/lib/audit.ts',
    'src/components/SimGateBar.tsx',
    'functions/_auth.ts', 'functions/_adminAuth.ts', 'functions/_equipaAccess.ts', 'functions/_privacidade.ts',
    'firestore.rules', 'public/_headers', 'public/_redirects',
    '.github/workflows/deploy.yml', 'scripts/audit-segredos.mjs', 'scripts/verificar-gates.ts',
  ];
  const falhas = [];
  for (const f of obrigatorios) {
    const abs = path.join(ROOT, f);
    if (!existsSync(abs)) { falhas.push(`em falta: ${f}`); continue; }
    let info;
    try { info = statSync(abs); } catch { falhas.push(`ilegivel: ${f}`); continue; }
    if (!info.isFile() || info.size === 0) falhas.push(`vazio ou nao e ficheiro: ${f}`);
  }
  // Testes tem de existir pelo menos um em cada grupo que o npm test promete.
  const grupos = [
    ['src/lib', (n) => n.endsWith('.test.ts')],
    ['src/lib/deck', (n) => n.endsWith('.test.ts')],
    ['src/lib/contabilidade', (n) => n.endsWith('.test.ts')],
    ['functions', (n) => n.endsWith('.test.ts')],
  ];
  for (const [dir, filtro] of grupos) {
    const abs = path.join(ROOT, dir);
    const n = existsSync(abs) ? readdirSync(abs, { withFileTypes: true }).filter((e) => e.isFile() && filtro(e.name)).length : 0;
    if (n === 0) falhas.push(`nenhum *.test.ts em ${dir}/`);
  }
  if (falhas.length) return { ok: false, detalhe: `${falhas.length} problema(s)`, falhas };
  return { ok: true, detalhe: `${obrigatorios.length} ficheiros e 4 grupos de testes presentes` };
}

async function etapaLint(opcoes) {
  const r = await runNpm(['run', 'lint'], 300_000);
  if (r.timedOut) return { ok: false, detalhe: 'timeout', falhas: ['npm run lint excedeu 300s'] };
  if (r.code !== 0) {
    return { ok: false, detalhe: `falhou (codigo ${r.code})`, falhas: [`npm run lint falhou (codigo ${r.code}${r.error ? `, ${r.error}` : ''})`, ...saidaFalha(r.output, opcoes, 40)] };
  }
  return { ok: true, detalhe: 'tsc --noEmit sem erros' };
}

async function etapaGates(opcoes) {
  const r = await runProcess(process.execPath, ['--import', 'tsx', 'scripts/verificar-gates.ts'], { timeoutMs: 120_000 });
  if (r.timedOut) return { ok: false, detalhe: 'timeout', falhas: ['verificar-gates.ts excedeu 120s'] };
  if (r.code !== 0) {
    const falhasGate = r.output.split('\n').filter((l) => /^FAIL /.test(l));
    return {
      ok: false,
      detalhe: `${falhasGate.length || '?'} gate(s) falharam`,
      falhas: [...falhasGate.map((l) => `  ${l}`), ...saidaFalha(r.output, opcoes, 30)],
    };
  }
  const n = (r.output.match(/^PASS /gm) || []).length;
  return { ok: true, detalhe: `${n} verificacoes de gates` };
}

const GRUPOS_TESTES = ['src/lib', 'src/lib/deck', 'src/lib/contabilidade', 'functions'];

function descobrirTestes(filtro) {
  const vistos = new Set();
  const out = [];
  for (const dir of GRUPOS_TESTES) {
    const abs = path.join(ROOT, dir);
    if (!existsSync(abs)) continue;
    for (const ent of readdirSync(abs, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.test.ts')) continue;
      const r = `${dir}/${ent.name}`;
      if (vistos.has(r)) continue;
      if (filtro && !r.toLowerCase().includes(filtro.toLowerCase())) continue;
      vistos.add(r);
      out.push(r);
    }
  }
  return out.sort();
}

function contarCasos(texto) {
  const pegar = (rotulo) => {
    const m = texto.match(new RegExp(`^\\s*(?:ℹ|#)\\s*${rotulo}\\s+(\\d+)\\s*$`, 'm'));
    return m ? Number(m[1]) : 0;
  };
  return { tests: pegar('tests'), pass: pegar('pass'), fail: pegar('fail') };
}

async function etapaTestes(opcoes) {
  const lista = descobrirTestes(opcoes.testes);
  if (!lista.length) {
    return { ok: false, detalhe: '0 ficheiros', falhas: [opcoes.testes ? `nenhum teste corresponde a "${opcoes.testes}"` : 'nenhum ficheiro *.test.ts encontrado'] };
  }
  const resultados = new Array(lista.length);
  let proximo = 0;
  let concluidos = 0;
  let pass = 0;
  let fail = 0;
  const inicio = Date.now();
  const relogio = setInterval(() => {
    console.log(`      ... testes: ${concluidos}/${lista.length} concluidos (${pass} PASS, ${fail} FAIL) - ${formatarDur(Date.now() - inicio)}`);
  }, 20_000);

  const trabalhador = async () => {
    while (true) {
      const i = proximo++;
      if (i >= lista.length) return;
      const r = await runProcess(process.execPath, ['--import', 'tsx', lista[i]], { timeoutMs: opcoes.timeout * 1000 });
      const cont = contarCasos(r.output);
      const falhou = r.timedOut || r.code !== 0 || cont.fail > 0;
      resultados[i] = { rel: lista[i], ...r, cont, falhou };
      concluidos++;
      if (falhou) fail++; else pass++;
    }
  };

  try {
    await Promise.all(Array.from({ length: Math.min(opcoes.workers, lista.length) }, () => trabalhador()));
  } finally {
    clearInterval(relogio);
  }

  let casosTotal = 0;
  let casosPass = 0;
  let casosFail = 0;
  for (const r of resultados) {
    casosTotal += r.cont.tests;
    casosPass += r.cont.pass;
    casosFail += r.cont.fail;
  }

  const falhas = [];
  for (const r of resultados) {
    if (!r.falhou) continue;
    const motivo = r.timedOut
      ? `timeout apos ${opcoes.timeout}s`
      : `codigo de saida ${r.code}${r.error ? ` (${r.error})` : ''}`;
    falhas.push(`FALHOU ${r.rel} - ${motivo} (${formatarDur(r.durationMs)})`);
    const linhas = r.output.trim() ? saidaFalha(r.output, opcoes, 25) : ['  (sem saida)'];
    falhas.push(...linhas);
    falhas.push('');
  }

  const detalheCasos = casosTotal > 0 ? `; ${casosTotal} casos (${casosPass} ok, ${casosFail} falhas)` : '';
  const detalhe = `${pass}/${lista.length} ficheiros PASS${detalheCasos}`;
  if (falhas.length) falhas.pop(); // ultima linha em branco
  return { ok: fail === 0, detalhe, falhas };
}

const PADROES_LOG = [
  { nome: 'chave privada PEM', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  { nome: 'segredo OAuth literal', re: /(?:client[_-]?secret|clientSecret)\s*[:=]\s*["'`][^"'`\s]{16,}["'`]/i },
  { nome: 'token literal', re: /(?:access[_-]?token|refresh[_-]?token|api[_-]?secret|webhook[_-]?secret)\s*[:=]\s*["'`][A-Za-z0-9_./+=-]{24,}["'`]/i },
  { nome: 'conta de servico em JSON', re: /FIREBASE_SERVICE_ACCOUNT_JSON\s*=\s*["'`]?\s*\{\s*["']type["']\s*:\s*["']service_account["']/i },
  { nome: 'Bearer token', re: /Bearer\s+[A-Za-z0-9._~+/-]{24,}/ },
  { nome: 'email (PII)', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  { nome: 'NIF/telefone com 9 digitos (PII)', re: /(?<!\d)\d{9}(?!\d)/ },
  { nome: 'IBAN (PII)', re: /\bPT\d{2}(?:[ ]?\d{4}){5}(?:[ ]?\d{1,3})\b/i },
];

const RE_CONSOLE = /console\s*\.\s*(?:log|info|warn|error|debug|trace|dir|table|exception)\s*\(/g;
const RE_IDENT_SENSIVEL = /(?<![A-Za-z0-9_$])(nif|nipc|nib|iban|password|passwd|senha|palavraPasse|token|accessToken|refreshToken|secret|apiKey|api_key|authorization|email|telemovel|telefone|morada|saftXml)(?![A-Za-z0-9_$])/i;

/** Remove texto de strings e comentarios, mantendo expressoes ${...} de template literals. */
function codigoDoConsole(trecho) {
  let s = trecho.replace(/\/\/[^\n]*/g, ' ');
  s = s.replace(/'(?:[^'\\]|\\.)*'/g, "''").replace(/"(?:[^"\\]|\\.)*"/g, '""');
  s = s.replace(/`(?:[^`\\]|\\.)*`/g, (m) => '`' + (m.match(/\$\{[^}]*\}/g) || []).join(' ') + '`');
  return s;
}

function scanearConsole(texto) {
  const achados = [];
  RE_CONSOLE.lastIndex = 0;
  let m;
  while ((m = RE_CONSOLE.exec(texto)) !== null) {
    let trecho = texto.slice(m.index, Math.min(texto.length, m.index + 500));
    const fimParenteses = trecho.indexOf(');');
    const fimLinha = trecho.indexOf('\n');
    if (fimParenteses !== -1) trecho = trecho.slice(0, fimParenteses + 2);
    else if (fimLinha !== -1) trecho = trecho.slice(0, fimLinha);
    const codigo = codigoDoConsole(trecho);
    const sens = RE_IDENT_SENSIVEL.exec(codigo);
    if (sens) {
      const linha = texto.slice(0, m.index).split('\n').length;
      achados.push({ linha, ident: sens[1] });
    }
  }
  return achados;
}

async function etapaSegredos(opcoes) {
  const falhas = [];
  let detalhes = [];

  // 5a. Scanner oficial do repo (segredos literais em ficheiros versionaveis).
  const audit = await runProcess(process.execPath, ['scripts/audit-segredos.mjs'], { timeoutMs: 120_000 });
  if (audit.timedOut) falhas.push('audit-segredos.mjs excedeu 120s');
  else if (audit.code !== 0) {
    falhas.push(`audit-segredos.mjs falhou (codigo ${audit.code})`);
    falhas.push(...saidaFalha(audit.output, opcoes, 40));
  } else detalhes.push('audit:segredos OK');

  // 5b. Nomes de ficheiros sensiveis versionados (audit-segredos ignora .env/.pem/.key).
  const trackedRaw = git(['ls-files', '-z']);
  if (trackedRaw === null) {
    falhas.push('git ls-files falhou: nao foi possivel verificar ficheiros versionados');
  } else {
    const tracked = trackedRaw.split('\0').filter(Boolean);
    const sensiveis = tracked.filter((f) => {
      if (f === '.env.example') return false;
      return /(^|\/)(\.env($|\.)|\.dev\.vars$)/.test(f) || /\.(pem|key|p12|pfx|jks)$/i.test(f) || /service[-_]?account.*\.json$/i.test(f);
    });
    for (const f of sensiveis) falhas.push(`ficheiro sensivel versionado: ${f}`);
    detalhes.push(`${tracked.length} ficheiros versionados`);
  }

  // 5c. Logs guardados no repo (docs/logs/*.log): nunca podem ter segredos nem PII.
  const logs = listarFicheiros('docs/logs', (_abs, nome) => /\.log$/i.test(nome));
  for (const abs of logs) {
    let texto;
    try { texto = readFileSync(abs, 'utf8'); } catch { falhas.push(`log ilegivel: ${rel(abs)}`); continue; }
    const linhas = texto.split(/\r?\n/);
    for (let i = 0; i < linhas.length; i++) {
      for (const p of PADROES_LOG) {
        if (p.re.test(linhas[i])) falhas.push(`${rel(abs)}:${i + 1} ${p.nome}`);
      }
    }
  }
  detalhes.push(`${logs.length} log(s) em docs/logs verificados`);

  // 5d. console.* em codigo de producao nao pode levar identificadores de PII/segredos.
  const fontes = [
    ...listarFicheiros('src', (_abs, nome) => /\.(ts|tsx)$/.test(nome) && !/\.test\.(ts|tsx)$/.test(nome) && !/\.d\.ts$/.test(nome)),
    ...listarFicheiros('functions', (abs, nome) => /\.ts$/.test(nome) && !/\.test\.ts$/.test(nome) && path.dirname(abs) === path.join(ROOT, 'functions')),
  ];
  for (const abs of fontes) {
    let texto;
    try { texto = readFileSync(abs, 'utf8'); } catch { continue; }
    for (const a of scanearConsole(texto)) {
      falhas.push(`${rel(abs)}:${a.linha} console.* pode expor "${a.ident}"`);
    }
  }
  detalhes.push(`${fontes.length} fontes de producao sem console.* com PII/segredos`);

  return {
    ok: falhas.length === 0,
    detalhe: falhas.length ? `${falhas.length} problema(s)` : detalhes.join('; '),
    falhas,
  };
}

async function etapaBuild(opcoes) {
  const r = await runNpm(['run', 'build'], 300_000);
  if (r.timedOut) return { ok: false, detalhe: 'timeout', falhas: ['npm run build excedeu 300s'] };
  if (r.code !== 0) {
    return { ok: false, detalhe: `falhou (codigo ${r.code})`, falhas: [`npm run build falhou (codigo ${r.code}${r.error ? `, ${r.error}` : ''})`, ...saidaFalha(r.output, opcoes, 40)] };
  }
  const m = r.output.match(/built in\s+([0-9.]+s)/);
  return { ok: true, detalhe: m ? `vite build OK (${m[1]})` : 'vite build OK' };
}

/** 7. version.json emitido pelo build + artefactos e segredos no dist. */
function etapaVersao(opcoes) {
  const falhas = [];
  const dist = path.join(ROOT, 'dist');
  const versionPath = path.join(dist, 'version.json');
  let buildId = '';

  if (!existsSync(versionPath)) {
    falhas.push('dist/version.json nao existe (build falhou ou nao o gerou)');
  } else {
    let version = null;
    try { version = JSON.parse(readFileSync(versionPath, 'utf8').replace(/^\uFEFF/, '')); } catch (e) { falhas.push(`dist/version.json nao e JSON valido: ${e.message}`); }
    if (version) {
      if (typeof version.buildId !== 'string' || !version.buildId.trim()) falhas.push('version.json: buildId em falta ou vazio');
      else {
        buildId = version.buildId.trim();
        const head = git(['rev-parse', '--short', 'HEAD']);
        if (head) {
          if (buildId !== head) falhas.push(`version.json: buildId "${buildId}" != commit atual "${head}"`);
        } else if (!/^\d+$/.test(buildId)) {
          falhas.push(`version.json: buildId "${buildId}" nao e hash nem timestamp (git indisponivel?)`);
        }
      }
      if (typeof version.timestamp !== 'number' || !Number.isFinite(version.timestamp) || version.timestamp <= 0) {
        falhas.push('version.json: timestamp em falta ou invalido');
      } else {
        const agora = Date.now();
        const diff = agora - version.timestamp;
        if (diff < -60_000 || diff > 15 * 60_000) falhas.push(`version.json: timestamp fora da janela recente (diferenca de ${Math.round(diff / 1000)}s)`);
      }
    }
  }

  // index.html + _headers + _redirects copiados de public/.
  const indexHtml = path.join(dist, 'index.html');
  if (!existsSync(indexHtml)) falhas.push('dist/index.html em falta');
  else {
    const html = readFileSync(indexHtml, 'utf8');
    if (!/<div[^>]+id=["']root["']/.test(html)) falhas.push('dist/index.html sem #root');
    if (!/\/assets\//.test(html)) falhas.push('dist/index.html sem referencias a /assets/');
  }
  const headersPath = path.join(dist, '_headers');
  if (!existsSync(headersPath)) falhas.push('dist/_headers em falta');
  else {
    const headers = readFileSync(headersPath, 'utf8');
    if (!/\/version\.json[\s\S]{0,120}?no-store/.test(headers)) falhas.push('dist/_headers: /version.json sem Cache-Control no-store');
    if (!/Content-Security-Policy:/.test(headers)) falhas.push('dist/_headers: sem Content-Security-Policy');
    if (!/Strict-Transport-Security:/.test(headers)) falhas.push('dist/_headers: sem Strict-Transport-Security');
  }
  if (!existsSync(path.join(dist, '_redirects'))) falhas.push('dist/_redirects em falta');

  // O buildId tem de estar injetado no bundle (__APP_BUILD_ID__).
  const assetsDir = path.join(dist, 'assets');
  if (!existsSync(assetsDir)) falhas.push('dist/assets em falta');
  else if (buildId) {
    const js = readdirSync(assetsDir).filter((n) => n.endsWith('.js'));
    if (!js.length) falhas.push('dist/assets sem ficheiros .js');
    else {
      const encontrado = js.some((n) => readFileSync(path.join(assetsDir, n), 'utf8').includes(buildId));
      if (!encontrado) falhas.push(`buildId "${buildId}" nao foi encontrado em nenhum JS de dist/assets`);
    }
  }

  // O bundle publico nao pode levar segredos privados.
  const PADROES_DIST = PADROES_LOG.filter((p) => ['chave privada PEM', 'segredo OAuth literal', 'conta de servico em JSON'].includes(p.nome));
  if (existsSync(dist)) {
    const ficheirosDist = listarFicheiros('dist', (_abs, nome) => /\.(html|js|mjs|css|json|txt|map)$/i.test(nome) || nome === '_headers' || nome === '_redirects');
    for (const abs of ficheirosDist) {
      let texto;
      try {
        if (statSync(abs).size > 8_000_000) continue;
        texto = readFileSync(abs, 'utf8');
      } catch { continue; }
      for (const p of PADROES_DIST) {
        if (p.re.test(texto)) falhas.push(`dist com segredo potencial: ${rel(abs)} (${p.nome})`);
      }
    }
  }

  if (falhas.length) return { ok: false, detalhe: `${falhas.length} problema(s)`, falhas };
  const head = git(['rev-parse', '--short', 'HEAD']);
  return { ok: true, detalhe: `buildId ${buildId}${head ? ` == HEAD ${head}` : ''}, timestamp e bundle OK, dist sem segredos` };
}

// ─────────────────────────── execucao ───────────────────────────

const opcoes = parseArgs(process.argv.slice(2));

const DEFINICOES = [
  { id: 'ficheiros', nome: 'Ficheiros criticos', fn: etapaFicheiros },
  { id: 'lint', nome: 'Lint (npm run lint)', fn: etapaLint },
  { id: 'gates', nome: 'Gates', fn: etapaGates },
  { id: 'testes', nome: 'Testes TS (node --import tsx)', fn: etapaTestes },
  { id: 'segredos', nome: 'Segredos e PII', fn: etapaSegredos },
  { id: 'build', nome: 'Build (npm run build)', fn: etapaBuild },
  { id: 'versao', nome: 'version.json e artefactos', fn: etapaVersao },
];

const selecionadas = DEFINICOES.filter((d) => opcoes.etapas.includes(d.id));

for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, () => {
    for (const c of ativos) matarArvore(c);
    console.error('\nInterrompido.');
    process.exit(130);
  });
}

console.log('Estudo 360 - verificacao completa');
console.log(`Repo: ${ROOT}`);
console.log(`Branch: ${git(['branch', '--show-current']) || '?'} | Commit: ${git(['rev-parse', '--short', 'HEAD']) || '?'} | Node: ${process.version} | Workers: ${opcoes.workers}`);
if (opcoes.testes) console.log(`Filtro de testes: "${opcoes.testes}"`);
console.log('');

const inicioTotal = Date.now();
const resultados = [];
for (let i = 0; i < selecionadas.length; i++) {
  const etapa = selecionadas[i];
  const t0 = Date.now();
  let res;
  try {
    res = await etapa.fn(opcoes);
  } catch (e) {
    res = { ok: false, detalhe: 'erro inesperado', falhas: redigir(e && e.stack || e).split('\n') };
  }
  const durMs = Date.now() - t0;
  console.log(`[${i + 1}/${selecionadas.length}] ${etapa.nome} ... ${res.ok ? 'PASS' : 'FAIL'} (${formatarDur(durMs)})${res.detalhe ? ` - ${res.detalhe}` : ''}`);
  if (!res.ok) {
    for (const bloco of res.falhas || []) {
      for (const linha of String(bloco).split('\n')) console.log(`      ${linha}`);
    }
  }
  resultados.push({ id: etapa.id, nome: etapa.nome, ok: !!res.ok, detalhe: res.detalhe || '', durMs });
}

const totalMs = Date.now() - inicioTotal;
const pass = resultados.filter((r) => r.ok).length;
const fail = resultados.length - pass;

console.log('');
console.log('================ RESUMO ================');
for (const r of resultados) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.nome} (${formatarDur(r.durMs)})${r.detalhe ? ` - ${r.detalhe}` : ''}`);
}
console.log('----------------------------------------');
console.log(`Total: ${resultados.length} etapa(s), ${pass} PASS, ${fail} FAIL - ${formatarDur(totalMs)}`);
console.log(`RESULTADO: ${fail === 0 ? 'PASS' : 'FAIL'}`);
process.exit(fail === 0 ? 0 : 1);
