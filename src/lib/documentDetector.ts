import {
  FULL_FRAME_QUAD,
  type CropQuad,
  type DocumentDetectionResult,
  type PhotoVisualProfile,
  type Point,
  type VisualFilter,
} from '../types';
import { computeSafeDimensions } from './memoryGuard';

export interface RgbaBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface Vec2 {
  x: number;
  y: number;
}

const DETECT_MAX_SIDE = 200;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Parse hex color (#RRGGBB) to RGB tuple. Defaults to white on invalid input.
 */
export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return [
      parseInt(clean[0]! + clean[0]!, 16),
      parseInt(clean[1]! + clean[1]!, 16),
      parseInt(clean[2]! + clean[2]!, 16),
    ];
  }
  return [255, 255, 255];
}

/**
 * Composite semi-transparent pixels over a solid background color (default white)
 * so PNGs with alpha channels render cleanly into opaque JPEG/PDF pages.
 */
export function compositeAlpha(
  rgba: Uint8ClampedArray,
  bgColorRgb: [number, number, number] = [255, 255, 255],
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba.length);
  const [bgR, bgG, bgB] = bgColorRgb;

  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]!;
    if (a === 255) {
      out[i] = rgba[i]!;
      out[i + 1] = rgba[i + 1]!;
      out[i + 2] = rgba[i + 2]!;
      out[i + 3] = 255;
    } else if (a === 0) {
      out[i] = bgR;
      out[i + 1] = bgG;
      out[i + 2] = bgB;
      out[i + 3] = 255;
    } else {
      const alpha = a / 255;
      const inv = 1 - alpha;
      out[i] = Math.round(rgba[i]! * alpha + bgR * inv);
      out[i + 1] = Math.round(rgba[i + 1]! * alpha + bgG * inv);
      out[i + 2] = Math.round(rgba[i + 2]! * alpha + bgB * inv);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * Check whether an RGBA buffer has any non-opaque pixel.
 */
export function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i]! < 255) return true;
  }
  return false;
}

/**
 * Downsample RGBA buffer to grayscale luminance for fast computer vision.
 */
function downsampleGrayscale(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxSide: number,
): { gray: Uint8Array; width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(srcW, srcH));
  const dstW = Math.max(16, Math.round(srcW * scale));
  const dstH = Math.max(16, Math.round(srcH * scale));
  const gray = new Uint8Array(dstW * dstH);

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * (srcH / dstH)));
    const rowOff = sy * srcW * 4;
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * (srcW / dstW)));
      const idx = rowOff + sx * 4;
      const a = rgba[idx + 3]! / 255;
      const r = rgba[idx]! * a + 255 * (1 - a);
      const g = rgba[idx + 1]! * a + 255 * (1 - a);
      const b = rgba[idx + 2]! * a + 255 * (1 - a);
      gray[y * dstW + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    }
  }
  return { gray, width: dstW, height: dstH };
}

/**
 * 3x3 Gaussian blur on grayscale buffer.
 */
function gaussianBlur3x3(gray: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < w - 1 ? x + 1 : w - 1;
      const sum =
        gray[ym * w + xm]! +
        2 * gray[ym * w + x]! +
        gray[ym * w + xp]! +
        2 * gray[y * w + xm]! +
        4 * gray[y * w + x]! +
        2 * gray[y * w + xp]! +
        gray[yp * w + xm]! +
        2 * gray[yp * w + x]! +
        gray[yp * w + xp]!;
      out[y * w + x] = sum >> 4;
    }
  }
  return out;
}

/**
 * Otsu's optimal global threshold.
 */
function computeOtsuThreshold(gray: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < gray.length; i++) {
    hist[gray[i]!] = (hist[gray[i]!] ?? 0) + 1;
  }

  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t]!;

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t]!;
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;

    sumB += t * hist[t]!;
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const diff = mB - mF;
    const between = wB * wF * diff * diff;

    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return threshold;
}

/**
 * Extract the largest connected component in a binary mask using iterative BFS.
 */
function largestConnectedComponent(
  mask: Uint8Array,
  w: number,
  h: number,
): { component: Uint8Array; area: number } {
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestPixels: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (mask[i] === 0 || visited[i] === 1) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    const current: number[] = [];

    while (head < tail) {
      const idx = queue[head++]!;
      current.push(idx);
      const x = idx % w;
      const y = (idx - x) / w;

      if (x > 0) {
        const n = idx - 1;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (x + 1 < w) {
        const n = idx + 1;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y > 0) {
        const n = idx - w;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
      if (y + 1 < h) {
        const n = idx + w;
        if (mask[n] === 1 && visited[n] === 0) {
          visited[n] = 1;
          queue[tail++] = n;
        }
      }
    }

    if (current.length > bestPixels.length) {
      bestPixels = current;
    }
  }

  const component = new Uint8Array(w * h);
  for (let i = 0; i < bestPixels.length; i++) {
    component[bestPixels[i]!] = 1;
  }
  return { component, area: bestPixels.length };
}

function cross(o: Vec2, a: Vec2, b: Vec2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/**
 * Andrew's monotone chain 2D convex hull.
 */
function convexHull(points: Vec2[]): Vec2[] {
  if (points.length <= 3) return points.slice();
  const sorted = points
    .slice()
    .sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));

  const lower: Vec2[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Vec2[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonArea(poly: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area += a.x * b.y - b.x * a.y;
  }
  return Math.abs(area) * 0.5;
}

/**
 * Reduce a convex polygon to 4 corners by iteratively removing the vertex
 * whose triangle with its neighbors has minimal area (Visvalingam-Whyatt).
 */
function simplifyHullToQuad(hull: Vec2[]): Vec2[] | null {
  if (hull.length < 4) return null;
  const pts = hull.slice();

  while (pts.length > 4) {
    let minArea = Infinity;
    let removeIdx = 0;
    const n = pts.length;

    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n]!;
      const curr = pts[i]!;
      const next = pts[(i + 1) % n]!;
      const triArea = Math.abs(cross(prev, curr, next)) * 0.5;
      if (triArea < minArea) {
        minArea = triArea;
        removeIdx = i;
      }
    }
    pts.splice(removeIdx, 1);
  }

  return pts;
}

/**
 * Order 4 arbitrary corner points deterministically into:
 * topLeft, topRight, bottomRight, bottomLeft.
 */
export function orderQuadCorners(points: readonly Point[]): CropQuad {
  if (points.length !== 4) return { ...FULL_FRAME_QUAD };

  // Sort by centroid angle (clockwise in screen space where +y is down)
  const cx = (points[0]!.x + points[1]!.x + points[2]!.x + points[3]!.x) / 4;
  const cy = (points[0]!.y + points[1]!.y + points[2]!.y + points[3]!.y) / 4;

  const clockwise = points
    .slice()
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));

  // Find index of top-left (smallest x + y)
  let tlIndex = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = clockwise[i]!.x + clockwise[i]!.y;
    if (s < minSum) {
      minSum = s;
      tlIndex = i;
    }
  }

  const ordered = [
    clockwise[tlIndex % 4]!,
    clockwise[(tlIndex + 1) % 4]!,
    clockwise[(tlIndex + 2) % 4]!,
    clockwise[(tlIndex + 3) % 4]!,
  ];

  return {
    topLeft: { x: clamp(ordered[0]!.x, 0, 1), y: clamp(ordered[0]!.y, 0, 1) },
    topRight: { x: clamp(ordered[1]!.x, 0, 1), y: clamp(ordered[1]!.y, 0, 1) },
    bottomRight: { x: clamp(ordered[2]!.x, 0, 1), y: clamp(ordered[2]!.y, 0, 1) },
    bottomLeft: { x: clamp(ordered[3]!.x, 0, 1), y: clamp(ordered[3]!.y, 0, 1) },
  };
}

function interiorAnglesValid(quad: Vec2[]): boolean {
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4]!;
    const curr = quad[i]!;
    const next = quad[(i + 1) % 4]!;
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < 4 || m2 < 4) return false;
    const cosAngle = clamp((v1x * v2x + v1y * v2y) / (m1 * m2), -1, 1);
    const deg = (Math.acos(cosAngle) * 180) / Math.PI;
    if (deg < 35 || deg > 145) return false;
  }
  return true;
}

/**
 * Automatically detect the 4 corners of a paper document / receipt inside an
 * image. Works on tilted sheets over darker or contrasting backgrounds without
 * requiring OpenCV WASM.
 */
export function detectDocumentQuad(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
): DocumentDetectionResult {
  if (srcW < 24 || srcH < 24) {
    return { quad: { ...FULL_FRAME_QUAD }, confidence: 0, isFullFrame: true };
  }

  const { gray, width: w, height: h } = downsampleGrayscale(rgba, srcW, srcH, DETECT_MAX_SIDE);
  const blurred = gaussianBlur3x3(gray, w, h);

  // Sample border luminance to estimate background polarity
  const borderSamples: number[] = [];
  const pad = Math.max(2, Math.floor(Math.min(w, h) * 0.04));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x < pad || x >= w - pad || y < pad || y >= h - pad) {
        borderSamples.push(blurred[y * w + x]!);
      }
    }
  }
  borderSamples.sort((a, b) => a - b);
  const borderMedian = borderSamples[Math.floor(borderSamples.length * 0.5)] ?? 128;

  const otsu = computeOtsuThreshold(blurred);

  // Evaluate both bright-on-dark and high-contrast foreground polarity
  const buildMask = (invert: boolean): Uint8Array => {
    const mask = new Uint8Array(w * h);
    const thresh = invert
      ? Math.min(otsu, borderMedian - 18)
      : Math.max(otsu, borderMedian + 18);
    for (let i = 0; i < w * h; i++) {
      mask[i] = invert ? (blurred[i]! < thresh ? 1 : 0) : blurred[i]! > thresh ? 1 : 0;
    }
    return mask;
  };

  // Try bright document first (classic paper/receipt on desk), then inverted if background is very bright
  const candidates: Array<{ mask: Uint8Array; invert: boolean }> =
    borderMedian <= 170
      ? [
          { mask: buildMask(false), invert: false },
          { mask: buildMask(true), invert: true },
        ]
      : [
          { mask: buildMask(true), invert: true },
          { mask: buildMask(false), invert: false },
        ];

  const totalArea = w * h;

  for (const candidate of candidates) {
    const { component, area } = largestConnectedComponent(candidate.mask, w, h);
    const areaRatio = area / totalArea;
    if (areaRatio < 0.08 || areaRatio > 0.95) continue;

    // Collect boundary pixels of the largest component
    const boundary: Vec2[] = [];
    let insideSum = 0;
    let insideCount = 0;
    let outsideSum = 0;
    let outsideCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        const val = blurred[idx]!;
        if (component[idx] === 1) {
          insideSum += val;
          insideCount++;
          const isEdge =
            x === 0 ||
            x === w - 1 ||
            y === 0 ||
            y === h - 1 ||
            component[idx - 1] === 0 ||
            component[idx + 1] === 0 ||
            component[idx - w] === 0 ||
            component[idx + w] === 0;
          if (isEdge) boundary.push({ x, y });
        } else {
          outsideSum += val;
          outsideCount++;
        }
      }
    }

    if (boundary.length < 12) continue;

    const hull = convexHull(boundary);
    const hullArea = polygonArea(hull);
    const quadPx = simplifyHullToQuad(hull);
    if (!quadPx) continue;

    const quadArea = polygonArea(quadPx);
    const quadAreaRatio = quadArea / totalArea;
    if (quadAreaRatio < 0.1 || quadAreaRatio > 0.96) continue;
    if (!interiorAnglesValid(quadPx)) continue;

    const fillRatio = area / Math.max(1, quadArea);
    const hullCompactness = quadArea / Math.max(1, hullArea);
    const contrast =
      Math.abs(
        insideSum / Math.max(1, insideCount) - outsideSum / Math.max(1, outsideCount),
      ) / 255;

    // Ensure the detected shape is genuinely rectangular/quadrilateral and distinct from bg
    if (fillRatio < 0.72 || hullCompactness < 0.85 || contrast < 0.14) continue;

    const normalizedPoints: Point[] = quadPx.map((p) => ({
      x: clamp((p.x + 0.5) / w, 0, 1),
      y: clamp((p.y + 0.5) / h, 0, 1),
    }));

    const ordered = orderQuadCorners(normalizedPoints);

    // Check if essentially identical to full frame (all 4 corners within 2% of edges)
    const isNearFullFrame =
      ordered.topLeft.x < 0.025 &&
      ordered.topLeft.y < 0.025 &&
      ordered.topRight.x > 0.975 &&
      ordered.topRight.y < 0.025 &&
      ordered.bottomRight.x > 0.975 &&
      ordered.bottomRight.y > 0.975 &&
      ordered.bottomLeft.x < 0.025 &&
      ordered.bottomLeft.y > 0.975;

    const confidence = clamp(
      0.35 * Math.min(1, contrast * 2.5) +
        0.35 * clamp(fillRatio, 0, 1) +
        0.3 * clamp(hullCompactness, 0, 1),
      0,
      0.99,
    );

    if (isNearFullFrame) {
      return { quad: { ...FULL_FRAME_QUAD }, confidence: 0.25, isFullFrame: true };
    }

    // Slightly pull corners inward by ~0.8% toward center to avoid thin dark table strips on edges
    const cx =
      (ordered.topLeft.x + ordered.topRight.x + ordered.bottomRight.x + ordered.bottomLeft.x) / 4;
    const cy =
      (ordered.topLeft.y + ordered.topRight.y + ordered.bottomRight.y + ordered.bottomLeft.y) / 4;
    const trim = 0.008;
    const tighten = (pt: Point): Point => ({
      x: clamp(pt.x + (cx - pt.x) * trim, 0, 1),
      y: clamp(pt.y + (cy - pt.y) * trim, 0, 1),
    });

    return {
      quad: {
        topLeft: tighten(ordered.topLeft),
        topRight: tighten(ordered.topRight),
        bottomRight: tighten(ordered.bottomRight),
        bottomLeft: tighten(ordered.bottomLeft),
      },
      confidence: Number(confidence.toFixed(2)),
      isFullFrame: false,
    };
  }

  return { quad: { ...FULL_FRAME_QUAD }, confidence: 0, isFullFrame: true };
}

/**
 * Check if a CropQuad represents an uncropped full frame.
 */
export function isFullFrameQuad(quad: CropQuad, epsilon = 0.004): boolean {
  return (
    Math.abs(quad.topLeft.x) <= epsilon &&
    Math.abs(quad.topLeft.y) <= epsilon &&
    Math.abs(quad.topRight.x - 1) <= epsilon &&
    Math.abs(quad.topRight.y) <= epsilon &&
    Math.abs(quad.bottomRight.x - 1) <= epsilon &&
    Math.abs(quad.bottomRight.y - 1) <= epsilon &&
    Math.abs(quad.bottomLeft.x) <= epsilon &&
    Math.abs(quad.bottomLeft.y - 1) <= epsilon
  );
}

/**
 * Solve 8x8 linear system Ax = b with partial pivoting for 2D projective homography.
 */
function solveHomography(src: [Vec2, Vec2, Vec2, Vec2], dst: [Vec2, Vec2, Vec2, Vec2]): number[] {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i]!.x;
    const sy = src[i]!.y;
    const dx = dst[i]!.x;
    const dy = dst[i]!.y;

    A.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);

    A.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const n = 8;
  for (let col = 0; col < n; col++) {
    // Partial pivot
    let pivotRow = col;
    let maxVal = Math.abs(A[col]![col]!);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(A[r]![col]!);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }
    if (pivotRow !== col) {
      const tmpRow = A[col]!;
      A[col] = A[pivotRow]!;
      A[pivotRow] = tmpRow;
      const tmpB = b[col]!;
      b[col] = b[pivotRow]!;
      b[pivotRow] = tmpB;
    }

    const pivot = A[col]![col]!;
    if (Math.abs(pivot) < 1e-12) {
      // Degenerate quad fallback to identity
      return [1, 0, 0, 0, 1, 0, 0, 0, 1];
    }

    for (let c = col; c < n; c++) A[col]![c] = A[col]![c]! / pivot;
    b[col] = b[col]! / pivot;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r]![col]!;
      if (factor === 0) continue;
      for (let c = col; c < n; c++) {
        A[r]![c] = A[r]![c]! - factor * A[col]![c]!;
      }
      b[r] = b[r]! - factor * b[col]!;
    }
  }

  return [b[0]!, b[1]!, b[2]!, b[3]!, b[4]!, b[5]!, b[6]!, b[7]!, 1];
}

/**
 * Perspective-correct crop from an arbitrary 4-point quadrilateral into a flat
 * rectangular RGBA buffer using inverse homography + bilinear sampling.
 */
export function warpPerspective(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quad: CropQuad,
  maxLongEdge = 2400,
): RgbaBuffer {
  if (isFullFrameQuad(quad)) {
    return { data: new Uint8ClampedArray(rgba), width: srcW, height: srcH };
  }

  const tl: Vec2 = { x: quad.topLeft.x * (srcW - 1), y: quad.topLeft.y * (srcH - 1) };
  const tr: Vec2 = { x: quad.topRight.x * (srcW - 1), y: quad.topRight.y * (srcH - 1) };
  const br: Vec2 = { x: quad.bottomRight.x * (srcW - 1), y: quad.bottomRight.y * (srcH - 1) };
  const bl: Vec2 = { x: quad.bottomLeft.x * (srcW - 1), y: quad.bottomLeft.y * (srcH - 1) };

  const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
  const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
  const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
  const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);

  const rawW = Math.max(16, Math.round(Math.max(topW, botW)));
  const rawH = Math.max(16, Math.round(Math.max(leftH, rightH)));
  const { width: outW, height: outH } = computeSafeDimensions(rawW, rawH, maxLongEdge);

  const dstCorners: [Vec2, Vec2, Vec2, Vec2] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];
  const srcCorners: [Vec2, Vec2, Vec2, Vec2] = [tl, tr, br, bl];

  // Inverse homography: maps destination pixel -> source coordinate
  const H = solveHomography(dstCorners, srcCorners);
  const h0 = H[0]!;
  const h1 = H[1]!;
  const h2 = H[2]!;
  const h3 = H[3]!;
  const h4 = H[4]!;
  const h5 = H[5]!;
  const h6 = H[6]!;
  const h7 = H[7]!;
  const h8 = H[8]!;

  const out = new Uint8ClampedArray(outW * outH * 4);
  const maxX = srcW - 1;
  const maxY = srcH - 1;

  for (let dy = 0; dy < outH; dy++) {
    const rowOut = dy * outW * 4;
    const h1y = h1 * dy + h2;
    const h4y = h4 * dy + h5;
    const h7y = h7 * dy + h8;

    for (let dx = 0; dx < outW; dx++) {
      const denom = h6 * dx + h7y;
      const sx = (h0 * dx + h1y) / denom;
      const sy = (h3 * dx + h4y) / denom;

      const x0 = clamp(Math.floor(sx), 0, maxX);
      const y0 = clamp(Math.floor(sy), 0, maxY);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const y1 = y0 < maxY ? y0 + 1 : maxY;

      const fx = clamp(sx - x0, 0, 1);
      const fy = clamp(sy - y0, 0, 1);
      const ifx = 1 - fx;
      const ify = 1 - fy;

      const w00 = ifx * ify;
      const w10 = fx * ify;
      const w01 = ifx * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const o = rowOut + dx * 4;
      out[o] = Math.round(
        rgba[i00]! * w00 + rgba[i10]! * w10 + rgba[i01]! * w01 + rgba[i11]! * w11,
      );
      out[o + 1] = Math.round(
        rgba[i00 + 1]! * w00 +
          rgba[i10 + 1]! * w10 +
          rgba[i01 + 1]! * w01 +
          rgba[i11 + 1]! * w11,
      );
      out[o + 2] = Math.round(
        rgba[i00 + 2]! * w00 +
          rgba[i10 + 2]! * w10 +
          rgba[i01 + 2]! * w01 +
          rgba[i11 + 2]! * w11,
      );
      out[o + 3] = Math.round(
        rgba[i00 + 3]! * w00 +
          rgba[i10 + 3]! * w10 +
          rgba[i01 + 3]! * w01 +
          rgba[i11 + 3]! * w11,
      );
    }
  }

  return { data: out, width: outW, height: outH };
}

/**
 * Rotate RGBA buffer clockwise by 0 / 90 / 180 / 270 degrees.
 */
export function rotateRgba(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  rotation: 0 | 90 | 180 | 270,
): RgbaBuffer {
  if (rotation === 0) {
    return { data: new Uint8ClampedArray(rgba), width: srcW, height: srcH };
  }

  const dstW = rotation === 180 ? srcW : srcH;
  const dstH = rotation === 180 ? srcH : srcW;
  const out = new Uint8ClampedArray(dstW * dstH * 4);

  for (let y = 0; y < srcH; y++) {
    for (let x = 0; x < srcW; x++) {
      let dx: number;
      let dy: number;
      if (rotation === 90) {
        dx = srcH - 1 - y;
        dy = x;
      } else if (rotation === 180) {
        dx = srcW - 1 - x;
        dy = srcH - 1 - y;
      } else {
        dx = y;
        dy = srcW - 1 - x;
      }
      const s = (y * srcW + x) * 4;
      const d = (dy * dstW + dx) * 4;
      out[d] = rgba[s]!;
      out[d + 1] = rgba[s + 1]!;
      out[d + 2] = rgba[s + 2]!;
      out[d + 3] = rgba[s + 3]!;
    }
  }

  return { data: out, width: dstW, height: dstH };
}

/**
 * Estimate smooth local paper background illumination field on a coarse grid
 * (bright local blocks + separable box blur) to cleanly strip shadows and
 * gray paper cast without destroying text ink.
 */
function estimateBackgroundField(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { field: Float32Array; gw: number; gh: number } {
  const gw = Math.min(64, Math.max(8, Math.round(w / 24)));
  const gh = Math.min(64, Math.max(8, Math.round(h / 24)));
  const raw = new Float32Array(gw * gh);

  const cellW = w / gw;
  const cellH = h / gh;

  for (let gy = 0; gy < gh; gy++) {
    const yStart = Math.floor(gy * cellH);
    const yEnd = Math.min(h, Math.ceil((gy + 1) * cellH));
    const stepY = Math.max(1, Math.floor((yEnd - yStart) / 6));

    for (let gx = 0; gx < gw; gx++) {
      const xStart = Math.floor(gx * cellW);
      const xEnd = Math.min(w, Math.ceil((gx + 1) * cellW));
      const stepX = Math.max(1, Math.floor((xEnd - xStart) / 6));

      const samples: number[] = [];
      for (let y = yStart; y < yEnd; y += stepY) {
        for (let x = xStart; x < xEnd; x += stepX) {
          const i = (y * w + x) * 4;
          const lum = 0.299 * rgba[i]! + 0.587 * rgba[i + 1]! + 0.114 * rgba[i + 2]!;
          samples.push(lum);
        }
      }
      samples.sort((a, b) => a - b);
      // 85th percentile approximates local bright paper surface even with dense text
      const p85 = samples[Math.min(samples.length - 1, Math.floor(samples.length * 0.85))] ?? 220;
      raw[gy * gw + gx] = Math.max(70, p85);
    }
  }

  // Two passes of 3x3 smoothing over coarse grid for shadow-free continuity
  let curr = raw;
  for (let pass = 0; pass < 2; pass++) {
    const next = new Float32Array(gw * gh);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        let sum = 0;
        let cnt = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= gw) continue;
            sum += curr[ny * gw + nx]!;
            cnt++;
          }
        }
        next[y * gw + x] = sum / Math.max(1, cnt);
      }
    }
    curr = next;
  }

  return { field: curr, gw, gh };
}

function sampleFieldBilinear(
  field: Float32Array,
  gw: number,
  gh: number,
  u: number,
  v: number,
): number {
  const gx = clamp(u * (gw - 1), 0, gw - 1);
  const gy = clamp(v * (gh - 1), 0, gh - 1);
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(gw - 1, x0 + 1);
  const y1 = Math.min(gh - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;

  const v00 = field[y0 * gw + x0]!;
  const v10 = field[y0 * gw + x1]!;
  const v01 = field[y1 * gw + x0]!;
  const v11 = field[y1 * gw + x1]!;

  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/**
 * Apply one of the 4 visual profiles on an RGBA buffer:
 * - original: clean alpha composite only
 * - document: shadow & gray paper removal + contrast & readability boost
 * - bw: illumination-normalized high-contrast print black & white
 * - balanced: auto-levels white balance + gentle midtone & vibrancy lift
 */
export function applyVisualFilter(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
  filter: VisualFilter,
  bgColorRgb: [number, number, number] = [255, 255, 255],
): Uint8ClampedArray {
  const base = compositeAlpha(rgba, bgColorRgb);
  if (filter === 'original') {
    return base;
  }

  const out = new Uint8ClampedArray(base.length);

  if (filter === 'document') {
    const { field, gw, gh } = estimateBackgroundField(base, w, h);
    const invW = w > 1 ? 1 / (w - 1) : 0;
    const invH = h > 1 ? 1 / (h - 1) : 0;

    for (let y = 0; y < h; y++) {
      const v = y * invH;
      for (let x = 0; x < w; x++) {
        const bg = sampleFieldBilinear(field, gw, gh, x * invW, v);
        const gain = 250 / Math.max(65, bg);
        const i = (y * w + x) * 4;

        // Normalize illumination, then stretch paper highlights to crisp white
        // and deepen dark ink slightly for smartphone readability
        for (let c = 0; c < 3; c++) {
          let val = base[i + c]! * gain;
          // Stretch [20..232] -> [0..255]
          val = ((val - 20) * 255) / 212;
          // Gentle shadow/ink crispness curve
          if (val > 0 && val < 255) {
            const t = val / 255;
            val = (t < 0.72 ? Math.pow(t / 0.72, 1.15) * 0.72 : 0.72 + (t - 0.72) * 1.0) * 255;
          }
          out[i + c] = clampByte(val);
        }
        out[i + 3] = 255;
      }
    }
    return out;
  }

  if (filter === 'bw') {
    const { field, gw, gh } = estimateBackgroundField(base, w, h);
    const invW = w > 1 ? 1 / (w - 1) : 0;
    const invH = h > 1 ? 1 / (h - 1) : 0;

    for (let y = 0; y < h; y++) {
      const v = y * invH;
      for (let x = 0; x < w; x++) {
        const bg = sampleFieldBilinear(field, gw, gh, x * invW, v);
        const i = (y * w + x) * 4;
        const lum = 0.299 * base[i]! + 0.587 * base[i + 1]! + 0.114 * base[i + 2]!;
        const norm = (lum / Math.max(60, bg)) * 255;

        // Smooth high-contrast print transfer around threshold 190 (width ±26)
        const t = clamp((norm - 164) / 52, 0, 1);
        const smooth = t * t * (3 - 2 * t);
        const bwVal = clampByte(smooth * 255);
        out[i] = bwVal;
        out[i + 1] = bwVal;
        out[i + 2] = bwVal;
        out[i + 3] = 255;
      }
    }
    return out;
  }

  // 'balanced' — Foto Bilanciata: robust 1%-99% percentile stretch + subtle gamma & vibrancy
  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const pixelCount = w * h;
  const stride = Math.max(1, Math.floor(pixelCount / 40_000));
  let sampled = 0;

  for (let p = 0; p < pixelCount; p += stride) {
    const i = p * 4;
    histR[base[i]!] = (histR[base[i]!] ?? 0) + 1;
    histG[base[i + 1]!] = (histG[base[i + 1]!] ?? 0) + 1;
    histB[base[i + 2]!] = (histB[base[i + 2]!] ?? 0) + 1;
    sampled++;
  }

  const percentile = (hist: Uint32Array, pct: number): number => {
    const target = sampled * pct;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v]!;
      if (acc >= target) return v;
    }
    return 255;
  };

  const loR = percentile(histR, 0.01);
  const hiR = Math.max(loR + 24, percentile(histR, 0.99));
  const loG = percentile(histG, 0.01);
  const hiG = Math.max(loG + 24, percentile(histG, 0.99));
  const loB = percentile(histB, 0.01);
  const hiB = Math.max(loB + 24, percentile(histB, 0.99));

  const lutR = new Uint8Array(256);
  const lutG = new Uint8Array(256);
  const lutB = new Uint8Array(256);

  const buildLut = (lut: Uint8Array, lo: number, hi: number): void => {
    const range = Math.max(1, hi - lo);
    for (let v = 0; v < 256; v++) {
      const stretched = clamp(((v - lo) / range) * 255, 0, 255);
      // Blend 55% auto-balanced with 45% original to preserve natural warmth
      const blended = v * 0.45 + stretched * 0.55;
      // Subtle midtone lift (gamma 0.94)
      const lifted = Math.pow(blended / 255, 0.94) * 255;
      lut[v] = clampByte(lifted);
    }
  };

  buildLut(lutR, loR, hiR);
  buildLut(lutG, loG, hiG);
  buildLut(lutB, loB, hiB);

  for (let i = 0; i < base.length; i += 4) {
    const r = lutR[base[i]!]!;
    const g = lutG[base[i + 1]!]!;
    const b = lutB[base[i + 2]!]!;
    // Mild saturation boost (+8%)
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    out[i] = clampByte(luma + (r - luma) * 1.08);
    out[i + 1] = clampByte(luma + (g - luma) * 1.08);
    out[i + 2] = clampByte(luma + (b - luma) * 1.08);
    out[i + 3] = 255;
  }

  return out;
}

/**
 * Compute a compact 4x4 spatial RGB + document/photo heuristic fingerprint
 * on an RGBA buffer (~1 ms on mobile). Used by Smart Auto-Ordering and
 * automatic Chapter/Context segmentation.
 */
export function computeVisualProfile(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): PhotoVisualProfile {
  const safeW = Math.max(1, w);
  const safeH = Math.max(1, h);
  const gridSums = new Float64Array(16 * 3);
  const gridCounts = new Uint32Array(16);

  const stepX = Math.max(1, Math.floor(safeW / 64));
  const stepY = Math.max(1, Math.floor(safeH / 64));

  let lumaSum = 0;
  let chromaSum = 0;
  let paperCount = 0;
  let edgeSum = 0;
  let sampleCount = 0;

  for (let y = 0; y < safeH; y += stepY) {
    const gy = Math.min(3, Math.floor((y * 4) / safeH));
    for (let x = 0; x < safeW; x += stepX) {
      const gx = Math.min(3, Math.floor((x * 4) / safeW));
      const idx = (y * safeW + x) * 4;
      const a = rgba[idx + 3]! / 255;
      const r = (rgba[idx]! * a + 255 * (1 - a)) / 255;
      const g = (rgba[idx + 1]! * a + 255 * (1 - a)) / 255;
      const b = (rgba[idx + 2]! * a + 255 * (1 - a)) / 255;

      const cell = gy * 4 + gx;
      gridSums[cell * 3] = (gridSums[cell * 3] ?? 0) + r;
      gridSums[cell * 3 + 1] = (gridSums[cell * 3 + 1] ?? 0) + g;
      gridSums[cell * 3 + 2] = (gridSums[cell * 3 + 2] ?? 0) + b;
      gridCounts[cell] = (gridCounts[cell] ?? 0) + 1;

      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;

      lumaSum += luma;
      chromaSum += chroma;
      if (luma > 0.72 && chroma < 0.14) {
        paperCount++;
      }

      if (x + stepX < safeW) {
        const nextIdx = (y * safeW + (x + stepX)) * 4;
        const nextLuma =
          (0.299 * rgba[nextIdx]! + 0.587 * rgba[nextIdx + 1]! + 0.114 * rgba[nextIdx + 2]!) / 255;
        if (Math.abs(luma - nextLuma) > 0.16) {
          edgeSum++;
        }
      }
      sampleCount++;
    }
  }

  const gridRgb: number[] = [];
  for (let c = 0; c < 16; c++) {
    const cnt = Math.max(1, gridCounts[c] ?? 1);
    gridRgb.push(
      Number(((gridSums[c * 3] ?? 0) / cnt).toFixed(3)),
      Number(((gridSums[c * 3 + 1] ?? 0) / cnt).toFixed(3)),
      Number(((gridSums[c * 3 + 2] ?? 0) / cnt).toFixed(3)),
    );
  }

  const denom = Math.max(1, sampleCount);
  const meanBrightness = Number((lumaSum / denom).toFixed(3));
  const colorfulness = Number((chromaSum / denom).toFixed(3));
  const paperRatio = Number((paperCount / denom).toFixed(3));
  const edgeDensity = Number((edgeSum / denom).toFixed(3));
  const looksLikeDocument = paperRatio >= 0.42 && colorfulness <= 0.16;

  return {
    gridRgb,
    meanBrightness,
    colorfulness,
    edgeDensity,
    paperRatio,
    looksLikeDocument,
  };
}

