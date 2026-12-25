import type { OcrLanguage, OcrPageResult, OcrWordBox } from '../types';

const OCR_CACHE_STORAGE_KEY = 'smartphoto2pdf_ocr_cached_langs_v1';

interface CachedOcrState {
  worker: import('tesseract.js').Worker | null;
  language: OcrLanguage | null;
}

const state: CachedOcrState = {
  worker: null,
  language: null,
};

/**
 * Return the list of OCR language packs already downloaded and cached on this device.
 */
export function getCachedOcrLanguages(): OcrLanguage[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OCR_CACHE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (v): v is OcrLanguage => v === 'ita' || v === 'eng' || v === 'ita+eng',
      );
    }
  } catch {
    // Ignore storage errors in private browsing modes
  }
  return [];
}

function markOcrLanguageCached(lang: OcrLanguage): void {
  if (typeof window === 'undefined') return;
  try {
    const existing = new Set<OcrLanguage>(getCachedOcrLanguages());
    existing.add(lang);
    if (lang === 'ita+eng') {
      existing.add('ita');
      existing.add('eng');
    }
    window.localStorage.setItem(OCR_CACHE_STORAGE_KEY, JSON.stringify([...existing]));
  } catch {
    // Ignore storage quota / private mode issues
  }
}

export function isOcrLanguageCached(lang: OcrLanguage): boolean {
  const cached = getCachedOcrLanguages();
  if (lang === 'ita+eng') {
    return cached.includes('ita+eng') || (cached.includes('ita') && cached.includes('eng'));
  }
  return cached.includes(lang);
}

/**
 * Lazy-load tesseract.js ONLY when the user actively enables OCR.
 * Keeps initial bundle and cold-start memory footprint minimal.
 */
async function ensureOcrWorker(
  language: OcrLanguage,
  onStatus?: (status: string, progress: number) => void,
): Promise<import('tesseract.js').Worker> {
  if (state.worker && state.language === language) {
    return state.worker;
  }

  if (state.worker) {
    await state.worker.terminate();
    state.worker = null;
    state.language = null;
  }

  onStatus?.('Caricamento motore OCR locale...', 0.05);
  const Tesseract = await import('tesseract.js');

  const worker = await Tesseract.createWorker(language, 1, {
    cacheMethod: 'write',
    logger: (msg) => {
      if (onStatus && typeof msg.progress === 'number') {
        const label =
          msg.status === 'loading language traineddata'
            ? `Download modello lingua (${language})...`
            : msg.status === 'recognizing text'
              ? 'Riconoscimento testo OCR...'
              : 'Inizializzazione OCR...';
        onStatus(label, msg.progress);
      }
    },
  });

  markOcrLanguageCached(language);
  state.worker = worker;
  state.language = language;
  return worker;
}

/**
 * Run on-device OCR on rendered image bytes and return normalized word bounding boxes
 * so the PDF engine can embed an invisible searchable text layer.
 */
export async function runOcrOnImage(
  imageBytes: Uint8Array,
  mimeType: string,
  imageWidth: number,
  imageHeight: number,
  language: OcrLanguage,
  onStatus?: (status: string, progress: number) => void,
): Promise<OcrPageResult> {
  const worker = await ensureOcrWorker(language, onStatus);
  const safeCopy = new Uint8Array(imageBytes.byteLength);
  safeCopy.set(imageBytes);
  const blob = new Blob([safeCopy], { type: mimeType });

  const result = await worker.recognize(blob, {}, { text: true, blocks: true });
  const words: OcrWordBox[] = [];
  const safeW = Math.max(1, imageWidth);
  const safeH = Math.max(1, imageHeight);

  if (result.data.blocks) {
    for (const block of result.data.blocks) {
      for (const paragraph of block.paragraphs) {
        for (const line of paragraph.lines) {
          for (const word of line.words) {
            const clean = word.text.trim();
            if (!clean) continue;
            const { x0, y0, x1, y1 } = word.bbox;
            words.push({
              text: clean,
              x: Math.max(0, Math.min(1, x0 / safeW)),
              y: Math.max(0, Math.min(1, y0 / safeH)),
              width: Math.max(0.002, Math.min(1, (x1 - x0) / safeW)),
              height: Math.max(0.005, Math.min(1, (y1 - y0) / safeH)),
            });
          }
        }
      }
    }
  }

  return {
    text: (result.data.text || '').trim(),
    words,
    confidence: Math.round(result.data.confidence || 0),
    language,
  };
}

/**
 * Terminate active Tesseract worker to free mobile RAM after export completes.
 */
export async function terminateOcrWorker(): Promise<void> {
  if (state.worker) {
    try {
      await state.worker.terminate();
    } catch {
      // Ignore termination errors
    }
    state.worker = null;
    state.language = null;
  }
}
