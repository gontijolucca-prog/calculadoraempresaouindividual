/**
 * Relatórios PDF reais (jsPDF) — simuladores, mapas e ficha do cliente.
 * Vectorial (texto selecionável), A4/A4 paisagem, logo e cor do escritório,
 * cabeçalho/rodapé.
 *
 * Dois modos:
 *  • Por omissão (uma folha): o construtor aceita um `fator` (1 = tamanho
 *    normal) que encolhe tipografia e espaçamentos, nunca abaixo de 0,85 nem
 *    de 8 pt. `save()` reconstrói o documento com fatores decrescentes até
 *    caber numa única página A4. Se nem no piso (0,85) couber, a tabela/matriz
 *    é truncada com um aviso explícito ("… mais N …"), para nunca sair uma
 *    segunda folha com uma linha órfã.
 *  • Multi-página (`multipagina: true`): paginação real, sem encolher, com
 *    quebras automáticas em tabelas/matrizes/parágrafos/notas, cabeçalho
 *    compacto repetido nas páginas 2+ e rodapé "Página X de Y" em todas as
 *    páginas. Nunca trunca conteúdo nem omite notas.
 *
 * Geometria (manual de formatação A4): margens laterais 18 mm, topo 16 mm,
 * conteúdo até 22 mm do bordo inferior; rodapé (8,5 pt) com linha de base a
 * 13 mm do bordo, filete 3 mm acima do texto e fundo do texto a ~12,3 mm
 * (dentro da zona de segurança ≥ 10 mm).
 */
import { jsPDF } from 'jspdf';
import { paletaRgb } from './pdfTheme';
import { loadOfficeSettings } from './officeSettings';
import { nomeMarcaDocumento } from './marcaDocumento';

export interface EscritorioPdf {
  nome?: string;
  corPrimaria?: string;
  logoDataUrl?: string;
}

export interface PdfOptions {
  titulo: string;
  subtitulo?: string;
  cliente?: string;
  nif?: string;
  escritorio?: EscritorioPdf;
  rodape?: string;
  paisagem?: boolean;
  nomeFicheiro?: string;
  /**
   * `true` = paginação real (sem encolher nem truncar; cabeçalho compacto nas
   * páginas 2+ e "Página X de Y" em todas). Por omissão `false`: uma folha,
   * como até aqui.
   */
  multipagina?: boolean;
}

export interface LinhaTabela { label: string; valor: string }

const MM = {
  margem: 18,
  topo: 16,
  /**
   * Filete do rodapé a 18,15 mm do bordo: fica 3 mm acima do topo do texto do
   * rodapé (8,5 pt, linha de base a 13 mm do bordo → fundo do texto a ~12,3 mm).
   */
  rodapeLinha: 18.15,
  /** Linha de base do texto do rodapé medida a partir do bordo inferior. */
  rodapeTexto: 13,
  /** Altura do bloco do cabeçalho compacto (páginas 2+). */
  topoCompacto: 11,
};

/** Piso de escala do modo de uma folha (nunca encolhe mais do que isto). */
const FATOR_MIN = 0.85;
/** Fatores tentados, do maior para o menor. */
const FATORES = [1, 0.95, 0.9, 0.85];
/** Tamanho mínimo absoluto de qualquer texto impresso. */
const FONTE_MIN = 8;
const MM_POR_PT = 0.352778;
/**
 * A tabela de larguras Helvetica do jsPDF é arredondada (ex.: 'a' = 0,55 em em
 * vez dos 0,556 reais; '€' = 0,53 em vez de 0,556), por isso o texto impresso
 * sai até ~1,1% mais largo do que o medido. As quebras usam uma largura ~1,5%
 * menor para que nenhuma linha encoste ou passe a margem direita.
 */
export const FATOR_LARGURA_TEXTO = 0.985;

export function slugFicheiro(s: string): string {
  return (s || 'Estudo360')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 90) || 'Estudo360';
}

/** Quantas linhas cabem em cada página (puro, testável). */
export function paginarLinhas(total: number, alturaLinha: number, alturaUtil: number): number[] {
  if (total <= 0) return [];
  const porPagina = Math.max(1, Math.floor(alturaUtil / Math.max(0.1, alturaLinha)));
  const paginas: number[] = [];
  let restantes = total;
  while (restantes > 0) {
    const n = Math.min(porPagina, restantes);
    paginas.push(n);
    restantes -= n;
  }
  return paginas;
}

function eur(v: number): string {
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(Number.isFinite(v) ? v : 0);
}
export { eur as formatarEuros };

/** Número em pt-PT com separador de milhares (ex.: `1 234 567,50`). */
export function formatarNumero(v: number, casas = 2): string {
  return new Intl.NumberFormat('pt-PT', {
    minimumFractionDigits: casas,
    maximumFractionDigits: casas,
  }).format(Number.isFinite(v) ? v : 0);
}

/**
 * A fonte Helvetica do jsPDF (WinAnsi) NÃO tem estes símbolos — troca só os
 * que faltam por texto ASCII legível, para nunca sair lixo no PDF.
 * — – × • … € e acentos EXISTEM na WinAnsi e são preservados (P1.3/D12).
 */
const GLIFOS: Record<string, string> = {
  '✓': 'OK', '✔': 'OK', '✕': 'X', '✖': 'X',
  '→': '->', '←': '<-',
  '‒': '-', '―': '-', '−': '-', '‑': '-',
  '⊘': 'N/A', '⌀': 'N/A', '≥': '>=', '≤': '<=', '∞': 'infinito', '≈': '~', '≠': '!=',
};
const GLIFOS_RE = /[✓✔✕✖→←‒―−‑⊘⌀≥≤∞≈≠]/g;

export function sanitizePdf(s: string): string {
  return String(s ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(GLIFOS_RE, c => GLIFOS[c] ?? c);
}

/** Corta uma linha com `…` visível se exceder `maxW` na fonte atual do doc. */
function truncarLinha(d: jsPDF, texto: string, maxW: number): string {
  const t = String(texto ?? '');
  if (maxW <= 0 || d.getTextWidth(t) <= maxW) return t;
  let s = t;
  while (s.length > 1 && d.getTextWidth(`${s}…`) > maxW) s = s.slice(0, -1);
  return `${s.replace(/\s+$/, '')}…`;
}

type Operacao =
  | { m: 'seccao'; a: [string] }
  | { m: 'tabela'; a: [LinhaTabela[], { destaquePrimeira?: boolean }?] }
  | { m: 'matriz'; a: [string[], string[][]] }
  | { m: 'paragrafo'; a: [string] }
  | { m: 'destaques'; a: [Array<{ label: string; valor: string }>] }
  | { m: 'nota'; a: [string] }
  | { m: 'espaco'; a: [number] };

export class RelatorioPdf {
  private doc: jsPDF;
  private opts: PdfOptions;
  private y: number;
  private largura: number;
  private altura: number;
  private cor: [number, number, number];
  private pal: ReturnType<typeof paletaRgb>;
  private f: number;
  private multipagina: boolean;
  private ops: Operacao[] = [];
  private aGravar = false;
  private forcarUmaFolha = false;
  private esgotado = false;
  private notaOmitida = false;
  private rodapeDesenhado = false;
  private nSec = 0;

  constructor(opts: PdfOptions, fator = 1) {
    // Todo o documento exportável sai com a identidade do escritório: o que o
    // chamador não passar (nome/cor/logo) vem das Definições do Escritório.
    let guardado: ReturnType<typeof loadOfficeSettings> | null = null;
    try { guardado = loadOfficeSettings(); } catch { /* sem definições locais */ }
    this.opts = {
      ...opts,
      escritorio: {
        nome: opts.escritorio?.nome?.trim() || guardado?.nome?.trim() || undefined,
        corPrimaria: opts.escritorio?.corPrimaria?.trim() || guardado?.corPrimaria?.trim() || undefined,
        logoDataUrl: opts.escritorio?.logoDataUrl || guardado?.logoDataUrl || undefined,
      },
    };
    this.multipagina = !!opts.multipagina;
    // Multi-página nunca encolhe; uma folha encolhe até ao piso de 0,85.
    this.f = this.multipagina ? 1 : Math.min(1, Math.max(FATOR_MIN, fator));
    this.forcarUmaFolha = !this.multipagina && this.f <= FATOR_MIN + 0.0001;
    this.doc = new jsPDF({ orientation: opts.paisagem ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    this.largura = this.doc.internal.pageSize.getWidth();
    this.altura = this.doc.internal.pageSize.getHeight();
    this.y = MM.topo;
    const hex = String(this.opts.escritorio?.corPrimaria || '').trim();
    const pal = paletaRgb(hex);
    this.pal = pal;
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    this.cor = m
      ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]
      : pal.blue;
    // Metadados: o PDF fica identificável em qualquer leitor (portabilidade).
    try {
      this.doc.setProperties({
        title: sanitizePdf(opts.titulo),
        subject: sanitizePdf(opts.subtitulo || 'Relatório'),
        author: nomeMarcaDocumento(this.opts.escritorio),
        creator: nomeMarcaDocumento(this.opts.escritorio),
        keywords: 'relatório, PDF',
      });
    } catch { /* versões antigas do jsPDF sem setProperties */ }
    this.doc.setCharSpace(0);
    this.cabecalho();
  }

  // ── escala ────────────────────────────────────────────────────────────────
  private fs(n: number): number { return Math.max(FONTE_MIN, n * this.f); }
  private v(n: number): number { return n * this.f; }
  private mmDePt(pt: number): number { return pt * MM_POR_PT; }
  private get margem(): number { return MM.margem; }

  private cabecalho() {
    const d = this.doc;
    const esc = this.opts.escritorio || {};
    const nome = sanitizePdf(nomeMarcaDocumento(esc));
    const hoje = new Intl.DateTimeFormat('pt-PT', { dateStyle: 'long' }).format(new Date());
    const direita = this.largura - this.margem;
    const larguraUtil = this.largura - this.margem * 2;

    // Fio de topo — assinatura discreta do documento.
    d.setFillColor(...this.cor);
    d.rect(0, 0, this.largura, 1.6, 'F');

    // Cabeça: logo do escritório (se existir) ou o NOME do escritório no lugar
    // da marca — nunca um "360" genérico. Data à direita, SEM charSpace, para
    // não sair da margem.
    const logo = String(esc.logoDataUrl || '');
    let logoDesenhado = false;
    if (logo.startsWith('data:image') && !logo.includes('svg')) {
      const formato = logo.includes('image/jpeg') || logo.includes('image/jpg') ? 'JPEG' : 'PNG';
      try { d.addImage(logo, formato, this.margem, this.y, 13, 13); logoDesenhado = true; } catch { /* formato estranho: segue só com o nome */ }
    }
    const xMarca = logoDesenhado ? this.margem + 16 : this.margem;

    // Data (topo direito) primeiro para medir quanto sobra para o nome.
    // Sem tracking: a largura medida é a largura real desenhada (dentro da margem).
    d.setCharSpace(0);
    const dataTopo = hoje.toUpperCase();
    d.setFont('helvetica', 'normal');
    d.setFontSize(this.fs(8));
    d.setTextColor(...this.pal.medium);
    const dataTopoW = d.getTextWidth(dataTopo);
    d.text(dataTopo, direita, this.y + 4.2, { align: 'right' });

    d.setFont('helvetica', 'bold');
    d.setFontSize(this.fs(logoDesenhado ? 9.6 : 11));
    d.setTextColor(...this.pal.dark);
    const maxNome = Math.max(30, direita - dataTopoW - 6 - xMarca);
    d.text(truncarLinha(d, nome, maxNome), xMarca, this.y + (logoDesenhado ? 4.6 : 5.4));
    d.setFont('helvetica', 'normal');
    d.setFontSize(this.fs(8));
    d.setTextColor(...this.pal.medium);
    d.text('DOCUMENTO CONFIDENCIAL', xMarca, this.y + (logoDesenhado ? 8.6 : 9.4));

    this.y += this.v(21);

    // Título em serifa — é isto que dá cara de documento, não de ecrã.
    d.setFont('times', 'bold');
    d.setFontSize(this.fs(23));
    d.setTextColor(...this.pal.dark);
    const titulo = d.splitTextToSize(sanitizePdf(this.opts.titulo), larguraUtil * FATOR_LARGURA_TEXTO) as string[];
    const lhTitulo = this.mmDePt(this.fs(23)) * 1.15;
    d.text(titulo, this.margem, this.y, { lineHeightFactor: 1.15 });
    this.y += titulo.length * lhTitulo + 1.5;

    if (this.opts.subtitulo) {
      d.setFont('helvetica', 'normal');
      d.setFontSize(this.fs(9));
      d.setTextColor(...this.pal.medium);
      const sub = d.splitTextToSize(sanitizePdf(this.opts.subtitulo), larguraUtil * FATOR_LARGURA_TEXTO) as string[];
      const lhSub = Math.max(this.v(4.4), this.mmDePt(this.fs(9)) * 1.2);
      d.text(sub, this.margem, this.y, { lineHeightFactor: 1.2 });
      this.y += sub.length * lhSub + 1;
    }

    // Faixa de identificação: cliente, NIF e emissão em colunas medidas a
    // partir da margem direita (nada sai da mancha útil).
    const yBase = this.y + this.v(3);
    d.setDrawColor(...this.cor);
    d.setLineWidth(0.5);
    d.line(this.margem, yBase, direita, yBase);
    const xData = direita - 46;
    const xNif = xData - 30;
    const rotulo = (txt: string, x: number) => {
      d.setFont('helvetica', 'bold');
      d.setFontSize(this.fs(8));
      d.setTextColor(...this.pal.medium);
      d.text(txt, x, yBase + this.v(4.2));
    };
    rotulo('CLIENTE / EMPRESA', this.margem);
    rotulo('NIF', xNif);
    rotulo('EMITIDO', xData);

    const larguraNome = Math.max(30, xNif - this.margem - 6);
    d.setFont('helvetica', 'bold');
    d.setFontSize(this.fs(9.2));
    d.setTextColor(...this.pal.dark);
    const nomeCliente = sanitizePdf(this.opts.cliente || '—');
    d.text(truncarLinha(d, nomeCliente, larguraNome), this.margem, yBase + this.v(9));

    const nif = sanitizePdf(this.opts.nif || '—');
    d.text(truncarLinha(d, nif, xData - xNif - 4), xNif, yBase + this.v(9));

    d.setFont('helvetica', 'normal');
    d.setFontSize(this.fs(8));
    d.setTextColor(...this.pal.dark);
    d.text(truncarLinha(d, sanitizePdf(hoje), direita - xData), xData, yBase + this.v(9));

    d.setDrawColor(...this.pal.line);
    d.setLineWidth(0.3);
    d.line(this.margem, yBase + this.v(11.6), direita, yBase + this.v(11.6));
    this.y = yBase + this.v(15);
  }

  /** Cabeçalho compacto das páginas 2+ (multi-página). */
  private cabecalhoCompacto() {
    const d = this.doc;
    const nome = sanitizePdf(nomeMarcaDocumento(this.opts.escritorio || {}));
    const direita = this.largura - this.margem;
    const larguraUtil = this.largura - this.margem * 2;
    const yLinha = MM.topo + 3.4;

    d.setFillColor(...this.cor);
    d.rect(0, 0, this.largura, 1.2, 'F');

    d.setFont('helvetica', 'bold');
    d.setFontSize(this.fs(9));
    d.setTextColor(...this.pal.dark);
    d.text(truncarLinha(d, nome, larguraUtil * 0.58), this.margem, yLinha);

    d.setFont('helvetica', 'normal');
    d.setFontSize(this.fs(8));
    d.setTextColor(...this.pal.medium);
    const maxDir = Math.max(20, larguraUtil * 0.42 - 6);
    d.text(truncarLinha(d, sanitizePdf(this.opts.titulo), maxDir), direita, yLinha, { align: 'right' });

    d.setDrawColor(...this.pal.line);
    d.setLineWidth(0.3);
    d.line(this.margem, MM.topo + 5.6, direita, MM.topo + 5.6);
    this.y = MM.topo + MM.topoCompacto;
  }

  private cabecaDePagina(): number {
    return MM.topo + this.v(4);
  }
  private limiteInferior(): number {
    // Margem inferior de 22 mm: o conteúdo termina acima do filete do rodapé
    // (a 18,15 mm do bordo) com folga, como nos presets do manual A4.
    return this.altura - 22;
  }

  private novaPagina() {
    this.doc.addPage();
    if (this.multipagina) this.cabecalhoCompacto();
    else this.y = this.cabecaDePagina();
  }

  /**
   * Garante espaço. Em multi-página abre sempre uma nova página (com cabeçalho
   * compacto). No modo de uma folha: acima do piso pagina (serve só para medir;
   * a versão final é reconstruída); no piso devolve `false` e o chamador
   * trunca/resume com aviso explícito.
   */
  private garantirAltura(h: number): boolean {
    if (this.y + h <= this.limiteInferior()) return true;
    if (this.multipagina || !this.forcarUmaFolha) {
      this.novaPagina();
      return true;
    }
    return false;
  }

  // ── API (registada para poder ser reproduzida noutra escala) ─────────────
  seccao(titulo: string): this {
    if (!this.aGravar) this.ops.push({ m: 'seccao', a: [titulo] });
    return this._seccao(titulo);
  }
  tabela(linhas: LinhaTabela[], opts: { destaquePrimeira?: boolean } = {}): this {
    if (!this.aGravar) this.ops.push({ m: 'tabela', a: [linhas, opts] });
    return this._tabela(linhas, opts);
  }
  matriz(cabecalho: string[], linhas: string[][]): this {
    if (!this.aGravar) this.ops.push({ m: 'matriz', a: [cabecalho, linhas] });
    return this._matriz(cabecalho, linhas);
  }
  paragrafo(texto: string): this {
    if (!this.aGravar) this.ops.push({ m: 'paragrafo', a: [texto] });
    return this._paragrafo(texto);
  }
  nota(texto: string): this {
    if (!this.aGravar) this.ops.push({ m: 'nota', a: [texto] });
    return this._nota(texto);
  }
  espaco(mm: number): this {
    if (!this.aGravar) this.ops.push({ m: 'espaco', a: [mm] });
    this.y = Math.min(this.y + this.v(mm), this.limiteInferior());
    return this;
  }

  /** Faixa de números-chave (até 3), como a abertura de um relatório anual. */
  destaques(itens: Array<{ label: string; valor: string }>): this {
    if (!itens.length) return this;
    if (!this.aGravar) this.ops.push({ m: 'destaques', a: [itens] });
    return this._destaques(itens);
  }

  private _destaques(itens: Array<{ label: string; valor: string }>): this {
    if (this.esgotado) return this;
    const d = this.doc;
    const vistos = new Set<string>();
    const lista = itens.filter((i) => {
      const chave = String(i.label).trim().toUpperCase();
      if (!chave || vistos.has(chave)) return false;
      vistos.add(chave);
      return true;
    }).slice(0, 3);
    if (!lista.length) return this;
    const largura = this.largura - this.margem * 2;
    const col = largura / lista.length;

    // Rótulos completos (P1.4): sem corte a 28 caracteres — quebram em linhas
    // dentro da coluna e o cartão cresce o necessário para os acolher.
    const fsRotulo = this.fs(8);
    const rotulos = lista.map((item, i) => {
      const maxW = Math.max(12, col - (i > 0 ? 8 : 4));
      d.setFont('helvetica', 'bold');
      d.setFontSize(fsRotulo);
      const linhas = d.splitTextToSize(sanitizePdf(String(item.label).toUpperCase()), maxW) as string[];
      return linhas.length ? linhas : [''];
    });
    const maxLinhasRotulo = Math.max(1, ...rotulos.map((l) => l.length));
    const extraRotulo = (maxLinhasRotulo - 1) * this.v(3.4);
    const altura = this.v(20) + extraRotulo;
    if (!this.garantirAltura(altura + this.v(4))) return this;

    d.setDrawColor(...this.pal.line);
    d.setLineWidth(0.3);
    d.line(this.margem, this.y, this.largura - this.margem, this.y);

    lista.forEach((item, i) => {
      const x = this.margem + col * i;
      const maxW = Math.max(12, col - (i > 0 ? 8 : 4));
      if (i > 0) {
        d.setDrawColor(...this.pal.line);
        d.line(x - 4, this.y + this.v(3), x - 4, this.y + altura - this.v(2));
      }
      d.setFont('helvetica', 'bold');
      d.setFontSize(fsRotulo);
      d.setTextColor(...this.pal.medium);
      d.setCharSpace(0);
      d.text(rotulos[i], x, this.y + this.v(5), { lineHeightFactor: 1.15 });
      // O valor encolhe (nunca abaixo de 8 pt) até caber na coluna; se mesmo
      // assim não couber, corta com "…" visível — nunca sai da mancha útil.
      const valor = sanitizePdf(String(item.valor ?? ''));
      d.setFont('times', 'bold');
      let fsVal = this.fs(18);
      d.setFontSize(fsVal);
      while (fsVal > FONTE_MIN && d.getTextWidth(valor) > maxW) {
        fsVal = Math.max(FONTE_MIN, fsVal - 0.5);
        d.setFontSize(fsVal);
      }
      d.setTextColor(...this.pal.dark);
      d.text(truncarLinha(d, valor, maxW), x, this.y + this.v(14.2) + extraRotulo);
    });

    this.y += altura;
    d.setDrawColor(...this.pal.line);
    d.setLineWidth(0.3);
    d.line(this.margem, this.y, this.largura - this.margem, this.y);
    this.y += this.v(5);
    return this;
  }

  private _seccao(titulo: string): this {
    if (this.esgotado) return this;
    // Em multi-página exige espaço para o título + primeira linha do bloco
    // seguinte (evita títulos órfãos no fim da página).
    const needed = this.multipagina ? this.v(14) + this.v(10) : this.v(14);
    if (!this.garantirAltura(needed)) return this;
    const d = this.doc;
    this.nSec += 1;
    const numero = String(this.nSec).padStart(2, '0');
    d.setFont('helvetica', 'bold');
    d.setFontSize(this.fs(8));
    d.setTextColor(...this.cor);
    d.text(numero, this.margem, this.y + this.v(2.8));
    d.setFontSize(this.fs(8.4));
    d.setTextColor(...this.pal.dark);
    const maxTitulo = this.largura - this.margem - (this.margem + 8);
    const txt = truncarLinha(d, sanitizePdf(titulo.toUpperCase()), maxTitulo);
    d.text(txt, this.margem + 8, this.y + this.v(2.8));
    this.y += this.v(5.4);
    // Filete que arranca no número e vai até à margem direita.
    d.setDrawColor(...this.pal.line);
    d.setLineWidth(0.35);
    d.line(this.margem + 8, this.y, this.largura - this.margem, this.y);
    this.y += this.v(4.4);
    return this;
  }

  private _tabela(linhas: LinhaTabela[], opts: { destaquePrimeira?: boolean } = {}): this {
    if (this.esgotado) return this;
    if (linhas.length === 0) return this._paragrafo('Sem dados para apresentar.');
    const d = this.doc;
    const largura = this.largura - this.margem * 2;
    const alturaLinha = this.v(6.4);
    d.setFontSize(this.fs(8.8));

    for (let i = 0; i < linhas.length; i++) {
      const linha = linhas[i];
      const ehTotal = /^(total|soma|resultado|valor final|a pagar|a receber)/i.test(String(linha.label).trim());
      d.setFont('helvetica', ehTotal ? 'bold' : 'normal');
      d.setFontSize(this.fs(8.8));
      const textoValor = sanitizePdf(linha.valor || '—');
      const textoLabel = sanitizePdf(linha.label);
      const valorLongo = d.getTextWidth(textoValor) > largura * 0.42;
      const linhasValor = d.splitTextToSize(textoValor, (valorLongo ? largura - 5 : largura * 0.42) * FATOR_LARGURA_TEXTO) as string[];
      const linhasLabel = d.splitTextToSize(textoLabel, (valorLongo ? largura - 5 : largura * 0.54) * FATOR_LARGURA_TEXTO) as string[];
      const h = valorLongo
        ? Math.max(alturaLinha, (linhasLabel.length + linhasValor.length) * this.v(4.2) + this.v(2.4))
        : Math.max(alturaLinha, Math.max(linhasValor.length, linhasLabel.length) * this.v(4.2) + this.v(3));
      if (!this.garantirAltura(h)) {
        // Só acontece no modo de uma folha, no piso de escala.
        const faltam = linhas.length - i;
        d.setFont('helvetica', 'italic');
        d.setFontSize(this.fs(8));
        d.setTextColor(...this.pal.medium);
        const yNota = Math.min(this.y + this.v(3.6), this.limiteInferior() - 2);
        d.text(`… mais ${faltam} linha(s); restantes secções não couberam numa folha A4.`, this.margem + 2.5, yNota);
        this.y = yNota;
        this.esgotado = true;
        break;
      }
      if (ehTotal) {
        d.setDrawColor(...this.pal.dark);
        d.setLineWidth(0.5);
        d.line(this.margem, this.y, this.largura - this.margem, this.y);
        d.setLineWidth(0.2);
        d.line(this.margem, this.y + 0.9, this.largura - this.margem, this.y + 0.9);
      }
      if (opts.destaquePrimeira && i === 0) {
        d.setTextColor(...this.pal.dark);
      } else {
        d.setTextColor(...this.pal.medium);
      }
      const cabecalhoTabela = opts.destaquePrimeira && i === 0;
      // Linha de pontos entre rótulo e valor (só quando o rótulo cabe numa linha).
      if (!cabecalhoTabela && !valorLongo && linhasLabel.length === 1 && !ehTotal) {
        d.setFont('helvetica', 'normal');
        d.setFontSize(this.fs(8.8));
        const fimRotulo = this.margem + 2.5 + d.getTextWidth(textoLabel);
        const inicioValor = this.largura - this.margem - 2.5 - Math.min(d.getTextWidth(textoValor), largura * 0.42) - 2;
        if (inicioValor - fimRotulo > 6) {
          d.setDrawColor(...this.pal.line);
          d.setLineWidth(0.15);
          d.setLineDashPattern([0.4, 1.4], 0);
          d.line(fimRotulo + 2, this.y + this.v(4.1), inicioValor, this.y + this.v(4.1));
          d.setLineDashPattern([], 0);
        }
      }
      d.setFont('helvetica', (ehTotal || cabecalhoTabela) ? 'bold' : 'normal');
      d.setTextColor(...(ehTotal || cabecalhoTabela ? this.pal.dark : this.pal.medium));
      if (cabecalhoTabela) {
        d.setFontSize(this.fs(6.2));
        // (o piso de 8 pt garante legibilidade; o rótulo é curto)
        d.text(linhasLabel.length === 1 ? String(linhasLabel[0]).toUpperCase() : linhasLabel, this.margem + 2.5, this.y + this.v(4.4), { lineHeightFactor: 1.2 });
        d.setFontSize(this.fs(8.6));
      } else {
        d.setFontSize(this.fs(8.8));
        d.text(linhasLabel, this.margem + 2.5, this.y + this.v(4.4), { lineHeightFactor: 1.2 });
      }
      d.setFont('helvetica', 'bold');
      d.setTextColor(...this.pal.dark);
      if (valorLongo) {
        d.setFont('helvetica', 'normal');
        d.setFontSize(this.fs(7.6));
        d.text(linhasValor, this.largura - this.margem - 2.5, this.y + this.v(4.4) + linhasLabel.length * this.v(4.2), { align: 'right', lineHeightFactor: 1.2 });
      } else {
        d.setFontSize(this.fs(8.8));
        d.text(linhasValor, this.largura - this.margem - 2.5, this.y + this.v(4.4), { align: 'right', lineHeightFactor: 1.2 });
      }
      d.setDrawColor(...this.pal.line);
      d.setLineWidth(0.2);
      d.line(this.margem, this.y + h, this.largura - this.margem, this.y + h);
      this.y += h;
    }
    this.y += this.v(4);
    return this;
  }

  private _matriz(cabecalho: string[], linhas: string[][]): this {
    if (this.esgotado) return this;
    if (linhas.length === 0) return this._paragrafo('Sem linhas para apresentar.');
    const d = this.doc;
    const multi = this.multipagina;
    const largura = this.largura - this.margem * 2;
    const cols = Math.max(1, cabecalho.length);
    const colWidths = cols >= 5
      ? [largura * 0.20, largura * 0.18, ...Array(Math.max(0, cols - 2)).fill(largura * 0.62 / Math.max(1, cols - 2))]
      : [largura * 0.34, ...Array(Math.max(0, cols - 1)).fill(largura * 0.66 / Math.max(1, cols - 1))];
    const xCols = colWidths.map((_, i) => this.margem + colWidths.slice(0, i).reduce((sum, w) => sum + w, 0));

    const fsCab = this.fs(multi ? 7.4 : 6.8);
    const fsCel = this.fs(multi ? 7.6 : 6.6);
    const lhCel = this.mmDePt(fsCel) * 1.2;
    const lhCab = this.mmDePt(fsCab) * 1.2;
    const alturaMin = this.v(7.6);
    const padCel = 2.0;

    d.setFont('helvetica', 'bold');
    d.setFontSize(fsCab);
    const headerLines = cabecalho.map((c, i) => {
      const lst = d.splitTextToSize(sanitizePdf(c), Math.max(4, colWidths[i] - 2) * FATOR_LARGURA_TEXTO) as string[];
      return lst.length ? lst : [''];
    });
    // Cabeçalho e células nunca são cortados em silêncio: o texto quebra em
    // tantas linhas quantas as necessárias e a linha da matriz cresce.
    const maxCab = Math.max(1, ...headerLines.map((l) => l.length));
    const alturaCab = Math.max(alturaMin, maxCab * lhCab + 2.6);

    const desenharCabecalho = () => {
      d.setFillColor(...this.pal.dark);
      d.rect(this.margem, this.y, largura, alturaCab, 'F');
      d.setTextColor(...this.pal.white);
      d.setFont('helvetica', 'bold');
      d.setFontSize(fsCab);
      headerLines.forEach((lst, i) => {
        const align = i < 2 ? 'left' : 'center';
        const x = i < 2 ? xCols[i] + 1.5 : xCols[i] + colWidths[i] / 2;
        d.text(lst, x, this.y + 3.6, { align, lineHeightFactor: 1.2 });
      });
      this.y += alturaCab;
    };

    // Pré-mede todas as linhas antes de desenhar nada: o cabeçalho e a 1.ª
    // linha têm de caber JUNTOS na página atual (senão o cabeçalho ficava
    // órfão no fundo, por baixo do limite de conteúdo e colado ao rodapé, e
    // voltava a sair na página seguinte). No modo de uma folha, se nem todas
    // as linhas cabem, reserva-se já o espaço do aviso de truncagem para ele
    // sair dentro da mancha em vez de sobre o filete do rodapé.
    const medidas: { celulas: string[][]; altura: number }[] = [];
    for (let idx = 0; idx < linhas.length; idx++) {
      const linha = linhas[idx];
      const celulas: string[][] = [];
      let maxLinhas = 1;
      for (let i = 0; i < cols; i++) {
        d.setFont('helvetica', i < 2 ? 'bold' : 'normal');
        d.setFontSize(fsCel);
        let lst = d.splitTextToSize(sanitizePdf(linha[i] ?? ''), Math.max(4, colWidths[i] - 2) * FATOR_LARGURA_TEXTO) as string[];
        if (!lst.length) lst = [''];
        celulas.push(lst);
        maxLinhas = Math.max(maxLinhas, lst.length);
      }
      medidas.push({ celulas, altura: Math.max(alturaMin, maxLinhas * lhCel + padCel) });
    }
    const total = linhas.length;
    const primeiraAltura = medidas[0]?.altura ?? alturaMin;
    if (this.y + alturaCab + primeiraAltura > this.limiteInferior()) {
      if (multi || !this.forcarUmaFolha) {
        this.novaPagina();
      } else {
        // Uma folha no piso de escala: não cabe o cabeçalho + 1.ª linha.
        // Não se desenha um cabeçalho órfão; sai só o aviso, dentro da mancha.
        this.esgotado = true;
        d.setFont('helvetica', 'italic');
        d.setFontSize(this.fs(8));
        d.setTextColor(...this.pal.medium);
        const yAviso = Math.min(this.y + this.v(3.6), this.limiteInferior() - this.v(1.2));
        d.text(`… mais ${total} registo(s) na aplicação (não cabiam numa folha A4).`, this.margem + 1.5, yAviso);
        this.y = yAviso;
        return this;
      }
    }

    let limiteLinhas = this.limiteInferior();
    if (!multi) {
      let yy = this.y + alturaCab;
      let cabemTodas = true;
      for (const m of medidas) {
        if (yy + m.altura > limiteLinhas) { cabemTodas = false; break; }
        yy += m.altura;
      }
      if (!cabemTodas) limiteLinhas -= this.v(6);
    }

    desenharCabecalho();
    let cortadas = 0;
    for (let idx = 0; idx < total; idx++) {
      const { celulas, altura: alturaLinha } = medidas[idx];
      if (this.y + alturaLinha > limiteLinhas) {
        if (multi) {
          // Nova página com o cabeçalho da matriz repetido no topo.
          this.novaPagina();
          desenharCabecalho();
        } else {
          // Uma folha: conta o que falta e resume no fim (aviso explícito).
          cortadas = total - idx;
          break;
        }
      }
      if (idx % 2 === 1) {
        d.setFillColor(...this.pal.pale);
        d.rect(this.margem, this.y, largura, alturaLinha, 'F');
      }
      celulas.forEach((texto, i) => {
        d.setFont('helvetica', i < 2 ? 'bold' : 'normal');
        d.setFontSize(fsCel);
        d.setTextColor(...(i === 0 ? this.pal.dark : this.pal.medium));
        const align = i < 2 ? 'left' : 'center';
        const x = i < 2 ? xCols[i] + 1.5 : xCols[i] + colWidths[i] / 2;
        d.text(texto, x, this.y + 3.5, { align, lineHeightFactor: 1.2 });
      });
      d.setDrawColor(...this.pal.line);
      d.setLineWidth(0.15);
      d.line(this.margem, this.y + alturaLinha, this.largura - this.margem, this.y + alturaLinha);
      this.y += alturaLinha;
    }
    if (cortadas > 0) {
      this.esgotado = true;
      d.setFont('helvetica', 'italic');
      d.setFontSize(this.fs(8));
      d.setTextColor(...this.pal.medium);
      d.text(`… mais ${cortadas} registo(s) na aplicação (não cabiam numa folha A4).`, this.margem + 1.5, this.y + this.v(3.6));
      this.y += this.v(6);
    }
    this.y += this.v(4);
    return this;
  }

  private _paragrafo(texto: string): this {
    if (this.esgotado) return this;
    const d = this.doc;
    d.setFont('helvetica', 'normal');
    d.setFontSize(this.fs(8.8));
    d.setTextColor(...this.pal.medium);
    const linhas = d.splitTextToSize(sanitizePdf(texto), (this.largura - this.margem * 2) * FATOR_LARGURA_TEXTO) as string[];
    d.setCharSpace(0);
    let cortadas = 0;
    for (let i = 0; i < linhas.length; i++) {
      if (!this.garantirAltura(this.v(5))) { cortadas = linhas.length - i; break; }
      d.text(linhas[i], this.margem, this.y + this.v(3));
      this.y += this.v(4.6);
    }
    if (cortadas > 0) {
      this.esgotado = true;
      d.setFont('helvetica', 'italic');
      d.setFontSize(this.fs(8));
      d.setTextColor(...this.pal.medium);
      d.text(`… ${cortadas} linha(s) de texto não cabiam nesta folha A4.`, this.margem, Math.min(this.y + this.v(3), this.limiteInferior() - 2));
      this.y = Math.min(this.y + this.v(5), this.limiteInferior() - 2);
    }
    this.y += this.v(2);
    return this;
  }

  private _nota(texto: string): this {
    if (this.esgotado) return this;
    const d = this.doc;
    const fsNota = this.fs(7.8);
    if (this.multipagina) return this._notaMulti(texto, fsNota);
    d.setFont('helvetica', 'normal');
    d.setFontSize(fsNota);
    const linhas = d.splitTextToSize(sanitizePdf(texto), this.largura - this.margem * 2 - 8) as string[];
    const h = linhas.length * this.v(4.2) + this.v(5);
    if (!this.garantirAltura(h)) { this.notaOmitida = true; return this; }
    d.setFillColor(...this.pal.pale);
    d.setDrawColor(...this.pal.blue);
    d.setLineWidth(0.7);
    d.line(this.margem, this.y, this.margem, this.y + h);
    d.roundedRect(this.margem, this.y, this.largura - this.margem * 2, h, 1.5, 1.5, 'F');
    d.setTextColor(...this.pal.dark);
    d.setFont('helvetica', 'normal');
    d.setFontSize(fsNota);
    d.setCharSpace(0);
    const lhFactor = this.v(4.2) / Math.max(0.1, this.mmDePt(fsNota));
    d.text(linhas, this.margem + 3.5, this.y + this.v(4.4), { lineHeightFactor: lhFactor });
    this.y += h + this.v(4);
    return this;
  }

  /**
   * Nota em multi-página: nunca é omitida. Se não couber no espaço restante,
   * passa inteira para a página seguinte; se for maior do que uma página,
   * divide-se em caixas consecutivas sem cortar linhas.
   */
  private _notaMulti(texto: string, fsNota: number): this {
    const d = this.doc;
    const largura = this.largura - this.margem * 2;
    d.setFont('helvetica', 'normal');
    d.setFontSize(fsNota);
    const linhas = d.splitTextToSize(sanitizePdf(texto), largura - 8) as string[];
    if (!linhas.length) return this;
    const lh = this.mmDePt(fsNota) * 1.35;
    const padTopo = 4.2;
    const desc = this.mmDePt(fsNota) * 0.23;
    const padBase = 2.2;
    const alturaBloco = (n: number) => padTopo + Math.max(0, n - 1) * lh + desc + padBase;
    const capacidade = () => Math.max(1, Math.floor((this.limiteInferior() - this.y - padTopo - desc - padBase) / lh) + 1);

    const capMax = Math.floor((this.limiteInferior() - (MM.topo + MM.topoCompacto) - padTopo - desc - padBase) / lh) + 1;
    let i = 0;
    // Se a nota inteira cabe numa página nova mas não no resto desta, muda de página.
    if (linhas.length <= capMax && capacidade() < linhas.length) this.novaPagina();
    while (i < linhas.length) {
      let cap = capacidade();
      if (cap < 1) {
        // O bloco anterior pode ter deixado o cursor abaixo do limite (ex.: o
        // espaçamento no fim de uma tabela): abre página antes de desenhar.
        this.novaPagina();
        cap = Math.max(1, capacidade());
      }
      // Evita deixar uma única linha órfã no fundo da página.
      const restantes = linhas.length - i;
      if (cap < restantes && restantes - cap === 1 && cap > 1) cap -= 1;
      const n = Math.min(restantes, cap);
      const h = alturaBloco(n);
      d.setFillColor(...this.pal.pale);
      d.setDrawColor(...this.pal.blue);
      d.setLineWidth(0.7);
      d.line(this.margem, this.y, this.margem, this.y + h);
      d.roundedRect(this.margem, this.y, largura, h, 1.5, 1.5, 'F');
      d.setTextColor(...this.pal.dark);
      d.setFont('helvetica', 'normal');
      d.setFontSize(fsNota);
      d.setCharSpace(0);
      d.text(linhas.slice(i, i + n), this.margem + 3.5, this.y + padTopo, { lineHeightFactor: 1.35 });
      this.y += h + this.v(4);
      i += n;
      if (i < linhas.length) this.novaPagina();
    }
    return this;
  }

  private rodapes() {
    if (this.rodapeDesenhado) return;
    const d = this.doc;
    const total = d.getNumberOfPages();
    const escritorio = nomeMarcaDocumento(this.opts.escritorio);
    let notaBase = this.opts.rodape
      || `Cálculos indicativos — confirme com o seu Contabilista Certificado.${(!this.multipagina && this.notaOmitida) ? ' Nota legal omitida por falta de espaço.' : ''}`;
    notaBase = sanitizePdf(notaBase);
    const fsRod = this.fs(8.5); // 8,5–9 pt no manual; nunca abaixo de 8 pt
    const yLinha = this.altura - MM.rodapeLinha;
    const yTexto = this.altura - MM.rodapeTexto;
    const direita = this.largura - this.margem;

    for (let p = 1; p <= total; p++) {
      d.setPage(p);
      d.setDrawColor(...this.pal.line);
      d.setLineWidth(0.3);
      d.line(this.margem, yLinha, direita, yLinha);

      // Numeração só a partir de 2 páginas (D10/P1.2): um documento de uma
      // página não mostra «Página 1 de 1».
      const rotuloPagina = total > 1 ? `Página ${p} de ${total}` : '';
      d.setFont('helvetica', 'bold');
      d.setFontSize(fsRod);
      d.setCharSpace(0);
      const wPag = rotuloPagina ? d.getTextWidth(rotuloPagina) : 0;
      if (rotuloPagina) {
        d.setTextColor(...this.pal.dark);
        d.text(rotuloPagina, direita, yTexto, { align: 'right' });
      }

      // Esquerda: nota de rodapé (ou nome do escritório se o chamador não der nota).
      // Nunca invade o bloco "Página X de Y"; se for maior, corta com "…" visível.
      const maxEsq = Math.max(20, direita - wPag - 8 - this.margem);
      d.setFont('helvetica', 'normal');
      d.setFontSize(fsRod);
      d.setTextColor(...this.pal.medium);
      const textoEsq = truncarLinha(d, notaBase || sanitizePdf(escritorio), maxEsq);
      d.text(textoEsq, this.margem, yTexto);
    }
    this.rodapeDesenhado = true;
  }

  /** Reproduz as operações neste documento (usado na procura do fator certo). */
  private reproduzir(ops: Operacao[]) {
    this.aGravar = true;
    for (const op of ops) {
      switch (op.m) {
        case 'seccao': this._seccao(op.a[0]); break;
        case 'tabela': this._tabela(op.a[0], op.a[1] || {}); break;
        case 'matriz': this._matriz(op.a[0], op.a[1]); break;
        case 'paragrafo': this._paragrafo(op.a[0]); break;
        case 'nota': this._nota(op.a[0]); break;
        case 'destaques': this._destaques(op.a[0]); break;
        case 'espaco':
          this.y = Math.min(this.y + this.v(op.a[0]), this.limiteInferior());
          break;
      }
    }
    this.aGravar = false;
  }

  /**
   * Em multi-página devolve o próprio documento (já paginado, 1 folha de
   * escala). No modo de uma folha: tenta fatores decrescentes até caber numa
   * página A4. Devolve o doc, o fator usado e o nº de páginas.
   */
  private escolherParaUmaFolha(): { doc: jsPDF; fator: number; paginas: number } {
    if (this.multipagina) {
      this.rodapes();
      return { doc: this.doc, fator: 1, paginas: this.doc.getNumberOfPages() };
    }
    let doc = this.doc;
    let fator = this.f;
    let paginas = this.numeroPaginas;
    for (const f of FATORES) {
      const tentativa = new RelatorioPdf(this.opts, f);
      tentativa.reproduzir(this.ops);
      tentativa.rodapes();
      doc = tentativa.doc;
      fator = f;
      paginas = tentativa.doc.getNumberOfPages();
      if (paginas <= 1) break;
    }
    return { doc, fator, paginas };
  }

  save(nome?: string): number {
    const base = nome || this.opts.nomeFicheiro || this.opts.titulo || 'documento';
    if (this.multipagina) {
      this.rodapes();
      this.doc.save(`${slugFicheiro(base)}.pdf`);
      return 1;
    }
    const { doc, fator } = this.escolherParaUmaFolha();
    doc.save(`${slugFicheiro(base)}.pdf`);
    return fator;
  }

  /** PDF final em bytes (para testes e geração fora do browser). */
  paraBytes(): Uint8Array {
    const { doc } = this.escolherParaUmaFolha();
    return new Uint8Array(doc.output('arraybuffer') as ArrayBuffer);
  }

  /** Nº de páginas com que o ficheiro sai (para testes). */
  paginasFinais(): number {
    return this.escolherParaUmaFolha().paginas;
  }

  /** Fator de escala usado (1 em multi-página; para testes). */
  fatorFinal(): number {
    return this.escolherParaUmaFolha().fator;
  }

  /** Para testes: quantas páginas sairiam com um dado fator. */
  paginasComFator(fator: number): number {
    const t = new RelatorioPdf(this.opts, fator);
    t.reproduzir(this.ops);
    return t.doc.getNumberOfPages();
  }

  get numeroPaginas(): number {
    return this.doc.getNumberOfPages();
  }
}

/**
 * Helper documentado para MAPAS e quadros (matrizes longas: Quadro Resumo,
 * Mapa de Controlo, Mapa de RH, Dashboard):
 *
 *   const pdf = criarRelatorioMapa({ titulo: 'Quadro Resumo de Obrigações',
 *     subtitulo: '…', escritorio: escritorioPdf(), paisagem: true,
 *     nomeFicheiro: 'Quadro-Resumo-2026' });
 *   pdf.matriz(cabecalho, linhas);  // cabeçalho repetido em cada página
 *   pdf.nota('…');                  // nunca omitida
 *   pdf.save();                     // rodapé "Página X de Y" em todas
 *
 * Em multi-página `matriz` nunca trunca linhas e repete o cabeçalho da matriz
 * no topo de cada página nova; o cabeçalho compacto do escritório e o rodapé
 * com numeração também se repetem.
 */
export function criarRelatorioMapa(opts: Omit<PdfOptions, 'multipagina'>): RelatorioPdf {
  return new RelatorioPdf({ ...opts, multipagina: true });
}

export default RelatorioPdf;
