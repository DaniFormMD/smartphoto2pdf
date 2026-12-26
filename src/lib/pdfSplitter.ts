import type {
  ChapterSegment,
  PdfConfig,
  PhotoItem,
  SplitPartOutput,
} from '../types';
import { analyzePdfBook, type BookAnalysis } from './pdfBookAnalyzer';
import { buildSafePdfFileName, generateSmartPdf, type GeneratePdfDependencies } from './pdfEngine';

export interface ExistingPdfInspection {
  fileName: string;
  pageCount: number;
  sizeBytes: number;
  isEncrypted: boolean;
  pageDimensions: Array<{ width: number; height: number; isLandscape: boolean }>;
  suggestedChapters: ChapterSegment[];
  detectionSummary: string;
  bookAnalysis: BookAnalysis | null;
}

/**
 * Parse manual range syntax such as "1-3, 4-8, 9, 10-12" into validated ChapterSegments.
 */
export function parseManualRanges(
  input: string,
  totalPages: number,
): { segments: ChapterSegment[]; error: string | null } {
  if (totalPages <= 0) {
    return { segments: [], error: 'Nessuna pagina disponibile da dividere.' };
  }

  const tokens = input
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return {
      segments: [],
      error: `Inserisci almeno un intervallo valido (es. 1-${Math.max(1, Math.floor(totalPages / 2))}, ${Math.min(totalPages, Math.floor(totalPages / 2) + 1)}-${totalPages}).`,
    };
  }

  const segments: ChapterSegment[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    // Optional custom label syntax: "Intro: 1-3" or plain "1-3"
    let label = `Parte ${i + 1}`;
    let rangePart = token;
    const colonIdx = token.indexOf(':');
    if (colonIdx > 0) {
      label = token.slice(0, colonIdx).trim() || label;
      rangePart = token.slice(colonIdx + 1).trim();
    }

    const match = rangePart.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) {
      return {
        segments: [],
        error: `Intervallo non valido: "${token}". Usa il formato "1-3, 4-7".`,
      };
    }

    const start = parseInt(match[1]!, 10);
    const end = match[2] ? parseInt(match[2], 10) : start;

    if (start < 1 || end < 1 || start > totalPages || end > totalPages) {
      return {
        segments: [],
        error: `L'intervallo "${rangePart}" supera le ${totalPages} pagine disponibili.`,
      };
    }
    if (start > end) {
      return {
        segments: [],
        error: `Nell'intervallo "${rangePart}" la pagina iniziale supera quella finale.`,
      };
    }

    segments.push({
      id: `manual-${i + 1}`,
      title: label,
      startPage: start,
      endPage: end,
      reason: 'Intervallo manuale',
    });
  }

  return { segments, error: null };
}

/**
 * Convert visual scissor cut points (1-based page numbers AFTER which a cut occurs)
 * into contiguous ChapterSegments.
 */
export function buildRangesFromCutPoints(
  totalPages: number,
  cutAfterPages: readonly number[],
): ChapterSegment[] {
  if (totalPages <= 0) return [];
  const sortedCuts = [...new Set(cutAfterPages)]
    .filter((p) => p >= 1 && p < totalPages)
    .sort((a, b) => a - b);

  const segments: ChapterSegment[] = [];
  let start = 1;

  for (const cut of sortedCuts) {
    segments.push({
      id: `cut-${segments.length + 1}`,
      title: `Parte ${segments.length + 1}`,
      startPage: start,
      endPage: cut,
      reason: 'Taglio manuale con forbici',
    });
    start = cut + 1;
  }

  segments.push({
    id: `cut-${segments.length + 1}`,
    title: `Parte ${segments.length + 1}`,
    startPage: start,
    endPage: totalPages,
    reason: 'Taglio manuale con forbici',
  });

  return segments;
}

/**
 * Divide `totalPages` into fixed-size chunks of `pagesPerPart` pages each.
 */
export function buildFixedChunkRanges(totalPages: number, pagesPerPart: number): ChapterSegment[] {
  if (totalPages <= 0) return [];
  const step = Math.max(1, Math.floor(pagesPerPart));
  const segments: ChapterSegment[] = [];

  for (let start = 1; start <= totalPages; start += step) {
    const end = Math.min(totalPages, start + step - 1);
    segments.push({
      id: `chunk-${segments.length + 1}`,
      title: `Parte ${segments.length + 1}`,
      startPage: start,
      endPage: end,
      reason: `Divisione ogni ${step} pagine`,
    });
  }
  return segments;
}

/**
 * Inspect an existing uploaded `.pdf` file on-device via pdf-lib:
 * - Reads page count and page dimensions/orientations
 * - Extracts native PDF `/Outlines` (bookmarks/TOC chapters) when present
 * - Falls back to detecting page format/orientation transitions as chapter breaks
 */
export async function inspectExistingPdf(
  pdfBytes: Uint8Array,
  fileName: string,
  onProgress?: (done: number, total: number, message: string) => void,
): Promise<ExistingPdfInspection> {
  const { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } =
    await import('pdf-lib');

  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const pages = doc.getPages();
  const pageCount = pages.length;

  const pageDimensions = pages.map((p) => {
    const { width, height } = p.getSize();
    return {
      width: Number(width.toFixed(1)),
      height: Number(height.toFixed(1)),
      isLandscape: width > height * 1.04,
    };
  });

  // Primary path: Deep on-device Book & Context Analysis via pdf.js (reads outlines + full page text + font headings + TF-IDF context shifts)
  let bookAnalysis: BookAnalysis | null = null;
  try {
    bookAnalysis = await analyzePdfBook(pdfBytes, pageDimensions, onProgress);
  } catch {
    bookAnalysis = null;
  }

  if (bookAnalysis && bookAnalysis.chapters.length > 0) {
    return {
      fileName,
      pageCount,
      sizeBytes: pdfBytes.byteLength,
      isEncrypted: doc.isEncrypted,
      pageDimensions,
      suggestedChapters: bookAnalysis.chapters,
      detectionSummary: bookAnalysis.summary,
      bookAnalysis,
    };
  }

  // Fallback path if pdf.js cannot parse a malformed PDF: inspect pdf-lib native /Outlines
  const refToPageNum = new Map<string, number>();
  for (let i = 0; i < pages.length; i++) {
    const ref = pages[i]!.ref;
    if (ref) {
      refToPageNum.set(ref.toString(), i + 1);
    }
  }

  const bookmarkStarts: Array<{ title: string; page: number }> = [];

  try {
    const outlinesVal = doc.catalog.get(PDFName.of('Outlines'));
    const outlinesDict =
      outlinesVal instanceof PDFRef ? doc.context.lookup(outlinesVal) : outlinesVal;

    if (outlinesDict instanceof PDFDict) {
      let itemRef = outlinesDict.get(PDFName.of('First'));
      const visited = new Set<string>();
      let safety = 0;

      while (itemRef && safety < 200) {
        safety++;
        const refKey = itemRef instanceof PDFRef ? itemRef.toString() : `obj-${safety}`;
        if (visited.has(refKey)) break;
        visited.add(refKey);

        const itemObj = itemRef instanceof PDFRef ? doc.context.lookup(itemRef) : itemRef;
        if (!(itemObj instanceof PDFDict)) break;

        const rawTitle = itemObj.get(PDFName.of('Title'));
        let title = '';
        if (rawTitle instanceof PDFString || rawTitle instanceof PDFHexString) {
          title = rawTitle.decodeText().trim();
        }

        let destObj = itemObj.get(PDFName.of('Dest'));
        if (!destObj) {
          const actionVal = itemObj.get(PDFName.of('A'));
          const actionDict =
            actionVal instanceof PDFRef ? doc.context.lookup(actionVal) : actionVal;
          if (actionDict instanceof PDFDict) {
            destObj = actionDict.get(PDFName.of('D'));
          }
        }
        const resolvedDest = destObj instanceof PDFRef ? doc.context.lookup(destObj) : destObj;

        let targetPage: number | null = null;
        if (resolvedDest instanceof PDFArray && resolvedDest.size() > 0) {
          const firstElem = resolvedDest.get(0);
          if (firstElem instanceof PDFRef) {
            targetPage = refToPageNum.get(firstElem.toString()) ?? null;
          }
        }

        if (title && targetPage !== null && targetPage >= 1 && targetPage <= pageCount) {
          bookmarkStarts.push({ title: title.slice(0, 64), page: targetPage });
        }

        itemRef = itemObj.get(PDFName.of('Next'));
      }
    }
  } catch {
    // Ignore malformed outlines gracefully
  }

  let suggestedChapters: ChapterSegment[] = [];
  let detectionSummary = '';

  if (bookmarkStarts.length >= 2) {
    bookmarkStarts.sort((a, b) => a.page - b.page);
    const deduped: Array<{ title: string; page: number }> = [];
    for (const bm of bookmarkStarts) {
      if (deduped.length === 0 || deduped[deduped.length - 1]!.page !== bm.page) {
        deduped.push(bm);
      }
    }
    if (deduped[0]!.page > 1) {
      deduped.unshift({ title: 'Introduzione', page: 1 });
    }
    suggestedChapters = deduped.map((bm, idx) => {
      const nextPage = deduped[idx + 1]?.page ?? pageCount + 1;
      return {
        id: `outline-${idx + 1}`,
        title: bm.title,
        startPage: bm.page,
        endPage: Math.max(bm.page, nextPage - 1),
        reason: 'Segnalibro / Indice PDF nativo',
      };
    });
    detectionSummary = `Rilevati ${suggestedChapters.length} capitoli dai segnalibri del PDF.`;
  } else {
    suggestedChapters = [
      {
        id: 'single-1',
        title: 'Documento completo',
        startPage: 1,
        endPage: Math.max(1, pageCount),
        reason: 'Usa la chat o il taglio manuale per scegliere capitoli e intervalli',
      },
    ];
    detectionSummary = `PDF di ${pageCount} pagine pronto per taglio via chat o manuale.`;
  }

  return {
    fileName,
    pageCount,
    sizeBytes: pdfBytes.byteLength,
    isEncrypted: doc.isEncrypted,
    pageDimensions,
    suggestedChapters,
    detectionSummary,
    bookAnalysis: null,
  };
}

function buildPartFileName(baseTitle: string, partIndex: number, chapterTitle: string): string {
  const cleanBase = buildSafePdfFileName(baseTitle).replace(/\.pdf$/i, '');
  const cleanChap = buildSafePdfFileName(chapterTitle).replace(/\.pdf$/i, '');
  const prefix = String(partIndex + 1).padStart(2, '0');
  return `${cleanBase}_${prefix}_${cleanChap}.pdf`.slice(0, 92);
}

/**
 * Losslessly split an existing `.pdf` byte buffer into multiple valid PDFs using pdf-lib `copyPages`.
 */
export async function splitExistingPdfBytes(
  pdfBytes: Uint8Array,
  segments: readonly ChapterSegment[],
  baseTitle: string,
  onProgress?: (current: number, total: number) => void,
): Promise<SplitPartOutput[]> {
  if (segments.length === 0) {
    throw new Error('Definisci almeno una parte o capitolo per tagliare il PDF.');
  }

  const { PDFDocument } = await import('pdf-lib');
  const srcDoc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true });
  const totalPages = srcDoc.getPageCount();
  const outputs: SplitPartOutput[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    onProgress?.(i + 1, segments.length);

    const indices: number[] = [];
    let start = Math.max(1, Math.min(totalPages, seg.startPage));
    let end = Math.max(start, Math.min(totalPages, seg.endPage));

    if (seg.pageNumbers && seg.pageNumbers.length > 0) {
      const uniqueValid = [...new Set(seg.pageNumbers)]
        .filter((p) => p >= 1 && p <= totalPages)
        .sort((a, b) => a - b);
      for (const p of uniqueValid) indices.push(p - 1);
      if (uniqueValid.length > 0) {
        start = uniqueValid[0]!;
        end = uniqueValid[uniqueValid.length - 1]!;
      }
    } else {
      for (let p = start; p <= end; p++) {
        indices.push(p - 1);
      }
    }
    if (indices.length === 0) continue;

    const partDoc = await PDFDocument.create();
    partDoc.setTitle(`${baseTitle} — ${seg.title}`);
    partDoc.setCreator('PDF MST');
    partDoc.setProducer('PDF MST (On-Device pdf-lib)');

    const copiedPages = await partDoc.copyPages(srcDoc, indices);
    for (const page of copiedPages) {
      partDoc.addPage(page);
    }

    const bytes = await partDoc.save({ useObjectStreams: indices.length < 60 });
    outputs.push({
      id: seg.id,
      title: seg.title,
      fileName: buildPartFileName(baseTitle, i, seg.title),
      startPage: start,
      endPage: end,
      pageCount: indices.length,
      bytes,
      sizeBytes: bytes.byteLength,
    });
  }

  return outputs;
}

/**
 * Split currently loaded photos directly into multiple chapter/section PDFs.
 */
export async function splitPhotosIntoPdfs(
  photos: readonly PhotoItem[],
  segments: readonly ChapterSegment[],
  config: PdfConfig,
  deps: GeneratePdfDependencies = {},
): Promise<SplitPartOutput[]> {
  if (photos.length === 0) {
    throw new Error('Aggiungi almeno una foto per generare capitoli PDF.');
  }
  if (segments.length === 0) {
    throw new Error('Definisci almeno un capitolo o intervallo.');
  }

  const outputs: SplitPartOutput[] = [];
  const baseTitle = config.metadata.title.trim() || 'PDF_MST';

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    let slice: PhotoItem[];
    let startPageNum: number;
    let endPageNum: number;

    if (seg.pageNumbers && seg.pageNumbers.length > 0) {
      const validPages = [...new Set(seg.pageNumbers)]
        .filter((p) => p >= 1 && p <= photos.length)
        .sort((a, b) => a - b);
      slice = validPages.map((p) => photos[p - 1]!).filter(Boolean);
      startPageNum = validPages[0] ?? 1;
      endPageNum = validPages[validPages.length - 1] ?? startPageNum;
    } else {
      const startIdx = Math.max(0, Math.min(photos.length - 1, seg.startPage - 1));
      const endIdx = Math.max(startIdx, Math.min(photos.length - 1, seg.endPage - 1));
      slice = photos.slice(startIdx, endIdx + 1);
      startPageNum = startIdx + 1;
      endPageNum = endIdx + 1;
    }
    if (slice.length === 0) continue;

    const partConfig: PdfConfig = {
      ...config,
      metadata: {
        ...config.metadata,
        title: `${baseTitle} — ${seg.title}`,
      },
    };

    const generated = await generateSmartPdf(slice, partConfig, {
      ...deps,
      onProgress: (prog) => {
        deps.onProgress?.({
          ...prog,
          message: `Capitolo ${i + 1}/${segments.length} (${seg.title}): ${prog.message}`,
          percent: Math.round(((i + prog.percent / 100) / segments.length) * 100),
        });
      },
    });

    outputs.push({
      id: seg.id,
      title: seg.title,
      fileName: buildPartFileName(baseTitle, i, seg.title),
      startPage: startPageNum,
      endPage: endPageNum,
      pageCount: generated.pageCount,
      bytes: generated.bytes,
      sizeBytes: generated.sizeBytes,
    });
  }

  return outputs;
}
