import {
  Camera,
  Eye,
  FolderOpen,
  Loader2,
  Scissors,
  Share2,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react';
import { UNIVERSAL_ACCEPT_ATTR } from '../lib/universalConverter';
import type { ExportProgress } from '../types';

interface BottomActionBarProps {
  photoCount: number;
  isImporting: boolean;
  hasCustomBadge?: boolean;
  exportProgress: ExportProgress;
  onCameraFiles: (files: FileList | null) => void;
  onGalleryFiles: (files: FileList | null) => void;
  onOpenSplitter: () => void;
  onOpenTools: () => void;
  onOpenSettings: () => void;
  onOpenPreview: () => void;
  onExportPdf: () => void;
  cameraInputRef: React.RefObject<HTMLInputElement | null>;
  galleryInputRef: React.RefObject<HTMLInputElement | null>;
}

export function BottomActionBar({
  photoCount,
  isImporting,
  hasCustomBadge = false,
  exportProgress,
  onCameraFiles,
  onGalleryFiles,
  onOpenSplitter,
  onOpenTools,
  onOpenSettings,
  onOpenPreview,
  onExportPdf,
  cameraInputRef,
  galleryInputRef,
}: BottomActionBarProps) {
  const isExporting =
    exportProgress.stage !== 'idle' &&
    exportProgress.stage !== 'done' &&
    exportProgress.stage !== 'error';

  return (
    <nav
      aria-label="Barra azioni principale"
      className="fixed bottom-0 inset-x-0 z-30 surface-dock pb-safe pt-2.5 px-3"
    >
      <input
        ref={cameraInputRef}
        id="input-camera"
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        onChange={(e) => {
          onCameraFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={galleryInputRef}
        id="input-gallery"
        type="file"
        accept={UNIVERSAL_ACCEPT_ATTR}
        multiple
        className="sr-only"
        onChange={(e) => {
          onGalleryFiles(e.target.files);
          e.target.value = '';
        }}
      />

      <div className="max-w-2xl mx-auto space-y-2">
        {isExporting && (
          <div className="px-0.5">
            <div className="flex items-center justify-between font-mono-index text-[11px] mb-1">
              <span className="truncate">{exportProgress.message}</span>
              <span className="shrink-0 ml-2">{exportProgress.percent}%</span>
            </div>
            <div
              className="h-1 rounded-full w-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${Math.max(6, exportProgress.percent)}%`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>
          </div>
        )}

        {photoCount > 0 && (
          <div className="flex items-stretch gap-2">
            <button
              id="btn-dock-preview"
              type="button"
              disabled={isExporting}
              onClick={onOpenPreview}
              className="min-h-[48px] px-4 rounded-xl border font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-45 shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
              aria-label="Anteprima PDF"
            >
              <Eye className="w-4 h-4" />
              <span>Anteprima</span>
            </button>

            <button
              id="btn-export-pdf"
              type="button"
              disabled={isExporting || isImporting}
              onClick={onExportPdf}
              className="flex-1 min-h-[48px] px-4 rounded-xl font-bold text-[14px] tracking-wide flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: 'var(--accent)',
                color: '#FAF8F4',
              }}
            >
              {isExporting ? (
                <>
                  <Loader2 className="w-[18px] h-[18px] animate-spin" />
                  Composizione PDF...
                </>
              ) : (
                <>
                  <Share2 className="w-[18px] h-[18px]" />
                  Condividi / Salva PDF
                </>
              )}
            </button>
          </div>
        )}

        <div className="grid grid-cols-5 gap-1.5">
          <button
            id="btn-dock-camera"
            type="button"
            disabled={isImporting || isExporting}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[50px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <Camera className="w-[18px] h-[18px]" />
            Scatta
          </button>

          <button
            id="btn-dock-gallery"
            type="button"
            disabled={isImporting || isExporting}
            onClick={() => galleryInputRef.current?.click()}
            className="min-h-[50px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <FolderOpen className="w-[18px] h-[18px]" />
            File/Foto
          </button>

          <button
            id="btn-dock-split"
            type="button"
            disabled={isExporting}
            onClick={onOpenSplitter}
            className="min-h-[50px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <Scissors className="w-[18px] h-[18px]" />
            Taglia
          </button>

          <button
            id="btn-dock-tools"
            type="button"
            disabled={isExporting}
            onClick={onOpenTools}
            className="min-h-[50px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <Wrench className="w-[18px] h-[18px]" />
            Strumenti
          </button>

          <button
            id="btn-dock-settings"
            type="button"
            disabled={isExporting}
            onClick={onOpenSettings}
            className="relative min-h-[50px] rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            {hasCustomBadge && (
              <span
                className="absolute top-1.5 right-2.5 w-2 h-2 rounded-full"
                style={{ backgroundColor: 'var(--accent)' }}
                aria-hidden="true"
              />
            )}
            <SlidersHorizontal className="w-[18px] h-[18px]" />
            Opzioni
          </button>
        </div>
      </div>
    </nav>
  );
}
