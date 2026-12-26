import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { parseNaturalPdfCommand } from '../../src/lib/nlCommandEngine';
import { buildPdfFromPayloads, computeImageDrawRect } from '../../src/lib/pdfEngine';
import { compressExistingPdf, editExistingPdf, mergeExistingPdfs } from '../../src/lib/pdfToolkit';
import { createDefaultPdfConfig, PRESETS } from '../../src/lib/presets';
import {
  extractDocxBlocks,
  extractHtmlBlocks,
  extractXlsxSheets,
  parseCsvRows,
  parseMarkdownBlocks,
} from '../../src/lib/universalConverter';
import {
  createHighResNoisyJpeg,
  createTransparentPng,
} from '../helpers/syntheticImages';

describe('Smart Anti-Border Fitting & Natural-Language Command Engine', () => {
  it('eliminates white borders on 3:4 phone photos in smart mode while protecting ultra-tall screenshots', () => {
    // 3:4 phone photo (1200x1600) on A4 (595.28 x 841.89) -> delta = 1.06 <= 1.28 -> covers edge-to-edge!
    const phoneSmart = computeImageDrawRect(1200, 1600, 0, 0, 595.28, 841.89, 'smart');
    expect(phoneSmart.clipped).toBe(true);
    expect(phoneSmart.drawW).toBeGreaterThanOrEqual(595.28);
    expect(phoneSmart.drawH).toBeGreaterThanOrEqual(841.89);

    // Ultra-tall scrolling screenshot (400x2000) -> delta > 1.28 -> safely fits uncropped!
    const tallSmart = computeImageDrawRect(400, 2000, 0, 0, 595.28, 841.89, 'smart');
    expect(tallSmart.clipped).toBe(false);
    expect(tallSmart.drawW).toBeLessThanOrEqual(595.28);
    expect(tallSmart.drawH).toBeLessThanOrEqual(841.89);

    // Explicit 'fill' always covers edge-to-edge; 'contain' never clips
    const forcedFill = computeImageDrawRect(400, 2000, 0, 0, 595.28, 841.89, 'fill');
    expect(forcedFill.clipped).toBe(true);
    const forcedContain = computeImageDrawRect(1200, 1600, 0, 0, 595.28, 841.89, 'contain');
    expect(forcedContain.clipped).toBe(false);
  });

  it('parses complex Italian free-text PDF instructions accurately offline', () => {
    const base = createDefaultPdfConfig();
    const res = parseNaturalPdfCommand(
      'Fallo A4 orizzontale, senza bordi, 2 foto per pagina, bianco e nero stampa, max 2 MB, titolo "Fatture Dicembre", autore "Marco Bianchi", filigrana BOZZA, password segreta2026, copertina "Fascicolo Fiscale", ordina leggendo i numeri di pagina',
      base,
    );

    expect(res.hasChanges).toBe(true);
    expect(res.nextConfig.format).toBe('a4');
    expect(res.nextConfig.orientation).toBe('landscape');
    expect(res.nextConfig.imageFit).toBe('fill');
    expect(res.nextConfig.marginMm).toBe(0);
    expect(res.nextConfig.photosPerPage).toBe(2);
    expect(res.nextConfig.maxSizeBudgetMb).toBe(2);
    expect(res.nextConfig.metadata.title).toBe('Fatture Dicembre');
    expect(res.nextConfig.metadata.author).toBe('Marco Bianchi');
    expect(res.nextConfig.watermark.enabled).toBe(true);
    expect(res.nextConfig.watermark.text).toBe('BOZZA');
    expect(res.nextConfig.encryption.enabled).toBe(true);
    expect(res.nextConfig.encryption.userPassword).toBe('segreta2026');
    expect(res.nextConfig.coverPage.enabled).toBe(true);
    expect(res.nextConfig.coverPage.title).toBe('Fascicolo Fiscale');
    expect(res.actions.applyFilterToAll).toBe('bw');
    expect(res.actions.triggerAutoOrder).toEqual({ useOcr: true });
    expect(res.appliedLabels.length).toBeGreaterThanOrEqual(8);
  });
});

describe('Universal On-Device Converters (DOCX, XLSX, CSV, Markdown, HTML)', () => {
  it('parses semicolon Italian CSV, Markdown headings/lists, and HTML cleanly', () => {
    const csv = 'Prodotto;Quantita;Prezzo\n"Carta A4; 80g";2;12,50\nInchiostro;1;29,00';
    const rows = parseCsvRows(csv);
    expect(rows).toEqual([
      ['Prodotto', 'Quantita', 'Prezzo'],
      ['Carta A4; 80g', '2', '12,50'],
      ['Inchiostro', '1', '29,00'],
    ]);

    const md = parseMarkdownBlocks('# Relazione\n## Sintesi\n- Punto uno\nTesto **grassetto**');
    expect(md.map((b) => b.kind)).toEqual(['h1', 'h2', 'bullet', 'paragraph']);
    expect(md[3]!.text).toBe('Testo grassetto');

    const html = extractHtmlBlocks('<h1>Titolo</h1><p>Paragrafo &amp; nota</p><li>Voce</li>');
    expect(html.map((b) => [b.kind, b.text])).toEqual([
      ['h1', 'Titolo'],
      ['paragraph', 'Paragrafo & nota'],
      ['bullet', '• Voce'],
    ]);
  });

  it('extracts structured blocks from synthetic DOCX and rows from synthetic XLSX', async () => {
    const docxXml = `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Contratto 2026</w:t></w:r></w:p>
          <w:p><w:r><w:t>Articolo 1: Oggetto &amp; Durata</w:t></w:r></w:p>
        </w:body>
      </w:document>`;
    const docxZip = zipSync({ 'word/document.xml': strToU8(docxXml) });
    const docxBlocks = await extractDocxBlocks(docxZip);
    expect(docxBlocks).toEqual([
      { kind: 'h1', text: 'Contratto 2026' },
      { kind: 'paragraph', text: 'Articolo 1: Oggetto & Durata' },
    ]);

    const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8"?>
      <sst><si><t>Voce</t></si><si><t>Totale</t></si><si><t>Affitto</t></si></sst>`;
    const sheetXml = `<?xml version="1.0" encoding="UTF-8"?>
      <worksheet><sheetData>
        <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
        <row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>850</v></c></row>
      </sheetData></worksheet>`;
    const xlsxZip = zipSync({
      'xl/sharedStrings.xml': strToU8(sharedStringsXml),
      'xl/worksheets/sheet1.xml': strToU8(sheetXml),
    });
    const sheets = await extractXlsxSheets(xlsxZip);
    expect(sheets.length).toBe(1);
    expect(sheets[0]!.rows).toEqual([
      ['Voce', 'Totale'],
      ['Affitto', '850'],
    ]);
  });
});

describe('All-in-One PDF Toolkit (Merge, Edit, Cover Page, Signature Stamp)', () => {
  it('merges multiple PDFs losslessly and edits existing PDFs (delete, rotate, watermark, sign, encrypt)', async () => {
    const docA = await PDFDocument.create();
    docA.addPage([595, 842]);
    docA.addPage([595, 842]);
    const bytesA = await docA.save();

    const docB = await PDFDocument.create();
    docB.addPage([595, 842]);
    docB.addPage([595, 842]);
    docB.addPage([595, 842]);
    const bytesB = await docB.save();

    const merged = await mergeExistingPdfs(
      [
        { id: 'a', name: 'a.pdf', bytes: bytesA, pageCount: 2, sizeBytes: bytesA.byteLength },
        { id: 'b', name: 'b.pdf', bytes: bytesB, pageCount: 3, sizeBytes: bytesB.byteLength },
      ],
      'Fascicolo Unito',
    );
    expect(merged.pageCount).toBe(5);
    expect((await PDFDocument.load(merged.bytes)).getPageCount()).toBe(5);

    // Edit existing PDF: drop page 2, rotate 90°, stamp signature PNG & footer, encrypt
    const sigPng = createTransparentPng(160, 60);
    const sigDataUrl = `data:image/png;base64,${Buffer.from(sigPng.bytes).toString('base64')}`;

    const edited = await editExistingPdf(merged.bytes, {
      keptPageNumbers: [1, 3, 4, 5],
      rotateAllDegrees: 90,
      footerText: 'Pag. {pagina}/{totale}',
      watermarkText: 'APPROVATO',
      signaturePngDataUrl: sigDataUrl,
      signaturePosition: 'bottom-right',
      signaturePageTarget: 'last',
      signatureCaption: 'Firmato 26/12/2026',
      password: 'MST2026',
      title: 'Fascicolo Firmato',
    });

    expect(edited.pageCount).toBe(4);
    await expect(PDFDocument.load(edited.bytes)).rejects.toThrow(/encrypted/i);
    const loadedEnc = await PDFDocument.load(edited.bytes, { ignoreEncryption: true });
    expect(loadedEnc.isEncrypted).toBe(true);
    expect(loadedEnc.getPageCount()).toBe(4);
    expect(loadedEnc.getPage(0).getRotation().angle).toBe(90);
  });

  it('builds PDF with Editorial Cover Page, vector-clipped borderless fill, and PNG signature', async () => {
    const img = createTransparentPng(600, 800);
    const sigDataUrl = `data:image/png;base64,${Buffer.from(img.bytes).toString('base64')}`;

    const cfg = {
      ...createDefaultPdfConfig(),
      imageFit: 'fill' as const,
      marginMm: 0,
      coverPage: {
        enabled: true,
        title: 'Relazione Annuale MST',
        subtitle: 'Archivio 2026',
        author: 'Studio MST',
        dateText: '26/12/2026',
      },
      signature: {
        enabled: true,
        pngDataUrl: sigDataUrl,
        pageTarget: 'last' as const,
        position: 'bottom-right' as const,
        widthRatio: 0.25,
        caption: 'Firmato',
      },
    };

    const built = await buildPdfFromPayloads(
      [
        {
          id: 'p1',
          bytes: img.bytes,
          format: 'png',
          width: img.width,
          height: img.height,
          exifDate: null,
          ocrResult: null,
        },
      ],
      cfg,
    );

    // 1 cover page + 1 content page = 2 pages
    expect(built.pageCount).toBe(2);
    const parsed = await PDFDocument.load(built.bytes);
    expect(parsed.getPageCount()).toBe(2);
  });

  it('keeps weight limit opt-in (off by default) across defaults & presets and parses custom decimal MB & compressor directives', () => {
    const def = createDefaultPdfConfig();
    expect(def.maxSizeBudgetMb).toBeNull();
    for (const preset of PRESETS) {
      expect(preset.patch.maxSizeBudgetMb ?? null).toBeNull();
    }

    // "compatto" configures compact compressor WITHOUT forcing a 5 MB cap
    const compactRes = parseNaturalPdfCommand('Fallo compatto per email', def);
    expect(compactRes.nextConfig.maxSizeBudgetMb).toBeNull();
    expect(compactRes.nextConfig.compressor.profile).toBe('compact');

    // Explicit manual decimal MB + scale + grayscale
    const manualRes = parseNaturalPdfCommand('Limite 3.5 MB, scala 75%, scala di grigi', def);
    expect(manualRes.nextConfig.maxSizeBudgetMb).toBe(3.5);
    expect(manualRes.nextConfig.compressor.imageScalePercent).toBe(75);
    expect(manualRes.nextConfig.compressor.convertToGrayscale).toBe(true);
  });

  it('compresses an existing image-heavy PDF by recompressing embedded JPEG streams and stripping metadata', async () => {
    const bigJpeg = createHighResNoisyJpeg(1000, 1400, 95);
    const srcDoc = await PDFDocument.create();
    srcDoc.setCreator('Bloated Creator App');
    srcDoc.setProducer('Bloated Producer');
    const embedded = await srcDoc.embedJpg(bigJpeg.bytes);
    const page = srcDoc.addPage([595.28, 841.89]);
    page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    const srcBytes = await srcDoc.save({ useObjectStreams: false });

    // Deterministic JPEG reencoder using jpeg-js helper for Node/Vitest
    const compressed = await compressExistingPdf(
      srcBytes,
      {
        quality: 0.45,
        maxLongEdge: 900,
        imageScalePercent: 80,
        convertToGrayscale: true,
        stripMetadata: true,
        compressObjectStreams: true,
        maxSizeBudgetMb: null,
        outputTitle: 'Archivio Compresso',
      },
      {
        reencodeJpeg: async (_bytes, params) => {
          const smaller = createHighResNoisyJpeg(500, 700, Math.round(params.quality * 100));
          return { bytes: smaller.bytes, width: smaller.width, height: smaller.height };
        },
      },
    );

    expect(compressed.pageCount).toBe(1);
    expect(compressed.imagesRecompressed).toBe(1);
    expect(compressed.compressedSizeBytes).toBeLessThan(compressed.originalSizeBytes);
    expect(compressed.savedPercent).toBeGreaterThan(20);
    expect(compressed.budgetMet).toBe(true);

    const parsed = await PDFDocument.load(compressed.bytes);
    expect(parsed.getPageCount()).toBe(1);
  });
});
