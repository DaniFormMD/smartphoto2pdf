import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { inspectExistingPdf, splitExistingPdfBytes } from '../../src/lib/pdfSplitter';
import { processSplitChatMessage } from '../../src/lib/splitChatEngine';
import {
  classifyUploadedFile,
  extractLegacyPptSlides,
  extractPptxSlides,
} from '../../src/lib/universalConverter';
import { createTransparentPng } from '../helpers/syntheticImages';

async function buildSyntheticBookPdf(
  pagesSpec: Array<{ heading?: string; body: string; runningHeader?: string }>,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  for (const spec of pagesSpec) {
    const page = doc.addPage([595.28, 841.89]);
    let y = 780;
    if (spec.runningHeader) {
      page.drawText(spec.runningHeader, { x: 50, y: 818, size: 9, font: fontReg });
    }
    if (spec.heading) {
      page.drawText(spec.heading, { x: 50, y, size: 22, font: fontBold });
      y -= 36;
    }
    const lines = spec.body.split('\n');
    for (const line of lines) {
      page.drawText(line, { x: 50, y, size: 11, font: fontReg });
      y -= 16;
    }
  }

  return doc.save();
}

describe('Deep Book Analysis & Conversational Split PDF Chat', () => {
  it('detects real chapters in a multi-chapter book (ignoring running headers) and extracts ONLY requested chapters via chat', async () => {
    const running = 'Manuale Universitario di Fisica';
    const pagesSpec: Array<{ heading?: string; body: string; runningHeader?: string }> = [
      { heading: 'Introduzione', body: 'Prefazione del manuale e guida allo studio del corso.\nObiettivi didattici generali.', runningHeader: running },
      { body: 'Struttura del manuale e convenzioni matematiche usate nei capitoli.', runningHeader: running },
      // Capitolo 1: pages 3..7 (5 pages)
      { heading: 'Capitolo 1: Meccanica Classica', body: 'Cinematica, dinamica, leggi di Newton, forza e accelerazione dei corpi rigidi.', runningHeader: running },
      { body: 'Moto rettilineo uniforme e moto uniformemente accelerato con esempi pratici.', runningHeader: running },
      { body: 'Energia cinetica, lavoro meccanico e conservazione della quantita di moto.', runningHeader: running },
      { body: 'Oscillatore armonico semplice, pendolo e forza elastica di Hooke.', runningHeader: running },
      { body: 'Gravitazione universale e moto orbitale dei pianeti secondo Keplero.', runningHeader: running },
      // Capitolo 2: pages 8..13 (6 pages)
      { heading: 'Capitolo 2: Termodinamica', body: 'Temperatura, calore specifico, gas perfetti e primo principio della termodinamica.', runningHeader: running },
      { body: 'Trasformazioni isoterme, isobare, isocore e adiabatiche nei gas ideali.', runningHeader: running },
      { body: 'Ciclo di Carnot, macchine termiche e rendimento massimo teorico.', runningHeader: running },
      { body: 'Secondo principio della termodinamica ed entropia dei sistemi isolati.', runningHeader: running },
      { body: 'Potenziali termodinamici, entalpia ed energia libera di Gibbs.', runningHeader: running },
      { body: 'Trasmissione del calore per conduzione, convezione e irraggiamento.', runningHeader: running },
      // Capitolo 3: pages 14..18 (5 pages)
      { heading: 'Capitolo 3: Elettromagnetismo', body: 'Carica elettrica, legge di Coulomb, campo elettrico e teorema di Gauss.', runningHeader: running },
      { body: 'Potenziale elettrostatico, condensatori e dielettrici nei circuiti.', runningHeader: running },
      { body: 'Corrente elettrica, legge di Ohm, resistori e leggi di Kirchhoff.', runningHeader: running },
      { body: 'Campo magnetico, forza di Lorentz e legge di Ampere.', runningHeader: running },
      { body: 'Induzione elettromagnetica di Faraday ed equazioni di Maxwell.', runningHeader: running },
    ];

    const bookBytes = await buildSyntheticBookPdf(pagesSpec);
    const info = await inspectExistingPdf(bookBytes, 'Manuale_Fisica.pdf');

    expect(info.pageCount).toBe(18);
    expect(info.bookAnalysis?.hasDigitalText).toBe(true);
    expect(info.bookAnalysis?.detectionMethod).toBe('headings');
    expect(info.suggestedChapters.length).toBe(4);
    expect(info.suggestedChapters[1]!.startPage).toBe(3);
    expect(info.suggestedChapters[1]!.endPage).toBe(7);
    expect(info.suggestedChapters[2]!.startPage).toBe(8);
    expect(info.suggestedChapters[2]!.endPage).toBe(13);

    // Chat request 1: ONLY Chapter 1 and Chapter 2 as separate PDFs (flexible intervals, NOT 10-page chunks!)
    const chatRes = processSplitChatMessage('Dammi il pdf di solo il Capitolo 1 e Capitolo 2', {
      fileName: info.fileName,
      totalPages: info.pageCount,
      detectedChapters: info.suggestedChapters,
      currentSelection: info.suggestedChapters,
      bookAnalysis: info.bookAnalysis,
    });

    expect(chatRes.autoExecute).toBe(true);
    expect(chatRes.segments).not.toBeNull();
    expect(chatRes.segments!.length).toBe(2);
    expect(chatRes.segments![0]!.startPage).toBe(3);
    expect(chatRes.segments![0]!.endPage).toBe(7);
    expect(chatRes.segments![1]!.startPage).toBe(8);
    expect(chatRes.segments![1]!.endPage).toBe(13);

    const splitParts = await splitExistingPdfBytes(bookBytes, chatRes.segments!, 'Manuale_Fisica');
    expect(splitParts.length).toBe(2);
    expect(splitParts[0]!.pageCount).toBe(5);
    expect(splitParts[1]!.pageCount).toBe(6);

    const parsedCap1 = await PDFDocument.load(splitParts[0]!.bytes);
    const parsedCap2 = await PDFDocument.load(splitParts[1]!.bytes);
    expect(parsedCap1.getPageCount()).toBe(5);
    expect(parsedCap2.getPageCount()).toBe(6);

    // Chat request 2: Combine non-contiguous Chapter 1 and Chapter 3 into 1 single PDF
    const combinedRes = processSplitChatMessage(
      'Dammi un unico PDF con solo Capitolo 1 e Capitolo 3 insieme',
      {
        fileName: info.fileName,
        totalPages: info.pageCount,
        detectedChapters: info.suggestedChapters,
        currentSelection: info.suggestedChapters,
        bookAnalysis: info.bookAnalysis,
      },
    );
    expect(combinedRes.segments?.length).toBe(1);
    expect(combinedRes.segments![0]!.pageNumbers?.length).toBe(10);

    const mergedParts = await splitExistingPdfBytes(bookBytes, combinedRes.segments!, 'Manuale_Fisica');
    expect(mergedParts.length).toBe(1);
    expect(mergedParts[0]!.pageCount).toBe(10);
  });

  it('segments a chapterless PDF by semantic context/topic shift and extracts a topic requested via chat', async () => {
    const bioBody =
      'La cellula vegetale esegue la fotosintesi clorofilliana nei cloroplasti trasformando anidride carbonica e acqua in glucosio e ossigeno. Mitocondri, ribosomi e DNA regolano il metabolismo cellulare biologico.';
    const financeBody =
      'Il bilancio aziendale annuale registra fatture attive, ricavi netti, imposte IVA, stato patrimoniale, conto economico e flussi di cassa per la contabilita fiscale della societa.';

    const bookBytes = await buildSyntheticBookPdf([
      { body: bioBody },
      { body: bioBody },
      { body: bioBody },
      { body: bioBody },
      { body: bioBody },
      { body: financeBody },
      { body: financeBody },
      { body: financeBody },
      { body: financeBody },
      { body: financeBody },
    ]);

    const info = await inspectExistingPdf(bookBytes, 'Appunti_Misti.pdf');
    expect(info.bookAnalysis?.detectionMethod).toBe('context');
    expect(info.suggestedChapters.length).toBeGreaterThanOrEqual(2);
    expect(info.suggestedChapters[0]!.startPage).toBe(1);
    expect(info.suggestedChapters[0]!.endPage).toBe(5);
    expect(info.suggestedChapters[1]!.startPage).toBe(6);
    expect(info.suggestedChapters[1]!.endPage).toBe(10);

    // Request ONLY the topic about bilancio / fatture via chat
    const topicRes = processSplitChatMessage('Dammi solo la parte che parla di bilancio e fatture', {
      fileName: info.fileName,
      totalPages: info.pageCount,
      detectedChapters: info.suggestedChapters,
      currentSelection: info.suggestedChapters,
      bookAnalysis: info.bookAnalysis,
    });

    expect(topicRes.autoExecute).toBe(true);
    expect(topicRes.segments?.length).toBe(1);
    expect(topicRes.segments![0]!.startPage).toBe(6);
    expect(topicRes.segments![0]!.endPage).toBe(10);
  });

  it('detects standalone giant chapter numerals ("1", "2", "3"), kerning-split words, and unpunctuated headings + answers comprehension questions in chat', async () => {
    const doc = await PDFDocument.create();
    const fBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fReg = await doc.embedFont(StandardFonts.Helvetica);

    // Page 1: Cover
    const p1 = doc.addPage([595.28, 841.89]);
    p1.drawText('Romanzo di Prova', { x: 80, y: 500, size: 28, font: fBold });

    // Pages 2..4: Standalone huge "1" + title on next line (Italian novel/textbook style)
    const p2 = doc.addPage([595.28, 841.89]);
    p2.drawText('1', { x: 280, y: 740, size: 32, font: fBold });
    p2.drawText('LA PARTENZA', { x: 200, y: 700, size: 18, font: fBold });
    p2.drawText('Il treno lascio la stazione di Milano alle prime luci del mattino.', { x: 50, y: 640, size: 11, font: fReg });
    const p3 = doc.addPage([595.28, 841.89]);
    p3.drawText('Durante il viaggio attraverso la pianura padana nevicava leggermente.', { x: 50, y: 740, size: 11, font: fReg });
    const p4 = doc.addPage([595.28, 841.89]);
    p4.drawText('Arrivarono al confine prima del tramonto senza intoppi.', { x: 50, y: 740, size: 11, font: fReg });

    // Pages 5..7: Standalone huge "2" + title on next line
    const p5 = doc.addPage([595.28, 841.89]);
    p5.drawText('2', { x: 280, y: 740, size: 32, font: fBold });
    p5.drawText('IL RITORNO', { x: 210, y: 700, size: 18, font: fBold });
    p5.drawText('Dopo mesi trascorsi in montagna decisero di tornare a casa.', { x: 50, y: 640, size: 11, font: fReg });
    const p6 = doc.addPage([595.28, 841.89]);
    p6.drawText('Le lettere accumulate sul tavolo raccontavano tutto quello che era successo.', { x: 50, y: 740, size: 11, font: fReg });
    const p7 = doc.addPage([595.28, 841.89]);
    p7.drawText('La primavera aveva finalmente trasformato i giardini della citta.', { x: 50, y: 740, size: 11, font: fReg });

    // Pages 8..9: Standalone huge "3" + title on next line
    const p8 = doc.addPage([595.28, 841.89]);
    p8.drawText('3', { x: 280, y: 740, size: 32, font: fBold });
    p8.drawText('EPILOGO FINALE', { x: 195, y: 700, size: 18, font: fBold });
    p8.drawText('Tutto si concluse serenamente con una nuova prospettiva.', { x: 50, y: 640, size: 11, font: fReg });
    const p9 = doc.addPage([595.28, 841.89]);
    p9.drawText('Fine del racconto.', { x: 50, y: 740, size: 11, font: fReg });

    const bytes = await doc.save();
    const info = await inspectExistingPdf(bytes, 'Romanzo_Numerato.pdf');

    expect(info.bookAnalysis?.detectionMethod).toBe('headings');
    // Cover (1) + Cap 1 (2-4) + Cap 2 (5-7) + Cap 3 (8-9) = 4 segments
    expect(info.suggestedChapters.length).toBe(4);
    expect(info.suggestedChapters[1]!.chapterNumber).toBe(1);
    expect(info.suggestedChapters[1]!.startPage).toBe(2);
    expect(info.suggestedChapters[1]!.endPage).toBe(4);
    expect(info.suggestedChapters[2]!.chapterNumber).toBe(2);
    expect(info.suggestedChapters[2]!.startPage).toBe(5);
    expect(info.suggestedChapters[2]!.endPage).toBe(7);

    // Chat comprehension: ask what Chapter 2 is about & read page 2
    const aboutCap2 = processSplitChatMessage('Di cosa parla il Capitolo 2?', {
      fileName: info.fileName,
      totalPages: info.pageCount,
      detectedChapters: info.suggestedChapters,
      currentSelection: info.suggestedChapters,
      bookAnalysis: info.bookAnalysis,
    });
    expect(aboutCap2.reply).toContain('IL RITORNO');
    expect(aboutCap2.reply).toContain('pag. 5–7');

    const readPg2 = processSplitChatMessage('Leggi pagina 2', {
      fileName: info.fileName,
      totalPages: info.pageCount,
      detectedChapters: info.suggestedChapters,
      currentSelection: info.suggestedChapters,
      bookAnalysis: info.bookAnalysis,
    });
    expect(readPg2.reply).toContain('stazione di Milano');
  });

  it('reconstructs chapters from a back-of-book Italian Indice with column gaps and kerning-split text', async () => {
    const doc = await PDFDocument.create();
    const fBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fReg = await doc.embedFont(StandardFonts.Helvetica);

    // Pages 1..2: Front matter (offset = +2)
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([595.28, 841.89]);
      p.drawText('Edizioni Archivi Italiani', { x: 60, y: 740, size: 12, font: fReg });
    }
    // Pages 3..5: Body section 1 (printed page 1..3), with kerning-split spans on page 3!
    const b1 = doc.addPage([595.28, 841.89]);
    b1.drawText('Orig', { x: 60, y: 750, size: 14, font: fBold });
    b1.drawText('ini', { x: 89, y: 750, size: 14, font: fBold });
    b1.drawText(' storiche del Mediterraneo', { x: 106, y: 750, size: 14, font: fBold });
    b1.drawText('Testo dettagliato sulle origini marittime e i commerci antichi.', { x: 60, y: 700, size: 11, font: fReg });
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([595.28, 841.89]);
      p.drawText('Continuazione sulle rotte commerciali e i porti fenici.', { x: 60, y: 740, size: 11, font: fReg });
    }
    // Pages 6..8: Body section 2 (printed page 4..6)
    const b2 = doc.addPage([595.28, 841.89]);
    b2.drawText('Espansione commerciale rinascimentale', { x: 60, y: 750, size: 14, font: fBold });
    b2.drawText('Le repubbliche marinare di Venezia e Genova dominano i traffici.', { x: 60, y: 700, size: 11, font: fReg });
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([595.28, 841.89]);
      p.drawText('Banche, lettere di cambio e rotte verso oriente.', { x: 60, y: 740, size: 11, font: fReg });
    }
    // Page 9: Back-of-book Italian Indice (NO dots, right-aligned page numbers!)
    const toc = doc.addPage([595.28, 841.89]);
    toc.drawText('INDICE', { x: 60, y: 760, size: 18, font: fBold });
    toc.drawText('Capitolo 1 Origini storiche del Mediterraneo', { x: 60, y: 710, size: 11, font: fReg });
    toc.drawText('1', { x: 500, y: 710, size: 11, font: fReg });
    toc.drawText('Capitolo 2 Espansione commerciale rinascimentale', { x: 60, y: 685, size: 11, font: fReg });
    toc.drawText('4', { x: 500, y: 685, size: 11, font: fReg });

    const bytes = await doc.save();
    const info = await inspectExistingPdf(bytes, 'Storia_Commercio.pdf');

    expect(info.bookAnalysis?.detectionMethod).toBe('toc');
    // Offset calibrated to +2: Cap 1 -> PDF page 3..5, Cap 2 -> PDF page 6..9
    const cap1 = info.suggestedChapters.find((c) => c.chapterNumber === 1);
    const cap2 = info.suggestedChapters.find((c) => c.chapterNumber === 2);
    expect(cap1).toBeDefined();
    expect(cap2).toBeDefined();
    expect(cap1!.startPage).toBe(3);
    expect(cap1!.endPage).toBe(5);
    expect(cap2!.startPage).toBe(6);
  });
});

describe('PowerPoint Converters (.pptx & legacy .ppt)', () => {
  it('extracts ordered slides, bullets, tables, and embedded images from .pptx archives', async () => {
    const png = createTransparentPng(200, 120);
    const presXml = `<?xml version="1.0" encoding="UTF-8"?>
      <p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst>
        <p:sldSz cx="12192000" cy="6858000"/>
      </p:presentation>`;
    const presRels = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rId1" Target="slides/slide1.xml"/>
        <Relationship Id="rId2" Target="slides/slide2.xml"/>
      </Relationships>`;
    const slide1Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Piano Strategico 2026</a:t></a:r></a:p></p:txBody></p:sp>
          <p:sp><p:nvSpPr><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Presentazione PDF MST</a:t></a:r></a:p></p:txBody></p:sp>
        </p:spTree></p:cSld>
      </p:sld>`;
    const slide2Xml = `<?xml version="1.0" encoding="UTF-8"?>
      <p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <p:cSld><p:spTree>
          <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>Risultati Q4</a:t></a:r></a:p></p:txBody></p:sp>
          <p:sp><p:nvSpPr><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr><p:txBody>
            <a:p><a:r><a:t>Crescita vendite +28%</a:t></a:r></a:p>
            <a:p><a:pPr lvl="1"/><a:r><a:t>Espansione mobile offline</a:t></a:r></a:p>
          </p:txBody></p:sp>
          <p:pic><p:blipFill><a:blip r:embed="rIdImg1"/></p:blipFill></p:pic>
          <a:tbl>
            <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Area</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Valore</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
            <a:tr><a:tc><a:txBody><a:p><a:r><a:t>Italia</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>120k</a:t></a:r></a:p></a:txBody></a:tc></a:tr>
          </a:tbl>
        </p:spTree></p:cSld>
      </p:sld>`;
    const slide2Rels = `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rIdImg1" Target="../media/image1.png"/>
      </Relationships>`;

    const pptxBytes = zipSync({
      'ppt/presentation.xml': strToU8(presXml),
      'ppt/_rels/presentation.xml.rels': strToU8(presRels),
      'ppt/slides/slide1.xml': strToU8(slide1Xml),
      'ppt/slides/slide2.xml': strToU8(slide2Xml),
      'ppt/slides/_rels/slide2.xml.rels': strToU8(slide2Rels),
      'ppt/media/image1.png': png.bytes,
    });

    const slides = await extractPptxSlides(pptxBytes);
    expect(slides.length).toBe(2);
    expect(slides[0]!.isWidescreen).toBe(true);
    expect(slides[0]!.title).toBe('Piano Strategico 2026');
    expect(slides[0]!.subtitle).toBe('Presentazione PDF MST');
    expect(slides[1]!.title).toBe('Risultati Q4');
    expect(slides[1]!.bullets).toEqual([
      { text: 'Crescita vendite +28%', level: 0 },
      { text: 'Espansione mobile offline', level: 1 },
    ]);
    expect(slides[1]!.tables[0]).toEqual([
      ['Area', 'Valore'],
      ['Italia', '120k'],
    ]);
    expect(slides[1]!.images.length).toBe(1);

    // Check file classification
    expect(classifyUploadedFile(new File([''], 'deck.pptx'))).toBe('pptx');
    expect(classifyUploadedFile(new File([''], 'legacy.ppt'))).toBe('ppt');
  });

  it('extracts slides from legacy binary .ppt record streams (UTF-16LE and Latin-1)', () => {
    const buildRecord = (recType: number, payload: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + payload.byteLength);
      const dv = new DataView(out.buffer);
      dv.setUint16(0, 0x0000, true); // atom (ver 0)
      dv.setUint16(2, recType, true);
      dv.setUint32(4, payload.byteLength, true);
      out.set(payload, 8);
      return out;
    };
    const u32 = (v: number) => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, v, true);
      return b;
    };
    const utf16 = (s: string) => {
      const b = new Uint8Array(s.length * 2);
      const dv = new DataView(b.buffer);
      for (let i = 0; i < s.length; i++) dv.setUint16(i * 2, s.charCodeAt(i), true);
      return b;
    };
    const latin1 = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

    const parts = [
      buildRecord(0x0ff0, u32(0)), // Title
      buildRecord(0x0fa0, utf16('Lezione 1: Storia')),
      buildRecord(0x0ff0, u32(1)), // Body
      buildRecord(0x0fa8, latin1('Rinascimento italiano\rArchitettura e arte')),
      buildRecord(0x0ff0, u32(0)), // Slide 2 Title
      buildRecord(0x0fa0, utf16('Lezione 2: Conclusione')),
    ];
    const totalLen = parts.reduce((a, b) => a + b.byteLength, 0);
    const stream = new Uint8Array(totalLen);
    let off = 0;
    for (const p of parts) {
      stream.set(p, off);
      off += p.byteLength;
    }

    const slides = extractLegacyPptSlides(stream);
    expect(slides.length).toBe(2);
    expect(slides[0]!.title).toBe('Lezione 1: Storia');
    expect(slides[0]!.bullets.map((b) => b.text)).toEqual([
      'Rinascimento italiano',
      'Architettura e arte',
    ]);
    expect(slides[1]!.title).toBe('Lezione 2: Conclusione');
  });
});
