import { jsPDF } from 'jspdf';
import type { PreviSaState } from '../previSaState';
import { calculate, reavaliar3PPC, type CalcResult } from './previsaCalc';
import { sanitizePdf, slugFicheiro, FATOR_LARGURA_TEXTO } from './reportPdf';
import { paletaRgb } from './pdfTheme';
import { loadOfficeSettings } from './officeSettings';
import { nomeMarcaDocumento } from './marcaDocumento';

export interface PrevisãoEscritorio {
  nome?: string;
  logoDataUrl?: string;
  corPrimaria?: string;
  nif?: string;
  cedulaProfissional?: string;
  numeroInscricaoOCC?: string;
  email?: string;
  telefone?: string;
  morada?: string;
  codigoPostal?: string;
  localidade?: string;
}

function fmt(n: number): string {
  const v = typeof n === 'number' && Number.isFinite(n) ? (n === 0 ? 0 : n) : 0;
  return new Intl.NumberFormat('pt-PT', { style: 'currency', currency: 'EUR' }).format(v);
}

// ── Geometria A4 (manual de formatação): margens laterais/topo 18/16 mm,
// conteúdo até 22 mm do bordo inferior, rodapé a 13 mm do bordo com filete
// 3 mm acima do texto. Nada é desenhado a menos de 10 mm de qualquer bordo.
const W = 210;
const H = 297;
const M = 18;
const TOP = 16;
const RIGHT = W - M;
const CW = W - 2 * M; // 174 mm
const LIMITE = H - 22; // zona de conteúdo termina a 22 mm do bordo
const RODAPE_LINHA = H - 18.15;
const RODAPE_TEXTO = H - 13;
const TOPO_COMPACTO = TOP + 11;
const PT_MM = 0.352778;
const mm = (pt: number) => pt * PT_MM;

const REGIME_LABEL: Record<string, string> = {
  geral: 'Regime geral (Continental)',
  madeira: 'Região Autónoma da Madeira',
  acores: 'Região Autónoma dos Açores',
  interioridade: 'Interioridade',
  startup: 'Startup',
};
const TERRITORIO_LABEL: Record<string, string> = {
  continental: 'Continental',
  madeira: 'Madeira',
  acores: 'Açores',
};

type LinhaValor = { label: string; valor: string; forte?: boolean };
type Cor = [number, number, number];

/**
 * PDF do Previsão — Modelo 22.
 *
 * Layout desenhado a partir de um cursor `y` medido com `splitTextToSize`:
 * cada bloco (apuramento/liquidação, faixa do total, PPC, rendimentos/gastos,
 * notas, enquadramento, indicadores) calcula a sua altura real antes de ser
 * desenhado e, se não couber, passa para a página seguinte. Nunca há caixas nem
 * indicadores omitidos e nenhuma linha é cortada. Em multi-página o cabeçalho
 * compacto (escritório + título) repete-se nas páginas 2+ e o rodapé
 * "Página X de Y" sai em todas as páginas, com o total real de páginas.
 *
 * Q07 e Q10 são apresentados de forma reconciliável: cada linha extra só
 * aparece quando o campo correspondente é diferente de zero e a soma das
 * linhas mostradas dá exatamente o total (inclui ajustamentos ao RAI,
 * acréscimos/deduções, prejuízos, benefícios, juros, PEC, retenções, PC, PAC,
 * CDT e IRC de períodos anteriores).
 */
export function criarPrevisãoPdf(state: PreviSaState, nome: string, escritorio: PrevisãoEscritorio = {}): jsPDF {
  // O que o chamador não passar vem das Definições do Escritório (logo incluído).
  try {
    const g = loadOfficeSettings();
    const definido = Object.fromEntries(Object.entries(escritorio).filter(([, v]) => v !== undefined && v !== ''));
    escritorio = { ...g, ...definido } as PrevisãoEscritorio;
  } catch { /* sem definições locais: usa o que veio */ }
  const r: CalcResult = calculate(state);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setCharSpace(0);
  const P = paletaRgb(escritorio.corPrimaria);
  const hoje = new Intl.DateTimeFormat('pt-PT').format(new Date());
  const nomeEscritorio = nomeMarcaDocumento(escritorio);
  const nomeCliente = (state.designacao || '').trim() || (nome || '').trim() || 'Empresa';
  const nifCliente = String(state.nif || '').trim();
  const st = state as unknown as Record<string, unknown>;
  const campo = (k: string) => Number(st[k]) || 0;

  try {
    doc.setProperties({
      title: sanitizePdf(`Previsão — Modelo 22 · ${nomeCliente}`),
      subject: sanitizePdf(`Previsão de IRC — Modelo 22 · Período ${state.periodo || '—'}`),
      author: sanitizePdf(nomeEscritorio),
      creator: sanitizePdf(nomeEscritorio),
      keywords: 'Previsão, IRC, Modelo 22, Q07, Q09, Q10',
    });
  } catch { /* versões antigas do jsPDF sem setProperties */ }

  let y = TOP;

  /** Corta com "..." visível se exceder a largura na fonte atual do doc. */
  const truncar = (texto: string, maxW: number): string => {
    if (maxW <= 0 || doc.getTextWidth(texto) <= maxW) return texto;
    let s = texto;
    while (s.length > 1 && doc.getTextWidth(`${s}...`) > maxW) s = s.slice(0, -1);
    return `${s.replace(/\s+$/, '')}...`;
  };

  const quebrar = (texto: string, largura: number): string[] => {
    // Largura ~1,5% menor: a tabela Helvetica do jsPDF é arredondada e o texto
    // real sai até ~1,1% mais largo do que o medido (ver FATOR_LARGURA_TEXTO).
    const linhas = doc.splitTextToSize(sanitizePdf(texto), Math.max(8, largura * FATOR_LARGURA_TEXTO)) as string[];
    return linhas.length ? linhas : [''];
  };

  // ── Cabeçalho compacto (páginas 2+) ─────────────────────────────────────────
  const cabecalhoCompacto = () => {
    doc.setFillColor(...P.blue);
    doc.rect(0, 0, W, 1.2, 'F');
    const yLinha = TOP + 3.4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...P.dark);
    doc.text(truncar(sanitizePdf(nomeEscritorio), CW * 0.6), M, yLinha);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...P.medium);
    doc.text(truncar('Previsão - Modelo 22', CW * 0.36), RIGHT, yLinha, { align: 'right' });
    doc.setDrawColor(...P.line);
    doc.setLineWidth(0.3);
    doc.line(M, TOP + 5.6, RIGHT, TOP + 5.6);
    y = TOPO_COMPACTO;
  };

  const novaPagina = () => {
    doc.addPage();
    cabecalhoCompacto();
  };

  // ── Cabeçalho da página 1 ───────────────────────────────────────────────────
  const occ = [
    escritorio.cedulaProfissional ? `Cédula ${escritorio.cedulaProfissional}` : '',
    escritorio.numeroInscricaoOCC ? `OCC ${escritorio.numeroInscricaoOCC}` : '',
  ].filter(Boolean).join(' · ');
  const contacto = [escritorio.email, escritorio.telefone].filter(Boolean).join(' · ');
  const morada = [escritorio.morada, escritorio.codigoPostal, escritorio.localidade].filter(Boolean).join(', ');

  doc.setFillColor(...P.blue);
  doc.rect(0, 0, W, 1.6, 'F');

  // Lado direito primeiro (mede-se a largura para o lado esquerdo nunca lá entrar).
  const rotDir = 'DOCUMENTO CONFIDENCIAL';
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  const wRotDir = doc.getTextWidth(rotDir);
  doc.setFont('helvetica', 'normal');
  const wDataDir = doc.getTextWidth(hoje);
  const wDir = Math.max(wRotDir, wDataDir);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(...P.medium);
  doc.text(rotDir, RIGHT, TOP + 3.6, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.text(hoje, RIGHT, TOP + 3.6 + 3.9, { align: 'right' });

  const blocoDirFim = TOP + 3.6 + 3.9 + 2.5;
  const logo = String(escritorio.logoDataUrl || '');
  let xTexto = M;
  let logoDesenhado = false;
  if (logo.startsWith('data:image') && !logo.includes('svg')) {
    const formato = logo.includes('image/png') ? 'PNG' : 'JPEG';
    try {
      doc.addImage(logo, formato, M, TOP, 16, 16);
      xTexto = M + 20;
      logoDesenhado = true;
    } catch { /* formato exótico: segue só com o nome */ }
  }
  // Largura disponível para o bloco do escritório: nunca toca no bloco da direita.
  const larguraTexto = Math.max(40, CW - wDir - 8 - (xTexto - M));

  // Nome do escritório (bold) + contactos (8 pt), tudo medido e quebrado.
  let base = TOP + 3.6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(logoDesenhado ? 10.5 : 11.5);
  doc.setTextColor(...P.dark);
  const lhNome = mm(logoDesenhado ? 10.5 : 11.5) * 1.2;
  const nomeLinhas = quebrar(nomeEscritorio, larguraTexto);
  for (const linha of nomeLinhas) {
    doc.text(linha, xTexto, base);
    base += lhNome;
  }
  const linhasContacto: string[] = [];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  const bloco1 = [escritorio.nif ? `NIF ${escritorio.nif}` : '', occ, contacto].filter(Boolean).join(' · ');
  if (bloco1) linhasContacto.push(...quebrar(bloco1, larguraTexto));
  if (morada) linhasContacto.push(...quebrar(morada, larguraTexto));
  doc.setTextColor(...P.medium);
  for (const linha of linhasContacto) {
    doc.text(linha, xTexto, base);
    base += 3.7;
  }
  const blocoEsqFim = Math.max(base, logoDesenhado ? TOP + 16 + 2 : TOP);
  const yCabFim = Math.max(blocoEsqFim, blocoDirFim);

  // Título em serifa + identificação do cliente (designação/NIF do estado, se existirem).
  let baseTitulo = yCabFim + 9.5;
  doc.setFont('times', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(...P.dark);
  doc.text('Previsão — Modelo 22', M, baseTitulo);
  baseTitulo += 5.4;

  const subLinha = `${nomeCliente}${nifCliente ? ` · NIF ${nifCliente}` : ''} · Período ${state.periodo || '—'}`;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...P.medium);
  for (const linha of quebrar(subLinha, CW)) {
    doc.text(linha, M, baseTitulo);
    baseTitulo += 4.2;
  }
  baseTitulo += 0.6;
  doc.setDrawColor(...P.line);
  doc.setLineWidth(0.3);
  doc.line(M, baseTitulo, RIGHT, baseTitulo);
  y = baseTitulo + 6.5;

  // ── Blocos genéricos ────────────────────────────────────────────────────────
  const paragrafo = (
    texto: string,
    o: { tamanho?: number; estilo?: 'normal' | 'bold' | 'italic'; cor?: Cor; x?: number; largura?: number; gap?: number } = {},
  ) => {
    const tamanho = o.tamanho ?? 8.6;
    const estilo = o.estilo ?? 'normal';
    const cor = o.cor ?? P.medium;
    const x = o.x ?? M;
    const largura = o.largura ?? CW;
    const lh = mm(tamanho) * 1.38;
    doc.setFont('helvetica', estilo);
    doc.setFontSize(tamanho);
    doc.setTextColor(...cor);
    const linhas = quebrar(texto, largura);
    for (const linha of linhas) {
      if (y + lh > LIMITE) novaPagina();
      doc.setFont('helvetica', estilo);
      doc.setFontSize(tamanho);
      doc.setTextColor(...cor);
      doc.text(linha, x, y + mm(tamanho) * 0.95);
      y += lh;
    }
    if (o.gap) y += o.gap;
  };

  /**
   * Título de secção. `minimoDepois` é a altura do primeiro bloco que vem a
   * seguir: o título só fica na página se caber juntamente com esse bloco —
   * nunca fica órfão no fundo da página (ex.: «Indicadores» sozinho no fim).
   */
  const tituloSecao = (texto: string, gapDepois = 2.2, minimoDepois = 0) => {
    const h = 5.4 + gapDepois;
    if (y + h + minimoDepois > LIMITE) novaPagina();
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...P.dark);
    doc.text(sanitizePdf(texto), M, y + 3.3);
    y += h;
  };

  const COL_GAP = 8;
  const colW = (CW - COL_GAP) / 2;
  const xL = M;
  const xR = M + colW + COL_GAP;

  /**
   * Colunas com linhas rótulo→valor. Mede TODAS as linhas primeiro (o rótulo
   * quebra em `splitTextToSize` na largura que sobra ao valor); a altura do
   * bloco é a da coluna mais alta. Se não couber no resto da página, o bloco
   * inteiro passa para a página seguinte; nunca é cortado.
   */
  const desenharColunas = (
    cols: Array<{ x: number; titulo: string; linhas: LinhaValor[] }>,
    opts: { fs: number; lh: number; reguas?: boolean } = { fs: 8.6, lh: 3.75 },
  ) => {
    const { fs, lh, reguas = false } = opts;
    const medir = (linhas: LinhaValor[]) => linhas.map((ln) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(fs);
      const wVal = doc.getTextWidth(ln.valor);
      doc.setFont('helvetica', ln.forte ? 'bold' : 'normal');
      doc.setFontSize(fs);
      const larguraLabel = Math.max(14, colW - wVal - 3.5);
      const quebrado = doc.splitTextToSize(sanitizePdf(ln.label), larguraLabel * FATOR_LARGURA_TEXTO) as string[];
      const texto = quebrado.length ? quebrado : [''];
      return { texto, valor: ln.valor, forte: !!ln.forte, h: texto.length * lh + 1.4 };
    });
    const medidas = cols.map((c) => medir(c.linhas));
    const alturaColuna = (ms: ReturnType<typeof medir>) => 5.2 + 1.6 + ms.reduce((s, m) => s + m.h, 0);
    const h = Math.max(...medidas.map(alturaColuna));
    if (y + h > LIMITE) novaPagina();

    cols.forEach((col, ci) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.8);
      doc.setTextColor(...P.dark);
      doc.text(truncar(sanitizePdf(col.titulo), colW), col.x, y + 3.6);
      doc.setDrawColor(...P.line);
      doc.setLineWidth(0.4);
      doc.line(col.x, y + 5.2, col.x + colW, y + 5.2);
      let yy = y + 5.2 + 1.6;
      col.linhas.forEach((ln, idx) => {
        const m = medidas[ci][idx];
        const base = yy + mm(fs) * 0.95;
        if (ln.forte && idx > 0) {
          doc.setDrawColor(...P.line);
          doc.setLineWidth(0.25);
          doc.line(col.x, yy - 0.5, col.x + colW, yy - 0.5);
        }
        doc.setFont('helvetica', ln.forte ? 'bold' : 'normal');
        doc.setFontSize(fs);
        doc.setTextColor(...(ln.forte ? P.dark : P.medium));
        m.texto.forEach((t, li) => doc.text(t, col.x, base + li * lh));
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(fs);
        doc.setTextColor(...P.dark);
        doc.text(m.valor, col.x + colW, base, { align: 'right' });
        if (reguas) {
          doc.setDrawColor(...P.line);
          doc.setLineWidth(0.15);
          doc.line(col.x, yy + m.h - 0.9, col.x + colW, yy + m.h - 0.9);
        }
        yy += m.h;
      });
    });
    y += h + 4;
  };

  // ── Q07 (apuramento) e Q10 (liquidação) reconciliáveis ──────────────────────
  const q07: LinhaValor[] = [];
  q07.push({ label: 'Total de rendimentos', valor: fmt(r.totalRendimentos) });
  q07.push({ label: 'Total de gastos', valor: fmt(r.totalGastos ? -Math.abs(r.totalGastos) : 0) });
  const impostoDiferido = campo('rai_8122_db') - campo('rai_8122_cr');
  if (state.useRaiCalc) {
    if (Math.abs(impostoDiferido) >= 0.005) {
      q07.push({ label: 'Imposto diferido (8122)', valor: fmt(impostoDiferido) });
    }
    q07.push({ label: 'Resultado antes de impostos', valor: fmt(r.effectiveRai), forte: true });
  } else {
    q07.push({ label: 'Resultado antes de impostos (RAI)', valor: fmt(r.effectiveRai), forte: true });
  }
  const ajuste708 = (r.c708 || 0) - (r.effectiveRai || 0);
  if (Math.abs(ajuste708) >= 0.005) {
    q07.push({ label: 'Ajustamentos ao RAI (campo 708)', valor: fmt(ajuste708) });
  }
  if (Math.abs(r.acrescer) >= 0.005) {
    q07.push({ label: 'Acréscimos (campo 753)', valor: fmt(r.acrescer) });
  }
  if (Math.abs(r.c776) >= 0.005) {
    q07.push({ label: 'Deduções (campo 776)', valor: fmt(-Math.abs(r.c776)) });
  }
  if ((r.lucroTributavel || 0) <= 0 && (r.prejuizoFiscal || 0) > 0) {
    q07.push({ label: 'Prejuízo fiscal do período', valor: fmt(r.prejuizoFiscal) });
  }
  q07.push({ label: 'Lucro tributável', valor: fmt(r.lucroTributavel || 0), forte: true });
  if (Math.abs(r.prejuziosEfetivos) >= 0.005) {
    q07.push({ label: 'Prejuízos utilizados', valor: fmt(-Math.abs(r.prejuziosEfetivos)) });
  }
  if (Math.abs(state.beneficiosFiscais || 0) >= 0.005) {
    q07.push({ label: 'Benefícios fiscais', valor: fmt(-Math.abs(state.beneficiosFiscais)) });
  }
  q07.push({ label: 'Matéria coletável (Q09)', valor: fmt(r.materiaColetavel || 0), forte: true });

  const q10: LinhaValor[] = [];
  q10.push({ label: 'IRC (coleta)', valor: fmt(r.ircColeta || 0) });
  q10.push({ label: 'Derrama estadual', valor: fmt(r.derramaEstadual || 0) });
  q10.push({ label: 'Derrama municipal', valor: fmt(r.derrMunicipal || 0) });
  q10.push({ label: 'IRC antes de deduções (campo 378)', valor: fmt(r.c378 || 0), forte: true });
  // Deduções limitadas ao IRC antes de deduções: o excesso não é usado (c358 = max(0, c378 - deduções)).
  const deducoesUsadas = Math.min(r.deducoesColeta || 0, r.c378 || 0);
  q10.push({ label: 'Deduções à coleta (campo 357)', valor: fmt(deducoesUsadas ? -deducoesUsadas : 0) });
  q10.push({ label: 'IRC liquidado (campo 358)', valor: fmt(r.c358 || 0), forte: true });
  q10.push({ label: 'Tributações autónomas', valor: fmt(r.taTotal || 0) });
  const extraQ10: Array<[string, number]> = [
    ['c366', campo('c366')],
    ['c369', campo('c369')],
    ['pecPagamentos', -campo('pecPagamentos')],
    ['retencoesFonte', -campo('retencoesFonte')],
    ['pcPagamentos', -campo('pcPagamentos')],
    ['pacPagamentos', -campo('pacPagamentos')],
    ['c379', -campo('c379')],
    ['c363', campo('c363')],
    ['c372', campo('c372')],
  ];
  const nomesQ10: Record<string, string> = {
    c366: 'Juros compensatórios (campo 366)',
    c369: 'Juros de mora (campo 369)',
    pecPagamentos: 'PEC pago (campo 356)',
    retencoesFonte: 'Retenções na fonte (campo 359)',
    pcPagamentos: 'Pagamentos por conta (campo 360)',
    pacPagamentos: 'Pagamentos adicionais (campo 374)',
    c379: 'Dedução especial CDT (campo 379)',
    c363: 'IRC de períodos anteriores (campo 363)',
    c372: 'Reposição de benefícios fiscais (campo 372)',
  };
  for (const [k, v] of extraQ10) {
    if (Math.abs(v) >= 0.005) q10.push({ label: nomesQ10[k], valor: fmt(v) });
  }
  q10.push({ label: 'Total a pagar / a recuperar (campo 367)', valor: fmt(r.c367 || 0), forte: true });

  desenharColunas(
    [
      { x: xL, titulo: 'Apuramento (Q07)', linhas: q07 },
      { x: xR, titulo: 'Liquidação (Q10)', linhas: q10 },
    ],
    { fs: 8.6, lh: 3.75 },
  );

  // ── Faixa do resultado ──────────────────────────────────────────────────────
  const hFaixa = 18;
  if (y + hFaixa > LIMITE) novaPagina();
  doc.setFillColor(...P.light);
  doc.setDrawColor(...P.line);
  doc.setLineWidth(0.3);
  doc.rect(M, y, CW, hFaixa, 'FD');
  doc.setFillColor(...P.blue);
  doc.rect(M, y, 3, hFaixa, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...P.dark);
  doc.text('Total a pagar / a recuperar', M + 6, y + 6.8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...P.medium);
  doc.text('Modelo 22 · campo 367 (positivo = a pagar; negativo = a recuperar)', M + 6, y + 11.2);
  doc.setFont('helvetica', 'bold');
  let fsTotal = 14;
  const txtTotal = fmt(r.c367 || 0);
  doc.setFontSize(fsTotal);
  while (fsTotal > 8 && doc.getTextWidth(txtTotal) > CW - 12) {
    fsTotal = Math.max(8, fsTotal - 0.5);
    doc.setFontSize(fsTotal);
  }
  doc.setTextColor(...P.blue);
  doc.text(txtTotal, RIGHT - 4, y + 11.8, { align: 'right' });
  y += hFaixa + 5;

  // ── 3.º PPC do ANO simulado + estimativa do próximo ano ─────────────────────
  const ppcAno = Number(state.ppcPrestacaoAno || 0);
  if (ppcAno > 0) {
    const rec = reavaliar3PPC(state, ppcAno);
    const acao = rec.tipo === 'suspender'
      ? 'não pagar — suspender'
      : rec.tipo === 'limitar'
        ? `pagar ${fmt(rec.valor)} (limitado)`
        : `pagar ${fmt(rec.valor)}`;
    const razao = rec.tipo === 'suspender'
      ? 'PPC já pagos ≥ IRC estimado'
      : rec.tipo === 'limitar'
        ? '3.º PPC normal acima da diferença em falta'
        : 'diferença ≥ 3.º PPC normal';
    paragrafo(`3.º PPC ${state.periodo || ''} — ${acao}`, { tamanho: 8.8, estilo: 'bold', cor: P.dark, gap: 0.6 });
    const pagoAno = (state.ppcPago1 ? ppcAno : 0) + (state.ppcPago2 ? ppcAno : 0);
    paragrafo(`Prestação ${fmt(ppcAno)} · já pago ${fmt(pagoAno)} · ${razao} · art. 107.º CIRC`, { tamanho: 8.2, gap: 2 });
  }
  const ppc = Number(r.ppcProximoAno || 0);
  if (ppc) {
    const prestacao = Number(r.ppcPrestacao) || Math.ceil(ppc / 3);
    const anoPpc = (Number(state.periodo) || new Date().getFullYear()) + 1;
    paragrafo(`PPC ${anoPpc} (estimativa, fora deste total): 3 × ${fmt(prestacao)} = ${fmt(ppc)} — jul · set · 15 dez`, {
      tamanho: 8.2,
      gap: 2,
    });
  }

  // ── Rendimentos e gastos considerados ───────────────────────────────────────
  const n = (v: unknown) => (Number(v) || 0);
  const rendimentos: LinhaValor[] = [
    { label: '711 Vendas de mercadorias', valor: fmt(n(state.rai_711)) },
    { label: '712 Vendas de produtos', valor: fmt(n(state.rai_712)) },
    { label: '72 Prestações de serviços', valor: fmt(n(state.rai_72)) },
    { label: '74 Trabalhos para a própria entidade', valor: fmt(n(state.rai_74)) },
    { label: '75 Subsídios à exploração', valor: fmt(n(state.rai_75)) },
    { label: '76 a 79 Outros rendimentos', valor: fmt(n(state.rai_76) + n(state.rai_77) + n(state.rai_78) + n(state.rai_79)) },
    { label: 'Total de rendimentos', valor: fmt(r.totalRendimentos), forte: true },
  ];
  const gastos: LinhaValor[] = [
    { label: 'CMVMC', valor: fmt(n(state.rai_cmv) + n(state.rai_cmc)) },
    { label: '62 Fornecimentos e serviços externos', valor: fmt(n(state.rai_62)) },
    { label: '63 Gastos com pessoal', valor: fmt(n(state.rai_63)) },
    { label: '64 Depreciações e amortizações', valor: fmt(n(state.rai_64)) },
    { label: '65 a 68 Imparidade, provisões e outros gastos', valor: fmt(n(state.rai_65) + n(state.rai_66) + n(state.rai_67) + n(state.rai_68)) },
    { label: '69 Gastos de financiamento', valor: fmt(n(state.rai_69)) },
    { label: 'Total de gastos', valor: fmt(r.totalGastos), forte: true },
  ];
  desenharColunas(
    [
      { x: xL, titulo: 'Rendimentos considerados', linhas: rendimentos },
      { x: xR, titulo: 'Gastos considerados', linhas: gastos },
    ],
    { fs: 8.4, lh: 3.6, reguas: true },
  );

  // ── Como ler este resumo ────────────────────────────────────────────────────
  // O título só fica na página se couber com as 2 primeiras linhas das notas.
  tituloSecao('Como ler este resumo', 1.4, mm(8.4) * 1.38 * 2);
  const notas = [
    'Q07 — Apuramento: rendimentos da classe 7 menos gastos da classe 6, ajustado pelas correções fiscais.',
    'Q09 — Matéria coletável: lucro tributável após prejuízos fiscais e benefícios aplicáveis.',
    'Q10 — Liquidação: IRC, derramas e tributações autónomas, menos deduções e pagamentos por conta.',
    'PEC extinto (Lei 12/2022). PPC calculado sobre IRC menos retenções, com o limiar legal.',
    'Documento indicativo gerado a partir dos inputs do simulador Previsão — confirme sempre com o seu TOC.',
  ];
  for (const nota of notas) paragrafo(nota, { tamanho: 8.4, gap: 1.6 });
  y += 2.5;

  // ── Enquadramento e dados do escritório (caixa nunca omitida) ───────────────
  const regime = REGIME_LABEL[String(state.regime || 'geral')] ?? String(state.regime || 'geral');
  const pme = state.isPME === false ? 'não PME' : 'PME';
  const territorio = TERRITORIO_LABEL[String(state.territorio || 'continental')] ?? String(state.territorio || 'continental');
  const derrama = Number(state.taxaDerramaMunicipal || 0) * 100;
  const linhasCaixa: string[] = [];
  const pares = [
    `Regime: ${regime} · ${pme} · Território: ${territorio}`,
    `Derrama municipal: ${derrama.toFixed(2).replace('.', ',')}% · Período: ${state.periodo || '—'}`,
    [nomeEscritorio, escritorio.nif ? `NIF ${escritorio.nif}` : '', occ, contacto].filter(Boolean).join(' · '),
    ...(morada ? [morada] : []),
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  for (const txt of pares) {
    const q = doc.splitTextToSize(sanitizePdf(txt), (CW - 12) * FATOR_LARGURA_TEXTO) as string[];
    linhasCaixa.push(...(q.length ? q : ['']));
  }
  const lhCaixa = mm(8.4) * 1.36;
  const hCaixa = 9.6 + Math.max(0, linhasCaixa.length - 1) * lhCaixa + 3.6;
  const hCaixaMax = LIMITE - TOP;
  if (hCaixa <= hCaixaMax) {
    if (y + hCaixa > LIMITE) novaPagina();
    doc.setFillColor(...P.pale);
    doc.setDrawColor(...P.line);
    doc.setLineWidth(0.3);
    doc.roundedRect(M, y, CW, hCaixa, 2, 2, 'FD');
    doc.setFillColor(...P.blue);
    doc.rect(M, y, 2.2, hCaixa, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...P.dark);
    doc.text('Enquadramento e dados do escritório', M + 5, y + 5);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(...P.medium);
    linhasCaixa.forEach((linha, i) => doc.text(linha, M + 5, y + 9.6 + i * lhCaixa));
    y += hCaixa + 4;
  } else {
    // Caixa maior do que uma página inteira (dados do escritório enormes): sai
    // em parágrafos paginados, sem omitir nada.
    tituloSecao('Enquadramento e dados do escritório', 1.2, mm(8.4) * 1.38);
    for (const linha of linhasCaixa) paragrafo(linha, { tamanho: 8.4, gap: 0.8 });
    y += 2.5;
  }

  // ── Indicadores (os 4 saem sempre; se não couberem, passam de página) ───────
  // A altura da caixa é medida ANTES do título: o título «Indicadores» só fica
  // na página se couber juntamente com a caixa (nunca órfão no fundo).
  const margemRai = r.totalRendimentos > 0 ? (r.effectiveRai / r.totalRendimentos) * 100 : 0;
  const materia = Math.max(1, r.materiaColetavel || 0);
  const taxaEfetiva = ((r.c358 || 0) + (r.taTotal || 0)) / materia * 100;
  const pct = (v: number) => `${v.toFixed(1).replace('.', ',')}%`;
  const indicadores: Array<[string, string]> = [
    ['Margem antes de impostos', pct(margemRai)],
    ['Taxa efetiva sobre matéria coletável', pct(taxaEfetiva)],
    ['IRC liquidado + TA', fmt((r.c358 || 0) + (r.taTotal || 0))],
    ['PPC estimado do próximo ano', fmt(r.ppcProximoAno || 0)],
  ];
  const gapInd = 4;
  const boxW = (CW - gapInd * 3) / 4;
  const padX = 3;
  const innerW = boxW - padX * 2;
  const fsLabel = 8;
  const lhLabel = mm(fsLabel) * 1.32;
  const fsVal = 10.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fsLabel);
  const labelsInd = indicadores.map(([label]) => {
    const q = doc.splitTextToSize(sanitizePdf(label), innerW * FATOR_LARGURA_TEXTO) as string[];
    return q.length ? q : [''];
  });
  const maxLab = Math.max(...labelsInd.map((l) => l.length));
  const basePrim = 3.2 + mm(fsLabel) * 0.82;
  const baseUlt = basePrim + (maxLab - 1) * lhLabel;
  const baseVal = baseUlt + lhLabel * 0.55 + mm(fsVal) * 0.82 + 0.8;
  const hBoxInd = baseVal + 0.7 + 2.6;
  tituloSecao('Indicadores', 2, hBoxInd);
  if (y + hBoxInd > LIMITE) novaPagina();
  indicadores.forEach(([, value], i) => {
    const x = M + i * (boxW + gapInd);
    doc.setFillColor(...P.light);
    doc.setDrawColor(...P.line);
    doc.setLineWidth(0.3);
    doc.roundedRect(x, y, boxW, hBoxInd, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(fsLabel);
    doc.setTextColor(...P.medium);
    labelsInd[i].forEach((linha, li) => doc.text(linha, x + padX, y + basePrim + li * lhLabel));
    const v = sanitizePdf(value);
    doc.setFont('helvetica', 'bold');
    let fv = fsVal;
    doc.setFontSize(fv);
    while (fv > 8 && doc.getTextWidth(v) > innerW) {
      fv = Math.max(8, fv - 0.5);
      doc.setFontSize(fv);
    }
    doc.setTextColor(...P.dark);
    doc.text(truncar(v, innerW), x + padX, y + baseVal);
  });

  // ── Rodapé em TODAS as páginas: "Página X de Y" real + origem ───────────────
  const total = doc.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    doc.setPage(p);
    doc.setDrawColor(...P.line);
    doc.setLineWidth(0.3);
    doc.line(M, RODAPE_LINHA, RIGHT, RODAPE_LINHA);
    const rotPag = `Página ${p} de ${total}`;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...P.dark);
    const wPag = doc.getTextWidth(rotPag);
    doc.text(rotPag, RIGHT, RODAPE_TEXTO, { align: 'right' });
    const maxEsq = Math.max(30, RIGHT - M - wPag - 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...P.medium);
    doc.text(truncar(`Gerado a ${hoje} · ${nomeEscritorio}`, maxEsq), M, RODAPE_TEXTO);
  }

  return doc;
}

/** Descarrega o PDF do Previsão (multi-página com "Página X de Y" em todas). */
export async function downloadPrevisãoPdf(state: PreviSaState, nome: string, escritorio: PrevisãoEscritorio = {}) {
  const doc = criarPrevisãoPdf(state, nome, escritorio);
  const filename = `${slugFicheiro('Previsão ' + (nome || 'Empresa') + ' ' + (state.periodo || new Date().getFullYear()))}.pdf`;
  doc.save(filename);
}
