import { Camera, Eye, Images, Loader2, Share2, SlidersHorizontal } from 'lucide-react';
import type { ExportProgress } from '../types';

interface BottomActionBarProps {
  photoCount: number;
  isImporting: boolean;
  exportProgress: ExportProgress;
  onCameraFiles: (files: FileList | null) => void;
  onGalleryFiles: (files: FileList | null) => void;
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
      {/* Hidden native mobile file pickers */}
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
        {/* Progress bar when processing/exporting */}
        {isExporting && (
          <div className="px-1">
            <div className="flex items-center justify-between text-[12px] font-medium mb-1">
              <span className="truncate">{exportProgress.message}</span>
              <span className="tabular-nums shrink-0 ml-2">{exportProgress.percent}%</span>
            </div>
            <div
              className="h-1.5 w-full rounded-full overflow-hidden"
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

        {/* Primary Export CTA (visible when at least 1 photo is loaded) */}
        {photoCount > 0 && (
          <button
            id="btn-export-pdf"
            type="button"
            disabled={isExporting || isImporting}
            onClick={onExportPdf}
            className="w-full min-h-[50px] px-4 rounded-2xl font-bold text-[15px] flex items-center justify-center gap-2 active:scale-[0.98] transition-transform cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: 'var(--accent)',
              color: '#FFFFFF',
              boxShadow: '0 6px 18px rgba(29, 92, 229, 0.28)',
            }}
          >
            {isExporting ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                Creazione PDF...
              </>
            ) : (
              <>
                <Share2 className="w-5 h-5" />
                Condividi / Salva PDF
              </>
            )}
          </button>
        )}

        {/* One-handed Quick Acquisition & Drawer Controls (all >= 44x44px) */}
        <div className="grid grid-cols-4 gap-1.5">
          <button
            id="btn-dock-camera"
            type="button"
            disabled={isImporting || isExporting}
            onClick={() => cameraInputRef.current?.click()}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <Camera className="w-5 h-5" />
            Scatta
          </button>

          <button
            id="btn-dock-gallery"
            type="button"
            disabled={isImporting || isExporting}
            onClick={() => galleryInputRef.current?.click()}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <Images className="w-5 h-5" />
            Galleria
          </button>

          <button
            id="btn-dock-settings"
            type="button"
            disabled={isExporting}
            onClick={onOpenSettings}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <SlidersHorizontal className="w-5 h-5" />
            Opzioni
          </button>

          <button
            id="btn-dock-preview"
            type="button"
            disabled={photoCount === 0 || isExporting}
            onClick={onOpenPreview}
            className="min-h-[48px] rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold active:scale-95 transition-transform cursor-pointer disabled:opacity-40"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <Eye className="w-5 h-5" />
            Anteprima
          </button>
        </div>
      </div>
    </nav>
  );
}
