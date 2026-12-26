import type { ChapterSegment } from '../types';
import {
  normalizeSearchText,
  parseNumberToken,
  searchTopicSegmentsInPages,
  tokenizeContentWords,
  type BookAnalysis,
} from './pdfBookAnalyzer';
import { buildFixedChunkRanges, parseManualRanges } from './pdfSplitter';

export interface SplitChatContext {
  fileName: string;
  totalPages: number;
  detectedChapters: readonly ChapterSegment[];
  currentSelection: readonly ChapterSegment[];
  bookAnalysis: BookAnalysis | null;
}

export interface SplitChatResponse {
  reply: string;
  segments: ChapterSegment[] | null;
  /** True when the user asked to generate/extract/cut right away (triggers instant lossless split) */
  autoExecute: boolean;
  /** Quick follow-up chips suggested to the user */
  quickReplies: string[];
}

function expandSegmentPages(seg: ChapterSegment): number[] {
  if (seg.pageNumbers && seg.pageNumbers.length > 0) {
    return [...seg.pageNumbers];
  }
  const pages: number[] = [];
  for (let p = seg.startPage; p <= seg.endPage; p++) {
    pages.push(p);
  }
  return pages;
}

function combineSegmentsIntoSingle(
  segments: readonly ChapterSegment[],
  customTitle?: string,
): ChapterSegment {
  const allPages = [...new Set(segments.flatMap(expandSegmentPages))].sort((a, b) => a - b);
  const startPage = allPages[0] ?? 1;
  const endPage = allPages[allPages.length - 1] ?? startPage;
  const title =
    customTitle ||
    (segments.length <= 3
      ? segments.map((s) => s.title.split(/[—:-]/)[0]!.trim()).join(' + ')
      : `${segments.length} capitoli uniti`);

  return {
    id: `combined-${Date.now()}`,
    title: title.slice(0, 68),
    startPage,
    endPage,
    pageNumbers: allPages,
    reason: `Estratti insieme in 1 unico PDF (${allPages.length} pag.)`,
  };
}

function formatChapterListSummary(chapters: readonly ChapterSegment[]): string {
  return chapters
    .slice(0, 18)
    .map((ch, idx) => {
      const span =
        ch.pageNumbers && ch.pageNumbers.length > 0
          ? `${ch.pageNumbers.length} pag. (${ch.startPage}–${ch.endPage})`
          : ch.startPage === ch.endPage
            ? `pag. ${ch.startPage}`
            : `pag. ${ch.startPage}–${ch.endPage}`;
      return `${idx + 1}. ${ch.title} (${span})`;
    })
    .join('\n');
}

/**
 * Resolve requested chapter/context numbers (e.g. [1, 2] or [3, 4, 5]) against detected chapters.
 * Prioritizes explicit `chapterNumber` matches (so "Capitolo 1" skips "Introduzione"),
 * then falls back cleanly to 1-based ordinal position in the detected list.
 */
function resolveChaptersByNumbers(
  numbers: readonly number[],
  chapters: readonly ChapterSegment[],
): ChapterSegment[] {
  const result: ChapterSegment[] = [];
  const addedIds = new Set<string>();

  for (const num of numbers) {
    // 1) Exact chapterNumber metadata match
    let found = chapters.find((ch) => ch.chapterNumber === num);

    // 2) Title contains explicit number (e.g. "Cap. 2", "Contesto 2", "Sezione 2")
    if (!found) {
      const numRe = new RegExp(`\\b(?:cap\\.?|capitolo|chapter|parte|sezione|modulo|unit[àa]|lezione|contesto|sezione)\\s*${num}\\b`, 'i');
      found = chapters.find((ch) => numRe.test(ch.title));
    }

    // 3) Fallback to 1-based index position in detected chapters
    if (!found && num >= 1 && num <= chapters.length) {
      found = chapters[num - 1];
    }

    if (found && !addedIds.has(found.id)) {
      addedIds.add(found.id);
      result.push(found);
    }
  }

  return result;
}

/**
 * Extract all referenced chapter/context numbers from a natural-language prompt,
 * including ranges ("dal capitolo 2 al 5", "capitoli 1-3") and lists ("capitolo 1, 2 e 4", "cap. I e II").
 */
function extractRequestedChapterNumbers(prompt: string): number[] {
  const lower = prompt.toLowerCase();
  const nums: number[] = [];

  const pushUnique = (n: number | null) => {
    if (n !== null && n >= 1 && n <= 200 && !nums.includes(n)) {
      nums.push(n);
    }
  };

  // A) Chapter ranges: "dal capitolo 2 al 5", "capitoli 1-3", "da cap 2 a cap 4", "contesti dal 1 al 3"
  const rangeRegex =
    /(?:dal\s+|da\s+)?(?:capitol[oi]|cap\.?|chapters?|ch\.?|part[ei]|sezion[ei]|modul[oi]|unit[àa]|lezion[ei]|contest[oi])\s*(?:dal\s+|da\s+)?(\d{1,3}|[ivxl]{1,5}|primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|nono|decimo)\s*(?:al|a|fino al|fino a|[-–—])\s*(?:(?:capitol[oi]|cap\.?|chapters?|part[ei]|sezion[ei]|contest[oi])\s*)?(\d{1,3}|[ivxl]{1,5}|primo|secondo|terzo|quarto|quinto|sesto|settimo|ottavo|nono|decimo)\b/gi;

  for (const m of lower.matchAll(rangeRegex)) {
    const start = m[1] ? parseNumberToken(m[1]) : null;
    const end = m[2] ? parseNumberToken(m[2]) : null;
    if (start !== null && end !== null && end >= start && end - start <= 60) {
      for (let n = start; n <= end; n++) pushUnique(n);
    }
  }

  // B) Explicit keyword + list of numbers: "capitolo 1 e 2", "capitoli 1, 3 e 5", "capitolo 1 e capitolo 2", "contesto 2"
  const listClauseRegex =
    /\b(?:capitol[oi]|cap\.?|chapters?|ch\.?|part[ei]|sezion[ei]|modul[oi]|unit[àa]|lezion[ei]|contest[oi])\s+((?:(?:(?:capitol[oi]|cap\.?|chapter|parte|sezione|contesto)\s+)?(?:\d{1,3}|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|settimo|ottavo|nono|decimo|[ivx]{1,4})(?:\s*(?:,|e|ed|and|&|\+)\s*(?:(?:il|lo|la|del|dello|della|i|gli|le)\s+)?(?:(?:capitol[oi]|cap\.?|chapter|parte|sezione|contesto)\s+)?(?:\d{1,3}|primo|prima|secondo|seconda|terzo|terza|quarto|quarta|quinto|quinta|sesto|settimo|ottavo|nono|decimo|[ivx]{1,4}))*))/gi;

  for (const m of lower.matchAll(listClauseRegex)) {
    const clause = m[1] ?? '';
    const tokens = clause
      .replace(/\b(?:capitol[oi]|cap\.?|chapter|parte|sezione|contesto|il|lo|la|del|dello|della|i|gli|le)\b/gi, ' ')
      .split(/[\s,+&]+|\be\b|\bed\b|\band\b/i)
      .map((t) => t.trim())
      .filter(Boolean);
    for (const tok of tokens) {
      pushUnique(parseNumberToken(tok));
    }
  }

  return nums;
}

/**
 * Extract explicit page ranges when the user explicitly asks by page numbers
 * (e.g. "dalla pagina 12 alla 35", "pagine 1-10 e 25-40", "solo pag 5").
 */
function extractExplicitPageSegments(prompt: string, totalPages: number): ChapterSegment[] {
  const lower = prompt.toLowerCase();
  if (!/\b(?:pagin[ae]|pag\.?|pp\.?|pages?|fogl[io])\b/.test(lower)) {
    return [];
  }
  // Don't misinterpret "ogni 10 pagine" as a page range
  if (/\bogni\s+\d+\s+pag/.test(lower)) return [];

  const segments: ChapterSegment[] = [];

  // Pattern 1: "dalla pagina X alla Y" / "da pag X a Y"
  const fromToRe =
    /(?:dalla|da)\s+(?:pagin[ae]|pag\.?|fogl[io])\s*(\d{1,4})\s+(?:alla|al|a|fino alla|fino a)\s*(?:(?:pagin[ae]|pag\.?|fogl[io])\s*)?(\d{1,4})\b/gi;
  for (const m of lower.matchAll(fromToRe)) {
    const s = Math.max(1, Math.min(totalPages, parseInt(m[1]!, 10)));
    const e = Math.max(s, Math.min(totalPages, parseInt(m[2]!, 10)));
    segments.push({
      id: `chat-pages-${segments.length + 1}`,
      title: `Pagine ${s}-${e}`,
      startPage: s,
      endPage: e,
      reason: 'Intervallo pagine richiesto in chat',
    });
  }

  if (segments.length > 0) return segments;

  // Pattern 2: "pagine 1-10, 20-30" or "pag. 5, 8-12"
  const afterPageKeyword = lower.match(/\b(?:pagin[ae]|pag\.?|pp\.?|pages?)\s*[:=]?\s*([0-9,\s\-–e&]+)/i);
  if (afterPageKeyword?.[1]) {
    const normalized = afterPageKeyword[1].replace(/\s+(?:e|ed|&|and)\s+/gi, ', ').trim();
    const parsed = parseManualRanges(normalized, totalPages);
    if (parsed.segments.length > 0) {
      return parsed.segments.map((seg, idx) => ({
        ...seg,
        id: `chat-range-${idx + 1}`,
        title: seg.startPage === seg.endPage ? `Pagina ${seg.startPage}` : `Pagine ${seg.startPage}-${seg.endPage}`,
        reason: 'Intervallo pagine richiesto in chat',
      }));
    }
  }

  return [];
}

/**
 * Find chapters whose title or top keywords match a user topic or named section
 * (e.g. "introduzione", "bibliografia", "fotosintesi", "termodinamica").
 */
function matchChaptersByTitleOrKeywords(
  query: string,
  chapters: readonly ChapterSegment[],
): ChapterSegment[] {
  const normQ = normalizeSearchText(query);
  const terms = tokenizeContentWords(query).filter(
    (t) =>
      ![
        'dammi', 'taglia', 'dividi', 'separa', 'estrai', 'crea', 'genera', 'voglio', 'vorrei',
        'solo', 'soltanto', 'pdf', 'libro', 'documento', 'file', 'unico', 'unito', 'uniti',
        'insieme', 'separati', 'subito', 'adesso', 'parla', 'parlano', 'riguarda', 'riguardano',
        'argomento', 'contesto', 'sezione', 'sezioni', 'capitolo', 'capitoli', 'parte', 'parti',
        'tranne', 'escludi', 'senza', 'aggiungi', 'togli', 'rimuovi', 'mostra',
      ].includes(t),
  );

  if (terms.length === 0) return [];

  const matched: Array<{ ch: ChapterSegment; score: number }> = [];
  for (const ch of chapters) {
    const normTitle = normalizeSearchText(ch.title);
    const normKws = (ch.keywords ?? []).map(normalizeSearchText);
    let score = 0;

    for (const term of terms) {
      if (normTitle.includes(term)) {
        score += 3;
      } else if (normKws.some((k) => k.includes(term) || term.includes(k))) {
        score += 2;
      }
    }
    if (normTitle.length >= 4 && normQ.includes(normTitle)) {
      score += 4;
    }

    if (score > 0) {
      matched.push({ ch, score });
    }
  }

  if (matched.length === 0) return [];
  const maxScore = Math.max(...matched.map((m) => m.score));
  return matched
    .filter((m) => m.score >= Math.max(2, maxScore * 0.5))
    .map((m) => m.ch);
}

/**
 * Build smart quick-reply chips tailored to the actual detected chapters/contexts of the loaded book.
 */
export function buildInitialChatQuickReplies(
  chapters: readonly ChapterSegment[],
  hasDigitalText: boolean,
): string[] {
  const chips: string[] = [];
  if (chapters.length >= 2) {
    const firstNum = chapters.find((c) => c.chapterNumber === 1)?.chapterNumber;
    const secondNum = chapters.find((c) => c.chapterNumber === 2)?.chapterNumber;
    if (firstNum && secondNum) {
      chips.push('Dammi solo il Capitolo 1 e Capitolo 2');
      chips.push('Un unico PDF con Capitolo 1 e 2');
    } else {
      chips.push(`Solo ${chapters[0]!.title.slice(0, 24)}`);
      chips.push('Dammi solo le prime 2 sezioni');
    }
    chips.push('Taglia tutti i capitoli');
    chips.push('Mostra indice completo');
  } else {
    chips.push('Mostra analisi documento');
    if (hasDigitalText) {
      chips.push('Dividi in 3 parti uguali');
    } else {
      chips.push('Pagine 1-10 e 11-20');
    }
  }
  return chips;
}

/**
 * Build the welcoming assistant greeting after analyzing a PDF book or photo batch.
 */
export function buildBookWelcomeMessage(
  fileName: string,
  totalPages: number,
  chapters: readonly ChapterSegment[],
  bookAnalysis: BookAnalysis | null,
): string {
  const header = `Ho analizzato **${fileName}** (${totalPages} pagine).`;
  if (chapters.length >= 2) {
    const methodLabel =
      bookAnalysis?.detectionMethod === 'outlines'
        ? "dall'indice del PDF"
        : bookAnalysis?.detectionMethod === 'headings'
          ? 'leggendo i titoli nel testo'
          : bookAnalysis?.detectionMethod === 'toc'
            ? "dall'indice stampato"
            : bookAnalysis?.detectionMethod === 'context'
              ? 'analizzando i cambi di contesto e argomento'
              : 'dalla struttura delle pagine';
    return `${header}\nHo individuato **${chapters.length} sezioni** (${methodLabel}):\n${formatChapterListSummary(chapters)}\n\nScrivimi quali vuoi estrarre (es. *"solo il Capitolo 1 e 2"*, *"un unico PDF con Capitolo 1 e 3"*, oppure un argomento da cercare nel testo).`;
  }

  if (bookAnalysis && !bookAnalysis.hasDigitalText) {
    return `${header}\nQuesto file sembra una scansione senza testo digitale incorporato. Puoi comunque dirmi gli intervalli da estrarre (es. *"dalla pagina 1 alla 15 e dalla 16 alla 30"* oppure *"dividi in 4 parti"*).`;
  }

  return `${header}\nNon ho trovato intestazioni di capitolo separate: il documento ha un argomento continuo. Puoi chiedermi di cercare una parola/tema nel testo (es. *"estrai le pagine che parlano di..."*) oppure indicare qualsiasi intervallo di pagine.`;
}

/**
 * 100% On-Device Conversational Split PDF Assistant.
 * Understands flexible chapter requests, exclusions, combined single-PDF requests,
 * context/topic searches across the entire book text, page ranges, and follow-up edits.
 */
export function processSplitChatMessage(
  rawMessage: string,
  ctx: SplitChatContext,
): SplitChatResponse {
  const msg = rawMessage.trim();
  const lower = msg.toLowerCase();
  const { detectedChapters, currentSelection, totalPages, bookAnalysis } = ctx;

  if (!msg) {
    return {
      reply: 'Scrivimi quali capitoli, argomenti o pagine vuoi estrarre dal documento.',
      segments: null,
      autoExecute: false,
      quickReplies: buildInitialChatQuickReplies(detectedChapters, Boolean(bookAnalysis?.hasDigitalText)),
    };
  }

  const wantsSingleMergedPdf =
    /\b(?:unico\s+pdf|solo\s+pdf|un\s+pdf\s+unico|insieme|unisci|uniscili|combinati|in\s+un\s+solo\s+file)\b/.test(
      lower,
    );
  const wantsInfoOnly =
    /\b(?:mostra|elenca|lista|quali\s+capitoli|che\s+capitoli|indice|sommario|cosa\s+hai\s+trovato|analizza)\b/.test(
      lower,
    ) && !/\b(?:taglia|estrai|dammi|crea|genera|dividi|separa|scarica)\b/.test(lower);
  const wantsExclude = /\b(?:tranne|escludi|eccetto|senza\s+(?:il|la|i|le|capitolo|introduzione|bibliografia)|togli|rimuovi)\b/.test(
    lower,
  );
  const wantsAdd = /\b(?:aggiungi|includi\s+anche|metti\s+anche|pi[uù]\s+anche)\b/.test(lower);
  const wantsAll = /\b(?:tutti\s+i\s+capitoli|tutte\s+le\s+sezioni|tutti\s+i\s+contesti|tutto\s+il\s+libro|dividi\s+tutto|taglia\s+tutto)\b/.test(
    lower,
  );

  // 1) Pure informational query: show detected structure / TOC
  if (wantsInfoOnly) {
    if (detectedChapters.length >= 2) {
      return {
        reply: `Ecco le **${detectedChapters.length} sezioni** trovate in **${ctx.fileName}** (${totalPages} pag.):\n${formatChapterListSummary(detectedChapters)}\n\nDimmi quali vuoi estrarre (anche solo 1 o 2 specifici).`,
        segments: null,
        autoExecute: false,
        quickReplies: buildInitialChatQuickReplies(detectedChapters, Boolean(bookAnalysis?.hasDigitalText)),
      };
    }
    return {
      reply: `In **${ctx.fileName}** (${totalPages} pag.) non risultano capitoli numerati distinti. Scrivimi un argomento da cercare nel testo o gli intervalli di pagine che vuoi tagliare.`,
      segments: null,
      autoExecute: false,
      quickReplies: ['Dividi in 2 parti', 'Dividi in 4 parti'],
    };
  }

  // 2) Conversational merge/separate on current selection ("uniscili in un unico PDF")
  if (
    wantsSingleMergedPdf &&
    currentSelection.length >= 2 &&
    extractRequestedChapterNumbers(msg).length === 0 &&
    extractExplicitPageSegments(msg, totalPages).length === 0 &&
    !wantsAll
  ) {
    const merged = combineSegmentsIntoSingle(currentSelection);
    return {
      reply: `Perfetto! Ho unito le ${currentSelection.length} sezioni selezionate in **1 unico PDF**: **${merged.title}** (${merged.pageNumbers?.length ?? 0} pagine totali). Sto generando il file.`,
      segments: [merged],
      autoExecute: true,
      quickReplies: ['Taglia tutti i capitoli', 'Mostra indice completo'],
    };
  }

  // 3) Explicit "every N pages" or "divide into K equal parts" (ONLY when user asks!)
  const everyNMatch = lower.match(/\bogni\s+(\d{1,3})\s*(?:pagin[ae]|pag\.?|fogl[io])/);
  if (everyNMatch?.[1]) {
    const step = Math.max(1, Math.min(totalPages, parseInt(everyNMatch[1], 10)));
    const chunks = buildFixedChunkRanges(totalPages, step);
    return {
      reply: `Divido **${ctx.fileName}** ogni **${step} pagine**: otterrai **${chunks.length} PDF**.\n${formatChapterListSummary(chunks)}`,
      segments: chunks,
      autoExecute: true,
      quickReplies: ['Taglia tutti i capitoli', 'Mostra indice completo'],
    };
  }

  const equalPartsMatch = lower.match(/\bin\s+(\d{1,2})\s*(?:part[ei]|blocch[io]|file|pdf|pezzi)\b/);
  if (equalPartsMatch?.[1]) {
    const parts = Math.max(2, Math.min(totalPages, parseInt(equalPartsMatch[1], 10)));
    const step = Math.ceil(totalPages / parts);
    const chunks = buildFixedChunkRanges(totalPages, step);
    return {
      reply: `Divido le ${totalPages} pagine in **${chunks.length} parti bilanciate**:\n${formatChapterListSummary(chunks)}`,
      segments: chunks,
      autoExecute: true,
      quickReplies: ['Taglia tutti i capitoli', 'Mostra indice completo'],
    };
  }

  // 4) Explicit page ranges ("dalla pagina 12 alla 48", "pagine 1-10 e 25-32")
  const explicitPages = extractExplicitPageSegments(msg, totalPages);
  if (explicitPages.length > 0) {
    const finalSegs =
      wantsSingleMergedPdf && explicitPages.length > 1
        ? [combineSegmentsIntoSingle(explicitPages)]
        : explicitPages;
    return {
      reply: `Estraggo gli intervalli richiesti:\n${formatChapterListSummary(finalSegs)}`,
      segments: finalSegs,
      autoExecute: true,
      quickReplies:
        finalSegs.length > 1
          ? ['Uniscili in un unico PDF', 'Mostra indice completo']
          : ['Mostra indice completo'],
    };
  }

  // 5) "First / Last / First N chapters" shortcuts
  const firstNMatch = lower.match(/\bprim[ei]\s+(\d{1,2})\s*(?:capitol[oi]|sezion[ei]|contest[oi]|part[ei])\b/);
  if (firstNMatch?.[1] && detectedChapters.length > 0) {
    const count = Math.max(1, Math.min(detectedChapters.length, parseInt(firstNMatch[1], 10)));
    const picked = detectedChapters.slice(0, count);
    const finalSegs = wantsSingleMergedPdf ? [combineSegmentsIntoSingle(picked)] : picked;
    return {
      reply: `Ho selezionato le prime **${picked.length} sezioni**:\n${formatChapterListSummary(finalSegs)}`,
      segments: finalSegs,
      autoExecute: true,
      quickReplies: ['Uniscili in un unico PDF', 'Taglia tutti i capitoli'],
    };
  }

  const wantsFirst = /\b(?:primo|prima)\s+(?:capitolo|sezione|contesto|parte)\b/.test(lower);
  const wantsLast = /\b(?:ultimo|ultima)\s+(?:capitolo|sezione|contesto|parte)\b/.test(lower);
  if ((wantsFirst || wantsLast) && detectedChapters.length > 0 && extractRequestedChapterNumbers(msg).length === 0) {
    const picked: ChapterSegment[] = [];
    if (wantsFirst) picked.push(detectedChapters[0]!);
    if (wantsLast && detectedChapters.length > 1) {
      const last = detectedChapters[detectedChapters.length - 1]!;
      if (!picked.some((p) => p.id === last.id)) picked.push(last);
    }
    const finalSegs = wantsSingleMergedPdf && picked.length > 1 ? [combineSegmentsIntoSingle(picked)] : picked;
    return {
      reply: `Estraggo quanto richiesto:\n${formatChapterListSummary(finalSegs)}`,
      segments: finalSegs,
      autoExecute: true,
      quickReplies: ['Uniscili in un unico PDF', 'Mostra indice completo'],
    };
  }

  // 6) Requested specific chapter/context numbers (e.g. "solo Capitolo 1 e Capitolo 2", "cap 3-5")
  const requestedNums = extractRequestedChapterNumbers(msg);
  if (requestedNums.length > 0) {
    const resolved = resolveChaptersByNumbers(requestedNums, detectedChapters);

    if (wantsExclude) {
      const basePool = currentSelection.length > 0 && !wantsAll ? currentSelection : detectedChapters;
      const excludedIds = new Set(resolved.map((r) => r.id));
      const remaining = basePool.filter((ch) => !excludedIds.has(ch.id));
      if (remaining.length > 0) {
        return {
          reply: `Ho rimosso ${resolved.map((r) => `**${r.title}**`).join(', ')}. Restano **${remaining.length} sezioni**:\n${formatChapterListSummary(remaining)}`,
          segments: remaining,
          autoExecute: true,
          quickReplies: ['Uniscili in un unico PDF', 'Taglia tutti i capitoli'],
        };
      }
    }

    if (wantsAdd && resolved.length > 0) {
      const combined = [...currentSelection];
      for (const r of resolved) {
        if (!combined.some((c) => c.id === r.id)) combined.push(r);
      }
      combined.sort((a, b) => a.startPage - b.startPage);
      return {
        reply: `Ho aggiunto ${resolved.map((r) => `**${r.title}**`).join(', ')}. Selezione aggiornata (**${combined.length} PDF**):\n${formatChapterListSummary(combined)}`,
        segments: combined,
        autoExecute: true,
        quickReplies: ['Uniscili in un unico PDF', 'Mostra indice completo'],
      };
    }

    if (resolved.length > 0) {
      const finalSegs =
        wantsSingleMergedPdf && resolved.length > 1
          ? [combineSegmentsIntoSingle(resolved)]
          : resolved;
      const modeNote =
        wantsSingleMergedPdf && resolved.length > 1
          ? 'uniti in **1 unico PDF**'
          : finalSegs.length === 1
            ? 'in **1 PDF dedicato**'
            : `in **${finalSegs.length} PDF separati** (solo questi capitoli, nessun altro intervallo)`;
      return {
        reply: `Trovati! Estraggo ${modeNote}:\n${formatChapterListSummary(finalSegs)}`,
        segments: finalSegs,
        autoExecute: true,
        quickReplies:
          finalSegs.length > 1
            ? ['Uniscili in un unico PDF', 'Mostra indice completo']
            : ['Taglia tutti i capitoli', 'Mostra indice completo'],
      };
    }

    return {
      reply: `Nel libro ho trovato ${detectedChapters.length} sezioni, ma non ho trovato il numero richiesto (${requestedNums.join(', ')}). Ecco l'indice rilevato:\n${formatChapterListSummary(detectedChapters)}`,
      segments: null,
      autoExecute: false,
      quickReplies: buildInitialChatQuickReplies(detectedChapters, Boolean(bookAnalysis?.hasDigitalText)),
    };
  }

  // 7) "All chapters" (optionally with title exclusion: "tutti tranne bibliografia e introduzione")
  if (wantsAll && detectedChapters.length > 0) {
    if (wantsExclude) {
      const exclPart = msg.split(/\b(?:tranne|escludi|eccetto|senza)\b/i)[1] ?? '';
      const toExclude = matchChaptersByTitleOrKeywords(exclPart, detectedChapters);
      const exIds = new Set(toExclude.map((e) => e.id));
      const kept = detectedChapters.filter((c) => !exIds.has(c.id));
      if (kept.length > 0 && toExclude.length > 0) {
        return {
          reply: `Estraggo tutti i capitoli escludendo ${toExclude.map((e) => `**${e.title}**`).join(', ')} (**${kept.length} PDF**):\n${formatChapterListSummary(kept)}`,
          segments: kept,
          autoExecute: true,
          quickReplies: ['Uniscili in un unico PDF', 'Mostra indice completo'],
        };
      }
    }

    return {
      reply: `Perfetto! Preparo **tutti i ${detectedChapters.length} capitoli/contesti** rilevati:\n${formatChapterListSummary(detectedChapters)}`,
      segments: [...detectedChapters],
      autoExecute: true,
      quickReplies: ['Mostra indice completo'],
    };
  }

  // 8) Match by section title, topic, or context keywords (both chapters & full-text search!)
  if (wantsExclude) {
    const exclPart = msg.split(/\b(?:tranne|escludi|eccetto|senza|togli|rimuovi)\b/i)[1] ?? msg;
    const toExclude = matchChaptersByTitleOrKeywords(exclPart, currentSelection.length > 0 ? currentSelection : detectedChapters);
    if (toExclude.length > 0) {
      const basePool = currentSelection.length > 0 ? currentSelection : detectedChapters;
      const exIds = new Set(toExclude.map((e) => e.id));
      const kept = basePool.filter((c) => !exIds.has(c.id));
      if (kept.length > 0) {
        return {
          reply: `Ho escluso ${toExclude.map((e) => `**${e.title}**`).join(', ')}. Restano **${kept.length} sezioni**:\n${formatChapterListSummary(kept)}`,
          segments: kept,
          autoExecute: true,
          quickReplies: ['Uniscili in un unico PDF', 'Mostra indice completo'],
        };
      }
    }
  }

  const titleMatches = matchChaptersByTitleOrKeywords(msg, detectedChapters);
  if (titleMatches.length > 0) {
    const finalSegs =
      wantsSingleMergedPdf && titleMatches.length > 1
        ? [combineSegmentsIntoSingle(titleMatches)]
        : titleMatches;
    return {
      reply: `Ho trovato ${titleMatches.length === 1 ? 'questa sezione' : `queste **${titleMatches.length} sezioni**`} corrispondenti alla tua richiesta:\n${formatChapterListSummary(finalSegs)}`,
      segments: finalSegs,
      autoExecute: true,
      quickReplies:
        finalSegs.length > 1
          ? ['Uniscili in un unico PDF', 'Mostra indice completo']
          : ['Taglia tutti i capitoli', 'Mostra indice completo'],
    };
  }

  // 9) Full-text context search across every page of the PDF book!
  if (bookAnalysis && bookAnalysis.pages.length > 0 && bookAnalysis.hasDigitalText) {
    // Strip conversational boilerplate to isolate the actual subject/topic words
    const topicPhrase = msg
      .replace(
        /\b(?:dammi|taglia|dividi|separa|estrai|crea|genera|voglio|vorrei|solo|soltanto|il|lo|la|i|gli|le|un|una|unico|pdf|libro|documento|file|che|parla|parlano|riguarda|riguardano|parte|parti|sezione|sezioni|pagine|pagina|argomento|contesto|sul|sulla|sullo|sui|sugli|sulle|di|del|della|dei|delle|su|per|con|in)\b/gi,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim();

    if (topicPhrase.length >= 3) {
      const topicSegments = searchTopicSegmentsInPages(bookAnalysis.pages, topicPhrase);
      if (topicSegments.length > 0) {
        const finalSegs =
          wantsSingleMergedPdf && topicSegments.length > 1
            ? [combineSegmentsIntoSingle(topicSegments, `Argomento: ${topicPhrase}`)]
            : topicSegments;
        return {
          reply: `Ho analizzato tutte le ${totalPages} pagine cercando **"${topicPhrase}"** e ho trovato **${topicSegments.length} ${topicSegments.length === 1 ? 'blocco' : 'blocchi'} di contesto**:\n${formatChapterListSummary(finalSegs)}`,
          segments: finalSegs,
          autoExecute: true,
          quickReplies:
            finalSegs.length > 1
              ? ['Uniscili in un unico PDF', 'Mostra indice completo']
              : ['Mostra indice completo'],
        };
      }
    }
  }

  // 10) Bare numeric range fallback ("1-15, 20-40")
  const bareRanges = parseManualRanges(msg, totalPages);
  if (bareRanges.segments.length > 0) {
    return {
      reply: `Estraggo gli intervalli indicati:\n${formatChapterListSummary(bareRanges.segments)}`,
      segments: bareRanges.segments,
      autoExecute: true,
      quickReplies: ['Uniscili in un unico PDF', 'Mostra indice completo'],
    };
  }

  return {
    reply: `Non ho trovato un capitolo o argomento corrispondente a "${msg}".\nProva a scrivere ad esempio:\n• *"Solo il Capitolo 1 e Capitolo 2"*\n• *"Un unico PDF con Capitolo 2 e 4"*\n• *"Estrai le pagine che parlano di [argomento]"*\n• *"Dalla pagina 10 alla 35"*`,
    segments: null,
    autoExecute: false,
    quickReplies: buildInitialChatQuickReplies(detectedChapters, Boolean(bookAnalysis?.hasDigitalText)),
  };
}
