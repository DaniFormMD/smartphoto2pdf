import { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Sliders,
  Type,
  X,
} from 'lucide-react';
import { isOcrLanguageCached } from '../lib/ocrEngine';
import { validatePdfPassword } from '../lib/pdfEncryption';
import type {
  OcrLanguage,
  OrientationMode,
  PageFormat,
  PdfConfig,
  PhotosPerPage,
  VisualFilter,
} from '../types';

type SettingsTab = 'layout' | 'quality' | 'branding';

interface SettingsSheetProps {
  isOpen: boolean;
  config: PdfConfig;
  onChangeConfig: (updater: (prev: PdfConfig) => PdfConfig) => void;
  onApplyFilterToAll: (filter: VisualFilter) => void;
  onClose: () => void;
}

const FORMAT_OPTIONS: ReadonlyArray<{ id: PageFormat; label: string }> = [
  { id: 'a4', label: 'A4' },
  { id: 'letter', label: 'Letter' },
  { id: 'a5', label: 'A5' },
  { id: 'fit', label: 'Adatta' },
];

const ORIENTATION_OPTIONS: ReadonlyArray<{ id: OrientationMode; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'portrait', label: 'Verticale' },
  { id: 'landscape', label: 'Orizzontale' },
];

const GRID_OPTIONS: ReadonlyArray<{ value: PhotosPerPage; label: string }> = [
  { value: 1, label: '1 foto' },
  { value: 2, label: '2 foto' },
  { value: 4, label: '4 foto' },
];

const BG_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#FFFFFF', label: 'Bianco' },
  { hex: '#FAF8F4', label: 'Avorio' },
  { hex: '#ECEAE4', label: 'Pietra' },
  { hex: '#181715', label: 'Carbone' },
];

const BUDGET_OPTIONS: ReadonlyArray<{ value: number | null; label: string }> = [
  { value: null, label: 'Libero (1 GB)' },
  { value: 2, label: '2 MB' },
  { value: 5, label: '5 MB' },
  { value: 10, label: '10 MB' },
  { value: 50, label: '50 MB' },
  { value: 250, label: '250 MB' },
  { value: 1024, label: '1 GB' },
];

const MAX_EDGE_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1400, label: '1400 px' },
  { value: 1800, label: '1800 px' },
  { value: 2400, label: '2400 px' },
  { value: 3200, label: '3200 px' },
  { value: 4096, label: '4096 px' },
];

const OCR_LANG_OPTIONS: ReadonlyArray<{ id: OcrLanguage; label: string }> = [
  { id: 'ita', label: 'Italiano' },
  { id: 'eng', label: 'English' },
  { id: 'ita+eng', label: 'ITA + ENG' },
];

const GLOBAL_FILTERS: ReadonlyArray<{ id: VisualFilter; label: string }> = [
  { id: 'original', label: 'Originale' },
  { id: 'document', label: 'Nitido' },
  { id: 'bw', label: 'B&N Stampa' },
  { id: 'balanced', label: 'Bilanciata' },
];

export function SettingsSheet({
  isOpen,
  config,
  onChangeConfig,
  onApplyFilterToAll,
  onClose,
}: SettingsSheetProps) {
  const [tab, setTab] = useState<SettingsTab>('layout');
  const [showPassword, setShowPassword] = useState(false);

  if (!isOpen) return null;

  const update = (patch: Partial<PdfConfig>) => {
    onChangeConfig((prev) => ({
      ...prev,
      ...patch,
      preset: 'custom',
    }));
  };

  const insertPlaceholder = (field: 'headerText' | 'footerText', token: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      preset: 'custom',
      [field]: prev[field] ? `${prev[field]} ${token}` : token,
    }));
  };

  const ocrCached = isOcrLanguageCached(config.ocr.language);
  const passwordValidation = config.encryption.enabled
    ? validatePdfPassword(config.encryption.userPassword)
    : { valid: true };

  return (
    <div
      id="settings-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Impostazioni PDF"
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/45"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[86dvh] rounded-t-xl flex flex-col overflow-hidden">
        <div className="px-4 pt-2.5 pb-2 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
          <div
            className="w-10 h-1 mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-editorial text-[19px] font-bold tracking-tight">
              Impostazioni Documento
            </h2>
            <button
              id="btn-settings-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi impostazioni"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="grid grid-cols-3 border rounded-md overflow-hidden mt-2"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            {(
              [
                { id: 'layout', label: 'Pagina', icon: FileText },
                { id: 'quality', label: 'Portata & OCR', icon: Sliders },
                { id: 'branding', label: 'Testo & Pass', icon: Type },
              ] as const
            ).map((item, idx) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`btn-settings-tab-${item.id}`}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className="min-h-[44px] px-2 text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                    color: active ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
                    borderLeft: idx > 0 ? '1px solid var(--border-hairline)' : 'none',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-safe space-y-5">
          {tab === 'layout' && (
            <>
              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Formato pagina
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {FORMAT_OPTIONS.map((opt) => {
                    const active = config.format === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-format-${opt.id}`}
                        type="button"
                        onClick={() => update({ format: opt.id })}
                        className="min-h-[44px] rounded-md text-[13px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Orientamento
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {ORIENTATION_OPTIONS.map((opt) => {
                    const active = config.orientation === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-orientation-${opt.id}`}
                        type="button"
                        onClick={() => update({ orientation: opt.id })}
                        className="min-h-[44px] rounded-md text-[13px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Griglia foto per pagina
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {GRID_OPTIONS.map((opt) => {
                    const disabled = config.format === 'fit' && opt.value !== 1;
                    const active =
                      (config.format === 'fit' ? 1 : config.photosPerPage) === opt.value;
                    return (
                      <button
                        key={opt.value}
                        id={`btn-grid-${opt.value}`}
                        type="button"
                        disabled={disabled}
                        onClick={() => update({ photosPerPage: opt.value })}
                        className="min-h-[44px] rounded-md text-[13px] font-semibold border cursor-pointer disabled:opacity-40"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Image Fit Mode — Anti-border control */}
              <div>
                <p
                  className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Adattamento immagine (Riduzione bordi)
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'smart', label: 'Anti-Bordi' },
                      { id: 'fill', label: 'Riempi 100%' },
                      { id: 'contain', label: 'Intera' },
                    ] as const
                  ).map((opt) => {
                    const active = config.imageFit === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-fit-${opt.id}`}
                        type="button"
                        onClick={() =>
                          update({
                            imageFit: opt.id,
                            ...(opt.id === 'fill' ? { marginMm: 0 } : {}),
                          })
                        }
                        className="min-h-[44px] px-2 rounded-md text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-canvas)',
                          color: active ? '#FAF8F4' : 'var(--text-primary)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
                  &quot;Anti-Bordi&quot; riempie la pagina eliminando le fasce bianche laterali senza
                  tagliare screenshot lunghi.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="slider-margin-mm" className="text-[13px] font-semibold">
                    Margini pagina
                  </label>
                  <div className="flex items-center gap-2">
                    {config.marginMm > 0 && (
                      <button
                        id="btn-margin-zero"
                        type="button"
                        onClick={() => update({ marginMm: 0 })}
                        className="px-2 py-0.5 rounded-sm font-mono-index text-[10px] font-semibold border cursor-pointer"
                        style={{ borderColor: 'var(--border-strong)' }}
                      >
                        0 mm
                      </button>
                    )}
                    <span className="font-mono-index text-[13px] font-bold">
                      {config.marginMm} mm
                    </span>
                  </div>
                </div>
                <input
                  id="slider-margin-mm"
                  type="range"
                  min={0}
                  max={30}
                  step={1}
                  value={config.marginMm}
                  onChange={(e) => update({ marginMm: Number(e.target.value) })}
                  className="touch-slider"
                />
              </div>

              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Carta / Sfondo pagina
                </p>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {BG_SWATCHES.map((swatch) => {
                    const active =
                      config.backgroundColor.toUpperCase() === swatch.hex.toUpperCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        onClick={() => update({ backgroundColor: swatch.hex })}
                        className="min-h-[44px] px-3 rounded-md inline-flex items-center gap-2 text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                        }}
                      >
                        <span
                          className="w-4 h-4 rounded-sm border border-black/25"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        {swatch.label}
                      </button>
                    );
                  })}
                  <label
                    className="min-h-[44px] px-3 rounded-md inline-flex items-center gap-2 text-[12px] font-semibold border cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    <input
                      id="input-bg-color"
                      type="color"
                      value={config.backgroundColor}
                      onChange={(e) => update({ backgroundColor: e.target.value })}
                      className="w-5 h-5 rounded-sm border-0 bg-transparent cursor-pointer"
                    />
                    Altro
                  </label>
                </div>
              </div>

              <label
                className="min-h-[48px] px-3.5 py-2.5 rounded-md border flex items-center justify-between gap-3 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
                htmlFor="toggle-exif-caption"
              >
                <div>
                  <p className="text-[13px] font-semibold">Didascalia data scatto EXIF</p>
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    Stampa data e ora sotto ogni foto quando presente
                  </p>
                </div>
                <input
                  id="toggle-exif-caption"
                  type="checkbox"
                  checked={config.showExifCaption}
                  onChange={(e) => update({ showExifCaption: e.target.checked })}
                  className="w-5 h-5 accent-[#9A3224] cursor-pointer shrink-0"
                />
              </label>
            </>
          )}

          {tab === 'quality' && (
            <>
              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Applica profilo stampa a tutte le foto
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {GLOBAL_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      id={`btn-global-filter-${f.id}`}
                      type="button"
                      onClick={() => onApplyFilterToAll(f.id)}
                      className="min-h-[44px] px-2.5 rounded-md text-[12px] font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="slider-quality" className="text-[13px] font-semibold">
                    Qualità compressione JPEG
                  </label>
                  <span className="font-mono-index text-[13px] font-bold">
                    {Math.round(config.quality * 100)}%
                  </span>
                </div>
                <input
                  id="slider-quality"
                  type="range"
                  min={35}
                  max={98}
                  step={1}
                  value={Math.round(config.quality * 100)}
                  onChange={(e) => update({ quality: Number(e.target.value) / 100 })}
                  className="touch-slider"
                />
              </div>

              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Risoluzione lato lungo (Alta portata fino a 4K)
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                  {MAX_EDGE_OPTIONS.map((opt) => {
                    const active = config.maxLongEdge === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => update({ maxLongEdge: opt.value })}
                        className="min-h-[44px] rounded-md font-mono-index text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] mb-2" style={{ color: 'var(--text-muted)' }}>
                  Budget Peso Massimo (Portata fino a 1 GB)
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5">
                  {BUDGET_OPTIONS.map((opt) => {
                    const active = config.maxSizeBudgetMb === opt.value;
                    return (
                      <button
                        key={String(opt.value)}
                        id={`btn-budget-${opt.value ?? 'none'}`}
                        type="button"
                        onClick={() => update({ maxSizeBudgetMb: opt.value })}
                        className="min-h-[44px] px-2 rounded-md text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-canvas)',
                          color: active ? '#FAF8F4' : 'var(--text-primary)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[12px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                  Streaming pagina per pagina salva-RAM: supporta lotti estesi e PDF fino a 1 GB.
                </p>
              </div>

              <div
                className="p-3.5 rounded-md border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <label
                  htmlFor="toggle-ocr"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5">
                    <BookOpen
                      className="w-4 h-4 mt-0.5 shrink-0"
                      style={{ color: 'var(--accent)' }}
                    />
                    <div>
                      <p className="text-[13px] font-semibold">OCR Locale (PDF ricercabile)</p>
                      <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        Scarica e mette in cache il modello lingua solo se abilitato.
                      </p>
                    </div>
                  </div>
                  <input
                    id="toggle-ocr"
                    type="checkbox"
                    checked={config.ocr.enabled}
                    onChange={(e) =>
                      update({
                        ocr: { ...config.ocr, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-[#9A3224] cursor-pointer shrink-0"
                  />
                </label>

                {config.ocr.enabled && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-3 gap-1.5">
                      {OCR_LANG_OPTIONS.map((opt) => {
                        const active = config.ocr.language === opt.id;
                        return (
                          <button
                            key={opt.id}
                            id={`btn-ocr-lang-${opt.id}`}
                            type="button"
                            onClick={() => update({ ocr: { ...config.ocr, language: opt.id } })}
                            className="min-h-[42px] rounded-md text-[12px] font-semibold border cursor-pointer"
                            style={{
                              backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-surface)',
                              color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                              borderColor: 'var(--border-hairline)',
                            }}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>

                    <p
                      className="text-[12px] flex items-center gap-1.5"
                      style={{ color: ocrCached ? 'var(--success)' : 'var(--text-secondary)' }}
                    >
                      {ocrCached && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                      {ocrCached
                        ? `Modello ${config.ocr.language} già in cache offline sul dispositivo.`
                        : `Al primo export verrà scaricato il modello ${config.ocr.language} in cache locale.`}
                    </p>
                  </div>
                )}
              </div>
            </>
          )}

          {tab === 'branding' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="input-pdf-title" className="block text-[12px] font-semibold mb-1">
                    Titolo PDF / Nome file
                  </label>
                  <input
                    id="input-pdf-title"
                    type="text"
                    value={config.metadata.title}
                    onChange={(e) =>
                      update({ metadata: { ...config.metadata, title: e.target.value } })
                    }
                    placeholder="Documento PDF MST"
                    className="w-full min-h-[44px] px-3 rounded-md border text-[14px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="input-pdf-author" className="block text-[12px] font-semibold mb-1">
                    Autore (Metadati)
                  </label>
                  <input
                    id="input-pdf-author"
                    type="text"
                    value={config.metadata.author}
                    onChange={(e) =>
                      update({ metadata: { ...config.metadata, author: e.target.value } })
                    }
                    placeholder="Nome Cognome"
                    className="w-full min-h-[44px] px-3 rounded-md border text-[14px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="input-header-text" className="block text-[12px] font-semibold mb-1">
                  Intestazione pagina
                </label>
                <input
                  id="input-header-text"
                  type="text"
                  value={config.headerText}
                  onChange={(e) => update({ headerText: e.target.value })}
                  placeholder="Es. Fascicolo · {data}"
                  className="w-full min-h-[44px] px-3 rounded-md border text-[14px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                />
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {(['{pagina}', '{totale}', '{data}'] as const).map((token) => (
                    <button
                      key={`h-${token}`}
                      type="button"
                      onClick={() => insertPlaceholder('headerText', token)}
                      className="min-h-[34px] px-2 rounded-sm font-mono-index text-[11px] font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      + {token}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="input-footer-text" className="block text-[12px] font-semibold mb-1">
                  Piè di pagina
                </label>
                <input
                  id="input-footer-text"
                  type="text"
                  value={config.footerText}
                  onChange={(e) => update({ footerText: e.target.value })}
                  placeholder="Pagina {pagina} di {totale}"
                  className="w-full min-h-[44px] px-3 rounded-md border text-[14px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                />
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {(['{pagina}', '{totale}', '{data}'] as const).map((token) => (
                    <button
                      key={`f-${token}`}
                      type="button"
                      onClick={() => insertPlaceholder('footerText', token)}
                      className="min-h-[34px] px-2 rounded-sm font-mono-index text-[11px] font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      + {token}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="p-3.5 rounded-md border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <label
                  htmlFor="toggle-watermark"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div>
                    <p className="text-[13px] font-semibold">Filigrana testuale</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      Testo diagonale semitrasparente su ogni pagina
                    </p>
                  </div>
                  <input
                    id="toggle-watermark"
                    type="checkbox"
                    checked={config.watermark.enabled}
                    onChange={(e) =>
                      update({ watermark: { ...config.watermark, enabled: e.target.checked } })
                    }
                    className="w-5 h-5 accent-[#9A3224] cursor-pointer shrink-0"
                  />
                </label>

                {config.watermark.enabled && (
                  <div className="space-y-3 pt-1">
                    <input
                      id="input-watermark-text"
                      type="text"
                      value={config.watermark.text}
                      onChange={(e) =>
                        update({ watermark: { ...config.watermark, text: e.target.value } })
                      }
                      placeholder="RISERVATO / BOZZA"
                      className="w-full min-h-[44px] px-3 rounded-md border text-[14px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex justify-between text-[12px] font-medium">
                          <span>Opacità</span>
                          <span className="font-mono-index">
                            {Math.round(config.watermark.opacity * 100)}%
                          </span>
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={70}
                          value={Math.round(config.watermark.opacity * 100)}
                          onChange={(e) =>
                            update({
                              watermark: {
                                ...config.watermark,
                                opacity: Number(e.target.value) / 100,
                              },
                            })
                          }
                          className="touch-slider"
                        />
                      </div>

                      <div>
                        <div className="flex justify-between text-[12px] font-medium">
                          <span>Rotazione</span>
                          <span className="font-mono-index">{config.watermark.rotation}°</span>
                        </div>
                        <input
                          type="range"
                          min={-80}
                          max={80}
                          value={config.watermark.rotation}
                          onChange={(e) =>
                            update({
                              watermark: {
                                ...config.watermark,
                                rotation: Number(e.target.value),
                              },
                            })
                          }
                          className="touch-slider"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div
                className="p-3.5 rounded-md border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <label
                  htmlFor="toggle-pdf-password"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5">
                    <Lock className="w-4 h-4 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <div>
                      <p className="text-[13px] font-semibold">Protezione Password PDF</p>
                      <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        Cifratura locale RC4-128 on-device
                      </p>
                    </div>
                  </div>
                  <input
                    id="toggle-pdf-password"
                    type="checkbox"
                    checked={config.encryption.enabled}
                    onChange={(e) =>
                      update({
                        encryption: { ...config.encryption, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-[#9A3224] cursor-pointer shrink-0"
                  />
                </label>

                {config.encryption.enabled && (
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2">
                      <input
                        id="input-pdf-password"
                        type={showPassword ? 'text' : 'password'}
                        value={config.encryption.userPassword}
                        onChange={(e) =>
                          update({
                            encryption: {
                              ...config.encryption,
                              userPassword: e.target.value,
                            },
                          })
                        }
                        placeholder="Inserisci password apertura PDF"
                        autoComplete="new-password"
                        className="flex-1 min-h-[44px] px-3 rounded-md border text-[14px]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="min-w-[44px] min-h-[44px] rounded-md border flex items-center justify-center cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                        }}
                        aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    {!passwordValidation.valid && (
                      <p className="text-[12px] font-medium" style={{ color: 'var(--danger)' }}>
                        {passwordValidation.reason}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
