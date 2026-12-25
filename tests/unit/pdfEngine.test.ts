import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  buildPdfFromPayloads,
  generateSmartPdf,
  PAGE_SIZES_PT,
  resolveTemplateText,
} from '../../src/lib/pdfEngine';
import { createDefaultPdfConfig } from '../../src/lib/presets';
import { processRgbaPipeline } from '../../src/lib/imagePipeline';
import {
  FULL_FRAME_QUAD,
  type PhotoItem,
  type ProcessedImagePayload,
} from '../../src/types';
import {
  createHighResNoisyJpeg,
  createReadableTextPng,
  createTransparentPng,
  encodeRgbaToJpeg,
} from '../helpers/syntheticImages';

function makeMockPhotoItem(
  id: string,
  name: string,
  width: number,
  height: number,
  exifDate: string | null = '24/12/2026 11:30',
): PhotoItem {
  return {
    id,
    name,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
    mimeType: 'image/jpeg',
    originalWidth: width,
    originalHeight: height,
    width,
    height,
    sizeBytes: width * height,
    thumbnailUrl: '',
    workingUrl: null,
    rotation: 0,
    cropEnabled: false,
    cropQuad: { ...FULL_FRAME_QUAD },
    detectedQuad: null,
    detectedConfidence: 0,
    filter: 'original',
    exifDate,
    exifTimestampMs: null,
    visualProfile: null,
    ocrResult: null,
  };
}

describe('PDF Engine (pdf-lib), Layouts, Adaptive Compression & Encryption', () => {
  it('generates valid A4, Letter, and A5 PDFs with page sizes accurate within ±1 pt', async () => {
    const portraitPng = createTransparentPng(600, 900);
    const landscapePng = createTransparentPng(900, 600);

    const payloads: ProcessedImagePayload[] = [
      {
        id: 'p1',
        bytes: portraitPng.bytes,
        format: 'png',
        width: portraitPng.width,
        height: portraitPng.height,
        exifDate: '24/12/2026 10:00',
        ocrResult: null,
      },
      {
        id: 'p2',
        bytes: landscapePng.bytes,
        format: 'png',
        width: landscapePng.width,
        height: landscapePng.height,
        exifDate: '24/12/2026 10:05',
        ocrResult: null,
      },
    ];

    // 1) A4 with adaptive orientation: page 1 portrait, page 2 landscape
    const a4Config = {
      ...createDefaultPdfConfig(),
      format: 'a4' as const,
      orientation: 'auto' as const,
      photosPerPage: 1 as const,
      headerText: 'Report {data}',
      footerText: 'Pagina {pagina} di {totale}',
      watermark: { enabled: true, text: 'BOZZA', opacity: 0.2, rotation: -45 },
      metadata: { title: 'Test A4 SmartPhoto2PDF', author: 'QA Suite' },
    };

    const a4Out = await buildPdfFromPayloads(payloads, a4Config);
    const a4Doc = await PDFDocument.load(a4Out.bytes);

    expect(a4Doc.getPageCount()).toBe(2);
    expect(a4Doc.getTitle()).toBe('Test A4 SmartPhoto2PDF');
    expect(a4Doc.getAuthor()).toBe('QA Suite');

    const p1Size = a4Doc.getPage(0).getSize();
    expect(Math.abs(p1Size.width - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(p1Size.height - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);

    const p2Size = a4Doc.getPage(1).getSize();
    expect(Math.abs(p2Size.width - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(p2Size.height - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);

    // 2) Letter portrait locked with 2 photos per page -> 1 page
    const letterConfig = {
      ...createDefaultPdfConfig(),
      format: 'letter' as const,
      orientation: 'portrait' as const,
      photosPerPage: 2 as const,
      showExifCaption: true,
    };
    const letterOut = await buildPdfFromPayloads(payloads, letterConfig);
    const letterDoc = await PDFDocument.load(letterOut.bytes);
    expect(letterDoc.getPageCount()).toBe(1);
    const lSize = letterDoc.getPage(0).getSize();
    expect(Math.abs(lSize.width - PAGE_SIZES_PT.letter.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(lSize.height - PAGE_SIZES_PT.letter.height)).toBeLessThanOrEqual(1);

    // 3) A5 portrait with 4 photos -> 1 page
    const fourPayloads = [...payloads, ...payloads];
    const a5Config = {
      ...createDefaultPdfConfig(),
      format: 'a5' as const,
      orientation: 'portrait' as const,
      photosPerPage: 4 as const,
    };
    const a5Out = await buildPdfFromPayloads(fourPayloads, a5Config);
    const a5Doc = await PDFDocument.load(a5Out.bytes);
    expect(a5Doc.getPageCount()).toBe(1);
    const a5Size = a5Doc.getPage(0).getSize();
    expect(Math.abs(a5Size.width - PAGE_SIZES_PT.a5.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(a5Size.height - PAGE_SIZES_PT.a5.height)).toBeLessThanOrEqual(1);
  });

  it('resolves dynamic header/footer placeholders {pagina}, {totale}, {data}', () => {
    const fixedDate = new Date(2026, 11, 24); // 24/12/2026
    const resolved = resolveTemplateText(
      'Archivio {data} - Pag. {pagina}/{totale}',
      2,
      5,
      fixedDate,
    );
    expect(resolved).toBe('Archivio 24/12/2026 - Pag. 2/5');
  });

  it('enforces max file-size MB budget via iterative adaptive compression', async () => {
    // High-entropy image whose initial quality=0.95 JPEG exceeds 0.6 MB per page
    const noisyA = createHighResNoisyJpeg(1800, 1350, 95);
    const noisyB = createHighResNoisyJpeg(1800, 1350, 95);
    expect(noisyA.bytes.byteLength).toBeGreaterThan(700_000);

    const photos = [
      makeMockPhotoItem('hi-1', 'noisy-1.jpg', noisyA.width, noisyA.height),
      makeMockPhotoItem('hi-2', 'noisy-2.jpg', noisyB.width, noisyB.height),
    ];
    const sources = new Map([
      ['hi-1', noisyA],
      ['hi-2', noisyB],
    ]);

    // Target strict budget of 0.5 MB (far smaller than initial ~2+ MB raw PDF)
    const targetMb = 0.5;
    const budgetBytes = Math.floor(targetMb * 1024 * 1024);

    const config = {
      ...createDefaultPdfConfig(),
      format: 'a4' as const,
      orientation: 'auto' as const,
      quality: 0.95,
      maxLongEdge: 1800,
      maxSizeBudgetMb: targetMb,
    };

    const result = await generateSmartPdf(photos, config, {
      renderImage: async (photo, opts) => {
        const src = sources.get(photo.id)!;
        const resized = processRgbaPipeline(src.data, src.width, src.height, {
          maxLongEdge: opts.maxLongEdge,
          rotation: photo.rotation,
          cropEnabled: false,
          cropQuad: FULL_FRAME_QUAD,
          filter: 'original',
        });
        const jpgBytes = encodeRgbaToJpeg(
          resized.data,
          resized.width,
          resized.height,
          Math.round(opts.quality * 100),
        );
        return {
          bytes: jpgBytes,
          format: 'jpeg',
          width: resized.width,
          height: resized.height,
        };
      },
    });

    expect(result.budgetMet).toBe(true);
    expect(result.sizeBytes).toBeLessThanOrEqual(budgetBytes);
    expect(result.compressionIterations).toBeGreaterThan(0);

    // Must still be a valid PDF re-readable by pdf-lib
    const parsed = await PDFDocument.load(result.bytes);
    expect(parsed.getPageCount()).toBe(2);
  });

  it('embeds invisible searchable OCR words and supports client-side PDF password encryption', async () => {
    const textSample = createReadableTextPng(600, 800);
    const photo = makeMockPhotoItem('ocr-1', 'documento.png', textSample.width, textSample.height);

    const baseConfig = {
      ...createDefaultPdfConfig(),
      ocr: { enabled: true, language: 'ita' as const },
      encryption: { enabled: false, userPassword: '' },
    };

    const ocrPdf = await generateSmartPdf([photo], baseConfig, {
      renderImage: async () => ({
        bytes: textSample.bytes,
        format: 'png',
        width: textSample.width,
        height: textSample.height,
      }),
      runOcr: async () => ({
        text: 'SMARTPHOTO2PDF FATTURA 4200',
        confidence: 94,
        language: 'ita',
        words: [
          { text: 'SMARTPHOTO2PDF', x: 0.1, y: 0.1, width: 0.4, height: 0.05 },
          { text: 'FATTURA', x: 0.1, y: 0.25, width: 0.25, height: 0.05 },
          { text: '4200', x: 0.4, y: 0.25, width: 0.15, height: 0.05 },
        ],
      }),
    });

    expect(ocrPdf.ocrApplied).toBe(true);
    expect(ocrPdf.encrypted).toBe(false);
    const doc = await PDFDocument.load(ocrPdf.bytes);
    expect(doc.getPageCount()).toBe(1);

    // Verify client-side RC4-128 password encryption produces a genuinely encrypted PDF
    const encryptedConfig = {
      ...baseConfig,
      ocr: { enabled: false, language: 'ita' as const },
      encryption: { enabled: true, userPassword: 'Segreta2026!' },
    };

    const encResult = await generateSmartPdf([photo], encryptedConfig, {
      renderImage: async () => ({
        bytes: textSample.bytes,
        format: 'png',
        width: textSample.width,
        height: textSample.height,
      }),
    });

    expect(encResult.encrypted).toBe(true);
    const latinText = new TextDecoder('latin1').decode(encResult.bytes);
    expect(latinText).toContain('/Encrypt');

    await expect(PDFDocument.load(encResult.bytes)).rejects.toThrow(/encrypted/i);
    const ignored = await PDFDocument.load(encResult.bytes, { ignoreEncryption: true });
    expect(ignored.isEncrypted).toBe(true);
    expect(ignored.getPageCount()).toBe(1);
  });

  it('gracefully still generates a valid PDF when on-demand OCR fails offline', async () => {
    const textSample = createReadableTextPng(500, 700);
    const photo = makeMockPhotoItem('ocr-offline', 'offline.png', textSample.width, textSample.height);

    const cfg = {
      ...createDefaultPdfConfig(),
      ocr: { enabled: true, language: 'ita' as const },
    };

    const result = await generateSmartPdf([photo], cfg, {
      renderImage: async () => ({
        bytes: textSample.bytes,
        format: 'png',
        width: textSample.width,
        height: textSample.height,
      }),
      runOcr: async () => {
        throw new Error('Failed to fetch traineddata offline');
      },
    });

    expect(result.ocrApplied).toBe(false);
    expect(result.ocrWarning).toBeTruthy();
    const doc = await PDFDocument.load(result.bytes);
    expect(doc.getPageCount()).toBe(1);
  });
});
