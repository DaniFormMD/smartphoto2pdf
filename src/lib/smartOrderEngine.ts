import type {
  ChapterSegment,
  OcrLanguage,
  OcrPageResult,
  PhotoItem,
  PhotoVisualProfile,
  SmartOrderResult,
} from '../types';
import { renderPhotoForExport } from './imagePipeline';
import { runOcrOnImage, terminateOcrWorker } from './ocrEngine';

const ROMAN_MAP: Record<string, number> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
  VIII: 8,
  IX: 9,
  X: 10,
  XI: 11,
  XII: 12,
  XIII: 13,
  XIV: 14,
  XV: 15,
  XVI: 16,
  XVII: 17,
  XVIII: 18,
  XIX: 19,
  XX: 20,
};

/**
 * Parse a printed page number from OCR text (supports Italian & English patterns:
 * "Pagina 3", "Pag. 3", "Page 3 of 12", "3 / 12", "- 3 -", or isolated top/bottom line digits).
 */
export function parsePageNumberFromText(text: string): number | null {
  if (!text || !text.trim()) return null;

  const normalized = text.replace(/\r/g, '\n');

  // 1) Explicit Italian/English page keywords
  const explicitPatterns: RegExp[] = [
    /\b(?:pagina|pag\.?|page|pg\.?|p\.)\s*[:#-]?\s*(\d{1,4})\b/i,
    /\b(\d{1,4})\s*(?:\/|di|of)\s*(\d{1,4})\b/i,
    /[-—–]\s*(\d{1,4})\s*[-—–]/,
  ];

  for (const re of explicitPatterns) {
    const match = normalized.match(re);
    if (match?.[1]) {
      const n = parseInt(match[1], 10);
      if (n >= 1 && n <= 9999) {
        // For "N / M" verify N <= M so dates like "25/12" aren't misread as page 25 of 12
        if (match[2]) {
          const total = parseInt(match[2], 10);
          if (n > total || total > 9999) continue;
        }
        return n;
      }
    }
  }

  // 2) Isolated standalone page number in first 2 or last 2 non-empty lines
  const lines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return null;

  const boundaryLines = [
    lines[0],
    lines[1],
    lines[lines.length - 1],
    lines[lines.length - 2],
  ].filter((l): l is string => Boolean(l));

  for (const line of boundaryLines) {
    const m = line.match(/^(?:[-—•|[\]()\s]*)(\d{1,3})(?:[-—•|[\]()\s]*)$/);
    if (m?.[1]) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= 999) return n;
    }
  }

  return null;
}

export interface DetectedChapterHeading {
  chapterNumber: number | null;
  title: string;
}

/**
 * Detect a chapter, section, or cover heading from OCR text.
 */
export function parseChapterHeadingFromText(text: string): DetectedChapterHeading | null {
  if (!text || !text.trim()) return null;

  const lines = text
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8); // Chapter headings live near the top of the page

  for (const line of lines) {
    const numbered = line.match(
      /^(?:capitolo|cap\.?|chapter|ch\.?|sezione|sez\.?|section|parte|part|modulo|allegato|unita|unità)\s+(\d{1,3}|[IVX]{1,4})\b(?:[\s:—–-]+(.*))?$/i,
    );
    if (numbered) {
      const rawToken = numbered[1]!.toUpperCase();
      const num = /^\d+$/.test(rawToken) ? parseInt(rawToken, 10) : (ROMAN_MAP[rawToken] ?? null);
      const subtitle = numbered[2]?.trim();
      const cleanLine = subtitle ? `${line.slice(0, 48).trim()}` : line.slice(0, 42).trim();
      return {
        chapterNumber: num,
        title: cleanLine,
      };
    }

    const special = line.match(
      /^(copertina|indice|sommario|introduzione|premessa|prefazione|conclusione|conclusioni|appendice|bibliografia|summary|introduction|appendix)\b/i,
    );
    if (special) {
      return {
        chapterNumber: special[1]!.toLowerCase() === 'copertina' ? 0 : null,
        title: line.slice(0, 42).trim(),
      };
    }
  }

  return null;
}

/**
 * Extract numeric sequence hints from filenames (handles natural numbers like
 * "pag_2.jpg" vs "pag_10.jpg", "cap1_pag3.png", "IMG_0042.jpg", timestamps, etc.).
 */
export function parseFilenameSequence(fileName: string): {
  stemPrefix: string;
  explicitPage: number | null;
  explicitChapter: number | null;
  numbers: number[];
  extractedTimestampMs: number | null;
} {
  const noExt = fileName.replace(/\.[^.]+$/, '');

  const chapterMatch = noExt.match(/(?:cap|capitolo|ch|chapter|sez|parte)[_\-\s]*(\d{1,3})/i);
  const pageMatch = noExt.match(/(?:pag|pagina|page|pg|p)[_\-\s]*(\d{1,4})/i);

  // Extract YYYYMMDD_HHMMSS or YYYY-MM-DD HH.MM.SS camera/WhatsApp timestamps if present
  let extractedTimestampMs: number | null = null;
  const tsMatch = noExt.match(
    /(20\d{2})[-_]?([01]\d)[-_]?([0-3]\d)[\s_T-]*(?:at[\s_-]*)?([0-2]\d)[._-]?([0-5]\d)[._-]?([0-5]\d)?/i,
  );
  if (tsMatch) {
    const dt = new Date(
      Number(tsMatch[1]),
      Number(tsMatch[2]) - 1,
      Number(tsMatch[3]),
      Number(tsMatch[4]),
      Number(tsMatch[5]),
      Number(tsMatch[6] ?? 0),
    );
    if (!Number.isNaN(dt.getTime())) {
      extractedTimestampMs = dt.getTime();
    }
  }

  const numbers = Array.from(noExt.matchAll(/\d+/g), (m) => parseInt(m[0], 10));
  const stemPrefix = noExt
    .replace(/\d+/g, '')
    .replace(/[_\-\s()]+/g, ' ')
    .trim()
    .toLowerCase();

  return {
    stemPrefix,
    explicitPage: pageMatch?.[1] ? parseInt(pageMatch[1], 10) : null,
    explicitChapter: chapterMatch?.[1] ? parseInt(chapterMatch[1], 10) : null,
    numbers,
    extractedTimestampMs,
  };
}

/**
 * Natural alphanumeric filename comparator ("pag_2" < "pag_10").
 */
export function compareNaturalNames(a: string, b: string): number {
  return a.localeCompare(b, 'it', { numeric: true, sensitivity: 'base' });
}

/**
 * Perceptual distance [0..1] between two compact visual profiles.
 */
export function computeVisualDistance(
  a: PhotoVisualProfile | null | undefined,
  b: PhotoVisualProfile | null | undefined,
): number {
  if (!a || !b || a.gridRgb.length === 0 || b.gridRgb.length === 0) return 0.25;

  const len = Math.min(a.gridRgb.length, b.gridRgb.length);
  let l1 = 0;
  for (let i = 0; i < len; i++) {
    l1 += Math.abs(a.gridRgb[i]! - b.gridRgb[i]!);
  }
  const gridDist = l1 / len;
  const brightDist = Math.abs(a.meanBrightness - b.meanBrightness);
  const colorDist = Math.abs(a.colorfulness - b.colorfulness);
  const modeShift = a.looksLikeDocument !== b.looksLikeDocument ? 0.35 : 0;

  return Math.min(1, gridDist * 0.65 + brightDist * 0.2 + colorDist * 0.25 + modeShift);
}

/**
 * Automatically segment an ordered sequence of photos into contextual chapters
 * using:
 * 1) Explicit chapter headings detected by OCR / filename
 * 2) Document page-number resets (e.g. page 4 -> page 1 of a new document)
 * 3) Document <-> Photo context flips or major visual scene transitions
 * 4) Large EXIF capture timestamp gaps (>= 20 minutes)
 */
export function detectChaptersFromPhotos(
  photos: readonly PhotoItem[],
  overrides?: {
    pageNumbers?: Record<string, number | null>;
    chapterTitles?: Record<string, string | null>;
  },
): ChapterSegment[] {
  if (photos.length === 0) return [];
  if (photos.length === 1) {
    const firstTitle =
      overrides?.chapterTitles?.[photos[0]!.id] ?? photos[0]!.detectedChapterTitle ?? 'Capitolo 1';
    return [
      {
        id: 'chapter-1',
        title: firstTitle,
        startPage: 1,
        endPage: 1,
        reason: 'Documento singolo',
      },
    ];
  }

  const TIME_GAP_MS = 20 * 60 * 1000; // 20 minutes
  const VISUAL_BREAK_THRESHOLD = 0.36;

  interface Boundary {
    startIdx: number; // 0-based
    title: string;
    reason: string;
  }

  const getTitle = (p: PhotoItem): string | null =>
    overrides?.chapterTitles?.[p.id] ?? p.detectedChapterTitle ?? null;

  const getPageNum = (p: PhotoItem): number | null =>
    overrides?.pageNumbers?.[p.id] ?? p.detectedPageNumber ?? null;

  const firstExplicitTitle = getTitle(photos[0]!);
  const boundaries: Boundary[] = [
    {
      startIdx: 0,
      title:
        firstExplicitTitle ??
        (photos[0]!.visualProfile?.looksLikeDocument ? 'Sezione 1 · Documento' : 'Sezione 1'),
      reason: firstExplicitTitle ? 'Intestazione rilevata' : 'Inizio documento',
    },
  ];

  for (let i = 1; i < photos.length; i++) {
    const prev = photos[i - 1]!;
    const curr = photos[i]!;

    const currHeading = getTitle(curr);
    const prevHeading = getTitle(prev);
    const currPage = getPageNum(curr);
    const prevPage = getPageNum(prev);

    // 1) Explicit new chapter heading
    if (currHeading && currHeading !== prevHeading) {
      boundaries.push({
        startIdx: i,
        title: currHeading,
        reason: 'Titolo capitolo/sezione rilevato',
      });
      continue;
    }

    // 2) Printed page numbering restarts back to 1 (new multi-page document)
    if (prevPage !== null && currPage !== null && prevPage >= 2 && currPage === 1) {
      const n = boundaries.length + 1;
      boundaries.push({
        startIdx: i,
        title: `Documento ${n}`,
        reason: `Numerazione ripartita da pagina 1`,
      });
      continue;
    }

    // 3) Significant EXIF capture time gap (>= 20 min)
    if (
      prev.exifTimestampMs !== null &&
      curr.exifTimestampMs !== null &&
      Math.abs(curr.exifTimestampMs - prev.exifTimestampMs) >= TIME_GAP_MS
    ) {
      const n = boundaries.length + 1;
      const dateLabel = curr.exifDate ? ` · ${curr.exifDate}` : '';
      boundaries.push({
        startIdx: i,
        title: `Sessione ${n}${dateLabel}`,
        reason: 'Cambio sessione temporale EXIF (>20 min)',
      });
      continue;
    }

    // 4) Major visual / context shift (e.g. document scans -> camera photos or different scene)
    const dist = computeVisualDistance(prev.visualProfile, curr.visualProfile);
    const docModeChanged =
      prev.visualProfile &&
      curr.visualProfile &&
      prev.visualProfile.looksLikeDocument !== curr.visualProfile.looksLikeDocument;

    if (docModeChanged || dist >= VISUAL_BREAK_THRESHOLD) {
      const n = boundaries.length + 1;
      const kind = curr.visualProfile?.looksLikeDocument ? 'Documenti' : 'Foto';
      boundaries.push({
        startIdx: i,
        title: `Sezione ${n} · ${kind}`,
        reason: docModeChanged
          ? 'Cambio contesto (Documento / Foto)'
          : 'Cambio contesto visivo/scena',
      });
    }
  }

  return boundaries.map((b, idx) => {
    const nextStart = boundaries[idx + 1]?.startIdx ?? photos.length;
    return {
      id: `chapter-${idx + 1}`,
      title: b.title,
      startPage: b.startIdx + 1,
      endPage: nextStart,
      reason: b.reason,
    };
  });
}

export interface AnalyzeOrderOptions {
  /** When true, runs fast local OCR to read printed page numbers and chapter titles */
  useOcr?: boolean;
  ocrLanguage?: OcrLanguage;
  onProgress?: (current: number, total: number, message: string) => void;
  /** Optional OCR override for deterministic unit testing */
  runOcr?: (
    bytes: Uint8Array,
    mimeType: string,
    width: number,
    height: number,
    lang: OcrLanguage,
  ) => Promise<OcrPageResult>;
}

/**
 * Intelligent 100% On-Device Auto-Ordering Engine:
 * Analyzes every photo (OCR page numbers & chapter headings, EXIF timestamps,
 * natural filename sequences, and visual context profiles) to automatically
 * arrange pages in their intended reading order and detect chapter boundaries.
 */
export async function analyzeAndOrderPhotos(
  photos: readonly PhotoItem[],
  options: AnalyzeOrderOptions = {},
): Promise<SmartOrderResult> {
  if (photos.length <= 1) {
    const chapters = detectChaptersFromPhotos(photos);
    return {
      orderedIds: photos.map((p) => p.id),
      chapters,
      strategy: 'natural-filename',
      summary: 'Serve almeno 2 foto per il riordino automatico.',
      detectedPageNumbers: {},
      detectedChapterTitles: {},
      changedOrder: false,
    };
  }

  const useOcr = Boolean(options.useOcr);
  const ocrLang = options.ocrLanguage ?? 'ita+eng';
  const ocrFn = options.runOcr ?? runOcrOnImage;

  const detectedPageNumbers: Record<string, number | null> = {};
  const detectedChapterTitles: Record<string, string | null> = {};
  const detectedChapterNumbers: Record<string, number | null> = {};
  const ocrTexts = new Map<string, string>();

  // Step 1: Collect signals for every photo (cached OCR + optional fresh OCR + filename metadata)
  try {
    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i]!;
      options.onProgress?.(
        i + 1,
        photos.length,
        useOcr
          ? `Lettura intelligente pagina ${i + 1}/${photos.length} (OCR + contesto)...`
          : `Analisi metadati e contesto ${i + 1}/${photos.length}...`,
      );

      let text = photo.ocrResult?.text ?? '';

      if (useOcr && !text.trim()) {
        try {
          const rendered = await renderPhotoForExport(photo, {
            maxLongEdge: 1100,
            quality: 0.78,
            backgroundColor: '#FFFFFF',
          });
          const res = await Promise.race([
            ocrFn(
              rendered.bytes,
              rendered.format === 'png' ? 'image/png' : 'image/jpeg',
              rendered.width,
              rendered.height,
              ocrLang,
            ),
            new Promise<never>((_, reject) => {
              setTimeout(() => reject(new Error('OCR timeout')), 20_000);
            }),
          ]);
          text = res.text;
        } catch {
          // Continue gracefully with EXIF/filename/visual signals if OCR cannot run offline
        }
      }

      if (text) ocrTexts.set(photo.id, text);

      const fname = parseFilenameSequence(photo.name);
      const ocrPage = parsePageNumberFromText(text);
      const ocrChapter = parseChapterHeadingFromText(text);

      detectedPageNumbers[photo.id] = ocrPage ?? fname.explicitPage ?? null;
      detectedChapterTitles[photo.id] = ocrChapter?.title ?? null;
      detectedChapterNumbers[photo.id] = ocrChapter?.chapterNumber ?? fname.explicitChapter ?? null;
    }
  } finally {
    if (useOcr) {
      await terminateOcrWorker();
    }
  }

  // Evaluate signal coverage across the batch
  const numberedCount = photos.filter((p) => detectedPageNumbers[p.id] !== null).length;

  const effectiveTimestamp = (p: PhotoItem): number | null => {
    if (p.exifTimestampMs !== null) return p.exifTimestampMs;
    return parseFilenameSequence(p.name).extractedTimestampMs;
  };

  const uniqueTimestamps = new Set(
    photos.map((p) => effectiveTimestamp(p)).filter((t): t is number => t !== null),
  );

  const hasNumericFilenames =
    photos.filter((p) => parseFilenameSequence(p.name).numbers.length > 0).length >=
    Math.ceil(photos.length * 0.6);

  let ordered: PhotoItem[];
  let strategy: SmartOrderResult['strategy'];
  let summary: string;

  // Priority 1: Explicit printed / filename page numbers (strongest document reading order)
  if (numberedCount >= 2) {
    strategy = 'ocr-page-numbers';

    const withNumbers: PhotoItem[] = [];
    const withoutNumbers: PhotoItem[] = [];
    for (const p of photos) {
      if (detectedPageNumbers[p.id] !== null || detectedChapterNumbers[p.id] === 0) {
        withNumbers.push(p);
      } else {
        withoutNumbers.push(p);
      }
    }

    withNumbers.sort((a, b) => {
      const chapA = detectedChapterNumbers[a.id] ?? null;
      const chapB = detectedChapterNumbers[b.id] ?? null;
      // Cover page (chapter 0) always leads
      if (chapA === 0 && chapB !== 0) return -1;
      if (chapB === 0 && chapA !== 0) return 1;

      if (chapA !== null && chapB !== null && chapA !== chapB) {
        return chapA - chapB;
      }

      const pA = detectedPageNumbers[a.id] ?? Number.MAX_SAFE_INTEGER;
      const pB = detectedPageNumbers[b.id] ?? Number.MAX_SAFE_INTEGER;
      if (pA !== pB) return pA - pB;

      const tA = effectiveTimestamp(a);
      const tB = effectiveTimestamp(b);
      if (tA !== null && tB !== null && tA !== tB) return tA - tB;
      return compareNaturalNames(a.name, b.name);
    });

    // Anchor any unnumbered pages right next to their nearest chronological/visually similar numbered page
    ordered = [...withNumbers];
    for (const orphan of withoutNumbers) {
      const orphanTs = effectiveTimestamp(orphan);
      let insertAt = ordered.length;
      let bestScore = Infinity;

      for (let i = 0; i < ordered.length; i++) {
        const candidate = ordered[i]!;
        const candTs = effectiveTimestamp(candidate);
        const vis = computeVisualDistance(orphan.visualProfile, candidate.visualProfile);
        const timePenalty =
          orphanTs !== null && candTs !== null
            ? Math.min(1, Math.abs(orphanTs - candTs) / (30 * 60 * 1000))
            : 0.4;
        const score = vis * 0.65 + timePenalty * 0.35;
        if (score < bestScore) {
          bestScore = score;
          insertAt = orphanTs !== null && candTs !== null && orphanTs < candTs ? i : i + 1;
        }
      }
      ordered.splice(insertAt, 0, orphan);
    }

    summary = `Riordinate ${photos.length} pagine: rilevati numeri di pagina su ${numberedCount} foto.`;
  } else if (uniqueTimestamps.size >= Math.ceil(photos.length * 0.6) && uniqueTimestamps.size >= 2) {
    // Priority 2: Chronological EXIF / capture timestamps
    strategy = 'exif-chronological';
    ordered = [...photos].sort((a, b) => {
      const tA = effectiveTimestamp(a);
      const tB = effectiveTimestamp(b);
      if (tA !== null && tB !== null && tA !== tB) return tA - tB;
      if (tA !== null && tB === null) return -1;
      if (tA === null && tB !== null) return 1;
      return compareNaturalNames(a.name, b.name);
    });
    summary = `Riordinate ${photos.length} foto in ordine cronologico di scatto (EXIF / data).`;
  } else if (hasNumericFilenames) {
    // Priority 3: Natural numeric filename collation (e.g. pag_1, pag_2, ..., pag_10)
    strategy = 'natural-filename';
    ordered = [...photos].sort((a, b) => {
      const fa = parseFilenameSequence(a.name);
      const fb = parseFilenameSequence(b.name);
      if (
        fa.explicitChapter !== null &&
        fb.explicitChapter !== null &&
        fa.explicitChapter !== fb.explicitChapter
      ) {
        return fa.explicitChapter - fb.explicitChapter;
      }
      return compareNaturalNames(a.name, b.name);
    });
    summary = `Riordinate ${photos.length} foto tramite sequenza numerica naturale dei nomi file.`;
  } else {
    // Priority 4: Visual context continuity chain (clusters documents and visually similar scenes)
    strategy = 'visual-context';
    const remaining = [...photos];
    // Start with the brightest / most cover-like document if present
    remaining.sort((a, b) => {
      const docA = a.visualProfile?.looksLikeDocument ? 0 : 1;
      const docB = b.visualProfile?.looksLikeDocument ? 0 : 1;
      if (docA !== docB) return docA - docB;
      return (b.visualProfile?.paperRatio ?? 0) - (a.visualProfile?.paperRatio ?? 0);
    });

    ordered = [remaining.shift()!];
    while (remaining.length > 0) {
      const last = ordered[ordered.length - 1]!;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < remaining.length; i++) {
        const d = computeVisualDistance(last.visualProfile, remaining[i]!.visualProfile);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      ordered.push(remaining.splice(bestIdx, 1)[0]!);
    }
    summary = `Riordinate ${photos.length} foto per continuità visiva e raggruppamento contesto.`;
  }

  const chapters = detectChaptersFromPhotos(ordered, {
    pageNumbers: detectedPageNumbers,
    chapterTitles: detectedChapterTitles,
  });

  if (chapters.length > 1) {
    summary += ` Rilevati ${chapters.length} capitoli/contesti distinti.`;
  }

  const orderedIds = ordered.map((p) => p.id);
  const changedOrder = orderedIds.some((id, idx) => id !== photos[idx]?.id);

  return {
    orderedIds,
    chapters,
    strategy,
    summary,
    detectedPageNumbers,
    detectedChapterTitles,
    changedOrder,
  };
}
