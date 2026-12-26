import { Camera, FolderOpen, Gauge, Layers, PenTool, Scissors } from 'lucide-react';

interface EmptyStateProps {
  onOpenCamera: () => void;
  onOpenGallery: () => void;
  onOpenSplitter: () => void;
  onOpenCompressPdf: () => void;
  onOpenMergePdf: () => void;
  onOpenTools: () => void;
}

export function EmptyState({
  onOpenCamera,
  onOpenGallery,
  onOpenSplitter,
  onOpenCompressPdf,
  onOpenMergePdf,
  onOpenTools,
}: EmptyStateProps) {
  return (
    <section className="space-y-3">
      {/* Primary Hero Card */}
      <div className="surface-card rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="space-y-1.5">
          <h2 className="font-editorial text-[24px] sm:text-[26px] font-bold tracking-tight leading-[1.18]">
            Crea, modifica e comprimi i tuoi PDF dal telefono.
          </h2>
          <p className="text-[13.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Tutto resta sul dispositivo, senza account né server. Supporta foto, Word, Excel,
            PowerPoint (PPT/PPTX), CSV, Markdown, HTML, SVG e PDF fino a 1 GB.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            id="btn-empty-camera"
            type="button"
            onClick={onOpenCamera}
            className="min-h-[54px] px-4 rounded-xl font-semibold text-[14px] flex items-center justify-center gap-2 active:translate-y-[1px] transition-transform cursor-pointer"
            style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
          >
            <Camera className="w-[18px] h-[18px] shrink-0" />
            Scatta Foto
          </button>

          <button
            id="btn-empty-gallery"
            type="button"
            onClick={onOpenGallery}
            className="min-h-[54px] px-4 rounded-xl font-semibold text-[14px] flex items-center justify-center gap-2 border active:translate-y-[1px] transition-transform cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              color: 'var(--text-primary)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <FolderOpen className="w-[18px] h-[18px] shrink-0" />
            Carica File
          </button>
        </div>
      </div>

      {/* 4 Direct Studio Action Tiles */}
      <div className="grid grid-cols-2 gap-2.5">
        <button
          id="btn-empty-compress-pdf"
          type="button"
          onClick={onOpenCompressPdf}
          className="surface-card min-h-[68px] p-3.5 rounded-2xl text-left flex items-start gap-3 active:translate-y-[1px] transition-transform cursor-pointer"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <Gauge className="w-[18px] h-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block text-[13.5px] font-bold leading-tight">Comprimi PDF</span>
            <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
              Riduci peso e imposta MB manuali
            </span>
          </span>
        </button>

        <button
          id="btn-empty-merge-pdf"
          type="button"
          onClick={onOpenMergePdf}
          className="surface-card min-h-[68px] p-3.5 rounded-2xl text-left flex items-start gap-3 active:translate-y-[1px] transition-transform cursor-pointer"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <Layers className="w-[18px] h-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block text-[13.5px] font-bold leading-tight">Unisci PDF</span>
            <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
              Combina più documenti insieme
            </span>
          </span>
        </button>

        <button
          id="btn-empty-split-pdf"
          type="button"
          onClick={onOpenSplitter}
          className="surface-card min-h-[68px] p-3.5 rounded-2xl text-left flex items-start gap-3 active:translate-y-[1px] transition-transform cursor-pointer"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <Scissors className="w-[18px] h-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block text-[13.5px] font-bold leading-tight">Taglia PDF</span>
            <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
              Chat per capitoli, contesto o pagine
            </span>
          </span>
        </button>

        <button
          id="btn-empty-tools"
          type="button"
          onClick={onOpenTools}
          className="surface-card min-h-[68px] p-3.5 rounded-2xl text-left flex items-start gap-3 active:translate-y-[1px] transition-transform cursor-pointer"
        >
          <span
            className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
          >
            <PenTool className="w-[18px] h-[18px]" />
          </span>
          <span className="min-w-0">
            <span className="block text-[13.5px] font-bold leading-tight">Firma &amp; Note</span>
            <span className="block text-[11.5px] mt-0.5 leading-snug" style={{ color: 'var(--text-muted)' }}>
              Firma a mano, copertina, OCR
            </span>
          </span>
        </button>
      </div>
    </section>
  );
}
