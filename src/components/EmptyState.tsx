import { Camera, FolderOpen, Scissors } from 'lucide-react';

interface EmptyStateProps {
  onOpenCamera: () => void;
  onOpenGallery: () => void;
  onOpenSplitter: () => void;
}

export function EmptyState({ onOpenCamera, onOpenGallery, onOpenSplitter }: EmptyStateProps) {
  return (
    <section className="surface-card rounded-lg overflow-hidden">
      {/* Editorial masthead block */}
      <div className="p-5 sm:p-6 space-y-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
        <div className="flex items-center justify-between gap-2">
          <span
            className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent)' }}
          >
            ARCHIVIO LOCALE · ZERO SERVER
          </span>
          <span
            className="font-mono-index text-[10px] uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            FINO A 1 GB
          </span>
        </div>

        <h2 className="font-editorial text-[25px] sm:text-[28px] font-bold tracking-tight leading-[1.15]">
          Componi, ordina e taglia i tuoi PDF direttamente sul telefono.
        </h2>

        <p className="text-[14px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Elaborazione 100% locale e offline per lotti numerosi di foto (`JPG`, `PNG`, `WEBP`,
          `HEIC`), riordino automatico intelligente e taglio per capitoli o manuale.
        </p>

        <div className="pt-2 grid grid-cols-2 gap-2.5">
          <button
            id="btn-empty-camera"
            type="button"
            onClick={onOpenCamera}
            className="min-h-[50px] px-4 rounded-md font-semibold text-[14px] flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer"
            style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
          >
            <Camera className="w-[18px] h-[18px] shrink-0" />
            Scatta Foto
          </button>

          <button
            id="btn-empty-gallery"
            type="button"
            onClick={onOpenGallery}
            className="min-h-[50px] px-4 rounded-md font-semibold text-[14px] flex items-center justify-center gap-2 border active:translate-y-[1px] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              color: 'var(--text-primary)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <FolderOpen className="w-[18px] h-[18px] shrink-0" />
            Carica Foto
          </button>
        </div>

        <button
          id="btn-empty-split-pdf"
          type="button"
          onClick={onOpenSplitter}
          className="w-full min-h-[46px] px-4 rounded-md text-[13px] font-semibold flex items-center justify-center gap-2 border active:translate-y-[1px] transition-transform cursor-pointer"
          style={{
            backgroundColor: 'transparent',
            color: 'var(--accent)',
            borderColor: 'var(--border-hairline)',
          }}
        >
          <Scissors className="w-4 h-4 shrink-0" />
          Hai già un PDF? Taglialo per capitoli o manualmente
        </button>
      </div>

      {/* Restrained typographic index of capabilities (NO icon-stuffed bento boxes) */}
      <dl
        className="divide-y text-[13px]"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div
          className="px-5 py-3 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">01 · Riordino Intelligente</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Numeri pagina OCR, date EXIF, nomi file e contesto visivo
          </dd>
        </div>
        <div
          className="px-5 py-3 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">02 · Taglia PDF</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Capitoli automatici, forbici visive o intervalli liberi + ZIP
          </dd>
        </div>
        <div
          className="px-5 py-3 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">03 · Alta Portata 1 GB</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Streaming pagina per pagina e anteprime lazy salva-RAM
          </dd>
        </div>
      </dl>
    </section>
  );
}
