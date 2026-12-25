import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import type { CropQuad } from '../../src/types';

export interface SyntheticRgbaImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  bytes: Uint8Array;
  mimeType: 'image/png' | 'image/jpeg';
}

export interface TiltedDocumentSample extends SyntheticRgbaImage {
  expectedQuad: CropQuad;
}

/** Minimal 5x7 crisp bitmap font for generating legible text inside synthetic test images */
const FONT_5X7: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10001', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

export function encodeRgbaToPng(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const png = new PNG({ width, height });
  png.data.set(data);
  return new Uint8Array(PNG.sync.write(png));
}

export function encodeRgbaToJpeg(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  quality = 85,
): Uint8Array {
  const encoded = jpeg.encode(
    {
      data: Buffer.from(data.buffer, data.byteOffset, data.byteLength),
      width,
      height,
    },
    Math.round(Math.max(10, Math.min(100, quality))),
  );
  return new Uint8Array(encoded.data);
}

/**
 * 1) Synthetic PNG with full and partial alpha transparency.
 */
export function createTransparentPng(width = 600, height = 800): SyntheticRgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inOuterBorder = x < 80 || x >= width - 80 || y < 80 || y >= height - 80;
      if (inOuterBorder) {
        // Fully transparent border (alpha = 0)
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
      } else if (y < height / 2) {
        // Semi-transparent cobalt badge (alpha = 140)
        data[idx] = 29;
        data[idx + 1] = 92;
        data[idx + 2] = 229;
        data[idx + 3] = 140;
      } else {
        // Opaque emerald block
        data[idx] = 14;
        data[idx + 1] = 138;
        data[idx + 2] = 95;
        data[idx + 3] = 255;
      }
    }
  }

  return {
    data,
    width,
    height,
    bytes: encodeRgbaToPng(data, width, height),
    mimeType: 'image/png',
  };
}

/**
 * 2) Synthetic High-Resolution noisy photographic JPEG (> 2400 px long edge)
 * to validate RAM-safe downscaling and adaptive MB file-size compression.
 */
export function createHighResNoisyJpeg(
  width = 3200,
  height = 2400,
  quality = 95,
): SyntheticRgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 0x12345678;

  for (let y = 0; y < height; y++) {
    const gy = (y / height) * 255;
    for (let x = 0; x < width; x++) {
      // Deterministic fast xorshift32 noise so JPEG cannot trivially collapse it
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const n1 = (seed & 0xff) * 0.48;
      const n2 = ((seed >>> 8) & 0xff) * 0.48;
      const n3 = ((seed >>> 16) & 0xff) * 0.48;

      const idx = (y * width + x) * 4;
      const wave = Math.sin(x * 0.09) * Math.cos(y * 0.09) * 50 + 50;
      data[idx] = Math.min(255, Math.round(n1 + (x / width) * 110 + wave * 0.25));
      data[idx + 1] = Math.min(255, Math.round(n2 + gy * 0.45 + wave * 0.35));
      data[idx + 2] = Math.min(255, Math.round(n3 + ((width - x) / width) * 105));
      data[idx + 3] = 255;
    }
  }

  return {
    data,
    width,
    height,
    bytes: encodeRgbaToJpeg(data, width, height, quality),
    mimeType: 'image/jpeg',
  };
}

function drawBitmapText(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  text: string,
  startX: number,
  startY: number,
  scale: number,
  color: [number, number, number] = [18, 22, 28],
): void {
  let cursorX = startX;
  for (const ch of text.toUpperCase()) {
    const glyph = FONT_5X7[ch] ?? FONT_5X7[' ']!;
    for (let gy = 0; gy < glyph.length; gy++) {
      const row = glyph[gy]!;
      for (let gx = 0; gx < row.length; gx++) {
        if (row[gx] !== '1') continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const px = cursorX + gx * scale + sx;
            const py = startY + gy * scale + sy;
            if (px < 0 || py < 0 || px >= width || py >= height) continue;
            const idx = (py * width + px) * 4;
            data[idx] = color[0];
            data[idx + 1] = color[1];
            data[idx + 2] = color[2];
            data[idx + 3] = 255;
          }
        }
      }
    }
    cursorX += 6 * scale;
  }
}

/**
 * 3) Synthetic document image with clear, legible printed text and mild shadow gradient.
 */
export function createReadableTextPng(width = 900, height = 1200): SyntheticRgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);

  // Subtle uneven paper illumination (shadow from right side) to test "Documento Nitido" filter
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const shadow = Math.round(248 - (x / width) * 58 - (y / height) * 20);
      const idx = (y * width + x) * 4;
      data[idx] = shadow;
      data[idx + 1] = shadow - 2;
      data[idx + 2] = shadow - 5;
      data[idx + 3] = 255;
    }
  }

  drawBitmapText(data, width, height, 'SMARTPHOTO2PDF', 70, 120, 9, [20, 24, 30]);
  drawBitmapText(data, width, height, 'DOCUMENTO TEST 2026', 70, 260, 7, [24, 28, 34]);
  drawBitmapText(data, width, height, 'FATTURA 4200', 70, 400, 7, [24, 28, 34]);
  drawBitmapText(data, width, height, 'OFFLINE PRIVATO', 70, 540, 7, [24, 28, 34]);

  return {
    data,
    width,
    height,
    bytes: encodeRgbaToPng(data, width, height),
    mimeType: 'image/png',
  };
}

/**
 * 4) Synthetic tilted white paper document rotated on a dark desk background.
 */
export function createTiltedDocumentOnDarkBgPng(
  width = 800,
  height = 1000,
  angleDeg = 13,
): TiltedDocumentSample {
  const data = new Uint8ClampedArray(width * height * 4);

  // Dark textured desk background
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const grain = ((x * 37 + y * 17) % 11) - 5;
      data[idx] = Math.max(0, 24 + grain);
      data[idx + 1] = Math.max(0, 28 + grain);
      data[idx + 2] = Math.max(0, 36 + grain);
      data[idx + 3] = 255;
    }
  }

  const cx = width * 0.5;
  const cy = height * 0.5;
  const halfW = width * 0.31;
  const halfH = height * 0.34;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const rotatePt = (lx: number, ly: number) => ({
    x: (cx + lx * cos - ly * sin) / width,
    y: (cy + lx * sin + ly * cos) / height,
  });

  const expectedQuad: CropQuad = {
    topLeft: rotatePt(-halfW, -halfH),
    topRight: rotatePt(halfW, -halfH),
    bottomRight: rotatePt(halfW, halfH),
    bottomLeft: rotatePt(-halfW, halfH),
  };

  // Rasterize rotated bright white sheet with crisp printed dark lines inside
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - cx;
      const dy = y - cy;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;

      if (Math.abs(lx) <= halfW && Math.abs(ly) <= halfH) {
        const idx = (y * width + x) * 4;
        // Simulated text bands inside the tilted paper
        const localY = ly + halfH;
        const localX = lx + halfW;
        const isLine =
          localX > halfW * 0.25 &&
          localX < halfW * 1.72 &&
          localY > halfH * 0.25 &&
          localY < halfH * 1.65 &&
          Math.floor(localY / 38) % 2 === 0 &&
          localY % 38 < 10;

        if (isLine) {
          data[idx] = 35;
          data[idx + 1] = 40;
          data[idx + 2] = 48;
          data[idx + 3] = 255;
        } else {
          data[idx] = 244;
          data[idx + 1] = 245;
          data[idx + 2] = 247;
          data[idx + 3] = 255;
        }
      }
    }
  }

  return {
    data,
    width,
    height,
    bytes: encodeRgbaToPng(data, width, height),
    mimeType: 'image/png',
    expectedQuad,
  };
}
