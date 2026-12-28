/**
 * Motor de marca dos templates: contraste WCAG, mistura de cores e escolha de
 * tinta legível. PURO — sem DOM, sem CSS — para poder ser testado e para o
 * mesmo resultado sair no editor, na página pública e no PDF.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface BrandTokens {
  /** Cor da marca (hex válido, ou o fallback do template). */
  brand: string;
  /** Marca escurecida/clareada até ≥ 4,5:1 contra a superfície — para texto. */
  brandInk: string;
  /** Texto por cima de `--brand` (preenchimentos). */
  onBrand: string;
  /** Marca suave: 12% marca + 88% superfície. */
  brandSoft: string;
  /** Luminância relativa da marca. */
  luminance: number;
  /** Matiz (0–360) ou null se cinzento. */
  hue: number | null;
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const NEAR_BLACK: Rgb = { r: 20, g: 18, b: 16 }; // #141210

export function parseHex(value?: string | null): Rgb | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return {
      r: parseInt(raw[0] + raw[0], 16),
      g: parseInt(raw[1] + raw[1], 16),
      b: parseInt(raw[2] + raw[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return {
      r: parseInt(raw.slice(0, 2), 16),
      g: parseInt(raw.slice(2, 4), 16),
      b: parseInt(raw.slice(4, 6), 16),
    };
  }
  return null;
}

export function rgbToHex(rgb: Rgb): string {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(rgb.r)}${c(rgb.g)}${c(rgb.b)}`.toUpperCase();
}

function channel(n: number): number {
  const s = n / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** weight = fração de `a` (0..1). */
export function mixRgb(a: Rgb, b: Rgb, weightA: number): Rgb {
  const w = Math.max(0, Math.min(1, weightA));
  return {
    r: a.r * w + b.r * (1 - w),
    g: a.g * w + b.g * (1 - w),
    b: a.b * w + b.b * (1 - w),
  };
}

export function mixHex(a: string, b: string, weightA: number): string {
  const ra = parseHex(a);
  const rb = parseHex(b);
  if (!ra || !rb) return a;
  return rgbToHex(mixRgb(ra, rb, weightA));
}

/** Matiz em graus (0–360), ou null para cinzentos. */
export function hueOf(rgb: Rgb): number | null {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.02) return null;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export interface DeriveBrandOpts {
  fallback: string;
  surface: string;
  mixWith: string;
}

/**
 * Calcula os tokens de marca:
 * - `brand` = cor do escritório (se hex válido) ou fallback do modelo;
 * - `brandInk` = marca misturada com `mixWith` em passos de 5% até ≥ 4,5:1
 *   contra `surface` (mantém o matiz, garante leitura);
 * - `onBrand` = branco ou tinta quase preta, o que tiver mais contraste;
 * - `brandSoft` = 12% marca + 88% superfície.
 */
export function deriveBrand(brandRaw: string | null | undefined, opts: DeriveBrandOpts): BrandTokens {
  const parsed = parseHex(brandRaw) ?? parseHex(opts.fallback) ?? { r: 0, g: 119, b: 255 };
  const surface = parseHex(opts.surface) ?? WHITE;
  const mixWith = parseHex(opts.mixWith) ?? NEAR_BLACK;
  const brand = rgbToHex(parsed);
  const surfaceLum = relativeLuminance(surface);
  const whiteContrast = contrastRatio(parsed, WHITE);
  const blackContrast = contrastRatio(parsed, NEAR_BLACK);
  const onBrand = rgbToHex(whiteContrast >= blackContrast ? WHITE : NEAR_BLACK);

  // Se a marca já é um fundo claro, o texto por cima é escuro; `brandInk`
  // continua a ser a versão legível contra a superfície do papel.
  let ink = parsed;
  for (let step = 0; step <= 20; step++) {
    if (contrastRatio(ink, surface) >= 4.5) break;
    ink = mixRgb(ink, mixWith, 1 - (step + 1) * 0.05);
  }
  const brandSoft = rgbToHex(mixRgb(parsed, surface, 0.12));
  void surfaceLum;
  return {
    brand,
    brandInk: rgbToHex(ink),
    onBrand,
    brandSoft,
    luminance: relativeLuminance(parsed),
    hue: hueOf(parsed),
  };
}

/** Texto legível por cima de uma cor de preenchimento arbitrária. */
export function readableOn(bgHex: string, light = '#FFFFFF', dark = '#141210'): string {
  const bg = parseHex(bgHex);
  const l = parseHex(light) ?? WHITE;
  const d = parseHex(dark) ?? NEAR_BLACK;
  if (!bg) return dark;
  return contrastRatio(bg, l) >= contrastRatio(bg, d) ? rgbToHex(l) : rgbToHex(d);
}
