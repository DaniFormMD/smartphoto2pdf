import type { SignaturePosition } from '../types';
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
