// QA visual/funcional da página de feedback (#ai-sugestoes) com Playwright + Chrome local.
// Uso (PowerShell): $env:QA_FEEDBACK_PASSWORD='<password>'; node scripts/qa-feedback-browser.mjs
// Opcional: QA_BASE_URL (default https://estudo360.pt), QA_SHOTS_DIR, QA_CHROME.
// Nunca imprime a password, headers nem URLs com ?k=.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = (process.env.QA_BASE_URL || 'https://estudo360.pt').replace(/\/$/, '');
const PASS = process.env.QA_FEEDBACK_PASSWORD || '';
const SHOTS = process.env.QA_SHOTS_DIR || path.join(os.tmpdir(), 'opencode', 'qa-feedback');
const CHROME = process.env.QA_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const KEY_PASS = 'estudo360:ai-sugestoes:password:v1';
if (!PASS) { console.error('Falta QA_FEEDBACK_PASSWORD no ambiente.'); process.exit(2); }
fs.mkdirSync(SHOTS, { recursive: true });
const sanitize = (s) => String(s ?? '').split(PASS).join('***').split(encodeURIComponent(PASS)).join('***');

let pass = 0;
let fail = 0;
function check(cond, label, detail = '') {
  if (cond) { pass++; console.log(`✓ ${label}${detail ? ' — ' + sanitize(detail) : ''}`); }
  else { fail++; console.log(`✗ ${label}${detail ? ' — ' + sanitize(detail) : ''}`); }
}
const stamp = () => `qa=${Date.now()}`;
const urlGate = () => `${BASE}/?${stamp()}#ai-sugestoes`;
const urlLink = () => `${BASE}/?${stamp()}#ai-sugestoes?k=${encodeURIComponent(PASS)}`;

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const results = { shots: [], steps: {} };

async function newPage(viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport, locale: 'pt-PT' });
  const page = await ctx.newPage();
  const api = [];
  page.on('response', async (r) => {
    const u = new URL(r.url());
    if (u.pathname === '/api/ai-tickets' || u.pathname === '/api/erros') {
      const h = r.request().headers();
      let total;
      if (u.pathname === '/api/ai-tickets' && r.request().method() === 'GET' && r.status() === 200) {
        const j = await r.json().catch(() => null);
        total = Array.isArray(j?.tickets) ? j.tickets.length : undefined;
      }
      api.push({ method: r.request().method(), path: u.pathname, status: r.status(), hasSecret: !!h['x-admin-secret'], secretOk: h['x-admin-secret'] === PASS, total });
    }
  });
  return { ctx, page, api };
}

async function waitGate(page) {
  await page.locator('#ai-admin-password').waitFor({ state: 'visible', timeout: 30000 });
}
async function waitList(page) {
  await page.locator('#ai-admin-password').waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
  await page.getByRole('button', { name: 'Atualizar' }).waitFor({ state: 'visible', timeout: 30000 });
}
async function shot(page, name) {
  const p = path.join(SHOTS, name);
  await page.screenshot({ path: p, fullPage: true });
  results.shots.push(p);
  return p;
}
async function storedPass(page) {
  return page.evaluate((k) => localStorage.getItem(k), KEY_PASS);
}
async function runStep(name, fn) {
  try { results.steps[name] = await fn(); }
  catch (e) {
    fail++;
    const page = results._page;
    const p = page ? await shot(page, `falha-${name}.png`).catch(() => '') : '';
    console.log(`✗ ${name} — exceção: ${sanitize(e?.message || e).slice(0, 400)}${p ? ` (print ${p})` : ''}`);
    results.steps[name] = { error: sanitize(e?.message || e).slice(0, 400) };
  }
}

try {
  // 1. Sem sessão e sem password guardada: ecrã de password (não "Sem acesso").
  {
    const { ctx, page, api } = await newPage();
    results._page = page;
    await runStep('password-gate', async () => {
      await page.goto(urlGate(), { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitGate(page);
      const visible = await page.locator('#ai-admin-password').isVisible();
      const heading = await page.getByRole('heading', { name: 'Área reservada', exact: true }).isVisible();
      const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
      const stored = await storedPass(page);
      check(visible && heading, 'Sem sessão: mostra ecrã de password (campo + "Área reservada")');
      check(/Introduza a password de acesso/.test(body), 'Texto inicial do ecrã de password presente');
      check(!/Sem acesso à lista de sugestões/.test(body), 'Já não mostra o antigo "Sem acesso à lista de sugestões"');
      check(stored === null, 'Nenhuma password guardada antes de entrar');
      const btn = page.getByRole('button', { name: 'Entrar' });
      check(await btn.isDisabled(), 'Botão Entrar desativado com campo vazio');
      const p = await shot(page, '01-password-gate.png');
      return { screenshot: p, api: api.slice(), visible, heading, storedNull: stored === null, body: sanitize(body).slice(0, 300) };
    });
    await runStep('wrong-password', async () => {
      const wrong = 'errado-qa-nao-vale';
      await page.locator('#ai-admin-password').fill(wrong);
      const espera = page.waitForResponse((r) => r.url().includes('/api/ai-tickets') && r.request().method() === 'GET', { timeout: 30000 });
      await page.getByRole('button', { name: 'Entrar' }).click();
      await espera;
      await page.getByText('Password errada. Tente novamente.', { exact: false }).waitFor({ state: 'visible', timeout: 15000 });
      const stored = await storedPass(page);
      const gate = await page.locator('#ai-admin-password').isVisible();
      check(gate, 'Password errada: continua no ecrã de password');
      check(/Password errada\. Tente novamente\./.test(await page.locator('body').innerText()), 'Password errada: mostra mensagem clara');
      check(stored === null, 'Password errada não fica guardada no localStorage');
      const p = await shot(page, '02-password-errada.png');
      return { screenshot: p, storedNull: stored === null, api: api.slice() };
    });
    await runStep('correct-password', async () => {
      await page.locator('#ai-admin-password').fill(PASS);
      const respP = page.waitForResponse((r) => r.url().includes('/api/ai-tickets') && r.request().method() === 'GET', { timeout: 30000 });
      await page.getByRole('button', { name: 'Entrar' }).click();
      const resp = await respP;
      check(resp.status() === 200, 'Password certa: GET /api/ai-tickets → 200', `HTTP ${resp.status()}`);
      await waitList(page);
      const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
      const stored = await storedPass(page);
      const header = await page.getByText('Feedback da app', { exact: true }).isVisible();
      check(header && !(await page.locator('#ai-admin-password').isVisible().catch(() => false)), 'Password certa: entra na lista ("Feedback da app")');
      check(/no total/.test(body), 'Lista mostra contagem "no total"', (body.match(/\d+ no total[^E]*/) || [''])[0].slice(0, 100));
      check(stored === PASS, 'Password guardada em localStorage (chave ' + KEY_PASS + ')');
      const last = api.filter((a) => a.path === '/api/ai-tickets' && a.status === 200).pop();
      check(!!last && last.secretOk, 'Pedido da lista leva x-admin-secret correto');
      const p = await shot(page, '03-lista.png');
      return { screenshot: p, storedOk: stored === PASS, header, tickets: last?.total, api: api.slice() };
    });
    await runStep('reload-auto', async () => {
      const respP = page.waitForResponse((r) => r.url().includes('/api/ai-tickets') && r.request().method() === 'GET', { timeout: 30000 });
      await page.goto(urlGate(), { waitUntil: 'domcontentloaded', timeout: 60000 });
      const resp = await respP;
      check(resp.status() === 200, 'Recarregar: GET /api/ai-tickets → 200', `HTTP ${resp.status()}`);
      await waitList(page);
      check(!(await page.locator('#ai-admin-password').isVisible().catch(() => false)), 'Recarregar: entra diretamente sem pedir password outra vez');
      const stored = await storedPass(page);
      check(stored === PASS, 'Recarregar: password mantém-se no localStorage');
      const p = await shot(page, '04-lista-apos-reload.png');
      return { screenshot: p, storedOk: stored === PASS, api: api.slice() };
    });
    await runStep('sair', async () => {
      await page.getByRole('button', { name: 'Sair e apagar a password guardada' }).click();
      await waitGate(page);
      const stored = await storedPass(page);
      check(stored === null, 'Sair: apaga a password do localStorage');
      check(await page.locator('#ai-admin-password').isVisible(), 'Sair: volta ao ecrã de password');
      const p = await shot(page, '05-apos-sair.png');
      return { screenshot: p, storedNull: stored === null, api: api.slice() };
    });
    await ctx.close();
  }

  // 2. Link ?k=<chave> continua a entrar sem password e sem guardar nada.
  {
    const { ctx, page, api } = await newPage();
    results._page = page;
    await runStep('link-k', async () => {
      const respP = page.waitForResponse((r) => r.url().includes('/api/ai-tickets') && r.request().method() === 'GET', { timeout: 30000 });
      await page.goto(urlLink(), { waitUntil: 'domcontentloaded', timeout: 60000 });
      const resp = await respP;
      check(resp.status() === 200, '?k=<chave>: GET /api/ai-tickets → 200', `HTTP ${resp.status()}`);
      await waitList(page);
      const stored = await storedPass(page);
      check(stored === null, '?k=<chave>: não guarda a chave como password no localStorage');
      check(!(await page.locator('#ai-admin-password').isVisible().catch(() => false)), '?k=<chave>: entra diretamente na lista');
      const last = api.filter((a) => a.path === '/api/ai-tickets' && a.status === 200).pop();
      check(!!last && last.secretOk, '?k=<chave>: pedido leva a chave no header');
      const p = await shot(page, '06-link-k-lista.png');
      return { screenshot: p, storedNull: stored === null, api: api.slice() };
    });
    await ctx.close();
  }

  // 3. Mobile: ecrã de password sem overflow horizontal.
  {
    const { ctx, page } = await newPage({ width: 390, height: 844 });
    results._page = page;
    await runStep('mobile-password', async () => {
      await page.goto(urlGate(), { waitUntil: 'domcontentloaded', timeout: 60000 });
      await waitGate(page);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check(overflow <= 1, 'Mobile 390px: ecrã de password sem overflow horizontal', `overflow=${overflow}px`);
      const p = await shot(page, '07-password-mobile.png');
      return { screenshot: p, overflow };
    });
    await ctx.close();
  }
} finally {
  delete results._page;
  await browser.close().catch(() => {});
}

fs.writeFileSync(path.join(SHOTS, 'resultado-browser.json'), JSON.stringify(results, null, 2));
console.log(`Prints em: ${SHOTS}`);
console.log(`RESULTADO BROWSER: ${pass} passaram, ${fail} falharam.`);
process.exit(fail ? 1 : 0);
