import type { SignaturePosition } from '../types';
import { computeSafeDimensions, releaseCanvas, releaseImageBitmap } from './memoryGuard';
import { encryptPdfBytes } from './pdfEncryption';
import { buildSafePdfFileName, resolveTemplateText, sanitizeWinAnsi } from './pdfEngine';

export interface MergePdfInput {
  id: string;
  name: string;
  bytes: Uint8Array;
  pageCount: number;
  sizeBytes: number;
}

export interface MergedPdfOutput {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  sizeBytes: number;
}

export interface ExistingPdfEditOptions {
  /** 1-based ordered page numbers to KEEP (allows deleting & reordering pages) */
  keptPageNumbers?: number[];
  /** Additional clockwise rotation in degrees applied to every kept page */
  rotateAllDegrees?: 0 | 90 | 180 | 270;
  headerText?: string;
  footerText?: string;
  watermarkText?: string;
  watermarkOpacity?: number;
  signaturePngDataUrl?: string;
  signaturePosition?: SignaturePosition;
  signaturePageTarget?: 'last' | 'first' | 'all';
  signatureCaption?: string;
  password?: string;
  title?: string;
}

function decodeDataUrlBytes(dataUrl: string): Uint8Array | null {
  const idx = dataUrl.indexOf(',');
  if (idx === -1) return null;
  try {
    const bin = atob(dataUrl.slice(idx + 1));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Losslessly merge 2 or more existing PDF files into one PDF on-device using pdf-lib.
 */
export async function mergeExistingPdfs(
  inputs: readonly MergePdfInput[],
  outputTitle = 'PDF_MST_Unito',
): Promise<MergedPdfOutput> {
  if (inputs.length < 2) {
    throw new Error('Seleziona almeno 2 file PDF da unire.');
  }

  const { PDFDocument } = await import('pdf-lib');
  const merged = await PDFDocument.create();
  merged.setTitle(sanitizeWinAnsi(outputTitle));
  merged.setCreator('PDF MST');
  merged.setProducer('PDF MST (On-Device pdf-lib)');
  merged.setCreationDate(new Date());

  let totalInputBytes = 0;
  for (const input of inputs) {
    totalInputBytes += input.bytes.byteLength;
    const src = await PDFDocument.load(input.bytes, { ignoreEncryption: true });
    const indices = src.getPageIndices();
    const copied = await merged.copyPages(src, indices);
    for (const p of copied) {
      merged.addPage(p);
    }
  }

  const bytes = await merged.save({ useObjectStreams: totalInputBytes < 35 * 1024 * 1024 });
  return {
    bytes,
    fileName: buildSafePdfFileName(outputTitle),
    pageCount: merged.getPageCount(),
    sizeBytes: bytes.byteLength,
  };
}

/**
 * Edit an existing PDF on-device: reorder/delete pages, rotate, add page numbers,
 * headers/footers, diagonal watermark, handwritten signature PNG, and/or RC4-128 password.
 */
export async function editExistingPdf(
  pdfBytes: Uint8Array,
  options: ExistingPdfEditOptions,
): Promise<MergedPdfOutput> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');

  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const totalSrc = src.getPageCount();
  const kept =
    options.keptPageNumbers && options.keptPageNumbers.length > 0
      ? options.keptPageNumbers.filter((n) => n >= 1 && n <= totalSrc)
      : Array.from({ length: totalSrc }, (_, i) => i + 1);

  if (kept.length === 0) {
    throw new Error('Devi mantenere almeno una pagina nel PDF.');
  }

  const outDoc = await PDFDocument.create();
  const title = sanitizeWinAnsi(options.title?.trim() || 'PDF_MST_Modificato');
  outDoc.setTitle(title);
  outDoc.setCreator('PDF MST');
  outDoc.setProducer('PDF MST (On-Device pdf-lib)');
  outDoc.setModificationDate(new Date());

  const copied = await outDoc.copyPages(
    src,
    kept.map((n) => n - 1),
  );
  for (const page of copied) {
    outDoc.addPage(page);
  }

  const fontReg = await outDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await outDoc.embedFont(StandardFonts.HelveticaBold);

  let sigImg: import('pdf-lib').PDFImage | null = null;
  if (options.signaturePngDataUrl) {
    const sigBytes = decodeDataUrlBytes(options.signaturePngDataUrl);
    if (sigBytes && sigBytes.byteLength > 16) {
      try {
        sigImg = await outDoc.embedPng(sigBytes);
      } catch {
        sigImg = null;
      }
    }
  }

  const pages = outDoc.getPages();
  const totalOut = pages.length;
  const now = new Date();

  for (let i = 0; i < totalOut; i++) {
    const page = pages[i]!;

    if (options.rotateAllDegrees) {
      const currAngle = page.getRotation().angle;
      page.setRotation(degrees((currAngle + options.rotateAllDegrees) % 360));
    }

    const { width, height } = page.getSize();

    if (options.headerText?.trim()) {
      const txt = resolveTemplateText(options.headerText, i + 1, totalOut, now);
      const w = fontReg.widthOfTextAtSize(txt, 9);
      page.drawText(txt, {
        x: Math.max(14, (width - w) / 2),
        y: height - 20,
        size: 9,
        font: fontReg,
        color: rgb(0.32, 0.31, 0.29),
      });
    }

    if (options.footerText?.trim()) {
      const txt = resolveTemplateText(options.footerText, i + 1, totalOut, now);
      const w = fontReg.widthOfTextAtSize(txt, 9);
      page.drawText(txt, {
        x: Math.max(14, (width - w) / 2),
        y: 12,
        size: 9,
        font: fontReg,
        color: rgb(0.32, 0.31, 0.29),
      });
    }

    if (options.watermarkText?.trim()) {
      const wm = sanitizeWinAnsi(options.watermarkText.trim());
      const size = Math.max(22, Math.min(60, Math.min(width, height) * 0.085));
      const tw = fontBold.widthOfTextAtSize(wm, size);
      const rad = (-40 * Math.PI) / 180;
      page.drawText(wm, {
        x: width / 2 - (tw / 2) * Math.cos(rad),
        y: height / 2 - (tw / 2) * Math.sin(rad),
        size,
        font: fontBold,
        color: rgb(0.45, 0.42, 0.39),
        opacity: options.watermarkOpacity ?? 0.18,
        rotate: degrees(-40),
      });
    }

    if (sigImg) {
      const target = options.signaturePageTarget ?? 'last';
      const applyHere =
        target === 'all' ||
        (target === 'first' && i === 0) ||
        (target === 'last' && i === totalOut - 1);

      if (applyHere) {
        const drawW = width * 0.26;
        const drawH = (drawW / Math.max(1, sigImg.width)) * sigImg.height;
        const pad = Math.max(22, width * 0.05);
        const cap = options.signatureCaption?.trim()
          ? sanitizeWinAnsi(options.signatureCaption.trim())
          : '';
        const capH = cap ? 12 : 0;
        const pos = options.signaturePosition ?? 'bottom-right';

        let x = width - drawW - pad;
        let y = pad + capH;
        if (pos === 'bottom-left') x = pad;
        else if (pos === 'bottom-center') x = (width - drawW) / 2;
        else if (pos === 'top-right') y = height - drawH - pad;

        page.drawImage(sigImg, { x, y, width: drawW, height: drawH });
        if (cap) {
          const capW = fontReg.widthOfTextAtSize(cap, 8);
          page.drawText(cap, {
            x: x + Math.max(0, (drawW - capW) / 2),
            y: Math.max(6, y - 11),
            size: 8,
            font: fontReg,
            color: rgb(0.28, 0.27, 0.25),
          });
        }
      }
    }
  }

  let outBytes = await outDoc.save({ useObjectStreams: pdfBytes.byteLength < 35 * 1024 * 1024 });

  if (options.password && options.password.trim().length > 0) {
    outBytes = await encryptPdfBytes(outBytes, { userPassword: options.password.trim() });
  }

  return {
    bytes: outBytes,
    fileName: buildSafePdfFileName(title),
    pageCount: totalOut,
    sizeBytes: outBytes.byteLength,
  };
}

export interface ExistingPdfCompressOptions {
  /** JPEG quality 0.20..0.96 */
  quality: number;
  /** Max image long edge in pixels (800..4096) */
  maxLongEdge: number;
  /** Additional scale percentage (40..100) */
  imageScalePercent: number;
  /** Convert embedded JPEG images to perceptual grayscale */
  convertToGrayscale: boolean;
  /** Clear producer/creator/subject metadata from PDF dictionary */
  stripMetadata: boolean;
  /** Use PDF object streams (lossless structural compression) */
  compressObjectStreams: boolean;
  /** Optional explicit user MB limit (null = single-pass with exact chosen settings) */
  maxSizeBudgetMb: number | null;
  outputTitle?: string;
}

export interface CompressedPdfOutput {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  originalSizeBytes: number;
  compressedSizeBytes: number;
  savedPercent: number;
  imagesRecompressed: number;
  appliedQuality: number;
  budgetMet: boolean;
}

export interface JpegReencodeParams {
  maxLongEdge: number;
  quality: number;
  grayscale: boolean;
}

export interface JpegReencodeResult {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface CompressPdfDependencies {
  reencodeJpeg?: (
    jpegBytes: Uint8Array,
    params: JpegReencodeParams,
  ) => Promise<JpegReencodeResult | null>;
  onProgress?: (percent: number, message: string) => void;
}

async function defaultBrowserReencodeJpeg(
  jpegBytes: Uint8Array,
  params: JpegReencodeParams,
): Promise<JpegReencodeResult | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }

  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    const copy = new Uint8Array(jpegBytes.byteLength);
    copy.set(jpegBytes);
    bitmap = await createImageBitmap(new Blob([copy], { type: 'image/jpeg' }));
    const safe = computeSafeDimensions(bitmap.width, bitmap.height, params.maxLongEdge);
    canvas.width = safe.width;
    canvas.height = safe.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: params.grayscale });
    if (!ctx) return null;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, safe.width, safe.height);
    ctx.drawImage(bitmap, 0, 0, safe.width, safe.height);

    if (params.grayscale) {
      const imgData = ctx.getImageData(0, 0, safe.width, safe.height);
      const px = imgData.data;
      for (let i = 0; i < px.length; i += 4) {
        const y = Math.round(0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!);
        px[i] = y;
        px[i + 1] = y;
        px[i + 2] = y;
      }
      ctx.putImageData(imgData, 0, 0);
    }

    const outBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))),
        'image/jpeg',
        params.quality,
      );
    });
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    return { bytes: outBytes, width: safe.width, height: safe.height };
  } catch {
    return null;
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(canvas);
  }
}

/**
 * 100% On-Device Existing PDF Compressor.
 * Re-compresses embedded JPEG XObject streams (preserving vector text, fonts, and links),
 * strips optional metadata bloat, applies PDF object-stream compression, and honors
 * any manual user MB budget target.
 */
export async function compressExistingPdf(
  pdfBytes: Uint8Array,
  options: ExistingPdfCompressOptions,
  deps: CompressPdfDependencies = {},
): Promise<CompressedPdfOutput> {
  const { PDFArray, PDFDocument, PDFName, PDFNumber, PDFRawStream } = await import('pdf-lib');
  const reencodeFn = deps.reencodeJpeg ?? defaultBrowserReencodeJpeg;
  const originalSizeBytes = pdfBytes.byteLength;
  const budgetBytes =
    options.maxSizeBudgetMb !== null && options.maxSizeBudgetMb > 0
      ? Math.floor(options.maxSizeBudgetMb * 1024 * 1024)
      : null;

  const baseScale = Math.max(40, Math.min(100, options.imageScalePercent)) / 100;
  let currentQuality = Math.max(0.2, Math.min(0.96, options.quality));
  let currentScale = 1.0;

  const runPass = async (
    quality: number,
    scale: number,
    passLabel: string,
  ): Promise<{ bytes: Uint8Array; pageCount: number; imagesRecompressed: number }> => {
    deps.onProgress?.(18, passLabel);
    const pdfDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
    const targetLongEdge = Math.max(420, Math.round(options.maxLongEdge * baseScale * scale));

    const imageName = PDFName.of('Image');
    const subtypeKey = PDFName.of('Subtype');
    const filterKey = PDFName.of('Filter');
    const dctName = PDFName.of('DCTDecode');
    const colorSpaceKey = PDFName.of('ColorSpace');
    const cmykName = PDFName.of('DeviceCMYK');
    const smaskKey = PDFName.of('SMask');
    const widthKey = PDFName.of('Width');
    const heightKey = PDFName.of('Height');
    const lengthKey = PDFName.of('Length');

    const candidates: Array<{
      ref: import('pdf-lib').PDFRef;
      stream: import('pdf-lib').PDFRawStream;
    }> = [];

    for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFRawStream)) continue;
      const dict = obj.dict;
      if (dict.get(subtypeKey) !== imageName) continue;
      if (dict.get(colorSpaceKey) === cmykName) continue;
      if (dict.has(smaskKey)) continue;

      const filter = dict.get(filterKey);
      const isJpeg =
        filter === dctName ||
        (filter instanceof PDFArray && filter.size() === 1 && filter.get(0) === dctName);
      if (!isJpeg) continue;

      // Skip tiny icons/stamps (< 4 KB)
      if (obj.contents.byteLength < 4_096) continue;
      candidates.push({ ref, stream: obj });
    }

    let imagesRecompressed = 0;
    for (let i = 0; i < candidates.length; i++) {
      const { ref, stream } = candidates[i]!;
      deps.onProgress?.(
        25 + Math.round(((i + 1) / Math.max(1, candidates.length)) * 55),
        `${passLabel} · immagine ${i + 1}/${candidates.length}`,
      );

      const reencoded = await reencodeFn(stream.contents, {
        maxLongEdge: targetLongEdge,
        quality,
        grayscale: options.convertToGrayscale,
      });

      if (reencoded && reencoded.bytes.byteLength < stream.contents.byteLength) {
        stream.dict.set(widthKey, PDFNumber.of(reencoded.width));
        stream.dict.set(heightKey, PDFNumber.of(reencoded.height));
        stream.dict.set(lengthKey, PDFNumber.of(reencoded.bytes.byteLength));
        pdfDoc.context.assign(ref, PDFRawStream.of(stream.dict, reencoded.bytes));
        imagesRecompressed++;
      }
    }

    if (options.stripMetadata) {
      pdfDoc.setCreator('');
      pdfDoc.setProducer('');
      pdfDoc.setSubject('');
      pdfDoc.setKeywords([]);
    }

    deps.onProgress?.(88, 'Salvataggio PDF compresso...');
    const outBytes = await pdfDoc.save({
      useObjectStreams: options.compressObjectStreams,
    });
    return {
      bytes: outBytes,
      pageCount: pdfDoc.getPageCount(),
      imagesRecompressed,
    };
  };

  let best = await runPass(
    currentQuality,
    currentScale,
    `Compressione (${Math.round(currentQuality * 100)}%)`,
  );

  let iterations = 0;
  const MAX_ITERATIONS = 5;
  while (
    budgetBytes !== null &&
    best.bytes.byteLength > budgetBytes &&
    iterations < MAX_ITERATIONS
  ) {
    iterations++;
    const ratio = (budgetBytes * 0.92) / best.bytes.byteLength;
    currentQuality = Math.max(0.22, Number((currentQuality * Math.min(0.84, Math.max(0.62, ratio))).toFixed(2)));
    currentScale = Math.max(0.32, Number((currentScale * Math.min(0.86, Math.max(0.6, Math.sqrt(ratio)))).toFixed(2)));
    const next = await runPass(
      currentQuality,
      currentScale,
      `Passaggio ${iterations + 1} (${Math.round(currentQuality * 100)}%)`,
    );
    if (next.bytes.byteLength < best.bytes.byteLength) {
      best = next;
    } else {
      break;
    }
  }

  // Never return a larger file than input unless metadata/object structure slightly grew and user didn't want bigger
  const finalBytes =
    best.bytes.byteLength <= originalSizeBytes || options.convertToGrayscale || options.stripMetadata
      ? best.bytes
      : pdfBytes;

  const savedPercent =
    originalSizeBytes > 0
      ? Math.max(0, Math.round(((originalSizeBytes - finalBytes.byteLength) / originalSizeBytes) * 100))
      : 0;

  deps.onProgress?.(100, 'Compressione completata');

  const outTitle = options.outputTitle?.trim() || 'PDF_MST_Compresso';
  return {
    bytes: finalBytes,
    fileName: buildSafePdfFileName(outTitle),
    pageCount: best.pageCount,
    originalSizeBytes,
    compressedSizeBytes: finalBytes.byteLength,
    savedPercent,
    imagesRecompressed: best.imagesRecompressed,
    appliedQuality: currentQuality,
    budgetMet: budgetBytes === null ? true : finalBytes.byteLength <= budgetBytes,
  };
}
