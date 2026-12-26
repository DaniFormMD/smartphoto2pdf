import type { PdfConfig, VisualFilter } from '../types';

export interface ParsedCommandActions {
  applyFilterToAll?: VisualFilter;
  setCropAll?: boolean;
  rotateAllDegrees?: 90 | 180 | 270;
  triggerAutoOrder?: { useOcr: boolean };
  openSplitWith?: { mode: 'auto' | 'every-n'; everyN?: number };
  triggerExport?: boolean;
}

export interface NaturalCommandResult {
  nextConfig: PdfConfig;
  actions: ParsedCommandActions;
  appliedLabels: string[];
  hasChanges: boolean;
}

function extractQuotedOrPhrase(
  input: string,
  keywordPattern: RegExp,
): string | null {
  const match = input.match(keywordPattern);
  if (!match) return null;
  const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
  if (!raw) return null;
  return raw.replace(/^["'«]|["'»]$/g, '').trim();
}

/**
 * 100% On-Device Natural-Language PDF Instruction Parser (Italian & English).
 * Lets the user simply write how they want their PDF (format, orientation,
 * borderless fit, grid, filters, weight budget, title, watermark, password,
 * cover page, auto-order, split, and export) with zero server calls.
 */
export function parseNaturalPdfCommand(
  rawPrompt: string,
  current: PdfConfig,
): NaturalCommandResult {
  const prompt = rawPrompt.trim();
  if (!prompt) {
    return { nextConfig: current, actions: {}, appliedLabels: [], hasChanges: false };
  }

  const lower = prompt.toLowerCase();
  const next: PdfConfig = {
    ...current,
    watermark: { ...current.watermark },
    coverPage: { ...current.coverPage },
    signature: { ...current.signature },
    metadata: { ...current.metadata },
    compressor: { ...current.compressor },
    ocr: { ...current.ocr },
    encryption: { ...current.encryption },
  };
  const actions: ParsedCommandActions = {};
  const labels: string[] = [];

  // 1) Page format
  if (/\ba5\b/.test(lower)) {
    next.format = 'a5';
    labels.push('Formato A5');
  } else if (/\bletter\b|\blettera\b/.test(lower)) {
    next.format = 'letter';
    labels.push('Formato Letter');
  } else if (/\badatta\b|\bfit\b|\bformato foto\b|\bdimensione foto\b/.test(lower)) {
    next.format = 'fit';
    labels.push('Formato Adatta alla foto');
  } else if (/\ba4\b/.test(lower)) {
    next.format = 'a4';
    labels.push('Formato A4');
  }

  // 2) Orientation
  if (/\borizzontal[ei]\b|\blandscape\b/.test(lower)) {
    next.orientation = 'landscape';
    labels.push('Orizzontale');
  } else if (/\bvertical[ei]\b|\bportrait\b/.test(lower)) {
    next.orientation = 'portrait';
    labels.push('Verticale');
  } else if (/\borientamento auto|\bauto[- ]?orient/.test(lower)) {
    next.orientation = 'auto';
    labels.push('Orientamento Auto');
  }

  // 3) Image fitting & borders
  if (
    /\bsenza bord[io]\b|\bbord[io]\s*0\b|\bpieno schermo\b|\briempi\b|\bfull[- ]?bleed\b|\bborderless\b|\bzero bord[io]\b/.test(
      lower,
    )
  ) {
    next.imageFit = 'fill';
    next.marginMm = 0;
    labels.push('Senza bordi (0 mm · Riempi)');
  } else if (/\bmeno bord[io]\b|\badatta meglio\b|\banti[- ]?bord[io]\b/.test(lower)) {
    next.imageFit = 'smart';
    next.marginMm = Math.min(next.marginMm, 2);
    labels.push('Adatta Anti-Bordi');
  } else if (/\bnon tagliare\b|\bintera\b|\bcontain\b|\bmostra tutta\b/.test(lower)) {
    next.imageFit = 'contain';
    labels.push('Immagine intera (Contain)');
  }

  // Explicit margins in mm
  const marginMatch = lower.match(/\bmargin[ei]?\s*(?:di\s*)?(\d{1,2})\s*(?:mm)?\b/);
  if (marginMatch?.[1]) {
    const mm = Math.max(0, Math.min(30, parseInt(marginMatch[1], 10)));
    next.marginMm = mm;
    labels.push(`Margini ${mm} mm`);
  } else if (/\bsenza margin[ei]\b|\bmargin[ei]\s*zero\b/.test(lower)) {
    next.marginMm = 0;
    labels.push('Margini 0 mm');
  }

  // 4) Grid (1 / 2 / 4 photos per page)
  if (/\b(?:4|quattro)\s*(?:foto|immagini|pagin[ea])?\s*(?:per|a|su)\s*pagin[ae]\b|\b2x2\b|\bgriglia\s*4\b/.test(lower)) {
    next.photosPerPage = 4;
    labels.push('4 foto/pagina');
  } else if (/\b(?:2|due)\s*(?:foto|immagini|pagin[ea])?\s*(?:per|a|su)\s*pagin[ae]\b|\baffiancat[ei]\b|\balbum\b/.test(lower)) {
    next.photosPerPage = 2;
    labels.push('2 foto/pagina');
  } else if (/\b(?:1|una)\s*(?:foto|immagine)\s*(?:per|a|su)\s*pagin[ae]\b/.test(lower)) {
    next.photosPerPage = 1;
    labels.push('1 foto/pagina');
  }

  // 5) Visual profiles
  if (/\bbianco e nero\b|\bb\s*&\s*n\b|\bb\/n\b|\bmonocrom|\bstampa b/.test(lower)) {
    actions.applyFilterToAll = 'bw';
    labels.push('Filtro: B&N Stampa');
  } else if (/\bnitid[oaie]\b|\bscansion[ei]\b|\bpulisci\b|\btogli ombr|\bdocumento\b/.test(lower)) {
    actions.applyFilterToAll = 'document';
    labels.push('Filtro: Documento Nitido');
  } else if (/\bbilanciat[oaie]\b|\bmigliora colori\b/.test(lower)) {
    actions.applyFilterToAll = 'balanced';
    labels.push('Filtro: Foto Bilanciata');
  } else if (/\bcolori originali\b|\bfiltro originale\b|\bsenza filtr/.test(lower)) {
    actions.applyFilterToAll = 'original';
    labels.push('Filtro: Originale');
  }

  // 6) Weight budget (MB / GB) — only enabled when explicitly requested by user
  const gbMatch = lower.match(/(?:max|massimo|sotto|limite|fino a|peso)?\s*(\d+(?:[.,]\d+)?)\s*gb\b/);
  const mbMatch = lower.match(/(?:max|massimo|sotto|limite|fino a|peso|budget)?\s*(\d+(?:[.,]\d+)?)\s*mb\b/);
  if (gbMatch?.[1]) {
    const gb = parseFloat(gbMatch[1].replace(',', '.'));
    const mb = Math.min(1024, Math.max(10, Math.round(gb * 1024)));
    next.maxSizeBudgetMb = mb;
    labels.push(`Limite ${mb >= 1024 ? '1 GB' : `${mb} MB`}`);
  } else if (mbMatch?.[1]) {
    const mb = Math.min(1024, Math.max(0.3, Math.round(parseFloat(mbMatch[1].replace(',', '.')) * 10) / 10));
    next.maxSizeBudgetMb = mb;
    labels.push(`Limite ${mb} MB`);
  } else if (/\bsenza limite\b|\bpeso libero\b|\balta portata\b|\bno limite\b/.test(lower)) {
    next.maxSizeBudgetMb = null;
    labels.push('Limite peso disattivato');
  } else if (/\bcomprimi forte\b|\bcompressione massima\b|\bpeso minimo\b/.test(lower)) {
    next.quality = 0.56;
    next.maxLongEdge = 1400;
    next.compressor = {
      ...next.compressor,
      profile: 'extreme',
      imageScalePercent: 75,
      convertToGrayscale: true,
      stripMetadata: true,
    };
    labels.push('Compressore: Leggera B/N');
  } else if (/\blegger[oa]\b|\bcompatt[oa]\b|\bcomprimi\b|\bemail\b|\bmail\b|\bwhatsapp\b/.test(lower)) {
    next.quality = Math.min(next.quality, 0.68);
    next.maxLongEdge = Math.min(next.maxLongEdge, 1800);
    next.compressor = {
      ...next.compressor,
      profile: 'compact',
      imageScalePercent: 85,
    };
    labels.push('Compressore: Compatto');
  }

  // 7) Quality, resolution & compressor scale/grayscale
  const qualMatch = lower.match(/\bqualit[àa]\s*(\d{2,3})\s*%?/);
  if (qualMatch?.[1]) {
    const q = Math.max(20, Math.min(98, parseInt(qualMatch[1], 10)));
    next.quality = q / 100;
    next.compressor = { ...next.compressor, profile: 'custom' };
    labels.push(`Qualità ${q}%`);
  } else if (/\balta qualit[àa]\b|\bmassima qualit[àa]\b|\b4k\b/.test(lower)) {
    next.quality = 0.94;
    next.maxLongEdge = 4096;
    next.compressor = {
      ...next.compressor,
      profile: 'original',
      imageScalePercent: 100,
      convertToGrayscale: false,
    };
    labels.push('Alta qualità (4K)');
  }

  const scaleMatch = lower.match(/\bscala\s*(\d{2,3})\s*%/);
  if (scaleMatch?.[1]) {
    const sc = Math.max(40, Math.min(100, parseInt(scaleMatch[1], 10)));
    next.compressor = { ...next.compressor, profile: 'custom', imageScalePercent: sc };
    labels.push(`Scala ${sc}%`);
  }

  if (/\bscala di grigi\b|\bgrigi\b|\bgrayscale\b/.test(lower)) {
    next.compressor = { ...next.compressor, profile: 'custom', convertToGrayscale: true };
    labels.push('Compressore: Grigi');
  }

  const pxMatch = lower.match(/\b(1200|1400|1600|1800|2400|3200|4096)\s*px\b/);
  if (pxMatch?.[1]) {
    next.maxLongEdge = parseInt(pxMatch[1], 10);
    next.compressor = { ...next.compressor, profile: 'custom' };
    labels.push(`Risoluzione ${next.maxLongEdge} px`);
  }

  // 8) OCR
  if (/\bsenza ocr\b|\bno ocr\b|\bdisattiva ocr\b/.test(lower)) {
    next.ocr.enabled = false;
    labels.push('OCR disattivato');
  } else if (/\bocr\b|\bricercabil[ei]\b|\btesto selezionabile\b/.test(lower)) {
    next.ocr.enabled = true;
    if (/\binglese\b|\benglish\b|\beng\b/.test(lower) && !/\bitaliano\b|\bita\b/.test(lower)) {
      next.ocr.language = 'eng';
    } else if (/\bitaliano\b|\bita\b/.test(lower) && /\binglese\b|\beng\b/.test(lower)) {
      next.ocr.language = 'ita+eng';
    } else {
      next.ocr.language = 'ita+eng';
    }
    labels.push(`OCR (${next.ocr.language.toUpperCase()})`);
  }

  // 9) Background paper color
  if (/\bsfondo avorio\b|\bcarta avorio\b|\bsfondo crema\b/.test(lower)) {
    next.backgroundColor = '#FAF8F4';
    labels.push('Carta Avorio');
  } else if (/\bsfondo nero\b|\bsfondo scuro\b|\bsfondo carbone\b/.test(lower)) {
    next.backgroundColor = '#181715';
    labels.push('Sfondo Carbone');
  } else if (/\bsfondo grigio\b|\bsfondo pietra\b/.test(lower)) {
    next.backgroundColor = '#ECEAE4';
    labels.push('Carta Pietra');
  } else if (/\bsfondo bianco\b/.test(lower)) {
    next.backgroundColor = '#FFFFFF';
    labels.push('Carta Bianca');
  }

  // 10) EXIF caption & header/footer/page numbers
  if (/\bdata exif\b|\bcon data\b|\bdate scatto\b|\bdidascali[ae]\b/.test(lower)) {
    next.showExifCaption = true;
    labels.push('Data EXIF attiva');
  } else if (/\bsenza data\b|\bno exif\b/.test(lower)) {
    next.showExifCaption = false;
    labels.push('Senza data EXIF');
  }

  if (/\bsenza pi[eè] di pagina\b|\bno numeri di pagina\b|\bsenza numer/.test(lower)) {
    next.footerText = '';
    labels.push('Piè di pagina rimosso');
  } else if (/\bnumeri di pagina\b|\bnumera le pagine\b|\bnumerazione\b/.test(lower)) {
    next.footerText = 'Pagina {pagina} di {totale}';
    labels.push('Numeri di pagina');
  }

  // 11) Metadata Title, Author, Header, Watermark, Password, Cover
  const titleVal = extractQuotedOrPhrase(
    prompt,
    /\b(?:titolo|chiamalo|nome file|salvalo come)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^,.;\n]+))/i,
  );
  if (titleVal) {
    const cleanTitle = titleVal
      .replace(/\s+(?:con|in|senza|e\s+(?:ordina|taglia|dividi|esporta|scarica|password|filigrana|autore)).*$/i, '')
      .trim();
    if (cleanTitle) {
      next.metadata.title = cleanTitle;
      labels.push(`Titolo: "${cleanTitle}"`);
    }
  }

  const authorVal = extractQuotedOrPhrase(
    prompt,
    /\b(?:autore|author|firmato da)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^,.;\n]+))/i,
  );
  if (authorVal) {
    const cleanAuthor = authorVal.replace(/\s+(?:con|e\s+).*$/i, '').trim();
    if (cleanAuthor) {
      next.metadata.author = cleanAuthor;
      labels.push(`Autore: ${cleanAuthor}`);
    }
  }

  const headerVal = extractQuotedOrPhrase(
    prompt,
    /\b(?:intestazione|header)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^,.;\n]+))/i,
  );
  if (headerVal) {
    next.headerText = headerVal.trim();
    labels.push(`Intestazione: "${headerVal.trim()}"`);
  }

  if (/\bsenza filigrana\b|\bno watermark\b/.test(lower)) {
    next.watermark.enabled = false;
    labels.push('Filigrana disattivata');
  } else {
    const wmVal = extractQuotedOrPhrase(
      prompt,
      /\b(?:filigrana|watermark)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^\s,.;\n]+(?:\s+[^\s,.;\n]+)?))/i,
    );
    const cleanWm = wmVal
      ? wmVal
          .replace(/\s+(?:con|e|in|senza|password|pwd|titolo|autore|copertina|max|ordina|taglia)\b.*$/i, '')
          .trim()
      : '';
    if (cleanWm) {
      next.watermark.enabled = true;
      next.watermark.text = cleanWm.toUpperCase();
      labels.push(`Filigrana: ${cleanWm.toUpperCase()}`);
    } else if (/\bfiligrana\b|\bwatermark\b/.test(lower)) {
      next.watermark.enabled = true;
      labels.push(`Filigrana: ${next.watermark.text}`);
    }
  }

  if (/\bsenza password\b|\bno password\b|\btogli password\b/.test(lower)) {
    next.encryption.enabled = false;
    next.encryption.userPassword = '';
    labels.push('Password rimossa');
  } else {
    const pwdVal = extractQuotedOrPhrase(
      prompt,
      /\b(?:password|pwd|pass)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^\s,.;\n]+))/i,
    );
    if (pwdVal) {
      next.encryption.enabled = true;
      next.encryption.userPassword = pwdVal;
      labels.push('Password PDF impostata');
    }
  }

  if (/\bsenza copertina\b/.test(lower)) {
    next.coverPage.enabled = false;
    labels.push('Copertina disattivata');
  } else if (/\bcopertina\b|\bcover\b/.test(lower)) {
    const covVal = extractQuotedOrPhrase(
      prompt,
      /\b(?:copertina|cover)\s*[:=]?\s*(?:"([^"]+)"|'([^']+)'|([^,.;\n]+))/i,
    );
    const cleanCov = covVal
      ? covVal
          .replace(/^(?:e|con|senza)\b.*$/i, '')
          .replace(/\s+(?:con|senza|e\s+(?:ordina|taglia|dividi|esporta|filigrana|password|autore|titolo))\b.*$/i, '')
          .trim()
      : '';
    next.coverPage.enabled = true;
    next.coverPage.title = cleanCov || next.metadata.title;
    next.coverPage.author = next.metadata.author;
    labels.push(`Copertina: "${next.coverPage.title}"`);
  }

  // 12) Direct workspace actions
  if (/\bsenza ritaglio\b|\bno crop\b|\bdisattiva ritaglio\b/.test(lower)) {
    actions.setCropAll = false;
    labels.push('Ritaglio disattivato');
  } else if (/\bauto[- ]?crop\b|\britaglia tutt|\britaglio automatico\b/.test(lower)) {
    actions.setCropAll = true;
    labels.push('Auto-Crop attivato');
  }

  if (/\bruota.*180\b/.test(lower)) {
    actions.rotateAllDegrees = 180;
    labels.push('Ruota tutto 180°');
  } else if (/\bruota.*270\b|\bruota.*sinistra\b/.test(lower)) {
    actions.rotateAllDegrees = 270;
    labels.push('Ruota tutto 270°');
  } else if (/\bruota\b/.test(lower)) {
    actions.rotateAllDegrees = 90;
    labels.push('Ruota tutto 90°');
  }

  if (/\bordina\b|\briordina\b|\bmetti in ordine\b|\bin ordine\b/.test(lower)) {
    const deep = /\bocr\b|\bleggi\b|\bnumer[oi]\s*(?:di\s*)?pagin/.test(lower);
    actions.triggerAutoOrder = { useOcr: deep };
    labels.push(deep ? 'Riordino intelligente (OCR)' : 'Riordino automatico');
  }

  const splitEveryMatch = lower.match(/\b(?:taglia|dividi|separa).*?ogni\s*(\d{1,3})\s*pag/);
  if (splitEveryMatch?.[1]) {
    const n = Math.max(1, parseInt(splitEveryMatch[1], 10));
    actions.openSplitWith = { mode: 'every-n', everyN: n };
    labels.push(`Taglia ogni ${n} pagine`);
  } else if (/\b(?:taglia|dividi|separa)\b.*?(?:capitol|contesto|sezion)/.test(lower)) {
    actions.openSplitWith = { mode: 'auto' };
    labels.push('Taglia per capitoli');
  }

  if (/\besporta subito\b|\bcrea subito\b|\bscarica subito\b|\bgenera subito\b/.test(lower)) {
    actions.triggerExport = true;
    labels.push('Export immediato');
  }

  const hasChanges = labels.length > 0;
  if (hasChanges) {
    next.preset = 'custom';
  }

  return {
    nextConfig: next,
    actions,
    appliedLabels: labels,
    hasChanges,
  };
}
