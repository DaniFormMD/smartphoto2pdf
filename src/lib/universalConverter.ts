import type { SourceFileKind } from '../types';
import { releaseCanvas, releaseImageBitmap } from './memoryGuard';

export interface ConvertedPageFile {
  file: File;
  sourceKind: SourceFileKind;
  detectedChapterTitle?: string | null;
}

export interface DocumentBlock {
  kind: 'h1' | 'h2' | 'h3' | 'paragraph' | 'bullet' | 'code' | 'rule';
  text: string;
}

/**
 * Full accept string for the unified mobile file picker:
 * Images (JPG, PNG, WEBP, HEIC, HEIF, AVIF, BMP, GIF, SVG, ICO)
 * + Office & Text documents (DOCX, XLSX, PPTX, PPT, CSV, TSV, MD, TXT, JSON, HTML, XML, PDF)
 */
export const UNIVERSAL_ACCEPT_ATTR = [
  'image/*',
  '.jpg,.jpeg,.png,.webp,.heic,.heif,.avif,.bmp,.gif,.svg,.ico',
  '.docx,.xlsx,.pptx,.ppt,.ppsx,.pps,.potx,.csv,.tsv,.md,.markdown,.txt,.log,.json,.html,.htm,.xml',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-powerpoint',
  'application/pdf,.pdf',
].join(',');

const IMAGE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'heic',
  'heif',
  'avif',
  'bmp',
  'gif',
  'ico',
]);

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx >= 0 ? fileName.slice(idx + 1).toLowerCase() : '';
}

export function classifyUploadedFile(
  file: File,
):
  | 'image'
  | 'svg'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'ppt'
  | 'csv'
  | 'markdown'
  | 'html'
  | 'text'
  | 'pdf'
  | 'unknown' {
  const ext = getFileExtension(file.name);
  const mime = (file.type || '').toLowerCase();

  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (ext === 'svg' || mime === 'image/svg+xml') return 'svg';
  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (
    ext === 'xlsx' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return 'xlsx';
  }
  if (
    ext === 'pptx' ||
    ext === 'ppsx' ||
    ext === 'potx' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.slideshow'
  ) {
    return 'pptx';
  }
  if (ext === 'ppt' || ext === 'pps' || mime === 'application/vnd.ms-powerpoint') {
    return 'ppt';
  }
  if (ext === 'csv' || ext === 'tsv' || mime === 'text/csv' || mime === 'text/tab-separated-values') {
    return 'csv';
  }
  if (ext === 'md' || ext === 'markdown' || mime === 'text/markdown') return 'markdown';
  if (ext === 'html' || ext === 'htm' || mime === 'text/html') return 'html';
  if (
    ext === 'txt' ||
    ext === 'log' ||
    ext === 'json' ||
    ext === 'xml' ||
    ext === 'yaml' ||
    ext === 'yml' ||
    ext === 'ini' ||
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml'
  ) {
    return 'text';
  }
  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) return 'image';
  return 'unknown';
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

/**
 * Parse RFC-4180 CSV / TSV cleanly with automatic Italian `;` / `,` / `\t` delimiter detection.
 */
export function parseCsvRows(rawText: string, forceTab = false): string[][] {
  const clean = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const firstLine = clean.split('\n').find((l) => l.trim().length > 0) ?? '';

  let delimiter = ',';
  if (forceTab || firstLine.includes('\t')) {
    delimiter = '\t';
  } else {
    const semicolons = (firstLine.match(/;/g) ?? []).length;
    const commas = (firstLine.match(/,/g) ?? []).length;
    if (semicolons > commas) delimiter = ';';
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);

  return rows;
}

/**
 * Parse Markdown into structured document blocks for crisp archival rendering.
 */
export function parseMarkdownBlocks(rawText: string): DocumentBlock[] {
  const lines = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  const blocks: DocumentBlock[] = [];
  let inCode = false;
  let codeLines: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({ kind: 'code', text: codeLines.join('\n') });
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }
    if (!trimmed) continue;

    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ kind: 'rule', text: '' });
    } else if (trimmed.startsWith('### ')) {
      blocks.push({ kind: 'h3', text: trimmed.slice(4).replace(/[*_`]/g, '').trim() });
    } else if (trimmed.startsWith('## ')) {
      blocks.push({ kind: 'h2', text: trimmed.slice(3).replace(/[*_`]/g, '').trim() });
    } else if (trimmed.startsWith('# ')) {
      blocks.push({ kind: 'h1', text: trimmed.slice(2).replace(/[*_`]/g, '').trim() });
    } else if (/^[-*+]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      blocks.push({
        kind: 'bullet',
        text: trimmed.replace(/^[-*+]\s+/, '• ').replace(/\*\*(.*?)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1'),
      });
    } else {
      blocks.push({
        kind: 'paragraph',
        text: trimmed
          .replace(/^>\s*/, '')
          .replace(/\*\*(.*?)\*\*/g, '$1')
          .replace(/\*(.*?)\*/g, '$1')
          .replace(/`([^`]+)`/g, '$1')
          .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1'),
      });
    }
  }

  if (codeLines.length > 0) {
    blocks.push({ kind: 'code', text: codeLines.join('\n') });
  }
  return blocks;
}

/**
 * Strip HTML tags safely into readable structured text blocks.
 */
export function extractHtmlBlocks(rawHtml: string): DocumentBlock[] {
  const withoutScripts = rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '');

  const blocks: DocumentBlock[] = [];
  const blockRegex = /<(h1|h2|h3|p|li|pre|div|tr)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(withoutScripts)) !== null) {
    const tag = match[1]!.toLowerCase();
    const innerText = decodeXmlEntities(match[2]!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
    if (!innerText) continue;
    if (tag === 'h1') blocks.push({ kind: 'h1', text: innerText });
    else if (tag === 'h2') blocks.push({ kind: 'h2', text: innerText });
    else if (tag === 'h3') blocks.push({ kind: 'h3', text: innerText });
    else if (tag === 'li') blocks.push({ kind: 'bullet', text: `• ${innerText}` });
    else if (tag === 'pre') blocks.push({ kind: 'code', text: innerText });
    else blocks.push({ kind: 'paragraph', text: innerText });
  }

  if (blocks.length === 0) {
    const fallback = decodeXmlEntities(withoutScripts.replace(/<[^>]+>/g, '\n'))
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    for (const line of fallback) {
      blocks.push({ kind: 'paragraph', text: line });
    }
  }
  return blocks;
}

/**
 * Extract structured headings & paragraphs from a `.docx` Word archive using lazy-loaded fflate.
 */
export async function extractDocxBlocks(bytes: Uint8Array): Promise<DocumentBlock[]> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(bytes);
  const xmlBytes = files['word/document.xml'];
  if (!xmlBytes) {
    throw new Error('File DOCX non valido (manca word/document.xml).');
  }

  const xml = strFromU8(xmlBytes);
  const blocks: DocumentBlock[] = [];
  const paraRegex = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
  let match: RegExpExecArray | null;

  while ((match = paraRegex.exec(xml)) !== null) {
    const body = match[1]!;
    const styleMatch = body.match(/<w:pStyle\b[^>]*w:val="([^"]+)"/i);
    const styleVal = (styleMatch?.[1] ?? '').toLowerCase();
    const isList = /<w:numPr\b/i.test(body);

    const textParts: string[] = [];
    const runRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>/g;
    let rMatch: RegExpExecArray | null;
    while ((rMatch = runRegex.exec(body)) !== null) {
      if (rMatch[0].startsWith('<w:tab')) textParts.push('  ');
      else if (rMatch[0].startsWith('<w:br')) textParts.push('\n');
      else if (rMatch[1]) textParts.push(decodeXmlEntities(rMatch[1]));
    }

    const combined = textParts.join('').trim();
    if (!combined) continue;

    if (styleVal.includes('heading1') || styleVal.includes('title') || styleVal.includes('titolo1')) {
      blocks.push({ kind: 'h1', text: combined });
    } else if (styleVal.includes('heading2') || styleVal.includes('titolo2')) {
      blocks.push({ kind: 'h2', text: combined });
    } else if (styleVal.includes('heading3') || styleVal.includes('titolo3')) {
      blocks.push({ kind: 'h3', text: combined });
    } else if (isList) {
      blocks.push({ kind: 'bullet', text: `• ${combined}` });
    } else {
      blocks.push({ kind: 'paragraph', text: combined });
    }
  }

  return blocks.length > 0 ? blocks : [{ kind: 'paragraph', text: '(Documento Word vuoto)' }];
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Extract tabular sheet rows from a `.xlsx` Excel workbook using lazy-loaded fflate.
 */
export async function extractXlsxSheets(
  bytes: Uint8Array,
): Promise<Array<{ sheetName: string; rows: string[][] }>> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(bytes);

  // Shared strings table
  const sharedStrings: string[] = [];
  const ssBytes = files['xl/sharedStrings.xml'];
  if (ssBytes) {
    const ssXml = strFromU8(ssBytes);
    const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    let m: RegExpExecArray | null;
    while ((m = siRegex.exec(ssXml)) !== null) {
      const tParts: string[] = [];
      const tRegex = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
      let tm: RegExpExecArray | null;
      while ((tm = tRegex.exec(m[1]!)) !== null) {
        if (tm[1]) tParts.push(decodeXmlEntities(tm[1]));
      }
      sharedStrings.push(tParts.join(''));
    }
  }

  const sheetKeys = Object.keys(files)
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

  if (sheetKeys.length === 0) {
    throw new Error('File XLSX non valido (nessun foglio trovato).');
  }

  const sheets: Array<{ sheetName: string; rows: string[][] }> = [];

  for (let sIdx = 0; sIdx < sheetKeys.length; sIdx++) {
    const key = sheetKeys[sIdx]!;
    const xml = strFromU8(files[key]!);
    const rows: string[][] = [];
    const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    let rm: RegExpExecArray | null;

    while ((rm = rowRegex.exec(xml)) !== null) {
      const cells: string[] = [];
      const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
      let cm: RegExpExecArray | null;
      while ((cm = cellRegex.exec(rm[1]!)) !== null) {
        const attrs = cm[1]!;
        const inner = cm[2]!;
        const refMatch = attrs.match(/\br="([A-Z]+)\d+"/i);
        const typeMatch = attrs.match(/\bt="([^"]+)"/i);
        const cellType = typeMatch?.[1] ?? '';

        let val = '';
        if (cellType === 'inlineStr') {
          const isMatch = inner.match(/<t\b[^>]*>([\s\S]*?)<\/t>/);
          val = isMatch?.[1] ? decodeXmlEntities(isMatch[1]) : '';
        } else {
          const vMatch = inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
          const rawVal = vMatch?.[1] ?? '';
          if (cellType === 's') {
            val = sharedStrings[parseInt(rawVal, 10)] ?? '';
          } else if (cellType === 'b') {
            val = rawVal === '1' ? 'VERO' : 'FALSO';
          } else {
            val = decodeXmlEntities(rawVal);
          }
        }

        if (refMatch?.[1]) {
          const colIdx = columnLettersToIndex(refMatch[1].toUpperCase());
          while (cells.length < colIdx) cells.push('');
          cells[colIdx] = val.trim();
        } else {
          cells.push(val.trim());
        }
      }
      if (cells.some((c) => c.length > 0)) {
        rows.push(cells);
      }
    }

    if (rows.length > 0) {
      sheets.push({ sheetName: `Foglio ${sIdx + 1}`, rows });
    }
  }

  return sheets.length > 0 ? sheets : [{ sheetName: 'Foglio 1', rows: [['(Foglio vuoto)']] }];
}

// ---------------------------------------------------------------------------
// High-DPI Archival Canvas Paginators (Browser Runtime)
// ---------------------------------------------------------------------------

function canvasToFile(canvas: HTMLCanvasElement, fileName: string): Promise<File> {
  return new Promise<File>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Impossibile generare pagina immagine dal documento'));
          return;
        }
        resolve(new File([blob], fileName, { type: 'image/png', lastModified: Date.now() }));
      },
      'image/png',
    );
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const result: string[] = [];
  for (const rawParagraph of text.split('\n')) {
    const words = rawParagraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      result.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width <= maxWidth) {
        current = test;
      } else {
        if (current) result.push(current);
        current = word;
      }
    }
    if (current) result.push(current);
  }
  return result;
}

/**
 * Render structured document blocks (DOCX / Markdown / TXT / HTML / Notes)
 * onto crisp paginated A4-aspect archival PNG pages (1240x1754 px @ 150 DPI).
 */
export async function renderBlocksToPageFiles(
  blocks: readonly DocumentBlock[],
  docTitle: string,
  sourceKind: SourceFileKind,
): Promise<ConvertedPageFile[]> {
  const PAGE_W = 1240;
  const PAGE_H = 1754;
  const PAD_X = 96;
  const PAD_TOP = 110;
  const PAD_BOTTOM = 96;
  const MAX_W = PAGE_W - PAD_X * 2;

  const pages: ConvertedPageFile[] = [];
  const baseName = docTitle.replace(/\.[^.]+$/, '') || 'Documento';

  let canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  let ctx = canvas.getContext('2d')!;
  let y = PAD_TOP;
  let pageNum = 1;

  const initPage = (isFirst: boolean) => {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);

    // Subtle editorial header rule
    ctx.fillStyle = '#7C756B';
    ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(baseName.slice(0, 54).toUpperCase(), PAD_X, 62);
    ctx.fillText(`PAG. ${String(pageNum).padStart(2, '0')}`, PAGE_W - PAD_X - 88, 62);
    ctx.fillStyle = 'rgba(24, 23, 21, 0.16)';
    ctx.fillRect(PAD_X, 76, MAX_W, 2);

    y = isFirst ? PAD_TOP + 12 : PAD_TOP;
  };

  const flushPage = async () => {
    const file = await canvasToFile(
      canvas,
      `${baseName}_pag_${String(pageNum).padStart(2, '0')}.png`,
    );
    pages.push({
      file,
      sourceKind,
      detectedChapterTitle: pageNum === 1 ? baseName : null,
    });
    releaseCanvas(canvas);
    pageNum++;
    canvas = document.createElement('canvas');
    canvas.width = PAGE_W;
    canvas.height = PAGE_H;
    ctx = canvas.getContext('2d')!;
    initPage(false);
  };

  initPage(true);

  try {
    for (const block of blocks) {
      if (block.kind === 'rule') {
        if (y + 28 > PAGE_H - PAD_BOTTOM) await flushPage();
        ctx.fillStyle = 'rgba(24, 23, 21, 0.18)';
        ctx.fillRect(PAD_X, y + 8, MAX_W, 2);
        y += 28;
        continue;
      }

      const font =
        block.kind === 'h1'
          ? '700 42px Georgia, "Times New Roman", serif'
          : block.kind === 'h2'
            ? '700 32px Georgia, "Times New Roman", serif'
            : block.kind === 'h3'
              ? '700 26px -apple-system, BlinkMacSystemFont, sans-serif'
              : block.kind === 'code'
                ? '400 21px ui-monospace, SFMono-Regular, Menlo, monospace'
                : '400 25px -apple-system, BlinkMacSystemFont, sans-serif';

      const lineHeight =
        block.kind === 'h1'
          ? 52
          : block.kind === 'h2'
            ? 42
            : block.kind === 'h3'
              ? 35
              : block.kind === 'code'
                ? 30
                : 36;

      const spaceAfter =
        block.kind === 'h1' ? 20 : block.kind === 'h2' ? 14 : block.kind === 'bullet' ? 8 : 14;
      const indent = block.kind === 'bullet' ? 24 : block.kind === 'code' ? 18 : 0;

      ctx.font = font;
      const lines = wrapTextLines(ctx, block.text, MAX_W - indent * 2);

      for (const line of lines) {
        if (y + lineHeight > PAGE_H - PAD_BOTTOM) {
          await flushPage();
          ctx.font = font;
        }
        if (block.kind === 'code') {
          ctx.fillStyle = '#F2EFE9';
          ctx.fillRect(PAD_X, y - lineHeight + 7, MAX_W, lineHeight);
        }
        ctx.fillStyle = block.kind === 'h1' || block.kind === 'h2' ? '#181715' : '#262420';
        ctx.fillText(line, PAD_X + indent, y);
        y += lineHeight;
      }

      if (block.kind === 'h1') {
        ctx.fillStyle = '#9A3224';
        ctx.fillRect(PAD_X, y - 14, 72, 4);
      }
      y += spaceAfter;
    }

    const lastFile = await canvasToFile(
      canvas,
      `${baseName}_pag_${String(pageNum).padStart(2, '0')}.png`,
    );
    pages.push({
      file: lastFile,
      sourceKind,
      detectedChapterTitle: pageNum === 1 ? baseName : null,
    });
  } finally {
    releaseCanvas(canvas);
  }

  return pages;
}

/**
 * Render tabular data (CSV / TSV / XLSX) onto clean paginated landscape A4 archival PNG pages.
 */
export async function renderTableToPageFiles(
  rows: readonly string[][],
  sheetTitle: string,
  sourceKind: SourceFileKind,
): Promise<ConvertedPageFile[]> {
  const PAGE_W = 1754;
  const PAGE_H = 1240;
  const PAD = 68;
  const MAX_W = PAGE_W - PAD * 2;
  const ROW_H = 42;

  const colCount = Math.max(1, Math.min(12, Math.max(...rows.map((r) => r.length))));
  const colW = MAX_W / colCount;
  const headerRow = rows[0] ?? [];
  const dataRows = rows.slice(1);
  const rowsPerPage = Math.max(1, Math.floor((PAGE_H - PAD * 2 - 96) / ROW_H));
  const baseName = sheetTitle.replace(/\.[^.]+$/, '') || 'Tabella';

  const pages: ConvertedPageFile[] = [];
  const totalPages = Math.max(1, Math.ceil(Math.max(1, dataRows.length) / rowsPerPage));

  for (let p = 0; p < totalPages; p++) {
    const canvas = document.createElement('canvas');
    try {
      canvas.width = PAGE_W;
      canvas.height = PAGE_H;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);

      // Sheet header
      ctx.fillStyle = '#181715';
      ctx.font = '700 28px Georgia, serif';
      ctx.fillText(baseName.slice(0, 60), PAD, PAD + 18);
      ctx.fillStyle = '#7C756B';
      ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(
        `TABELLA · PAG. ${String(p + 1).padStart(2, '0')}/${String(totalPages).padStart(2, '0')}`,
        PAGE_W - PAD - 220,
        PAD + 18,
      );

      let y = PAD + 48;

      const drawRow = (cells: readonly string[], isHeader: boolean, zebra: boolean) => {
        ctx.fillStyle = isHeader ? '#181715' : zebra ? '#F5F2EC' : '#FFFFFF';
        ctx.fillRect(PAD, y, MAX_W, ROW_H);
        ctx.strokeStyle = 'rgba(24, 23, 21, 0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(PAD, y, MAX_W, ROW_H);

        ctx.font = isHeader
          ? '700 18px -apple-system, BlinkMacSystemFont, sans-serif'
          : '400 17px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillStyle = isHeader ? '#FAF8F4' : '#181715';

        for (let c = 0; c < colCount; c++) {
          const raw = (cells[c] ?? '').replace(/\s+/g, ' ');
          const x = PAD + c * colW;
          if (c > 0) {
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x, y + ROW_H);
            ctx.stroke();
          }
          const maxChars = Math.max(4, Math.floor((colW - 16) / 10));
          const display = raw.length > maxChars ? `${raw.slice(0, maxChars - 1)}…` : raw;
          ctx.fillText(display, x + 10, y + 27);
        }
        y += ROW_H;
      };

      drawRow(headerRow, true, false);
      const chunk = dataRows.slice(p * rowsPerPage, (p + 1) * rowsPerPage);
      for (let r = 0; r < chunk.length; r++) {
        drawRow(chunk[r]!, false, r % 2 === 1);
      }

      const file = await canvasToFile(
        canvas,
        `${baseName}_pag_${String(p + 1).padStart(2, '0')}.png`,
      );
      pages.push({
        file,
        sourceKind,
        detectedChapterTitle: p === 0 ? baseName : null,
      });
    } finally {
      releaseCanvas(canvas);
    }
  }

  return pages;
}

/**
 * Rasterize an `.svg` vector image cleanly at high resolution onto white stock.
 */
async function convertSvgToPngFile(svgFile: File): Promise<ConvertedPageFile> {
  const svgText = await svgFile.text();
  const svgBlob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  const canvas = document.createElement('canvas');

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('SVG non valido'));
      el.src = url;
    });
    const maxEdge = 2000;
    const natW = Math.max(1, img.naturalWidth || 1200);
    const natH = Math.max(1, img.naturalHeight || 1200);
    const scale = maxEdge / Math.max(natW, natH);
    canvas.width = Math.round(natW * scale);
    canvas.height = Math.round(natH * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const pngFile = await canvasToFile(
      canvas,
      svgFile.name.replace(/\.svg$/i, '.png') || 'grafica.png',
    );
    return { file: pngFile, sourceKind: 'svg' };
  } finally {
    URL.revokeObjectURL(url);
    releaseCanvas(canvas);
  }
}

export interface PresentationSlide {
  slideNumber: number;
  title: string;
  subtitle: string;
  bullets: Array<{ text: string; level: number }>;
  tables: string[][][];
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
  isWidescreen: boolean;
}

function guessImageMime(path: string): string {
  const ext = getFileExtension(path);
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  return 'image/jpeg';
}

function normalizeZipPath(baseDir: string, target: string): string {
  const raw = target.startsWith('/') ? target.slice(1) : `${baseDir}${target}`;
  const parts = raw.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

/**
 * Extract ordered slides (titles, subtitles, multi-level bullets, tables, and embedded images)
 * from a `.pptx` / `.ppsx` / `.potx` PowerPoint file 100% on-device using lazy-loaded fflate.
 */
export async function extractPptxSlides(bytes: Uint8Array): Promise<PresentationSlide[]> {
  const { unzipSync, strFromU8 } = await import('fflate');
  const files = unzipSync(bytes);

  // Detect widescreen (16:9) vs standard (4:3) from ppt/presentation.xml
  let isWidescreen = true;
  let orderedSlidePaths: string[] = [];

  const presBytes = files['ppt/presentation.xml'];
  const presRelsBytes = files['ppt/_rels/presentation.xml.rels'];
  if (presBytes) {
    const presXml = strFromU8(presBytes);
    const szMatch = presXml.match(/<p:sldSz\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/i);
    if (szMatch?.[1] && szMatch[2]) {
      const cx = Number(szMatch[1]);
      const cy = Number(szMatch[2]);
      if (cx > 0 && cy > 0) {
        isWidescreen = cx / cy >= 1.5;
      }
    }

    if (presRelsBytes) {
      const relsXml = strFromU8(presRelsBytes);
      const relMap = new Map<string, string>();
      const relRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(relsXml)) !== null) {
        relMap.set(rm[1]!, normalizeZipPath('ppt/', rm[2]!));
      }

      const sldIdRe = /<p:sldId\b[^>]*r:id="([^"]+)"/gi;
      let sm: RegExpExecArray | null;
      while ((sm = sldIdRe.exec(presXml)) !== null) {
        const target = relMap.get(sm[1]!);
        if (target && files[target]) {
          orderedSlidePaths.push(target);
        }
      }
    }
  }

  if (orderedSlidePaths.length === 0) {
    orderedSlidePaths = Object.keys(files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  }

  if (orderedSlidePaths.length === 0) {
    throw new Error('File PowerPoint PPTX non valido (nessuna diapositiva trovata).');
  }

  const slides: PresentationSlide[] = [];

  for (let i = 0; i < orderedSlidePaths.length; i++) {
    const slidePath = orderedSlidePaths[i]!;
    const xml = strFromU8(files[slidePath]!);

    let title = '';
    let subtitle = '';
    const bullets: Array<{ text: string; level: number }> = [];
    const tables: string[][][] = [];
    const images: Array<{ bytes: Uint8Array; mimeType: string }> = [];

    // 1) Parse shapes (<p:sp>) for title, subtitle, and body paragraphs
    const spRegex = /<p:sp\b[^>]*>([\s\S]*?)<\/p:sp>/g;
    let spMatch: RegExpExecArray | null;
    while ((spMatch = spRegex.exec(xml)) !== null) {
      const spXml = spMatch[1]!;
      const phMatch = spXml.match(/<p:ph\b[^>]*type="([^"]+)"/i);
      const phType = (phMatch?.[1] ?? '').toLowerCase();

      // Skip slide number / footer / date placeholders
      if (phType === 'sldnum' || phType === 'ftr' || phType === 'dt') continue;

      const paraRe = /<a:p\b[^>]*>([\s\S]*?)<\/a:p>/g;
      let pm: RegExpExecArray | null;
      const shapeParas: Array<{ text: string; level: number }> = [];

      while ((pm = paraRe.exec(spXml)) !== null) {
        const pInner = pm[1]!;
        const lvlMatch = pInner.match(/<a:pPr\b[^>]*lvl="(\d+)"/i);
        const level = lvlMatch?.[1] ? Math.min(3, parseInt(lvlMatch[1], 10)) : 0;

        const tParts: string[] = [];
        const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>|<a:br\b[^>]*\/>/g;
        let tm: RegExpExecArray | null;
        while ((tm = tRe.exec(pInner)) !== null) {
          if (tm[0].startsWith('<a:br')) tParts.push(' ');
          else if (tm[1]) tParts.push(decodeXmlEntities(tm[1]));
        }

        const lineText = tParts.join('').replace(/\s+/g, ' ').trim();
        if (lineText) {
          shapeParas.push({ text: lineText, level });
        }
      }

      if (shapeParas.length === 0) continue;

      if ((phType === 'title' || phType === 'ctrtitle') && !title) {
        title = shapeParas.map((p) => p.text).join(' ');
      } else if (phType === 'subtitle' && !subtitle) {
        subtitle = shapeParas.map((p) => p.text).join(' ');
      } else {
        for (const p of shapeParas) {
          if (!title && i === 0 && bullets.length === 0 && p.text.length <= 90) {
            title = p.text;
          } else if (!title && bullets.length === 0 && shapeParas.length === 1 && p.text.length <= 80) {
            title = p.text;
          } else {
            bullets.push(p);
          }
        }
      }
    }

    // 2) Parse tables (<a:tbl>) inside graphic frames
    const tblRe = /<a:tbl\b[^>]*>([\s\S]*?)<\/a:tbl>/g;
    let tblMatch: RegExpExecArray | null;
    while ((tblMatch = tblRe.exec(xml)) !== null) {
      const rows: string[][] = [];
      const trRe = /<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g;
      let trm: RegExpExecArray | null;
      while ((trm = trRe.exec(tblMatch[1]!)) !== null) {
        const rowCells: string[] = [];
        const tcRe = /<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g;
        let tcm: RegExpExecArray | null;
        while ((tcm = tcRe.exec(trm[1]!)) !== null) {
          const cellParts: string[] = [];
          const tRe = /<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g;
          let tm: RegExpExecArray | null;
          while ((tm = tRe.exec(tcm[1]!)) !== null) {
            if (tm[1]) cellParts.push(decodeXmlEntities(tm[1]));
          }
          rowCells.push(cellParts.join(' ').replace(/\s+/g, ' ').trim());
        }
        if (rowCells.some((c) => c.length > 0)) rows.push(rowCells);
      }
      if (rows.length > 0) tables.push(rows);
    }

    // 3) Resolve embedded media images referenced by this slide
    const slideName = slidePath.split('/').pop() ?? '';
    const relsPath = `ppt/slides/_rels/${slideName}.rels`;
    const slideRelsBytes = files[relsPath];
    if (slideRelsBytes) {
      const slideRelsXml = strFromU8(slideRelsBytes);
      const relTargetMap = new Map<string, string>();
      const relRe = /<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"/gi;
      let rm: RegExpExecArray | null;
      while ((rm = relRe.exec(slideRelsXml)) !== null) {
        const resolved = normalizeZipPath('ppt/slides/', rm[2]!);
        relTargetMap.set(rm[1]!, resolved);
      }

      const embedRe = /r:embed="([^"]+)"/gi;
      const seenPaths = new Set<string>();
      let em: RegExpExecArray | null;
      while ((em = embedRe.exec(xml)) !== null) {
        const mediaPath = relTargetMap.get(em[1]!);
        if (!mediaPath || seenPaths.has(mediaPath)) continue;
        const ext = getFileExtension(mediaPath);
        if (!['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)) continue;
        const mediaBytes = files[mediaPath];
        if (mediaBytes && mediaBytes.byteLength > 64) {
          seenPaths.add(mediaPath);
          images.push({ bytes: mediaBytes, mimeType: guessImageMime(mediaPath) });
        }
      }
    }

    slides.push({
      slideNumber: i + 1,
      title: title || `Slide ${i + 1}`,
      subtitle,
      bullets,
      tables,
      images,
      isWidescreen,
    });
  }

  return slides;
}

/**
 * Pure-TS OLE2 / CFBF reader to extract the `"PowerPoint Document"` binary stream from legacy `.ppt` files.
 */
function readOle2PowerPointStream(bytes: Uint8Array): Uint8Array | null {
  if (bytes.byteLength < 512) return null;
  // Check OLE2 magic header D0 CF 11 E0 A1 B1 1A E1
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== magic[i]) return null;
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sectorShift = dv.getUint16(30, true);
  const sectorSize = 1 << Math.max(9, Math.min(12, sectorShift));
  const firstDirSector = dv.getInt32(48, true);
  const miniStreamCutoff = dv.getUint32(56, true) || 4096;
  const firstMiniFatSector = dv.getInt32(60, true);

  const sectorOffset = (sec: number) => (sec + 1) * sectorSize;

  // Build FAT from DIFAT entries in header (up to 109 FAT sectors -> covers > 50 MB files)
  const fat: number[] = [];
  for (let i = 0; i < 109; i++) {
    const fatSec = dv.getInt32(76 + i * 4, true);
    if (fatSec < 0) break;
    const off = sectorOffset(fatSec);
    if (off + sectorSize > bytes.byteLength) break;
    for (let j = 0; j < sectorSize; j += 4) {
      fat.push(dv.getInt32(off + j, true));
    }
  }

  const readChain = (startSec: number, maxLen?: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let curr = startSec;
    let total = 0;
    const visited = new Set<number>();
    while (curr >= 0 && curr < fat.length && !visited.has(curr)) {
      visited.add(curr);
      const off = sectorOffset(curr);
      if (off + sectorSize > bytes.byteLength) break;
      chunks.push(bytes.subarray(off, off + sectorSize));
      total += sectorSize;
      if (maxLen !== undefined && total >= maxLen) break;
      curr = fat[curr]!;
    }
    const out = new Uint8Array(maxLen !== undefined ? Math.min(total, maxLen) : total);
    let pos = 0;
    for (const c of chunks) {
      const len = Math.min(c.byteLength, out.byteLength - pos);
      if (len <= 0) break;
      out.set(c.subarray(0, len), pos);
      pos += len;
    }
    return out;
  };

  const dirBytes = readChain(firstDirSector);
  const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  let rootStartSec = -1;
  let rootSize = 0;
  let pptEntry: { startSec: number; size: number } | null = null;

  for (let off = 0; off + 128 <= dirBytes.byteLength; off += 128) {
    const nameLen = dirDv.getUint16(off + 64, true);
    const entryType = dirBytes[off + 66]!;
    if (entryType === 0 || nameLen < 2 || nameLen > 64) continue;
    let name = '';
    for (let k = 0; k < nameLen - 2; k += 2) {
      name += String.fromCharCode(dirDv.getUint16(off + k, true));
    }
    const startSec = dirDv.getInt32(off + 116, true);
    const size = dirDv.getUint32(off + 120, true);
    if (entryType === 5) {
      rootStartSec = startSec;
      rootSize = size;
    } else if (name === 'PowerPoint Document') {
      pptEntry = { startSec, size };
    }
  }

  if (!pptEntry || pptEntry.size <= 0) return null;

  if (pptEntry.size < miniStreamCutoff && rootStartSec >= 0 && firstMiniFatSector >= 0) {
    const miniStream = readChain(rootStartSec, rootSize);
    const miniFatBytes = readChain(firstMiniFatSector);
    const miniFatDv = new DataView(
      miniFatBytes.buffer,
      miniFatBytes.byteOffset,
      miniFatBytes.byteLength,
    );
    const miniFat: number[] = [];
    for (let i = 0; i + 4 <= miniFatBytes.byteLength; i += 4) {
      miniFat.push(miniFatDv.getInt32(i, true));
    }
    const out = new Uint8Array(pptEntry.size);
    let curr = pptEntry.startSec;
    let pos = 0;
    const visited = new Set<number>();
    while (curr >= 0 && curr < miniFat.length && pos < out.byteLength && !visited.has(curr)) {
      visited.add(curr);
      const off = curr * 64;
      if (off + 64 > miniStream.byteLength) break;
      const len = Math.min(64, out.byteLength - pos);
      out.set(miniStream.subarray(off, off + len), pos);
      pos += len;
      curr = miniFat[curr]!;
    }
    return out;
  }

  return readChain(pptEntry.startSec, pptEntry.size);
}

/**
 * Extract slides & text from legacy PowerPoint 97-2003 binary `.ppt` / `.pps` files on-device.
 * Parses MS-PPT binary records (`TextHeaderAtom`, `TextCharsAtom` UTF-16LE, `TextBytesAtom` Latin-1).
 */
export function extractLegacyPptSlides(bytes: Uint8Array): PresentationSlide[] {
  const stream = readOle2PowerPointStream(bytes) ?? bytes;
  const dv = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);

  interface RawTextAtom {
    textType: number;
    text: string;
  }
  const atoms: RawTextAtom[] = [];
  let lastTextType = 1; // 0 = Title, 6 = CenterTitle, 1 = Body, 2 = Notes

  const walkRecords = (start: number, end: number, depth: number) => {
    if (depth > 16) return;
    let offset = start;
    while (offset + 8 <= end) {
      const verInst = dv.getUint16(offset, true);
      const recVer = verInst & 0x0f;
      const recType = dv.getUint16(offset + 2, true);
      const recLen = dv.getUint32(offset + 4, true);
      const bodyStart = offset + 8;
      const bodyEnd = bodyStart + recLen;
      if (recLen > end - bodyStart || bodyEnd > end) {
        offset += 2;
        continue;
      }

      if (recVer === 0x0f) {
        // Container record: recurse into children
        walkRecords(bodyStart, bodyEnd, depth + 1);
      } else if (recType === 0x0ff0 && recLen >= 4) {
        // TextHeaderAtom
        lastTextType = dv.getUint32(bodyStart, true);
      } else if (recType === 0x0fa0 && recLen >= 2) {
        // TextCharsAtom (UTF-16LE)
        let str = '';
        for (let p = bodyStart; p + 1 < bodyEnd; p += 2) {
          const code = dv.getUint16(p, true);
          str += code === 0x0b || code === 0x0d ? '\n' : String.fromCharCode(code);
        }
        const cleaned = str.split(String.fromCharCode(0)).join('').trim();
        if (cleaned) atoms.push({ textType: lastTextType, text: cleaned });
      } else if (recType === 0x0fa8 && recLen >= 1) {
        // TextBytesAtom (Latin-1 / Windows-1252)
        let str = '';
        for (let p = bodyStart; p < bodyEnd; p++) {
          const code = stream[p]!;
          str += code === 0x0b || code === 0x0d ? '\n' : String.fromCharCode(code);
        }
        const cleaned = str.split(String.fromCharCode(0)).join('').trim();
        if (cleaned) atoms.push({ textType: lastTextType, text: cleaned });
      }

      offset = bodyEnd;
    }
  };

  walkRecords(0, stream.byteLength, 0);

  // Group extracted atoms into slides: each Title (0 or 6) opens a new slide
  const slides: PresentationSlide[] = [];
  let current: PresentationSlide | null = null;

  for (const atom of atoms) {
    // Skip presenter notes (type 2) and master placeholders
    if (atom.textType === 2 || atom.text.includes('Click to edit Master')) continue;

    const lines = atom.text
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const isTitle = atom.textType === 0 || atom.textType === 6;
    if (isTitle || !current) {
      current = {
        slideNumber: slides.length + 1,
        title: isTitle ? lines.join(' ') : `Slide ${slides.length + 1}`,
        subtitle: '',
        bullets: isTitle ? [] : lines.map((text) => ({ text, level: 0 })),
        tables: [],
        images: [],
        isWidescreen: false,
      };
      slides.push(current);
    } else if (atom.textType === 5 && !current.subtitle) {
      current.subtitle = lines.join(' ');
    } else {
      for (const line of lines) {
        current.bullets.push({ text: line, level: 0 });
      }
    }
  }

  if (slides.length === 0) {
    throw new Error(
      'Nessun testo leggibile trovato nel file .ppt binario. Salvalo come .pptx o PDF se protetto.',
    );
  }
  return slides;
}

/**
 * Render PowerPoint slides onto crisp archival landscape PNG pages ready for PDF MST.
 */
async function renderPresentationSlidesToFiles(
  slides: readonly PresentationSlide[],
  fileName: string,
  sourceKind: 'pptx' | 'ppt',
): Promise<ConvertedPageFile[]> {
  const results: ConvertedPageFile[] = [];
  const baseName = fileName.replace(/\.(pptx|ppt|ppsx|pps|potx)$/i, '') || 'Presentazione';
  const total = slides.length;

  for (let i = 0; i < total; i++) {
    const slide = slides[i]!;
    const W = slide.isWidescreen ? 1920 : 1600;
    const H = slide.isWidescreen ? 1080 : 1200;
    const padX = 110;
    const padTop = 96;
    const padBottom = 86;

    const canvas = document.createElement('canvas');
    const bitmaps: ImageBitmap[] = [];

    try {
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;

      // Matte archival ivory slide stock
      ctx.fillStyle = '#FAF8F4';
      ctx.fillRect(0, 0, W, H);

      // Subtle editorial top accent rule
      ctx.fillStyle = '#9A3224';
      ctx.fillRect(padX, 46, 72, 6);

      // Slide header metadata
      ctx.font = '600 22px "SF Mono", ui-monospace, monospace';
      ctx.fillStyle = '#7C756B';
      ctx.fillText(
        `${baseName.toUpperCase().slice(0, 44)}`,
        padX + 92,
        56,
      );
      const slideIdxText = `${String(i + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
      const idxW = ctx.measureText(slideIdxText).width;
      ctx.fillText(slideIdxText, W - padX - idxW, 56);

      // Hairline separator under top chrome
      ctx.fillStyle = 'rgba(24, 23, 21, 0.14)';
      ctx.fillRect(padX, 74, W - padX * 2, 1.5);

      // Decode up to 2 embedded slide images safely
      for (const img of slide.images.slice(0, 2)) {
        try {
          if (typeof createImageBitmap !== 'undefined') {
            const copy = new Uint8Array(img.bytes.byteLength);
            copy.set(img.bytes);
            const bm = await createImageBitmap(new Blob([copy], { type: img.mimeType }));
            bitmaps.push(bm);
          }
        } catch {
          // Skip undecodable image formats gracefully
        }
      }

      const hasTextContent = slide.bullets.length > 0 || slide.tables.length > 0;
      const isCoverSlide = i === 0 && !hasTextContent && bitmaps.length === 0;

      if (isCoverSlide) {
        // Centered editorial title cover slide
        ctx.fillStyle = '#181715';
        ctx.font = '700 68px "Iowan Old Style", Georgia, serif';
        const titleLines = wrapTextLines(ctx, slide.title, W - padX * 2);
        let ty = H * 0.44 - (titleLines.length - 1) * 38;
        for (const line of titleLines.slice(0, 4)) {
          ctx.fillText(line, padX, ty);
          ty += 82;
        }
        if (slide.subtitle) {
          ctx.fillStyle = '#57524B';
          ctx.font = '400 34px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          const subLines = wrapTextLines(ctx, slide.subtitle, W - padX * 2);
          ty += 16;
          for (const sl of subLines.slice(0, 3)) {
            ctx.fillText(sl, padX, ty);
            ty += 46;
          }
        }
      } else {
        // Standard content slide
        let y = padTop + 54;
        ctx.fillStyle = '#181715';
        ctx.font = '700 48px "Iowan Old Style", Georgia, serif';
        const titleLines = wrapTextLines(ctx, slide.title, W - padX * 2);
        for (const line of titleLines.slice(0, 2)) {
          ctx.fillText(line, padX, y);
          y += 58;
        }

        if (slide.subtitle) {
          ctx.fillStyle = '#57524B';
          ctx.font = '500 28px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
          const subLines = wrapTextLines(ctx, slide.subtitle, W - padX * 2);
          for (const sl of subLines.slice(0, 2)) {
            ctx.fillText(sl, padX, y);
            y += 38;
          }
        }

        y += 22;

        // Split 2-column layout when slide has both text and embedded images
        const twoCol = bitmaps.length > 0 && hasTextContent;
        const textMaxW = twoCol ? Math.round((W - padX * 2) * 0.54) : W - padX * 2;
        const contentTopY = y;

        // Draw bullets
        for (const b of slide.bullets) {
          if (y > H - padBottom - 24) break;
          const indent = b.level * 36;
          const bulletFontSize = b.level === 0 ? 30 : 26;
          ctx.font = `400 ${bulletFontSize}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
          ctx.fillStyle = '#9A3224';
          ctx.fillText(b.level === 0 ? '▪' : '–', padX + indent, y);

          ctx.fillStyle = '#181715';
          const wrapped = wrapTextLines(ctx, b.text, textMaxW - indent - 34);
          for (const wl of wrapped) {
            if (y > H - padBottom - 16) break;
            ctx.fillText(wl, padX + indent + 30, y);
            y += bulletFontSize + 14;
          }
          y += 8;
        }

        // Draw first table cleanly if present
        if (slide.tables.length > 0 && y < H - padBottom - 80) {
          const table = slide.tables[0]!;
          const numCols = Math.max(1, Math.min(8, Math.max(...table.map((r) => r.length))));
          const colW = textMaxW / numCols;
          const rowH = 44;
          for (let rIdx = 0; rIdx < table.length && y + rowH < H - padBottom; rIdx++) {
            const row = table[rIdx]!;
            ctx.fillStyle = rIdx === 0 ? '#181715' : rIdx % 2 === 1 ? '#F2EFE9' : '#FAF8F4';
            ctx.fillRect(padX, y, textMaxW, rowH);
            ctx.strokeStyle = 'rgba(24, 23, 21, 0.16)';
            ctx.strokeRect(padX, y, textMaxW, rowH);

            ctx.fillStyle = rIdx === 0 ? '#FAF8F4' : '#181715';
            ctx.font = `${rIdx === 0 ? '700' : '400'} 21px -apple-system, Arial, sans-serif`;
            for (let c = 0; c < numCols; c++) {
              const val = (row[c] ?? '').slice(0, 32);
              ctx.fillText(val, padX + c * colW + 10, y + 29, colW - 20);
            }
            y += rowH;
          }
        }

        // Draw embedded images
        if (bitmaps.length > 0) {
          const imgAreaX = twoCol ? padX + textMaxW + 44 : padX;
          const imgAreaW = twoCol ? W - padX - imgAreaX : W - padX * 2;
          const imgAreaY = contentTopY - 12;
          const imgAreaH = H - padBottom - imgAreaY;

          const slotH = bitmaps.length > 1 ? (imgAreaH - 24) / 2 : imgAreaH;
          for (let bIdx = 0; bIdx < bitmaps.length; bIdx++) {
            const bm = bitmaps[bIdx]!;
            const sy = imgAreaY + bIdx * (slotH + 24);
            const scale = Math.min(imgAreaW / bm.width, slotH / bm.height);
            const drawW = Math.round(bm.width * scale);
            const drawH = Math.round(bm.height * scale);
            const dx = imgAreaX + Math.round((imgAreaW - drawW) / 2);
            const dy = sy + Math.round((slotH - drawH) / 2);
            ctx.drawImage(bm, dx, dy, drawW, drawH);
          }
        }
      }

      // Bottom subtle colophon rule
      ctx.fillStyle = 'rgba(24, 23, 21, 0.12)';
      ctx.fillRect(padX, H - 56, W - padX * 2, 1);

      const pngFile = await canvasToFile(
        canvas,
        `${baseName}_slide_${String(i + 1).padStart(2, '0')}.png`,
      );
      results.push({
        file: pngFile,
        sourceKind,
        detectedChapterTitle: slide.title,
      });
    } finally {
      for (const bm of bitmaps) releaseImageBitmap(bm);
      releaseCanvas(canvas);
    }
  }

  return results;
}

/**
 * Convert any supported non-PDF file (Image, SVG, DOCX, XLSX, PPTX, PPT, CSV, TSV, MD, HTML, TXT, JSON)
 * into one or more image `File` pages ready for the PDF MST workspace.
 */
export async function convertAnyFileToPageFiles(file: File): Promise<ConvertedPageFile[]> {
  const kind = classifyUploadedFile(file);

  if (kind === 'image') {
    return [{ file, sourceKind: 'photo' }];
  }
  if (kind === 'svg') {
    return [await convertSvgToPngFile(file)];
  }
  if (kind === 'docx') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const blocks = await extractDocxBlocks(bytes);
    return renderBlocksToPageFiles(blocks, file.name, 'docx');
  }
  if (kind === 'xlsx') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sheets = await extractXlsxSheets(bytes);
    const all: ConvertedPageFile[] = [];
    for (const sheet of sheets) {
      const base = file.name.replace(/\.xlsx$/i, '');
      const title = sheets.length > 1 ? `${base} — ${sheet.sheetName}` : base;
      const converted = await renderTableToPageFiles(sheet.rows, title, 'xlsx');
      all.push(...converted);
    }
    return all;
  }
  if (kind === 'pptx') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const slides = await extractPptxSlides(bytes);
    return renderPresentationSlidesToFiles(slides, file.name, 'pptx');
  }
  if (kind === 'ppt') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const slides = extractLegacyPptSlides(bytes);
    return renderPresentationSlidesToFiles(slides, file.name, 'ppt');
  }
  if (kind === 'csv') {
    const text = await file.text();
    const rows = parseCsvRows(text, getFileExtension(file.name) === 'tsv');
    return renderTableToPageFiles(rows, file.name, 'csv');
  }
  if (kind === 'markdown') {
    const text = await file.text();
    const blocks = parseMarkdownBlocks(text);
    return renderBlocksToPageFiles(blocks, file.name, 'markdown');
  }
  if (kind === 'html') {
    const text = await file.text();
    const blocks = extractHtmlBlocks(text);
    return renderBlocksToPageFiles(blocks, file.name, 'html');
  }
  if (kind === 'text') {
    const raw = await file.text();
    const formatted =
      getFileExtension(file.name) === 'json'
        ? (() => {
            try {
              return JSON.stringify(JSON.parse(raw), null, 2);
            } catch {
              return raw;
            }
          })()
        : raw;
    const isCode = ['json', 'xml', 'yaml', 'yml', 'log'].includes(getFileExtension(file.name));
    const blocks: DocumentBlock[] = isCode
      ? [{ kind: 'code', text: formatted }]
      : formatted
          .replace(/\r\n/g, '\n')
          .split(/\n{2,}/)
          .map((p) => ({ kind: 'paragraph' as const, text: p.trim() }))
          .filter((b) => b.text.length > 0);
    return renderBlocksToPageFiles(
      blocks.length > 0 ? blocks : [{ kind: 'paragraph', text: '(File vuoto)' }],
      file.name,
      'text',
    );
  }

  throw new Error(`Formato non supportato: ${file.name}`);
}

/**
 * Create a crisp paginated archival note page directly from user-typed text inside the app.
 */
export async function createNotePageFiles(
  title: string,
  bodyMarkdown: string,
): Promise<ConvertedPageFile[]> {
  const safeTitle = title.trim() || 'Nota PDF MST';
  const blocks: DocumentBlock[] = [
    { kind: 'h1', text: safeTitle },
    ...parseMarkdownBlocks(bodyMarkdown),
  ];
  return renderBlocksToPageFiles(blocks, safeTitle, 'note');
}
