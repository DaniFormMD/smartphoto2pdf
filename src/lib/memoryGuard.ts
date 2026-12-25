/**
 * Mobile RAM protection utilities.
 *
 * Safari iOS enforces strict canvas memory ceilings (~16.7 MP total area on
 * older iPhones, aggressive jetsam termination when detached canvases or
 * ObjectURLs accumulate). Every temporary canvas and blob URL MUST pass
 * through these helpers so memory is reclaimed immediately.
 */

/** Hard pixel area ceiling to stay safely under iOS Safari's ~16.7 MP limit */
export const IOS_SAFE_MAX_PIXELS = 12_000_000;
export const DEFAULT_MAX_LONG_EDGE = 2400;
export const THUMBNAIL_MAX_LONG_EDGE = 420;
export const EDITOR_PREVIEW_MAX_LONG_EDGE = 1280;

const activeObjectUrls = new Set<string>();

export interface SafeDimensions {
  width: number;
  height: number;
  scale: number;
  wasDownscaled: boolean;
}

/**
 * Compute RAM-safe target dimensions given raw image dimensions and a
 * configurable maximum long-edge threshold.
 */
export function computeSafeDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongEdge: number = DEFAULT_MAX_LONG_EDGE,
  maxTotalPixels: number = IOS_SAFE_MAX_PIXELS,
): SafeDimensions {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const clampedMaxEdge = Math.max(128, Math.round(maxLongEdge));

  let scale = 1;
  const longEdge = Math.max(safeW, safeH);
  if (longEdge > clampedMaxEdge) {
    scale = Math.min(scale, clampedMaxEdge / longEdge);
  }

  const projectedPixels = safeW * scale * (safeH * scale);
  if (projectedPixels > maxTotalPixels) {
    scale *= Math.sqrt(maxTotalPixels / projectedPixels);
  }

  const width = Math.max(1, Math.round(safeW * scale));
  const height = Math.max(1, Math.round(safeH * scale));

  return {
    width,
    height,
    scale,
    wasDownscaled: width < safeW || height < safeH,
  };
}

/**
 * Create an ObjectURL and register it for deterministic cleanup.
 */
export function createTrackedObjectUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob);
  activeObjectUrls.add(url);
  return url;
}

/**
 * Revoke a tracked ObjectURL immediately. Safe to call multiple times or with
 * null/undefined/data URLs.
 */
export function revokeTrackedObjectUrl(url: string | null | undefined): void {
  if (!url || !url.startsWith('blob:')) return;
  if (activeObjectUrls.has(url)) {
    activeObjectUrls.delete(url);
  }
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Ignore revoke errors in detached or mocked environments
  }
}

/**
 * Revoke every active tracked ObjectURL (e.g. on full document reset or unmount).
 */
export function revokeAllTrackedObjectUrls(): void {
  for (const url of activeObjectUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }
  activeObjectUrls.clear();
}

export function getTrackedObjectUrlCount(): number {
  return activeObjectUrls.size;
}

/**
 * Immediately release GPU/RAM backing store of an HTMLCanvasElement or
 * OffscreenCanvas. Setting width & height to 0 forces WebKit/Safari iOS to
 * drop the backing bitmap synchronously instead of waiting for GC.
 */
export function releaseCanvas(
  canvas: HTMLCanvasElement | OffscreenCanvas | null | undefined,
): void {
  if (!canvas) return;
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore if canvas is already transferred/detached
  }
}

/**
 * Safely close an ImageBitmap if present.
 */
export function releaseImageBitmap(bitmap: ImageBitmap | null | undefined): void {
  if (!bitmap) return;
  try {
    bitmap.close();
  } catch {
    // Ignore already-closed bitmap
  }
}

/**
 * Format byte sizes into human-readable KB / MB labels.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}
