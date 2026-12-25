import type {
  ExportProgress,
  OcrLanguage,
  OcrPageResult,
  OrientationMode,
  PageFormat,
  PdfConfig,
  PdfGenerationResult,
  PhotoItem,
  PhotosPerPage,
  ProcessedImagePayload,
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

interface PdfPageRenderContext {
  pdfDoc: import('pdf-lib').PDFDocument;
  fontRegular: import('pdf-lib').PDFFont;
  fontBold: import('pdf-lib').PDFFont;
  rgb: typeof import('pdf-lib').rgb;
  degrees: typeof import('pdf-lib').degrees;
  effectivePerPage: PhotosPerPage;
  totalPages: number;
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
  totalPages: number,
  config: PdfConfig,
  now: Date,
): Promise<PdfPageRenderContext> {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();

  const title = sanitizeWinAnsi(config.metadata.title.trim() || 'Documento PDF MST');
  const author = sanitizeWinAnsi(config.metadata.author.trim());
  pdfDoc.setTitle(title);
  if (author) pdfDoc.setAuthor(author);
  pdfDoc.setCreator('PDF MST');
  pdfDoc.setProducer('PDF MST (On-Device pdf-lib)');
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const marginPt = mmToPt(clamp(config.marginMm, 0, 30));
  const bgRgb = hexToRgbTuple(config.backgroundColor);
  const bgLuminance = 0.299 * bgRgb[0] + 0.587 * bgRgb[1] + 0.114 * bgRgb[2];
  const chromeTextColor = bgLuminance < 128 ? rgb(0.86, 0.88, 0.92) : rgb(0.36, 0.35, 0.33);

  const hasHeader = config.headerText.trim().length > 0;
  const hasFooter = config.footerText.trim().length > 0;

  return {
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    degrees,
    effectivePerPage,
    totalPages,
    marginPt,
    bgRgb,
    chromeTextColor,
    hasHeader,
    hasFooter,
    headerReservePt: hasHeader ? 18 : 0,
    footerReservePt: hasFooter ? 18 : 0,
    cellGapPt: effectivePerPage === 1 ? 0 : 10,
    config,
    now,
  };
}

async function appendPageGroupToPdf(
  ctx: PdfPageRenderContext,
  group: readonly ProcessedImagePayload[],
  pageIndex: number,
): Promise<number> {
  const {
    pdfDoc,
    fontRegular,
    fontBold,
    rgb,
    degrees,
    effectivePerPage,
    totalPages,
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

  let embeddedBytesOnPage = 0;

  for (let idx = 0; idx < group.length; idx++) {
    const item = group[idx]!;
    embeddedBytesOnPage += item.bytes.byteLength;

    const col = idx % cols;
    const row = Math.floor(idx / cols);

    const cellLeft = contentX + col * (cellW + cellGapPt);
    const cellBottom = contentY + (rows - 1 - row) * (cellH + cellGapPt);

    const showCaption = config.showExifCaption && Boolean(item.exifDate);
    const captionH = showCaption ? 14 : 0;
    const availW = Math.max(8, cellW);
    const availH = Math.max(8, cellH - captionH);

    const embedded =
      item.format === 'png'
        ? await pdfDoc.embedPng(item.bytes)
        : await pdfDoc.embedJpg(item.bytes);

    const imgAspect = embedded.width / Math.max(1, embedded.height);
    const boxAspect = availW / Math.max(1, availH);

    let drawW: number;
    let drawH: number;
    if (imgAspect > boxAspect) {
      drawW = availW;
      drawH = availW / imgAspect;
    } else {
      drawH = availH;
      drawW = availH * imgAspect;
    }

    const drawX = cellLeft + (availW - drawW) / 2;
    const drawY = cellBottom + captionH + (availH - drawH) / 2;

    page.drawImage(embedded, {
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
    });

    // Invisible selectable/searchable OCR layer aligned to image bounds
    if (item.ocrResult && item.ocrResult.words.length > 0) {
      for (const word of item.ocrResult.words) {
        const safeWord = sanitizeWinAnsi(word.text).trim();
        if (!safeWord) continue;
        const wordX = drawX + word.x * drawW;
        const wordH = Math.max(4, word.height * drawH);
        const wordY = drawY + drawH - (word.y + word.height) * drawH;
        const fontSize = clamp(wordH * 0.85, 4, 48);

        page.drawText(safeWord, {
          x: clamp(wordX, drawX, drawX + drawW - 2),
          y: clamp(wordY, drawY, drawY + drawH - 2),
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
        y: cellBottom + 3,
        size: capSize,
        font: fontRegular,
        color: chromeTextColor,
      });
    }
  }

  if (hasHeader) {
    const headerStr = resolveTemplateText(config.headerText, pageIndex + 1, totalPages, now);
    const headerSize = 9;
    const headerW = fontRegular.widthOfTextAtSize(headerStr, headerSize);
    const headerY = dims.height - Math.max(14, marginPt * 0.5 + 8);
    page.drawText(headerStr, {
      x: Math.max(12, (dims.width - headerW) / 2),
      y: headerY,
      size: headerSize,
      font: fontRegular,
      color: chromeTextColor,
    });
  }

  if (hasFooter) {
    const footerStr = resolveTemplateText(config.footerText, pageIndex + 1, totalPages, now);
    const footerSize = 9;
    const footerW = fontRegular.widthOfTextAtSize(footerStr, footerSize);
    const footerY = Math.max(8, marginPt * 0.45);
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
    totalEmbedded += await appendPageGroupToPdf(ctx, pageGroups[pIdx]!, pIdx);
  }

  const bytes = await ctx.pdfDoc.save({
    useObjectStreams: totalEmbedded < STREAMING_FAST_SAVE_THRESHOLD_BYTES,
  });
  return { bytes, pageCount: pageGroups.length };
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
 * Full end-to-end High-Capacity Smart PDF generator (up to 1 GB):
 * - Streams each page group directly into pdf-lib and frees temporary image
 *   buffers page-by-page to keep peak mobile RAM minimal even on hundreds of photos.
 * - Runs lazy on-demand OCR when enabled (non-fatal fallback if offline).
 * - Iteratively compresses JPEG quality & resolution only if the PDF exceeds
 *   `maxSizeBudgetMb`.
 * - Optionally encrypts on-device with RC4-128 password protection.
 */
export async function generateSmartPdf(
  photos: readonly PhotoItem[],
  config: PdfConfig,
  deps: GeneratePdfDependencies = {},
): Promise<PdfGenerationResult> {
  if (photos.length === 0) {
    throw new Error('Seleziona almeno una foto per creare il PDF.');
  }

  const renderFn = deps.renderImage ?? renderPhotoForExport;
  const ocrFn = deps.runOcr ?? runOcrOnImage;
  const emit = deps.onProgress;
  const now = deps.now ?? new Date();

  const budgetBytes =
    config.maxSizeBudgetMb !== null && config.maxSizeBudgetMb > 0
      ? Math.min(MAX_PDF_CAPACITY_BYTES, Math.floor(config.maxSizeBudgetMb * 1024 * 1024))
      : null;

  let currentQuality = clamp(config.quality, 0.3, 0.98);
  let currentScale = 1.0;
  const ocrCache = new Map<string, OcrPageResult | null>();

  let ocrApplied = false;
  let ocrWarning: string | undefined;

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const photoGroups = chunkPages(photos, effectivePerPage);
  const totalPages = photoGroups.length;

  /**
   * Single streaming low-RAM assembly pass: renders only 1 page-group at a time,
   * embeds immediately into pdfDoc, and releases temporary JPEG bytes before moving on.
   */
  const runStreamingBuildPass = async (
    quality: number,
    scale: number,
    stage: 'processing-images' | 'compressing',
    runOcrThisPass: boolean,
  ): Promise<{ bytes: Uint8Array; pageCount: number }> => {
    const ctx = await createPdfRenderContext(totalPages, config, now);
    const targetLongEdge = Math.max(480, Math.round(config.maxLongEdge * scale));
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
                ? `Ottimizzazione peso (${Math.round(quality * 100)}%) · foto ${processedPhotos}/${photos.length}`
                : `Elaborazione pagina ${pIdx + 1}/${totalPages} · foto ${processedPhotos}/${photos.length}`,
            percent:
              stage === 'compressing'
                ? 72 + Math.round((processedPhotos / photos.length) * 18)
                : Math.round((processedPhotos / photos.length) * 82),
          });

          const rendered = await renderFn(photo, {
            maxLongEdge: targetLongEdge,
            quality,
            backgroundColor: config.backgroundColor,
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
                message: `OCR foto ${processedPhotos}/${photos.length} (${config.ocr.language})...`,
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
                      percent: Math.round(
                        ((processedPhotos - 1 + prog) / photos.length) * 82,
                      ),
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
          });
        }

        totalEmbeddedBytes += await appendPageGroupToPdf(ctx, pagePayloads, pIdx);
        // Drop reference immediately so GC can reclaim page buffers during huge exports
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
      useObjectStreams: totalEmbeddedBytes < STREAMING_FAST_SAVE_THRESHOLD_BYTES,
    });
    return { bytes, pageCount: totalPages };
  };

  let built = await runStreamingBuildPass(currentQuality, currentScale, 'processing-images', true);
  let iterations = 0;

  // Iterative adaptive file-size budget compression loop (runs ONLY if Pass 1 exceeded budget)
  const MAX_ITERATIONS = 7;
  while (
    budgetBytes !== null &&
    built.bytes.byteLength > budgetBytes &&
    iterations < MAX_ITERATIONS
  ) {
    iterations++;
    const ratio = (budgetBytes * 0.92) / built.bytes.byteLength;

    if (currentQuality > 0.42 && ratio > 0.45) {
      currentQuality = clamp(
        Number((currentQuality * Math.max(0.65, Math.min(0.88, ratio + 0.1))).toFixed(2)),
        0.3,
        0.95,
      );
    } else {
      currentQuality = clamp(Number((currentQuality - 0.1).toFixed(2)), 0.28, 0.95);
      const scaleStep = clamp(Math.sqrt(ratio), 0.55, 0.85);
      currentScale = clamp(Number((currentScale * scaleStep).toFixed(2)), 0.25, 1.0);
    }

    built = await runStreamingBuildPass(currentQuality, currentScale, 'compressing', false);

    if (currentQuality <= 0.28 && currentScale <= 0.25) {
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
    appliedScale: currentScale,
    compressionIterations: iterations,
    budgetMet: budgetBytes === null ? true : finalBytes.byteLength <= budgetBytes,
    encrypted,
    ocrApplied,
    ocrWarning,
  };
}

/**
 * Fast synchronous output PDF size estimator for live UI telemetry (supports up to 1 GB).
 */
export function estimatePdfSizeBytes(photos: readonly PhotoItem[], config: PdfConfig): number {
  if (photos.length === 0) return 0;

  let estimatedImagesBytes = 0;
  const qualityFactor = 0.045 + Math.pow(clamp(config.quality, 0.3, 0.98), 2.2) * 0.26;

  for (const photo of photos) {
    const dims = getEffectivePhotoDimensions(photo);
    const scale = Math.min(1, config.maxLongEdge / Math.max(1, dims.width, dims.height));
    const px = dims.width * scale * (dims.height * scale);
    const filterFactor = photo.filter === 'bw' ? 0.55 : photo.filter === 'document' ? 0.78 : 1.0;
    estimatedImagesBytes += px * qualityFactor * filterFactor;
  }

  const overheadBytes = 4_800 + Math.ceil(photos.length / config.photosPerPage) * 1_600;
  const rawEstimate = Math.round(estimatedImagesBytes + overheadBytes);

  if (config.maxSizeBudgetMb !== null && config.maxSizeBudgetMb > 0) {
    const budgetBytes = Math.floor(config.maxSizeBudgetMb * 1024 * 1024);
    return Math.min(rawEstimate, Math.round(budgetBytes * 0.96));
  }
  return rawEstimate;
}
