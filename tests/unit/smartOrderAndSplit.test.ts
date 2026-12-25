import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { computeVisualProfile } from '../../src/lib/documentDetector';
import { buildZipArchive } from '../../src/lib/miniZip';
import {
  buildFixedChunkRanges,
  buildRangesFromCutPoints,
  inspectExistingPdf,
  parseManualRanges,
  splitExistingPdfBytes,
  splitPhotosIntoPdfs,
} from '../../src/lib/pdfSplitter';
import { createDefaultPdfConfig } from '../../src/lib/presets';
import {
  analyzeAndOrderPhotos,
  detectChaptersFromPhotos,
  parseChapterHeadingFromText,
  parsePageNumberFromText,
} from '../../src/lib/smartOrderEngine';
import { FULL_FRAME_QUAD, type PhotoItem, type PhotoVisualProfile } from '../../src/types';
import { createReadableTextPng, createTransparentPng } from '../helpers/syntheticImages';

function makePhoto(
  id: string,
  name: string,
  overrides: Partial<PhotoItem> = {},
): PhotoItem {
  return {
    id,
    name,
    blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
    mimeType: 'image/png',
    originalWidth: 600,
    originalHeight: 800,
    width: 600,
    height: 800,
    sizeBytes: 12_000,
    thumbnailUrl: '',
    workingUrl: null,
    rotation: 0,
    cropEnabled: false,
    cropQuad: { ...FULL_FRAME_QUAD },
    detectedQuad: null,
    detectedConfidence: 0,
    filter: 'original',
    exifDate: null,
    exifTimestampMs: null,
    visualProfile: null,
    ocrResult: null,
    ...overrides,
  };
}

function makeSolidVisualProfile(r: number, g: number, b: number, looksLikeDocument: boolean): PhotoVisualProfile {
  const gridRgb: number[] = [];
  for (let i = 0; i < 16; i++) gridRgb.push(r, g, b);
  return {
    gridRgb,
    meanBrightness: (r + g + b) / 3,
    colorfulness: looksLikeDocument ? 0.03 : 0.45,
    edgeDensity: 0.12,
    paperRatio: looksLikeDocument ? 0.85 : 0.05,
    looksLikeDocument,
  };
}

describe('Smart Auto-Ordering & Chapter Detection Engine', () => {
  it('parses Italian/English page numbers and chapter headings accurately', () => {
    expect(parsePageNumberFromText('Contratto di locazione\nPagina 4')).toBe(4);
    expect(parsePageNumberFromText('Report annuale\n3 / 12')).toBe(3);
    expect(parsePageNumberFromText('Documento tecnico\n- 7 -')).toBe(7);
    expect(parsePageNumberFromText('Data 25/12/2026\nNessun numero')).toBeNull();

    const ch = parseChapterHeadingFromText('Capitolo II — Architettura di Sistema\nTesto...');
    expect(ch?.chapterNumber).toBe(2);
    expect(ch?.title).toContain('Capitolo II');
  });

  it('automatically reorders shuffled document scans by OCR page numbers and detects chapters', async () => {
    const p3 = makePhoto('id-3', 'IMG_A.jpg', {
      ocrResult: { text: 'Capitolo 2: Dettagli\nPagina 3', words: [], confidence: 90, language: 'ita' },
    });
    const p1 = makePhoto('id-1', 'IMG_B.jpg', {
      ocrResult: { text: 'Capitolo 1: Introduzione\nPagina 1', words: [], confidence: 90, language: 'ita' },
    });
    const p2 = makePhoto('id-2', 'IMG_C.jpg', {
      ocrResult: { text: 'Contenuto proseguimento\nPagina 2', words: [], confidence: 90, language: 'ita' },
    });

    const result = await analyzeAndOrderPhotos([p3, p1, p2], { useOcr: false });

    expect(result.strategy).toBe('ocr-page-numbers');
    expect(result.changedOrder).toBe(true);
    expect(result.orderedIds).toEqual(['id-1', 'id-2', 'id-3']);
    expect(result.chapters.length).toBe(2);
    expect(result.chapters[0]!.startPage).toBe(1);
    expect(result.chapters[0]!.endPage).toBe(2);
    expect(result.chapters[1]!.startPage).toBe(3);
    expect(result.chapters[1]!.endPage).toBe(3);
  });

  it('orders naturally by filename numbers and separates chapters on EXIF gap or visual context shift', async () => {
    const docProfile = makeSolidVisualProfile(0.94, 0.94, 0.93, true);
    const photoProfile = makeSolidVisualProfile(0.18, 0.42, 0.25, false);

    // 1) Natural numeric filename order: pag_10, pag_2, pag_1 -> pag_1, pag_2, pag_10
    const natRes = await analyzeAndOrderPhotos([
      makePhoto('f10', 'pag_10.jpg', { visualProfile: docProfile }),
      makePhoto('f2', 'pag_2.jpg', { visualProfile: docProfile }),
      makePhoto('f1', 'pag_1.jpg', { visualProfile: docProfile }),
    ]);
    expect(natRes.orderedIds).toEqual(['f1', 'f2', 'f10']);

    // 2) Chronological EXIF + context shift between document pages and camera photos
    const baseTs = Date.UTC(2026, 11, 25, 9, 0, 0);
    const orderedChrono = await analyzeAndOrderPhotos([
      makePhoto('ph1', 'x.jpg', {
        exifTimestampMs: baseTs + 40 * 60 * 1000,
        exifDate: '25/12/2026 09:40',
        visualProfile: photoProfile,
      }),
      makePhoto('doc2', 'y.jpg', {
        exifTimestampMs: baseTs + 2 * 60 * 1000,
        exifDate: '25/12/2026 09:02',
        visualProfile: docProfile,
      }),
      makePhoto('doc1', 'z.jpg', {
        exifTimestampMs: baseTs,
        exifDate: '25/12/2026 09:00',
        visualProfile: docProfile,
      }),
    ]);

    expect(orderedChrono.strategy).toBe('exif-chronological');
    expect(orderedChrono.orderedIds).toEqual(['doc1', 'doc2', 'ph1']);
    expect(orderedChrono.chapters.length).toBe(2);

    // Also verify computeVisualProfile distinguishes white text doc from colorful PNG
    const textSample = createReadableTextPng(300, 400);
    const vp = computeVisualProfile(textSample.data, textSample.width, textSample.height);
    expect(vp.looksLikeDocument).toBe(true);
    expect(vp.gridRgb.length).toBe(48);

    const directCh = detectChaptersFromPhotos([
      makePhoto('a', 'a.jpg', { visualProfile: docProfile }),
      makePhoto('b', 'b.jpg', { visualProfile: photoProfile }),
    ]);
    expect(directCh.length).toBe(2);
  });
});

describe('PDF Splitter (Auto Chapters & Manual) and Zero-Dep ZIP Packer', () => {
  it('parses manual ranges, scissor cut points, and fixed page chunks cleanly', () => {
    const parsed = parseManualRanges('Intro: 1-2, Corpo: 3-5, Finale: 6', 6);
    expect(parsed.error).toBeNull();
    expect(parsed.segments.map((s) => [s.title, s.startPage, s.endPage])).toEqual([
      ['Intro', 1, 2],
      ['Corpo', 3, 5],
      ['Finale', 6, 6],
    ]);

    const invalid = parseManualRanges('1-9', 6);
    expect(invalid.error).toBeTruthy();

    const cuts = buildRangesFromCutPoints(8, [2, 5]);
    expect(cuts.map((c) => `${c.startPage}-${c.endPage}`)).toEqual(['1-2', '3-5', '6-8']);

    const chunks = buildFixedChunkRanges(7, 3);
    expect(chunks.map((c) => `${c.startPage}-${c.endPage}`)).toEqual(['1-3', '4-6', '7-7']);
  });

  it('inspects and losslessly splits an existing multi-page PDF and packs outputs into a valid ZIP', async () => {
    // Build a 5-page PDF: pages 1-2 portrait A4, pages 3-5 landscape A4 -> format break detected!
    const src = await PDFDocument.create();
    src.addPage([595, 842]);
    src.addPage([595, 842]);
    src.addPage([842, 595]);
    src.addPage([842, 595]);
    src.addPage([842, 595]);
    const srcBytes = await src.save();

    const inspection = await inspectExistingPdf(srcBytes, 'Manuale_Tecnico.pdf');
    expect(inspection.pageCount).toBe(5);
    expect(inspection.suggestedChapters.length).toBe(2);
    expect(inspection.suggestedChapters[0]!.startPage).toBe(1);
    expect(inspection.suggestedChapters[0]!.endPage).toBe(2);
    expect(inspection.suggestedChapters[1]!.startPage).toBe(3);
    expect(inspection.suggestedChapters[1]!.endPage).toBe(5);

    const splitParts = await splitExistingPdfBytes(
      srcBytes,
      inspection.suggestedChapters,
      'Manuale_Tecnico',
    );
    expect(splitParts.length).toBe(2);

    const part1Doc = await PDFDocument.load(splitParts[0]!.bytes);
    const part2Doc = await PDFDocument.load(splitParts[1]!.bytes);
    expect(part1Doc.getPageCount()).toBe(2);
    expect(part2Doc.getPageCount()).toBe(3);

    // Pack into zero-dep PKZIP archive and verify signatures (PK\x03\x04 and EOCD PK\x05\x06)
    const zipBytes = buildZipArchive(
      splitParts.map((p) => ({ name: p.fileName, bytes: p.bytes })),
    );
    expect(zipBytes[0]).toBe(0x50); // 'P'
    expect(zipBytes[1]).toBe(0x4b); // 'K'
    expect(zipBytes[2]).toBe(0x03);
    expect(zipBytes[3]).toBe(0x04);
    const eocdOffset = zipBytes.length - 22;
    expect(zipBytes[eocdOffset]).toBe(0x50);
    expect(zipBytes[eocdOffset + 1]).toBe(0x4b);
    expect(zipBytes[eocdOffset + 2]).toBe(0x05);
    expect(zipBytes[eocdOffset + 3]).toBe(0x06);
  });

  it('splits loaded photos directly into multiple chapter PDFs', async () => {
    const img = createTransparentPng(300, 400);
    const photos = [
      makePhoto('p1', 'c1_1.png'),
      makePhoto('p2', 'c1_2.png'),
      makePhoto('p3', 'c2_1.png'),
    ];
    const chapters = [
      { id: 'c1', title: 'Capitolo 1', startPage: 1, endPage: 2, reason: 'Test' },
      { id: 'c2', title: 'Capitolo 2', startPage: 3, endPage: 3, reason: 'Test' },
    ];

    const parts = await splitPhotosIntoPdfs(photos, chapters, createDefaultPdfConfig(), {
      renderImage: async () => ({
        bytes: img.bytes,
        format: 'png',
        width: img.width,
        height: img.height,
      }),
    });

    expect(parts.length).toBe(2);
    expect((await PDFDocument.load(parts[0]!.bytes)).getPageCount()).toBe(2);
    expect((await PDFDocument.load(parts[1]!.bytes)).getPageCount()).toBe(1);
  });
});
