import type {
  CropQuad,
  DocumentDetectionResult,
  PhotoVisualProfile,
  VisualFilter,
} from '../types';
import {
  applyVisualFilter,
  computeVisualProfile,
  detectDocumentQuad,
  hexToRgbTuple,
  isFullFrameQuad,
  rotateRgba,
  warpPerspective,
} from '../lib/documentDetector';
import {
  computeSafeDimensions,
  releaseCanvas,
  releaseImageBitmap,
} from '../lib/memoryGuard';

export type WorkerRequest =
  | {
      id: number;
      type: 'prepare-import';
      blob: Blob;
      maxLongEdge: number;
      thumbnailMaxEdge: number;
    }
  | {
      id: number;
      type: 'render-editor-preview';
      blob: Blob;
      editorMaxEdge: number;
    }
  | {
      id: number;
      type: 'detect-document';
      blob: Blob;
    }
  | {
      id: number;
      type: 'render-processed';
      blob: Blob;
      rotation: 0 | 90 | 180 | 270;
      cropEnabled: boolean;
      cropQuad: CropQuad;
      filter: VisualFilter;
      maxLongEdge: number;
      quality: number;
      backgroundColor: string;
      preferPng?: boolean;
      forceGrayscale?: boolean;
    };

export type WorkerResponse =
  | {
      id: number;
      ok: true;
      type: 'prepare-import';
      originalWidth: number;
      originalHeight: number;
      width: number;
      height: number;
      thumbnailBlob: Blob;
      detection: DocumentDetectionResult;
      visualProfile: PhotoVisualProfile;
    }
  | {
      id: number;
      ok: true;
      type: 'render-editor-preview';
      workingBlob: Blob;
    }
  | {
      id: number;
      ok: true;
      type: 'detect-document';
      detection: DocumentDetectionResult;
    }
  | {
      id: number;
      ok: true;
      type: 'render-processed';
      bytes: Uint8Array;
      format: 'jpeg' | 'png';
      width: number;
      height: number;
    }
  | {
      id: number;
      ok: false;
      error: string;
    };

async function decodeToOffscreenRgba(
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
  let canvas: OffscreenCanvas | null = null;

  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const safe = computeSafeDimensions(originalWidth, originalHeight, maxLongEdge);

    canvas = new OffscreenCanvas(safe.width, safe.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');

    ctx.drawImage(bitmap, 0, 0, safe.width, safe.height);
    const imgData = ctx.getImageData(0, 0, safe.width, safe.height);

    return {
      data: imgData.data,
      width: safe.width,
      height: safe.height,
      originalWidth,
      originalHeight,
    };
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(canvas);
  }
}

async function encodeBitmapScaledBlob(
  bitmap: ImageBitmap,
  maxLongEdge: number,
  mimeType: string,
  quality: number,
): Promise<Blob> {
  const safe = computeSafeDimensions(bitmap.width, bitmap.height, maxLongEdge);
  const canvas = new OffscreenCanvas(safe.width, safe.height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, safe.width, safe.height);
    ctx.drawImage(bitmap, 0, 0, safe.width, safe.height);
    return await canvas.convertToBlob({ type: mimeType, quality });
  } finally {
    releaseCanvas(canvas);
  }
}

async function encodeRgbaToBytes(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Promise<Uint8Array> {
  const canvas = new OffscreenCanvas(width, height);
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('OffscreenCanvas 2D context unavailable');
    const copy = new Uint8ClampedArray(rgba.length);
    copy.set(rgba);
    const imageData = new ImageData(copy, width, height);
    ctx.putImageData(imageData, 0, 0);
    const blob = await canvas.convertToBlob({
      type: format === 'png' ? 'image/png' : 'image/jpeg',
      quality: format === 'jpeg' ? quality : undefined,
    });
    const arrayBuffer = await blob.arrayBuffer();
    return new Uint8Array(arrayBuffer);
  } finally {
    releaseCanvas(canvas);
  }
}

async function handlePrepareImport(
  req: Extract<WorkerRequest, { type: 'prepare-import' }>,
): Promise<Extract<WorkerResponse, { type: 'prepare-import' }>> {
  let bitmap: ImageBitmap | null = null;
  let detectCanvas: OffscreenCanvas | null = null;

  try {
    bitmap = await createImageBitmap(req.blob, { imageOrientation: 'from-image' });
    const originalWidth = bitmap.width;
    const originalHeight = bitmap.height;
    const safeWorking = computeSafeDimensions(originalWidth, originalHeight, req.maxLongEdge);

    // Only build lightweight thumbnail at import time so hundreds of photos stay well within mobile RAM
    const thumbnailBlob = await encodeBitmapScaledBlob(
      bitmap,
      req.thumbnailMaxEdge,
      'image/jpeg',
      0.74,
    );

    // Run both document corner detection and visual context fingerprinting on one compact 240px surface
    const detectDims = computeSafeDimensions(originalWidth, originalHeight, 240);
    detectCanvas = new OffscreenCanvas(detectDims.width, detectDims.height);
    const dCtx = detectCanvas.getContext('2d', { willReadFrequently: true });
    if (!dCtx) throw new Error('OffscreenCanvas 2D context unavailable');
    dCtx.fillStyle = '#FFFFFF';
    dCtx.fillRect(0, 0, detectDims.width, detectDims.height);
    dCtx.drawImage(bitmap, 0, 0, detectDims.width, detectDims.height);
    const detectData = dCtx.getImageData(0, 0, detectDims.width, detectDims.height);

    const detection = detectDocumentQuad(detectData.data, detectDims.width, detectDims.height);
    const visualProfile = computeVisualProfile(
      detectData.data,
      detectDims.width,
      detectDims.height,
    );

    return {
      id: req.id,
      ok: true,
      type: 'prepare-import',
      originalWidth,
      originalHeight,
      width: safeWorking.width,
      height: safeWorking.height,
      thumbnailBlob,
      detection,
      visualProfile,
    };
  } finally {
    releaseImageBitmap(bitmap);
    releaseCanvas(detectCanvas);
  }
}

async function handleRenderEditorPreview(
  req: Extract<WorkerRequest, { type: 'render-editor-preview' }>,
): Promise<Extract<WorkerResponse, { type: 'render-editor-preview' }>> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(req.blob, { imageOrientation: 'from-image' });
    const workingBlob = await encodeBitmapScaledBlob(
      bitmap,
      req.editorMaxEdge,
      'image/jpeg',
      0.86,
    );
    return {
      id: req.id,
      ok: true,
      type: 'render-editor-preview',
      workingBlob,
    };
  } finally {
    releaseImageBitmap(bitmap);
  }
}

async function handleDetectDocument(
  req: Extract<WorkerRequest, { type: 'detect-document' }>,
): Promise<Extract<WorkerResponse, { type: 'detect-document' }>> {
  const decoded = await decodeToOffscreenRgba(req.blob, 260);
  const detection = detectDocumentQuad(decoded.data, decoded.width, decoded.height);
  return {
    id: req.id,
    ok: true,
    type: 'detect-document',
    detection,
  };
}

async function handleRenderProcessed(
  req: Extract<WorkerRequest, { type: 'render-processed' }>,
): Promise<Extract<WorkerResponse, { type: 'render-processed' }>> {
  const decoded = await decodeToOffscreenRgba(req.blob, req.maxLongEdge);
  let buf = { data: decoded.data, width: decoded.width, height: decoded.height };

  if (req.cropEnabled && !isFullFrameQuad(req.cropQuad)) {
    buf = warpPerspective(buf.data, buf.width, buf.height, req.cropQuad, req.maxLongEdge);
  }

  if (req.rotation !== 0) {
    buf = rotateRgba(buf.data, buf.width, buf.height, req.rotation);
  }

  const bgRgb = hexToRgbTuple(req.backgroundColor);
  const filtered = applyVisualFilter(buf.data, buf.width, buf.height, req.filter, bgRgb);
  if (req.forceGrayscale) {
    for (let i = 0; i < filtered.length; i += 4) {
      const y = Math.round(0.299 * filtered[i]! + 0.587 * filtered[i + 1]! + 0.114 * filtered[i + 2]!);
      filtered[i] = y;
      filtered[i + 1] = y;
      filtered[i + 2] = y;
    }
  }
  const format: 'jpeg' | 'png' = req.preferPng ? 'png' : 'jpeg';
  const bytes = await encodeRgbaToBytes(filtered, buf.width, buf.height, format, req.quality);

  return {
    id: req.id,
    ok: true,
    type: 'render-processed',
    bytes,
    format,
    width: buf.width,
    height: buf.height,
  };
}

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

workerScope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    if (req.type === 'prepare-import') {
      const res = await handlePrepareImport(req);
      workerScope.postMessage(res);
      return;
    }
    if (req.type === 'render-editor-preview') {
      const res = await handleRenderEditorPreview(req);
      workerScope.postMessage(res);
      return;
    }
    if (req.type === 'detect-document') {
      const res = await handleDetectDocument(req);
      workerScope.postMessage(res);
      return;
    }
    if (req.type === 'render-processed') {
      const res = await handleRenderProcessed(req);
      workerScope.postMessage(res, [res.bytes.buffer]);
      return;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const errRes: WorkerResponse = { id: req.id, ok: false, error: message };
    workerScope.postMessage(errRes);
  }
};
