/**
 * Impressão paginada (paged.js) para os documentos do Pacote do Cliente.
 *
 * Os componentes (Proposta, Minuta, Simulação) renderizam uma folha A4 editável
 * inline. Para IMPRIMIR/exportar PDF com margens em TODAS as páginas, rodapé
 * repetido e numeração "Página X de Y", clonamos o conteúdo já editado para um
 * iframe isolado, achatamos a "caixa A4" para o conteúdo fluir, e deixamos o
 * paged.js paginar com @page + margin-boxes (que o Chrome não suporta sozinho).
 *
 * A pré-visualização React fica intacta — o paged.js só corre nesta cópia.
 */
// Polyfill paged.js auto-hospedado em public/ (o package bloqueia deep-imports
// via "exports"; servir como asset estático mantém a impressão offline-safe).
import { paletaPdf } from './pdfTheme';
import { loadOfficeSettings } from './officeSettings';

// A query de versão evita que o browser sirva uma cópia antiga do cache quando
// o polyfill for atualizado — bump ao trocar a versão do ficheiro em public/.
const pagedPolyfillUrl = '/paged.polyfill.js?v=0.4.3';

// Carrega a Montserrat (fonte do site) no iframe de impressão, para o PDF condizer
// com estudo360.pt. Sem isto o iframe cai para a fonte de sistema. CSP permite.
const fontLink = '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;500;600;700;800;900&display=swap">';

const esc = (s: string) => (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// content das margin-boxes do paged.js é uma string CSS — escapar aspas/barras
// e também quebras de linha/tabs: um \n cru no nome do escritório invalidaria a
// string CSS e fazia o @page perder rodapé e numeração silenciosamente.
const cssStr = (s: string) => (s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\A ').replace(/\r/g, '').replace(/\t/g, ' ');

/**
 * Remove TODOS os blocos `@media <…cond…> { … }` cuja condição (o texto entre
 * `@media` e o primeiro `{`) contém `condFragment`, equilibrando chavetas — lida
 * com regras aninhadas (ex.: um `@page` dentro do `@media print`).
 *
 * A versão anterior tinha um bug: quando o fragmento aparecia ANTES do primeiro
 * `{` (o caso normal `@media print {`), a condição saltava a remoção e o bloco
 * ficava. Isso deixava o `@media print { @page { margin:0 } body * { visibility:
 * hidden } }` das minutas/propostas a contaminar a impressão paged.js — sem
 * margens, sem numeração e com conteúdo escondido.
 */
function stripAtMedia(css: string, condFragment: string): string {
  let out = css;
  for (let guard = 0; guard < 50; guard++) {
    // localiza um @media cuja "cabeça" (até ao primeiro `{`) contenha o fragmento
    let found = -1, braceStart = -1, from = 0;
    for (;;) {
      const at = out.indexOf('@media', from);
      if (at === -1) break;
      const brace = out.indexOf('{', at);
      if (brace === -1) break;
      if (out.slice(at, brace).includes(condFragment)) { found = at; braceStart = brace; break; }
      from = at + 6;
    }
    if (found === -1) return out;
    // remove do `@media` até à chaveta de fecho correspondente (balanceada)
    let i = braceStart + 1, depth = 1;
    while (i < out.length && depth > 0) {
      if (out[i] === '{') depth++;
      else if (out[i] === '}') depth--;
      i++;
    }
    out = out.slice(0, found) + out.slice(i);
  }
  return out;
}

/** Remove a regra `@page { ... }` (sem condição) equilibrando chavetas. O paged.js
 *  precisa de ser o dono do @page para aplicar margens + margin-boxes; um @page do
 *  próprio documento entraria em conflito (ex.: o `margin: 1.8cm 1.4cm` do Word-HTML). */
function stripAtPage(css: string): string {
  let out = css;
  for (let guard = 0; guard < 20; guard++) {
    const m = /@page[^{]*\{/.exec(out);
    if (!m) return out;
    let i = m.index + m[0].length, depth = 1;
    while (i < out.length && depth > 0) {
      if (out[i] === '{') depth++;
      else if (out[i] === '}') depth--;
      i++;
    }
    out = out.slice(0, m.index) + out.slice(i);
  }
  return out;
}

/**
 * CSS de paginação partilhado: regras de quebra (orphans/widows, break-inside,
 * cabeçalho de tabela repetido) + bloco @page com margens A4 e margin-boxes
 * (rodapé esquerdo/direito + "Página X de Y"). Estas margin-boxes são o que o
 * Chrome NÃO suporta nativamente — daí o paged.js.
 */
function buildPageBreakCss(footerLeft: string, footerRight: string): string {
  // Cor do rodapé = cor do escritório (nunca o azul por omissão fixo).
  let corRodape = '#2D69B3';
  try { corRodape = paletaPdf(loadOfficeSettings().corPrimaria).medium; } catch { /* mantém o tom base */ }
  const C = { medium: corRodape };
  return `
    /* Regras de paginação (CSS Paged Media). */
    p, blockquote { orphans: 3; widows: 3; }
    tr, img, figure, .pp-keep, .mc-keep, .sigs, ul, li { break-inside: avoid; page-break-inside: avoid; }
    /* Não deixar um título/secção/total órfão no fundo da página. */
    h1, h2, h3, h4, .sec, .title { break-after: avoid; page-break-after: avoid; }
    .tot { break-before: avoid; page-break-before: avoid; }
    /* Cabeçalho/rodapé de tabela repetem em cada página. */
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
    table { break-inside: auto; }
    .pagedjs_page { position: relative; }
    .pp-foot-injected {
      position: absolute; left: 16mm; right: 16mm; bottom: 8mm;
      display: flex; justify-content: space-between; align-items: baseline;
      font: 8pt Georgia, serif; color: ${C.medium}; pointer-events: none;
    }
    @page {
      size: A4; margin: 18mm 16mm 20mm 16mm;
      @bottom-center {
        content: "Página " counter(page) " de " counter(pages);
        font: 9pt Georgia, 'Times New Roman', serif; color: ${C.medium};
      }
      @bottom-left  { content: "${cssStr(footerLeft)}";  font: 8pt Georgia, serif; color: ${C.medium}; }
      @bottom-right { content: "${cssStr(footerRight)}"; font: 8pt Georgia, serif; color: ${C.medium}; }
    }
    /* Primeira página sem o número repetido em cima do título (estética). */
  `;
}

interface PagedOpts {
  title: string;
  footerLeft?: string;   // ex.: nome do escritório
  footerRight?: string;  // ex.: estudo360.pt
  onSettled?: () => void; // chamado quando o diálogo de impressão é disparado (ou em erro/timeout)
}

export function printViaPaged(printRoot: HTMLElement, opts: PagedOpts): void {
  const clone = printRoot.cloneNode(true) as HTMLElement;
  // O nó de origem pode viver off-screen (ex.: contentor temporário com
  // left:-9999px para a captura fiel). Se esse posicionamento fosse clonado para
  // o iframe, o conteúdo renderizava fora da página → PDF em branco.
  // Repõe-se só o posicionamento (mantém zoom e outros estilos inline).
  clone.style.position = 'static';
  clone.style.left = 'auto';
  clone.style.top = 'auto';
  clone.style.right = 'auto';
  clone.style.bottom = 'auto';
  clone.style.transform = 'none';
  // Remove dicas de edição e qualquer elemento marcado para não imprimir.
  clone.querySelectorAll('.no-print').forEach(n => n.remove());

  // Recolher TODO o CSS da página (Tailwind + scoped) para preservar bg-*, gradient, rounded, etc
  let css = '';
  try {
    for (const ss of Array.from(document.styleSheets) as CSSStyleSheet[]) {
      try {
        const rules = ss.cssRules;
        if (!rules) continue;
        for (const r of Array.from(rules)) {
          // Ignorar @media print do documento (será tratado pelo paged.js) — mas manter bg
          const txt = (r as CSSRule).cssText || '';
          if (!txt) continue;
          // Evitar duplicar @font-face já injetado via fontLink
          css += txt + '\n';
        }
      } catch {}
    }
  } catch {}
  clone.querySelectorAll('style').forEach(s => { css += (s.textContent || '') + '\n'; s.remove(); });
  css = stripAtMedia(css, 'print');
  // Manter screen/max-width: os bg do Tailwind vivem aí dentro; só retiramos print para não conflitar
  // (antes tirava screen/max-width e perdia cores). Agora mantemos.
  css = stripAtPage(css);

  const footerLeft = cssStr(opts.footerLeft || '');
  const footerRight = cssStr(opts.footerRight || '');
  const footerLeftRaw = opts.footerLeft || '';
  const footerRightRaw = opts.footerRight || '';

  // Forçar impressão de backgrounds (Chrome tem opção "Background graphics" desligada por defeito)
  const pageCss = `
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .pp-page, .mc-page, .pdf-page {
      width: auto !important; min-height: 0 !important; box-shadow: none !important;
      margin: 0 !important; padding: 0 !important; overflow: visible !important;
    }
    .pdf-page { break-after: page; }
    .pdf-page:last-child { break-after: auto; }
    .pp-band { margin: 0 0 12mm 0 !important; }
    .pp-page ~ .pp-page .pp-band { display: none !important; }
    .mc-band { display: none !important; }
    .pp-foot { display: none !important; }
    [contenteditable] { outline: none !important; }
    .mc-fill { background: transparent !important; color: inherit !important; padding: 0 !important; font-weight: inherit !important; border-radius: 0 !important; }
    input { border: none !important; padding: 0 !important; background: transparent !important; -webkit-appearance: none; appearance: none; }
    input[type="number"] { text-align: right; }
    input::-webkit-outer-spin-button, input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  ` + buildPageBreakCss(footerLeft, footerRight);

  const fullDoc = `<!doctype html><html><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${css}\n${pageCss}</style>
</head><body>${clone.outerHTML}
<script src="${pagedPolyfillUrl}"></script>
</body></html>`;
  runPagedIframe(fullDoc, { left: footerLeftRaw, right: footerRightRaw }, opts.onSettled);
}

/**
 * Variante para os documentos da contabilista (Demonstrações & documentos), que
 * são HTML "Word" (string) renderizado num iframe — não um componente React.
 * Reaproveita o motor paged.js para dar margens em TODAS as páginas, rodapé
 * repetido e numeração "Página X de Y", que o `window.print()` do Chrome não faz.
 *
 * `fullHtml` é o documento já editado/serializado (sem `contenteditable`). Tiramos
 * o @page e o @media screen do próprio documento para o paged.js controlar a página.
 */
export function printHtmlViaPaged(fullHtml: string, opts: PagedOpts): void {
  const footerLeft = opts.footerLeft || '';
  const footerRight = opts.footerRight || '';
  const footerLeftRaw = opts.footerLeft || '';
  const footerRightRaw = opts.footerRight || '';

  let styleCss = '';
  let bodyHtml = fullHtml;
  try {
    const parsed = new DOMParser().parseFromString(fullHtml, 'text/html');
    parsed.querySelectorAll('style').forEach(s => { styleCss += (s.textContent || '') + '\n'; });
    bodyHtml = parsed.body ? parsed.body.innerHTML : fullHtml;
  } catch {
    /* fallback: usa o html cru */
  }

  styleCss = stripAtPage(styleCss);
  styleCss = stripAtMedia(styleCss, 'screen');
  styleCss = stripAtMedia(styleCss, 'print');

  const pageCss = styleCss + '\n' + buildPageBreakCss(footerLeft, footerRight);

  const fullDoc = `<!doctype html><html><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${pageCss}</style>
</head><body>${bodyHtml}
<script src="${pagedPolyfillUrl}"></script>
</body></html>`;
  runPagedIframe(fullDoc, { left: footerLeftRaw, right: footerRightRaw }, opts.onSettled);
}

/** Cria um iframe isolado, escreve o documento, espera o paged.js paginar e imprime. */
function runPagedIframe(fullDoc: string, foot: { left: string; right: string }, onSettled?: () => void): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:210mm;height:297mm;border:0;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(fullDoc);
  doc.close();

  // Espera o paged.js terminar a paginação (aparecem .pagedjs_page) e imprime.
  const win = iframe.contentWindow!;
  let done = false;
  const cleanup = () => { setTimeout(() => iframe.remove(), 60000); };
  const tryPrint = () => {
    if (done) return;
    done = true;
    try {
      const pages = [...doc.querySelectorAll('.pagedjs_page')];
      pages.forEach((pg, i) => {
        if (pg.querySelector('.pp-foot-injected')) return;
        const bar = doc.createElement('div');
        bar.className = 'pp-foot-injected';
        bar.innerHTML = '<span>' + esc(foot.left) + '</span><span>P\u00e1gina ' + (i + 1) + ' de ' + pages.length + '</span>';
        pg.appendChild(bar);
      });
      win.focus();
      // Sem esperar pelas fontes, a paginação do paged.js usa métricas de
      // fallback e as quebras mudam quando o PDF é gerado.
      const imprimir = () => { try { win.print(); } finally {} };
      if (win.document.fonts?.ready) win.document.fonts.ready.then(imprimir).catch(imprimir);
      else imprimir();
    } finally {
      onSettled?.();
      cleanup();
    }
  };
  // paged.js dispara este evento no document quando termina.
  doc.addEventListener('pagedjs:rendered', tryPrint as EventListener);
  // Fallback: faz polling por páginas renderizadas (caso o evento não dispare).
  let tries = 0;
  const poll = () => {
    if (done) return;
    if (doc.querySelector('.pagedjs_page')) { setTimeout(tryPrint, 150); return; }
    if (++tries > 120) { tryPrint(); return; } // ~12s de teto
    setTimeout(poll, 100);
  };
  setTimeout(poll, 200);
}


/**
 * Imprime um documento HTML numa única folha A4.
 *
 * Ao contrário do paged.js (que pagina por desenho), aqui mede-se a altura real
 * do conteúdo dentro de um iframe isolado e aplica-se `zoom` até caber. O piso
 * de escala protege a legibilidade: se não couber, sai uma segunda folha em vez
 * de texto a 4 pt.
 */
export function printHtmlUmaFolha(
  fullHtml: string,
  opts: { title: string; paisagem?: boolean; piso?: number; onSettled?: () => void },
): void {
  const piso = opts.piso ?? 0.70;
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:210mm;height:297mm;border:0;opacity:0;pointer-events:none;z-index:-1;';
  document.body.appendChild(iframe);

  let styleCss = '';
  let bodyHtml = fullHtml;
  try {
    const parsed = new DOMParser().parseFromString(fullHtml, 'text/html');
    parsed.querySelectorAll('style').forEach((s) => { styleCss += (s.textContent || '') + '\n'; });
    bodyHtml = parsed.body ? parsed.body.innerHTML : fullHtml;
  } catch {
    /* usa o html cru */
  }
  styleCss = stripAtPage(styleCss);
  styleCss = stripAtMedia(styleCss, 'print');

  const A4 = (297 * 96) / 25.4;
  const doc = iframe.contentDocument!;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8">${fontLink}<title>${esc(opts.title)}</title>
<style>${styleCss}
html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@page { size: A4 ${opts.paisagem ? 'landscape' : 'portrait'}; margin: 0; }
body { padding: 14mm 12mm; box-sizing: border-box; }
</style></head><body>${bodyHtml}</body></html>`);
  doc.close();

  const alvo = (opts.paisagem ? 210 : 297) * 96 / 25.4;
  setTimeout(async () => {
    try {
      try { await doc.fonts.ready; } catch {}
      const altura = Math.max(doc.body.scrollHeight, doc.documentElement.scrollHeight);
      let fator = Math.min(1, Math.max(piso, (alvo * 0.97) / Math.max(1, altura)));
      doc.body.style.zoom = String(fator);
      // Afina: com zoom o texto reflui e a altura muda.
      for (let i = 0; i < 3; i++) {
        const h = doc.body.scrollHeight;
        if (h * fator <= alvo * 0.97) break;
        fator = Math.max(piso, fator * ((alvo * 0.97) / (h * fator)) * 0.99);
        doc.body.style.zoom = String(fator);
      }
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    } finally {
      opts.onSettled?.();
      setTimeout(() => iframe.remove(), 1200);
    }
  }, 600);

  void A4;
}
