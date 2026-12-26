import { useState } from 'react';
import { BookOpen, Lock, X } from 'lucide-react';
import { getEffectivePhotoDimensions } from '../lib/imagePipeline';
import { formatBytes } from '../lib/memoryGuard';
import {
  chunkPages,
  computeGridLayout,
  computePageDimensionsPt,
  mmToPt,
  resolveTemplateText,
} from '../lib/pdfEngine';
import type { PdfConfig, PhotoItem, PhotosPerPage, VisualFilter } from '../types';

const FILTER_CSS: Record<VisualFilter, string> = {
  original: 'none',
  document: 'contrast(1.22) brightness(1.06)',
  bw: 'grayscale(1) contrast(1.48) brightness(1.08)',
  balanced: 'contrast(1.08) saturate(1.1) brightness(1.03)',
};

interface PreviewSheetProps {
  isOpen: boolean;
  photos: PhotoItem[];
  config: PdfConfig;
  estimatedSizeBytes: number;
  onClose: () => void;
}

export function PreviewSheet({
  isOpen,
  photos,
  config,
  estimatedSizeBytes,
  onClose,
}: PreviewSheetProps) {
  const [previewDate] = useState<Date>(() => new Date());

  if (!isOpen) return null;

  const effectivePerPage: PhotosPerPage = config.format === 'fit' ? 1 : config.photosPerPage;
  const pageGroups = chunkPages(photos, effectivePerPage);
  const totalPages = pageGroups.length;
  const now = previewDate;

  return (
    <div
      id="preview-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Anteprima live pagine PDF"
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/50"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[88dvh] rounded-t-xl flex flex-col overflow-hidden">
        <div className="px-4 pt-2.5 pb-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
          <div
            className="w-10 h-1 mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[19px] font-bold tracking-tight">
                Anteprima Impaginazione
              </h2>
              <div
                className="flex items-center gap-2 mt-0.5 font-mono-index text-[11px] flex-wrap"
                style={{ color: 'var(--text-secondary)' }}
              >
                <span>
                  {totalPages} {totalPages === 1 ? 'PAG' : 'PAG'}
                </span>
                <span>·</span>
                <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                  ~{formatBytes(estimatedSizeBytes)}
                </span>
                {config.maxSizeBudgetMb && (
                  <span
                    className="px-1.5 py-0.5 rounded-sm text-[10px] font-semibold"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    MAX {config.maxSizeBudgetMb >= 1024 ? '1 GB' : `${config.maxSizeBudgetMb} MB`}
                  </span>
                )}
                {config.ocr.enabled && (
                  <span
                    className="inline-flex items-center gap-0.5 font-semibold"
                    style={{ color: 'var(--success)' }}
                  >
                    <BookOpen className="w-3 h-3" />
                    OCR
                  </span>
                )}
                {config.encryption.enabled && config.encryption.userPassword && (
                  <span
                    className="inline-flex items-center gap-0.5 font-semibold"
                    style={{ color: 'var(--accent)' }}
                  >
                    <Lock className="w-3 h-3" />
                    PASS
                  </span>
                )}
              </div>
            </div>

            <button
              id="btn-preview-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi anteprima"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-5">
          {pageGroups.map((group, pIdx) => {
            const groupDims = group.map((photo) => getEffectivePhotoDimensions(photo));
            const pageDims = computePageDimensionsPt(
              config.format,
              config.orientation,
              groupDims,
              effectivePerPage,
              config.marginMm,
            );
            const { cols, rows } = computeGridLayout(effectivePerPage, pageDims.isLandscape);
            const marginPctX = (mmToPt(config.marginMm) / pageDims.width) * 100;
            const marginPctY = (mmToPt(config.marginMm) / pageDims.height) * 100;

            const headerText = config.headerText.trim()
              ? resolveTemplateText(config.headerText, pIdx + 1, totalPages, now)
              : '';
            const footerText = config.footerText.trim()
              ? resolveTemplateText(config.footerText, pIdx + 1, totalPages, now)
              : '';

            return (
              <div key={`preview-page-${pIdx}`} className="flex flex-col items-center gap-2">
                <div
                  className="w-full max-w-[360px] flex items-center justify-between font-mono-index text-[11px]"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span className="font-semibold">
                    Pagina {pIdx + 1} di {totalPages}
                  </span>
                  <span>
                    {Math.round(pageDims.width)}×{Math.round(pageDims.height)} pt ·{' '}
                    {pageDims.isLandscape ? 'Oriz.' : 'Vert.'}
                  </span>
                </div>

                <div
                  className="relative w-full max-w-[360px] rounded-sm overflow-hidden border"
                  style={{
                    aspectRatio: `${pageDims.width} / ${pageDims.height}`,
                    backgroundColor: config.backgroundColor,
                    borderColor: 'var(--border-strong)',
                    boxShadow: 'var(--shadow-folio)',
                  }}
                >
                  {headerText && (
                    <div
                      className="absolute inset-x-2 top-1.5 text-center text-[9px] truncate pointer-events-none"
                      style={{ color: '#6E685F' }}
                    >
                      {headerText}
                    </div>
                  )}

                  <div
                    className="absolute inset-0 grid gap-1.5"
                    style={{
                      paddingLeft: `${marginPctX}%`,
                      paddingRight: `${marginPctX}%`,
                      paddingTop: `${Math.max(marginPctY, headerText ? 5.5 : 0)}%`,
                      paddingBottom: `${Math.max(marginPctY, footerText ? 5.5 : 0)}%`,
                      gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
                      gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
                    }}
                  >
                    {group.map((photo) => {
                      const eff = getEffectivePhotoDimensions(photo);
                      const cellW = pageDims.width / cols;
                      const cellH = pageDims.height / rows;
                      const imgAspect = eff.width / Math.max(1, eff.height);
                      const cellAspect = cellW / Math.max(1, cellH);
                      const delta = Math.max(imgAspect / cellAspect, cellAspect / imgAspect);
                      const useCover =
                        config.imageFit === 'fill' ||
                        (config.imageFit === 'smart' && delta <= 1.28);

                      return (
                        <div
                          key={photo.id}
                          className="w-full h-full flex flex-col items-center justify-center overflow-hidden"
                        >
                          <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
                            <img
                              src={photo.thumbnailUrl}
                              alt={photo.name}
                              loading="lazy"
                              className={
                                useCover
                                  ? 'w-full h-full object-cover'
                                  : 'max-w-full max-h-full object-contain'
                              }
                              style={{
                                transform: `rotate(${photo.rotation}deg)`,
                                filter: FILTER_CSS[photo.filter],
                              }}
                            />
                          </div>
                          {config.showExifCaption && photo.exifDate && (
                            <span className="text-[8px] mt-0.5 truncate" style={{ color: '#6E685F' }}>
                              {photo.exifDate}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {config.watermark.enabled && config.watermark.text.trim() && (
                    <div
                      className="absolute inset-0 flex items-center justify-center pointer-events-none select-none overflow-hidden"
                      aria-hidden="true"
                    >
                      <span
                        className="font-bold tracking-widest uppercase text-[#6E685F] text-center whitespace-nowrap"
                        style={{
                          fontSize: 'clamp(16px, 5vw, 28px)',
                          opacity: config.watermark.opacity,
                          transform: `rotate(${config.watermark.rotation}deg)`,
                        }}
                      >
                        {config.watermark.text}
                      </span>
                    </div>
                  )}

                  {footerText && (
                    <div
                      className="absolute inset-x-2 bottom-1 text-center text-[9px] truncate pointer-events-none"
                      style={{ color: '#6E685F' }}
                    >
                      {footerText}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
