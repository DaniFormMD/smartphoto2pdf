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

function fillRect(png, x0, y0, w, h, r, g, b, a = 255) {
  for (let y = Math.floor(y0); y < Math.ceil(y0 + h); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x0 + w); x++) {
      blendPixel(png, x, y, r, g, b, a);
    }
  }
}

function renderAppIcon(size, { maskable = false } = {}) {
  const png = new PNG({ width: size, height: size });
  const pad = maskable ? 0 : Math.round(size * 0.04);
  const bgRadius = maskable ? 0 : Math.round(size * 0.17);

  // Matte Carbon Ink tile (#181715) — non-HDR, tactile editorial print identity
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (maskable || insideRoundedRect(x, y, pad, pad, size - pad * 2, size - pad * 2, bgRadius)) {
        const idx = (size * y + x) << 2;
        png.data[idx] = 24;
        png.data[idx + 1] = 23;
        png.data[idx + 2] = 21;
        png.data[idx + 3] = 255;
      }
    }
  }

  // Archival Ivory sheet (#FAF8F4) with folded corner
  const scale = maskable ? 0.72 : 0.84;
  const docW = size * 0.5 * scale;
  const docH = size * 0.64 * scale;
  const docX = (size - docW) / 2;
  const docY = (size - docH) / 2;
  const fold = docW * 0.26;
  const docRad = Math.max(2, size * 0.025 * scale);

  for (let y = Math.floor(docY); y <= Math.ceil(docY + docH); y++) {
    for (let x = Math.floor(docX); x <= Math.ceil(docX + docW); x++) {
      const relX = x - (docX + docW - fold);
      const relY = y - docY;
      if (relX > 0 && relY >= 0 && relY < relX) continue;

      if (insideRoundedRect(x, y, docX, docY, docW, docH, docRad)) {
        blendPixel(png, x, y, 250, 248, 244, 255);
      }
    }
  }

  // Folded corner flap (#D5CEC2)
  for (let y = Math.floor(docY); y <= Math.ceil(docY + fold); y++) {
    for (let x = Math.floor(docX + docW - fold); x <= Math.ceil(docX + docW); x++) {
      const relX = x - (docX + docW - fold);
      const relY = y - docY;
      if (relX >= 0 && relY >= 0 && relY >= relX && relY <= fold && relX <= fold) {
        blendPixel(png, x, y, 213, 206, 194, 255);
      }
    }
  }

  // Minimal Swiss typographic rule lines + Bookbinder Terracotta stamp bar (#9A3224)
  const lx = docX + docW * 0.16;
  const maxW = docW * 0.68;
  fillRect(png, lx, docY + docH * 0.24, docW * 0.42, docH * 0.055, 24, 23, 21, 255);
  fillRect(png, lx, docY + docH * 0.39, maxW, docH * 0.04, 138, 131, 121, 255);
  fillRect(png, lx, docY + docH * 0.52, docW * 0.56, docH * 0.04, 138, 131, 121, 255);
  fillRect(png, lx, docY + docH * 0.7, maxW, docH * 0.12, 154, 50, 36, 255);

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

console.log(`Generated ${targets.length} PDF MST matte icons in ${OUT_DIR}`);
