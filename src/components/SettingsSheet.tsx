import { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Lock,
  Sliders,
  Sparkles,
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
  { hex: '#FAF9F6', label: 'Avorio' },
  { hex: '#F1F5F9', label: 'Grigio' },
  { hex: '#18181B', label: 'Scuro' },
];

const BUDGET_OPTIONS: ReadonlyArray<{ value: number | null; label: string }> = [
  { value: null, label: 'Libero' },
  { value: 2, label: '2 MB' },
  { value: 5, label: '5 MB' },
  { value: 10, label: '10 MB' },
];

const MAX_EDGE_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1400, label: '1400 px' },
  { value: 1800, label: '1800 px' },
  { value: 2400, label: '2400 px' },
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
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[86dvh] rounded-t-3xl flex flex-col overflow-hidden">
        {/* Sheet Drag Indicator & Header */}
        <div className="px-4 pt-2.5 pb-2 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
          <div
            className="w-10 h-1 rounded-full mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-hairline)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] font-bold tracking-tight">Personalizza PDF</h2>
            <button
              id="btn-settings-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center active:scale-95 cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi impostazioni"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 3 Accessible Tab Buttons */}
          <div className="grid grid-cols-3 gap-1.5 mt-2">
            {(
              [
                { id: 'layout', label: 'Pagina', icon: FileText },
                { id: 'quality', label: 'Qualità & OCR', icon: Sliders },
                { id: 'branding', label: 'Testo & Pass', icon: Type },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`btn-settings-tab-${item.id}`}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className="min-h-[44px] px-2 rounded-xl text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                    color: active ? '#FFFFFF' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Sheet Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-safe space-y-5">
          {tab === 'layout' && (
            <>
              {/* Page Format */}
              <div>
                <p className="text-[13px] font-semibold mb-2">Formato pagina</p>
                <div className="grid grid-cols-4 gap-2">
                  {FORMAT_OPTIONS.map((opt) => {
                    const active = config.format === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-format-${opt.id}`}
                        type="button"
                        onClick={() => update({ format: opt.id })}
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer active:scale-95 transition-transform"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: active ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Orientation */}
              <div>
                <p className="text-[13px] font-semibold mb-2">Orientamento pagina</p>
                <div className="grid grid-cols-3 gap-2">
                  {ORIENTATION_OPTIONS.map((opt) => {
                    const active = config.orientation === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-orientation-${opt.id}`}
                        type="button"
                        onClick={() => update({ orientation: opt.id })}
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer active:scale-95 transition-transform"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: active ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[12px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                  &quot;Auto&quot; adatta ogni pagina in verticale o orizzontale in base alla foto.
                </p>
              </div>

              {/* Photos Per Page Grid */}
              <div>
                <p className="text-[13px] font-semibold mb-2">Griglia foto per pagina</p>
                <div className="grid grid-cols-3 gap-2">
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
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer active:scale-95 transition-transform disabled:opacity-40"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: active ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Margins 0-30 mm */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="slider-margin-mm" className="text-[13px] font-semibold">
                    Margini pagina
                  </label>
                  <span className="text-[13px] font-bold tabular-nums">{config.marginMm} mm</span>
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

              {/* Background Color */}
              <div>
                <p className="text-[13px] font-semibold mb-2">Colore sfondo pagina</p>
                <div className="flex items-center gap-2 flex-wrap">
                  {BG_SWATCHES.map((swatch) => {
                    const active =
                      config.backgroundColor.toUpperCase() === swatch.hex.toUpperCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        onClick={() => update({ backgroundColor: swatch.hex })}
                        className="min-h-[44px] px-3 rounded-xl inline-flex items-center gap-2 text-[13px] font-medium cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          outline: active ? '2px solid var(--accent)' : 'none',
                        }}
                      >
                        <span
                          className="w-5 h-5 rounded-full border border-black/20"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        {swatch.label}
                      </button>
                    );
                  })}
                  <label className="min-h-[44px] px-3 rounded-xl surface-subtle inline-flex items-center gap-2 text-[13px] font-medium cursor-pointer">
                    <input
                      id="input-bg-color"
                      type="color"
                      value={config.backgroundColor}
                      onChange={(e) => update({ backgroundColor: e.target.value })}
                      className="w-6 h-6 rounded border-0 bg-transparent cursor-pointer"
                    />
                    Altro
                  </label>
                </div>
              </div>

              {/* EXIF Caption Toggle */}
              <label
                className="min-h-[48px] px-3.5 py-2.5 rounded-2xl surface-subtle flex items-center justify-between gap-3 cursor-pointer"
                htmlFor="toggle-exif-caption"
              >
                <div>
                  <p className="text-[14px] font-semibold">Mostra data scatto EXIF</p>
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    Stampa data e ora sotto ogni foto quando presente
                  </p>
                </div>
                <input
                  id="toggle-exif-caption"
                  type="checkbox"
                  checked={config.showExifCaption}
                  onChange={(e) => update({ showExifCaption: e.target.checked })}
                  className="w-5 h-5 accent-blue-600 cursor-pointer shrink-0"
                />
              </label>
            </>
          )}

          {tab === 'quality' && (
            <>
              {/* Apply Visual Profile to All Photos */}
              <div>
                <p className="text-[13px] font-semibold mb-2">
                  Applica profilo visivo a tutte le foto
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {GLOBAL_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      id={`btn-global-filter-${f.id}`}
                      type="button"
                      onClick={() => onApplyFilterToAll(f.id)}
                      className="min-h-[44px] px-2.5 rounded-xl text-[13px] font-semibold surface-subtle active:scale-95 transition-transform cursor-pointer"
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quality Slider */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label htmlFor="slider-quality" className="text-[13px] font-semibold">
                    Qualità compressione JPEG
                  </label>
                  <span className="text-[13px] font-bold tabular-nums">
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

              {/* Mobile RAM Max Long Edge */}
              <div>
                <p className="text-[13px] font-semibold mb-2">
                  Lato lungo massimo (Protezione RAM Mobile)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {MAX_EDGE_OPTIONS.map((opt) => {
                    const active = config.maxLongEdge === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => update({ maxLongEdge: opt.value })}
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer active:scale-95 transition-transform"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: active ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Smart File-Size Budget */}
              <div>
                <p className="text-[13px] font-semibold mb-2">
                  Limite peso massimo PDF (Budget adattivo)
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {BUDGET_OPTIONS.map((opt) => {
                    const active = config.maxSizeBudgetMb === opt.value;
                    return (
                      <button
                        key={String(opt.value)}
                        id={`btn-budget-${opt.value ?? 'none'}`}
                        type="button"
                        onClick={() => update({ maxSizeBudgetMb: opt.value })}
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer active:scale-95 transition-transform"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-subtle)',
                          color: active ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[12px] mt-1.5" style={{ color: 'var(--text-muted)' }}>
                  Ottimizza automaticamente qualità e risoluzione finché il PDF rientra nel limite.
                </p>
              </div>

              {/* On-Demand Local OCR */}
              <div className="p-3.5 rounded-2xl surface-subtle space-y-3">
                <label
                  htmlFor="toggle-ocr"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5">
                    <Sparkles
                      className="w-5 h-5 mt-0.5 shrink-0"
                      style={{ color: 'var(--accent)' }}
                    />
                    <div>
                      <p className="text-[14px] font-semibold">OCR Locale (PDF ricercabile)</p>
                      <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        Modelli linguistici scaricati e salvati in cache solo se attivato.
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
                    className="w-5 h-5 accent-blue-600 cursor-pointer shrink-0"
                  />
                </label>

                {config.ocr.enabled && (
                  <div className="space-y-2 pt-1">
                    <div className="grid grid-cols-3 gap-2">
                      {OCR_LANG_OPTIONS.map((opt) => {
                        const active = config.ocr.language === opt.id;
                        return (
                          <button
                            key={opt.id}
                            id={`btn-ocr-lang-${opt.id}`}
                            type="button"
                            onClick={() =>
                              update({ ocr: { ...config.ocr, language: opt.id } })
                            }
                            className="min-h-[44px] rounded-xl text-[13px] font-semibold cursor-pointer"
                            style={{
                              backgroundColor: active ? 'var(--accent)' : 'var(--bg-surface)',
                              color: active ? '#FFFFFF' : 'var(--text-primary)',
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
              {/* Metadata: Title & Author */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="input-pdf-title" className="block text-[13px] font-semibold mb-1.5">
                    Titolo PDF / Nome file
                  </label>
                  <input
                    id="input-pdf-title"
                    type="text"
                    value={config.metadata.title}
                    onChange={(e) =>
                      update({ metadata: { ...config.metadata, title: e.target.value } })
                    }
                    placeholder="Documento SmartPhoto2PDF"
                    className="w-full min-h-[44px] px-3 rounded-xl surface-subtle text-[14px]"
                  />
                </div>

                <div>
                  <label htmlFor="input-pdf-author" className="block text-[13px] font-semibold mb-1.5">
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
                    className="w-full min-h-[44px] px-3 rounded-xl surface-subtle text-[14px]"
                  />
                </div>
              </div>

              {/* Header Text */}
              <div>
                <label htmlFor="input-header-text" className="block text-[13px] font-semibold mb-1.5">
                  Intestazione pagina
                </label>
                <input
                  id="input-header-text"
                  type="text"
                  value={config.headerText}
                  onChange={(e) => update({ headerText: e.target.value })}
                  placeholder="Es. Ricevute spese · {data}"
                  className="w-full min-h-[44px] px-3 rounded-xl surface-subtle text-[14px]"
                />
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {(['{pagina}', '{totale}', '{data}'] as const).map((token) => (
                    <button
                      key={`h-${token}`}
                      type="button"
                      onClick={() => insertPlaceholder('headerText', token)}
                      className="min-h-[34px] px-2.5 rounded-lg text-[12px] font-mono font-semibold surface-subtle cursor-pointer"
                    >
                      + {token}
                    </button>
                  ))}
                </div>
              </div>

              {/* Footer Text */}
              <div>
                <label htmlFor="input-footer-text" className="block text-[13px] font-semibold mb-1.5">
                  Piè di pagina
                </label>
                <input
                  id="input-footer-text"
                  type="text"
                  value={config.footerText}
                  onChange={(e) => update({ footerText: e.target.value })}
                  placeholder="Pagina {pagina} di {totale}"
                  className="w-full min-h-[44px] px-3 rounded-xl surface-subtle text-[14px]"
                />
                <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                  {(['{pagina}', '{totale}', '{data}'] as const).map((token) => (
                    <button
                      key={`f-${token}`}
                      type="button"
                      onClick={() => insertPlaceholder('footerText', token)}
                      className="min-h-[34px] px-2.5 rounded-lg text-[12px] font-mono font-semibold surface-subtle cursor-pointer"
                    >
                      + {token}
                    </button>
                  ))}
                </div>
              </div>

              {/* Text Watermark */}
              <div className="p-3.5 rounded-2xl surface-subtle space-y-3">
                <label
                  htmlFor="toggle-watermark"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div>
                    <p className="text-[14px] font-semibold">Filigrana testuale</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      Testo diagonale semitrasparente su ogni pagina
                    </p>
                  </div>
                  <input
                    id="toggle-watermark"
                    type="checkbox"
                    checked={config.watermark.enabled}
                    onChange={(e) =>
                      update({
                        watermark: { ...config.watermark, enabled: e.target.checked },
                      })
                    }
                    className="w-5 h-5 accent-blue-600 cursor-pointer shrink-0"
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
                      className="w-full min-h-[44px] px-3 rounded-xl text-[14px]"
                      style={{ backgroundColor: 'var(--bg-surface)' }}
                    />
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <div className="flex justify-between text-[12px] font-medium">
                          <span>Opacità</span>
                          <span className="tabular-nums">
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
                          <span className="tabular-nums">{config.watermark.rotation}°</span>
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

              {/* Client-Side Verified PDF Password Encryption */}
              <div className="p-3.5 rounded-2xl surface-subtle space-y-3">
                <label
                  htmlFor="toggle-pdf-password"
                  className="min-h-[44px] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-2.5">
                    <Lock className="w-5 h-5 mt-0.5 shrink-0" style={{ color: 'var(--accent)' }} />
                    <div>
                      <p className="text-[14px] font-semibold">Protezione Password PDF</p>
                      <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        Cifratura locale RC4-128 on-device (nessun server)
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
                    className="w-5 h-5 accent-blue-600 cursor-pointer shrink-0"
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
                        className="flex-1 min-h-[44px] px-3 rounded-xl text-[14px]"
                        style={{ backgroundColor: 'var(--bg-surface)' }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer"
                        style={{ backgroundColor: 'var(--bg-surface)' }}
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
