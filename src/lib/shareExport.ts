import { createTrackedObjectUrl, revokeTrackedObjectUrl } from './memoryGuard';

export interface ShareExportResult {
  method: 'web-share' | 'file-picker' | 'download' | 'cancelled' | 'fallback-ui';
  fileName: string;
}

export interface PreparedPdfUrls {
  /** Standard application/pdf ObjectURL for download, new-tab open, and viewing */
  pdfUrl: string;
  /** Prebuilt File object ready for synchronous navigator.share() on direct button tap */
  file: File;
}

interface SaveFilePickerWindow extends Window {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<{
    createWritable: () => Promise<{
      write: (data: Blob | Uint8Array) => Promise<void>;
      close: () => Promise<void>;
    }>;
  }>;
}

export function isRunningInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Check whether the current browser supports sharing File objects via Web Share API.
 */
export function supportsNativeFileShare(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File(['%PDF'], 'probe.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export function supportsSaveFilePicker(): boolean {
  if (typeof window === 'undefined') return false;
  if (isRunningInIframe()) return false;
  return typeof (window as SaveFilePickerWindow).showSaveFilePicker === 'function';
}

/**
 * Create tracked application/pdf ObjectURL and File handle for a generated PDF.
 * Caller must revoke via `revokePreparedPdfUrls` when closing/replacing the export.
 */
export function createPreparedPdfUrls(bytes: Uint8Array, fileName: string): PreparedPdfUrls {
  const safeCopy = new Uint8Array(bytes.byteLength);
  safeCopy.set(bytes);
  const pdfBlob = new Blob([safeCopy], { type: 'application/pdf' });

  return {
    pdfUrl: createTrackedObjectUrl(pdfBlob),
    file: new File([pdfBlob], fileName, { type: 'application/pdf' }),
  };
}

export function revokePreparedPdfUrls(prepared: PreparedPdfUrls | null | undefined): void {
  if (!prepared) return;
  revokeTrackedObjectUrl(prepared.pdfUrl);
}

/**
 * Convert PDF bytes to a Base64 Data URL for fallback download in webviews
 * that restrict `blob:` URLs.
 */
export function bytesToPdfDataUrl(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    let str = '';
    for (let j = 0; j < slice.length; j++) {
      str += String.fromCharCode(slice[j]!);
    }
    parts.push(str);
  }
  return `data:application/pdf;base64,${btoa(parts.join(''))}`;
}

/**
 * Save via native File System Access API (Chrome/Edge desktop top-level).
 */
export async function saveWithNativePicker(
  bytes: Uint8Array,
  fileName: string,
): Promise<ShareExportResult> {
  const picker = (window as SaveFilePickerWindow).showSaveFilePicker;
  if (typeof picker !== 'function') {
    return { method: 'fallback-ui', fileName };
  }

  try {
    const handle = await picker({
      suggestedName: fileName,
      types: [{ description: 'Documento PDF', accept: { 'application/pdf': ['.pdf'] } }],
    });
    const writable = await handle.createWritable();
    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    await writable.write(new Blob([safeCopy], { type: 'application/pdf' }));
    await writable.close();
    return { method: 'file-picker', fileName };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { method: 'cancelled', fileName };
    }
    return { method: 'fallback-ui', fileName };
  }
}

/**
 * Trigger classic browser file download with standard application/pdf Blob URL.
 */
export function triggerBlobDownload(
  bytes: Uint8Array,
  fileName: string,
  existingUrl?: string,
): void {
  let url = existingUrl;
  let shouldRevoke = false;

  if (!url) {
    const safeCopy = new Uint8Array(bytes.byteLength);
    safeCopy.set(bytes);
    const blob = new Blob([safeCopy], { type: 'application/pdf' });
    url = createTrackedObjectUrl(blob);
    shouldRevoke = true;
  }

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener noreferrer';
  link.style.position = 'fixed';
  link.style.left = '-9999px';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  if (shouldRevoke) {
    window.setTimeout(() => revokeTrackedObjectUrl(url), 60_000);
  }
}

/**
 * Trigger Data-URL fallback download for environments blocking `blob:` downloads.
 */
export function triggerDataUrlDownload(bytes: Uint8Array, fileName: string): void {
  const dataUrl = bytesToPdfDataUrl(bytes);
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  link.rel = 'noopener noreferrer';
  link.style.position = 'fixed';
  link.style.left = '-9999px';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

/**
 * Invoke native Web Share API synchronously inside a direct user tap handler
 * so iOS Safari and Android Chrome always retain transient user activation.
 */
export async function sharePreparedPdfFile(
  file: File,
  title: string,
): Promise<ShareExportResult> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
      if (canShareFiles) {
        await navigator.share({
          files: [file],
          title: title || file.name,
          text: 'Documento PDF generato offline con SmartPhoto2PDF',
        });
        return { method: 'web-share', fileName: file.name };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { method: 'cancelled', fileName: file.name };
      }
    }
  }

  return { method: 'fallback-ui', fileName: file.name };
}

/**
 * Attempt automatic share/download right after generation finishes.
 * Always pairs with ExportReadySheet so fresh-gesture direct download,
 * Save-As picker, new-tab open, Base64 fallback, and inline preview remain available.
 */
export async function shareOrDownloadPdf(
  bytes: Uint8Array,
  fileName: string,
  title: string,
  existingUrl?: string,
): Promise<ShareExportResult> {
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const safeCopy = new Uint8Array(bytes.byteLength);
      safeCopy.set(bytes);
      const pdfFile = new File([safeCopy], fileName, { type: 'application/pdf' });
      const canShareFiles =
        typeof navigator.canShare === 'function' ? navigator.canShare({ files: [pdfFile] }) : false;

      if (canShareFiles) {
        await navigator.share({
          files: [pdfFile],
          title: title || fileName,
          text: 'Documento PDF generato offline con SmartPhoto2PDF',
        });
        return { method: 'web-share', fileName };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { method: 'cancelled', fileName };
      }
      // Fall through to standard download
    }
  }

  triggerBlobDownload(bytes, fileName, existingUrl);
  return { method: 'download', fileName };
}
