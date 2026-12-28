// Testes do registry dos 7 templates + motor de marca (contraste WCAG).
// Correr: node --import tsx src/lib/deck/templates.test.ts
import {
  DECK_TEMPLATES, DECK_TEMPLATE_IDS, TEMPLATE_LIST, DEFAULT_TEMPLATE,
  isTemplateId, resolveTemplateId, type DeckTemplateId,
} from './templates';
import { deriveBrand, parseHex, contrastRatio, rgbToHex, hueOf, readableOn, mixHex } from './color';

let fails = 0;
function check(label: string, cond: boolean) {
  if (!cond) { fails++; console.error(`✗ ${label}`); }
  else console.log(`✓ ${label}`);
}

// ── Registry ────────────────────────────────────────────────────────────────
check('existem exactamente 7 templates', DECK_TEMPLATE_IDS.length === 7 && TEMPLATE_LIST.length === 7);
check('ids únicos', new Set(DECK_TEMPLATE_IDS).size === 7);
check('cada definição tem o id certo', TEMPLATE_LIST.every((t) => DECK_TEMPLATES[t.id].id === t.id));
check('nomes e números únicos', new Set(TEMPLATE_LIST.map((t) => t.nome)).size === 7 && new Set(TEMPLATE_LIST.map((t) => t.numero)).size === 7);
check('todos têm conceito, melhor uso e fontes', TEMPLATE_LIST.every((t) => t.conceito.length > 20 && t.melhorUso.length > 10 && t.fontes.display && t.fontes.corpo));
check('fallbacks de marca são hex válidos', TEMPLATE_LIST.every((t) => !!parseHex(t.fallbackBrand) && !!parseHex(t.surface) && !!parseHex(t.mixWith)));
check('isTemplateId aceita os 7', DECK_TEMPLATE_IDS.every((id) => isTemplateId(id)));
check('isTemplateId rejeita lixo', !isTemplateId('editorial') && !isTemplateId(undefined) && !isTemplateId(''));
check('resolve mantém template válido', resolveTemplateId('horizonte', 'claro') === 'horizonte');
check('resolve mapeia tema escuro antigo', resolveTemplateId(undefined, 'escuro') === 'sala-conselho');
check('resolve mapeia tema brand antigo', resolveTemplateId('inexistente', 'brand') === 'grelha-12');
check('resolve default para propostas antigas claras', resolveTemplateId(undefined, 'claro') === DEFAULT_TEMPLATE && resolveTemplateId() === DEFAULT_TEMPLATE);

// ── Motor de marca ─────────────────────────────────────────────────────────
check('parseHex lê #RGB e #RRGGBB', rgbToHex(parseHex('#abc')!) === '#AABBCC' && rgbToHex(parseHex('#0677FF')!) === '#0677FF');
check('parseHex rejeita inválidos', parseHex('azul') === null && parseHex('#12345') === null && parseHex('') === null);
check('contraste preto/branco = 21', Math.abs(contrastRatio({ r: 0, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }) - 21) < 0.01);
check('mixHex mistura', mixHex('#000000', '#FFFFFF', 0.5) === '#808080');
check('matiz: vermelho ~0/360, azul ~240', Math.abs((hueOf({ r: 255, g: 0, b: 0 }) ?? 0) % 360) < 1 && Math.abs((hueOf({ r: 0, g: 0, b: 255 }) ?? 0) - 240) < 1);
check('matiz cinzento = null', hueOf({ r: 128, g: 128, b: 128 }) === null);

const marcas = ['#0B3B5E', '#D7261E', '#F2C230', '#7A5AF8', '#0A0A0A'];
for (const id of DECK_TEMPLATE_IDS) {
  const def = DECK_TEMPLATES[id];
  for (const marca of marcas) {
    const t = deriveBrand(marca, { fallback: def.fallbackBrand, surface: def.surface, mixWith: def.mixWith });
    const okInk = contrastRatio(parseHex(t.brandInk)!, parseHex(def.surface)!) >= 4.5;
    const okOn = contrastRatio(parseHex(t.onBrand)!, parseHex(t.brand)!) >= 4.5;
    if (!okInk || !okOn) check(`contraste ${def.numero} × ${marca}`, false);
  }
}
check('marca legível nos 7 templates × 5 cores (brandInk ≥ 4,5 e onBrand ≥ 4,5)', fails === 0);

const lo = deriveBrand('', { fallback: '#7B1E2B', surface: '#F4EFE4', mixWith: '#17140F' });
check('sem cor do escritório usa fallback', lo.brand === '#7B1E2B');
const invalida = deriveBrand('não-é-cor', { fallback: '#7B1E2B', surface: '#F4EFE4', mixWith: '#17140F' });
check('cor inválida usa fallback', invalida.brand === '#7B1E2B');
const marcaClara = deriveBrand('#FFE66D', { fallback: '#7B1E2B', surface: '#F4EFE4', mixWith: '#17140F' });
check('marca amarela clara: texto sobre a marca é escuro', marcaClara.onBrand === '#141210');
check('readableOn devolve branco sobre azul escuro', readableOn('#0B3B5E') === '#FFFFFF');
check('brandSoft é mistura 12%', lo.brandSoft === rgbToHex({ r: Math.round(0x7B * 0.12 + 0xF4 * 0.88), g: Math.round(0x1E * 0.12 + 0xEF * 0.88), b: Math.round(0x2B * 0.12 + 0xE4 * 0.88) }));

if (fails > 0) {
  console.error(`\n${fails} falha(s)`);
  process.exit(1);
}
console.log('\nTodos os testes de templates e marca passaram.');
