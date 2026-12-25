import { Camera, Eye, FolderOpen, Loader2, Scissors, Share2, SlidersHorizontal } from 'lucide-react';
import type { ExportProgress } from '../types';

interface BottomActionBarProps {
  photoCount: number;
  isImporting: boolean;
  exportProgress: ExportProgress;
  onCameraFiles: (files: FileList | null) => void;
  onGalleryFiles: (files: FileList | null) => void;
  onOpenSplitter: () => void;
  onOpenSettings: () => void;
  onOpenPreview: () => void;
  onExportPdf: () => void;
  cameraInputRef: React.RefObject<HTMLInputElement | null>;
  galleryInputRef: React.RefObject<HTMLInputElement | null>;
}

export function BottomActionBar({
  photoCount,
  isImporting,
  exportProgress,
  onCameraFiles,
  onGalleryFiles,
  onOpenSplitter,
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
        accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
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
              className="h-[3px] w-full overflow-hidden"
              style={{ backgroundColor: 'var(--bg-subtle)' }}
            >
              <div
                className="h-full transition-all duration-200"
                style={{
                  width: `${Math.max(6, exportProgress.percent)}%`,
                  backgroundColor: 'var(--accent)',
                }}
              />
            </div>
          </div>
        )}

        {photoCount > 0 && (
          <button
            id="btn-export-pdf"
            type="button"
            disabled={isExporting || isImporting}
            onClick={onExportPdf}
            className="w-full min-h-[48px] px-4 rounded-md font-bold text-[14px] tracking-wide flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-60"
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
        )}

        <div className="grid grid-cols-5 gap-1.5">
          <button
            id="btn-dock-camera"
            type="button"
            disabled={isImporting || isExporting}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[48px] rounded-md border flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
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
            className="min-h-[48px] rounded-md border flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <FolderOpen className="w-[18px] h-[18px]" />
            Galleria
          </button>

          <button
            id="btn-dock-split"
            type="button"
            disabled={isExporting}
            onClick={onOpenSplitter}
            className="min-h-[48px] rounded-md border flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--accent)',
            }}
          >
            <Scissors className="w-[18px] h-[18px]" />
            Taglia
          </button>

          <button
            id="btn-dock-settings"
            type="button"
            disabled={isExporting}
            onClick={onOpenSettings}
            className="min-h-[48px] rounded-md border flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <SlidersHorizontal className="w-[18px] h-[18px]" />
            Opzioni
          </button>

          <button
            id="btn-dock-preview"
            type="button"
            disabled={photoCount === 0 || isExporting}
            onClick={onOpenPreview}
            className="min-h-[48px] rounded-md border flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-40"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
          >
            <Eye className="w-[18px] h-[18px]" />
            Anteprima
          </button>
        </div>
      </div>
    </nav>
  );
}
