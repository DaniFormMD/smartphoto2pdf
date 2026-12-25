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
import type { PhotoItem } from '../types';
import { SortablePhotoCard } from './SortablePhotoCard';

interface PhotoGridProps {
  photos: PhotoItem[];
  onReorder: (nextPhotos: PhotoItem[]) => void;
  onEdit: (photo: PhotoItem) => void;
  onRotate: (id: string) => void;
  onRemove: (id: string) => void;
}

export function PhotoGrid({ photos, onReorder, onEdit, onRotate, onRemove }: PhotoGridProps) {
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

  return (
    <section aria-label="Pagine acquisite">
      <div className="flex items-center justify-between mb-2">
        <span
          className="text-[12px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          Pagine ({photos.length})
        </span>
        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Trascina l&apos;icona per riordinare
        </span>
      </div>

      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={photos.map((p) => p.id)} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {photos.map((photo, idx) => (
              <SortablePhotoCard
                key={photo.id}
                photo={photo}
                index={idx}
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
