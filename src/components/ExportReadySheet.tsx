import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileDown,
  FolderDown,
  Info,
  Lock,
  Share2,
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
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[90dvh] rounded-t-xl flex flex-col overflow-hidden">
        <div
          className="px-4 pt-2.5 pb-3 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-10 h-1 mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <CheckCircle2
                  className="w-[18px] h-[18px] shrink-0"
                  style={{ color: 'var(--success)' }}
                />
                <h2 className="font-editorial text-[19px] font-bold tracking-tight truncate">
                  PDF Pronto
                </h2>
              </div>
              <p
                className="font-mono-index text-[12px] mt-0.5 truncate"
                style={{ color: 'var(--text-secondary)' }}
                title={result.fileName}
              >
                {result.fileName}
              </p>
              <div className="flex items-center gap-1.5 mt-1.5 flex-wrap font-mono-index text-[10px] font-semibold">
                <span
                  className="px-2 py-0.5 rounded-sm border"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                >
                  {result.pageCount} {result.pageCount === 1 ? 'PAGINA' : 'PAGINE'}
                </span>
                <span
                  className="px-2 py-0.5 rounded-sm"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  {formatBytes(result.sizeBytes)}
                </span>
                {result.ocrApplied && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm"
                    style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                  >
                    <BookOpen className="w-3 h-3" />
                    OCR
                  </span>
                )}
                {result.encrypted && (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-sm"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <Lock className="w-3 h-3" />
                    PROTETTO
                  </span>
                )}
              </div>
            </div>

            <button
              id="btn-export-sheet-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center cursor-pointer shrink-0"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi finestra PDF pronto"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-3.5">
          {inIframe && (
            <div
              id="iframe-download-notice"
              className="p-3 rounded-md border text-[12px] flex items-start gap-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-secondary)',
              }}
            >
              <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
              <span>
                Anteprima incorporata (iframe): se il contenitore blocca i download, apri PDF MST
                direttamente nel browser o su GitHub Pages.
              </span>
            </div>
          )}

          {result.ocrWarning && (
            <div
              className="p-3 rounded-md border text-[12px] flex items-start gap-2"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--accent)' }} />
              <span>{result.ocrWarning}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <a
              id="btn-export-sheet-download"
              href={prepared.pdfUrl}
              download={result.fileName}
              onClick={() => onNotify('success', `Download avviato: ${result.fileName}`)}
              className="min-h-[48px] px-4 rounded-md font-bold text-[14px] flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform no-underline"
              style={{
                backgroundColor: 'var(--accent)',
                color: '#FAF8F4',
              }}
            >
              <Download className="w-[18px] h-[18px] shrink-0" />
              Scarica PDF
            </a>

            {canNativeShare ? (
              <button
                id="btn-export-sheet-share"
                type="button"
                disabled={isSharing}
                onClick={handleDirectShare}
                className="min-h-[48px] px-4 rounded-md font-bold text-[14px] border flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <Share2 className="w-[18px] h-[18px] shrink-0" />
                Condividi (App / File)
              </button>
            ) : (
              <a
                id="btn-export-sheet-open"
                href={prepared.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[48px] px-4 rounded-md font-bold text-[14px] border flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform no-underline"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                  color: 'var(--text-primary)',
                }}
              >
                <ExternalLink className="w-[18px] h-[18px] shrink-0" />
                Apri PDF in scheda
              </a>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canSavePicker && (
              <button
                id="btn-export-sheet-picker"
                type="button"
                onClick={handleSavePicker}
                className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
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
                className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold border inline-flex items-center gap-1.5 no-underline"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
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
                className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              >
                <FileDown className="w-4 h-4 shrink-0" />
                Download compatibilità
              </button>
            )}
          </div>

          {!result.encrypted ? (
            <div className="space-y-1.5">
              <p className="font-mono-index text-[10px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Anteprima PDF generato
              </p>
              <iframe
                title={`Anteprima ${result.fileName}`}
                src={prepared.pdfUrl}
                className="w-full h-[36dvh] min-h-[220px] rounded-md border bg-white"
                style={{ borderColor: 'var(--border-strong)' }}
              />
            </div>
          ) : (
            <div
              className="p-3.5 rounded-md border text-[13px] flex items-center gap-2.5"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              <Lock className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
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
