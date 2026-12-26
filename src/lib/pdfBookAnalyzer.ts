import type { ChapterSegment } from '../types';
import { yieldToMainThread } from './memoryGuard';

export interface ExtractedLine {
  text: string;
  fontSize: number;
  /** Normalized vertical coordinate from top of page (0 = top, 1 = bottom) */
  yNorm: number;
}

export interface PageTextRecord {
  pageNumber: number;
  text: string;
  lines: ExtractedLine[];
  topHeading: string | null;
  keywords: string[];
  wordCount: number;
}

export interface BookAnalysis {
  pageCount: number;
  hasDigitalText: boolean;
  totalWords: number;
  chapters: ChapterSegment[];
  detectionMethod: 'outlines' | 'headings' | 'toc' | 'context' | 'structure' | 'single';
  summary: string;
  pages: PageTextRecord[];
}

interface RawOutlineAnchor {
  title: string;
  page: number;
}

const STOPWORDS = new Set([
  // Italian
  'il', 'lo', 'la', 'i', 'gli', 'le', 'un', 'uno', 'una', 'del', 'dello', 'della', 'dei', 'degli',
  'delle', 'al', 'allo', 'alla', 'ai', 'agli', 'alle', 'dal', 'dallo', 'dalla', 'dai', 'dagli',
  'dalle', 'nel', 'nello', 'nella', 'nei', 'negli', 'nelle', 'sul', 'sullo', 'sulla', 'sui',
  'sugli', 'sulle', 'di', 'a', 'da', 'in', 'con', 'su', 'per', 'tra', 'fra', 'che', 'cui', 'non',
  'piu', 'come', 'anche', 'sono', 'essere', 'stato', 'stata', 'stati', 'state', 'questo', 'questa',
  'questi', 'queste', 'quello', 'quella', 'quelli', 'quelle', 'tutto', 'tutta', 'tutti', 'tutte',
  'molto', 'molta', 'molti', 'molte', 'solo', 'soltanto', 'ogni', 'dopo', 'prima', 'quando',
  'dove', 'mentre', 'perche', 'quindi', 'pero', 'oppure', 'senza', 'verso', 'sotto', 'sopra',
  'pagina', 'pagine', 'pag', 'vedi', 'figura', 'tabella', 'esempio', 'parte', 'sezione', 'capitolo',
  // English
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were', 'have', 'has', 'had',
  'not', 'but', 'you', 'your', 'our', 'can', 'will', 'all', 'one', 'two', 'into', 'out', 'about',
  'than', 'then', 'when', 'where', 'which', 'their', 'there', 'these', 'those', 'also', 'more',
  'page', 'pages', 'chapter', 'section', 'figure', 'table',
]);

const WORD_ORDINALS: Record<string, number> = {
  primo: 1, prima: 1, uno: 1, first: 1, one: 1,
  secondo: 2, seconda: 2, due: 2, second: 2, two: 2,
  terzo: 3, terza: 3, tre: 3, third: 3, three: 3,
  quarto: 4, quarta: 4, quattro: 4, fourth: 4, four: 4,
  quinto: 5, quinta: 5, cinque: 5, fifth: 5, five: 5,
  sesto: 6, sesta: 6, sei: 6, sixth: 6, six: 6,
  settimo: 7, settima: 7, sette: 7, seventh: 7, seven: 7,
  ottavo: 8, ottava: 8, otto: 8, eighth: 8, eight: 8,
  nono: 9, nona: 9, nove: 9, ninth: 9, nine: 9,
  decimo: 10, decima: 10, dieci: 10, tenth: 10, ten: 10,
  undicesimo: 11, undici: 11, eleventh: 11,
  dodicesimo: 12, dodici: 12, twelfth: 12,
  tredicesimo: 13, quattordicesimo: 14, quindicesimo: 15,
  sedicesimo: 16, diciassettesimo: 17, diciottesimo: 18, diciannovesimo: 19, ventesimo: 20,
};

export function normalizeSearchText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function romanToInt(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  if (!/^[IVXLCDM]{1,7}$/.test(s)) return null;
  const vals: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const curr = vals[s[i]!]!;
    const next = i + 1 < s.length ? vals[s[i + 1]!]! : 0;
    total += curr < next ? -curr : curr;
  }
  return total >= 1 && total <= 100 ? total : null;
}

export function parseNumberToken(token: string): number | null {
  const trimmed = token.trim();
  if (/^\d{1,3}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n >= 1 && n <= 300 ? n : null;
  }
  const lower = normalizeSearchText(trimmed);
  if (lower in WORD_ORDINALS) {
    return WORD_ORDINALS[lower]!;
  }
  return romanToInt(trimmed);
}

/**
 * Extract an explicit chapter/part/section number from a heading or bookmark title.
 */
export function parseChapterNumberFromText(title: string): number | null {
  const clean = title.trim();
  const explicit = clean.match(
    /(?:capitolo|cap\.?|chapter|ch\.?|parte|part|sezione|section|sez\.?|modulo|module|unit[àa]|unit|lezione|lesson)\s+([0-9]{1,3}|[ivxlcdm]{1,6}|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|sesta|settimo|settima|ottavo|ottava|nono|nona|decimo|decima|undicesimo|dodicesimo|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/i,
  );
  if (explicit?.[1]) {
    return parseNumberToken(explicit[1]);
  }
  const leading = clean.match(/^(\d{1,2})\s*[.):\-–—]\s+\S/);
  if (leading?.[1]) {
    return parseInt(leading[1], 10);
  }
  const leadingRoman = clean.match(/^([IVXL]{1,5})\s*[.):\-–—]\s+\S/);
  if (leadingRoman?.[1]) {
    return romanToInt(leadingRoman[1]);
  }
  return null;
}

export function tokenizeContentWords(text: string): string[] {
  const norm = normalizeSearchText(text);
  if (!norm) return [];
  return norm.split(' ').filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOPWORDS.has(w));
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function buildTfIdfVectors(pages: readonly PageTextRecord[]): {
  vectors: Array<Map<string, number>>;
  idf: Map<string, number>;
} {
  const n = Math.max(1, pages.length);
  const docFreq = new Map<string, number>();
  const pageTfs: Array<Map<string, number>> = [];

  for (const page of pages) {
    const words = tokenizeContentWords(page.text);
    const tf = new Map<string, number>();
    const seen = new Set<string>();
    for (const w of words) {
      tf.set(w, (tf.get(w) ?? 0) + 1);
      if (!seen.has(w)) {
        seen.add(w);
        docFreq.set(w, (docFreq.get(w) ?? 0) + 1);
      }
    }
    pageTfs.push(tf);
  }

  const idf = new Map<string, number>();
  for (const [term, df] of docFreq) {
    idf.set(term, Math.log((n + 1) / (df + 1)) + 1);
  }

  const vectors = pageTfs.map((tf) => {
    const vec = new Map<string, number>();
    for (const [term, count] of tf) {
      vec.set(term, count * (idf.get(term) ?? 1));
    }
    return vec;
  });

  return { vectors, idf };
}

function mergeVectors(
  vectors: ReadonlyArray<Map<string, number>>,
  startIdx: number,
  endIdxInclusive: number,
): Map<string, number> {
  const sum = new Map<string, number>();
  for (let i = Math.max(0, startIdx); i <= Math.min(vectors.length - 1, endIdxInclusive); i++) {
    const vec = vectors[i]!;
    for (const [term, weight] of vec) {
      sum.set(term, (sum.get(term) ?? 0) + weight);
    }
  }
  return sum;
}

function cosineSimilarity(a: Map<string, number>, b: Map<string, number>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [term, wa] of a) {
    normA += wa * wa;
    const wb = b.get(term);
    if (wb !== undefined) dot += wa * wb;
  }
  for (const wb of b.values()) {
    normB += wb * wb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

function topKeywordsForRange(
  vectors: ReadonlyArray<Map<string, number>>,
  startPage: number,
  endPage: number,
  limit = 4,
): string[] {
  const merged = mergeVectors(vectors, startPage - 1, endPage - 1);
  return [...merged.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([term]) => term);
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 11;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * Identify repeated running headers/footers across pages so they don't trigger false chapters.
 */
function findRunningChromeStrings(pages: readonly PageTextRecord[]): Set<string> {
  const freq = new Map<string, number>();
  for (const p of pages) {
    const seenOnPage = new Set<string>();
    for (const line of p.lines) {
      if (line.yNorm <= 0.14 || line.yNorm >= 0.87) {
        const key = normalizeSearchText(line.text);
        if (key.length >= 3 && key.length <= 80 && !seenOnPage.has(key)) {
          seenOnPage.add(key);
          freq.set(key, (freq.get(key) ?? 0) + 1);
        }
      }
    }
  }

  const threshold = Math.max(3, Math.floor(pages.length * 0.25));
  const running = new Set<string>();
  for (const [key, count] of freq) {
    if (count >= threshold) {
      running.add(key);
    }
  }
  return running;
}

/**
 * Detect whether a page is a Table of Contents (Indice / Sommario) page so TOC lines
 * don't falsely register as actual chapter start pages.
 */
function isLikelyTocPage(page: PageTextRecord): boolean {
  const lines = page.lines.map((l) => l.text.trim()).filter(Boolean);
  if (lines.length < 3) return false;

  let dottedOrPageEndCount = 0;
  let chapterMentions = 0;
  let hasTocTitle = false;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (i < 4 && /^(?:indice|sommario|table of contents|contents)$/i.test(l)) {
      hasTocTitle = true;
    }
    if (/(?:\.{2,}|…|\s{3,})\s*\d{1,4}\s*$/.test(l)) {
      dottedOrPageEndCount++;
    }
    if (/^(?:capitolo|cap\.?|chapter|parte|sezione|modulo|unit[àa])\s+/i.test(l)) {
      chapterMentions++;
    }
  }

  return (
    (hasTocTitle && (dottedOrPageEndCount >= 2 || chapterMentions >= 2)) ||
    dottedOrPageEndCount >= 4 ||
    chapterMentions >= 4
  );
}

/**
 * Extract printed Table of Contents entries (title + printed page number) if present.
 */
function extractPrintedTocEntries(
  pages: readonly PageTextRecord[],
): Array<{ title: string; printedPage: number }> {
  const entries: Array<{ title: string; printedPage: number }> = [];
  const scanLimit = Math.min(pages.length, 15);

  for (let i = 0; i < scanLimit; i++) {
    const page = pages[i]!;
    if (!isLikelyTocPage(page)) continue;

    for (const line of page.lines) {
      const m = line.text.trim().match(/^(.{3,72}?)\s*(?:\.{2,}|…|\s{2,})\s*(\d{1,4})\s*$/);
      if (!m?.[1] || !m[2]) continue;
      const title = m[1].replace(/\.+$/, '').trim();
      const printedPage = parseInt(m[2], 10);
      if (printedPage >= 1 && printedPage <= pages.length + 20 && title.length >= 3) {
        entries.push({ title, printedPage });
      }
    }
  }

  return entries;
}

const EXPLICIT_CHAPTER_RE =
  /^(?:capitolo|cap\.?|chapter|ch\.?|parte|part|sezione|section|sez\.?|modulo|module|unit[àa]|unit|lezione|lesson|appendice|appendix)\s+([0-9]{1,3}|[ivxlcdm]{1,6}|[a-z]\b|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|sesta|settimo|settima|ottavo|ottava|nono|nona|decimo|decima|undicesimo|dodicesimo|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:\s*[:.\-–—]\s*(.*))?$/i;

const CANONICAL_SECTION_RE =
  /^(?:introduzione|prefazione|premessa|prologo|epilogo|conclusione|conclusioni|bibliografia|glossario|appendice|esercizi|soluzioni|riepilogo|introduction|preface|prologue|epilogue|conclusion|conclusions|references|bibliography|glossary|appendix)$/i;

/**
 * Pure deterministic book structure & context segmentation engine.
 * Works on extracted PDF page texts, OCR'd photos, or synthetic test books:
 * 1) Native PDF outlines/bookmarks (if >= 2)
 * 2) Printed chapter/section headings (stripping running headers & TOC pages)
 * 3) Printed TOC/Indice calibrated to actual PDF pages
 * 4) Semantic context/topic shifts via sliding-window TF-IDF cosine cohesion
 */
export function analyzePageTextsIntoChapters(
  pages: readonly PageTextRecord[],
  pageDimensions?: ReadonlyArray<{ width: number; height: number; isLandscape: boolean }>,
  outlines?: ReadonlyArray<RawOutlineAnchor>,
): Omit<BookAnalysis, 'pages' | 'pageCount' | 'hasDigitalText' | 'totalWords'> {
  const pageCount = pages.length;
  if (pageCount === 0) {
    return {
      chapters: [],
      detectionMethod: 'single',
      summary: 'Nessuna pagina trovata nel documento.',
    };
  }

  const { vectors } = buildTfIdfVectors(pages);

  // Helper to convert sorted anchors into complete contiguous ChapterSegments
  const anchorsToSegments = (
    rawAnchors: ReadonlyArray<{ title: string; page: number; reason: string }>,
    prefixId: string,
  ): ChapterSegment[] => {
    const sorted = [...rawAnchors]
      .filter((a) => a.page >= 1 && a.page <= pageCount)
      .sort((a, b) => a.page - b.page);

    const deduped: Array<{ title: string; page: number; reason: string }> = [];
    for (const a of sorted) {
      if (deduped.length === 0 || deduped[deduped.length - 1]!.page !== a.page) {
        deduped.push(a);
      }
    }

    if (deduped.length === 0) return [];
    if (deduped[0]!.page > 1) {
      deduped.unshift({
        title: deduped[0]!.page <= 4 ? 'Copertina e Premessa' : 'Introduzione',
        page: 1,
        reason: 'Pagine iniziali prima del primo capitolo',
      });
    }

    return deduped.map((anchor, idx) => {
      const nextStart = deduped[idx + 1]?.page ?? pageCount + 1;
      const startPage = anchor.page;
      const endPage = Math.max(startPage, nextStart - 1);
      return {
        id: `${prefixId}-${idx + 1}`,
        title: anchor.title.slice(0, 68),
        startPage,
        endPage,
        reason: anchor.reason,
        chapterNumber: parseChapterNumberFromText(anchor.title),
        keywords: topKeywordsForRange(vectors, startPage, endPage, 5),
      };
    });
  };

  // LAYER 1: Native PDF Outlines / Bookmarks
  if (outlines && outlines.length >= 2) {
    const chapters = anchorsToSegments(
      outlines.map((o) => ({
        title: o.title,
        page: o.page,
        reason: 'Segnalibro / Indice PDF nativo',
      })),
      'outline',
    );
    if (chapters.length >= 2) {
      return {
        chapters,
        detectionMethod: 'outlines',
        summary: `Rilevati ${chapters.length} capitoli dall'indice nativo del PDF.`,
      };
    }
  }

  // LAYER 2: Printed Chapter & Section Heading Analysis (Text + Font Size + Top-of-Page Position)
  const allFontSizes: number[] = [];
  for (const p of pages) {
    for (const l of p.lines) {
      if (l.fontSize > 0) allFontSizes.push(l.fontSize);
    }
  }
  const medianFont = computeMedian(allFontSizes);
  const runningChrome = findRunningChromeStrings(pages);

  const headingAnchors: Array<{ title: string; page: number; reason: string }> = [];

  for (const page of pages) {
    if (isLikelyTocPage(page)) continue;

    // Inspect top portion of page (first 8 non-running lines with yNorm <= 0.52)
    const topLines = page.lines
      .filter((l) => l.yNorm <= 0.52 && !runningChrome.has(normalizeSearchText(l.text)))
      .slice(0, 8);

    let matchedHeading: string | null = null;
    let matchedReason = 'Titolo capitolo rilevato nel testo';

    for (let i = 0; i < topLines.length; i++) {
      const line = topLines[i]!;
      const txt = line.text.trim();
      if (txt.length < 3 || txt.length > 96) continue;

      const explicitMatch = txt.match(EXPLICIT_CHAPTER_RE);
      if (explicitMatch) {
        let title = txt;
        // If line is purely "Capitolo 1" and next line is a short subtitle, combine them!
        const nextLine = topLines[i + 1];
        if (
          !explicitMatch[2] &&
          nextLine &&
          nextLine.text.trim().length >= 3 &&
          nextLine.text.trim().length <= 68 &&
          !EXPLICIT_CHAPTER_RE.test(nextLine.text.trim()) &&
          (nextLine.fontSize >= medianFont * 1.05 || nextLine.yNorm - line.yNorm < 0.08)
        ) {
          title = `${txt} — ${nextLine.text.trim()}`;
        }
        matchedHeading = title;
        matchedReason = 'Intestazione capitolo rilevata nel testo';
        break;
      }

      if (
        i <= 2 &&
        CANONICAL_SECTION_RE.test(txt) &&
        (line.fontSize >= medianFont * 1.1 || page.lines.length <= 25)
      ) {
        matchedHeading = capitalizeWord(txt.toLowerCase());
        matchedReason = 'Sezione editoriale rilevata';
        break;
      }

      // Prominent large-font numbered heading near top of page (e.g., "1. Meccanica", "II. Termodinamica")
      if (
        i <= 2 &&
        line.yNorm <= 0.34 &&
        line.fontSize >= medianFont * 1.24 &&
        /^(?:\d{1,2}|[IVX]{1,4})\s*[.\-–—:]\s+[A-ZÀ-Ý][^\n]{2,64}$/.test(txt)
      ) {
        matchedHeading = txt;
        matchedReason = 'Titolo numerato in evidenza';
        break;
      }
    }

    if (matchedHeading) {
      headingAnchors.push({
        title: matchedHeading,
        page: page.pageNumber,
        reason: matchedReason,
      });
    }
  }

  if (headingAnchors.length >= 2) {
    const chapters = anchorsToSegments(headingAnchors, 'chapter');
    return {
      chapters,
      detectionMethod: 'headings',
      summary: `Analizzato il testo del libro: rilevati ${chapters.length} capitoli/sezioni.`,
    };
  }

  // LAYER 2B: Printed TOC (Indice/Sommario) Calibration
  const tocEntries = extractPrintedTocEntries(pages);
  if (tocEntries.length >= 2) {
    // Estimate offset between printed page number and 1-based PDF page index
    let offset = 0;
    const firstToc = tocEntries[0]!;
    const firstKey = normalizeSearchText(firstToc.title).slice(0, 28);
    if (firstKey.length >= 5) {
      for (const p of pages) {
        if (isLikelyTocPage(p)) continue;
        if (normalizeSearchText(p.text.slice(0, 350)).includes(firstKey)) {
          offset = p.pageNumber - firstToc.printedPage;
          break;
        }
      }
    }

    const calibrated = tocEntries
      .map((e) => ({
        title: e.title,
        page: Math.max(1, Math.min(pageCount, e.printedPage + offset)),
        reason: 'Rilevato dall’indice stampato del libro',
      }))
      .filter((e, idx, arr) => idx === 0 || e.page > arr[idx - 1]!.page);

    if (calibrated.length >= 2) {
      const chapters = anchorsToSegments(calibrated, 'toc');
      return {
        chapters,
        detectionMethod: 'toc',
        summary: `Ricostruiti ${chapters.length} capitoli dall’indice stampato.`,
      };
    }
  }

  // LAYER 3: Semantic Context / Topic Segmentation (when NO explicit chapters exist!)
  const totalWords = pages.reduce((acc, p) => acc + p.wordCount, 0);
  if (totalWords >= 40 && pageCount >= 3) {
    const windowSize = pageCount >= 24 ? 3 : pageCount >= 8 ? 2 : 1;
    const medianWords = Math.max(20, computeMedian(pages.map((p) => p.wordCount)));

    interface BoundaryScore {
      page: number;
      sim: number;
      hasBigTitle: boolean;
      score: number;
    }

    const scores: BoundaryScore[] = [];
    for (let i = 1; i < pageCount; i++) {
      const leftVec = mergeVectors(vectors, i - windowSize, i - 1);
      const rightVec = mergeVectors(vectors, i, i + windowSize - 1);
      const sim = cosineSimilarity(leftVec, rightVec);

      const page = pages[i]!;
      const prevPage = pages[i - 1]!;
      const firstNonRunning = page.lines.find(
        (l) => l.yNorm <= 0.3 && !runningChrome.has(normalizeSearchText(l.text)),
      );
      const hasBigTitle = Boolean(
        firstNonRunning &&
          firstNonRunning.fontSize >= medianFont * 1.24 &&
          firstNonRunning.text.trim().length >= 4 &&
          firstNonRunning.text.trim().length <= 72,
      );
      const prevWasSparse = prevPage.wordCount > 0 && prevPage.wordCount < medianWords * 0.48;

      // Higher score = stronger context shift
      const shiftScore = (1 - sim) + (hasBigTitle ? 0.32 : 0) + (prevWasSparse ? 0.14 : 0);
      scores.push({ page: i + 1, sim, hasBigTitle, score: shiftScore });
    }

    const meanScore = scores.reduce((a, b) => a + b.score, 0) / Math.max(1, scores.length);
    const variance =
      scores.reduce((a, b) => a + (b.score - meanScore) ** 2, 0) / Math.max(1, scores.length);
    const stdScore = Math.sqrt(variance);

    // Select genuine local peaks in topic shift
    const minSpan = pageCount >= 50 ? 4 : pageCount >= 16 ? 2 : 1;
    const rawCuts: number[] = [];

    for (let k = 0; k < scores.length; k++) {
      const curr = scores[k]!;
      const prevS = k > 0 ? scores[k - 1]!.score : -1;
      const nextS = k + 1 < scores.length ? scores[k + 1]!.score : -1;
      const isLocalPeak = curr.score >= prevS && curr.score >= nextS;
      const strongDrop =
        curr.sim < 0.22 ||
        curr.score > meanScore + Math.max(0.12, stdScore * 0.65) ||
        (curr.hasBigTitle && curr.sim < 0.45);

      if (isLocalPeak && strongDrop) {
        const lastCut = rawCuts.length > 0 ? rawCuts[rawCuts.length - 1]! : 1;
        if (curr.page - lastCut >= minSpan && pageCount - curr.page + 1 >= 1) {
          rawCuts.push(curr.page);
        }
      }
    }

    // Cap overly fragmented results to the top 14 clearest topic boundaries
    let selectedStarts = rawCuts;
    if (selectedStarts.length > 14) {
      const byScore = new Map(scores.map((s) => [s.page, s.score]));
      selectedStarts = [...selectedStarts]
        .sort((a, b) => (byScore.get(b) ?? 0) - (byScore.get(a) ?? 0))
        .slice(0, 14)
        .sort((a, b) => a - b);
    }

    if (selectedStarts.length >= 1) {
      const allStarts = [1, ...selectedStarts];
      const chapters: ChapterSegment[] = allStarts.map((startPage, idx) => {
        const nextStart = allStarts[idx + 1] ?? pageCount + 1;
        const endPage = Math.max(startPage, nextStart - 1);
        const kws = topKeywordsForRange(vectors, startPage, endPage, 4);
        const startRec = pages[startPage - 1]!;
        const topLine = startRec.lines.find(
          (l) =>
            l.yNorm <= 0.3 &&
            l.fontSize >= medianFont * 1.2 &&
            !runningChrome.has(normalizeSearchText(l.text)) &&
            l.text.trim().length >= 4 &&
            l.text.trim().length <= 64,
        );
        const kwLabel = kws
          .slice(0, 2)
          .map(capitalizeWord)
          .join(' / ');
        const title = topLine
          ? topLine.text.trim()
          : kwLabel
            ? `Contesto ${idx + 1} · ${kwLabel}`
            : `Contesto ${idx + 1}`;

        return {
          id: `context-${idx + 1}`,
          title: title.slice(0, 68),
          startPage,
          endPage,
          reason: 'Cambio argomento / contesto rilevato nel testo',
          chapterNumber: idx + 1,
          keywords: kws,
        };
      });

      return {
        chapters,
        detectionMethod: 'context',
        summary: `Nessun titolo di capitolo esplicito: rilevate ${chapters.length} sezioni per cambio di contesto/argomento.`,
      };
    }
  }

  // LAYER 4: Structural format / orientation transitions (for scanned image PDFs)
  if (pageDimensions && pageDimensions.length === pageCount) {
    const formatBreaks: number[] = [];
    for (let i = 1; i < pageDimensions.length; i++) {
      const prev = pageDimensions[i - 1]!;
      const curr = pageDimensions[i]!;
      const sizeChanged =
        Math.abs(prev.width - curr.width) > 25 || Math.abs(prev.height - curr.height) > 25;
      if (sizeChanged || prev.isLandscape !== curr.isLandscape) {
        formatBreaks.push(i + 1);
      }
    }
    if (formatBreaks.length >= 1 && formatBreaks.length <= 20) {
      const chapters = anchorsToSegments(
        [
          { title: 'Sezione 1', page: 1, reason: 'Cambio formato / orientamento' },
          ...formatBreaks.map((pg, idx) => ({
            title: `Sezione ${idx + 2}`,
            page: pg,
            reason: 'Cambio formato / orientamento',
          })),
        ],
        'struct',
      );
      return {
        chapters,
        detectionMethod: 'structure',
        summary: `Rilevate ${chapters.length} sezioni dai cambi di formato/orientamento.`,
      };
    }
  }

  // Single unified document — NEVER chop blindly into arbitrary 10-page chunks!
  const docKws = topKeywordsForRange(vectors, 1, pageCount, 4);
  return {
    chapters: [
      {
        id: 'single-1',
        title:
          docKws.length > 0
            ? `Documento intero · ${docKws.slice(0, 2).map(capitalizeWord).join(' / ')}`
            : 'Documento completo',
        startPage: 1,
        endPage: pageCount,
        reason:
          totalWords < 20
            ? 'PDF scansionato senza testo digitale: usa la chat o gli intervalli'
            : 'Contesto tematico uniforme',
        chapterNumber: 1,
        keywords: docKws,
      },
    ],
    detectionMethod: 'single',
    summary:
      totalWords < 20
        ? `PDF di ${pageCount} pagine senza testo digitale incorporato (scansione): puoi specificare intervalli in chat o in Taglio Manuale.`
        : `Documento di ${pageCount} pagine con argomento continuo: usa la chat per cercare un tema o estrarre intervalli precisi.`,
  };
}

/**
 * Full-text topic search across all extracted pages of a book.
 * Clusters consecutive matching pages (bridging 1-page gaps) into clean extractable segments.
 */
export function searchTopicSegmentsInPages(
  pages: readonly PageTextRecord[],
  topicQuery: string,
): ChapterSegment[] {
  const queryTerms = tokenizeContentWords(topicQuery);
  const normPhrase = normalizeSearchText(topicQuery);
  if (queryTerms.length === 0 && normPhrase.length < 3) return [];

  const matchedPages: Array<{ page: number; score: number }> = [];

  for (const p of pages) {
    const normPage = normalizeSearchText(p.text);
    if (!normPage) continue;
    let score = 0;
    if (normPhrase.length >= 4 && normPage.includes(normPhrase)) {
      score += 4;
    }
    for (const term of queryTerms) {
      if (normPage.includes(term)) {
        // Count occurrences (capped per term)
        let hits = 0;
        let idx = normPage.indexOf(term);
        while (idx !== -1 && hits < 5) {
          hits++;
          idx = normPage.indexOf(term, idx + term.length);
        }
        score += hits;
      }
    }
    if (score >= (queryTerms.length >= 2 ? 2 : 1)) {
      matchedPages.push({ page: p.pageNumber, score });
    }
  }

  if (matchedPages.length === 0) return [];

  // Cluster matched pages into contiguous intervals (bridging single-page gaps)
  const clusters: Array<{ start: number; end: number; totalScore: number }> = [];
  for (const hit of matchedPages) {
    const prev = clusters[clusters.length - 1];
    if (prev && hit.page <= prev.end + 2) {
      prev.end = hit.page;
      prev.totalScore += hit.score;
    } else {
      clusters.push({ start: hit.page, end: hit.page, totalScore: hit.score });
    }
  }

  const labelTopic = queryTerms.slice(0, 3).map(capitalizeWord).join(' ') || topicQuery.trim();
  return clusters.map((c, idx) => ({
    id: `topic-${idx + 1}`,
    title:
      clusters.length === 1
        ? `Argomento: ${labelTopic}`
        : `${labelTopic} (Parte ${idx + 1})`,
    startPage: c.start,
    endPage: c.end,
    reason: `Contiene riferimenti a "${topicQuery.trim()}"`,
    keywords: queryTerms,
  }));
}

let pdfJsWorkerConfigured = false;

/**
 * Full on-device PDF Book Analyzer powered by lazy-loaded pdfjs-dist.
 * Reads native hierarchical outlines (including named destinations) AND per-page text
 * with font sizes & positions to detect real chapters and context shifts without ever
 * rasterizing canvases (ultra-low RAM even on 300–600 page books).
 */
export async function analyzePdfBook(
  pdfBytes: Uint8Array,
  pageDimensions?: ReadonlyArray<{ width: number; height: number; isLandscape: boolean }>,
  onProgress?: (done: number, total: number, message: string) => void,
): Promise<BookAnalysis> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const isBrowser =
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !/jsdom/i.test(navigator.userAgent || '');

  if (isBrowser && !pdfJsWorkerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    pdfJsWorkerConfigured = true;
  }

  // Pass a detached copy so pdf.js never transfers/neuters the caller's Uint8Array buffer
  const dataCopy = new Uint8Array(pdfBytes.byteLength);
  dataCopy.set(pdfBytes);

  const loadingTask = pdfjs.getDocument({
    data: dataCopy,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: true,
    ...(isBrowser ? {} : { disableWorker: true }),
  } as Parameters<typeof pdfjs.getDocument>[0]);

  try {
    const pdf = await loadingTask.promise;
    const pageCount = pdf.numPages;

    // 1) Extract native PDF Outlines (resolving both explicit & named destinations!)
    const rawOutlines: RawOutlineAnchor[] = [];
    try {
      const outlineTree = await pdf.getOutline();
      if (outlineTree && outlineTree.length > 0) {
        const resolveOutlineItem = async (
          item: { title?: string; dest?: unknown },
        ): Promise<RawOutlineAnchor | null> => {
          const title = (item.title ?? '').trim();
          if (!title) return null;
          let destArray: unknown = item.dest;
          if (typeof destArray === 'string') {
            destArray = await pdf.getDestination(destArray);
          }
          if (Array.isArray(destArray) && destArray.length > 0) {
            const refOrNum = destArray[0];
            if (typeof refOrNum === 'number') {
              return { title, page: refOrNum + 1 };
            }
            if (refOrNum && typeof refOrNum === 'object') {
              try {
                const idx = await pdf.getPageIndex(
                  refOrNum as Parameters<typeof pdf.getPageIndex>[0],
                );
                return { title, page: idx + 1 };
              } catch {
                return null;
              }
            }
          }
          return null;
        };

        // If top level only has 1 root wrapper (e.g. book title), walk its children
        const nodes =
          outlineTree.length === 1 &&
          Array.isArray(outlineTree[0]?.items) &&
          outlineTree[0]!.items.length >= 2
            ? outlineTree[0]!.items
            : outlineTree;

        for (const node of nodes.slice(0, 120)) {
          const resolved = await resolveOutlineItem(node);
          if (resolved) rawOutlines.push(resolved);
        }
      }
    } catch {
      // Ignore malformed outline trees
    }

    // 2) Extract structured lines + text from each page
    const pages: PageTextRecord[] = [];
    let totalWords = 0;

    for (let pNum = 1; pNum <= pageCount; pNum++) {
      if (pNum === 1 || pNum % 5 === 0 || pNum === pageCount) {
        onProgress?.(pNum, pageCount, `Analisi libro · pagina ${pNum}/${pageCount}`);
      }

      const page = await pdf.getPage(pNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const pageH = Math.max(1, viewport.height);
        const textContent = await page.getTextContent();

        // Group text spans into horizontal visual lines by Y coordinate
        const lineBuckets: Array<{
          y: number;
          maxFont: number;
          parts: Array<{ x: number; str: string }>;
        }> = [];

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const str = item.str;
          if (!str || !str.trim()) continue;
          const tx = item.transform;
          const x = tx ? Number(tx[4]) : 0;
          const y = tx ? Number(tx[5]) : 0;
          const fontSize = Math.max(
            Number(item.height || 0),
            tx ? Math.hypot(Number(tx[0]), Number(tx[1])) : 10,
          );

          let bucket = lineBuckets.find((b) => Math.abs(b.y - y) <= Math.max(4, fontSize * 0.45));
          if (!bucket) {
            bucket = { y, maxFont: fontSize, parts: [] };
            lineBuckets.push(bucket);
          }
          bucket.maxFont = Math.max(bucket.maxFont, fontSize);
          bucket.parts.push({ x, str });
        }

        // Sort top-to-bottom (higher PDF Y = higher on page)
        lineBuckets.sort((a, b) => b.y - a.y);

        const lines: ExtractedLine[] = lineBuckets.map((b) => {
          b.parts.sort((p1, p2) => p1.x - p2.x);
          const lineText = b.parts
            .map((p) => p.str)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
          const yNorm = Math.max(0, Math.min(1, 1 - b.y / pageH));
          return {
            text: lineText,
            fontSize: Number(b.maxFont.toFixed(1)),
            yNorm: Number(yNorm.toFixed(3)),
          };
        });

        const fullText = lines.map((l) => l.text).join('\n');
        const words = tokenizeContentWords(fullText);
        totalWords += words.length;

        const topHeading = lines.find((l) => l.yNorm <= 0.35 && l.text.length >= 3)?.text ?? null;

        pages.push({
          pageNumber: pNum,
          text: fullText,
          lines,
          topHeading,
          keywords: words.slice(0, 12),
          wordCount: words.length,
        });
      } finally {
        page.cleanup();
      }

      if (pNum % 12 === 0) {
        await yieldToMainThread();
      }
    }

    const structure = analyzePageTextsIntoChapters(pages, pageDimensions, rawOutlines);
    return {
      pageCount,
      hasDigitalText: totalWords >= 20,
      totalWords,
      pages,
      ...structure,
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore worker destroy cleanup errors
    }
  }
}
