/**
 * Impressão paginada (Paged.js) para os documentos do Pacote do Cliente e
 * para os documentos "Word" da contabilista.
 *
 * Os documentos são montados uma única vez (React ou HTML) e, para IMPRIMIR /
 * exportar PDF, são clonados para um iframe isolado (sem zoom da pré-visualização,
 * sem sidebar, sem contentores com overflow). O Paged.js pagina o conteúdo com:
 *   - A4 e margens do manual de formatação (P1 jurídico / P2 relatório / P3 proposta);
 *   - rodapé em TODAS as páginas: marca do escritório à esquerda e
 *     «Página X de Y» à direita (margin-boxes do @page);
 *   - cabeçalho compacto nas páginas 2..N (a página 1 usa o cabeçalho do documento);
 *   - quebras sãs: títulos nunca órfãos, parágrafos e linhas de tabela sem cortes,
 *     thead repetido.
 *
 * A pré-visualização React fica intacta — o Paged.js só corre nesta cópia.
 */
import { paletaPdf } from './pdfTheme';
import { loadOfficeSettings } from './officeSettings';

// Polyfill paged.js auto-hospedado em public/ (o package bloqueia deep-imports
// via "exports"; servir como asset estático mantém a impressão offline-safe).
const pagedPolyfillUrl = '/paged.polyfill.js?v=0.4.3';

// Carrega a Montserrat (fonte do site) no iframe de impressão, para o PDF condizer
// com estudo360.pt. Sem isto o iframe cai para a fonte de sistema. CSP permite.
const fontLink = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;500;600;700;800;900&display=swap">';

const esc = (s: string) => (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// content das margin-boxes do paged.js é uma string CSS — escapar aspas/barras
// e também quebras de linha/tabs: um \n cru no nome do escritório invalidaria a
// string CSS e fazia o @page perder rodapé e numeração silenciosamente.
const cssStr = (s: string) => (s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\A ').replace(/\r/g, '').replace(/\t/g, ' ');

// ─── Margens do manual de formatação (§0) ────────────────────────────────────
export interface PdfPageMargins {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Margens em mm por preset. P1 jurídico, P2 relatório e contas, P3 proposta. */
export const PDF_MARGINS = {
  juridico: { top: 25, right: 30, bottom: 25, left: 30 },
  relatorio: { top: 22, right: 22, bottom: 25, left: 22 },
  proposta: { top: 20, right: 18, bottom: 22, left: 18 },
} as const satisfies Record<string, PdfPageMargins>;

export type PdfPreset = keyof typeof PDF_MARGINS;

// ─── Utilitários de CSS (puros, testáveis em Node) ───────────────────────────

/** Avança por um literal de string CSS ('…' ou "…", com escapes) e devolve o
 *  índice a seguir ao fecho. */
function skipString(css: string, i: number): number {
  const q = css[i];
  i++;
  while (i < css.length) {
    if (css[i] === '\\') { i += 2; continue; }
    if (css[i] === q) return i + 1;
    i++;
  }
  return i;
}

/** Devolve o índice a seguir à chaveta `}` que fecha o bloco aberto em
 *  `braceStart` (equilibrando chavetas e ignorando strings/comentários). */
function blockEnd(css: string, braceStart: number): number {
  let depth = 0;
  let i = braceStart;
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") { i = skipString(css, i); continue; }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return css.length;
}

/** Remove todos os comentários CSS `/* … *\/` preservando strings. Uma regra
 *  dentro de um comentário deixa de existir (não é interpretada pelo browser). */
export function stripCssComments(css: string): string {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") {
      const end = skipString(css, i);
      out += css.slice(i, end);
      i = end;
      continue;
    }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      out += ' ';
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

/** Remove todas as regras at-rules `keyword` (ex.: `@page`) com bloco,
 *  equilibrando chavetas. Ignora ocorrências dentro de strings/comentários. */
function stripAtRule(css: string, keyword: string): string {
  let out = css;
  for (let guard = 0; guard < 100; guard++) {
    let at = -1;
    let from = 0;
    for (;;) {
      const idx = out.indexOf(keyword, from);
      if (idx === -1) break;
      const before = idx > 0 ? out[idx - 1] : '';
      const after = out[idx + keyword.length] ?? '';
      if (!/[A-Za-z0-9_-]/.test(before) && !/[A-Za-z0-9_-]/.test(after)) { at = idx; break; }
      from = idx + keyword.length;
    }
    if (at === -1) return out;
    // Encontrar a chaveta de abertura do bloco (ignorando strings).
    let i = at + keyword.length;
    let brace = -1;
    while (i < out.length) {
      const c = out[i];
      if (c === '"' || c === "'") { i = skipString(out, i); continue; }
      if (c === '{') { brace = i; break; }
      if (c === ';' || c === '}') break; // regra sem bloco — não mexer
      i++;
    }
    if (brace === -1) return out;
    const end = blockEnd(out, brace);
    out = out.slice(0, at) + out.slice(end);
  }
  return out;
}

/**
 * Remove TODOS os blocos `@media <…cond…> { … }` cuja condição (o texto entre
 * `@media` e o primeiro `{`) contém `condFragment`, equilibrando chavetas —
 * lida com regras aninhadas (ex.: um `@page` dentro do `@media print`).
 */
export function stripAtMedia(css: string, condFragment: string): string {
  let out = stripCssComments(css);
  for (let guard = 0; guard < 100; guard++) {
    let found = -1;
    let braceStart = -1;
    let from = 0;
    for (;;) {
      const at = out.indexOf('@media', from);
      if (at === -1) break;
      const brace = out.indexOf('{', at);
      if (brace === -1) break;
      if (out.slice(at, brace).includes(condFragment)) { found = at; braceStart = brace; break; }
      from = at + 6;
    }
    if (found === -1) return out;
    const end = blockEnd(out, braceStart);
    out = out.slice(0, found) + out.slice(end);
  }
  return out;
}

/**
 * Remove todas as regras `@page` (incluindo `@page :first`, `@page nome` …)
 * equilibrando chavetas. O paged.js precisa de ser o dono do @page para aplicar
 * margens + margin-boxes; um @page do próprio documento entraria em conflito
 * (ex.: o `margin: 1.8cm 1.4cm` do Word-HTML).
 *
 * Limpa primeiro os comentários: um `@page` dentro de `/* … *\/` não é uma
 * regra e a versão anterior apanha-o com uma regex ingénua, apagando o CSS
 * que vinha a seguir até à chaveta de fecho seguinte.
 */
export function stripAtPage(css: string): string {
  return stripAtRule(stripCssComments(css), '@page');
}

// ─── CSS de paginação ────────────────────────────────────────────────────────

export interface PageBreakCssOpts {
  /** Ex.: nome do escritório. */
  footerLeft?: string;
  /** Texto opcional ao centro do rodapé. */
  footerRight?: string;
  /** Cabeçalho compacto (páginas 2..N). Por omissão = footerLeft. */
  headerLeft?: string;
  /** Cabeçalho compacto (páginas 2..N). Por omissão = footerRight. */
  headerRight?: string;
  margins?: PdfPageMargins;
  /** Cor primária do escritório (para derivar o tom do cabeçalho/rodapé). */
  color?: string;
}

function corRodape(color?: string): string {
  let c = color;
  if (!c) {
    try { c = loadOfficeSettings().corPrimaria; } catch { /* Node / sem storage */ }
  }
  return paletaPdf(c).medium;
}

/**
 * CSS de paginação partilhado: regras de quebra (órfãs/viúvas, break-inside,
 * cabeçalho de tabela repetido) + bloco `@page` com margens A4 do manual e
 * margin-boxes (rodapé com marca + «Página X de Y», cabeçalho compacto a partir
 * da página 2). Estas margin-boxes são o que o Chrome NÃO suporta sozinho para
 * além da 1.ª página — daí o paged.js.
 */
export function buildPageBreakCss(opts: PageBreakCssOpts = {}): string {
  const m = opts.margins ?? PDF_MARGINS.relatorio;
  const cor = corRodape(opts.color);
  const fonte = `'Helvetica Neue', Helvetica, Arial, sans-serif`;
  const footerLeft = cssStr(opts.footerLeft || '');
  const footerRight = cssStr(opts.footerRight || '');
  const headerLeft = cssStr(opts.headerLeft ?? opts.footerLeft ?? '');
  const headerRight = cssStr(opts.headerRight ?? opts.footerRight ?? '');
  const temCabecalho = headerLeft.length > 0 || headerRight.length > 0;

  return `
    /* Regras de paginação (CSS Paged Media). */
    p, li, blockquote {
      orphans: 3; widows: 3;
      break-inside: avoid; page-break-inside: avoid;
    }
    tr, img, figure, .pp-keep, .mc-keep, .sigs, .sig-block, .kpis, .kpi, .chart, .callout, .keep {
      break-inside: avoid; page-break-inside: avoid;
    }
    /* Títulos, subtítulos e totais nunca ficam sozinhos no fundo da página. */
    h1, h2, h3, h4, .title, .sec, caption, .mc-sub {
      break-after: avoid; page-break-after: avoid;
    }
    h1, h2, h3, h4, caption { break-inside: avoid; page-break-inside: avoid; }
    .tot { break-before: avoid; page-break-before: avoid; }
    /* Cabeçalho/rodapé de tabela repetem em cada página; linhas nunca partem. */
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    table { break-inside: auto; page-break-inside: auto; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    @page {
      size: A4;
      margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;
      @bottom-left {
        content: "${footerLeft}";
        font: 8.4pt ${fonte}; color: ${cor};
        vertical-align: top; padding-top: 3mm;
      }
      @bottom-right {
        content: "Página " counter(page) " de " counter(pages);
        font: 600 8.5pt ${fonte}; color: ${cor};
        vertical-align: top; padding-top: 3mm;
      }${footerRight ? `
      @bottom-center {
        content: "${footerRight}";
        font: 8.4pt ${fonte}; color: ${cor};
        vertical-align: top; padding-top: 3mm;
      }` : ''}${temCabecalho ? `
      @top-left {
        content: "${headerLeft}";
        font: 600 8.5pt ${fonte}; color: ${cor};
        vertical-align: bottom; padding-bottom: 3mm;
      }
      @top-right {
        content: "${headerRight}";
        font: 8.5pt ${fonte}; color: ${cor};
        vertical-align: bottom; padding-bottom: 3mm;
      }` : ''}
    }${temCabecalho ? `
    /* Página 1: o cabeçalho é o do próprio documento (não repetir o compacto). */
    @page :first {
      @top-left { content: none; }
      @top-right { content: none; }
    }` : ''}
  `;
}

/**
 * Anexado ao iframe DEPOIS de o Paged.js paginar e ANTES de imprimir.
 * O Chrome 131+ passou a desenhar as margin-boxes nativas em paralelo com as
 * do Paged.js (issue #248) → duplicava cabeçalho/rodapé. Aqui as 16 boxes
 * nativas são suprimidas e a folha física fica A4 sem margens: as páginas do
 * Paged.js (210×297 mm) imprimem a 100%, uma por folha.
 */
export const PAGED_PRINT_OVERRIDE_CSS = `
  @page {
    size: A4; margin: 0;
    @top-left-corner { content: none !important; } @top-left { content: none !important; }
    @top-center { content: none !important; }      @top-right { content: none !important; }
    @top-right-corner { content: none !important; } @bottom-left-corner { content: none !important; }
    @bottom-left { content: none !important; }     @bottom-center { content: none !important; }
    @bottom-right { content: none !important; }    @bottom-right-corner { content: none !important; }
    @left-top { content: none !important; }        @left-middle { content: none !important; }
    @left-bottom { content: none !important; }     @right-top { content: none !important; }
    @right-middle { content: none !important; }    @right-bottom { content: none !important; }
  }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  body { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  .pagedjs_pages { display: block !important; }
  .pagedjs_page {
    margin: 0 !important; box-shadow: none !important;
    break-after: page; page-break-after: always;
  }
  .pagedjs_page:last-child { break-after: auto; page-break-after: auto; }
  /* O Paged.js dimensiona as caixas topo/rodapé em frações do texto medido: um
     rodapé esquerdo comprido (marca + contactos) esmagava a caixa da direita e
     «Página 1 de 2» partia-se em duas linhas («Página 1 de» / «2»). A numeração
     fica com a largura do próprio conteúdo (max-content) numa linha só e a
     marca usa o resto do espaço, quebrando dentro da sua caixa. */
  .pagedjs_margin-bottom { grid-template-columns: minmax(0, 1fr) auto max-content !important; }
`;

export interface PagedOpts {
  title: string;
  /** Rodapé esquerdo: marca do escritório. */
  footerLeft?: string;
  /** Rodapé centro (opcional). */
  footerRight?: string;
  /** Cabeçalho compacto das páginas 2..N (esquerda). */
  headerLeft?: string;
  /** Cabeçalho compacto das páginas 2..N (direita). */
  headerRight?: string;
  margins?: PdfPageMargins;
  color?: string;
  /**
   * Regra do manual: com uma só página não há «Página X de Y» (só o rodapé
   * institucional). A numeração só aparece quando o documento tem 2+ páginas.
   */
  numerarSoSeMultiplas?: boolean;
  /** Chamado quando o diálogo de impressão é disparado (ou em erro/timeout). */
  onSettled?: () => void;
}

// ─── Recolha de CSS / preparação do clone ────────────────────────────────────

/** Percorre as folhas de estilo da página + as <style> dentro do clone.
 *  As <style> do clone são removidas (o CSS passa a viver no <style> do iframe). */
function collectCss(clone: HTMLElement): string {
  let css = '';
  try {
    for (const ss of Array.from(document.styleSheets) as CSSStyleSheet[]) {
      try {
        const rules = ss.cssRules;
        if (!rules) continue;
        for (const r of Array.from(rules)) {
          const txt = (r as CSSRule).cssText || '';
          if (txt) css += txt + '\n';
        }
      } catch { /* folha cross-origin (ex.: Google Fonts) */ }
    }
  } catch { /* sem acesso a styleSheets */ }
  clone.querySelectorAll('style').forEach(s => { css += (s.textContent || '') + '\n'; s.remove(); });
  return css;
}

/**
 * O Paged.js 0.4.3 traz um parser CSS que não entende a sintaxe "range" das
 * Media Queries nível 4 — `@media (width >= 40rem)` (o Tailwind v4 emite-a
 * assim em desenvolvimento). O parser devolve um prelúdio inválido, o hook
 * `onAtMedia` faz `undefined.includes(...)` e o Paged.js rebenta a meio: o
 * conteúdo fica dentro de `<template data-ref="pagedjs-content">` e o que se
 * imprime é uma folha em branco. Traduz-se para a sintaxe clássica
 * (`min-width` / `max-width`) antes de entregar o CSS ao Paged.js.
 */
export function normalizarMediaRange(css: string): string {
  return css
    .replace(/\(\s*(width|height)\s*>=\s*([^()]+?)\s*\)/g, '(min-$1: $2)')
    .replace(/\(\s*(width|height)\s*<=\s*([^()]+?)\s*\)/g, '(max-$1: $2)');
}

/** O CSS do iframe não deve trazer @page nem @media print/screen do documento:
 *  - print: escondia a app / forçava margens 0;
 *  - screen: regras responsive (ex.: zoom 0.46 da folha em ecrãs estreitos)
 *    aplicavam-se ao iframe de 210 mm (794 px < 820 px) e encolhiam a folha. */
function cleanDocumentCss(css: string): string {
  let out = stripCssComments(css);
  out = stripAtMedia(out, 'print');
  out = stripAtMedia(out, 'screen');
  out = stripAtPage(out);
  out = normalizarMediaRange(out);
  return out;
}

/** Garante que a primeira linha de cabeçalho (com <th>) de cada tabela fica
 *  num <thead> — só assim o browser repete o cabeçalho nas páginas seguintes. */
function ensureTableHeads(root: ParentNode): void {
  root.querySelectorAll('table').forEach((table) => {
    if (table.tHead) return;
    const first = table.rows?.[0];
    if (!first || first.closest('thead')) return;
    if (!first.querySelector('th')) return;
    const thead = table.ownerDocument.createElement('thead');
    const parent = first.parentNode;
    // O parser HTML cria um <tbody> implícito: o <thead> tem de ficar ao nível
    // da tabela (antes do tbody), não lá dentro — senão o browser não o repete.
    if (parent && parent.nodeName === 'TBODY' && parent.parentNode === table) {
      table.insertBefore(thead, parent);
    } else {
      parent?.insertBefore(thead, first);
    }
    thead.appendChild(first);
  });
}

function cloneRootForPrint(printRoot: HTMLElement): { clone: HTMLElement; css: string } {
  const clone = printRoot.cloneNode(true) as HTMLElement;
  // O nó de origem pode viver dentro de um contentor com zoom (ex.: preview do
  // pacote), mas o clone é solto no iframe e não herda o estilo do pai. Só o
  // zoom inline do próprio nó é limpo — position/transform ficam intactos
  // (a capa depende de position:relative para a faixa lateral e o rodapé).
  clone.style.removeProperty('zoom');
  clone.querySelectorAll('.no-print').forEach(n => n.remove());
  ensureTableHeads(clone);
  let css = collectCss(clone);
  css = cleanDocumentCss(css);
  return { clone, css };
}

/** Neutraliza a "caixa A4" fixa dos componentes no modo paginado e limpa
 *  dicas de edição — o fluxo fica entregue ao @page do Paged.js. */
const PAGED_ROOT_CSS = `
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .pp-page, .mc-page, .mc-flow, .pdf-page {
    width: auto !important; min-height: 0 !important; height: auto !important;
    box-shadow: none !important; margin: 0 !important; padding: 0 !important;
    overflow: visible !important; zoom: 1 !important;
  }
  .pp-band { margin: 0 0 10mm 0 !important; }
  .mc-band { display: none !important; }
  .pp-foot { display: none !important; }
  .ftr { display: none !important; }
  [contenteditable] { outline: none !important; }
  .mc-fill { background: transparent !important; color: inherit !important; padding: 0 !important; font-weight: inherit !important; border-radius: 0 !important; }
  input { border: none !important; padding: 0 !important; background: transparent !important; -webkit-appearance: none; appearance: none; }
  input[type="number"] { text-align: right; }
  input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
`;

const PAGED_HTML_CSS = `
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  body.editing { padding: 0 !important; max-width: none !important; margin: 0 !important; }
  .ftr { display: none !important; }
`;

function pagedCss(opts: PagedOpts): string {
  return buildPageBreakCss({
    footerLeft: opts.footerLeft,
    footerRight: opts.footerRight,
    headerLeft: opts.headerLeft,
    headerRight: opts.headerRight,
    margins: opts.margins,
    color: opts.color,
  });
}

/**
 * Imprime um componente React (Proposta, MinutaContrato) via Paged.js num
 * iframe isolado. `printRoot` é o elemento com o id de impressão do componente.
 */
export function printViaPaged(printRoot: HTMLElement, opts: PagedOpts): void {
  const { clone, css } = cloneRootForPrint(printRoot);
  const pageCss = css + '\n' + PAGED_ROOT_CSS + '\n' + pagedCss(opts);
  const fullDoc = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${pageCss}</style>
</head><body>${clone.outerHTML}
${PAGED_CONFIG_SCRIPT}
<script src="${pagedPolyfillUrl}"></script>
</body></html>`;
  runPagedIframe(fullDoc, opts.onSettled, { numerarSoSeMultiplas: opts.numerarSoSeMultiplas });
}

/**
 * Variante para os documentos da contabilista (Demonstrações & documentos),
 * que são HTML "Word" (string) — `fullHtml` é o documento já editado/serializado.
 * O @page e o @media screen do próprio documento são retirados para o Paged.js
 * controlar a página (A4, margens do manual, rodapé e numeração).
 */
export function printHtmlViaPaged(fullHtml: string, opts: PagedOpts): void {
  let styleCss = '';
  let bodyHtml = fullHtml;
  try {
    const parsed = new DOMParser().parseFromString(fullHtml, 'text/html');
    parsed.querySelectorAll('style').forEach(s => { styleCss += (s.textContent || '') + '\n'; s.remove(); });
    if (parsed.body) {
      ensureTableHeads(parsed.body);
      bodyHtml = parsed.body.innerHTML;
    }
  } catch { /* fallback: usa o html cru */ }

  styleCss = cleanDocumentCss(styleCss);
  const pageCss = styleCss + '\n' + PAGED_HTML_CSS + '\n' + pagedCss(opts);

  const fullDoc = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${pageCss}</style>
</head><body>${bodyHtml}
${PAGED_CONFIG_SCRIPT}
<script src="${pagedPolyfillUrl}"></script>
</body></html>`;
  runPagedIframe(fullDoc, opts.onSettled, { numerarSoSeMultiplas: opts.numerarSoSeMultiplas });
}

/**
 * Impressão isolada de um documento já desenhado em "folhas" A4 fixas (ex.: o
 * relatório de Simulação Fiscal, cujos blocos `.pdf-page` já têm cabeçalho,
 * rodapé e numeração próprios). Sem Paged.js: o clone vai para um iframe com
 * `@page { size: A4; margin: 0 }`; cada `.pdf-page` ocupa uma folha e o zoom
 * da pré-visualização / modal / media queries de ecrã ficam de fora.
 */
export function printFixedSheets(
  printRoot: HTMLElement,
  opts: { title: string; extraCss?: string; onSettled?: () => void },
): void {
  const { clone, css } = cloneRootForPrint(printRoot);
  const fullDoc = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${css}
  html, body { margin: 0 !important; padding: 0 !important; background: #fff !important; }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  .no-print { display: none !important; }
  .pdf-pages-scroll { padding: 0 !important; margin: 0 !important; overflow: visible !important; flex: none !important; display: block !important; }
  .pdf-page {
    box-shadow: none !important; margin: 0 !important; zoom: 1 !important;
    overflow: hidden !important;
    break-after: page; page-break-after: always;
  }
  .pdf-page:last-child { break-after: auto; page-break-after: auto; }
  .pdf-card, .pdf-norow { break-inside: avoid; page-break-inside: avoid; }
  [contenteditable] { outline: none !important; }
  ${opts.extraCss || ''}
  @page { size: A4; margin: 0; }
</style>
</head><body>${clone.outerHTML}</body></html>`;
  runPlainIframe(fullDoc, opts.onSettled);
}

/**
 * Impressão isolada de uma folha A4 de desenho fixo (ex.: capa do pacote, com
 * sangria/faixa lateral e rodapé próprios). Sem Paged.js: o clone vai para um
 * iframe com `@page { size: A4; margin: 0 }` e imprime exatamente uma folha.
 */
export function printSinglePage(printRoot: HTMLElement, opts: { title: string; onSettled?: () => void }): void {
  const { clone, css } = cloneRootForPrint(printRoot);
  const fullDoc = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${css}
  html, body { margin: 0 !important; padding: 0 !important; width: 210mm; height: 297mm; overflow: hidden !important; background: #fff !important; }
  * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
  @page { size: A4; margin: 0; }
</style>
</head><body>${clone.outerHTML}</body></html>`;
  runPlainIframe(fullDoc, opts.onSettled);
}

// O polyfill não dispara eventos DOM: o sinal fiável de fim é o hook `after`
// do PagedConfig (lido quando o script carrega → tem de vir antes do polyfill).
const PAGED_CONFIG_SCRIPT = '<script>window.PagedConfig={after:function(){window.__pagedDone=true;}};</script>';

function criarIframeOculto(): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('tabindex', '-1');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:210mm;height:297mm;border:0;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(iframe);
  return iframe;
}

function imprimirJanela(win: Window): void {
  try { win.focus(); } catch { /* ignore */ }
  const imprimir = () => { try { win.print(); } catch { /* ignore */ } };
  try {
    if (win.document.fonts?.ready) win.document.fonts.ready.then(imprimir).catch(imprimir);
    else imprimir();
  } catch { imprimir(); }
}

/** Cria um iframe isolado, escreve o documento, espera o paged.js paginar e imprime. */
function runPagedIframe(
  fullDoc: string,
  onSettled?: () => void,
  opts?: { numerarSoSeMultiplas?: boolean },
): void {
  const iframe = criarIframeOculto();
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(fullDoc);
  doc.close();
  const win = iframe.contentWindow!;

  let done = false;
  const cleanup = () => { setTimeout(() => iframe.remove(), 60000); };
  const tryPrint = () => {
    if (done) return;
    done = true;
    try {
      if (!doc.querySelector('.pagedjs_page')) {
        // O Paged.js não chegou a paginar (erro no parser, script bloqueado ou
        // teto de 20 s): nesse estado ele já tirou o conteúdo do body e
        // guardou-o em <template data-ref="pagedjs-content"> — imprimir assim
        // dava uma folha em branco. Repõe-se o clone no body: sai o documento
        // sem paginação (nem rodapé do Paged.js), mas com o conteúdo todo.
        try {
          const tpl = doc.querySelector('template[data-ref="pagedjs-content"]') as HTMLTemplateElement | null;
          if (tpl) {
            doc.querySelectorAll('style[data-pagedjs-inserted-styles], style[data-pagedjs-inserted-optional-styles]').forEach(n => n.remove());
            doc.body.innerHTML = '';
            doc.body.appendChild(doc.importNode(tpl.content, true));
          }
        } catch { /* sem template: imprime o que estiver no body */ }
      }
      // O Paged.js já desenhou as páginas (com os seus rodapés/cabeçalhos no DOM).
      // Suprimir as margin-boxes nativas do Chrome e imprimir as folhas a 100%.
      const override = doc.createElement('style');
      override.setAttribute('data-paged-print', '');
      override.textContent = PAGED_PRINT_OVERRIDE_CSS;
      doc.head.appendChild(override);
      // Uma só página: sem «Página 1 de 1» (só o rodapé institucional).
      if (opts?.numerarSoSeMultiplas && doc.querySelectorAll('.pagedjs_page').length <= 1) {
        const semNum = doc.createElement('style');
        semNum.setAttribute('data-sem-numeracao', '');
        semNum.textContent = '.pagedjs_margin-bottom-right { display: none !important; }';
        doc.head.appendChild(semNum);
      }
      imprimirJanela(win);
    } finally {
      onSettled?.();
      cleanup();
    }
  };
  // O hook `after` do PagedConfig marca `__pagedDone` quando TODAS as páginas
  // estão paginadas. Polling (o polyfill não emite eventos DOM); teto ~20 s.
  let tries = 0;
  const poll = () => {
    if (done) return;
    const w = iframe.contentWindow as (Window & { __pagedDone?: boolean }) | null;
    const pronto = !!w?.__pagedDone && !!doc.querySelector('.pagedjs_page');
    if (pronto) { setTimeout(tryPrint, 250); return; }
    // Sem Paged (ex.: script bloqueado): ao teto imprime o que houver.
    if (++tries > 200) { tryPrint(); return; } // ~20 s de teto
    setTimeout(poll, 100);
  };
  setTimeout(poll, 150);
}

/** Iframe simples (sem Paged.js): espera o load/fontes e imprime. */
function runPlainIframe(fullDoc: string, onSettled?: () => void): void {
  const iframe = criarIframeOculto();
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(fullDoc);
  doc.close();
  const win = iframe.contentWindow!;

  let done = false;
  const tryPrint = () => {
    if (done) return;
    done = true;
    try { imprimirJanela(win); } finally {
      onSettled?.();
      setTimeout(() => iframe.remove(), 60000);
    }
  };
  const arrancar = () => setTimeout(tryPrint, 120);
  if (doc.readyState === 'complete') arrancar();
  else iframe.addEventListener('load', arrancar, { once: true });
  setTimeout(tryPrint, 2000); // rede de segurança
}
