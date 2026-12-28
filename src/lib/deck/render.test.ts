// Smoke tests de render dos 7 templates × 7 tipos de card (react-dom/server).
// Correr: node --import tsx src/lib/deck/render.test.ts
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DeckCardView, DeckCards, DeckPrintRoot, DeckPrintStyles, themeColors } from '../../components/deck/DeckRenderer';
import { DECK_TEMPLATE_IDS, TEMPLATE_LIST, type DeckTemplateId } from './templates';
import type { DeckCard, CardKind } from './types';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

const brand = {
  nome: 'Escritório Alfa', corPrimaria: '#0B3B5E', email: 'geral@alfa.pt', telefone: '210 000 000',
  website: 'https://alfa.pt', localidade: 'Lisboa',
};
const SOLID_BRAND = { ...brand, logoDataUrl: 'data:image/png;base64,iVBORw0KGgo=' };

const cards: Record<CardKind, DeckCard> = {
  cover: { id: 'k1', kind: 'cover', title: 'Proposta de Serviços de Contabilidade', subtitle: 'Escritório Alfa · Café Central Lda', body: '28 de dezembro de 2026' },
  section: { id: 'k2', kind: 'section', title: 'Sobre nós', subtitle: 'Escritório em Lisboa', body: 'Contabilidade de proximidade desde 2010. '.repeat(8) },
  bullets: { id: 'k3', kind: 'bullets', title: 'Âmbito da proposta', subtitle: 'Serviços incluídos', items: Array.from({ length: 6 }, (_, i) => ({ label: `Serviço ${i + 1}`, note: 'Descrição curta do serviço incluído.', value: `${50 + i * 10} €/mês` })) },
  stats: { id: 'k4', kind: 'stats', title: 'Resultados do exercício', subtitle: 'Números reais', items: [{ label: 'Volume de negócios', value: '300 mil €' }, { label: 'RAI', value: '45 mil €', note: 'estimativa' }, { label: 'IRC', value: '9 mil €' }, { label: 'Líquido', value: '34 mil €' }] },
  pricing: { id: 'k5', kind: 'pricing', title: 'Investimento', subtitle: '245 € / mês + IVA (301 € com IVA) · 3 618 €/ano', items: Array.from({ length: 8 }, (_, i) => ({ label: `Linha de honorários ${i + 1}`, note: 'Incluído no acompanhamento mensal.', value: `${30 + i * 5} €/mês` })), body: 'Valores mensais sem IVA, calculados a partir da tabela de honorários do escritório.' },
  timeline: { id: 'k6', kind: 'timeline', title: 'Arranque', subtitle: 'Primeiros passos', items: [{ label: '01', value: 'Validação da proposta', note: 'Esclarecemos dúvidas.' }, { label: '02', value: 'Reunião de arranque', note: 'Recolha de acessos.' }, { label: '03', value: 'Início do acompanhamento', note: 'Contabilidade em curso.' }] },
  contact: { id: 'k7', kind: 'contact', title: 'Próximo passo', subtitle: 'Responda a esta proposta.', items: [{ label: 'Contacto', value: 'geral@alfa.pt · 210 000 000' }, { label: 'Website', value: 'https://alfa.pt' }, { label: 'Sede', value: 'Rua A 1, 1000-001 Lisboa' }] },
};

const total = DECK_TEMPLATE_IDS.length;
const markupByTemplate: Record<string, string> = {};

for (const tpl of DECK_TEMPLATE_IDS) {
  for (const kind of Object.keys(cards) as CardKind[]) {
    let html = '';
    try {
      html = renderToStaticMarkup(React.createElement(DeckCardView, {
        card: cards[kind], tema: 'claro', brand: SOLID_BRAND, template: tpl, index: 2, total: 8,
        clienteNome: 'Café Central Lda', data: '28 de dezembro de 2026', ano: '2026', validade: '27/01/2027',
      }));
    } catch (e) {
      check(`${tpl}/${kind} renderiza sem erro (${String(e)})`, false);
      continue;
    }
    const ok = html.includes('data-deck-template="' + tpl + '"') && html.includes('deck-card') && html.includes('dt-slide')
      && html.includes('--brand:') && html.includes('--brand-ink:')
      && !html.includes('undefined') && !html.includes('NaN') && !html.includes('Infinity');
    check(`${tpl}/${kind} renderiza limpo`, ok);
    if (kind === 'cover') markupByTemplate[tpl] = html;
    if (kind === 'contact') markContato(html, tpl);
    if (kind === 'pricing') markPreco(html, tpl);
  }
}

function markContato(html: string, tpl: string) {
  check(`${tpl}/contact mostra contactos reais`, html.includes('geral@alfa.pt'));
  check(`${tpl}/contact tem rodapé/página`, html.includes('2') && html.includes('8'));
}
function markPreco(html: string, tpl: string) {
  check(`${tpl}/pricing mostra total e linhas`, html.includes('245 €') && html.includes('Linha de honorários 8'));
}

// Sete capas diferentes entre si.
check('as 7 capas são visualmente distintas (markup diferente)', new Set(Object.values(markupByTemplate)).size === 7);
check('cobrem os 7 templates', Object.keys(markupByTemplate).length === total && total === 7);

// Conteúdo aparece em todos (título e cliente na capa).
for (const tpl of DECK_TEMPLATE_IDS) {
  const html = markupByTemplate[tpl];
  check(`${tpl}: capa mostra título`, html.includes('Proposta de Serviços') || html.includes('PROPOSTA DE SERVIÇOS'));
  check(`${tpl}: capa mostra cliente`, html.includes('Café Central Lda'));
  check(`${tpl}: capa tem logótipo com alt`, html.includes('alt="Logótipo Escritório Alfa"'));
  check(`${tpl}: capa tem wordmark quando não há logo`, (() => {
    const semLogo = renderToStaticMarkup(React.createElement(DeckCardView, { card: cards.cover, brand, template: tpl, data: '28 de dezembro de 2026' }));
    return semLogo.includes('Escritório Alfa') && !semLogo.includes('<img');
  })());
}

// Sem dados mínimos (só título) não rebenta.
for (const tpl of DECK_TEMPLATE_IDS) {
  const minimo: DeckCard = { id: 'm', kind: 'cover', title: 'Proposta' };
  const html = renderToStaticMarkup(React.createElement(DeckCardView, { card: minimo, brand, template: tpl }));
  check(`${tpl}: capa mínima sem crash`, html.includes('Proposta'));
}

// Propostas antigas (sem template) caem pelo tema.
const legadoClaro = renderToStaticMarkup(React.createElement(DeckCardView, { card: cards.cover, tema: 'claro', brand }));
const legadoEscuro = renderToStaticMarkup(React.createElement(DeckCardView, { card: cards.cover, tema: 'escuro', brand }));
const legadoBrand = renderToStaticMarkup(React.createElement(DeckCardView, { card: cards.cover, tema: 'brand', brand }));
check('legado claro → primeira-pagina', legadoClaro.includes('data-deck-template="primeira-pagina"'));
check('legado escuro → sala-conselho', legadoEscuro.includes('data-deck-template="sala-conselho"'));
check('legado brand → grelha-12', legadoBrand.includes('data-deck-template="grelha-12"'));

// DeckCards + PrintRoot.
const sequencia = [cards.cover, cards.section, cards.contact];
const deckHtml = renderToStaticMarkup(React.createElement(DeckCards, { cards: sequencia, brand, template: 'horizonte', clienteNome: 'Café Central Lda', data: '28 de dezembro de 2026' }));
check('DeckCards renderiza um slide por card', (deckHtml.match(/class="[^"]*dt-slide/g) || []).length === 3);
check('DeckCards aplica o template escolhido', (deckHtml.match(/data-deck-template="horizonte"/g) || []).length === 3);
const printHtml = renderToStaticMarkup(React.createElement(DeckPrintRoot, { cards: sequencia, brand, template: 'riso-razao', clienteNome: 'Café Central Lda' }));
check('DeckPrintRoot tem #deck-print-root com uma .deck-page por card', printHtml.includes('id="deck-print-root"') && (printHtml.match(/class="deck-page"/g) || []).length === 3);
check('DeckPrintRoot usa o mesmo template', (printHtml.match(/data-deck-template="riso-razao"/g) || []).length === 3);
const styles = renderToStaticMarkup(React.createElement(DeckPrintStyles));
check('DeckPrintStyles define @page 16:9 e break-after', styles.includes('size: 297mm 167.06mm') && styles.includes('break-after: page') && styles.includes('#deck-print-root'));
check('DeckPrintStyles esconde a lista pública (.no-print) e zera o contentor da página pública', styles.includes('.no-print { display: none !important; }') && styles.includes('.deck-public-root { min-height: 0 !important; }'));
check('themeColors legado continua disponível', themeColors('claro', brand).bg === '#FFFFFF');
check('TEMPLATE_LIST tem 7 definições', TEMPLATE_LIST.length === 7);

// Cores de marca extremas (amarela clara e quase preta) renderizam sem crash e com tokens.
for (const tpl of DECK_TEMPLATE_IDS as readonly DeckTemplateId[]) {
  for (const cor of ['#F2C230', '#0A0A0A', '#7A5AF8', 'invalida', '']) {
    const html = renderToStaticMarkup(React.createElement(DeckCardView, { card: cards.pricing, brand: { ...brand, corPrimaria: cor }, template: tpl, data: '28 de dezembro de 2026' }));
    if (!html.includes('--brand:')) check(`${tpl} cor ${cor || 'vazia'}: tokens presentes`, false);
  }
}
check('variação de cores extremas renderiza nos 7 templates', true);

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes de render dos templates passaram.');
