import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { ArrowUpDown, BookOpen, Loader2, Scissors, Undo2 } from 'lucide-react';
import type { ChapterSegment, PhotoItem } from '../types';
import { SortablePhotoCard } from './SortablePhotoCard';

interface PhotoGridProps {
  photos: PhotoItem[];
  chapters: ChapterSegment[];
  isAnalyzingOrder: boolean;
  analysisStatus: string;
  canUndoOrder: boolean;
  onReorder: (nextPhotos: PhotoItem[]) => void;
  onAutoOrder: (useOcr: boolean) => void;
  onUndoOrder: () => void;
  onOpenSplitter: () => void;
  onEdit: (photo: PhotoItem) => void;
  onRotate: (id: string) => void;
  onRemove: (id: string) => void;
}

export function PhotoGrid({
  photos,
  chapters,
  isAnalyzingOrder,
  analysisStatus,
  canUndoOrder,
  onReorder,
  onAutoOrder,
  onUndoOrder,
  onOpenSplitter,
  onEdit,
  onRotate,
  onRemove,
}: PhotoGridProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 120, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = photos.findIndex((p) => p.id === active.id);
    const newIndex = photos.findIndex((p) => p.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      onReorder(arrayMove(photos, oldIndex, newIndex));
    }
  };

  // Map 1-based start page -> chapter title so cards opening a chapter display a subtle editorial header
  const chapterStartMap = new Map<number, string>();
  if (chapters.length > 1) {
    for (const ch of chapters) {
      chapterStartMap.set(ch.startPage, ch.title);
    }
  }

  return (
    <section aria-label="Fogli acquisiti" className="space-y-3">
      {/* Studio Intelligence Bar: Smart Auto-Ordering + Split PDF */}
      <div
        className="surface-card rounded-2xl p-3 space-y-2.5"
        aria-label="Strumenti intelligenti di ordinamento e taglio"
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="text-[12px] font-semibold"
            style={{ color: 'var(--text-secondary)' }}
          >
            {photos.length} {photos.length === 1 ? 'foglio' : 'fogli'}
            {chapters.length > 1 ? ` · ${chapters.length} capitoli rilevati` : ''}
          </span>
          {canUndoOrder && (
            <button
              id="btn-undo-order"
              type="button"
              onClick={onUndoOrder}
              className="min-h-[32px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Undo2 className="w-3.5 h-3.5" />
              Ripristina
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2">
          <button
            id="btn-smart-order-fast"
            type="button"
            disabled={photos.length < 2 || isAnalyzingOrder}
            onClick={() => onAutoOrder(false)}
            className="min-h-[44px] px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-45"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
            title="Analizza date EXIF, numeri nei nomi file e contesto visivo"
          >
            {isAnalyzingOrder ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <ArrowUpDown className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
            <span className="truncate">Ordina Auto</span>
          </button>

          <button
            id="btn-smart-order-ocr"
            type="button"
            disabled={photos.length < 2 || isAnalyzingOrder}
            onClick={() => onAutoOrder(true)}
            className="min-h-[44px] px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-45"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-primary)',
            }}
            title="Legge i numeri di pagina e i titoli dei capitoli stampati nelle foto (OCR)"
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--accent)' }} />
            <span className="truncate">Leggi Pag.</span>
          </button>

          <button
            id="btn-grid-split-pdf"
            type="button"
            disabled={isAnalyzingOrder}
            onClick={onOpenSplitter}
            className="min-h-[44px] px-2.5 rounded-xl text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer disabled:opacity-45"
            style={{
              backgroundColor: 'var(--accent-soft)',
              borderColor: 'var(--accent)',
              color: 'var(--accent)',
            }}
          >
            <Scissors className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Taglia PDF</span>
          </button>
        </div>

        {isAnalyzingOrder && analysisStatus && (
          <p
            className="text-[11.5px] font-medium flex items-center gap-1.5 pt-0.5"
            style={{ color: 'var(--accent)' }}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="truncate">{analysisStatus}</span>
          </p>
        )}
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={photos.map((p) => p.id)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {photos.map((photo, idx) => (
              <SortablePhotoCard
                key={photo.id}
                photo={photo}
                index={idx}
                chapterLabel={chapterStartMap.get(idx + 1) ?? null}
                onEdit={onEdit}
                onRotate={onRotate}
                onRemove={onRemove}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </section>
  );
}
