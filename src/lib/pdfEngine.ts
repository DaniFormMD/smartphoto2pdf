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
import { runOcrOnImage, terminateOcrWorker } from './ocrEngine';
import { encryptPdfBytes } from './pdfEncryption';

/** Exact ISO/ANSI page sizes in PDF points (1 pt = 1/72 inch, 1 mm = 72/25.4 pt) */
export const PAGE_SIZES_PT: Record<Exclude<PageFormat, 'fit'>, { width: number; height: number }> = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
  a5: { width: 419.53, height: 595.28 },
};

export const PT_PER_MM = 72 / 25.4;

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
    // Map pixel size at 150 DPI into PDF points (150 px -> 72 pt) clamped safely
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
    // Adaptive orientation ('auto')
    if (imagesOnPage.length === 0) {
      isLandscape = false;
    } else if (photosPerPage === 1) {
      const first = imagesOnPage[0]!;
      isLandscape = first.width > first.height * 1.04;
    } else if (photosPerPage === 2) {
      // If images are mostly portrait, placing 2 side-by-side on landscape maximizes area;
      // if mostly landscape, stacking 2 vertically on portrait maximizes area.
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

/**
 * Build a valid PDF byte array from already-rendered image payloads using pdf-lib.
 * Deterministic and pure — runs identically in browser and Node/Vitest.
 */
export async function buildPdfFromPayloads(
  payloads: readonly ProcessedImagePayload[],
  config: PdfConfig,
  now: Date = new Date(),
): Promise<{ bytes: Uint8Array; pageCount: number }> {
  if (payloads.length === 0) {
    throw new Error('Aggiungi almeno una foto prima di generare il PDF.');
  }

  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();

  // Set PDF document metadata
  const title = sanitizeWinAnsi(config.metadata.title.trim() || 'Documento SmartPhoto2PDF');
  const author = sanitizeWinAnsi(config.metadata.author.trim());
  pdfDoc.setTitle(title);
  if (author) pdfDoc.setAuthor(author);
  pdfDoc.setCreator('SmartPhoto2PDF PWA');
  pdfDoc.setProducer('SmartPhoto2PDF (On-Device pdf-lib)');
  pdfDoc.setCreationDate(now);
  pdfDoc.setModificationDate(now);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const pageGroups = chunkPages(payloads, effectivePerPage);
  const totalPages = pageGroups.length;

  const marginPt = mmToPt(clamp(config.marginMm, 0, 30));
  const [bgR, bgG, bgB] = hexToRgbTuple(config.backgroundColor);
  const bgLuminance = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const chromeTextColor = bgLuminance < 128 ? rgb(0.86, 0.88, 0.92) : rgb(0.36, 0.4, 0.46);

  const hasHeader = config.headerText.trim().length > 0;
  const hasFooter = config.footerText.trim().length > 0;
  const headerReservePt = hasHeader ? 18 : 0;
  const footerReservePt = hasFooter ? 18 : 0;
  const cellGapPt = effectivePerPage === 1 ? 0 : 10;

  for (let pIdx = 0; pIdx < totalPages; pIdx++) {
    const group = pageGroups[pIdx]!;
    const dims = computePageDimensionsPt(
      config.format,
      config.orientation,
      group,
      effectivePerPage,
      config.marginMm,
    );

    const page = pdfDoc.addPage([dims.width, dims.height]);

    // Draw full page background color
    page.drawRectangle({
      x: 0,
      y: 0,
      width: dims.width,
      height: dims.height,
      color: rgb(bgR / 255, bgG / 255, bgB / 255),
    });

    const contentX = marginPt;
    const contentY = marginPt + footerReservePt;
    const contentW = Math.max(24, dims.width - marginPt * 2);
    const contentH = Math.max(24, dims.height - marginPt * 2 - headerReservePt - footerReservePt);

    const { cols, rows } = computeGridLayout(effectivePerPage, dims.isLandscape);
    const cellW = (contentW - cellGapPt * (cols - 1)) / cols;
    const cellH = (contentH - cellGapPt * (rows - 1)) / rows;

    for (let idx = 0; idx < group.length; idx++) {
      const item = group[idx]!;
      const col = idx % cols;
      const row = Math.floor(idx / cols);

      const cellLeft = contentX + col * (cellW + cellGapPt);
      // Row 0 is top row in PDF coordinate space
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

      // Embed invisible selectable/searchable OCR text layer aligned to image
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

      // Optional EXIF capture date caption below image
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

    // Header text with dynamic placeholders
    if (hasHeader) {
      const headerStr = resolveTemplateText(config.headerText, pIdx + 1, totalPages, now);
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

    // Footer text with dynamic placeholders
    if (hasFooter) {
      const footerStr = resolveTemplateText(config.footerText, pIdx + 1, totalPages, now);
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

    // Optional diagonal text watermark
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
        color: rgb(0.45, 0.48, 0.55),
        opacity: wmOpacity,
        rotate: degrees(wmAngle),
      });
    }
  }

  const bytes = await pdfDoc.save({ useObjectStreams: true });
  return { bytes, pageCount: totalPages };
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
  return `${base || 'SmartPhoto2PDF'}.pdf`;
}

/**
 * Full end-to-end Smart PDF generator:
 * - Renders each photo via Web Worker (crop, perspective, rotation, visual filter)
 * - Runs lazy on-demand OCR when enabled
 * - Builds PDF via pdf-lib
 * - Iteratively compresses JPEG quality & resolution until `maxSizeBudgetMb` is met
 * - Optionally encrypts the PDF on-device if a password is set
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
      ? Math.floor(config.maxSizeBudgetMb * 1024 * 1024)
      : null;

  let currentQuality = clamp(config.quality, 0.3, 0.98);
  let currentScale = 1.0;
  const ocrCache = new Map<string, OcrPageResult | null>();

  const renderBatch = async (
    quality: number,
    scale: number,
    stage: 'processing-images' | 'compressing',
  ): Promise<ProcessedImagePayload[]> => {
    const payloads: ProcessedImagePayload[] = [];
    const targetLongEdge = Math.max(480, Math.round(config.maxLongEdge * scale));

    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i]!;
      emit?.({
        stage,
        current: i + 1,
        total: photos.length,
        message:
          stage === 'compressing'
            ? `Ottimizzazione peso (${Math.round(quality * 100)}%) · foto ${i + 1}/${photos.length}`
            : `Elaborazione foto ${i + 1}/${photos.length}...`,
        percent:
          stage === 'compressing'
            ? 72 + Math.round(((i + 1) / photos.length) * 18)
            : Math.round(((i + 1) / photos.length) * (config.ocr.enabled ? 40 : 65)),
      });

      const rendered = await renderFn(photo, {
        maxLongEdge: targetLongEdge,
        quality,
        backgroundColor: config.backgroundColor,
      });

      payloads.push({
        id: photo.id,
        bytes: rendered.bytes,
        format: rendered.format,
        width: rendered.width,
        height: rendered.height,
        exifDate: photo.exifDate,
        ocrResult: ocrCache.get(photo.id) ?? photo.ocrResult ?? null,
      });
    }
    return payloads;
  };

  let payloads = await renderBatch(currentQuality, currentScale, 'processing-images');

  // Optional on-demand OCR (run once at full configured resolution, cached across budget iterations)
  let ocrApplied = false;
  let ocrWarning: string | undefined;
  if (config.ocr.enabled) {
    try {
      for (let i = 0; i < payloads.length; i++) {
        const item = payloads[i]!;
        if (!item.ocrResult || item.ocrResult.language !== config.ocr.language) {
          emit?.({
            stage: 'ocr',
            current: i + 1,
            total: payloads.length,
            message: `OCR pagina ${i + 1}/${payloads.length} (${config.ocr.language})...`,
            percent: 42 + Math.round((i / payloads.length) * 28),
          });
          const res = await Promise.race([
            ocrFn(
              item.bytes,
              item.format === 'png' ? 'image/png' : 'image/jpeg',
              item.width,
              item.height,
              config.ocr.language,
              (status, prog) => {
                emit?.({
                  stage: 'ocr',
                  current: i + 1,
                  total: payloads.length,
                  message: `${status} (${i + 1}/${payloads.length})`,
                  percent: 42 + Math.round(((i + prog) / payloads.length) * 28),
                });
              },
            ),
            new Promise<never>((_, reject) => {
              setTimeout(() => reject(new Error('Timeout download modello OCR')), 25_000);
            }),
          ]);
          item.ocrResult = res;
          ocrCache.set(item.id, res);
        }
        if (item.ocrResult && item.ocrResult.words.length > 0) {
          ocrApplied = true;
        }
      }
    } catch {
      // Never block PDF generation if OCR model download fails offline or is blocked
      ocrWarning =
        'OCR non disponibile (modello lingua non raggiungibile offline): PDF generato comunque.';
    } finally {
      // Release Tesseract worker memory on mobile once OCR pass finishes
      await terminateOcrWorker();
    }
  }

  emit?.({
    stage: 'building-pdf',
    current: 1,
    total: 1,
    message: 'Composizione pagine PDF...',
    percent: 72,
  });

  let built = await buildPdfFromPayloads(payloads, config, now);
  let iterations = 0;

  // Iterative adaptive file-size budget compression loop
  const MAX_ITERATIONS = 7;
  while (budgetBytes !== null && built.bytes.byteLength > budgetBytes && iterations < MAX_ITERATIONS) {
    iterations++;
    const ratio = (budgetBytes * 0.92) / built.bytes.byteLength;

    if (currentQuality > 0.42 && ratio > 0.45) {
      // First step: reduce JPEG quality proportionally
      currentQuality = clamp(Number((currentQuality * Math.max(0.65, Math.min(0.88, ratio + 0.1))).toFixed(2)), 0.3, 0.95);
    } else {
      // Tight budget: reduce both quality and pixel scale
      currentQuality = clamp(Number((currentQuality - 0.1).toFixed(2)), 0.28, 0.95);
      const scaleStep = clamp(Math.sqrt(ratio), 0.55, 0.85);
      currentScale = clamp(Number((currentScale * scaleStep).toFixed(2)), 0.25, 1.0);
    }

    payloads = await renderBatch(currentQuality, currentScale, 'compressing');
    built = await buildPdfFromPayloads(payloads, config, now);

    // Stop early if already at minimum quality & scale floor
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
      percent: 94,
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
 * Fast synchronous output PDF size estimator for live UI preview.
 */
export function estimatePdfSizeBytes(photos: readonly PhotoItem[], config: PdfConfig): number {
  if (photos.length === 0) return 0;

  let estimatedImagesBytes = 0;
  // Approximate bytes-per-pixel for JPEG at given quality & visual filter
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
