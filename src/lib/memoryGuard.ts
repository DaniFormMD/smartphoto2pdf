/**
 * Mobile RAM & High-Capacity Protection Utilities for PDF MST.
 *
 * Supports large multi-hundred photo batches and high-capacity PDFs up to 1 GB
 * by:
 * - Capping per-canvas pixel area below Safari iOS's 16.7 MP ceiling
 * - Keeping only tiny thumbnails in memory (editor previews created lazily)
 * - Deterministically revoking ObjectURLs and zeroing temporary canvases
 * - Streaming images into pdf-lib one by one so peak RAM stays minimal
 */

/** Hard single-canvas pixel ceiling safely under iOS Safari's ~16.7 MP limit */
export const IOS_SAFE_MAX_PIXELS = 15_500_000;
export const DEFAULT_MAX_LONG_EDGE = 2400;
export const HIGH_CAPACITY_MAX_LONG_EDGE = 4096;
export const THUMBNAIL_MAX_LONG_EDGE = 360;
export const EDITOR_PREVIEW_MAX_LONG_EDGE = 1280;
/** High-capacity target ceiling: 1 GB (1024 MB) */
export const MAX_PDF_CAPACITY_MB = 1024;
export const MAX_PDF_CAPACITY_BYTES = MAX_PDF_CAPACITY_MB * 1024 * 1024;

const activeObjectUrls = new Set<string>();

export interface SafeDimensions {
  width: number;
  height: number;
  scale: number;
  wasDownscaled: boolean;
}

/**
 * Compute RAM-safe target dimensions given raw image dimensions and a
 * configurable maximum long-edge threshold (up to 4096 px).
 */
export function computeSafeDimensions(
  srcWidth: number,
  srcHeight: number,
  maxLongEdge: number = DEFAULT_MAX_LONG_EDGE,
  maxTotalPixels: number = IOS_SAFE_MAX_PIXELS,
): SafeDimensions {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const clampedMaxEdge = Math.max(128, Math.min(HIGH_CAPACITY_MAX_LONG_EDGE, Math.round(maxLongEdge)));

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
 * OffscreenCanvas.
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
 * Yield briefly to the browser event loop during large batch processing so the
 * mobile UI stays responsive even when importing/exporting hundreds of photos.
 */
export function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Format byte sizes into human-readable B / KB / MB / GB labels (up to 1 GB+).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : mb >= 10 ? 1 : 2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
