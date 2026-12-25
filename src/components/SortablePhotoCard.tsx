import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Crop, GripVertical, RotateCw, Trash2 } from 'lucide-react';
import { getEffectivePhotoDimensions } from '../lib/imagePipeline';
import type { PhotoItem, VisualFilter } from '../types';

const FILTER_LABELS: Record<VisualFilter, string> = {
  original: 'Originale',
  document: 'Nitido',
  bw: 'B&N',
  balanced: 'Bilanciata',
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
  onEdit: (photo: PhotoItem) => void;
  onRotate: (id: string) => void;
  onRemove: (id: string) => void;
}

export function SortablePhotoCard({
  photo,
  index,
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
    opacity: isDragging ? 0.88 : 1,
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className="surface-card rounded-2xl overflow-hidden flex flex-col select-none"
      data-testid={`photo-card-${index}`}
    >
      {/* Thumbnail Preview Tap Target -> Opens Crop & Filter Editor */}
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
            className="max-w-full max-h-full object-contain rounded-lg transition-transform duration-200"
            style={{
              transform: `rotate(${photo.rotation}deg)`,
              filter: FILTER_CSS[photo.filter],
            }}
          />
        </button>

        {/* Page index pill */}
        <span
          className="absolute top-2 left-2 px-2 py-0.5 rounded-lg text-[11px] font-bold tabular-nums"
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.78)',
            color: '#FFFFFF',
          }}
        >
          #{index + 1}
        </span>

        {/* Drag handle (touch-none ensures immediate drag on touchscreens without breaking page scroll) */}
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="absolute top-1.5 right-1.5 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
          style={{
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            color: '#FFFFFF',
          }}
          aria-label={`Trascina per riordinare foto ${index + 1}`}
          title="Trascina per riordinare"
        >
          <GripVertical className="w-5 h-5" />
        </button>

        {/* Bottom badges overlay */}
        <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between gap-1 pointer-events-none">
          <div className="flex items-center gap-1 flex-wrap">
            {photo.cropEnabled && (
              <span
                className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                style={{ backgroundColor: 'var(--accent)', color: '#FFFFFF' }}
              >
                Ritaglio
              </span>
            )}
            <span
              className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
              style={{ backgroundColor: 'rgba(15, 23, 42, 0.72)', color: '#FFFFFF' }}
            >
              {FILTER_LABELS[photo.filter]}
            </span>
          </div>
          <span
            className="px-1.5 py-0.5 rounded-md text-[10px] font-medium"
            style={{ backgroundColor: 'rgba(15, 23, 42, 0.62)', color: '#E2E8F0' }}
          >
            {isLandscape ? 'Oriz' : 'Vert'}
          </span>
        </div>
      </div>

      {/* Metadata strip */}
      <div className="px-2.5 pt-2 pb-1 flex items-center justify-between gap-1">
        <p className="text-[12px] font-medium truncate" title={photo.name}>
          {photo.name}
        </p>
        {photo.exifDate && (
          <span
            className="text-[10px] shrink-0 tabular-nums"
            style={{ color: 'var(--text-muted)' }}
          >
            {photo.exifDate.split(' ')[0]}
          </span>
        )}
      </div>

      {/* 44x44px minimum touch action bar */}
      <div
        className="grid grid-cols-3 border-t"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <button
          id={`btn-crop-photo-${index}`}
          type="button"
          onClick={() => onEdit(photo)}
          className="min-h-[44px] flex items-center justify-center gap-1 text-[12px] font-medium active:scale-[0.95] transition-transform cursor-pointer"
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
          className="min-h-[44px] flex items-center justify-center border-x active:scale-[0.95] transition-transform cursor-pointer"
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
          className="min-h-[44px] flex items-center justify-center active:scale-[0.95] transition-transform cursor-pointer"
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
