import { Camera, FolderOpen, Scissors, Wrench } from 'lucide-react';

interface EmptyStateProps {
  onOpenCamera: () => void;
  onOpenGallery: () => void;
  onOpenSplitter: () => void;
  onOpenTools: () => void;
}

export function EmptyState({
  onOpenCamera,
  onOpenGallery,
  onOpenSplitter,
  onOpenTools,
}: EmptyStateProps) {
  return (
    <section className="surface-card rounded-lg overflow-hidden">
      <div
        className="p-5 sm:p-6 space-y-3 border-b"
        style={{ borderColor: 'var(--border-hairline)' }}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent)' }}
          >
            STUDIO PDF COMPLETO · 100% LOCALE
          </span>
          <span
            className="font-mono-index text-[10px] uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            FINO A 1 GB
          </span>
        </div>

        <h2 className="font-editorial text-[24px] sm:text-[27px] font-bold tracking-tight leading-[1.16]">
          Tutto il tuo lavoro PDF in un&apos;unica app, senza lasciare il telefono.
        </h2>

        <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
          Converti foto e documenti (<span className="font-mono-index text-[12px]">JPG · PNG · HEIC · WEBP · AVIF · BMP · GIF · SVG · DOCX · XLSX · CSV · MD · TXT · HTML · PDF</span>), descrivi a parole come vuoi il file, firma, unisci e taglia per capitoli.
        </p>

        <div className="pt-1.5 grid grid-cols-2 gap-2">
          <button
            id="btn-empty-camera"
            type="button"
            onClick={onOpenCamera}
            className="min-h-[48px] px-4 rounded-md font-semibold text-[14px] flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer"
            style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
          >
            <Camera className="w-[18px] h-[18px] shrink-0" />
            Scatta Foto
          </button>

          <button
            id="btn-empty-gallery"
            type="button"
            onClick={onOpenGallery}
            className="min-h-[48px] px-4 rounded-md font-semibold text-[14px] flex items-center justify-center gap-2 border active:translate-y-[1px] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              color: 'var(--text-primary)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <FolderOpen className="w-[18px] h-[18px] shrink-0" />
            Carica File / Foto
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            id="btn-empty-split-pdf"
            type="button"
            onClick={onOpenSplitter}
            className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold flex items-center justify-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'transparent',
              color: 'var(--accent)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <Scissors className="w-4 h-4 shrink-0" />
            Taglia PDF
          </button>

          <button
            id="btn-empty-tools"
            type="button"
            onClick={onOpenTools}
            className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold flex items-center justify-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'transparent',
              color: 'var(--text-primary)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <Wrench className="w-4 h-4 shrink-0" />
            Unisci · Firma · Note
          </button>
        </div>
      </div>

      <dl className="divide-y text-[13px]" style={{ borderColor: 'var(--border-hairline)' }}>
        <div
          className="px-5 py-2.5 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">01 · Comandi Scritti</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Descrivi formato, bordi, filtri, peso e ordine in italiano
          </dd>
        </div>
        <div
          className="px-5 py-2.5 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">02 · Convertitore 15+ Formati</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Word DOCX, Excel XLSX, CSV, Markdown, SVG, HEIC, AVIF, TXT
          </dd>
        </div>
        <div
          className="px-5 py-2.5 flex items-baseline justify-between gap-4"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <dt className="font-semibold shrink-0">03 · Studio PDF Completo</dt>
          <dd className="text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
            Unisci, taglia, firma a mano, copertina, OCR copiabile e ZIP
          </dd>
        </div>
      </dl>
    </section>
  );
}
