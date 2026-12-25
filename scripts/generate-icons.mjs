import fs from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

const OUT_DIR = path.resolve(process.cwd(), 'public', 'icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

function blendPixel(png, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height) return;
  const idx = (png.width * y + x) << 2;
  const alpha = a / 255;
  const inv = 1 - alpha;
  png.data[idx] = Math.round(r * alpha + png.data[idx] * inv);
  png.data[idx + 1] = Math.round(g * alpha + png.data[idx + 1] * inv);
  png.data[idx + 2] = Math.round(b * alpha + png.data[idx + 2] * inv);
  png.data[idx + 3] = Math.min(255, Math.round(a + png.data[idx + 3] * inv));
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  const cx = Math.max(rx + radius, Math.min(x, rx + rw - radius));
  const cy = Math.max(ry + radius, Math.min(y, ry + rh - radius));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function renderAppIcon(size, { maskable = false } = {}) {
  const png = new PNG({ width: size, height: size });
  const pad = maskable ? 0 : Math.round(size * 0.04);
  const bgRadius = maskable ? 0 : Math.round(size * 0.22);

  // Subtle vertical cobalt gradient background (#1D5CE5 -> #1240AC)
  for (let y = 0; y < size; y++) {
    const t = y / (size - 1);
    const bgR = Math.round(29 * (1 - t) + 18 * t);
    const bgG = Math.round(92 * (1 - t) + 64 * t);
    const bgB = Math.round(229 * (1 - t) + 172 * t);

    for (let x = 0; x < size; x++) {
      if (maskable || insideRoundedRect(x, y, pad, pad, size - pad * 2, size - pad * 2, bgRadius)) {
        const idx = (size * y + x) << 2;
        png.data[idx] = bgR;
        png.data[idx + 1] = bgG;
        png.data[idx + 2] = bgB;
        png.data[idx + 3] = 255;
      }
    }
  }

  // Document sheet silhouette inside safe zone (inner 60% for maskable compatibility)
  const scale = maskable ? 0.74 : 0.84;
  const docW = size * 0.48 * scale;
  const docH = size * 0.62 * scale;
  const docX = (size - docW) / 2;
  const docY = (size - docH) / 2;
  const fold = docW * 0.27;
  const docRad = size * 0.04 * scale;

  for (let y = Math.floor(docY); y <= Math.ceil(docY + docH); y++) {
    for (let x = Math.floor(docX); x <= Math.ceil(docX + docW); x++) {
      // Exclude folded top-right triangle
      const relX = x - (docX + docW - fold);
      const relY = y - docY;
      if (relX > 0 && relY >= 0 && relY < relX) continue;

      if (insideRoundedRect(x, y, docX, docY, docW, docH, docRad)) {
        blendPixel(png, x, y, 255, 255, 255, 255);
      }
    }
  }

  // Folded corner flap shading
  for (let y = Math.floor(docY); y <= Math.ceil(docY + fold); y++) {
    for (let x = Math.floor(docX + docW - fold); x <= Math.ceil(docX + docW); x++) {
      const relX = x - (docX + docW - fold);
      const relY = y - docY;
      if (relX >= 0 && relY >= 0 && relY >= relX && relY <= fold && relX <= fold) {
        blendPixel(png, x, y, 196, 216, 255, 255);
      }
    }
  }

  // Camera viewfinder / lens circle accent centered on the document page
  const cx = size * 0.5;
  const cy = docY + docH * 0.57;
  const outerR = docW * 0.26;
  const innerR = docW * 0.14;
  const ringThickness = Math.max(2, docW * 0.065);

  for (let y = Math.floor(cy - outerR - 2); y <= Math.ceil(cy + outerR + 2); y++) {
    for (let x = Math.floor(cx - outerR - 2); x <= Math.ceil(cx + outerR + 2); x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= outerR && d >= outerR - ringThickness) {
        blendPixel(png, x, y, 29, 92, 229, 255);
      } else if (d <= innerR) {
        blendPixel(png, x, y, 14, 138, 95, 255);
      }
    }
  }

  // Two crisp scan lines near top of document
  const lineH = Math.max(2, Math.round(docH * 0.055));
  const line1Y = Math.round(docY + docH * 0.2);
  const lineX = Math.round(docX + docW * 0.14);
  const line1W = Math.round(docW * 0.44);
  for (let y = line1Y; y < line1Y + lineH; y++) {
    for (let x = lineX; x < lineX + line1W; x++) {
      blendPixel(png, x, y, 148, 163, 184, 210);
    }
  }

  return PNG.sync.write(png);
}

const targets = [
  { name: 'icon-192.png', size: 192, maskable: false },
  { name: 'icon-512.png', size: 512, maskable: false },
  { name: 'maskable-icon-512.png', size: 512, maskable: true },
  { name: 'apple-touch-icon.png', size: 180, maskable: true },
];

for (const target of targets) {
  const buf = renderAppIcon(target.size, { maskable: target.maskable });
  fs.writeFileSync(path.join(OUT_DIR, target.name), buf);
}

console.log(`Generated ${targets.length} PWA icons in ${OUT_DIR}`);
