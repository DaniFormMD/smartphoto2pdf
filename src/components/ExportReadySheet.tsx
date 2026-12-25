import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileDown,
  FolderDown,
  Info,
  Lock,
  Share2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/memoryGuard';
import {
  isRunningInIframe,
  saveWithNativePicker,
  sharePreparedPdfFile,
  supportsNativeFileShare,
  supportsSaveFilePicker,
  triggerDataUrlDownload,
  type PreparedPdfUrls,
} from '../lib/shareExport';
import type { PdfGenerationResult } from '../types';

export interface ReadyExportState {
  result: PdfGenerationResult;
  prepared: PreparedPdfUrls;
  title: string;
}

interface ExportReadySheetProps {
  readyExport: ReadyExportState | null;
  onClose: () => void;
  onNotify: (kind: 'info' | 'success' | 'error', message: string) => void;
}

const MAX_DATA_URL_BYTES = 20 * 1024 * 1024;

export function ExportReadySheet({ readyExport, onClose, onNotify }: ExportReadySheetProps) {
  const [isSharing, setIsSharing] = useState(false);
  const canNativeShare = useMemo(() => supportsNativeFileShare(), []);
  const canSavePicker = useMemo(() => supportsSaveFilePicker(), []);
  const inIframe = useMemo(() => isRunningInIframe(), []);

  if (!readyExport) return null;

  const { result, prepared, title } = readyExport;
  const canUseDataUrlFallback = result.bytes.byteLength <= MAX_DATA_URL_BYTES;

  const handleDirectShare = () => {
    setIsSharing(true);
    void sharePreparedPdfFile(prepared.file, title)
      .then((res) => {
        if (res.method === 'web-share') {
          onNotify('success', 'PDF condiviso tramite menu nativo.');
        } else if (res.method === 'cancelled') {
          onNotify('info', 'Condivisione annullata.');
        } else {
          onNotify('info', 'Condivisione nativa non disponibile qui: usa "Scarica PDF".');
        }
      })
      .finally(() => setIsSharing(false));
  };

  const handleSavePicker = () => {
    void saveWithNativePicker(result.bytes, result.fileName).then((res) => {
      if (res.method === 'file-picker') {
        onNotify('success', `PDF salvato: ${result.fileName}`);
      } else if (res.method === 'fallback-ui') {
        onNotify('info', 'Usa il pulsante "Scarica PDF".');
      }
    });
  };

  const handleDataUrlFallback = () => {
    try {
      triggerDataUrlDownload(result.bytes, result.fileName);
      onNotify('success', `Avviato download alternativo: ${result.fileName}`);
    } catch {
      onNotify('error', 'Download alternativo non riuscito: usa "Apri PDF".');
    }
  };

  return (
    <div
      id="export-ready-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="PDF pronto per il salvataggio"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[90dvh] rounded-t-3xl flex flex-col overflow-hidden">
        {/* Header */}
        <div
          className="px-4 pt-2.5 pb-3 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-10 h-1 rounded-full mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="w-5 h-5 shrink-0"
                  style={{ color: 'var(--success)' }}
                />
                <h2 className="text-[17px] font-bold tracking-tight truncate">
                  PDF Pronto
                </h2>
              </div>
              <p
                className="text-[13px] font-medium mt-0.5 truncate"
                style={{ color: 'var(--text-secondary)' }}
                title={result.fileName}
              >
                {result.fileName}
              </p>
              <div className="flex items-center gap-1.5 mt-1.5 flex-wrap text-[11px] font-semibold">
                <span
                  className="px-2 py-0.5 rounded-md"
                  style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
                >
                  {result.pageCount} {result.pageCount === 1 ? 'pagina' : 'pagine'}
                </span>
                <span
                  className="px-2 py-0.5 rounded-md tabular-nums"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  {formatBytes(result.sizeBytes)}
                </span>
                {result.ocrApplied && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md"
                    style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                  >
                    <Sparkles className="w-3 h-3" />
                    OCR
                  </span>
                )}
                {result.encrypted && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <Lock className="w-3 h-3" />
                    Protetto
                  </span>
                )}
              </div>
            </div>

            <button
              id="btn-export-sheet-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center active:scale-95 cursor-pointer shrink-0"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi finestra PDF pronto"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-3.5">
          {inIframe && (
            <div
              id="iframe-download-notice"
              className="p-3 rounded-2xl text-[12px] flex items-start gap-2"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--text-primary)' }}
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
              <span>
                Sei nell&apos;anteprima incorporata (iframe): se il browser blocca i download
                all&apos;interno del riquadro, apri l&apos;app in una nuova scheda del browser o
                pubblicala su un URL HTTPS.
              </span>
            </div>
          )}

          {result.ocrWarning && (
            <div
              className="p-3 rounded-2xl text-[12px] flex items-start gap-2"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
              <span>{result.ocrWarning}</span>
            </div>
          )}

          {/* Direct User-Gesture Primary Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              id="btn-export-sheet-download"
              href={prepared.pdfUrl}
              download={result.fileName}
              onClick={() => onNotify('success', `Download avviato: ${result.fileName}`)}
              className="min-h-[50px] px-4 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform no-underline"
              style={{
                backgroundColor: 'var(--accent)',
                color: '#FFFFFF',
                boxShadow: '0 6px 18px rgba(29, 92, 229, 0.25)',
              }}
            >
              <Download className="w-5 h-5 shrink-0" />
              Scarica PDF
            </a>

            {canNativeShare ? (
              <button
                id="btn-export-sheet-share"
                type="button"
                disabled={isSharing}
                onClick={handleDirectShare}
                className="min-h-[50px] px-4 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Share2 className="w-5 h-5 shrink-0" />
                Condividi (App / File)
              </button>
            ) : (
              <a
                id="btn-export-sheet-open"
                href={prepared.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[50px] px-4 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform no-underline"
                style={{
                  backgroundColor: 'var(--bg-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <ExternalLink className="w-5 h-5 shrink-0" />
                Apri PDF in scheda
              </a>
            )}
          </div>

          {/* Compatibility Fallbacks */}
          <div className="flex items-center gap-2 flex-wrap">
            {canSavePicker && (
              <button
                id="btn-export-sheet-picker"
                type="button"
                onClick={handleSavePicker}
                className="min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer surface-subtle active:scale-95 transition-transform"
                style={{ color: 'var(--text-primary)' }}
              >
                <FolderDown className="w-4 h-4 shrink-0" />
                Salva con nome...
              </button>
            )}

            {canNativeShare && (
              <a
                id="btn-export-sheet-open"
                href={prepared.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 no-underline surface-subtle"
                style={{ color: 'var(--text-primary)' }}
              >
                <ExternalLink className="w-4 h-4 shrink-0" />
                Apri in nuova scheda
              </a>
            )}

            {canUseDataUrlFallback && (
              <button
                id="btn-export-sheet-dataurl"
                type="button"
                onClick={handleDataUrlFallback}
                className="min-h-[44px] px-3.5 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer surface-subtle active:scale-95 transition-transform"
                style={{ color: 'var(--text-primary)' }}
              >
                <FileDown className="w-4 h-4 shrink-0" />
                Download compatibilità
              </button>
            )}
          </div>

          {/* Embedded Native PDF Viewer */}
          {!result.encrypted ? (
            <div className="space-y-1.5">
              <p className="text-[12px] font-medium" style={{ color: 'var(--text-muted)' }}>
                Anteprima PDF generato:
              </p>
              <iframe
                title={`Anteprima ${result.fileName}`}
                src={prepared.pdfUrl}
                className="w-full h-[38dvh] min-h-[240px] rounded-2xl border bg-white"
                style={{ borderColor: 'var(--border-hairline)' }}
              />
            </div>
          ) : (
            <div
              className="p-4 rounded-2xl text-[13px] flex items-center gap-2.5 surface-subtle"
              style={{ color: 'var(--text-secondary)' }}
            >
              <Lock className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
              <span>
                Il PDF è cifrato con password: scaricalo o aprilo in una nuova scheda per inserire
                la password di apertura.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
