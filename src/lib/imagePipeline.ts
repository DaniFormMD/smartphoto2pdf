import {
  FULL_FRAME_QUAD,
  type CropQuad,
  type DocumentDetectionResult,
  type PhotoItem,
  type PhotoVisualProfile,
  type SourceFileKind,
  type VisualFilter,
} from '../types';
import {
  applyVisualFilter,
  computeVisualProfile,
  detectDocumentQuad,
  hexToRgbTuple,
  isFullFrameQuad,
  rotateRgba,
  warpPerspective,
  type RgbaBuffer,
} from './documentDetector';
import { classifyUploadedFile, convertAnyFileToPageFiles } from './universalConverter';
import {
  computeSafeDimensions,
  createTrackedObjectUrl,
  DEFAULT_MAX_LONG_EDGE,
  EDITOR_PREVIEW_MAX_LONG_EDGE,
  releaseCanvas,
  releaseImageBitmap,
  revokeTrackedObjectUrl,
  THUMBNAIL_MAX_LONG_EDGE,
  yieldToMainThread,
} from './memoryGuard';
import type { WorkerRequest, WorkerResponse } from '../workers/imageProcessor.worker';

export interface ExifMetadata {
  dateFormatted: string | null;
  dateIso: string | null;
  timestampMs: number | null;
  orientation: number;
}

export interface RenderPhotoOptions {
  maxLongEdge: number;
  quality: number;
  backgroundColor: string;
  preferPng?: boolean;
  forceGrayscale?: boolean;
}

export interface RenderedPhotoBytes {
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
  width: number;
  height: number;
}

export interface PurePipelineOptions {
  maxLongEdge: number;
  rotation: 0 | 90 | 180 | 270;
  cropEnabled: boolean;
  cropQuad: CropQuad;
  filter: VisualFilter;
  backgroundColor?: string;
  forceGrayscale?: boolean;
}

const HEIC_BRANDS = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'heim', 'heis'];

/**
 * Detect whether a file/blob is HEIC/HEIF via MIME type, filename, or magic header.
 */
export async function isHeicFile(file: Blob, fileName = ''): Promise<boolean> {
  const mime = (file.type || '').toLowerCase();
  if (mime.includes('heic') || mime.includes('heif')) return true;

  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.heic') || lowerName.endsWith('.heif')) return true;

  try {
    const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    if (header.length >= 12) {
      const boxType = String.fromCharCode(header[4]!, header[5]!, header[6]!, header[7]!);
      if (boxType === 'ftyp') {
        const brand = String.fromCharCode(header[8]!, header[9]!, header[10]!, header[11]!);
        if (HEIC_BRANDS.includes(brand.toLowerCase())) return true;
      }
    }
  } catch {
    // Ignore header inspection failure
  }
  return false;
}

/**
 * Decode HEIC/HEIF on-device using lazy-loaded heic2any.
 */
export async function decodeHeicIfNeeded(file: Blob, fileName = ''): Promise<Blob> {
  if (!(await isHeicFile(file, fileName))) {
    return file;
  }
  const mod = await import('heic2any');
  const heic2any = mod.default;
  const converted = await heic2any({
    blob: file,
    toType: 'image/jpeg',
    quality: 0.92,
  });
  return Array.isArray(converted) ? converted[0]! : converted;
}

/**
 * Format a Date object cleanly as Italian dd/mm/yyyy HH:mm.
 */
export function formatExifDate(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min}`;
}

/**
 * Extract EXIF capture date, Unix timestamp, and orientation via lazy-loaded exifr.
 */
export async function readExifMetadata(file: Blob): Promise<ExifMetadata> {
  const fallbackModified =
    file instanceof File && Number.isFinite(file.lastModified) && file.lastModified > 0
      ? file.lastModified
      : null;

  try {
    const exifrMod = await import('exifr');
    const exifr = exifrMod.default;
    const parsed = (await exifr.parse(file, {
      pick: ['DateTimeOriginal', 'CreateDate', 'ModifyDate', 'Orientation'],
    })) as
      | {
          DateTimeOriginal?: Date | string;
          CreateDate?: Date | string;
          ModifyDate?: Date | string;
          Orientation?: number;
        }
      | undefined;

    const rawDate = parsed?.DateTimeOriginal ?? parsed?.CreateDate ?? parsed?.ModifyDate;
    let dateObj: Date | null = null;
    if (rawDate instanceof Date && !Number.isNaN(rawDate.getTime())) {
      dateObj = rawDate;
    } else if (typeof rawDate === 'string') {
      const candidate = new Date(rawDate.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3'));
      if (!Number.isNaN(candidate.getTime())) dateObj = candidate;
    }

    const orientation =
      typeof parsed?.Orientation === 'number' && parsed.Orientation >= 1 && parsed.Orientation <= 8
        ? parsed.Orientation
        : 1;

    return {
      dateFormatted: dateObj ? formatExifDate(dateObj) : null,
      dateIso: dateObj ? dateObj.toISOString() : null,
      timestampMs: dateObj ? dateObj.getTime() : fallbackModified,
      orientation,
    };
  } catch {
    return {
      dateFormatted: null,
      dateIso: null,
      timestampMs: fallbackModified,
      orientation: 1,
    };
  }
}

/**
 * Pure RGBA resizing via bilinear downscaling.
 */
export function resizeRgba(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxLongEdge: number,
): RgbaBuffer {
  const safe = computeSafeDimensions(srcW, srcH, maxLongEdge);
  if (!safe.wasDownscaled) {
    return { data: new Uint8ClampedArray(rgba), width: srcW, height: srcH };
  }

  const dstW = safe.width;
  const dstH = safe.height;
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const scaleX = srcW / dstW;
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = Math.max(0, sy - y0);

    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = Math.max(0, sx - x0);

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;
      const o = (y * dstW + x) * 4;

      out[o] = Math.round(rgba[i00]! * w00 + rgba[i10]! * w10 + rgba[i01]! * w01 + rgba[i11]! * w11);
      out[o + 1] = Math.round(
        rgba[i00 + 1]! * w00 + rgba[i10 + 1]! * w10 + rgba[i01 + 1]! * w01 + rgba[i11 + 1]! * w11,
      );
      out[o + 2] = Math.round(
        rgba[i00 + 2]! * w00 + rgba[i10 + 2]! * w10 + rgba[i01 + 2]! * w01 + rgba[i11 + 2]! * w11,
      );
      out[o + 3] = Math.round(
        rgba[i00 + 3]! * w00 + rgba[i10 + 3]! * w10 + rgba[i01 + 3]! * w01 + rgba[i11 + 3]! * w11,
      );
    }
  }

  return { data: out, width: dstW, height: dstH };
}

/**
 * Pure deterministic RGBA image processing pipeline.
 */
export function processRgbaPipeline(
  rgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  options: PurePipelineOptions,
): RgbaBuffer {
  let buf = resizeRgba(rgba, srcW, srcH, options.maxLongEdge);

  if (options.cropEnabled && !isFullFrameQuad(options.cropQuad)) {
    buf = warpPerspective(buf.data, buf.width, buf.height, options.cropQuad, options.maxLongEdge);
  }

  if (options.rotation !== 0) {
    buf = rotateRgba(buf.data, buf.width, buf.height, options.rotation);
  }

  const bgRgb = hexToRgbTuple(options.backgroundColor ?? '#FFFFFF');
  const filtered = applyVisualFilter(buf.data, buf.width, buf.height, options.filter, bgRgb);
  if (options.forceGrayscale) {
    for (let i = 0; i < filtered.length; i += 4) {
      const y = Math.round(0.299 * filtered[i]! + 0.587 * filtered[i + 1]! + 0.114 * filtered[i + 2]!);
      filtered[i] = y;
      filtered[i + 1] = y;
      filtered[i + 2] = y;
    }
  }
  return { data: filtered, width: buf.width, height: buf.height };
}

// ---------------------------------------------------------------------------
// Dedicated Web Worker client with automatic main-thread Canvas fallback
// ---------------------------------------------------------------------------

interface PendingCall {
  resolve: (res: WorkerResponse) => void;
  reject: (err: Error) => void;
}

class ImageWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private supported: boolean | null = null;

  private canUseWorker(): boolean {
    if (this.supported !== null) return this.supported;
    this.supported =
      typeof window !== 'undefined' &&
      typeof Worker !== 'undefined' &&
      typeof OffscreenCanvas !== 'undefined' &&
      typeof createImageBitmap !== 'undefined';
    return this.supported;
  }

  private ensureWorker(): Worker | null {
    if (!this.canUseWorker()) return null;
    if (this.worker) return this.worker;
    try {
      const w = new Worker(new URL('../workers/imageProcessor.worker.ts', import.meta.url), {
        type: 'module',
      });
      w.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        const call = this.pending.get(msg.id);
        if (!call) return;
        this.pending.delete(msg.id);
        if (msg.ok) {
          call.resolve(msg);
        } else {
          call.reject(new Error(msg.error));
        }
      };
      w.onmessageerror = () => {
        for (const [, call] of this.pending) {
          call.reject(new Error('Image Web Worker message serialization error'));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
        this.supported = false;
      };
      w.onerror = (err) => {
        const message = err.message || 'Image Web Worker error';
        for (const [, call] of this.pending) {
          call.reject(new Error(message));
        }
        this.pending.clear();
        this.worker?.terminate();
        this.worker = null;
        this.supported = false;
      };
      this.worker = w;
      return w;
    } catch {
      this.supported = false;
      return null;
    }
  }

  async send<T extends WorkerResponse>(
    payload:
      | Omit<Extract<WorkerRequest, { type: 'prepare-import' }>, 'id'>
      | Omit<Extract<WorkerRequest, { type: 'render-editor-preview' }>, 'id'>
      | Omit<Extract<WorkerRequest, { type: 'detect-document' }>, 'id'>
      | Omit<Extract<WorkerRequest, { type: 'render-processed' }>, 'id'>,
  ): Promise<T | null> {
    const worker = this.ensureWorker();
    if (!worker) return null;

    const id = this.nextId++;
    const req = { ...payload, id } as WorkerRequest;

    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('Image Web Worker timeout'));
        }
      }, 25_000);

      this.pending.set(id, {
        resolve: (res) => {
          window.clearTimeout(timer);
          resolve(res as T);
        },
        reject: (err) => {
          window.clearTimeout(timer);
          reject(err);
        },
      });
      worker.postMessage(req);
    });
  }

  dispose(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.pending.clear();
  }
}

const workerClient = new ImageWorkerClient();

export function disposeImageWorker(): void {
  workerClient.dispose();
}

// ---------------------------------------------------------------------------
// Main-thread fallback helpers
// ---------------------------------------------------------------------------

async function loadImageElement(blob: Blob): Promise<HTMLImageElement> {
  const url = createTrackedObjectUrl(blob);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Impossibile decodificare immagine'));
      img.src = url;
    });
  } finally {
    revokeTrackedObjectUrl(url);
  }
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality?: number,
): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Errore codifica canvas in Blob'));
      },
      mimeType,
      quality,
    );
  });
}

async function decodeBlobFallback(
  blob: Blob,
  maxLongEdge: number,
): Promise<{
  data: Uint8ClampedArray;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
}> {
  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');

  try {
    let srcW: number;
    let srcH: number;
    let source: CanvasImageSource;

    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      srcW = bitmap.width;
      srcH = bitmap.height;
      source = bitmap;
    } else {
      const img = await loadImageElement(blob);
      srcW = img.naturalWidth;
      srcH = img.naturalHeight;
      source = img;
    }

    const safe = computeSafeDimensions(srcW, srcH, maxLongEdge);
    canvas.width = safe.width;
    canvas.height = safe.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2D non disponibile');

    ctx.drawImage(source, 0, 0, safe.width, safe.height);
    const imgData = ctx.getImageData(0, 0, safe.width, safe.height);

    return {
      data: imgData.data,
      width: safe.width,
      height: safe.height,
      originalWidth: srcW,
      originalHeight: srcH,
    };
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(canvas);
  }
}

async function fallbackPrepareImport(
  blob: Blob,
  maxLongEdge: number,
): Promise<{
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  thumbnailBlob: Blob;
  detection: DocumentDetectionResult;
  visualProfile: PhotoVisualProfile;
}> {
  let bitmap: ImageBitmap | null = null;
  let source: CanvasImageSource;
  let srcW: number;
  let srcH: number;

  const thumbCanvas = document.createElement('canvas');
  const detectCanvas = document.createElement('canvas');

  try {
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      srcW = bitmap.width;
      srcH = bitmap.height;
      source = bitmap;
    } else {
      const img = await loadImageElement(blob);
      srcW = img.naturalWidth;
      srcH = img.naturalHeight;
      source = img;
    }

    const safeWorking = computeSafeDimensions(srcW, srcH, maxLongEdge);
    const thumbDims = computeSafeDimensions(srcW, srcH, THUMBNAIL_MAX_LONG_EDGE);
    const detectDims = computeSafeDimensions(srcW, srcH, 240);

    thumbCanvas.width = thumbDims.width;
    thumbCanvas.height = thumbDims.height;
    const tCtx = thumbCanvas.getContext('2d');
    if (!tCtx) throw new Error('Canvas 2D non disponibile');
    tCtx.fillStyle = '#FFFFFF';
    tCtx.fillRect(0, 0, thumbDims.width, thumbDims.height);
    tCtx.drawImage(source, 0, 0, thumbDims.width, thumbDims.height);
    const thumbnailBlob = await canvasToBlob(thumbCanvas, 'image/jpeg', 0.74);

    detectCanvas.width = detectDims.width;
    detectCanvas.height = detectDims.height;
    const dCtx = detectCanvas.getContext('2d', { willReadFrequently: true });
    if (!dCtx) throw new Error('Canvas 2D non disponibile');
    dCtx.fillStyle = '#FFFFFF';
    dCtx.fillRect(0, 0, detectDims.width, detectDims.height);
    dCtx.drawImage(source, 0, 0, detectDims.width, detectDims.height);
    const dData = dCtx.getImageData(0, 0, detectDims.width, detectDims.height);

    const detection = detectDocumentQuad(dData.data, detectDims.width, detectDims.height);
    const visualProfile = computeVisualProfile(dData.data, detectDims.width, detectDims.height);

    return {
      originalWidth: srcW,
      originalHeight: srcH,
      width: safeWorking.width,
      height: safeWorking.height,
      thumbnailBlob,
      detection,
      visualProfile,
    };
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(thumbCanvas);
    releaseCanvas(detectCanvas);
  }
}

// ---------------------------------------------------------------------------
// Public High-Level API
// ---------------------------------------------------------------------------

function generatePhotoId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `photo-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Full on-device photo import pipeline designed for high-volume mobile batches:
 * only creates a tiny thumbnail URL (~15 KB) at import time; editor previews
 * are generated lazily via `createEditorWorkingUrl` on demand.
 */
export async function importPhotoFile(
  file: File | Blob,
  options: {
    fileName?: string;
    maxLongEdge?: number;
    defaultFilter?: VisualFilter;
    autoEnableCrop?: boolean;
    sourceKind?: SourceFileKind;
    detectedChapterTitle?: string | null;
  } = {},
): Promise<PhotoItem> {
  const fileName = options.fileName ?? (file instanceof File ? file.name : 'foto.jpg');
  const maxLongEdge = options.maxLongEdge ?? DEFAULT_MAX_LONG_EDGE;

  const exif = await readExifMetadata(file);
  const decodedBlob = await decodeHeicIfNeeded(file, fileName);

  let prepared:
    | {
        originalWidth: number;
        originalHeight: number;
        width: number;
        height: number;
        thumbnailBlob: Blob;
        detection: DocumentDetectionResult;
        visualProfile: PhotoVisualProfile;
      }
    | undefined;

  try {
    const workerRes = await workerClient.send<
      Extract<WorkerResponse, { type: 'prepare-import' }>
    >({
      type: 'prepare-import',
      blob: decodedBlob,
      maxLongEdge,
      thumbnailMaxEdge: THUMBNAIL_MAX_LONG_EDGE,
    });
    if (workerRes && workerRes.ok) {
      prepared = workerRes;
    }
  } catch {
    // Fall back to main thread canvas below
  }

  if (!prepared) {
    prepared = await fallbackPrepareImport(decodedBlob, maxLongEdge);
  }

  const thumbnailUrl = createTrackedObjectUrl(prepared.thumbnailBlob);

  const isGeneratedDoc = Boolean(options.sourceKind && options.sourceKind !== 'photo');
  const hasDetectedDocument =
    !isGeneratedDoc && !prepared.detection.isFullFrame && prepared.detection.confidence >= 0.45;
  const shouldEnableCrop = Boolean(options.autoEnableCrop) && hasDetectedDocument;

  return {
    id: generatePhotoId(),
    name: fileName,
    blob: decodedBlob,
    mimeType: decodedBlob.type || 'image/jpeg',
    sourceKind: options.sourceKind ?? 'photo',
    originalWidth: prepared.originalWidth,
    originalHeight: prepared.originalHeight,
    width: prepared.width,
    height: prepared.height,
    sizeBytes: decodedBlob.size,
    thumbnailUrl,
    workingUrl: null,
    rotation: 0,
    cropEnabled: shouldEnableCrop,
    cropQuad: hasDetectedDocument ? prepared.detection.quad : { ...FULL_FRAME_QUAD },
    detectedQuad: hasDetectedDocument ? prepared.detection.quad : null,
    detectedConfidence: prepared.detection.confidence,
    filter: isGeneratedDoc ? 'original' : (options.defaultFilter ?? 'original'),
    exifDate: exif.dateFormatted,
    exifTimestampMs: exif.timestampMs,
    visualProfile: prepared.visualProfile,
    detectedPageNumber: null,
    detectedChapterTitle: options.detectedChapterTitle ?? null,
    ocrResult: null,
  };
}

/**
 * Chunked batch import queue for high-volume mixed sets:
 * supports images (JPG, PNG, WEBP, HEIC, AVIF, BMP, GIF, SVG) + Office/Text docs
 * (DOCX, XLSX, CSV, TSV, MD, HTML, TXT, JSON) and separates any `.pdf` files so
 * the UI can route them straight into the PDF Toolkit (Merge / Edit / Split).
 */
export async function importPhotoBatch(
  files: readonly File[],
  options: {
    maxLongEdge: number;
    defaultFilter: VisualFilter;
    autoEnableCrop: boolean;
    onProgress?: (done: number, total: number, currentName: string) => void;
    onChunkReady?: (items: PhotoItem[]) => void;
  },
): Promise<{ importedCount: number; failedCount: number; pdfFiles: File[] }> {
  const CHUNK_SIZE = 4;
  let importedCount = 0;
  let failedCount = 0;
  let completed = 0;
  const pdfFiles: File[] = [];

  for (let start = 0; start < files.length; start += CHUNK_SIZE) {
    const slice = files.slice(start, start + CHUNK_SIZE);
    const chunkItems: PhotoItem[] = [];

    for (const file of slice) {
      options.onProgress?.(completed + 1, files.length, file.name);
      if (classifyUploadedFile(file) === 'pdf') {
        pdfFiles.push(file);
        completed++;
        continue;
      }

      try {
        const convertedPages = await convertAnyFileToPageFiles(file);
        for (const pageEntry of convertedPages) {
          const item = await importPhotoFile(pageEntry.file, {
            fileName: pageEntry.file.name,
            maxLongEdge: options.maxLongEdge,
            defaultFilter: options.defaultFilter,
            autoEnableCrop: options.autoEnableCrop,
            sourceKind: pageEntry.sourceKind,
            detectedChapterTitle: pageEntry.detectedChapterTitle,
          });
          chunkItems.push(item);
          importedCount++;
        }
      } catch {
        failedCount++;
      }
      completed++;
    }

    if (chunkItems.length > 0) {
      options.onChunkReady?.(chunkItems);
    }

    await yieldToMainThread();
  }

  return { importedCount, failedCount, pdfFiles };
}

/**
 * Lazily generate a high-clarity preview ObjectURL ONLY when opening CropEditorModal.
 * Caller MUST revoke via `revokeTrackedObjectUrl` on editor close.
 */
export async function createEditorWorkingUrl(photo: PhotoItem): Promise<string> {
  try {
    const res = await workerClient.send<
      Extract<WorkerResponse, { type: 'render-editor-preview' }>
    >({
      type: 'render-editor-preview',
      blob: photo.blob,
      editorMaxEdge: EDITOR_PREVIEW_MAX_LONG_EDGE,
    });
    if (res && res.ok) {
      return createTrackedObjectUrl(res.workingBlob);
    }
  } catch {
    // Fallback below
  }

  let bitmap: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    let srcW: number;
    let srcH: number;
    let source: CanvasImageSource;
    if (typeof createImageBitmap === 'function') {
      bitmap = await createImageBitmap(photo.blob, { imageOrientation: 'from-image' });
      srcW = bitmap.width;
      srcH = bitmap.height;
      source = bitmap;
    } else {
      const img = await loadImageElement(photo.blob);
      srcW = img.naturalWidth;
      srcH = img.naturalHeight;
      source = img;
    }
    const dims = computeSafeDimensions(srcW, srcH, EDITOR_PREVIEW_MAX_LONG_EDGE);
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D non disponibile');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dims.width, dims.height);
    ctx.drawImage(source, 0, 0, dims.width, dims.height);
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.86);
    return createTrackedObjectUrl(blob);
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(canvas);
  }
}

/**
 * Re-run document corner detection on an existing photo.
 */
export async function redetectPhotoDocument(photo: PhotoItem): Promise<DocumentDetectionResult> {
  try {
    const res = await workerClient.send<Extract<WorkerResponse, { type: 'detect-document' }>>({
      type: 'detect-document',
      blob: photo.blob,
    });
    if (res && res.ok) return res.detection;
  } catch {
    // Fallback below
  }

  const decoded = await decodeBlobFallback(photo.blob, 260);
  return detectDocumentQuad(decoded.data, decoded.width, decoded.height);
}

/**
 * Render a PhotoItem (perspective crop + rotation + visual filter + compression)
 * into encoded JPEG/PNG bytes for PDF embedding or OCR.
 */
export async function renderPhotoForExport(
  photo: PhotoItem,
  options: RenderPhotoOptions,
): Promise<RenderedPhotoBytes> {
  try {
    const res = await workerClient.send<Extract<WorkerResponse, { type: 'render-processed' }>>({
      type: 'render-processed',
      blob: photo.blob,
      rotation: photo.rotation,
      cropEnabled: photo.cropEnabled,
      cropQuad: photo.cropQuad,
      filter: photo.filter,
      maxLongEdge: options.maxLongEdge,
      quality: options.quality,
      backgroundColor: options.backgroundColor,
      preferPng: options.preferPng,
      forceGrayscale: options.forceGrayscale,
    });
    if (res && res.ok) {
      return {
        bytes: res.bytes,
        format: res.format,
        width: res.width,
        height: res.height,
      };
    }
  } catch {
    // Fall back to main thread canvas below
  }

  const decoded = await decodeBlobFallback(photo.blob, options.maxLongEdge);
  const processed = processRgbaPipeline(decoded.data, decoded.width, decoded.height, {
    maxLongEdge: options.maxLongEdge,
    rotation: photo.rotation,
    cropEnabled: photo.cropEnabled,
    cropQuad: photo.cropQuad,
    filter: photo.filter,
    backgroundColor: options.backgroundColor,
    forceGrayscale: options.forceGrayscale,
  });

  const canvas = document.createElement('canvas');
  try {
    canvas.width = processed.width;
    canvas.height = processed.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D non disponibile');
    const copy = new Uint8ClampedArray(processed.data.length);
    copy.set(processed.data);
    ctx.putImageData(new ImageData(copy, processed.width, processed.height), 0, 0);
    const format: 'jpeg' | 'png' = options.preferPng ? 'png' : 'jpeg';
    const blob = await canvasToBlob(
      canvas,
      format === 'png' ? 'image/png' : 'image/jpeg',
      format === 'jpeg' ? options.quality : undefined,
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return {
      bytes,
      format,
      width: processed.width,
      height: processed.height,
    };
  } finally {
    releaseCanvas(canvas);
  }
}

/**
 * Release ObjectURLs held by a single PhotoItem immediately.
 */
export function disposePhotoItem(photo: PhotoItem): void {
  revokeTrackedObjectUrl(photo.thumbnailUrl);
  revokeTrackedObjectUrl(photo.workingUrl);
}

/**
 * Release ObjectURLs held by a list of PhotoItems.
 */
export function disposePhotoList(photos: readonly PhotoItem[]): void {
  for (const photo of photos) {
    disposePhotoItem(photo);
  }
}

/**
 * Effective displayed aspect dimensions of a photo taking rotation and crop into account.
 */
export function getEffectivePhotoDimensions(photo: PhotoItem): { width: number; height: number } {
  let w = photo.width;
  let h = photo.height;

  if (photo.cropEnabled && !isFullFrameQuad(photo.cropQuad)) {
    const tl = { x: photo.cropQuad.topLeft.x * w, y: photo.cropQuad.topLeft.y * h };
    const tr = { x: photo.cropQuad.topRight.x * w, y: photo.cropQuad.topRight.y * h };
    const br = { x: photo.cropQuad.bottomRight.x * w, y: photo.cropQuad.bottomRight.y * h };
    const bl = { x: photo.cropQuad.bottomLeft.x * w, y: photo.cropQuad.bottomLeft.y * h };
    w = Math.max(
      16,
      Math.round(
        Math.max(Math.hypot(tr.x - tl.x, tr.y - tl.y), Math.hypot(br.x - bl.x, br.y - bl.y)),
      ),
    );
    h = Math.max(
      16,
      Math.round(
        Math.max(Math.hypot(bl.x - tl.x, bl.y - tl.y), Math.hypot(br.x - tr.x, br.y - tr.y)),
      ),
    );
  }

  if (photo.rotation === 90 || photo.rotation === 270) {
    return { width: h, height: w };
  }
  return { width: w, height: h };
}
