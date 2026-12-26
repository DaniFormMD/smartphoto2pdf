import type {
  ExportProgress,
  ImageFitMode,
  OcrLanguage,
  OcrPageResult,
  OrientationMode,
  PageFormat,
  PdfConfig,
  PdfGenerationResult,
  PhotoItem,
  PhotosPerPage,
  ProcessedImagePayload,
  SignatureConfig,
} from '../types';
import { hexToRgbTuple } from './documentDetector';
import {
  getEffectivePhotoDimensions,
  renderPhotoForExport,
  type RenderedPhotoBytes,
  type RenderPhotoOptions,
} from './imagePipeline';
import { MAX_PDF_CAPACITY_BYTES, yieldToMainThread } from './memoryGuard';
import { runOcrOnImage, terminateOcrWorker } from './ocrEngine';
import { encryptPdfBytes } from './pdfEncryption';

/** Exact ISO/ANSI page sizes in PDF points (1 pt = 1/72 inch, 1 mm = 72/25.4 pt) */
export const PAGE_SIZES_PT: Record<Exclude<PageFormat, 'fit'>, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
  a5: { width: 419.53, height: 595.28 },
};

export const PT_PER_MM = 72 / 25.4;

/** Above 35 MB embedded payloads, disable object-stream compression to cut peak RAM & time */
const STREAMING_FAST_SAVE_THRESHOLD_BYTES = 35 * 1024 * 1024;

export function mmToPt(mm: number): number {
  return mm * PT_PER_MM;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Sanitize text for PDF StandardFonts (WinAnsi encoding) so special Unicode
 * symbols never throw encoding errors during export.
 */
export function sanitizeWinAnsi(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

/**
 * Resolve dynamic header/footer template placeholders:
 * {pagina}, {totale}, {data}
 */
export function resolveTemplateText(
  template: string,
  pageNumber: number,
  totalPages: number,
  now: Date = new Date(),
): string {
  const dd = String(now.getDate()).padStart(2, '0');
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const yyyy = now.getFullYear();
  const formattedDate = `${dd}/${mm}/${yyyy}`;

  return sanitizeWinAnsi(
    template
      .replace(/\{pagina\}/gi, String(pageNumber))
      .replace(/\{totale\}/gi, String(totalPages))
      .replace(/\{data\}/gi, formattedDate),
  );
}

export interface ImageDrawRect {
  drawX: number;
  drawY: number;
  drawW: number;
  drawH: number;
  /** True when the image overflows the target cell and should be vector-clipped */
  clipped: boolean;
}

/**
 * Compute optimal placement of an image inside a target page cell:
 * - 'fill': 100% edge-to-edge cover (zero side/top borders, cleanly vector-clipped)
 * - 'smart': automatically covers edge-to-edge when image & page aspect ratios
 *   are close (delta <= 1.28, e.g., 3:4 / 9:16 phone photos on A4) to eliminate
 *   ugly white borders while protecting ultra-tall screenshots/panoramas from over-cropping
 * - 'contain': 100% uncropped fit inside cell
 */
export function computeImageDrawRect(
  imgWidth: number,
  imgHeight: number,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  fitMode: ImageFitMode = 'smart',
): ImageDrawRect {
  const imgAspect = Math.max(1, imgWidth) / Math.max(1, imgHeight);
  const boxAspect = Math.max(1, boxW) / Math.max(1, boxH);
  const aspectDelta = Math.max(imgAspect / boxAspect, boxAspect / imgAspect);

  const shouldCover = fitMode === 'fill' || (fitMode === 'smart' && aspectDelta <= 1.28);

  let drawW: number;
  let drawH: number;

  if (shouldCover) {
    if (imgAspect > boxAspect) {
      drawH = boxH;
      drawW = boxH * imgAspect;
    } else {
      drawW = boxW;
      drawH = boxW / imgAspect;
    }
  } else if (imgAspect > boxAspect) {
    drawW = boxW;
    drawH = boxW / imgAspect;
  } else {
    drawH = boxH;
    drawW = boxH * imgAspect;
  }

  return {
    drawX: boxX + (boxW - drawW) / 2,
    drawY: boxY + (boxH - drawH) / 2,
    drawW,
    drawH,
    clipped: shouldCover && aspectDelta > 1.005,
  };
}

/**
 * Compute target PDF page size in points for a page containing the given images.
 */
export function computePageDimensionsPt(
  format: PageFormat,
  orientation: OrientationMode,
  imagesOnPage: ReadonlyArray<{ width: number; height: number }>,
  photosPerPage: PhotosPerPage,
  marginMm: number,
): { width: number; height: number; isLandscape: boolean } {
  if (format === 'fit') {
    const first = imagesOnPage[0] ?? { width: 1200, height: 1600 };
    const scalePt = 72 / 150;
    const marginPt = mmToPt(clamp(marginMm, 0, 30));
    let w = clamp(first.width * scalePt + marginPt * 2, 180, 1800);
    let h = clamp(first.height * scalePt + marginPt * 2, 180, 1800);

    if (orientation === 'portrait' && w > h) {
      [w, h] = [h, w];
    } else if (orientation === 'landscape' && h > w) {
      [w, h] = [h, w];
    }
    return { width: Number(w.toFixed(2)), height: Number(h.toFixed(2)), isLandscape: w > h };
  }

  const base = PAGE_SIZES_PT[format];
  let isLandscape = false;

  if (orientation === 'landscape') {
    isLandscape = true;
  } else if (orientation === 'portrait') {
    isLandscape = false;
  } else {
    if (imagesOnPage.length === 0) {
      isLandscape = false;
    } else if (photosPerPage === 1) {
      const first = imagesOnPage[0]!;
      isLandscape = first.width > first.height * 1.04;
    } else if (photosPerPage === 2) {
      const avgRatio =
        imagesOnPage.reduce((sum, img) => sum + img.width / Math.max(1, img.height), 0) /
        imagesOnPage.length;
      isLandscape = avgRatio < 0.92;
    } else {
      const avgRatio =
        imagesOnPage.reduce((sum, img) => sum + img.width / Math.max(1, img.height), 0) /
        imagesOnPage.length;
      isLandscape = avgRatio > 1.15;
    }
  }

  return isLandscape
    ? { width: base.height, height: base.width, isLandscape: true }
    : { width: base.width, height: base.height, isLandscape: false };
}

/**
 * Determine grid columns & rows for a given photosPerPage and page orientation.
 */
export function computeGridLayout(
  photosPerPage: PhotosPerPage,
  isLandscape: boolean,
): { cols: number; rows: number } {
  if (photosPerPage === 1) return { cols: 1, rows: 1 };
  if (photosPerPage === 2) {
    return isLandscape ? { cols: 2, rows: 1 } : { cols: 1, rows: 2 };
  }
  return { cols: 2, rows: 2 };
}

/**
 * Group an array of items into pages of size `photosPerPage`.
 */
export function chunkPages<T>(items: readonly T[], photosPerPage: PhotosPerPage): T[][] {
  const pages: T[][] = [];
  for (let i = 0; i < items.length; i += photosPerPage) {
    pages.push(items.slice(i, i + photosPerPage));
  }
  return pages;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const idx = dataUrl.indexOf(',');
  if (idx === -1) return null;
  try {
    const b64 = dataUrl.slice(idx + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

interface PdfPageRenderContext {
  pdfDoc: import('pdf-lib').PDFDocument;
  fontRegular: import('pdf-lib').PDFFont;
  fontBold: import('pdf-lib').PDFFont;
  fontSerifBold: import('pdf-lib').PDFFont;
  signatureImage: import('pdf-lib').PDFImage | null;
  rgb: typeof import('pdf-lib').rgb;
  degrees: typeof import('pdf-lib').degrees;
  pushGraphicsState: typeof import('pdf-lib').pushGraphicsState;
  popGraphicsState: typeof import('pdf-lib').popGraphicsState;
  rectangle: typeof import('pdf-lib').rectangle;
  clip: typeof import('pdf-lib').clip;
  endPath: typeof import('pdf-lib').endPath;
  effectivePerPage: PhotosPerPage;
  totalPages: number;
  hasCoverPage: boolean;
  marginPt: number;
  bgRgb: [number, number, number];
  chromeTextColor: ReturnType<typeof import('pdf-lib').rgb>;
  hasHeader: boolean;
  hasFooter: boolean;
  headerReservePt: number;
  footerReservePt: number;
  cellGapPt: number;
  config: PdfConfig;
  now: Date;
}

async function createPdfRenderContext(
  contentPageCount: number,
  config: PdfConfig,
  now: Date,
): Promise<PdfPageRenderContext> {
  const {
    PDFDocument,
    StandardFonts,
    clip,
    degrees,
    endPath,
    popGraphicsState,
    pushGraphicsState,
    rectangle,
    rgb,
  } = await import('pdf-lib');

  const pdfDoc = await PDFDocument.create();
  const hasCoverPage = Boolean(config.coverPage?.enabled);
  const totalPages = contentPageCount + (hasCoverPage ? 1 : 0);

  const title = sanitizeWinAnsi(config.metadata.title.trim() || 'Documento PDF MST');
  const author = sanitizeWinAnsi(config.metadata.author.trim());
  pdfDoc.setTitle(title);
  if (author) pdfDoc.setAuthor(author);
  if (!config.compressor?.stripMetadata) {
    pdfDoc.setCreator('PDF MST');
    pdfDoc.setProducer('PDF MST (On-Device pdf-lib)');
    pdfDoc.setCreationDate(now);
    pdfDoc.setModificationDate(now);
  }

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontSerifBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);

  let signatureImage: import('pdf-lib').PDFImage | null = null;
  if (config.signature?.enabled && config.signature.pngDataUrl) {
    const sigBytes = dataUrlToUint8Array(config.signature.pngDataUrl);
    if (sigBytes && sigBytes.byteLength > 16) {
      try {
        signatureImage = await pdfDoc.embedPng(sigBytes);
      } catch {
        signatureImage = null;
      }
    }
  }

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const marginPt = mmToPt(clamp(config.marginMm, 0, 30));
  const bgRgb = hexToRgbTuple(config.backgroundColor);
  const bgLuminance = 0.299 * bgRgb[0] + 0.587 * bgRgb[1] + 0.114 * bgRgb[2];
  const chromeTextColor = bgLuminance < 128 ? rgb(0.86, 0.88, 0.92) : rgb(0.36, 0.35, 0.33);

  const hasHeader = config.headerText.trim().length > 0;
  const hasFooter = config.footerText.trim().length > 0;

  const ctx: PdfPageRenderContext = {
    pdfDoc,
    fontRegular,
    fontBold,
    fontSerifBold,
    signatureImage,
    rgb,
    degrees,
    pushGraphicsState,
    popGraphicsState,
    rectangle,
    clip,
    endPath,
    effectivePerPage,
    totalPages,
    hasCoverPage,
    marginPt,
    bgRgb,
    chromeTextColor,
    hasHeader,
    hasFooter,
    headerReservePt: hasHeader ? 16 : 0,
    footerReservePt: hasFooter ? 16 : 0,
    cellGapPt: effectivePerPage === 1 ? 0 : 6,
    config,
    now,
  };

  // Optional Editorial Archival Cover Page as Page 1
  if (hasCoverPage) {
    const coverFormat = config.format === 'fit' ? 'a4' : config.format;
    const base = PAGE_SIZES_PT[coverFormat];
    const coverW = config.orientation === 'landscape' ? base.height : base.width;
    const coverH = config.orientation === 'landscape' ? base.width : base.height;
    const cover = pdfDoc.addPage([coverW, coverH]);

    // Warm archival ivory stock
    cover.drawRectangle({
      x: 0,
      y: 0,
      width: coverW,
      height: coverH,
      color: rgb(0.98, 0.97, 0.95),
    });

    // Restrained bookbinder terracotta accent bar at left margin
    const padX = Math.max(48, coverW * 0.11);
    cover.drawRectangle({
      x: padX,
      y: coverH - 96,
      width: 56,
      height: 5,
      color: rgb(0.604, 0.196, 0.141),
    });

    cover.drawText('PDF MST · FASCICOLO', {
      x: padX,
      y: coverH - 122,
      size: 9.5,
      font: fontBold,
      color: rgb(0.49, 0.46, 0.42),
    });

    const coverTitle = sanitizeWinAnsi(
      config.coverPage.title.trim() || config.metadata.title.trim() || 'Documento PDF MST',
    );
    const titleWords = coverTitle.split(/\s+/);
    const titleLines: string[] = [];
    const maxTitleW = coverW - padX * 2;
    let currentLine = '';
    for (const w of titleWords) {
      const test = currentLine ? `${currentLine} ${w}` : w;
      if (fontSerifBold.widthOfTextAtSize(test, 34) <= maxTitleW) {
        currentLine = test;
      } else {
        if (currentLine) titleLines.push(currentLine);
        currentLine = w;
      }
    }
    if (currentLine) titleLines.push(currentLine);

    let titleY = coverH * 0.62;
    for (const line of titleLines.slice(0, 4)) {
      cover.drawText(line, {
        x: padX,
        y: titleY,
        size: 34,
        font: fontSerifBold,
        color: rgb(0.094, 0.09, 0.082),
      });
      titleY -= 42;
    }

    if (config.coverPage.subtitle.trim()) {
      cover.drawText(sanitizeWinAnsi(config.coverPage.subtitle.trim()), {
        x: padX,
        y: titleY - 8,
        size: 14,
        font: fontRegular,
        color: rgb(0.34, 0.32, 0.29),
      });
    }

    // Bottom horizontal rule & editorial colophon
    cover.drawRectangle({
      x: padX,
      y: 108,
      width: coverW - padX * 2,
      height: 0.75,
      color: rgb(0.094, 0.09, 0.082),
      opacity: 0.22,
    });

    const authorLine = sanitizeWinAnsi(
      config.coverPage.author.trim() || config.metadata.author.trim(),
    );
    const dateLine = sanitizeWinAnsi(
      config.coverPage.dateText.trim() || resolveTemplateText('{data}', 1, totalPages, now),
    );
    const metaFooter = [
      authorLine ? `Autore: ${authorLine}` : null,
      `Data: ${dateLine}`,
      `${totalPages} pagine`,
    ]
      .filter(Boolean)
      .join('   ·   ');

    cover.drawText(metaFooter, {
      x: padX,
      y: 84,
      size: 10.5,
      font: fontRegular,
      color: rgb(0.34, 0.32, 0.29),
    });
  }

  return ctx;
}

function drawSignatureOnPage(
  page: import('pdf-lib').PDFPage,
  pageW: number,
  pageH: number,
  sigImage: import('pdf-lib').PDFImage,
  sigCfg: SignatureConfig,
  font: import('pdf-lib').PDFFont,
  rgb: typeof import('pdf-lib').rgb,
): void {
  const ratio = clamp(sigCfg.widthRatio, 0.12, 0.48);
  const drawW = pageW * ratio;
  const drawH = (drawW / Math.max(1, sigImage.width)) * sigImage.height;
  const pad = Math.max(20, pageW * 0.045);
  const captionText = sigCfg.caption.trim() ? sanitizeWinAnsi(sigCfg.caption.trim()) : '';
  const captionReserve = captionText ? 12 : 0;

  let x = pageW - drawW - pad;
  let y = pad + captionReserve;

  if (sigCfg.position === 'bottom-left') {
    x = pad;
    y = pad + captionReserve;
  } else if (sigCfg.position === 'bottom-center') {
    x = (pageW - drawW) / 2;
    y = pad + captionReserve;
  } else if (sigCfg.position === 'top-right') {
    x = pageW - drawW - pad;
    y = pageH - drawH - pad;
  }

  page.drawImage(sigImage, { x, y, width: drawW, height: drawH });

  if (captionText) {
    const capW = font.widthOfTextAtSize(captionText, 8);
    page.drawText(captionText, {
      x: x + Math.max(0, (drawW - capW) / 2),
      y: Math.max(6, y - 11),
      size: 8,
      font,
      color: rgb(0.28, 0.27, 0.25),
    });
  }
}

async function appendPageGroupToPdf(
  ctx: PdfPageRenderContext,
  group: readonly ProcessedImagePayload[],
  contentPageIndex: number,
  totalContentPages: number,
): Promise<number> {
  const {
    pdfDoc,
    fontRegular,
    fontBold,
    signatureImage,
    rgb,
    degrees,
    pushGraphicsState,
    popGraphicsState,
    rectangle,
    clip,
    endPath,
    effectivePerPage,
    totalPages,
    hasCoverPage,
    marginPt,
    bgRgb,
    chromeTextColor,
    hasHeader,
    hasFooter,
    headerReservePt,
    footerReservePt,
    cellGapPt,
    config,
    now,
  } = ctx;

  const pageNumber1Based = contentPageIndex + 1 + (hasCoverPage ? 1 : 0);

  const dims = computePageDimensionsPt(
    config.format,
    config.orientation,
    group,
    effectivePerPage,
    config.marginMm,
  );

  const page = pdfDoc.addPage([dims.width, dims.height]);

  page.drawRectangle({
    x: 0,
    y: 0,
    width: dims.width,
    height: dims.height,
    color: rgb(bgRgb[0] / 255, bgRgb[1] / 255, bgRgb[2] / 255),
  });

  const contentX = marginPt;
  const contentY = marginPt + footerReservePt;
  const contentW = Math.max(24, dims.width - marginPt * 2);
  const contentH = Math.max(24, dims.height - marginPt * 2 - headerReservePt - footerReservePt);

  const { cols, rows } = computeGridLayout(effectivePerPage, dims.isLandscape);
  const cellW = (contentW - cellGapPt * (cols - 1)) / cols;
  const cellH = (contentH - cellGapPt * (rows - 1)) / rows;
  const fitMode: ImageFitMode = config.imageFit ?? 'smart';

  let embeddedBytesOnPage = 0;

  for (let idx = 0; idx < group.length; idx++) {
    const item = group[idx]!;
    embeddedBytesOnPage += item.bytes.byteLength;

    const col = idx % cols;
    const row = Math.floor(idx / cols);

    const cellLeft = contentX + col * (cellW + cellGapPt);
    const cellBottom = contentY + (rows - 1 - row) * (cellH + cellGapPt);

    const showCaption = config.showExifCaption && Boolean(item.exifDate);
    const captionH = showCaption ? 13 : 0;
    const availW = Math.max(8, cellW);
    const availH = Math.max(8, cellH - captionH);
    const availBottom = cellBottom + captionH;

    const embedded =
      item.format === 'png'
        ? await pdfDoc.embedPng(item.bytes)
        : await pdfDoc.embedJpg(item.bytes);

    const isDocumentPage = Boolean(item.sourceKind && item.sourceKind !== 'photo');
    const effectiveFitMode: ImageFitMode =
      fitMode === 'smart' && isDocumentPage ? 'contain' : fitMode;

    const rect = computeImageDrawRect(
      embedded.width,
      embedded.height,
      cellLeft,
      availBottom,
      availW,
      availH,
      effectiveFitMode,
    );

    if (rect.clipped) {
      page.pushOperators(
        pushGraphicsState(),
        rectangle(cellLeft, availBottom, availW, availH),
        clip(),
        endPath(),
      );
      page.drawImage(embedded, {
        x: rect.drawX,
        y: rect.drawY,
        width: rect.drawW,
        height: rect.drawH,
      });
      page.pushOperators(popGraphicsState());
    } else {
      page.drawImage(embedded, {
        x: rect.drawX,
        y: rect.drawY,
        width: rect.drawW,
        height: rect.drawH,
      });
    }

    // Invisible selectable/searchable OCR layer aligned to image bounds
    if (item.ocrResult && item.ocrResult.words.length > 0) {
      for (const word of item.ocrResult.words) {
        const safeWord = sanitizeWinAnsi(word.text).trim();
        if (!safeWord) continue;
        const wordX = rect.drawX + word.x * rect.drawW;
        const wordH = Math.max(4, word.height * rect.drawH);
        const wordY = rect.drawY + rect.drawH - (word.y + word.height) * rect.drawH;
        const fontSize = clamp(wordH * 0.85, 4, 48);

        page.drawText(safeWord, {
          x: clamp(wordX, cellLeft, cellLeft + availW - 2),
          y: clamp(wordY, availBottom, availBottom + availH - 2),
          size: fontSize,
          font: fontRegular,
          color: rgb(0, 0, 0),
          opacity: 0,
        });
      }
    }

    if (showCaption && item.exifDate) {
      const caption = sanitizeWinAnsi(item.exifDate);
      const capSize = 8.5;
      const capWidth = fontRegular.widthOfTextAtSize(caption, capSize);
      page.drawText(caption, {
        x: cellLeft + Math.max(0, (cellW - capWidth) / 2),
        y: cellBottom + 2,
        size: capSize,
        font: fontRegular,
        color: chromeTextColor,
      });
    }
  }

  if (hasHeader) {
    const headerStr = resolveTemplateText(config.headerText, pageNumber1Based, totalPages, now);
    const headerSize = 8.5;
    const headerW = fontRegular.widthOfTextAtSize(headerStr, headerSize);
    const headerY = dims.height - Math.max(12, marginPt * 0.5 + 7);
    page.drawText(headerStr, {
      x: Math.max(12, (dims.width - headerW) / 2),
      y: headerY,
      size: headerSize,
      font: fontRegular,
      color: chromeTextColor,
    });
  }

  if (hasFooter) {
    const footerStr = resolveTemplateText(config.footerText, pageNumber1Based, totalPages, now);
    const footerSize = 8.5;
    const footerW = fontRegular.widthOfTextAtSize(footerStr, footerSize);
    const footerY = Math.max(6, marginPt * 0.45);
    page.drawText(footerStr, {
      x: Math.max(12, (dims.width - footerW) / 2),
      y: footerY,
      size: footerSize,
      font: fontRegular,
      color: chromeTextColor,
    });
  }

  if (config.watermark.enabled && config.watermark.text.trim().length > 0) {
    const wmText = sanitizeWinAnsi(config.watermark.text.trim());
    const wmOpacity = clamp(config.watermark.opacity, 0.05, 0.8);
    const wmAngle = clamp(config.watermark.rotation, -90, 90);
    const baseSize = clamp(Math.min(dims.width, dims.height) * 0.085, 22, 64);
    const textWidth = fontBold.widthOfTextAtSize(wmText, baseSize);
    const rad = (wmAngle * Math.PI) / 180;
    const cx = dims.width / 2;
    const cy = dims.height / 2;

    page.drawText(wmText, {
      x: cx - (textWidth / 2) * Math.cos(rad),
      y: cy - (textWidth / 2) * Math.sin(rad),
      size: baseSize,
      font: fontBold,
      color: rgb(0.45, 0.42, 0.39),
      opacity: wmOpacity,
      rotate: degrees(wmAngle),
    });
  }

  // Optional handwritten signature overlay on targeted page(s)
  if (signatureImage && config.signature?.enabled) {
    const shouldSign =
      config.signature.pageTarget === 'all' ||
      (config.signature.pageTarget === 'first' && contentPageIndex === 0) ||
      (config.signature.pageTarget === 'last' && contentPageIndex === totalContentPages - 1);

    if (shouldSign) {
      drawSignatureOnPage(page, dims.width, dims.height, signatureImage, config.signature, fontRegular, rgb);
    }
  }

  return embeddedBytesOnPage;
}

/**
 * Build a valid PDF byte array from already-rendered image payloads using pdf-lib.
 */
export async function buildPdfFromPayloads(
  payloads: readonly ProcessedImagePayload[],
  config: PdfConfig,
  now: Date = new Date(),
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (payloads.length === 0) {
    throw new Error('Aggiungi almeno una foto prima di generare il PDF.');
  }

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const pageGroups = chunkPages(payloads, effectivePerPage);
  const ctx = await createPdfRenderContext(pageGroups.length, config, now);

  let totalEmbedded = 0;
  for (let pIdx = 0; pIdx < pageGroups.length; pIdx++) {
    totalEmbedded += await appendPageGroupToPdf(ctx, pageGroups[pIdx]!, pIdx, pageGroups.length);
  }

  const bytes = await ctx.pdfDoc.save({
    useObjectStreams: totalEmbedded < STREAMING_FAST_SAVE_THRESHOLD_BYTES,
  });
  return { bytes, pageCount: ctx.totalPages };
}

export interface GeneratePdfDependencies {
  renderImage?: (photo: PhotoItem, options: RenderPhotoOptions) => Promise<RenderedPhotoBytes>;
  runOcr?: (
    bytes: Uint8Array,
    mimeType: string,
    width: number,
    height: number,
    lang: OcrLanguage,
    onStatus?: (status: string, progress: number) => void,
  ) => Promise<OcrPageResult>;
  onProgress?: (progress: ExportProgress) => void;
  now?: Date;
}

/**
 * Sanitize a user-provided document title into a safe .pdf filename.
 */
export function buildSafePdfFileName(title: string): string {
  const base = title
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/[^a-zA-Z0-9À-ÿ\-_ ]+/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 64);
  return `${base || 'PDF_MST'}.pdf`;
}

/**
 * Full end-to-end High-Capacity Smart PDF generator (up to 1 GB).
 */
export async function generateSmartPdf(
  photos: readonly PhotoItem[],
  config: PdfConfig,
  deps: GeneratePdfDependencies = {},
): Promise<PdfGenerationResult> {
  if (photos.length === 0) {
    throw new Error('Seleziona almeno un file per creare il PDF.');
  }

  const renderFn = deps.renderImage ?? renderPhotoForExport;
  const ocrFn = deps.runOcr ?? runOcrOnImage;
  const emit = deps.onProgress;
  const now = deps.now ?? new Date();

  const budgetBytes =
    config.maxSizeBudgetMb !== null && config.maxSizeBudgetMb > 0
      ? Math.min(MAX_PDF_CAPACITY_BYTES, Math.floor(config.maxSizeBudgetMb * 1024 * 1024))
      : null;

  const compressor = config.compressor ?? {
    profile: 'balanced',
    imageScalePercent: 100,
    convertToGrayscale: false,
    stripMetadata: true,
    compressObjectStreams: true,
  };
  const baseScaleFactor = clamp(compressor.imageScalePercent, 40, 100) / 100;

  let currentQuality = clamp(config.quality, 0.2, 0.98);
  let currentScale = 1.0;
  const ocrCache = new Map<string, OcrPageResult | null>();

  let ocrApplied = false;
  let ocrWarning: string | undefined;

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const photoGroups = chunkPages(photos, effectivePerPage);
  const totalContentPages = photoGroups.length;

  const runStreamingBuildPass = async (
    quality: number,
    scale: number,
    stage: 'processing-images' | 'compressing',
    runOcrThisPass: boolean,
  ): Promise<{ bytes: Uint8Array; pageCount: number }> => {
    const ctx = await createPdfRenderContext(totalContentPages, config, now);
    const targetLongEdge = Math.max(420, Math.round(config.maxLongEdge * baseScaleFactor * scale));
    let processedPhotos = 0;
    let totalEmbeddedBytes = 0;
    let ocrFailed = false;

    try {
      for (let pIdx = 0; pIdx < photoGroups.length; pIdx++) {
        const photoGroup = photoGroups[pIdx]!;
        const pagePayloads: ProcessedImagePayload[] = [];

        for (const photo of photoGroup) {
          processedPhotos++;
          emit?.({
            stage,
            current: processedPhotos,
            total: photos.length,
            message:
              stage === 'compressing'
                ? `Compressione (${Math.round(quality * 100)}%) · foglio ${processedPhotos}/${photos.length}`
                : `Elaborazione pagina ${pIdx + 1}/${totalContentPages} · foglio ${processedPhotos}/${photos.length}`,
            percent:
              stage === 'compressing'
                ? 72 + Math.round((processedPhotos / photos.length) * 18)
                : Math.round((processedPhotos / photos.length) * 82),
          });

          const rendered = await renderFn(photo, {
            maxLongEdge: targetLongEdge,
            quality,
            backgroundColor: config.backgroundColor,
            forceGrayscale: compressor.convertToGrayscale,
          });

          let ocrRes = ocrCache.get(photo.id) ?? photo.ocrResult ?? null;
          if (
            runOcrThisPass &&
            config.ocr.enabled &&
            !ocrFailed &&
            (!ocrRes || ocrRes.language !== config.ocr.language)
          ) {
            try {
              emit?.({
                stage: 'ocr',
                current: processedPhotos,
                total: photos.length,
                message: `OCR foglio ${processedPhotos}/${photos.length} (${config.ocr.language})...`,
                percent: Math.round((processedPhotos / photos.length) * 82),
              });
              ocrRes = await Promise.race([
                ocrFn(
                  rendered.bytes,
                  rendered.format === 'png' ? 'image/png' : 'image/jpeg',
                  rendered.width,
                  rendered.height,
                  config.ocr.language,
                  (status, prog) => {
                    emit?.({
                      stage: 'ocr',
                      current: processedPhotos,
                      total: photos.length,
                      message: `${status} (${processedPhotos}/${photos.length})`,
                      percent: Math.round(((processedPhotos - 1 + prog) / photos.length) * 82),
                    });
                  },
                ),
                new Promise<never>((_, reject) => {
                  setTimeout(() => reject(new Error('Timeout download modello OCR')), 25_000);
                }),
              ]);
              ocrCache.set(photo.id, ocrRes);
            } catch {
              ocrFailed = true;
              ocrWarning =
                'OCR non disponibile (modello lingua non raggiungibile offline): PDF generato comunque.';
            }
          }

          if (ocrRes && ocrRes.words.length > 0) {
            ocrApplied = true;
          }

          pagePayloads.push({
            id: photo.id,
            bytes: rendered.bytes,
            format: rendered.format,
            width: rendered.width,
            height: rendered.height,
            exifDate: photo.exifDate,
            ocrResult: ocrRes,
            sourceKind: photo.sourceKind,
          });
        }

        totalEmbeddedBytes += await appendPageGroupToPdf(
          ctx,
          pagePayloads,
          pIdx,
          totalContentPages,
        );
        pagePayloads.length = 0;

        if ((pIdx + 1) % 4 === 0) {
          await yieldToMainThread();
        }
      }
    } finally {
      if (runOcrThisPass && config.ocr.enabled) {
        await terminateOcrWorker();
      }
    }

    emit?.({
      stage: 'building-pdf',
      current: 1,
      total: 1,
      message: 'Finalizzazione file PDF...',
      percent: 88,
    });

    const bytes = await ctx.pdfDoc.save({
      useObjectStreams:
        compressor.compressObjectStreams &&
        totalEmbeddedBytes < STREAMING_FAST_SAVE_THRESHOLD_BYTES,
    });
    return { bytes, pageCount: ctx.totalPages };
  };

  let built = await runStreamingBuildPass(currentQuality, currentScale, 'processing-images', true);
  let iterations = 0;

  const MAX_ITERATIONS = 7;
  while (
    budgetBytes !== null &&
    built.bytes.byteLength > budgetBytes &&
    iterations < MAX_ITERATIONS
  ) {
    iterations++;
    const ratio = (budgetBytes * 0.92) / built.bytes.byteLength;

    if (currentQuality > 0.36 && ratio > 0.45) {
      currentQuality = clamp(
        Number((currentQuality * Math.max(0.65, Math.min(0.88, ratio + 0.1))).toFixed(2)),
        0.22,
        0.95,
      );
    } else {
      currentQuality = clamp(Number((currentQuality - 0.1).toFixed(2)), 0.22, 0.95);
      const scaleStep = clamp(Math.sqrt(ratio), 0.55, 0.85);
      currentScale = clamp(Number((currentScale * scaleStep).toFixed(2)), 0.22, 1.0);
    }

    built = await runStreamingBuildPass(currentQuality, currentScale, 'compressing', false);

    if (currentQuality <= 0.22 && currentScale <= 0.22) {
      break;
    }
  }

  let finalBytes = built.bytes;
  let encrypted = false;

  if (config.encryption.enabled && config.encryption.userPassword.trim().length > 0) {
    emit?.({
      stage: 'encrypting',
      current: 1,
      total: 1,
      message: 'Cifratura PDF con password...',
      percent: 95,
    });
    finalBytes = await encryptPdfBytes(finalBytes, {
      userPassword: config.encryption.userPassword.trim(),
    });
    encrypted = true;
  }

  emit?.({
    stage: 'done',
    current: 1,
    total: 1,
    message: 'PDF pronto!',
    percent: 100,
  });

  return {
    bytes: finalBytes,
    fileName: buildSafePdfFileName(config.metadata.title),
    pageCount: built.pageCount,
    sizeBytes: finalBytes.byteLength,
    appliedQuality: currentQuality,
    appliedScale: Number((baseScaleFactor * currentScale).toFixed(2)),
    compressionIterations: iterations,
    budgetMet: budgetBytes === null ? true : finalBytes.byteLength <= budgetBytes,
    encrypted,
    ocrApplied,
    ocrWarning,
  };
}

/**
 * Baseline uncompressed (high-quality 95% / 100% scale) estimated PDF weight
 * so the Compressor panel can display live estimated savings percentage.
 */
export function estimateBaselinePdfSizeBytes(photos: readonly PhotoItem[]): number {
  if (photos.length === 0) return 0;
  let total = 4_800 + photos.length * 1_600;
  const highQualityFactor = 0.045 + Math.pow(0.95, 2.2) * 0.26;
  for (const photo of photos) {
    const dims = getEffectivePhotoDimensions(photo);
    const scale = Math.min(1, 3200 / Math.max(1, dims.width, dims.height));
    total += dims.width * scale * (dims.height * scale) * highQualityFactor;
  }
  return Math.round(total);
}

/**
 * Fast synchronous output PDF size estimator for live UI telemetry (supports up to 1 GB).
 */
export function estimatePdfSizeBytes(photos: readonly PhotoItem[], config: PdfConfig): number {
  if (photos.length === 0) return 0;

  const comp = config.compressor ?? {
    profile: 'balanced',
    imageScalePercent: 100,
    convertToGrayscale: false,
    stripMetadata: true,
    compressObjectStreams: true,
  };
  const scaleFactor = clamp(comp.imageScalePercent, 40, 100) / 100;
  const effectiveLongEdge = Math.max(420, Math.round(config.maxLongEdge * scaleFactor));

  let estimatedImagesBytes = 0;
  const qualityFactor = 0.032 + Math.pow(clamp(config.quality, 0.2, 0.98), 2.2) * 0.26;

  for (const photo of photos) {
    const dims = getEffectivePhotoDimensions(photo);
    const scale = Math.min(1, effectiveLongEdge / Math.max(1, dims.width, dims.height));
    const px = dims.width * scale * (dims.height * scale);
    const filterFactor =
      comp.convertToGrayscale || photo.filter === 'bw'
        ? 0.58
        : photo.filter === 'document'
          ? 0.78
          : 1.0;
    estimatedImagesBytes += px * qualityFactor * filterFactor;
  }

  const streamFactor = comp.compressObjectStreams ? 0.95 : 1.0;
  const overheadBytes =
    (comp.stripMetadata ? 3_400 : 5_200) +
    Math.ceil(photos.length / config.photosPerPage) * 1_500 +
    (config.coverPage?.enabled ? 3_500 : 0);
  const rawEstimate = Math.round(estimatedImagesBytes * streamFactor + overheadBytes);

  if (config.maxSizeBudgetMb !== null && config.maxSizeBudgetMb > 0) {
    const budgetBytes = Math.floor(config.maxSizeBudgetMb * 1024 * 1024);
    return Math.min(rawEstimate, Math.round(budgetBytes * 0.96));
  }
  return rawEstimate;
}
