import type { ChapterSegment, OcrLanguage } from '../types';
import { releaseCanvas, yieldToMainThread } from './memoryGuard';
import { runOcrOnImage, terminateOcrWorker } from './ocrEngine';

export interface ExtractedLine {
  text: string;
  /** Preserves wide visual column gaps (`   `) for Table of Contents parsing */
  rawColumnText?: string;
  fontSize: number;
  /** Normalized vertical coordinate from top of visible page (0 = top, 1 = bottom) */
  yNorm: number;
  isBold?: boolean;
  hasColumnGap?: boolean;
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
  detectionMethod:
    | 'outlines'
    | 'headings'
    | 'toc'
    | 'display-titles'
    | 'context'
    | 'ocr-scan'
    | 'structure'
    | 'single';
  summary: string;
  pages: PageTextRecord[];
  /** Diagnostic telemetry so the UI/chat always knows exactly how the PDF was read */
  diagnostics?: {
    workerFallbackUsed: boolean;
    outlinesFound: number;
    tocEntriesFound: number;
    ocrScanned: boolean;
  };
}

interface RawOutlineAnchor {
  title: string;
  page: number;
  depth?: number;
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

/**
 * Collapse publisher-tracked spaced-out headings like "C A P I T O L O  1" -> "CAPITOLO 1"
 * or "I N D I C E" -> "INDICE".
 */
export function collapseSpacedLetters(text: string): string {
  return text.replace(/\b(?:[A-Za-zÀ-ÿ]\s){3,}[A-Za-zÀ-ÿ]\b/g, (seq) => seq.replace(/\s+/g, ''));
}

export function romanToInt(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  if (!/^[IVXLCDM]{1,7}$/.test(s)) return null;
  // Validate proper Roman syntax so random words like "IL", "MI", "DI", "CI" are rejected!
  if (!/^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.test(s)) return null;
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
  const trimmed = token.trim().replace(/[°º.]+$/, '');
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
  const clean = collapseSpacedLetters(title.trim());
  const explicit = clean.match(
    /(?:capitolo|cap\.?|chapter|ch\.?|parte|part|sezione|section|sez\.?|modulo|module|unit[àa]|unit|lezione|lesson|tema|libro|canto|atto|argomento)\s+([0-9]{1,3}[°º]?|[ivxlcdm]{1,6}|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|sesta|settimo|settima|ottavo|ottava|nono|nona|decimo|decima|undicesimo|dodicesimo|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\b/i,
  );
  if (explicit?.[1]) {
    return parseNumberToken(explicit[1]);
  }
  // Leading "1. Title", "1 - Title", "1 Title", "01 Title", "1° Title" (NOT "1.2 Title")
  const leading = clean.match(/^0?(\d{1,2})[°º]?(?:\.(?!\d)|\s*[:\-–—]|\s+)\s*[A-Za-zÀ-ÿ]/);
  if (leading?.[1]) {
    return parseInt(leading[1], 10);
  }
  // Standalone number "1", "02", "III"
  if (/^0?\d{1,2}[°º.]?$/.test(clean)) {
    return parseNumberToken(clean);
  }
  const leadingRoman = clean.match(/^([IVXL]{1,5})(?:[.):\-–—]\s+|\s+)[A-ZÀ-Ý]/);
  if (leadingRoman?.[1]) {
    return romanToInt(leadingRoman[1]);
  }
  if (/^[IVXL]{1,5}\.?$/.test(clean)) {
    return romanToInt(clean.replace(/\.$/, ''));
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
 * Also catches chapter-specific running headers (e.g. a small header at yNorm < 0.10 repeated on 4+ consecutive pages).
 */
function findRunningChromeStrings(pages: readonly PageTextRecord[], medianFont: number): Set<string> {
  const freq = new Map<string, number>();
  const smallEdgeFreq = new Map<string, number>();

  for (const p of pages) {
    const seenOnPage = new Set<string>();
    const seenSmallEdge = new Set<string>();
    for (const line of p.lines) {
      if (line.yNorm <= 0.13 || line.yNorm >= 0.87) {
        const key = normalizeSearchText(collapseSpacedLetters(line.text));
        if (key.length >= 3 && key.length <= 90 && !seenOnPage.has(key)) {
          seenOnPage.add(key);
          freq.set(key, (freq.get(key) ?? 0) + 1);
        }
        if (
          line.fontSize <= medianFont * 1.08 &&
          key.length >= 3 &&
          key.length <= 90 &&
          !seenSmallEdge.has(key)
        ) {
          seenSmallEdge.add(key);
          smallEdgeFreq.set(key, (smallEdgeFreq.get(key) ?? 0) + 1);
        }
      }
    }
  }

  const running = new Set<string>();
  const globalThreshold = Math.max(3, Math.floor(pages.length * 0.2));
  for (const [key, count] of freq) {
    if (count >= globalThreshold) running.add(key);
  }
  // Small running chapter headers repeated at top/bottom edge on >= 4 pages (even within a single chapter!)
  for (const [key, count] of smallEdgeFreq) {
    if (count >= 4) running.add(key);
  }
  return running;
}

const TOC_LINE_DOTTED_OR_COL_RE =
  /^(.{2,88}?)\s*(?:\.{2,}|…|\s{2,})\s*(\d{1,4})\s*$/;
const TOC_LINE_SINGLE_SPACE_RE =
  /^((?:capitolo|cap\.?|chapter|parte|sezione|modulo|unit[àa]|lezione|appendice|introduzione|prefazione|conclusione|bibliografia|\d{1,2}\.?|[IVX]{1,5}\.?)\b.{0,78}?)\s+(\d{1,4})\s*$/i;

/**
 * Detect whether a page is a Table of Contents (Indice / Sommario / Contents) page
 * so TOC lines aren't mistaken for body chapters AND can be parsed into a full book TOC.
 */
function isLikelyTocPage(page: PageTextRecord): boolean {
  const lines = page.lines
    .map((l) => ({
      clean: collapseSpacedLetters(l.text.trim()),
      col: collapseSpacedLetters((l.rawColumnText ?? l.text).trim()),
      hasGap: Boolean(l.hasColumnGap),
    }))
    .filter((l) => l.clean.length > 0);
  if (lines.length < 3) return false;

  let tocEntryCount = 0;
  let chapterMentions = 0;
  let hasTocTitle = false;

  for (let i = 0; i < lines.length; i++) {
    const { clean, col, hasGap } = lines[i]!;
    if (
      i < 5 &&
      /^(?:indice|indice\s+generale|sommario|table\s+of\s+contents|contents|piano\s+dell['’]opera)$/i.test(
        clean,
      )
    ) {
      hasTocTitle = true;
    }
    if (
      TOC_LINE_DOTTED_OR_COL_RE.test(col) ||
      (hasGap && /\s\d{1,4}\s*$/.test(clean)) ||
      TOC_LINE_SINGLE_SPACE_RE.test(clean)
    ) {
      tocEntryCount++;
    }
    if (/^(?:capitolo|cap\.?|chapter|parte|sezione|modulo|unit[àa]|lezione)\s+/i.test(clean)) {
      chapterMentions++;
    }
  }

  return (
    (hasTocTitle && (tocEntryCount >= 2 || chapterMentions >= 2)) ||
    tocEntryCount >= 4 ||
    chapterMentions >= 4
  );
}

/**
 * Extract printed Table of Contents entries from BOTH the front (first 22 pages)
 * AND the back (last 22 pages — very common in Italian published books!).
 */
function extractPrintedTocEntries(
  pages: readonly PageTextRecord[],
): Array<{ title: string; printedPage: number; isSubSection: boolean }> {
  const entries: Array<{ title: string; printedPage: number; isSubSection: boolean }> = [];
  const candidateIndices = new Set<number>();

  const frontLimit = Math.min(pages.length, 22);
  for (let i = 0; i < frontLimit; i++) candidateIndices.add(i);
  const backStart = Math.max(0, pages.length - 22);
  for (let i = backStart; i < pages.length; i++) candidateIndices.add(i);

  const sortedIndices = [...candidateIndices].sort((a, b) => a - b);

  for (const idx of sortedIndices) {
    const page = pages[idx]!;
    if (!isLikelyTocPage(page)) continue;

    for (let li = 0; li < page.lines.length; li++) {
      const line = page.lines[li]!;
      const colText = collapseSpacedLetters((line.rawColumnText ?? line.text).trim());
      const cleanText = collapseSpacedLetters(line.text.trim());

      const m =
        colText.match(TOC_LINE_DOTTED_OR_COL_RE) ?? cleanText.match(TOC_LINE_SINGLE_SPACE_RE);
      if (!m?.[1] || !m[2]) continue;

      const rawTitle = m[1].replace(/[\s.…\-–—]+$/, '').trim();
      const printedPage = parseInt(m[2], 10);
      if (rawTitle.length < 2 || rawTitle.length > 90) continue;
      if (printedPage < 1 || printedPage > pages.length + 40) continue;
      // Ignore pure numbers or figure lists
      if (/^\d+$/.test(rawTitle) || /^(?:fig\.?|figura|tab\.?|tabella)\s+\d/i.test(rawTitle)) {
        continue;
      }

      const isSubSection = /^\d+\.\d+/.test(rawTitle);
      entries.push({ title: rawTitle, printedPage, isSubSection });
    }
  }

  // If we have >= 2 top-level entries, drop numbered subsections (1.1, 1.2) so chapters stay clean
  const topLevel = entries.filter((e) => !e.isSubSection);
  return topLevel.length >= 2 ? topLevel : entries;
}

/**
 * Calibrate printed TOC page numbers to 1-based PDF page indices via majority-vote offset matching.
 */
function calibratePrintedToc(
  tocEntries: ReadonlyArray<{ title: string; printedPage: number }>,
  pages: readonly PageTextRecord[],
): Array<{ title: string; page: number; reason: string }> {
  const pageCount = pages.length;
  const offsetVotes = new Map<number, number>();

  for (const entry of tocEntries.slice(0, 12)) {
    const normEntry = normalizeSearchText(entry.title);
    if (normEntry.length < 4) continue;
    const probeWords = tokenizeContentWords(entry.title).slice(0, 3);
    const probeKey = normEntry.slice(0, 26);

    for (const p of pages) {
      if (isLikelyTocPage(p)) continue;
      const topNorm = normalizeSearchText(
        p.lines
          .filter((l) => l.yNorm <= 0.55)
          .map((l) => collapseSpacedLetters(l.text))
          .join(' '),
      );
      if (!topNorm) continue;

      const exactHit = probeKey.length >= 5 && topNorm.includes(probeKey);
      const wordsHit =
        probeWords.length >= 2 && probeWords.every((w) => topNorm.includes(w));

      if (exactHit || wordsHit) {
        const diff = p.pageNumber - entry.printedPage;
        if (diff >= -25 && diff <= 50) {
          offsetVotes.set(diff, (offsetVotes.get(diff) ?? 0) + (exactHit ? 2 : 1));
          break;
        }
      }
    }
  }

  let bestOffset = 0;
  let bestScore = 0;
  for (const [off, score] of offsetVotes) {
    if (score > bestScore) {
      bestScore = score;
      bestOffset = off;
    }
  }

  const mapped: Array<{ title: string; page: number; reason: string }> = [];
  for (const e of tocEntries) {
    const pdfPage = Math.max(1, Math.min(pageCount, e.printedPage + bestOffset));
    if (mapped.length === 0 || pdfPage > mapped[mapped.length - 1]!.page) {
      mapped.push({
        title: e.title,
        page: pdfPage,
        reason: "Rilevato dall'indice del libro",
      });
    }
  }
  return mapped;
}

// Explicit keyword chapter regex: allows optional punctuation OR plain space before subtitle!
const EXPLICIT_CHAPTER_RE =
  /^(?:capitolo|cap\.?|chapter|ch\.?|parte|part|sezione|section|sez\.?|modulo|module|unit[àa]|unit|lezione|lesson|tema|libro|canto|atto|appendice|appendix)\s+([0-9]{1,3}[°º]?|[ivxlcdm]{1,6}|[a-z]\b|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|sesta|settimo|settima|ottavo|ottava|nono|nona|decimo|decima|undicesimo|dodicesimo|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)(?:\s*(?:[:.\-–—]\s*|\s+)(.*))?$/i;

const CANONICAL_SECTION_RE =
  /^(?:introduzione|prefazione|premessa|prologo|presentazione|avvertenza|epilogo|postfazione|conclusione|conclusioni|bibliografia|riferimenti|glossario|appendice|esercizi|soluzioni|riepilogo|ringraziamenti|introduction|preface|prologue|epilogue|afterword|conclusion|conclusions|references|bibliography|glossary|appendix)$/i;

const EXCLUDE_NON_CHAPTER_RE =
  /^(?:fig\.?|figura|figure|tab\.?|tabella|table|pag\.?|pagina|page|es\.?|esempio|nota|note|box|scheda|grafico)\s+\d/i;

/**
 * Pure deterministic book structure & context segmentation engine.
 * Works on extracted PDF page texts, OCR'd scans, or test books:
 * 1) Native PDF outlines/bookmarks (flattened to chapter depth when nested under Parts)
 * 2) Printed chapter/section headings (explicit keywords, numbered titles with/without punctuation,
 *    standalone giant/bold chapter numerals `1`, `2`, `I`, `II`, and canonical sections)
 * 3) Printed TOC/Indice (front OR back of book) calibrated via majority vote
 * 4) Prominent unnumbered display-font chapter titles
 * 5) Semantic context/topic shifts via sliding-window TF-IDF cosine cohesion
 */
export function analyzePageTextsIntoChapters(
  pages: readonly PageTextRecord[],
  pageDimensions?: ReadonlyArray<{ width: number; height: number; isLandscape: boolean }>,
  outlines?: ReadonlyArray<RawOutlineAnchor>,
): Omit<BookAnalysis, 'pages' | 'pageCount' | 'hasDigitalText' | 'totalWords' | 'diagnostics'> {
  const pageCount = pages.length;
  if (pageCount === 0) {
    return {
      chapters: [],
      detectionMethod: 'single',
      summary: 'Nessuna pagina trovata nel documento.',
    };
  }

  const { vectors } = buildTfIdfVectors(pages);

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
        title: anchor.title.slice(0, 72),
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

  // Compute typography baseline
  const allFontSizes: number[] = [];
  for (const p of pages) {
    for (const l of p.lines) {
      if (l.fontSize > 0) allFontSizes.push(l.fontSize);
    }
  }
  const medianFont = computeMedian(allFontSizes);
  const runningChrome = findRunningChromeStrings(pages, medianFont);

  // Extract printed TOC early so we can compare/reconcile with body headings
  const rawTocEntries = extractPrintedTocEntries(pages);
  const calibratedToc =
    rawTocEntries.length >= 2 ? calibratePrintedToc(rawTocEntries, pages) : [];

  // LAYER 2: Multi-style Printed Chapter & Section Heading Detection
  const headingAnchors: Array<{ title: string; page: number; reason: string }> = [];
  const standaloneNumCandidates: Array<{
    num: number;
    label: string;
    page: number;
    fontSize: number;
  }> = [];
  const bigDisplayCandidates: Array<{ title: string; page: number; fontSize: number }> = [];

  for (const page of pages) {
    if (isLikelyTocPage(page)) continue;

    // Inspect top 60% of page (first 10 non-running lines)
    const topLines = page.lines
      .filter((l) => l.yNorm <= 0.6 && !runningChrome.has(normalizeSearchText(collapseSpacedLetters(l.text))))
      .slice(0, 10);

    let matchedHeading: string | null = null;
    let matchedReason = 'Titolo capitolo rilevato nel testo';

    for (let i = 0; i < topLines.length; i++) {
      const line = topLines[i]!;
      const txt = collapseSpacedLetters(line.text.trim());
      if (!txt || txt.length > 105) continue;
      if (EXCLUDE_NON_CHAPTER_RE.test(txt)) continue;

      const isProminent = line.fontSize >= medianFont * 1.14 || Boolean(line.isBold);
      const isVeryBig = line.fontSize >= medianFont * 1.32;
      const isSmallEdgeLine = (line.yNorm < 0.09 || line.yNorm > 0.88) && line.fontSize <= medianFont * 1.05;

      // 2A) Explicit chapter keyword: "Capitolo 1", "Capitolo 1 La Fisica", "Cap. II", "Parte Prima", etc.
      const explicitMatch = txt.match(EXPLICIT_CHAPTER_RE);
      if (explicitMatch && !isSmallEdgeLine) {
        let title = txt;
        const hasInlineTitle = Boolean(explicitMatch[2]?.trim());
        const nextLine = topLines[i + 1];
        if (
          !hasInlineTitle &&
          nextLine &&
          nextLine.text.trim().length >= 3 &&
          nextLine.text.trim().length <= 78 &&
          !EXPLICIT_CHAPTER_RE.test(collapseSpacedLetters(nextLine.text.trim())) &&
          (nextLine.fontSize >= medianFont * 1.02 || nextLine.yNorm - line.yNorm < 0.12)
        ) {
          title = `${txt} — ${collapseSpacedLetters(nextLine.text.trim())}`;
        }
        matchedHeading = title;
        matchedReason = 'Intestazione capitolo rilevata nel testo';
        break;
      }

      // 2B) Canonical editorial section: "Introduzione", "Prefazione", "Bibliografia", "Conclusione"
      if (i <= 3 && CANONICAL_SECTION_RE.test(txt) && !isSmallEdgeLine && (isProminent || page.lines.length <= 28)) {
        matchedHeading = capitalizeWord(txt.toLowerCase());
        matchedReason = 'Sezione editoriale rilevata';
        break;
      }

      // 2C) Numbered chapter heading WITH OR WITHOUT punctuation:
      // "1. Meccanica", "1 Meccanica", "01 - Introduzione", "II. Origini", "1° Principi"
      // Excludes subsections like "1.2 ..." and plain lowercase sentences
      if (
        i <= 4 &&
        line.yNorm <= 0.48 &&
        !isSmallEdgeLine &&
        (isProminent || txt === txt.toUpperCase())
      ) {
        const numTitleMatch = txt.match(
          /^(?:0?(\d{1,2})[°º]?|([IVXL]{1,5}))(?:\.(?!\d)\s*|\s*[:\-–—]\s*|\s+)([A-ZÀ-Ý][^\n]{2,76})$/,
        );
        if (numTitleMatch) {
          const numVal = numTitleMatch[1]
            ? parseInt(numTitleMatch[1], 10)
            : romanToInt(numTitleMatch[2]!);
          const rest = numTitleMatch[3]!.trim();
          // Reject dates ("12 Gennaio 2024") or short garbage
          const isDate =
            /^(?:gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre|january|february|march|april|may|june|july|august|september|october|november|december)\b/i.test(
              rest,
            );
          if (numVal !== null && numVal >= 1 && numVal <= 60 && !isDate && !/[.?!]$/.test(rest)) {
            matchedHeading = `Capitolo ${numVal} — ${rest}`;
            matchedReason = 'Titolo capitolo numerato rilevato';
            break;
          }
        }
      }

      // 2D) Standalone chapter number on line 1 (e.g. giant "1", "2", "I", "II", "1.")
      // optionally followed by a title line ("L'origine delle specie")
      if (
        i <= 2 &&
        line.yNorm >= 0.05 &&
        line.yNorm <= 0.5 &&
        !isSmallEdgeLine &&
        /^(?:0?\d{1,2}[°º.]?|[IVXL]{1,5}\.?)$/.test(txt)
      ) {
        const parsedNum = parseNumberToken(txt);
        const nextLine = topLines[i + 1];
        const nextClean = nextLine ? collapseSpacedLetters(nextLine.text.trim()) : '';
        const nextIsHeading = Boolean(
          nextLine &&
            nextClean.length >= 3 &&
            nextClean.length <= 74 &&
            !/^\d+$/.test(nextClean) &&
            (nextLine.fontSize >= medianFont * 1.12 ||
              Boolean(nextLine.isBold) ||
              nextClean === nextClean.toUpperCase()),
        );
        if (parsedNum !== null && parsedNum >= 1 && parsedNum <= 80 && (isVeryBig || nextIsHeading || Boolean(line.isBold))) {
          const label = nextIsHeading
            ? `Capitolo ${parsedNum} — ${nextClean}`
            : `Capitolo ${parsedNum}`;
          standaloneNumCandidates.push({
            num: parsedNum,
            label,
            page: page.pageNumber,
            fontSize: line.fontSize,
          });
        }
      }

      // 2E) Unnumbered huge display-font chapter title near top of page
      if (
        i <= 2 &&
        line.yNorm <= 0.4 &&
        line.fontSize >= medianFont * 1.42 &&
        txt.length >= 4 &&
        txt.length <= 68 &&
        !/^\d+$/.test(txt) &&
        !/[.?!]$/.test(txt)
      ) {
        bigDisplayCandidates.push({ title: txt, page: page.pageNumber, fontSize: line.fontSize });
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

  // Validate standalone numeral candidates (must form a sparse ascending chapter sequence, NOT page numbers!)
  const validatedStandalone: Array<{ title: string; page: number; reason: string }> = [];
  if (standaloneNumCandidates.length >= 2) {
    // Filter out candidates whose number equals the page number on >= 3 consecutive pages
    const matchingPageNumCount = standaloneNumCandidates.filter((c) => c.num === c.page).length;
    const avgPageGap =
      (standaloneNumCandidates[standaloneNumCandidates.length - 1]!.page -
        standaloneNumCandidates[0]!.page) /
      Math.max(1, standaloneNumCandidates.length - 1);

    if (avgPageGap >= 1.8 && matchingPageNumCount < standaloneNumCandidates.length * 0.75) {
      let lastNum = 0;
      for (const cand of standaloneNumCandidates) {
        if (cand.num > lastNum && cand.num <= lastNum + 5) {
          validatedStandalone.push({
            title: cand.label,
            page: cand.page,
            reason: 'Numero capitolo in evidenza',
          });
          lastNum = cand.num;
        }
      }
    }
  }

  // Merge direct explicit headings + validated standalone numerals
  const combinedHeadings = [...headingAnchors];
  for (const vs of validatedStandalone) {
    if (!combinedHeadings.some((h) => Math.abs(h.page - vs.page) <= 1)) {
      combinedHeadings.push(vs);
    }
  }

  // Choose the highest-signal chapter map between calibrated Printed TOC and Body Headings!
  if (calibratedToc.length >= 2 && calibratedToc.length > combinedHeadings.length + 1) {
    const chapters = anchorsToSegments(calibratedToc, 'toc');
    return {
      chapters,
      detectionMethod: 'toc',
      summary: `Ricostruiti ${chapters.length} capitoli dall'indice del libro.`,
    };
  }

  if (combinedHeadings.length >= 2) {
    const chapters = anchorsToSegments(combinedHeadings, 'chapter');
    return {
      chapters,
      detectionMethod: 'headings',
      summary: `Analizzato il libro: rilevati ${chapters.length} capitoli/sezioni.`,
    };
  }

  if (calibratedToc.length >= 2) {
    const chapters = anchorsToSegments(calibratedToc, 'toc');
    return {
      chapters,
      detectionMethod: 'toc',
      summary: `Ricostruiti ${chapters.length} capitoli dall'indice del libro.`,
    };
  }

  // LAYER 2C: Prominent display-font unnumbered titles (sparse chapter openers)
  if (bigDisplayCandidates.length >= 2 && bigDisplayCandidates.length <= Math.max(20, pageCount * 0.35)) {
    const sparseTitles: Array<{ title: string; page: number; reason: string }> = [];
    for (const c of bigDisplayCandidates) {
      if (sparseTitles.length === 0 || c.page - sparseTitles[sparseTitles.length - 1]!.page >= 2) {
        sparseTitles.push({
          title: c.title,
          page: c.page,
          reason: 'Titolo sezione in evidenza nel testo',
        });
      }
    }
    if (sparseTitles.length >= 2) {
      const chapters = anchorsToSegments(sparseTitles, 'display');
      return {
        chapters,
        detectionMethod: 'display-titles',
        summary: `Rilevate ${chapters.length} sezioni dai titoli principali del libro.`,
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
        (l) => l.yNorm <= 0.32 && !runningChrome.has(normalizeSearchText(collapseSpacedLetters(l.text))),
      );
      const hasBigTitle = Boolean(
        firstNonRunning &&
          (firstNonRunning.fontSize >= medianFont * 1.2 || firstNonRunning.isBold) &&
          firstNonRunning.text.trim().length >= 4 &&
          firstNonRunning.text.trim().length <= 72,
      );
      const prevWasSparse = prevPage.wordCount > 0 && prevPage.wordCount < medianWords * 0.48;

      const shiftScore = (1 - sim) + (hasBigTitle ? 0.32 : 0) + (prevWasSparse ? 0.14 : 0);
      scores.push({ page: i + 1, sim, hasBigTitle, score: shiftScore });
    }

    const meanScore = scores.reduce((a, b) => a + b.score, 0) / Math.max(1, scores.length);
    const variance =
      scores.reduce((a, b) => a + (b.score - meanScore) ** 2, 0) / Math.max(1, scores.length);
    const stdScore = Math.sqrt(variance);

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
            l.yNorm <= 0.32 &&
            (l.fontSize >= medianFont * 1.18 || l.isBold) &&
            !runningChrome.has(normalizeSearchText(collapseSpacedLetters(l.text))) &&
            l.text.trim().length >= 4 &&
            l.text.trim().length <= 68,
        );
        const kwLabel = kws
          .slice(0, 2)
          .map(capitalizeWord)
          .join(' / ');
        const title = topLine
          ? collapseSpacedLetters(topLine.text.trim())
          : kwLabel
            ? `Contesto ${idx + 1} · ${kwLabel}`
            : `Contesto ${idx + 1}`;

        return {
          id: `context-${idx + 1}`,
          title: title.slice(0, 72),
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
        summary: `Rilevate ${chapters.length} sezioni per cambio di contesto e argomento.`,
      };
    }
  }

  // LAYER 4: Structural format / orientation transitions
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
            ? 'Pagine immagine senza testo digitale: usa "Leggi capitoli con OCR"'
            : 'Contesto tematico continuo',
        chapterNumber: 1,
        keywords: docKws,
      },
    ],
    detectionMethod: 'single',
    summary:
      totalWords < 20
        ? `PDF di ${pageCount} pagine scansionate (immagini senza testo digitale): avvia "Leggi capitoli con OCR" per riconoscere capitoli e indice.`
        : `Letto l'intero testo (${totalWords} parole su ${pageCount} pag.): usa la chat per cercare un capitolo, un titolo o un argomento.`,
  };
}

/**
 * Search directly inside extracted page text for an explicit chapter label (safety net when
 * a book uses unusual typography that escaped automatic heading detection).
 */
export function findExplicitChapterStartsInRawText(
  pages: readonly PageTextRecord[],
): ChapterSegment[] {
  const found: Array<{ num: number; title: string; page: number }> = [];
  const seenNums = new Set<number>();

  for (const p of pages) {
    if (isLikelyTocPage(p)) continue;
    for (const line of p.lines.slice(0, 12)) {
      const clean = collapseSpacedLetters(line.text.trim());
      const m = clean.match(EXPLICIT_CHAPTER_RE);
      if (!m?.[1]) continue;
      const num = parseNumberToken(m[1]);
      if (num !== null && !seenNums.has(num)) {
        seenNums.add(num);
        found.push({ num, title: clean.slice(0, 68), page: p.pageNumber });
        break;
      }
    }
  }

  if (found.length === 0) return [];
  found.sort((a, b) => a.page - b.page);
  const pageCount = pages.length;

  return found.map((item, idx) => {
    const nextStart = found[idx + 1]?.page ?? pageCount + 1;
    return {
      id: `raw-cap-${item.num}`,
      title: item.title,
      startPage: item.page,
      endPage: Math.max(item.page, nextStart - 1),
      reason: 'Trovato nel testo del libro',
      chapterNumber: item.num,
    };
  });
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
    const normPage = normalizeSearchText(collapseSpacedLetters(p.text));
    if (!normPage) continue;
    let score = 0;
    if (normPhrase.length >= 4 && normPage.includes(normPhrase)) {
      score += 4;
    }
    for (const term of queryTerms) {
      if (normPage.includes(term)) {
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
let pdfJsWorkerDisabledPermanently = false;

async function openPdfJsWithFallback(pdfBytes: Uint8Array): Promise<{
  pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs');
  loadingTask: ReturnType<typeof import('pdfjs-dist/legacy/build/pdf.mjs')['getDocument']>;
  pdf: Awaited<ReturnType<typeof import('pdfjs-dist/legacy/build/pdf.mjs')['getDocument']>['promise']>;
  workerFallbackUsed: boolean;
}> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const isBrowser =
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    !/jsdom/i.test(navigator.userAgent || '');

  const tryOpen = async (useWorker: boolean) => {
    if (useWorker && !pdfJsWorkerConfigured) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
        import.meta.url,
      ).toString();
      pdfJsWorkerConfigured = true;
    }
    const copy = new Uint8Array(pdfBytes.byteLength);
    copy.set(pdfBytes);
    const loadingTask = pdfjs.getDocument({
      data: copy,
      useWorkerFetch: false,
      isEvalSupported: false,
      useSystemFonts: true,
      ...(useWorker ? {} : { disableWorker: true }),
    } as Parameters<typeof pdfjs.getDocument>[0]);
    try {
      const pdf = await loadingTask.promise;
      return { loadingTask, pdf };
    } catch (err) {
      try {
        await loadingTask.destroy();
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
  };

  if (isBrowser && !pdfJsWorkerDisabledPermanently) {
    try {
      const { loadingTask, pdf } = await tryOpen(true);
      return { pdfjs, loadingTask, pdf, workerFallbackUsed: false };
    } catch {
      // Automatically fall back to reliable in-process pdf.js if Worker fails on Safari/PWA/subpath!
      pdfJsWorkerDisabledPermanently = true;
      const { loadingTask, pdf } = await tryOpen(false);
      return { pdfjs, loadingTask, pdf, workerFallbackUsed: true };
    }
  }

  const { loadingTask, pdf } = await tryOpen(false);
  return { pdfjs, loadingTask, pdf, workerFallbackUsed: isBrowser };
}

/**
 * Full on-device PDF Book Analyzer powered by lazy-loaded pdfjs-dist (with automatic
 * non-worker fallback so mobile Safari/PWA never fails silently).
 */
export async function analyzePdfBook(
  pdfBytes: Uint8Array,
  pageDimensions?: ReadonlyArray<{ width: number; height: number; isLandscape: boolean }>,
  onProgress?: (done: number, total: number, message: string) => void,
): Promise<BookAnalysis> {
  const { loadingTask, pdf, workerFallbackUsed } = await openPdfJsWithFallback(pdfBytes);

  try {
    const pageCount = pdf.numPages;

    // 1) Extract multi-level native PDF Outlines (resolving explicit & named destinations + nested chapters!)
    const rawOutlines: RawOutlineAnchor[] = [];
    try {
      const outlineTree = await pdf.getOutline();
      if (outlineTree && outlineTree.length > 0) {
        interface OutlineNode {
          title?: string;
          dest?: unknown;
          items?: OutlineNode[];
        }

        const resolveNode = async (
          item: OutlineNode,
          depth: number,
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
              return { title, page: refOrNum + 1, depth };
            }
            if (refOrNum && typeof refOrNum === 'object') {
              try {
                const idx = await pdf.getPageIndex(
                  refOrNum as Parameters<typeof pdf.getPageIndex>[0],
                );
                return { title, page: idx + 1, depth };
              } catch {
                return null;
              }
            }
          }
          return null;
        };

        const depth0: RawOutlineAnchor[] = [];
        const depth1: RawOutlineAnchor[] = [];

        const rootNodes: OutlineNode[] =
          outlineTree.length === 1 &&
          Array.isArray(outlineTree[0]?.items) &&
          outlineTree[0]!.items.length >= 2
            ? (outlineTree[0]!.items as OutlineNode[])
            : (outlineTree as OutlineNode[]);

        for (const node of rootNodes.slice(0, 120)) {
          const r0 = await resolveNode(node, 0);
          if (r0) depth0.push(r0);
          if (Array.isArray(node.items) && node.items.length > 0) {
            for (const child of node.items.slice(0, 60)) {
              const r1 = await resolveNode(child, 1);
              if (r1) depth1.push(r1);
            }
          }
        }

        // If top level only has a few broad Parts (<= 6) while depth-1 holds the real chapters (>= 4),
        // promote chapter-level nodes so asking for "Capitolo 1 e 2" works directly!
        const depth1HasChapters = depth1.some((n) => parseChapterNumberFromText(n.title) !== null);
        if (depth0.length <= 6 && depth1.length >= 4 && depth1HasChapters) {
          rawOutlines.push(...depth1);
        } else if (depth0.length >= 2) {
          rawOutlines.push(...depth0);
        } else if (depth1.length >= 2) {
          rawOutlines.push(...depth1);
        }
      }
    } catch {
      // Ignore malformed outline trees
    }

    // 2) Extract geometrically accurate visual lines & text from every page
    const pages: PageTextRecord[] = [];
    let totalWords = 0;

    for (let pNum = 1; pNum <= pageCount; pNum++) {
      if (pNum === 1 || pNum % 5 === 0 || pNum === pageCount) {
        onProgress?.(pNum, pageCount, `Lettura libro · pagina ${pNum}/${pageCount}`);
      }

      const page = await pdf.getPage(pNum);
      try {
        const viewport = page.getViewport({ scale: 1 });
        const pageH = Math.max(1, viewport.height);
        const textContent = await page.getTextContent();
        const styles = (textContent.styles ?? {}) as Record<
          string,
          { fontFamily?: string; ascent?: number }
        >;

        interface SpanItem {
          vx: number;
          vy: number;
          width: number;
          fontSize: number;
          str: string;
          isBold: boolean;
        }

        const lineBuckets: Array<{
          vy: number;
          maxFont: number;
          hasBold: boolean;
          parts: SpanItem[];
        }> = [];

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const str = item.str;
          if (!str) continue;
          const tx = item.transform;
          const rawX = tx ? Number(tx[4]) : 0;
          const rawY = tx ? Number(tx[5]) : 0;
          const [vx, vy] = viewport.convertToViewportPoint(rawX, rawY);
          const fontSize = Math.max(
            Number(item.height || 0),
            tx ? Math.hypot(Number(tx[0]), Number(tx[1])) : 10,
          );
          const width = Math.max(0, Number(item.width || 0));
          const fontName = 'fontName' in item ? String(item.fontName ?? '') : '';
          const fontFamily = styles[fontName]?.fontFamily ?? '';
          const isBold = /bold|black|heavy|demi|semi/i.test(`${fontName} ${fontFamily}`);

          let bucket = lineBuckets.find(
            (b) => Math.abs(b.vy - vy) <= Math.max(3.5, fontSize * 0.45),
          );
          if (!bucket) {
            bucket = { vy, maxFont: fontSize, hasBold: isBold, parts: [] };
            lineBuckets.push(bucket);
          }
          bucket.maxFont = Math.max(bucket.maxFont, fontSize);
          if (isBold) bucket.hasBold = true;
          bucket.parts.push({ vx, vy, width, fontSize, str, isBold });
        }

        // Visual top-to-bottom order (smaller viewport vy = higher on page)
        lineBuckets.sort((a, b) => a.vy - b.vy);

        const lines: ExtractedLine[] = [];
        for (const b of lineBuckets) {
          b.parts.sort((p1, p2) => p1.vx - p2.vx);
          let colText = '';
          let hasColumnGap = false;
          let prevRight = b.parts[0]!.vx;

          for (let k = 0; k < b.parts.length; k++) {
            const p = b.parts[k]!;
            if (k > 0) {
              const gap = p.vx - prevRight;
              const refFont = Math.max(6, p.fontSize);
              if (gap > refFont * 1.45) {
                hasColumnGap = true;
                if (!colText.endsWith('  ')) colText += '   ';
              } else if (gap > Math.max(1.2, refFont * 0.14)) {
                if (!colText.endsWith(' ') && !p.str.startsWith(' ')) {
                  colText += ' ';
                }
              }
            }
            colText += p.str;
            prevRight = Math.max(prevRight, p.vx + p.width);
          }

          const rawColumnText = colText.trim();
          const cleanText = rawColumnText.replace(/\s+/g, ' ').trim();
          if (!cleanText) continue;

          const yNorm = Math.max(0, Math.min(1, b.vy / pageH));
          lines.push({
            text: cleanText,
            rawColumnText,
            fontSize: Number(b.maxFont.toFixed(1)),
            yNorm: Number(yNorm.toFixed(3)),
            isBold: b.hasBold,
            hasColumnGap,
          });
        }

        const fullText = lines.map((l) => l.text).join('\n');
        const words = tokenizeContentWords(fullText);
        totalWords += words.length;

        const topHeading = lines.find((l) => l.yNorm <= 0.38 && l.text.length >= 2)?.text ?? null;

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

      if (pNum % 10 === 0) {
        await yieldToMainThread();
      }
    }

    const structure = analyzePageTextsIntoChapters(pages, pageDimensions, rawOutlines);
    const tocEntriesCount = extractPrintedTocEntries(pages).length;

    return {
      pageCount,
      hasDigitalText: totalWords >= 20,
      totalWords,
      pages,
      ...structure,
      diagnostics: {
        workerFallbackUsed,
        outlinesFound: rawOutlines.length,
        tocEntriesFound: tocEntriesCount,
        ocrScanned: false,
      },
    };
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}

/**
 * On-device OCR Book Reader for SCANNED image-only PDF books (0 selectable digital text).
 * Phase 1: Fast OCR of front & back pages to read the printed Table of Contents (Indice).
 * Phase 2: If no Indice is found, OCRs ONLY the top 34% heading strip of pages to detect
 * printed chapter headings rapidly without running out of mobile RAM.
 */
export async function scanScannedPdfBookWithOcr(
  pdfBytes: Uint8Array,
  language: OcrLanguage = 'ita+eng',
  onProgress?: (percent: number, message: string) => void,
  signal?: AbortSignal,
): Promise<BookAnalysis> {
  if (typeof document === 'undefined') {
    throw new Error('La scansione OCR dei PDF immagine richiede un browser.');
  }

  const { loadingTask, pdf, workerFallbackUsed } = await openPdfJsWithFallback(pdfBytes);

  const renderPageStripToJpeg = async (
    pNum: number,
    cropTopFraction: number,
    scale: number,
  ): Promise<{ bytes: Uint8Array; width: number; height: number }> => {
    const page = await pdf.getPage(pNum);
    const canvas = document.createElement('canvas');
    try {
      const viewport = page.getViewport({ scale });
      const targetH = Math.max(80, Math.round(viewport.height * cropTopFraction));
      canvas.width = Math.round(viewport.width);
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D non disponibile');
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, viewport, canvas } as Parameters<
        typeof page.render
      >[0]).promise;

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Errore codifica pagina OCR'))),
          'image/jpeg',
          0.82,
        );
      });
      return {
        bytes: new Uint8Array(await blob.arrayBuffer()),
        width: canvas.width,
        height: canvas.height,
      };
    } finally {
      page.cleanup();
      releaseCanvas(canvas);
    }
  };

  const ocrTextToPageRecord = (pageNumber: number, rawText: string, maxYNorm: number): PageTextRecord => {
    const rawLines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const lines: ExtractedLine[] = rawLines.map((line, idx) => ({
      text: line.replace(/\s+/g, ' '),
      rawColumnText: line,
      fontSize: idx < 3 ? 16 : 11,
      yNorm: Number((((idx + 0.5) / Math.max(1, rawLines.length)) * maxYNorm).toFixed(3)),
      isBold: idx < 2,
      hasColumnGap: /\s{2,}|\.{2,}/.test(line),
    }));
    const fullText = lines.map((l) => l.text).join('\n');
    const words = tokenizeContentWords(fullText);
    return {
      pageNumber,
      text: fullText,
      lines,
      topHeading: lines[0]?.text ?? null,
      keywords: words.slice(0, 12),
      wordCount: words.length,
    };
  };

  try {
    const pageCount = pdf.numPages;
    const pagesMap = new Map<number, PageTextRecord>();

    // Phase 1: Scan front (1..10) & back (last 8) full pages for a printed Indice / Sommario
    const tocScanPages: number[] = [];
    for (let p = 1; p <= Math.min(pageCount, 10); p++) tocScanPages.push(p);
    if (pageCount > 14) {
      for (let p = Math.max(11, pageCount - 7); p <= pageCount; p++) tocScanPages.push(p);
    }

    for (let i = 0; i < tocScanPages.length; i++) {
      if (signal?.aborted) break;
      const pNum = tocScanPages[i]!;
      onProgress?.(
        Math.round(((i + 1) / Math.max(1, tocScanPages.length)) * 35),
        `OCR ricerca Indice · pagina ${pNum}/${pageCount}`,
      );
      const img = await renderPageStripToJpeg(pNum, 1.0, 1.15);
      const ocr = await runOcrOnImage(img.bytes, 'image/jpeg', img.width, img.height, language);
      pagesMap.set(pNum, ocrTextToPageRecord(pNum, ocr.text, 1.0));
      await yieldToMainThread();
    }

    // Build initial array and check if printed Indice was already found!
    const buildCurrentPages = (): PageTextRecord[] =>
      Array.from({ length: pageCount }, (_, i) => {
        const pNum = i + 1;
        return (
          pagesMap.get(pNum) ?? {
            pageNumber: pNum,
            text: '',
            lines: [],
            topHeading: null,
            keywords: [],
            wordCount: 0,
          }
        );
      });

    let currentPages = buildCurrentPages();
    const tocEntries = extractPrintedTocEntries(currentPages);
    if (tocEntries.length >= 2) {
      // Calibrate offset by OCRing top strip of 2 candidate pages around first chapter
      const firstPrinted = tocEntries[0]!.printedPage;
      const probes = [firstPrinted, firstPrinted + 2, firstPrinted + 4, firstPrinted + 6].filter(
        (p) => p >= 1 && p <= pageCount && !pagesMap.has(p),
      );
      for (const pNum of probes.slice(0, 3)) {
        if (signal?.aborted) break;
        onProgress?.(55, `Calibrazione pagina Indice · pag. ${pNum}/${pageCount}`);
        const img = await renderPageStripToJpeg(pNum, 0.36, 1.15);
        const ocr = await runOcrOnImage(img.bytes, 'image/jpeg', img.width, img.height, language);
        pagesMap.set(pNum, ocrTextToPageRecord(pNum, ocr.text, 0.36));
      }
      currentPages = buildCurrentPages();
      const calibrated = calibratePrintedToc(tocEntries, currentPages);
      if (calibrated.length >= 2) {
        const structure = analyzePageTextsIntoChapters(currentPages);
        const totalWords = currentPages.reduce((acc, p) => acc + p.wordCount, 0);
        onProgress?.(100, `Trovati ${structure.chapters.length} capitoli dall'Indice OCR!`);
        return {
          pageCount,
          hasDigitalText: true,
          totalWords,
          pages: currentPages,
          ...structure,
          detectionMethod: 'ocr-scan',
          summary: `OCR completato sull'indice del libro scansionato: rilevati ${structure.chapters.length} capitoli.`,
          diagnostics: {
            workerFallbackUsed,
            outlinesFound: 0,
            tocEntriesFound: tocEntries.length,
            ocrScanned: true,
          },
        };
      }
    }

    // Phase 2: Fast top-35% heading strip OCR across remaining pages (up to 120 pages max per pass)
    const remaining: number[] = [];
    const stride = pageCount > 120 ? 2 : 1;
    for (let p = 1; p <= pageCount; p += stride) {
      if (!pagesMap.has(p)) remaining.push(p);
    }

    for (let i = 0; i < remaining.length; i++) {
      if (signal?.aborted) break;
      const pNum = remaining[i]!;
      onProgress?.(
        35 + Math.round(((i + 1) / Math.max(1, remaining.length)) * 62),
        `OCR intestazioni · pagina ${pNum}/${pageCount}`,
      );
      const img = await renderPageStripToJpeg(pNum, 0.35, 1.1);
      const ocr = await runOcrOnImage(img.bytes, 'image/jpeg', img.width, img.height, language);
      pagesMap.set(pNum, ocrTextToPageRecord(pNum, ocr.text, 0.35));
      await yieldToMainThread();
    }

    currentPages = buildCurrentPages();
    const structure = analyzePageTextsIntoChapters(currentPages);
    const totalWords = currentPages.reduce((acc, p) => acc + p.wordCount, 0);
    onProgress?.(100, 'Analisi OCR completata');

    return {
      pageCount,
      hasDigitalText: totalWords >= 10,
      totalWords,
      pages: currentPages,
      ...structure,
      detectionMethod: structure.chapters.length >= 2 ? 'ocr-scan' : structure.detectionMethod,
      summary:
        structure.chapters.length >= 2
          ? `OCR completato sul libro scansionato: trovati ${structure.chapters.length} capitoli.`
          : `OCR completato (${totalWords} parole lette su ${pageCount} pag.): usa la chat per cercare titoli o intervalli.`,
      diagnostics: {
        workerFallbackUsed,
        outlinesFound: 0,
        tocEntriesFound: tocEntries.length,
        ocrScanned: true,
      },
    };
  } finally {
    await terminateOcrWorker();
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup errors
    }
  }
}
