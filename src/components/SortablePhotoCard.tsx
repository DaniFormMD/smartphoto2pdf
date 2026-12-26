import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Crop, GripVertical, RotateCw, Trash2 } from 'lucide-react';
import { getEffectivePhotoDimensions } from '../lib/imagePipeline';
import type { PhotoItem, VisualFilter } from '../types';

const FILTER_LABELS: Record<VisualFilter, string> = {
  original: 'ORIG',
  document: 'NITIDO',
  bw: 'B/N',
  balanced: 'BILANC',
};

const FILTER_CSS: Record<VisualFilter, string> = {
  original: 'none',
  document: 'contrast(1.22) brightness(1.06)',
  bw: 'grayscale(1) contrast(1.48) brightness(1.08)',
  balanced: 'contrast(1.08) saturate(1.1) brightness(1.03)',
};

interface SortablePhotoCardProps {
  photo: PhotoItem;
  index: number;
  chapterLabel?: string | null;
  onEdit: (photo: PhotoItem) => void;
  onRotate: (id: string) => void;
  onRemove: (id: string) => void;
}

export function SortablePhotoCard({
  photo,
  index,
  chapterLabel,
  onEdit,
  onRotate,
  onRemove,
}: SortablePhotoCardProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: photo.id,
  });

  const effDims = getEffectivePhotoDimensions(photo);
  const isLandscape = effDims.width > effDims.height * 1.04;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 40 : undefined,
    opacity: isDragging ? 0.85 : 1,
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className="surface-card rounded-2xl overflow-hidden flex flex-col select-none"
      data-testid={`photo-card-${index}`}
    >
      {/* Contact-sheet header strip with archival index number */}
      <div
        className="px-2 py-1 flex items-center justify-between gap-1 border-b"
        style={{
          borderColor: 'var(--border-hairline)',
          backgroundColor: 'var(--bg-canvas)',
        }}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-mono-index text-[11px] font-bold">
            {String(index + 1).padStart(2, '0')}
          </span>
          {photo.detectedPageNumber != null && (
            <span
              className="font-mono-index text-[9px] font-semibold px-1 py-0.5 rounded-sm"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              title={`Numero pagina letto: ${photo.detectedPageNumber}`}
            >
              P.{photo.detectedPageNumber}
            </span>
          )}
          <span
            className="font-mono-index text-[9px] uppercase tracking-wider truncate"
            style={{ color: 'var(--text-muted)' }}
          >
            {FILTER_LABELS[photo.filter]} · {isLandscape ? 'ORIZ' : 'VERT'}
          </span>
        </div>

        <button
          type="button"
          {...attributes}
          {...listeners}
          className="min-w-[36px] min-h-[36px] -my-1 -mr-1 flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
          style={{ color: 'var(--text-secondary)' }}
          aria-label={`Trascina per riordinare foto ${index + 1}`}
          title="Trascina per riordinare"
        >
          <GripVertical className="w-4 h-4" />
        </button>
      </div>

      {/* Chapter marker banner when this page opens a detected chapter */}
      {chapterLabel && (
        <div
          className="px-2 py-1 text-[10px] font-mono-index font-semibold truncate border-b"
          style={{
            backgroundColor: 'var(--accent-soft)',
            color: 'var(--accent)',
            borderColor: 'var(--border-hairline)',
          }}
          title={chapterLabel}
        >
          § {chapterLabel}
        </div>
      )}

      {/* Proof-sheet image preview */}
      <div className="relative aspect-[3/4] w-full overflow-hidden surface-subtle">
        <button
          id={`btn-edit-photo-${index}`}
          type="button"
          onClick={() => onEdit(photo)}
          className="w-full h-full flex items-center justify-center p-2 cursor-pointer focus-visible:outline-2"
          aria-label={`Modifica ritaglio e filtri foto ${index + 1}`}
        >
          <img
            src={photo.thumbnailUrl}
            alt={photo.name}
            draggable={false}
            loading="lazy"
            className="max-w-full max-h-full object-contain transition-transform duration-150"
            style={{
              transform: `rotate(${photo.rotation}deg)`,
              filter: FILTER_CSS[photo.filter],
            }}
          />
        </button>

        <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1 pointer-events-none">
          {photo.cropEnabled && (
            <span
              className="px-1.5 py-0.5 rounded-sm font-mono-index text-[9px] font-semibold uppercase tracking-wider"
              style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
            >
              Crop
            </span>
          )}
          {photo.sourceKind && photo.sourceKind !== 'photo' && (
            <span
              className="px-1.5 py-0.5 rounded-sm font-mono-index text-[9px] font-semibold uppercase tracking-wider"
              style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
            >
              {photo.sourceKind}
            </span>
          )}
        </div>
      </div>

      {/* Filename & EXIF date footer */}
      <div className="px-2 py-1.5 flex items-center justify-between gap-1">
        <p className="text-[11px] font-medium truncate" title={photo.name}>
          {photo.name}
        </p>
        {photo.exifDate && (
          <span
            className="font-mono-index text-[9px] shrink-0"
            style={{ color: 'var(--text-muted)' }}
          >
            {photo.exifDate.split(' ')[0]}
          </span>
        )}
      </div>

      {/* 44x44px matte mechanical action bar */}
      <div
        className="grid grid-cols-3 border-t"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <button
          id={`btn-crop-photo-${index}`}
          type="button"
          onClick={() => onEdit(photo)}
          className="min-h-[44px] flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
          style={{ color: 'var(--accent)' }}
          aria-label={`Ritaglia e migliora foto ${index + 1}`}
          title="Ritaglia / Filtri"
        >
          <Crop className="w-4 h-4" />
        </button>

        <button
          id={`btn-rotate-photo-${index}`}
          type="button"
          onClick={() => onRotate(photo.id)}
          className="min-h-[44px] flex items-center justify-center border-x active:translate-y-[1px] transition-transform cursor-pointer"
          style={{
            borderColor: 'var(--border-hairline)',
            color: 'var(--text-primary)',
          }}
          aria-label={`Ruota foto ${index + 1} di 90 gradi`}
          title="Ruota 90°"
        >
          <RotateCw className="w-4 h-4" />
        </button>

        <button
          id={`btn-remove-photo-${index}`}
          type="button"
          onClick={() => onRemove(photo.id)}
          className="min-h-[44px] flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
          style={{ color: 'var(--danger)' }}
          aria-label={`Elimina foto ${index + 1}`}
          title="Elimina"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </article>
  );
}
