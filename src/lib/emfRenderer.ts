/**
 * Pure-TypeScript, zero-dependency Windows Enhanced Metafile (EMF) and
 * Windows Metafile (WMF) rasterizer onto HTML5 Canvas 2D.
 *
 * Designed for 100% client-side PowerPoint (.pptx) rendering of embedded
 * Office charts, vector diagrams, equations, and GDI cliparts (e.g. `image*.emf` / `.wmf`).
 */

interface EmfPoint {
  x: number;
  y: number;
}

interface EmfBrush {
  kind: 'brush';
  style: number; // 0 = BS_SOLID, 1 = BS_NULL/HOLLOW, 2 = BS_HATCHED
  color: string;
}

interface EmfPen {
  kind: 'pen';
  style: number; // low nibble: 0=SOLID, 1=DASH, 2=DOT, 3=DASHDOT, 4=DASHDOTDOT, 5=NULL
  width: number;
  color: string;
}

interface EmfFont {
  kind: 'font';
  height: number; // signed logical height (negative = character height)
  escapement: number; // tenths of a degree CCW
  weight: number;
  italic: boolean;
  underline: boolean;
  strikeout: boolean;
  faceName: string;
}

type GdiObject = EmfBrush | EmfPen | EmfFont;

type RecordedPathOp =
  | { op: 'moveTo'; x: number; y: number }
  | { op: 'lineTo'; x: number; y: number }
  | { op: 'bezierTo'; x1: number; y1: number; x2: number; y2: number; x3: number; y3: number }
  | { op: 'rect'; x: number; y: number; w: number; h: number }
  | { op: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { op: 'close' };

interface EmfState {
  mapMode: number;
  winOrgX: number;
  winOrgY: number;
  winExtX: number;
  winExtY: number;
  vpOrgX: number;
  vpOrgY: number;
  vpExtX: number;
  vpExtY: number;
  world: [number, number, number, number, number, number];
  bkMode: number; // 1 = TRANSPARENT, 2 = OPAQUE
  bkColor: string;
  textColor: string;
  textAlign: number;
  polyFillMode: number; // 1 = ALTERNATE (evenodd), 2 = WINDING (nonzero)
  miterLimit: number;
  brush: EmfBrush;
  pen: EmfPen;
  font: EmfFont;
  curX: number;
  curY: number;
}

function colorRefToCss(colorRef: number): string {
  const r = colorRef & 0xff;
  const g = (colorRef >> 8) & 0xff;
  const b = (colorRef >> 16) & 0xff;
  return `rgb(${r},${g},${b})`;
}

function readUtf16LeZ(bytes: Uint8Array, start: number, maxChars: number): string {
  let out = '';
  for (let i = 0; i < maxChars; i++) {
    const off = start + i * 2;
    if (off + 1 >= bytes.byteLength) break;
    const code = bytes[off]! | (bytes[off + 1]! << 8);
    if (code === 0) break;
    out += String.fromCharCode(code);
  }
  return out;
}

function readUtf16LeLen(bytes: Uint8Array, start: number, count: number): string {
  let out = '';
  for (let i = 0; i < count; i++) {
    const off = start + i * 2;
    if (off + 1 >= bytes.byteLength) break;
    const code = bytes[off]! | (bytes[off + 1]! << 8);
    if (code !== 0) out += String.fromCharCode(code);
  }
  return out;
}

function readLatin1Len(bytes: Uint8Array, start: number, count: number): string {
  let out = '';
  for (let i = 0; i < count; i++) {
    const off = start + i;
    if (off >= bytes.byteLength) break;
    const code = bytes[off]!;
    if (code !== 0) out += String.fromCharCode(code);
  }
  return out;
}

function mapFontFamily(rawFace: string): string {
  const clean = rawFace.replace(/\s+(Bold|Italic|Regular|Narrow|Oblique)$/i, '').trim();
  const lower = clean.toLowerCase();
  if (!clean) return 'Arial, Helvetica, sans-serif';
  if (lower.includes('times')) return '"Times New Roman", Times, Georgia, serif';
  if (lower.includes('courier') || lower.includes('consolas')) {
    return '"Courier New", ui-monospace, monospace';
  }
  if (lower.includes('georgia') || lower.includes('cambria') || lower.includes('garamond')) {
    return `"${clean}", Georgia, serif`;
  }
  return `"${clean}", Arial, Helvetica, sans-serif`;
}

function getStockObject(handle: number): GdiObject | null {
  switch (handle >>> 0) {
    case 0x80000000: // WHITE_BRUSH
      return { kind: 'brush', style: 0, color: '#ffffff' };
    case 0x80000001: // LTGRAY_BRUSH
      return { kind: 'brush', style: 0, color: '#c0c0c0' };
    case 0x80000002: // GRAY_BRUSH
      return { kind: 'brush', style: 0, color: '#808080' };
    case 0x80000003: // DKGRAY_BRUSH
      return { kind: 'brush', style: 0, color: '#404040' };
    case 0x80000004: // BLACK_BRUSH
      return { kind: 'brush', style: 0, color: '#000000' };
    case 0x80000005: // NULL_BRUSH / HOLLOW_BRUSH
      return { kind: 'brush', style: 1, color: 'transparent' };
    case 0x80000006: // WHITE_PEN
      return { kind: 'pen', style: 0, width: 1, color: '#ffffff' };
    case 0x80000007: // BLACK_PEN
      return { kind: 'pen', style: 0, width: 1, color: '#000000' };
    case 0x80000008: // NULL_PEN
      return { kind: 'pen', style: 5, width: 0, color: 'transparent' };
    case 0x8000000a:
    case 0x8000000b:
    case 0x8000000c:
    case 0x8000000d:
    case 0x8000000e:
    case 0x80000011:
      return {
        kind: 'font',
        height: -16,
        escapement: 0,
        weight: 400,
        italic: false,
        underline: false,
        strikeout: false,
        faceName: 'Arial',
      };
    default:
      return null;
  }
}

function cloneState(s: EmfState): EmfState {
  return {
    ...s,
    world: [...s.world] as [number, number, number, number, number, number],
    brush: { ...s.brush },
    pen: { ...s.pen },
    font: { ...s.font },
  };
}

function decodeDibToCanvas(
  bytes: Uint8Array,
  bmiOffset: number,
  bmiSize: number,
  bitsOffset: number,
  bitsSize: number,
): HTMLCanvasElement | null {
  if (bmiSize < 40 || bmiOffset + 40 > bytes.byteLength || bitsOffset + bitsSize > bytes.byteLength) {
    return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerSize = dv.getUint32(bmiOffset, true);
  const width = dv.getInt32(bmiOffset + 4, true);
  const rawHeight = dv.getInt32(bmiOffset + 8, true);
  const bpp = dv.getUint16(bmiOffset + 14, true);
  const compression = dv.getUint32(bmiOffset + 16, true);
  const colorsUsed = dv.getUint32(bmiOffset + 32, true);

  const absW = Math.abs(width);
  const absH = Math.abs(rawHeight);
  const topDown = rawHeight < 0;

  if (absW === 0 || absH === 0 || absW > 8192 || absH > 8192) return null;
  if (compression !== 0 && compression !== 3) return null; // BI_RGB / BI_BITFIELDS only
  if (bpp !== 24 && bpp !== 32 && bpp !== 8) return null;

  const canvas = document.createElement('canvas');
  canvas.width = absW;
  canvas.height = absH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const imgData = ctx.createImageData(absW, absH);
  const dst = imgData.data;

  // Optional 8-bit color palette
  let paletteOff = bmiOffset + headerSize;
  const paletteCount = bpp === 8 ? (colorsUsed > 0 ? colorsUsed : 256) : 0;
  if (paletteOff + paletteCount * 4 > bytes.byteLength) {
    paletteOff = bmiOffset + 40;
  }

  const stride = Math.floor((absW * bpp + 31) / 32) * 4;

  for (let row = 0; row < absH; row++) {
    const srcRow = topDown ? row : absH - 1 - row;
    const rowOff = bitsOffset + srcRow * stride;
    if (rowOff >= bytes.byteLength) continue;

    for (let col = 0; col < absW; col++) {
      const dstIdx = (row * absW + col) * 4;
      if (bpp === 24) {
        const p = rowOff + col * 3;
        if (p + 2 >= bytes.byteLength) break;
        dst[dstIdx] = bytes[p + 2]!;
        dst[dstIdx + 1] = bytes[p + 1]!;
        dst[dstIdx + 2] = bytes[p]!;
        dst[dstIdx + 3] = 255;
      } else if (bpp === 32) {
        const p = rowOff + col * 4;
        if (p + 3 >= bytes.byteLength) break;
        dst[dstIdx] = bytes[p + 2]!;
        dst[dstIdx + 1] = bytes[p + 1]!;
        dst[dstIdx + 2] = bytes[p]!;
        dst[dstIdx + 3] = 255;
      } else {
        const p = rowOff + col;
        if (p >= bytes.byteLength) break;
        const idx = bytes[p]!;
        const cOff = paletteOff + idx * 4;
        if (cOff + 2 < bytes.byteLength) {
          dst[dstIdx] = bytes[cOff + 2]!;
          dst[dstIdx + 1] = bytes[cOff + 1]!;
          dst[dstIdx + 2] = bytes[cOff]!;
          dst[dstIdx + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Inspect an EMF byte buffer to verify its header and read its nominal dimensions.
 * Safe to run in Node / Vitest (no DOM required).
 */
export function parseEmfHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  boundsLeft: number;
  boundsTop: number;
  boundsRight: number;
  boundsBottom: number;
  recordCount: number;
} | null {
  if (bytes.byteLength < 88) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const recType = dv.getUint32(0, true);
  const recSize = dv.getUint32(4, true);
  const sig = dv.getUint32(40, true);
  // 0x464D4520 = " EMF"
  if (recType !== 1 || recSize < 88 || sig !== 0x464d4520) return null;

  const boundsLeft = dv.getInt32(8, true);
  const boundsTop = dv.getInt32(12, true);
  const boundsRight = dv.getInt32(16, true);
  const boundsBottom = dv.getInt32(20, true);
  const frameLeft = dv.getInt32(24, true);
  const frameTop = dv.getInt32(28, true);
  const frameRight = dv.getInt32(32, true);
  const frameBottom = dv.getInt32(36, true);
  const recordCount = dv.getUint32(52, true);

  let width = boundsRight - boundsLeft + 1;
  let height = boundsBottom - boundsTop + 1;
  if (width <= 1 || height <= 1) {
    // Fallback to frame dimensions (in 0.01 mm -> ~96 DPI px)
    width = Math.max(1, Math.round(((frameRight - frameLeft) / 2540) * 96));
    height = Math.max(1, Math.round(((frameBottom - frameTop) / 2540) * 96));
  }

  return {
    width,
    height,
    boundsLeft,
    boundsTop,
    boundsRight,
    boundsBottom,
    recordCount,
  };
}

/**
 * Render an Enhanced Metafile (`.emf`) onto a newly created high-resolution HTMLCanvasElement.
 * Returns `null` if the bytes are not a valid EMF or canvas is unavailable.
 */
export function renderEmfToCanvas(
  bytes: Uint8Array,
  maxLongEdge = 1600,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const header = parseEmfHeader(bytes);
  if (!header) return null;

  const devW = Math.max(1, header.width);
  const devH = Math.max(1, header.height);
  const upscale = Math.min(3.0, Math.max(1.0, maxLongEdge / Math.max(devW, devH)));
  const outW = Math.max(1, Math.round(devW * upscale));
  const outH = Math.max(1, Math.round(devH * upscale));

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Transparent background initially; slide background shows through naturally
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const objects = new Map<number, GdiObject>();

  let state: EmfState = {
    mapMode: 1,
    winOrgX: 0,
    winOrgY: 0,
    winExtX: devW,
    winExtY: devH,
    vpOrgX: 0,
    vpOrgY: 0,
    vpExtX: devW,
    vpExtY: devH,
    world: [1, 0, 0, 1, 0, 0],
    bkMode: 1,
    bkColor: '#ffffff',
    textColor: '#000000',
    textAlign: 0,
    polyFillMode: 1,
    miterLimit: 10,
    brush: { kind: 'brush', style: 0, color: '#ffffff' },
    pen: { kind: 'pen', style: 0, width: 1, color: '#000000' },
    font: {
      kind: 'font',
      height: -16,
      escapement: 0,
      weight: 400,
      italic: false,
      underline: false,
      strikeout: false,
      faceName: 'Arial',
    },
    curX: 0,
    curY: 0,
  };

  const savedStates: EmfState[] = [];
  let inPath = false;
  let pathOps: RecordedPathOp[] = [];
  let clipDepth = 0;

  // Convert logical (lx, ly) to canvas pixel coordinates (px, py)
  const toCanvasPoint = (lx: number, ly: number): EmfPoint => {
    const [m11, m12, m21, m22, dx, dy] = state.world;
    const wx = lx * m11 + ly * m21 + dx;
    const wy = lx * m12 + ly * m22 + dy;

    let devX: number;
    let devY: number;
    if (state.mapMode === 7 || state.mapMode === 8) {
      const sx = state.winExtX !== 0 ? state.vpExtX / state.winExtX : 1;
      const sy = state.winExtY !== 0 ? state.vpExtY / state.winExtY : 1;
      devX = (wx - state.winOrgX) * sx + state.vpOrgX;
      devY = (wy - state.winOrgY) * sy + state.vpOrgY;
    } else {
      devX = wx - state.winOrgX + state.vpOrgX;
      devY = wy - state.winOrgY + state.vpOrgY;
    }

    return {
      x: (devX - header.boundsLeft) * upscale,
      y: (devY - header.boundsTop) * upscale,
    };
  };

  const getScaleY = (): number => {
    const p0 = toCanvasPoint(0, 0);
    const p1 = toCanvasPoint(0, 100);
    return Math.hypot(p1.x - p0.x, p1.y - p0.y) / 100;
  };

  const getScaleX = (): number => {
    const p0 = toCanvasPoint(0, 0);
    const p1 = toCanvasPoint(100, 0);
    return Math.hypot(p1.x - p0.x, p1.y - p0.y) / 100;
  };

  const applyStrokeStyle = () => {
    const avgScale = (getScaleX() + getScaleY()) * 0.5;
    const strokeW = Math.max(0.85 * upscale, state.pen.width * avgScale);
    ctx.strokeStyle = state.pen.color;
    ctx.lineWidth = strokeW;
    ctx.miterLimit = Math.max(1, state.miterLimit);
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'miter';

    const baseStyle = state.pen.style & 0x0f;
    if (baseStyle === 1) ctx.setLineDash([strokeW * 4, strokeW * 2.5]);
    else if (baseStyle === 2) ctx.setLineDash([strokeW * 1.2, strokeW * 2]);
    else if (baseStyle === 3) ctx.setLineDash([strokeW * 4, strokeW * 2, strokeW * 1.2, strokeW * 2]);
    else if (baseStyle === 4) {
      ctx.setLineDash([strokeW * 4, strokeW * 1.8, strokeW * 1.2, strokeW * 1.8, strokeW * 1.2, strokeW * 1.8]);
    } else ctx.setLineDash([]);
  };

  const isBrushVisible = () => state.brush.style !== 1;
  const isPenVisible = () => (state.pen.style & 0x0f) !== 5;
  const getFillRule = (): CanvasFillRule => (state.polyFillMode === 2 ? 'nonzero' : 'evenodd');

  const replayPathOps = (ops: readonly RecordedPathOp[]) => {
    ctx.beginPath();
    for (const op of ops) {
      if (op.op === 'moveTo') {
        const p = toCanvasPoint(op.x, op.y);
        ctx.moveTo(p.x, p.y);
      } else if (op.op === 'lineTo') {
        const p = toCanvasPoint(op.x, op.y);
        ctx.lineTo(p.x, p.y);
      } else if (op.op === 'bezierTo') {
        const p1 = toCanvasPoint(op.x1, op.y1);
        const p2 = toCanvasPoint(op.x2, op.y2);
        const p3 = toCanvasPoint(op.x3, op.y3);
        ctx.bezierCurveTo(p1.x, p1.y, p2.x, p2.y, p3.x, p3.y);
      } else if (op.op === 'rect') {
        const p1 = toCanvasPoint(op.x, op.y);
        const p2 = toCanvasPoint(op.x + op.w, op.y + op.h);
        ctx.rect(
          Math.min(p1.x, p2.x),
          Math.min(p1.y, p2.y),
          Math.abs(p2.x - p1.x),
          Math.abs(p2.y - p1.y),
        );
      } else if (op.op === 'ellipse') {
        const c = toCanvasPoint(op.cx, op.cy);
        const rx = Math.abs(op.rx * getScaleX());
        const ry = Math.abs(op.ry * getScaleY());
        ctx.ellipse(c.x, c.y, rx, ry, 0, 0, Math.PI * 2);
      } else if (op.op === 'close') {
        ctx.closePath();
      }
    }
  };

  const resetClips = () => {
    while (clipDepth > 0) {
      ctx.restore();
      clipDepth--;
    }
  };

  const drawTextRecord = (
    text: string,
    refX: number,
    refY: number,
    fOptions: number,
    clipL: number,
    clipT: number,
    clipR: number,
    clipB: number,
  ) => {
    if (!text) return;
    const p = toCanvasPoint(refX, refY);
    const scaleY = getScaleY();
    const fontPx = Math.max(1, Math.abs(state.font.height || 14) * scaleY);
    const weight =
      state.font.weight >= 600 || /\bbold\b/i.test(state.font.faceName) ? '700' : '400';
    const italic =
      state.font.italic || /\b(italic|oblique)\b/i.test(state.font.faceName) ? 'italic ' : '';
    const family = mapFontFamily(state.font.faceName);

    ctx.save();
    if ((fOptions & 0x0004) !== 0 && clipR > clipL && clipB > clipT) {
      const c1 = toCanvasPoint(clipL, clipT);
      const c2 = toCanvasPoint(clipR, clipB);
      ctx.beginPath();
      ctx.rect(
        Math.min(c1.x, c2.x),
        Math.min(c1.y, c2.y),
        Math.abs(c2.x - c1.x),
        Math.abs(c2.y - c1.y),
      );
      ctx.clip();
    }

    if ((fOptions & 0x0002) !== 0 && clipR > clipL && clipB > clipT) {
      const c1 = toCanvasPoint(clipL, clipT);
      const c2 = toCanvasPoint(clipR, clipB);
      ctx.fillStyle = state.bkColor;
      ctx.fillRect(
        Math.min(c1.x, c2.x),
        Math.min(c1.y, c2.y),
        Math.abs(c2.x - c1.x),
        Math.abs(c2.y - c1.y),
      );
    }

    ctx.font = `${italic}${weight} ${fontPx.toFixed(2)}px ${family}`;
    ctx.fillStyle = state.textColor;

    const hAlign = state.textAlign & 0x06;
    ctx.textAlign = hAlign === 6 ? 'center' : hAlign === 2 ? 'right' : 'left';
    const vAlign = state.textAlign & 0x18;
    ctx.textBaseline = vAlign === 0x18 ? 'alphabetic' : vAlign === 0x08 ? 'bottom' : 'top';

    if (state.font.escapement !== 0) {
      ctx.translate(p.x, p.y);
      ctx.rotate((-(state.font.escapement / 10) * Math.PI) / 180);
      ctx.fillText(text, 0, 0);
    } else {
      ctx.fillText(text, p.x, p.y);
    }
    ctx.restore();
  };

  let offset = 0;
  let guard = 0;
  const MAX_RECORDS = 200_000;

  while (offset + 8 <= bytes.byteLength && guard++ < MAX_RECORDS) {
    const recType = dv.getUint32(offset, true);
    const recSize = dv.getUint32(offset + 4, true);
    if (recSize < 8 || offset + recSize > bytes.byteLength) break;

    switch (recType) {
      case 1: // EMR_HEADER
        break;
      case 14: // EMR_EOF
        offset = bytes.byteLength;
        continue;

      // ---- Coordinate & Mapping State ----
      case 9: // EMR_SETWINDOWEXTEX
        if (recSize >= 16) {
          state.winExtX = dv.getInt32(offset + 8, true) || 1;
          state.winExtY = dv.getInt32(offset + 12, true) || 1;
        }
        break;
      case 10: // EMR_SETWINDOWORGEX
        if (recSize >= 16) {
          state.winOrgX = dv.getInt32(offset + 8, true);
          state.winOrgY = dv.getInt32(offset + 12, true);
        }
        break;
      case 11: // EMR_SETVIEWPORTEXTEX
        if (recSize >= 16) {
          state.vpExtX = dv.getInt32(offset + 8, true) || 1;
          state.vpExtY = dv.getInt32(offset + 12, true) || 1;
        }
        break;
      case 12: // EMR_SETVIEWPORTORGEX
        if (recSize >= 16) {
          state.vpOrgX = dv.getInt32(offset + 8, true);
          state.vpOrgY = dv.getInt32(offset + 12, true);
        }
        break;
      case 17: // EMR_SETMAPMODE
        if (recSize >= 12) {
          state.mapMode = dv.getUint32(offset + 8, true);
        }
        break;
      case 35: // EMR_SETWORLDTRANSFORM
        if (recSize >= 32) {
          state.world = [
            dv.getFloat32(offset + 8, true),
            dv.getFloat32(offset + 12, true),
            dv.getFloat32(offset + 16, true),
            dv.getFloat32(offset + 20, true),
            dv.getFloat32(offset + 24, true),
            dv.getFloat32(offset + 28, true),
          ];
        }
        break;
      case 36: // EMR_MODIFYWORLDTRANSFORM
        if (recSize >= 36) {
          const m11 = dv.getFloat32(offset + 8, true);
          const m12 = dv.getFloat32(offset + 12, true);
          const m21 = dv.getFloat32(offset + 16, true);
          const m22 = dv.getFloat32(offset + 20, true);
          const dx = dv.getFloat32(offset + 24, true);
          const dy = dv.getFloat32(offset + 28, true);
          const mode = dv.getUint32(offset + 32, true);
          if (mode === 1) {
            state.world = [1, 0, 0, 1, 0, 0];
          } else if (mode === 2) {
            const [a, b, c, d, e, f] = state.world;
            state.world = [
              m11 * a + m12 * c,
              m11 * b + m12 * d,
              m21 * a + m22 * c,
              m21 * b + m22 * d,
              dx * a + dy * c + e,
              dx * b + dy * d + f,
            ];
          } else if (mode === 3) {
            const [a, b, c, d, e, f] = state.world;
            state.world = [
              a * m11 + b * m21,
              a * m12 + b * m22,
              c * m11 + d * m21,
              c * m12 + d * m22,
              e * m11 + f * m21 + dx,
              e * m12 + f * m22 + dy,
            ];
          } else if (mode === 4) {
            state.world = [m11, m12, m21, m22, dx, dy];
          }
        }
        break;

      // ---- Drawing State ----
      case 18: // EMR_SETBKMODE
        if (recSize >= 12) state.bkMode = dv.getUint32(offset + 8, true);
        break;
      case 19: // EMR_SETPOLYFILLMODE
        if (recSize >= 12) state.polyFillMode = dv.getUint32(offset + 8, true);
        break;
      case 22: // EMR_SETTEXTALIGN
        if (recSize >= 12) state.textAlign = dv.getUint32(offset + 8, true);
        break;
      case 24: // EMR_SETTEXTCOLOR
        if (recSize >= 12) state.textColor = colorRefToCss(dv.getUint32(offset + 8, true));
        break;
      case 25: // EMR_SETBKCOLOR
        if (recSize >= 12) state.bkColor = colorRefToCss(dv.getUint32(offset + 8, true));
        break;
      case 58: // EMR_SETMITERLIMIT
        if (recSize >= 12) state.miterLimit = dv.getFloat32(offset + 8, true) || 10;
        break;
      case 33: // EMR_SAVEDC
        savedStates.push(cloneState(state));
        break;
      case 34: // EMR_RESTOREDC
        if (recSize >= 12 && savedStates.length > 0) {
          const idx = dv.getInt32(offset + 8, true);
          if (idx < 0) {
            const popCount = Math.min(savedStates.length, -idx);
            for (let k = 0; k < popCount; k++) {
              state = savedStates.pop()!;
            }
          }
        }
        break;

      // ---- GDI Objects ----
      case 37: // EMR_SELECTOBJECT
        if (recSize >= 12) {
          const handle = dv.getUint32(offset + 8, true);
          const obj = (handle & 0x80000000) !== 0 ? getStockObject(handle) : objects.get(handle);
          if (obj) {
            if (obj.kind === 'brush') state.brush = obj;
            else if (obj.kind === 'pen') state.pen = obj;
            else if (obj.kind === 'font') state.font = obj;
          }
        }
        break;
      case 38: // EMR_CREATEPEN
        if (recSize >= 28) {
          const ih = dv.getUint32(offset + 8, true);
          const style = dv.getUint32(offset + 12, true);
          const width = dv.getInt32(offset + 16, true);
          const color = colorRefToCss(dv.getUint32(offset + 24, true));
          objects.set(ih, { kind: 'pen', style, width: Math.max(0, width), color });
        }
        break;
      case 39: // EMR_CREATEBRUSHINDIRECT
        if (recSize >= 24) {
          const ih = dv.getUint32(offset + 8, true);
          const style = dv.getUint32(offset + 12, true);
          const color = colorRefToCss(dv.getUint32(offset + 16, true));
          objects.set(ih, { kind: 'brush', style, color });
        }
        break;
      case 40: // EMR_DELETEOBJECT
        if (recSize >= 12) {
          objects.delete(dv.getUint32(offset + 8, true));
        }
        break;
      case 82: // EMR_EXTCREATEFONTINDIRECTW
        if (recSize >= 104) {
          const ih = dv.getUint32(offset + 8, true);
          const height = dv.getInt32(offset + 12, true);
          const escapement = dv.getInt32(offset + 20, true);
          const weight = dv.getInt32(offset + 28, true);
          const italic = bytes[offset + 32]! !== 0;
          const underline = bytes[offset + 33]! !== 0;
          const strikeout = bytes[offset + 34]! !== 0;
          const faceName = readUtf16LeZ(bytes, offset + 40, 32);
          objects.set(ih, {
            kind: 'font',
            height,
            escapement,
            weight,
            italic,
            underline,
            strikeout,
            faceName,
          });
        }
        break;
      case 95: // EMR_EXTCREATEPEN
        if (recSize >= 44) {
          const ih = dv.getUint32(offset + 8, true);
          const style = dv.getUint32(offset + 28, true);
          const width = dv.getUint32(offset + 32, true);
          const color = colorRefToCss(dv.getUint32(offset + 40, true));
          objects.set(ih, { kind: 'pen', style, width, color });
        }
        break;

      // ---- Path & Clipping Records ----
      case 59: // EMR_BEGINPATH
        inPath = true;
        pathOps = [];
        break;
      case 60: // EMR_ENDPATH
        inPath = false;
        break;
      case 61: // EMR_CLOSEFIGURE
        if (inPath) pathOps.push({ op: 'close' });
        break;
      case 62: // EMR_FILLPATH
        if (pathOps.length > 0 && isBrushVisible()) {
          replayPathOps(pathOps);
          ctx.fillStyle = state.brush.color;
          ctx.fill(getFillRule());
        }
        pathOps = [];
        break;
      case 63: // EMR_STROKEANDFILLPATH
        if (pathOps.length > 0) {
          replayPathOps(pathOps);
          if (isBrushVisible()) {
            ctx.fillStyle = state.brush.color;
            ctx.fill(getFillRule());
          }
          if (isPenVisible()) {
            applyStrokeStyle();
            ctx.stroke();
          }
        }
        pathOps = [];
        break;
      case 64: // EMR_STROKEPATH
        if (pathOps.length > 0 && isPenVisible()) {
          replayPathOps(pathOps);
          applyStrokeStyle();
          ctx.stroke();
        }
        pathOps = [];
        break;
      case 67: // EMR_SELECTCLIPPATH
        if (recSize >= 12) {
          const mode = dv.getUint32(offset + 8, true);
          if (mode === 5) {
            // RGN_COPY replaces existing clip
            resetClips();
          }
          if (pathOps.length > 0 && (mode === 1 || mode === 5)) {
            ctx.save();
            clipDepth++;
            replayPathOps(pathOps);
            ctx.clip(getFillRule());
          }
        }
        pathOps = [];
        break;
      case 30: // EMR_INTERSECTCLIPRECT
        if (recSize >= 24) {
          const l = dv.getInt32(offset + 8, true);
          const t = dv.getInt32(offset + 12, true);
          const r = dv.getInt32(offset + 16, true);
          const b = dv.getInt32(offset + 20, true);
          const p1 = toCanvasPoint(l, t);
          const p2 = toCanvasPoint(r, b);
          ctx.save();
          clipDepth++;
          ctx.beginPath();
          ctx.rect(
            Math.min(p1.x, p2.x),
            Math.min(p1.y, p2.y),
            Math.abs(p2.x - p1.x),
            Math.abs(p2.y - p1.y),
          );
          ctx.clip();
        }
        break;
      case 75: // EMR_EXTSELECTCLIPRGN
        if (recSize >= 16) {
          const cbRgnData = dv.getUint32(offset + 8, true);
          const iMode = dv.getUint32(offset + 12, true);
          if (cbRgnData === 0 && iMode === 5) {
            resetClips();
          } else if (cbRgnData >= 32 && offset + 16 + 32 <= bytes.byteLength) {
            // RGNDATAHEADER bounding box at +16..+31
            const l = dv.getInt32(offset + 16 + 16, true);
            const t = dv.getInt32(offset + 16 + 20, true);
            const r = dv.getInt32(offset + 16 + 24, true);
            const b = dv.getInt32(offset + 16 + 28, true);
            if (iMode === 5) resetClips();
            if (r > l && b > t) {
              const p1 = toCanvasPoint(l, t);
              const p2 = toCanvasPoint(r, b);
              ctx.save();
              clipDepth++;
              ctx.beginPath();
              ctx.rect(
                Math.min(p1.x, p2.x),
                Math.min(p1.y, p2.y),
                Math.abs(p2.x - p1.x),
                Math.abs(p2.y - p1.y),
              );
              ctx.clip();
            }
          }
        }
        break;

      // ---- 2D Geometry (32-bit & 16-bit) ----
      case 27: // EMR_MOVETOEX
        if (recSize >= 16) {
          const x = dv.getInt32(offset + 8, true);
          const y = dv.getInt32(offset + 12, true);
          state.curX = x;
          state.curY = y;
          if (inPath) pathOps.push({ op: 'moveTo', x, y });
        }
        break;
      case 54: // EMR_LINETO
        if (recSize >= 16) {
          const x = dv.getInt32(offset + 8, true);
          const y = dv.getInt32(offset + 12, true);
          if (inPath) {
            pathOps.push({ op: 'lineTo', x, y });
          } else if (isPenVisible()) {
            const p0 = toCanvasPoint(state.curX, state.curY);
            const p1 = toCanvasPoint(x, y);
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            applyStrokeStyle();
            ctx.stroke();
          }
          state.curX = x;
          state.curY = y;
        }
        break;

      case 6: // EMR_POLYLINETO (32-bit)
      case 89: // EMR_POLYLINETO16 (16-bit)
        if (recSize >= 28) {
          const is16 = recType === 89;
          const count = dv.getUint32(offset + 24, true);
          const stride = is16 ? 4 : 8;
          const ptsStart = offset + 28;
          if (count > 0 && ptsStart + count * stride <= offset + recSize) {
            const ops: RecordedPathOp[] = [];
            if (!inPath) ops.push({ op: 'moveTo', x: state.curX, y: state.curY });
            for (let k = 0; k < count; k++) {
              const px = is16
                ? dv.getInt16(ptsStart + k * 4, true)
                : dv.getInt32(ptsStart + k * 8, true);
              const py = is16
                ? dv.getInt16(ptsStart + k * 4 + 2, true)
                : dv.getInt32(ptsStart + k * 8 + 4, true);
              ops.push({ op: 'lineTo', x: px, y: py });
              state.curX = px;
              state.curY = py;
            }
            if (inPath) {
              pathOps.push(...ops);
            } else if (isPenVisible()) {
              replayPathOps(ops);
              applyStrokeStyle();
              ctx.stroke();
            }
          }
        }
        break;

      case 5: // EMR_POLYBEZIERTO (32-bit)
      case 88: // EMR_POLYBEZIERTO16 (16-bit)
        if (recSize >= 28) {
          const is16 = recType === 88;
          const count = dv.getUint32(offset + 24, true);
          const stride = is16 ? 4 : 8;
          const ptsStart = offset + 28;
          if (count >= 3 && ptsStart + count * stride <= offset + recSize) {
            const ops: RecordedPathOp[] = [];
            if (!inPath) ops.push({ op: 'moveTo', x: state.curX, y: state.curY });
            for (let k = 0; k + 2 < count; k += 3) {
              const readP = (idx: number): EmfPoint => ({
                x: is16
                  ? dv.getInt16(ptsStart + idx * 4, true)
                  : dv.getInt32(ptsStart + idx * 8, true),
                y: is16
                  ? dv.getInt16(ptsStart + idx * 4 + 2, true)
                  : dv.getInt32(ptsStart + idx * 8 + 4, true),
              });
              const c1 = readP(k);
              const c2 = readP(k + 1);
              const c3 = readP(k + 2);
              ops.push({ op: 'bezierTo', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x3: c3.x, y3: c3.y });
              state.curX = c3.x;
              state.curY = c3.y;
            }
            if (inPath) {
              pathOps.push(...ops);
            } else if (isPenVisible()) {
              replayPathOps(ops);
              applyStrokeStyle();
              ctx.stroke();
            }
          }
        }
        break;

      case 2: // EMR_POLYBEZIER
      case 85: // EMR_POLYBEZIER16
        if (recSize >= 28) {
          const is16 = recType === 85;
          const count = dv.getUint32(offset + 24, true);
          const stride = is16 ? 4 : 8;
          const ptsStart = offset + 28;
          if (count >= 4 && ptsStart + count * stride <= offset + recSize) {
            const readP = (idx: number): EmfPoint => ({
              x: is16
                ? dv.getInt16(ptsStart + idx * 4, true)
                : dv.getInt32(ptsStart + idx * 8, true),
              y: is16
                ? dv.getInt16(ptsStart + idx * 4 + 2, true)
                : dv.getInt32(ptsStart + idx * 8 + 4, true),
            });
            const p0 = readP(0);
            const ops: RecordedPathOp[] = [{ op: 'moveTo', x: p0.x, y: p0.y }];
            for (let k = 1; k + 2 < count; k += 3) {
              const c1 = readP(k);
              const c2 = readP(k + 1);
              const c3 = readP(k + 2);
              ops.push({ op: 'bezierTo', x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x3: c3.x, y3: c3.y });
            }
            if (inPath) {
              pathOps.push(...ops);
            } else if (isPenVisible()) {
              replayPathOps(ops);
              applyStrokeStyle();
              ctx.stroke();
            }
          }
        }
        break;

      case 3: // EMR_POLYGON
      case 4: // EMR_POLYLINE
      case 86: // EMR_POLYGON16
      case 87: // EMR_POLYLINE16
        if (recSize >= 28) {
          const is16 = recType === 86 || recType === 87;
          const isPoly = recType === 3 || recType === 86;
          const count = dv.getUint32(offset + 24, true);
          const stride = is16 ? 4 : 8;
          const ptsStart = offset + 28;
          if (count >= 2 && ptsStart + count * stride <= offset + recSize) {
            const ops: RecordedPathOp[] = [];
            for (let k = 0; k < count; k++) {
              const px = is16
                ? dv.getInt16(ptsStart + k * 4, true)
                : dv.getInt32(ptsStart + k * 8, true);
              const py = is16
                ? dv.getInt16(ptsStart + k * 4 + 2, true)
                : dv.getInt32(ptsStart + k * 8 + 4, true);
              ops.push(k === 0 ? { op: 'moveTo', x: px, y: py } : { op: 'lineTo', x: px, y: py });
            }
            if (isPoly) ops.push({ op: 'close' });
            if (inPath) {
              pathOps.push(...ops);
            } else {
              replayPathOps(ops);
              if (isPoly && isBrushVisible()) {
                ctx.fillStyle = state.brush.color;
                ctx.fill(getFillRule());
              }
              if (isPenVisible()) {
                applyStrokeStyle();
                ctx.stroke();
              }
            }
          }
        }
        break;

      case 7: // EMR_POLYPOLYLINE
      case 8: // EMR_POLYPOLYGON
      case 90: // EMR_POLYPOLYLINE16
      case 91: // EMR_POLYPOLYGON16
        if (recSize >= 32) {
          const is16 = recType === 90 || recType === 91;
          const isPoly = recType === 8 || recType === 91;
          const numPolys = dv.getUint32(offset + 24, true);
          const totalPts = dv.getUint32(offset + 28, true);
          const countsStart = offset + 32;
          const ptsStart = countsStart + numPolys * 4;
          const stride = is16 ? 4 : 8;
          if (numPolys > 0 && ptsStart + totalPts * stride <= offset + recSize) {
            const ops: RecordedPathOp[] = [];
            let ptIdx = 0;
            for (let p = 0; p < numPolys; p++) {
              const c = dv.getUint32(countsStart + p * 4, true);
              for (let k = 0; k < c && ptIdx < totalPts; k++, ptIdx++) {
                const px = is16
                  ? dv.getInt16(ptsStart + ptIdx * 4, true)
                  : dv.getInt32(ptsStart + ptIdx * 8, true);
                const py = is16
                  ? dv.getInt16(ptsStart + ptIdx * 4 + 2, true)
                  : dv.getInt32(ptsStart + ptIdx * 8 + 4, true);
                ops.push(k === 0 ? { op: 'moveTo', x: px, y: py } : { op: 'lineTo', x: px, y: py });
              }
              if (isPoly) ops.push({ op: 'close' });
            }
            if (inPath) {
              pathOps.push(...ops);
            } else {
              replayPathOps(ops);
              if (isPoly && isBrushVisible()) {
                ctx.fillStyle = state.brush.color;
                ctx.fill(getFillRule());
              }
              if (isPenVisible()) {
                applyStrokeStyle();
                ctx.stroke();
              }
            }
          }
        }
        break;

      case 42: // EMR_ELLIPSE
      case 43: // EMR_RECTANGLE
      case 44: // EMR_ROUNDRECT
        if (recSize >= 24) {
          const l = dv.getInt32(offset + 8, true);
          const t = dv.getInt32(offset + 12, true);
          const r = dv.getInt32(offset + 16, true);
          const b = dv.getInt32(offset + 20, true);
          const op: RecordedPathOp =
            recType === 42
              ? { op: 'ellipse', cx: (l + r) / 2, cy: (t + b) / 2, rx: Math.abs(r - l) / 2, ry: Math.abs(b - t) / 2 }
              : { op: 'rect', x: l, y: t, w: r - l, h: b - t };
          if (inPath) {
            pathOps.push(op);
          } else {
            replayPathOps([op]);
            if (isBrushVisible()) {
              ctx.fillStyle = state.brush.color;
              ctx.fill();
            }
            if (isPenVisible()) {
              applyStrokeStyle();
              ctx.stroke();
            }
          }
        }
        break;

      // ---- Text Records ----
      case 83: // EMR_EXTTEXTOUTA
      case 84: // EMR_EXTTEXTOUTW
        if (recSize >= 76) {
          const refX = dv.getInt32(offset + 36, true);
          const refY = dv.getInt32(offset + 40, true);
          const nChars = dv.getUint32(offset + 44, true);
          const offString = dv.getUint32(offset + 48, true);
          const fOptions = dv.getUint32(offset + 52, true);
          const clipL = dv.getInt32(offset + 56, true);
          const clipT = dv.getInt32(offset + 60, true);
          const clipR = dv.getInt32(offset + 64, true);
          const clipB = dv.getInt32(offset + 68, true);
          if (nChars > 0 && offString > 0 && offset + offString < offset + recSize) {
            const text =
              recType === 84
                ? readUtf16LeLen(bytes, offset + offString, nChars)
                : readLatin1Len(bytes, offset + offString, nChars);
            drawTextRecord(text, refX, refY, fOptions, clipL, clipT, clipR, clipB);
          }
        }
        break;

      // ---- Embedded Raster DIB Records ----
      case 81: // EMR_STRETCHDIBITS
        if (recSize >= 80) {
          const xDest = dv.getInt32(offset + 24, true);
          const yDest = dv.getInt32(offset + 28, true);
          const offBmiSrc = dv.getUint32(offset + 48, true);
          const cbBmiSrc = dv.getUint32(offset + 52, true);
          const offBitsSrc = dv.getUint32(offset + 56, true);
          const cbBitsSrc = dv.getUint32(offset + 60, true);
          const cxDest = dv.getInt32(offset + 72, true);
          const cyDest = dv.getInt32(offset + 76, true);
          const dibCanvas = decodeDibToCanvas(
            bytes,
            offset + offBmiSrc,
            cbBmiSrc,
            offset + offBitsSrc,
            cbBitsSrc,
          );
          if (dibCanvas) {
            const p1 = toCanvasPoint(xDest, yDest);
            const p2 = toCanvasPoint(xDest + cxDest, yDest + cyDest);
            ctx.drawImage(
              dibCanvas,
              Math.min(p1.x, p2.x),
              Math.min(p1.y, p2.y),
              Math.abs(p2.x - p1.x),
              Math.abs(p2.y - p1.y),
            );
            dibCanvas.width = 0;
            dibCanvas.height = 0;
          }
        }
        break;

      case 76: // EMR_BITBLT
        if (recSize >= 100) {
          const xDest = dv.getInt32(offset + 24, true);
          const yDest = dv.getInt32(offset + 28, true);
          const cxDest = dv.getInt32(offset + 32, true);
          const cyDest = dv.getInt32(offset + 36, true);
          const offBmiSrc = dv.getUint32(offset + 84, true);
          const cbBmiSrc = dv.getUint32(offset + 88, true);
          const offBitsSrc = dv.getUint32(offset + 92, true);
          const cbBitsSrc = dv.getUint32(offset + 96, true);
          if (cbBmiSrc >= 40 && cbBitsSrc > 0) {
            const dibCanvas = decodeDibToCanvas(
              bytes,
              offset + offBmiSrc,
              cbBmiSrc,
              offset + offBitsSrc,
              cbBitsSrc,
            );
            if (dibCanvas) {
              const p1 = toCanvasPoint(xDest, yDest);
              const p2 = toCanvasPoint(xDest + cxDest, yDest + cyDest);
              ctx.drawImage(
                dibCanvas,
                Math.min(p1.x, p2.x),
                Math.min(p1.y, p2.y),
                Math.abs(p2.x - p1.x),
                Math.abs(p2.y - p1.y),
              );
              dibCanvas.width = 0;
              dibCanvas.height = 0;
            }
          }
        }
        break;

      default:
        break;
    }

    offset += recSize;
  }

  resetClips();
  return canvas;
}

/**
 * Render a legacy 16-bit Windows Metafile (`.wmf`, Aldus placeable or standard) onto Canvas.
 * Supports core WMF polygons, polylines, rectangles, ellipses, text, and embedded DIBs.
 */
export function renderWmfToCanvas(
  bytes: Uint8Array,
  maxLongEdge = 1400,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined' || bytes.byteLength < 22) return null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let offset = 0;
  let left = 0;
  let top = 0;
  let right = 1000;
  let bottom = 750;

  // Aldus Placeable Metafile magic 0x9AC6CDD7
  if (dv.getUint32(0, true) === 0x9ac6cdd7) {
    left = dv.getInt16(6, true);
    top = dv.getInt16(8, true);
    right = dv.getInt16(10, true);
    bottom = dv.getInt16(12, true);
    offset = 22;
  }

  if (offset + 18 > bytes.byteLength) return null;
  const headerSizeWords = dv.getUint16(offset + 2, true);
  offset += headerSizeWords * 2;

  let winOrgX = left;
  let winOrgY = top;
  let winExtX = Math.max(1, right - left);
  let winExtY = Math.max(1, bottom - top);

  const aspect = winExtX / winExtY;
  const outW = aspect >= 1 ? maxLongEdge : Math.max(1, Math.round(maxLongEdge * aspect));
  const outH = aspect >= 1 ? Math.max(1, Math.round(maxLongEdge / aspect)) : maxLongEdge;

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const objects: Array<GdiObject | null> = [];
  const addObj = (o: GdiObject) => {
    const emptyIdx = objects.indexOf(null);
    if (emptyIdx >= 0) objects[emptyIdx] = o;
    else objects.push(o);
  };

  let curBrush: EmfBrush = { kind: 'brush', style: 0, color: '#ffffff' };
  let curPen: EmfPen = { kind: 'pen', style: 0, width: 1, color: '#000000' };
  let curFont: EmfFont = {
    kind: 'font',
    height: -16,
    escapement: 0,
    weight: 400,
    italic: false,
    underline: false,
    strikeout: false,
    faceName: 'Arial',
  };
  let textColor = '#000000';
  let curX = 0;
  let curY = 0;

  const tx = (x: number) => ((x - winOrgX) / (winExtX || 1)) * outW;
  const ty = (y: number) => ((y - winOrgY) / (winExtY || 1)) * outH;
  const scaleAvg = () => ((outW / Math.abs(winExtX || 1)) + (outH / Math.abs(winExtY || 1))) * 0.5;

  while (offset + 6 <= bytes.byteLength) {
    const sizeWords = dv.getUint32(offset, true);
    const fn = dv.getUint16(offset + 4, true);
    const recBytes = sizeWords * 2;
    if (sizeWords < 3 || offset + recBytes > bytes.byteLength) break;
    if (fn === 0) break; // META_EOF

    const p = offset + 6;
    switch (fn) {
      case 0x020b: // META_SETWINDOWORG
        if (recBytes >= 10) {
          winOrgY = dv.getInt16(p, true);
          winOrgX = dv.getInt16(p + 2, true);
        }
        break;
      case 0x020c: // META_SETWINDOWEXT
        if (recBytes >= 10) {
          winExtY = dv.getInt16(p, true) || 1;
          winExtX = dv.getInt16(p + 2, true) || 1;
        }
        break;
      case 0x0209: // META_SETTEXTCOLOR
        if (recBytes >= 10) textColor = colorRefToCss(dv.getUint32(p, true));
        break;
      case 0x02fa: // META_CREATEPENINDIRECT
        if (recBytes >= 16) {
          const style = dv.getUint16(p, true);
          const width = dv.getInt16(p + 2, true);
          const color = colorRefToCss(dv.getUint32(p + 6, true));
          addObj({ kind: 'pen', style, width: Math.max(0, width), color });
        }
        break;
      case 0x02fc: // META_CREATEBRUSHINDIRECT
        if (recBytes >= 14) {
          const style = dv.getUint16(p, true);
          const color = colorRefToCss(dv.getUint32(p + 2, true));
          addObj({ kind: 'brush', style, color });
        }
        break;
      case 0x02fb: // META_CREATEFONTINDIRECT
        if (recBytes >= 24) {
          const height = dv.getInt16(p, true);
          const escapement = dv.getInt16(p + 4, true);
          const weight = dv.getInt16(p + 8, true);
          const italic = bytes[p + 10]! !== 0;
          const faceBytes = bytes.subarray(p + 18, Math.min(offset + recBytes, p + 50));
          const zero = faceBytes.indexOf(0);
          const faceName = readLatin1Len(faceBytes, 0, zero >= 0 ? zero : faceBytes.length);
          addObj({
            kind: 'font',
            height,
            escapement,
            weight,
            italic,
            underline: false,
            strikeout: false,
            faceName,
          });
        }
        break;
      case 0x012d: // META_SELECTOBJECT
        if (recBytes >= 8) {
          const idx = dv.getUint16(p, true);
          const obj = objects[idx];
          if (obj) {
            if (obj.kind === 'brush') curBrush = obj;
            else if (obj.kind === 'pen') curPen = obj;
            else curFont = obj;
          }
        }
        break;
      case 0x01f0: // META_DELETEOBJECT
        if (recBytes >= 8) {
          const idx = dv.getUint16(p, true);
          if (idx < objects.length) objects[idx] = null;
        }
        break;
      case 0x0214: // META_MOVETO
        if (recBytes >= 10) {
          curY = dv.getInt16(p, true);
          curX = dv.getInt16(p + 2, true);
        }
        break;
      case 0x0213: // META_LINETO
        if (recBytes >= 10) {
          const ny = dv.getInt16(p, true);
          const nx = dv.getInt16(p + 2, true);
          if ((curPen.style & 0x0f) !== 5) {
            ctx.beginPath();
            ctx.moveTo(tx(curX), ty(curY));
            ctx.lineTo(tx(nx), ty(ny));
            ctx.strokeStyle = curPen.color;
            ctx.lineWidth = Math.max(1, curPen.width * scaleAvg());
            ctx.stroke();
          }
          curX = nx;
          curY = ny;
        }
        break;
      case 0x0324: // META_POLYGON
      case 0x0325: // META_POLYLINE
        if (recBytes >= 8) {
          const count = dv.getUint16(p, true);
          if (count >= 2 && p + 2 + count * 4 <= offset + recBytes) {
            ctx.beginPath();
            for (let k = 0; k < count; k++) {
              const px = dv.getInt16(p + 2 + k * 4, true);
              const py = dv.getInt16(p + 2 + k * 4 + 2, true);
              if (k === 0) ctx.moveTo(tx(px), ty(py));
              else ctx.lineTo(tx(px), ty(py));
            }
            if (fn === 0x0324) {
              ctx.closePath();
              if (curBrush.style !== 1) {
                ctx.fillStyle = curBrush.color;
                ctx.fill();
              }
            }
            if ((curPen.style & 0x0f) !== 5) {
              ctx.strokeStyle = curPen.color;
              ctx.lineWidth = Math.max(1, curPen.width * scaleAvg());
              ctx.stroke();
            }
          }
        }
        break;
      case 0x041b: // META_RECTANGLE
      case 0x0418: // META_ELLIPSE
        if (recBytes >= 14) {
          const b = dv.getInt16(p, true);
          const r = dv.getInt16(p + 2, true);
          const t = dv.getInt16(p + 4, true);
          const l = dv.getInt16(p + 6, true);
          const x1 = tx(l);
          const y1 = ty(t);
          const x2 = tx(r);
          const y2 = ty(b);
          ctx.beginPath();
          if (fn === 0x0418) {
            ctx.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2);
          } else {
            ctx.rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
          }
          if (curBrush.style !== 1) {
            ctx.fillStyle = curBrush.color;
            ctx.fill();
          }
          if ((curPen.style & 0x0f) !== 5) {
            ctx.strokeStyle = curPen.color;
            ctx.lineWidth = Math.max(1, curPen.width * scaleAvg());
            ctx.stroke();
          }
        }
        break;
      case 0x0a32: // META_EXTTEXTOUT
        if (recBytes >= 14) {
          const y = dv.getInt16(p, true);
          const x = dv.getInt16(p + 2, true);
          const len = dv.getUint16(p + 4, true);
          const opts = dv.getUint16(p + 6, true);
          const strOff = p + 8 + ((opts & 0x06) !== 0 ? 8 : 0);
          if (len > 0 && strOff + len <= offset + recBytes) {
            const text = readLatin1Len(bytes, strOff, len);
            const fontPx = Math.max(8, Math.abs(curFont.height || 14) * scaleAvg());
            ctx.font = `${curFont.italic ? 'italic ' : ''}${curFont.weight >= 600 ? '700' : '400'} ${fontPx.toFixed(1)}px ${mapFontFamily(curFont.faceName)}`;
            ctx.fillStyle = textColor;
            ctx.textBaseline = 'top';
            ctx.fillText(text, tx(x), ty(y));
          }
        }
        break;
      default:
        break;
    }

    offset += recBytes;
  }

  return canvas;
}
