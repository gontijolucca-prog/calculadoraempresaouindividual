/**
 * Imagens do cofre — mapas de códigos de banco, cartões, instruções.
 *
 * O ficheiro é reduzido e comprimido no browser ANTES de ser cifrado:
 *  - uma fotografia de telemóvel tem 3–8 MB e não cabe num documento Firestore
 *    (limite 1 MiB);
 *  - o ciphertext em base64 ocupa ~1,37× os bytes originais; por isso o alvo
 *    são 300 KB de imagem (≈400 KB guardados), com margem para os restantes
 *    campos da entrada.
 *
 * O conteúdo nunca é gravado em claro: o chamador cifra os bytes com a
 * passphrase do cofre (`encryptBytes`) e guarda só o cipher.
 */
export const MAX_FICHEIRO_IMAGEM = 20 * 1024 * 1024; // 20 MB à entrada
export const MAX_IMAGEM_BYTES = 300_000;             // depois de comprimir
/** Soma de todas as imagens do cofre (limite de quota do browser). */
export const MAX_TOTAL_IMAGENS_BYTES = 2_000_000;
export const MAX_IMAGEM_LADO = 1800;                 // pixels no maior lado

export interface ImagemComprimida {
  bytes: Uint8Array;
  mime: 'image/jpeg';
  width: number;
  height: number;
  bytesOriginais: number;
  nome?: string;
}

/** Mensagem de erro legível, ou null se o ficheiro pode ser processado. */
export function validarFicheiroImagem(file: { type?: string; size?: number } | null | undefined): string | null {
  if (!file) return 'Escolhe uma imagem.';
  const tipo = (file.type || '').toLowerCase();
  if (!tipo.startsWith('image/')) return 'O ficheiro não é uma imagem.';
  if (tipo === 'image/svg+xml') return 'SVG não é aceite por segurança. Usa JPG, PNG ou WebP.';
  if (!file.size || file.size <= 0) return 'A imagem está vazia.';
  if (file.size > MAX_FICHEIRO_IMAGEM) {
    return `A imagem é demasiado grande (${(file.size / 1024 / 1024).toFixed(1)} MB). Máximo: 20 MB.`;
  }
  return null;
}

/** Tamanho aproximado do ciphertext base64 que vai para o Firestore. */
export function estimarGuardado(bytes: number): number {
  return Math.ceil(bytes / 3) * 4; // base64 do ciphertext (o AES não muda o tamanho)
}

async function carregarImagem(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch { /* tenta <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    // O <img> já tem os pixels; libertar o URL não o invalida.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function dimensoes(img: ImageBitmap | HTMLImageElement): { w: number; h: number } {
  return img instanceof HTMLImageElement
    ? { w: img.naturalWidth, h: img.naturalHeight }
    : { w: img.width, h: img.height };
}

function paraBlob(canvas: HTMLCanvasElement, qualidade: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Não consegui comprimir a imagem.'))), 'image/jpeg', qualidade);
  });
}

/**
 * Redimensiona e comprime para JPEG. Tenta manter o máximo de legibilidade
 * (mapas de códigos têm dígitos pequenos) baixando primeiro a qualidade e só
 * depois o tamanho.
 */
export async function comprimirImagem(file: File): Promise<ImagemComprimida> {
  const erro = validarFicheiroImagem(file);
  if (erro) throw new Error(erro);

  let img: ImageBitmap | HTMLImageElement;
  try {
    img = await carregarImagem(file);
  } catch {
    throw new Error('Não consegui abrir a imagem. Usa JPG, PNG ou WebP — no iPhone, escolhe “Mais compatível” em Definições > Câmara > Formatos (HEIC não abre no browser).');
  }
  try {
    const { w: larguraOriginal, h: alturaOriginal } = dimensoes(img);
    if (!larguraOriginal || !alturaOriginal) throw new Error('Não consegui ler as dimensões da imagem.');

    const lados = [MAX_IMAGEM_LADO, 1500, 1200, 1000, 800];
    const qualidades = [0.86, 0.8, 0.72, 0.64, 0.56];

    for (const lado of lados) {
      const escala = Math.min(1, lado / Math.max(larguraOriginal, alturaOriginal));
      const w = Math.max(1, Math.round(larguraOriginal * escala));
      const h = Math.max(1, Math.round(alturaOriginal * escala));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('O browser não conseguiu preparar a imagem.');
      // Fundo branco: PNG/WebP com transparência não fica com manchas pretas.
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img as CanvasImageSource, 0, 0, w, h);

      for (const q of qualidades) {
        const blob = await paraBlob(canvas, q);
        if (blob.size <= MAX_IMAGEM_BYTES) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          return {
            bytes,
            mime: 'image/jpeg',
            width: w,
            height: h,
            bytesOriginais: file.size,
            nome: file.name ? file.name.slice(0, 120) : undefined,
          };
        }
      }
    }
  } finally {
    if ('close' in img && typeof img.close === 'function') img.close();
  }

  throw new Error('A imagem continua demasiado pesada depois de comprimida. Tira outra fotografia com menos detalhe.');
}

/** Blob URL para mostrar a imagem decifrada; o chamador tem de o revogar. */
export function urlDaImagem(bytes: Uint8Array, mime = 'image/jpeg'): string {
  return URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type: mime }));
}

/** Nome de ficheiro seguro para descarregar. */
export function nomeFicheiroImagem(titulo: string, mime = 'image/jpeg'): string {
  const base = (titulo || 'mapa-codigos')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase() || 'mapa-codigos';
  return `${base}.${mime === 'image/png' ? 'png' : 'jpg'}`;
}
