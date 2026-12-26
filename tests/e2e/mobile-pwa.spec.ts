import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { PAGE_SIZES_PT } from '../../src/lib/pdfEngine';
import {
  createHighResNoisyJpeg,
  createReadableTextPng,
  createTiltedDocumentOnDarkBgPng,
  createTransparentPng,
} from '../helpers/syntheticImages';

interface GeneratedFixtures {
  dir: string;
  transparentPng: string;
  highResJpeg: string;
  readableTextPng: string;
  tiltedDocPng: string;
  orderPage1: string;
  orderPage2: string;
  orderPage3: string;
}

let fixtures: GeneratedFixtures;

test.beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfmst-e2e-'));

  const transparent = createTransparentPng(540, 720);
  const highRes = createHighResNoisyJpeg(2800, 2100, 92);
  const textDoc = createReadableTextPng(800, 1060);
  const tilted = createTiltedDocumentOnDarkBgPng(760, 960, 14);

  const transparentPng = path.join(dir, 'transparent-logo.png');
  const highResJpeg = path.join(dir, 'high-res-photo.jpg');
  const readableTextPng = path.join(dir, 'readable-text.png');
  const tiltedDocPng = path.join(dir, 'tilted-document.png');
  const orderPage1 = path.join(dir, 'pag_1.png');
  const orderPage2 = path.join(dir, 'pag_2.png');
  const orderPage3 = path.join(dir, 'pag_3.png');

  fs.writeFileSync(transparentPng, transparent.bytes);
  fs.writeFileSync(highResJpeg, highRes.bytes);
  fs.writeFileSync(readableTextPng, textDoc.bytes);
  fs.writeFileSync(tiltedDocPng, tilted.bytes);
  fs.writeFileSync(orderPage1, transparent.bytes);
  fs.writeFileSync(orderPage2, textDoc.bytes);
  fs.writeFileSync(orderPage3, tilted.bytes);

  fixtures = {
    dir,
    transparentPng,
    highResJpeg,
    readableTextPng,
    tiltedDocPng,
    orderPage1,
    orderPage2,
    orderPage3,
  };
});

test.afterAll(() => {
  if (fixtures?.dir && fs.existsSync(fixtures.dir)) {
    fs.rmSync(fixtures.dir, { recursive: true, force: true });
  }
});

test.describe('PDF MST Mobile PWA End-to-End', () => {
  test('serves valid standalone PDF MST manifest and app icons without runtime errors', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'PDF MST', level: 1 })).toBeVisible();

    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBeTruthy();

    const manifestUrl = new URL(manifestHref!, page.url()).toString();
    const manifestRes = await request.get(manifestUrl);
    expect(manifestRes.status()).toBe(200);

    const manifest = (await manifestRes.json()) as {
      name: string;
      short_name: string;
      display: string;
      icons: Array<{ src: string; sizes: string; type: string }>;
    };

    expect(manifest.name).toBe('PDF MST');
    expect(manifest.display).toBe('standalone');
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    for (const icon of manifest.icons) {
      const iconUrl = new URL(icon.src, page.url()).toString();
      const iconRes = await request.get(iconUrl);
      expect(iconRes.status()).toBe(200);
      expect(iconRes.headers()['content-type']).toContain('image/png');
    }

    const cameraBox = await page.locator('#btn-dock-camera').boundingBox();
    const galleryBox = await page.locator('#btn-dock-gallery').boundingBox();
    const splitBox = await page.locator('#btn-dock-split').boundingBox();
    expect(cameraBox!.height).toBeGreaterThanOrEqual(44);
    expect(galleryBox!.height).toBeGreaterThanOrEqual(44);
    expect(splitBox!.height).toBeGreaterThanOrEqual(44);

    expect(pageErrors).toEqual([]);
  });

  test('imports 4 synthetic images, opens lazy crop editor with loupe, and exports valid PDF within 2 MB budget', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
      });
    });

    await page.goto('/');

    await page.locator('#input-gallery').setInputFiles([
      fixtures.transparentPng,
      fixtures.highResJpeg,
      fixtures.readableTextPng,
      fixtures.tiltedDocPng,
    ]);

    await expect(page.getByTestId('photo-card-0')).toBeVisible();
    await expect(page.getByTestId('photo-card-3')).toBeVisible();

    // Open lazy Crop & Filter Editor on the tilted document card
    await page.locator('#btn-crop-photo-3').click();
    await expect(page.locator('#crop-editor-modal')).toBeVisible();

    const cropToggle = page.locator('#toggle-single-photo-crop');
    if (!(await cropToggle.isChecked())) {
      await cropToggle.check();
    }
    await expect(page.locator('#crop-handle-topLeft')).toBeVisible();

    const handleBox = await page.locator('#crop-handle-topLeft').boundingBox();
    expect(handleBox).not.toBeNull();
    await page.mouse.move(handleBox!.x + handleBox!.width / 2, handleBox!.y + handleBox!.height / 2);
    await page.mouse.down();
    await expect(page.locator('#crop-magnifier-loupe')).toBeVisible();
    await page.mouse.move(
      handleBox!.x + handleBox!.width / 2 + 8,
      handleBox!.y + handleBox!.height / 2 + 8,
    );
    await page.mouse.up();

    await page.locator('#btn-editor-filter-document').click();
    await page.locator('#btn-crop-apply').click();
    await expect(page.locator('#crop-editor-modal')).toBeHidden();

    // Select 1-Tap Lightweight preset and tighten budget to 2 MB
    await page.locator('#btn-preset-lightweight').click();
    await page.locator('#btn-dock-settings').click();
    await expect(page.locator('#settings-sheet-backdrop')).toBeVisible();
    await page.locator('#btn-settings-tab-quality').click();
    await page.locator('#btn-budget-2').click();
    await page.locator('#btn-settings-close').click();

    // Live Preview
    await page.locator('#btn-dock-preview').click();
    await expect(page.locator('#preview-sheet-backdrop')).toBeVisible();
    await expect(page.getByText('Pagina 4 di 4').first()).toBeVisible();
    await page.locator('#btn-preview-close').click();

    // Export PDF
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-pdf').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename().endsWith('.pdf')).toBe(true);

    await expect(page.locator('#export-ready-sheet-backdrop')).toBeVisible();
    await expect(page.locator('#btn-export-sheet-download')).toBeVisible();
    await page.locator('#btn-export-sheet-close').click();

    const downloadedPath = await download.path();
    const pdfBytes = fs.readFileSync(downloadedPath!);
    expect(pdfBytes.byteLength).toBeGreaterThan(5_000);
    expect(pdfBytes.byteLength).toBeLessThanOrEqual(2 * 1024 * 1024);

    const parsedPdf = await PDFDocument.load(pdfBytes);
    expect(parsedPdf.getPageCount()).toBe(4);

    const p0 = parsedPdf.getPage(0).getSize();
    expect(Math.abs(p0.width - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(p0.height - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);

    const p1 = parsedPdf.getPage(1).getSize();
    expect(Math.abs(p1.width - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(p1.height - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);

    expect(pageErrors).toEqual([]);
  });

  test('smart auto-orders out-of-sequence pages and splits into chapter PDFs + ZIP', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    // Upload intentionally out of order: pag_3, pag_1, pag_2
    await page.locator('#input-gallery').setInputFiles([
      fixtures.orderPage3,
      fixtures.orderPage1,
      fixtures.orderPage2,
    ]);

    await expect(page.getByTestId('photo-card-2')).toBeVisible();
    await expect(page.getByTestId('photo-card-0')).toContainText('pag_3.png');

    // Run Smart Auto-Order
    await page.locator('#btn-smart-order-fast').click();
    await expect(page.getByTestId('photo-card-0')).toContainText('pag_1.png');
    await expect(page.getByTestId('photo-card-1')).toContainText('pag_2.png');
    await expect(page.getByTestId('photo-card-2')).toContainText('pag_3.png');
    await expect(page.locator('#btn-undo-order')).toBeVisible();

    // Open Split PDF Sheet & split manually into 2 parts (1-2, 3)
    await page.locator('#btn-dock-split').click();
    await expect(page.locator('#split-pdf-sheet-backdrop')).toBeVisible();
    await page.locator('#btn-split-mode-manual').click();
    await page.locator('#btn-manual-sub-ranges').click();
    await page.locator('#input-manual-ranges').fill('Cap1: 1-2, Cap2: 3');
    await page.locator('#btn-execute-split').click();

    await expect(page.getByTestId('split-result-0')).toBeVisible();
    await expect(page.getByTestId('split-result-1')).toBeVisible();
    await expect(page.locator('#btn-download-split-zip')).toBeVisible();

    const zipDownloadPromise = page.waitForEvent('download');
    await page.locator('#btn-download-split-zip').click();
    const zipDl = await zipDownloadPromise;
    expect(zipDl.suggestedFilename().endsWith('.zip')).toBe(true);
    const zipBytes = fs.readFileSync((await zipDl.path())!);
    expect(zipBytes[0]).toBe(0x50); // 'P'
    expect(zipBytes[1]).toBe(0x4b); // 'K'

    expect(pageErrors).toEqual([]);
  });

  test('executes natural-language command, converts Markdown/CSV/SVG + Note page, and exports PDF with cover', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
      });
    });

    const mdFile = path.join(fixtures.dir, 'appunti.md');
    const csvFile = path.join(fixtures.dir, 'spese.csv');
    const svgFile = path.join(fixtures.dir, 'schema.svg');

    fs.writeFileSync(mdFile, '# Appunti Riunione\n- Punto 1\n- Punto 2\nDocumento test.');
    fs.writeFileSync(csvFile, 'Voce;Importo\nStampa;24,00\nRilegatura;15,50');
    fs.writeFileSync(
      svgFile,
      '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#FAF8F4"/><circle cx="200" cy="150" r="80" fill="#9A3224"/></svg>',
    );

    await page.goto('/');

    // 1) Type natural-language command
    await page
      .locator('#input-nl-command')
      .fill('A4 senza bordi, titolo "Dossier Universale", copertina "Copertina Dossier", filigrana BOZZA');
    await page.locator('#btn-run-nl-command').click();
    await expect(page.locator('#nl-command-applied-pills')).toBeVisible();
    await expect(page.locator('#nl-command-applied-pills')).toContainText('Senza bordi');
    await expect(page.locator('#nl-command-applied-pills')).toContainText('Copertina');

    // 2) Upload mixed Markdown + CSV + SVG files directly through universal picker
    await page.locator('#input-gallery').setInputFiles([mdFile, csvFile, svgFile]);
    await expect(page.getByTestId('photo-card-0')).toBeVisible();
    await expect(page.getByTestId('photo-card-2')).toBeVisible();

    // 3) Open Strumenti Hub -> Firma/Note -> insert a custom typed Note page
    await page.locator('#btn-dock-tools').click();
    await expect(page.locator('#pdf-tools-sheet-backdrop')).toBeVisible();
    await page.locator('#btn-tools-tab-sign-note').click();
    await page.locator('#input-note-title').fill('Note Finali');
    await page.locator('#input-note-body').fill('Conclusione creata direttamente dentro PDF MST.');
    await page.locator('#btn-add-note-page').click();
    await page.locator('#btn-tools-close').click();

    await expect(page.getByTestId('photo-card-3')).toBeVisible();

    // 4) Export PDF -> should have 1 cover page + 4 converted pages = 5 valid pages!
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-pdf').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('Dossier_Universale');

    const pdfBytes = fs.readFileSync((await download.path())!);
    const parsedPdf = await PDFDocument.load(pdfBytes);
    expect(parsedPdf.getPageCount()).toBe(5);

    expect(pageErrors).toEqual([]);
  });

  test('keeps weight limit opt-in by default, allows custom manual MB & Compressor settings, and compresses an existing PDF', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Create a synthetic existing PDF containing a high-res JPEG to compress
    const samplePdfPath = path.join(fixtures.dir, 'pesante.pdf');
    const srcPdf = await PDFDocument.create();
    const imgBytes = fs.readFileSync(fixtures.highResJpeg);
    const embedded = await srcPdf.embedJpg(imgBytes);
    const p = srcPdf.addPage([595.28, 841.89]);
    p.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    const rawPdfBytes = await srcPdf.save({ useObjectStreams: false });
    fs.writeFileSync(samplePdfPath, Buffer.from(rawPdfBytes));

    await page.goto('/');

    // 1) Open Compressor directly from Empty State tile and compress the existing PDF
    await page.locator('#btn-empty-compress-pdf').click();
    await expect(page.locator('#pdf-tools-sheet-backdrop')).toBeVisible();
    await page.locator('#input-compress-pdf').setInputFiles(samplePdfPath);
    await page.locator('#btn-execute-compress-pdf').click();
    await expect(page.locator('#tools-download-banner')).toBeVisible();
    await page.locator('#btn-tools-close').click();

    // 2) Upload a photo and confirm weight limit is OFF by default even after selecting Compatto preset
    await page.locator('#input-gallery').setInputFiles([fixtures.highResJpeg]);
    await expect(page.getByTestId('photo-card-0')).toBeVisible();
    await page.locator('#btn-preset-lightweight').click();

    // Open Compressor tab directly via clickable status pill
    await page.locator('#btn-quick-compressor').click();
    await expect(page.locator('#settings-sheet-backdrop')).toBeVisible();
    await expect(page.locator('#toggle-budget-limit')).not.toBeChecked();

    // Manually enter custom decimal limit 3.5 MB
    await page.locator('#input-budget-mb').fill('3.5');
    await page.locator('#input-budget-mb').blur();
    await expect(page.locator('#toggle-budget-limit')).toBeChecked();

    // Toggle Compressor grayscale option
    await page.locator('#toggle-compressor-grayscale').check({ force: true });
    await page.locator('#btn-settings-close').click();

    await expect(page.locator('#btn-quick-compressor')).toContainText('Limite: 3.5 MB');
    await expect(page.locator('#btn-quick-compressor')).toContainText('Grigi');

    expect(pageErrors).toEqual([]);
  });
});
