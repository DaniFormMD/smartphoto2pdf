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
}

let fixtures: GeneratedFixtures;

test.beforeAll(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartphoto2pdf-e2e-'));

  const transparent = createTransparentPng(540, 720);
  const highRes = createHighResNoisyJpeg(2800, 2100, 92);
  const textDoc = createReadableTextPng(800, 1060);
  const tilted = createTiltedDocumentOnDarkBgPng(760, 960, 14);

  const transparentPng = path.join(dir, 'transparent-logo.png');
  const highResJpeg = path.join(dir, 'high-res-photo.jpg');
  const readableTextPng = path.join(dir, 'readable-text.png');
  const tiltedDocPng = path.join(dir, 'tilted-document.png');

  fs.writeFileSync(transparentPng, transparent.bytes);
  fs.writeFileSync(highResJpeg, highRes.bytes);
  fs.writeFileSync(readableTextPng, textDoc.bytes);
  fs.writeFileSync(tiltedDocPng, tilted.bytes);

  fixtures = { dir, transparentPng, highResJpeg, readableTextPng, tiltedDocPng };
});

test.afterAll(() => {
  if (fixtures?.dir && fs.existsSync(fixtures.dir)) {
    fs.rmSync(fixtures.dir, { recursive: true, force: true });
  }
});

test.describe('SmartPhoto2PDF Mobile PWA End-to-End', () => {
  test('serves valid standalone PWA manifest and app icons without runtime errors', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'SmartPhoto2PDF', level: 1 })).toBeVisible();

    // Verify manifest link exists and fetches valid standalone PWA manifest JSON
    const manifestHref = await page
      .locator('link[rel="manifest"]')
      .getAttribute('href');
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

    expect(manifest.name).toBe('SmartPhoto2PDF');
    expect(manifest.display).toBe('standalone');
    expect(Array.isArray(manifest.icons)).toBe(true);
    expect(manifest.icons.length).toBeGreaterThanOrEqual(2);

    // Verify every manifest icon actually exists and returns PNG bytes
    for (const icon of manifest.icons) {
      const iconUrl = new URL(icon.src, page.url()).toString();
      const iconRes = await request.get(iconUrl);
      expect(iconRes.status()).toBe(200);
      expect(iconRes.headers()['content-type']).toContain('image/png');
    }

    // Verify bottom touch targets meet >= 44x44 px accessibility rule
    const cameraBox = await page.locator('#btn-dock-camera').boundingBox();
    const galleryBox = await page.locator('#btn-dock-gallery').boundingBox();
    expect(cameraBox).not.toBeNull();
    expect(galleryBox).not.toBeNull();
    expect(cameraBox!.height).toBeGreaterThanOrEqual(44);
    expect(galleryBox!.height).toBeGreaterThanOrEqual(44);

    expect(pageErrors).toEqual([]);
  });

  test('imports 4 synthetic images, opens crop editor with loupe, and exports valid PDF within MB budget', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // Disable Web Share API in test context so Playwright deterministically captures the classic PDF download fallback
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
      });
    });

    await page.goto('/');

    // Upload all 4 synthetic test images via multi-select Gallery input
    await page.locator('#input-gallery').setInputFiles([
      fixtures.transparentPng,
      fixtures.highResJpeg,
      fixtures.readableTextPng,
      fixtures.tiltedDocPng,
    ]);

    // All 4 cards should render after off-main-thread Web Worker import
    await expect(page.getByTestId('photo-card-0')).toBeVisible();
    await expect(page.getByTestId('photo-card-3')).toBeVisible();

    // Open Crop & Filter Editor on the 4th card (tilted document on dark background)
    await page.locator('#btn-crop-photo-3').click();
    await expect(page.locator('#crop-editor-modal')).toBeVisible();

    // Enable crop if not active and verify 4 corner handles + loupe activation on pointerdown
    const cropToggle = page.locator('#toggle-single-photo-crop');
    if (!(await cropToggle.isChecked())) {
      await cropToggle.check();
    }
    await expect(page.locator('#crop-handle-topLeft')).toBeVisible();
    await expect(page.locator('#crop-handle-bottomRight')).toBeVisible();

    // Drag a corner handle slightly to verify the magnifying loupe renders above pointer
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

    // Switch visual filter to "Documento Nitido" and apply
    await page.locator('#btn-editor-filter-document').click();
    await page.locator('#btn-crop-apply').click();
    await expect(page.locator('#crop-editor-modal')).toBeHidden();

    // Select 1-Tap Preset "Allegato Leggero" (A4, auto orientation, max 5 MB)
    await page.locator('#btn-preset-lightweight').click();

    // Tighten budget to 2 MB inside Settings bottom sheet to exercise adaptive compression
    await page.locator('#btn-dock-settings').click();
    await expect(page.locator('#settings-sheet-backdrop')).toBeVisible();
    await page.locator('#btn-settings-tab-quality').click();
    await page.locator('#btn-budget-2').click();
    await page.locator('#btn-settings-close').click();

    // Open Live Preview sheet and confirm 4 pages previewed
    await page.locator('#btn-dock-preview').click();
    await expect(page.locator('#preview-sheet-backdrop')).toBeVisible();
    await expect(page.getByText('Pagina 4 di 4').first()).toBeVisible();
    await page.locator('#btn-preview-close').click();

    // Export PDF and capture downloaded file
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-pdf').click();
    const download = await downloadPromise;
    expect(download.suggestedFilename().endsWith('.pdf')).toBe(true);

    // ExportReadySheet must also be visible with fresh-gesture direct download & compatibility buttons
    await expect(page.locator('#export-ready-sheet-backdrop')).toBeVisible();
    await expect(page.locator('#btn-export-sheet-download')).toBeVisible();
    await expect(page.locator('#btn-export-sheet-dataurl')).toBeVisible();

    const directDownloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-sheet-download').click();
    const directDownload = await directDownloadPromise;
    expect(directDownload.suggestedFilename().endsWith('.pdf')).toBe(true);
    await page.locator('#btn-export-sheet-close').click();

    const downloadedPath = await download.path();
    expect(downloadedPath).toBeTruthy();
    const pdfBytes = fs.readFileSync(downloadedPath!);

    // (c) Verify adaptive compression respected the 2 MB file-size budget
    const twoMbBytes = 2 * 1024 * 1024;
    expect(pdfBytes.byteLength).toBeGreaterThan(5_000);
    expect(pdfBytes.byteLength).toBeLessThanOrEqual(twoMbBytes);

    // (a) & (b) Re-parse with pdf-lib and assert exact page count and A4 dimensions (±1 pt)
    const parsedPdf = await PDFDocument.load(pdfBytes);
    expect(parsedPdf.getPageCount()).toBe(4);

    // Page 0 (portrait 540x720) -> A4 Portrait
    const p0 = parsedPdf.getPage(0).getSize();
    expect(Math.abs(p0.width - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(p0.height - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);

    // Page 1 (landscape high-res 2800x2100) -> A4 Landscape via adaptive orientation
    const p1 = parsedPdf.getPage(1).getSize();
    expect(Math.abs(p1.width - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);
    expect(Math.abs(p1.height - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);

    expect(pageErrors).toEqual([]);
  });

  test('applies 1-Tap Album Foto preset (2 photos per page, A4 portrait) and exports 2-page PDF for 4 photos', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', {
        value: undefined,
        configurable: true,
      });
    });

    await page.goto('/');
    await page.locator('#input-gallery').setInputFiles([
      fixtures.transparentPng,
      fixtures.readableTextPng,
      fixtures.tiltedDocPng,
      fixtures.transparentPng,
    ]);

    await expect(page.getByTestId('photo-card-3')).toBeVisible();
    await page.locator('#btn-preset-album').click();

    const downloadPromise = page.waitForEvent('download');
    await page.locator('#btn-export-pdf').click();
    const download = await downloadPromise;
    const pdfBytes = fs.readFileSync((await download.path())!);

    const parsedPdf = await PDFDocument.load(pdfBytes);
    expect(parsedPdf.getPageCount()).toBe(2);

    const size = parsedPdf.getPage(0).getSize();
    expect(Math.abs(size.width - PAGE_SIZES_PT.a4.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(size.height - PAGE_SIZES_PT.a4.height)).toBeLessThanOrEqual(1);
  });
});
