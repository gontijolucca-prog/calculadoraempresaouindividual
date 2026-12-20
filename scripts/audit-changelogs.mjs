#!/usr/bin/env node
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE || 'http://localhost:3000/';
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = 'tmp/audit-changelogs';
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const failures = [];
const check = (condition, label) => {
  console.log(`${condition ? '✓' : '✗'} ${label}`);
  if (!condition) failures.push(label);
};

for (const [path, marker] of [
  ['estudo360-novidades-semana-09-11.html', 'O trabalho fica guardado'],
  ['estudo360-novidades-semana-03-11.html', 'Mais simples de usar'],
  ['estudo360-novidades-semana-26-10.html', 'Tudo o que mudou desde 16/10'],
]) {
  for (const viewport of [{ width: 1440, height: 1000 }, { width: 375, height: 812 }]) {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const response = await page.goto(new URL(path, BASE).href, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check(response?.status() === 200, `${path} responde 200 em ${viewport.width}px`);
    check((await page.locator('h1').first().innerText()).includes(marker), `${path} mostra o título esperado em ${viewport.width}px`);
    check(overflow <= 1, `${path} sem overflow em ${viewport.width}px (${overflow})`);
    check(errors.length === 0, `${path} sem erros JavaScript em ${viewport.width}px`);
    await page.screenshot({
      path: `${OUT}/${path}-${viewport.width}.png`,
      fullPage: viewport.width === 375,
    });
    await context.close();
  }
}

const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await context.newPage();
await page.goto(new URL('estudo360-novidades-semana-03-11.html', BASE).href, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(1000);
const changelogCards = page.locator('#novidades .card');
const testedCards = page.locator('#novidades .card .test');
check(await changelogCards.count() === await testedCards.count(), 'todos os cartões do changelog indicam como testar');
const changelogPdfLinks = await page.locator('#documentos a[data-pdf]').evaluateAll((links) => links.map((link) => link.href));
check(changelogPdfLinks.length === 26, `changelog lista diretamente os 26 PDFs (${changelogPdfLinks.length})`);
for (const href of changelogPdfLinks) {
  const response = await page.request.get(href);
  check(response.status() === 200, `${href.split('/').pop()} responde 200`);
}
const examplesResponse = await page.request.get(new URL('exemplos-exportacoes-2026-11-03/index.html', BASE).href);
check(examplesResponse.status() === 200, 'pasta de exemplos dos 26 PDFs responde 200');
await context.close();
await browser.close();

console.log(failures.length ? `\nFAIL - ${failures.length} falha(s)` : '\nPASS - changelogs visuais OK');
if (failures.length) process.exit(1);
