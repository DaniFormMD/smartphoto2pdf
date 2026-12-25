import { Camera, Images, Lock, ScanLine, SlidersHorizontal, Sparkles } from 'lucide-react';

interface EmptyStateProps {
  onOpenCamera: () => void;
  onOpenGallery: () => void;
}

export function EmptyState({ onOpenCamera, onOpenGallery }: EmptyStateProps) {
  return (
    <section className="surface-card rounded-3xl p-5 sm:p-6 flex flex-col gap-5">
      <div className="space-y-2">
        <div
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[12px] font-semibold"
          style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
        >
          <Lock className="w-3.5 h-3.5" />
          Elaborazione 100% locale sul telefono
        </div>
        <h2 className="text-[22px] font-bold tracking-tight leading-snug">
          Trasforma foto e documenti in PDF nitidi e leggeri
        </h2>
        <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Nessun upload su server, funziona anche offline. Supporta foto da fotocamera, JPG, PNG,
          WEBP e HEIC da iPhone.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          id="btn-empty-camera"
          type="button"
          onClick={onOpenCamera}
          className="min-h-[54px] px-4 py-3 rounded-2xl font-semibold text-[15px] flex items-center justify-center gap-2 active:scale-[0.97] transition-transform cursor-pointer"
          style={{ backgroundColor: 'var(--accent)', color: '#FFFFFF' }}
        >
          <Camera className="w-5 h-5 shrink-0" />
          Scatta Foto
        </button>

        <button
          id="btn-empty-gallery"
          type="button"
          onClick={onOpenGallery}
          className="min-h-[54px] px-4 py-3 rounded-2xl font-semibold text-[15px] flex items-center justify-center gap-2 active:scale-[0.97] transition-transform cursor-pointer"
          style={{
            backgroundColor: 'var(--bg-subtle)',
            color: 'var(--text-primary)',
          }}
        >
          <Images className="w-5 h-5 shrink-0" />
          Galleria
        </button>
      </div>

      <div
        className="pt-4 border-t grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex items-start gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <ScanLine className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold leading-tight">Auto-Crop & Prospettiva</p>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Rileva bordi + lente di precisione touch
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold leading-tight">OCR On-Demand</p>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              PDF ricercabile ITA/ENG scaricato solo se attivo
            </p>
          </div>
        </div>

        <div className="flex items-start gap-2.5">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <p className="font-semibold leading-tight">Budget Peso MB</p>
            <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Compressione adattiva 2 / 5 / 10 MB
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
