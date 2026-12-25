import { describe, expect, it } from 'vitest';
import {
  applyVisualFilter,
  compositeAlpha,
  detectDocumentQuad,
  hasTransparency,
  warpPerspective,
} from '../../src/lib/documentDetector';
import { processRgbaPipeline } from '../../src/lib/imagePipeline';
import { computeSafeDimensions, DEFAULT_MAX_LONG_EDGE } from '../../src/lib/memoryGuard';
import { FULL_FRAME_QUAD } from '../../src/types';
import {
  createHighResNoisyJpeg,
  createReadableTextPng,
  createTiltedDocumentOnDarkBgPng,
  createTransparentPng,
} from '../helpers/syntheticImages';

describe('Image Pipeline & On-Device Vision Engine', () => {
  it('enforces mobile RAM cap on high-resolution images (> 2400 px)', () => {
    const highRes = createHighResNoisyJpeg(3200, 2400, 90);
    const safe = computeSafeDimensions(highRes.width, highRes.height, DEFAULT_MAX_LONG_EDGE);

    expect(safe.wasDownscaled).toBe(true);
    expect(Math.max(safe.width, safe.height)).toBeLessThanOrEqual(2400);
    expect(safe.width).toBe(2400);
    expect(safe.height).toBe(1800);

    const processed = processRgbaPipeline(highRes.data, highRes.width, highRes.height, {
      maxLongEdge: 1600,
      rotation: 0,
      cropEnabled: false,
      cropQuad: FULL_FRAME_QUAD,
      filter: 'balanced',
    });

    expect(Math.max(processed.width, processed.height)).toBeLessThanOrEqual(1600);
    expect(processed.width).toBe(1600);
    expect(processed.height).toBe(1200);
  });

  it('cleanly composites PNG transparency over white page background without black artifacts', () => {
    const pngSample = createTransparentPng(400, 500);
    expect(hasTransparency(pngSample.data)).toBe(true);

    const composited = compositeAlpha(pngSample.data, [255, 255, 255]);
    expect(hasTransparency(composited)).toBe(false);

    // Top-left transparent corner (0,0) must become solid white (255,255,255,255)
    expect(composited[0]).toBe(255);
    expect(composited[1]).toBe(255);
    expect(composited[2]).toBe(255);
    expect(composited[3]).toBe(255);

    // Center semi-transparent blue region must blend cleanly without turning black
    const midIdx = (150 * pngSample.width + 200) * 4;
    expect(composited[midIdx + 2]!).toBeGreaterThan(220);
    expect(composited[midIdx + 3]).toBe(255);
  });

  it('auto-detects 4 corners of a tilted document on dark background and rectifies perspective', () => {
    const tilted = createTiltedDocumentOnDarkBgPng(640, 800, 13);
    const detection = detectDocumentQuad(tilted.data, tilted.width, tilted.height);

    expect(detection.isFullFrame).toBe(false);
    expect(detection.confidence).toBeGreaterThan(0.65);

    const cornerDist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
      Math.hypot(a.x - b.x, a.y - b.y);

    // Each detected corner should lie within ~4% normalized distance of ground truth
    expect(cornerDist(detection.quad.topLeft, tilted.expectedQuad.topLeft)).toBeLessThan(0.04);
    expect(cornerDist(detection.quad.topRight, tilted.expectedQuad.topRight)).toBeLessThan(0.04);
    expect(cornerDist(detection.quad.bottomRight, tilted.expectedQuad.bottomRight)).toBeLessThan(
      0.04,
    );
    expect(cornerDist(detection.quad.bottomLeft, tilted.expectedQuad.bottomLeft)).toBeLessThan(
      0.04,
    );

    // Warp perspective and confirm rectified interior is bright paper (dark desk removed!)
    const rectified = warpPerspective(
      tilted.data,
      tilted.width,
      tilted.height,
      detection.quad,
      1200,
    );
    expect(rectified.width).toBeGreaterThan(200);
    expect(rectified.height).toBeGreaterThan(250);

    // Sample corners just inside rectified sheet (5% inset) — should be bright white paper, not dark desk
    const insetX = Math.floor(rectified.width * 0.06);
    const insetY = Math.floor(rectified.height * 0.06);
    const sampleIdx = (insetY * rectified.width + insetX) * 4;
    const lum =
      0.299 * rectified.data[sampleIdx]! +
      0.587 * rectified.data[sampleIdx + 1]! +
      0.114 * rectified.data[sampleIdx + 2]!;
    expect(lum).toBeGreaterThan(200);
  });

  it('enhances shaded text documents cleanly across all 4 visual filter profiles', () => {
    const textDoc = createReadableTextPng(600, 800);

    // Shaded right-side paper pixel in original image has reduced brightness
    const rightPaperIdx = (40 * textDoc.width + (textDoc.width - 20)) * 4;
    const originalLum = textDoc.data[rightPaperIdx]!;
    expect(originalLum).toBeLessThan(210);

    // 'document' profile removes shadow & brightens paper toward pure white
    const docEnhanced = applyVisualFilter(textDoc.data, textDoc.width, textDoc.height, 'document');
    expect(docEnhanced[rightPaperIdx]!).toBeGreaterThan(235);

    // 'bw' profile yields pure grayscale with high contrast between text and paper
    const bw = applyVisualFilter(textDoc.data, textDoc.width, textDoc.height, 'bw');
    expect(bw[rightPaperIdx]).toBe(bw[rightPaperIdx + 1]);
    expect(bw[rightPaperIdx]).toBe(bw[rightPaperIdx + 2]);
    expect(bw[rightPaperIdx]!).toBeGreaterThan(240);

    // 'balanced' profile preserves color and outputs opaque RGBA
    const balanced = applyVisualFilter(textDoc.data, textDoc.width, textDoc.height, 'balanced');
    expect(balanced.length).toBe(textDoc.data.length);
    expect(balanced[3]).toBe(255);
  });
});
