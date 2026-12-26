import { useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Gauge,
  Lock,
  Minus,
  Plus,
  Sliders,
  Type,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/memoryGuard';
import { isOcrLanguageCached } from '../lib/ocrEngine';
import { validatePdfPassword } from '../lib/pdfEncryption';
import { COMPRESSOR_PROFILES, type CompressorProfileDefinition } from '../lib/presets';
import type {
  OcrLanguage,
  OrientationMode,
  PageFormat,
  PdfConfig,
  PhotosPerPage,
  VisualFilter,
} from '../types';

export type SettingsTab = 'layout' | 'quality' | 'ocr' | 'branding';

interface SettingsSheetProps {
  isOpen: boolean;
  activeTab: SettingsTab;
  onChangeTab: (tab: SettingsTab) => void;
  config: PdfConfig;
  photoCount: number;
  estimatedSizeBytes: number;
  baselineSizeBytes: number;
  onChangeConfig: (updater: (prev: PdfConfig) => PdfConfig) => void;
  onApplyFilterToAll: (filter: VisualFilter) => void;
  onClose: () => void;
}

const FORMAT_OPTIONS: ReadonlyArray<{ id: PageFormat; label: string; sub: string }> = [
  { id: 'a4', label: 'A4', sub: 'Standard' },
  { id: 'letter', label: 'Letter', sub: 'US' },
  { id: 'a5', label: 'A5', sub: 'Tascabile' },
  { id: 'fit', label: 'Adatta', sub: 'Alla foto' },
];

const ORIENTATION_OPTIONS: ReadonlyArray<{ id: OrientationMode; label: string }> = [
  { id: 'auto', label: 'Automatico' },
  { id: 'portrait', label: 'Verticale' },
  { id: 'landscape', label: 'Orizzontale' },
];

const GRID_OPTIONS: ReadonlyArray<{ value: PhotosPerPage; label: string }> = [
  { value: 1, label: '1 per pag.' },
  { value: 2, label: '2 per pag.' },
  { value: 4, label: '4 per pag.' },
];

const BG_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#FFFFFF', label: 'Bianco' },
  { hex: '#FAF8F4', label: 'Avorio' },
  { hex: '#ECEAE4', label: 'Pietra' },
  { hex: '#181715', label: 'Carbone' },
];

const QUICK_BUDGET_MB: ReadonlyArray<{ value: number; label: string }> = [
  { value: 1, label: '1 MB' },
  { value: 2, label: '2 MB' },
  { value: 5, label: '5 MB' },
  { value: 10, label: '10 MB' },
  { value: 25, label: '25 MB' },
  { value: 50, label: '50 MB' },
  { value: 250, label: '250 MB' },
];

const MAX_EDGE_OPTIONS: ReadonlyArray<{ value: number; label: string; hint: string }> = [
  { value: 1200, label: '1200 px', hint: 'Web' },
  { value: 1600, label: '1600 px', hint: 'Schermo' },
  { value: 2400, label: '2400 px', hint: 'Stampa' },
  { value: 3200, label: '3200 px', hint: 'HD' },
  { value: 4096, label: '4096 px', hint: '4K' },
];

const OCR_LANG_OPTIONS: ReadonlyArray<{ id: OcrLanguage; label: string }> = [
  { id: 'ita', label: 'Italiano' },
  { id: 'eng', label: 'English' },
  { id: 'ita+eng', label: 'ITA + ENG' },
];

const GLOBAL_FILTERS: ReadonlyArray<{ id: VisualFilter; label: string; desc: string }> = [
  { id: 'original', label: 'Originale', desc: 'Colori naturali' },
  { id: 'document', label: 'Documento Nitido', desc: 'Rimuove ombre' },
  { id: 'bw', label: 'B&N Stampa', desc: 'Alto contrasto' },
  { id: 'balanced', label: 'Foto Bilanciata', desc: 'Contrasto morbido' },
];

function SwitchControl({
  id,
  checked,
  onChange,
  label,
  description,
}: {
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
}) {
  return (
    <label
      htmlFor={id}
      className="min-h-[48px] flex items-center justify-between gap-3 cursor-pointer select-none"
    >
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold leading-snug">{label}</p>
        {description && (
          <p className="text-[12px] leading-snug mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {description}
          </p>
        )}
      </div>
      <span className="relative inline-flex items-center shrink-0">
        <input
          id={id}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="peer sr-only"
        />
        <span
          className="w-11 h-6 rounded-full transition-colors border"
          style={{
            backgroundColor: checked ? 'var(--accent)' : 'var(--bg-subtle)',
            borderColor: checked ? 'var(--accent)' : 'var(--border-strong)',
          }}
        />
        <span
          className="absolute left-0.5 top-0.5 w-5 h-5 rounded-full transition-transform shadow-sm"
          style={{
            backgroundColor: '#FAF8F4',
            transform: checked ? 'translateX(20px)' : 'translateX(0px)',
          }}
        />
      </span>
    </label>
  );
}

function qualityLabel(q: number): string {
  const pct = Math.round(q * 100);
  if (pct >= 90) return 'Massima (Stampa)';
  if (pct >= 78) return 'Bilanciata';
  if (pct >= 62) return 'Compatta (Email/Chat)';
  if (pct >= 45) return 'Leggera';
  return 'Peso minimo';
}

export function SettingsSheet({
  isOpen,
  activeTab,
  onChangeTab,
  config,
  photoCount,
  estimatedSizeBytes,
  baselineSizeBytes,
  onChangeConfig,
  onApplyFilterToAll,
  onClose,
}: SettingsSheetProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [lastCustomMb, setLastCustomMb] = useState<number>(5);
  const [budgetDraft, setBudgetDraft] = useState<string | null>(null);

  if (!isOpen) return null;

  const update = (patch: Partial<PdfConfig>) => {
    onChangeConfig((prev) => ({
      ...prev,
      ...patch,
      preset: 'custom',
    }));
  };

  const updateCompressor = (
    compPatch: Partial<PdfConfig['compressor']>,
    extraConfigPatch?: Partial<PdfConfig>,
  ) => {
    onChangeConfig((prev) => ({
      ...prev,
      ...extraConfigPatch,
      preset: 'custom',
      compressor: {
        ...prev.compressor,
        ...compPatch,
      },
    }));
  };

  const applyCompressorProfile = (prof: CompressorProfileDefinition) => {
    onChangeConfig((prev) => ({
      ...prev,
      preset: 'custom',
      quality: prof.quality,
      maxLongEdge: prof.maxLongEdge,
      compressor: {
        profile: prof.id,
        imageScalePercent: prof.imageScalePercent,
        convertToGrayscale: prof.convertToGrayscale,
        stripMetadata: prof.stripMetadata,
        compressObjectStreams: prof.compressObjectStreams,
      },
    }));
  };

  const setManualBudgetMb = (mb: number | null) => {
    if (mb === null) {
      update({ maxSizeBudgetMb: null });
      setBudgetDraft(null);
      return;
    }
    const clamped = Math.min(1024, Math.max(0.3, Math.round(mb * 10) / 10));
    setLastCustomMb(clamped);
    update({ maxSizeBudgetMb: clamped });
    setBudgetDraft(null);
  };

  const handleToggleBudgetLimit = (enabled: boolean) => {
    if (enabled) {
      setManualBudgetMb(lastCustomMb || 5);
    } else {
      setManualBudgetMb(null);
    }
  };

  const handleStepBudget = (delta: number) => {
    const base = config.maxSizeBudgetMb ?? lastCustomMb ?? 5;
    const step = base >= 50 ? delta * 10 : base >= 10 ? delta * 5 : delta;
    setManualBudgetMb(Math.max(0.5, base + step));
  };

  const insertPlaceholder = (field: 'headerText' | 'footerText', token: string) => {
    onChangeConfig((prev) => ({
      ...prev,
      preset: 'custom',
      [field]: prev[field] ? `${prev[field]} ${token}` : token,
    }));
  };

  const limitActive = config.maxSizeBudgetMb !== null && config.maxSizeBudgetMb > 0;
  const displayedBudgetInput =
    budgetDraft !== null
      ? budgetDraft
      : String(config.maxSizeBudgetMb ?? lastCustomMb);

  const ocrCached = isOcrLanguageCached(config.ocr.language);
  const passwordValidation = config.encryption.enabled
    ? validatePdfPassword(config.encryption.userPassword)
    : { valid: true };

  const savingsPct =
    photoCount > 0 && baselineSizeBytes > 0 && estimatedSizeBytes < baselineSizeBytes
      ? Math.round(((baselineSizeBytes - estimatedSizeBytes) / baselineSizeBytes) * 100)
      : 0;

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
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[88dvh] rounded-t-2xl flex flex-col overflow-hidden">
        {/* Sheet Header */}
        <div
          className="px-4 pt-3 pb-3 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-10 h-1 rounded-full mx-auto mb-3"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[20px] font-bold tracking-tight leading-tight">
                Impostazioni PDF
              </h2>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Personalizza impaginazione, compressore, OCR e sicurezza
              </p>
            </div>
            <button
              id="btn-settings-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                color: 'var(--text-primary)',
              }}
              aria-label="Chiudi impostazioni"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* 4 Intuitive Pill Tabs */}
          <div
            className="grid grid-cols-4 gap-1 p-1 rounded-xl mt-3 border"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {(
              [
                { id: 'layout', label: 'Pagina', icon: FileText },
                { id: 'quality', label: 'Compressore', icon: Gauge },
                { id: 'ocr', label: 'Filtri & OCR', icon: Sliders },
                { id: 'branding', label: 'Testo & Pass', icon: Type },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`btn-settings-tab-${item.id}`}
                  type="button"
                  onClick={() => onChangeTab(item.id)}
                  className="min-h-[42px] px-1.5 rounded-lg text-[11.5px] font-semibold inline-flex flex-col sm:flex-row items-center justify-center gap-1 transition-colors cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--ink-btn)' : 'transparent',
                    color: active ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-safe space-y-5">
          {/* TAB 1: PAGINA */}
          {activeTab === 'layout' && (
            <>
              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Formato foglio
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {FORMAT_OPTIONS.map((opt) => {
                    const active = config.format === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-format-${opt.id}`}
                        type="button"
                        onClick={() => update({ format: opt.id })}
                        className="min-h-[54px] px-2 py-2 rounded-xl text-center border transition-colors cursor-pointer flex flex-col items-center justify-center"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        <span className="text-[13.5px] font-bold leading-none">{opt.label}</span>
                        <span
                          className="text-[10px] mt-1 leading-none"
                          style={{ opacity: active ? 0.78 : 0.65 }}
                        >
                          {opt.sub}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Orientamento
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {ORIENTATION_OPTIONS.map((opt) => {
                    const active = config.orientation === opt.id;
                    return (
                      <button
                        key={opt.id}
                        id={`btn-orientation-${opt.id}`}
                        type="button"
                        onClick={() => update({ orientation: opt.id })}
                        className="min-h-[44px] rounded-xl text-[13px] font-semibold border cursor-pointer"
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
              </section>

              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Foto per pagina
                </p>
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
                        className="min-h-[58px] px-2 py-2 rounded-xl text-[12px] font-semibold border cursor-pointer disabled:opacity-40 flex flex-col items-center justify-center gap-1.5"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        <span className="w-6 h-7 rounded-[3px] border border-current p-0.5 grid gap-0.5 opacity-85"
                          style={{
                            gridTemplateColumns: opt.value === 4 ? '1fr 1fr' : '1fr',
                            gridTemplateRows: opt.value === 1 ? '1fr' : '1fr 1fr',
                          }}
                          aria-hidden="true"
                        >
                          {Array.from({ length: opt.value }).map((_, idx) => (
                            <span
                              key={idx}
                              className="rounded-[1px] bg-current opacity-65"
                            />
                          ))}
                        </span>
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Image Fit Mode — Anti-border visual selector */}
              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Adattamento foto (Riduzione bordi)
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'smart', label: 'Anti-Bordi', desc: 'Equilibrato' },
                      { id: 'fill', label: 'Riempi 100%', desc: 'Zero bordi' },
                      { id: 'contain', label: 'Intera', desc: 'Senza tagli' },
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
                        className="min-h-[62px] px-2 py-2 rounded-xl text-center border cursor-pointer flex flex-col items-center justify-center gap-1"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'var(--bg-canvas)',
                          color: active ? '#FAF8F4' : 'var(--text-primary)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                        }}
                      >
                        <span className="text-[12.5px] font-bold leading-none">{opt.label}</span>
                        <span className="text-[10.5px] leading-none" style={{ opacity: 0.8 }}>
                          {opt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  &quot;Anti-Bordi&quot; riduce le fasce bianche sulle foto smartphone e protegge automaticamente screenshot molto lunghi.
                </p>
              </section>

              <section
                className="p-3.5 rounded-xl border space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-center justify-between">
                  <label htmlFor="slider-margin-mm" className="text-[13.5px] font-semibold">
                    Margini pagina
                  </label>
                  <div className="flex items-center gap-2">
                    {config.marginMm > 0 && (
                      <button
                        id="btn-margin-zero"
                        type="button"
                        onClick={() => update({ marginMm: 0 })}
                        className="px-2.5 py-1 rounded-full font-mono-index text-[10.5px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                        }}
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
              </section>

              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Colore carta
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                  {BG_SWATCHES.map((swatch) => {
                    const active =
                      config.backgroundColor.toUpperCase() === swatch.hex.toUpperCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        onClick={() => update({ backgroundColor: swatch.hex })}
                        className="min-h-[42px] px-3 rounded-xl inline-flex items-center gap-2 text-[12.5px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                          boxShadow: active ? '0 0 0 1px var(--accent)' : 'none',
                        }}
                      >
                        <span
                          className="w-4 h-4 rounded-full border border-black/25"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        {swatch.label}
                      </button>
                    );
                  })}
                  <label
                    className="min-h-[42px] px-3 rounded-xl inline-flex items-center gap-2 text-[12.5px] font-semibold border cursor-pointer"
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
                      className="w-5 h-5 rounded-full border-0 bg-transparent cursor-pointer"
                    />
                    Altro
                  </label>
                </div>
              </section>

              <section
                className="px-3.5 py-2 rounded-xl border"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <SwitchControl
                  id="toggle-exif-caption"
                  checked={config.showExifCaption}
                  onChange={(checked) => update({ showExifCaption: checked })}
                  label="Stampa data di scatto EXIF"
                  description="Aggiunge data e ora sotto ogni foto quando presenti"
                />
              </section>
            </>
          )}

          {/* TAB 2: COMPRESSORE & LIMITE PESO MANUALE */}
          {activeTab === 'quality' && (
            <>
              {/* Live Weight & Savings Telemetry */}
              <section
                className="p-3.5 rounded-xl border space-y-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-strong)',
                }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      {photoCount > 0 ? 'Peso PDF stimato' : 'Stato Compressore'}
                    </p>
                    <p className="font-mono-index text-[18px] font-bold tracking-tight">
                      {photoCount > 0
                        ? `~${formatBytes(estimatedSizeBytes)}`
                        : `${Math.round(config.quality * 100)}% · ${config.maxLongEdge} px`}
                    </p>
                  </div>
                  <div className="text-right">
                    {savingsPct > 3 ? (
                      <span
                        className="inline-block px-2.5 py-1 rounded-full font-mono-index text-[11px] font-bold"
                        style={{
                          backgroundColor: 'var(--success-soft)',
                          color: 'var(--success)',
                        }}
                      >
                        -{savingsPct}% peso stimato
                      </span>
                    ) : (
                      <span
                        className="inline-block px-2.5 py-1 rounded-full font-mono-index text-[11px] font-semibold"
                        style={{
                          backgroundColor: 'var(--bg-subtle)',
                          color: 'var(--text-secondary)',
                        }}
                      >
                        {limitActive ? `Tetto ${config.maxSizeBudgetMb} MB` : 'Nessun limite forzato'}
                      </span>
                    )}
                  </div>
                </div>
                {photoCount > 0 && baselineSizeBytes > 0 && (
                  <div
                    className="h-1.5 rounded-full overflow-hidden"
                    style={{ backgroundColor: 'var(--bg-subtle)' }}
                  >
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${Math.max(8, Math.min(100, Math.round((estimatedSizeBytes / baselineSizeBytes) * 100)))}%`,
                        backgroundColor: savingsPct > 20 ? 'var(--success)' : 'var(--accent)',
                      }}
                    />
                  </div>
                )}
              </section>

              {/* 4 Quick Compressor Profiles */}
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    Profilo compressore
                  </p>
                  {config.compressor.profile === 'custom' && (
                    <span
                      className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                      style={{
                        backgroundColor: 'var(--bg-subtle)',
                        color: 'var(--text-secondary)',
                      }}
                    >
                      Personalizzato
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {COMPRESSOR_PROFILES.map((prof) => {
                    const active = config.compressor.profile === prof.id;
                    return (
                      <button
                        key={prof.id}
                        id={`btn-compressor-profile-${prof.id}`}
                        type="button"
                        onClick={() => applyCompressorProfile(prof)}
                        className="min-h-[56px] px-3 py-2 rounded-xl text-left border transition-colors cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                        }}
                      >
                        <p className="text-[13px] font-bold leading-tight">{prof.label}</p>
                        <p
                          className="text-[11px] mt-0.5 leading-tight"
                          style={{ opacity: active ? 0.8 : 0.65 }}
                        >
                          {prof.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Manual Opt-In Weight Limit Card (OFF by default!) */}
              <section
                className="p-3.5 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: limitActive ? 'var(--accent)' : 'var(--border-hairline)',
                }}
              >
                <SwitchControl
                  id="toggle-budget-limit"
                  checked={limitActive}
                  onChange={handleToggleBudgetLimit}
                  label="Limita peso massimo PDF (opzionale)"
                  description={
                    limitActive
                      ? `Attivo: il compressore adatterà qualità e scala per restare sotto ${config.maxSizeBudgetMb} MB`
                      : 'Disattivato: nessun limite automatico (portata libera fino a 1 GB)'
                  }
                />

                {/* Manual custom MB input + steppers */}
                <div className="space-y-2.5 pt-1 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                  <div className="flex items-center gap-2">
                    <button
                      id="btn-budget-minus"
                      type="button"
                      onClick={() => handleStepBudget(-1)}
                      className="min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                      }}
                      aria-label="Riduci limite MB"
                    >
                      <Minus className="w-4 h-4" />
                    </button>

                    <div
                      className="flex-1 min-h-[44px] px-3 rounded-xl border flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: limitActive ? 'var(--accent)' : 'var(--border-hairline)',
                        opacity: limitActive ? 1 : 0.78,
                      }}
                    >
                      <label htmlFor="input-budget-mb" className="text-[12px] font-medium shrink-0" style={{ color: 'var(--text-muted)' }}>
                        Limite manuale
                      </label>
                      <div className="flex items-center gap-1.5">
                        <input
                          id="input-budget-mb"
                          type="number"
                          inputMode="decimal"
                          min={0.3}
                          max={1024}
                          step={0.5}
                          value={displayedBudgetInput}
                          onFocus={() => setBudgetDraft(displayedBudgetInput)}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setBudgetDraft(raw);
                            const parsed = parseFloat(raw.replace(',', '.'));
                            if (Number.isFinite(parsed) && parsed >= 0.3 && parsed <= 1024) {
                              setLastCustomMb(Math.round(parsed * 10) / 10);
                              update({ maxSizeBudgetMb: Math.round(parsed * 10) / 10 });
                            }
                          }}
                          onBlur={() => {
                            if (budgetDraft === null) return;
                            const parsed = parseFloat(budgetDraft.replace(',', '.'));
                            if (Number.isFinite(parsed) && parsed > 0) {
                              setManualBudgetMb(parsed);
                            } else {
                              setBudgetDraft(null);
                            }
                          }}
                          className="w-20 text-right font-mono-index text-[15px] font-bold bg-transparent outline-none"
                          style={{ color: 'var(--text-primary)' }}
                        />
                        <span className="font-mono-index text-[12px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                          MB
                        </span>
                      </div>
                    </div>

                    <button
                      id="btn-budget-plus"
                      type="button"
                      onClick={() => handleStepBudget(1)}
                      className="min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                      }}
                      aria-label="Aumenta limite MB"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Quick tap MB chips + explicit Off chip */}
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <button
                      id="btn-budget-none"
                      type="button"
                      onClick={() => setManualBudgetMb(null)}
                      className="min-h-[34px] px-2.5 rounded-full text-[11.5px] font-semibold border cursor-pointer"
                      style={{
                        backgroundColor: !limitActive ? 'var(--ink-btn)' : 'var(--bg-surface)',
                        color: !limitActive ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
                        borderColor: !limitActive ? 'var(--ink-btn)' : 'var(--border-hairline)',
                      }}
                    >
                      Nessun limite
                    </button>
                    {QUICK_BUDGET_MB.map((opt) => {
                      const active = limitActive && config.maxSizeBudgetMb === opt.value;
                      return (
                        <button
                          key={opt.value}
                          id={`btn-budget-${opt.value}`}
                          type="button"
                          onClick={() => setManualBudgetMb(opt.value)}
                          className="min-h-[34px] px-2.5 rounded-full font-mono-index text-[11.5px] font-semibold border cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent)' : 'var(--bg-surface)',
                            color: active ? '#FAF8F4' : 'var(--text-primary)',
                            borderColor: active ? 'var(--accent)' : 'var(--border-hairline)',
                          }}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Fine Compressor Controls */}
              <section
                className="p-3.5 rounded-xl border space-y-4"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="slider-quality" className="text-[13.5px] font-semibold">
                      Qualità immagini JPEG
                    </label>
                    <span className="font-mono-index text-[13px] font-bold">
                      {Math.round(config.quality * 100)}% · {qualityLabel(config.quality)}
                    </span>
                  </div>
                  <input
                    id="slider-quality"
                    type="range"
                    min={20}
                    max={98}
                    step={1}
                    value={Math.round(config.quality * 100)}
                    onChange={(e) =>
                      updateCompressor(
                        { profile: 'custom' },
                        { quality: Number(e.target.value) / 100 },
                      )
                    }
                    className="touch-slider"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label htmlFor="slider-compressor-scale" className="text-[13.5px] font-semibold">
                      Ridimensionamento (Scala)
                    </label>
                    <span className="font-mono-index text-[13px] font-bold">
                      {config.compressor.imageScalePercent}%
                    </span>
                  </div>
                  <input
                    id="slider-compressor-scale"
                    type="range"
                    min={40}
                    max={100}
                    step={5}
                    value={config.compressor.imageScalePercent}
                    onChange={(e) =>
                      updateCompressor({
                        profile: 'custom',
                        imageScalePercent: Number(e.target.value),
                      })
                    }
                    className="touch-slider"
                  />
                </div>

                <div className="space-y-2">
                  <p className="text-[12.5px] font-semibold">
                    Risoluzione massima lato lungo
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                    {MAX_EDGE_OPTIONS.map((opt) => {
                      const active = config.maxLongEdge === opt.value;
                      return (
                        <button
                          key={opt.value}
                          id={`btn-max-edge-${opt.value}`}
                          type="button"
                          onClick={() =>
                            updateCompressor(
                              { profile: 'custom' },
                              { maxLongEdge: opt.value },
                            )
                          }
                          className="min-h-[48px] px-1.5 py-1.5 rounded-xl border cursor-pointer flex flex-col items-center justify-center"
                          style={{
                            backgroundColor: active ? 'var(--ink-btn)' : 'var(--bg-surface)',
                            color: active ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                            borderColor: active ? 'var(--ink-btn)' : 'var(--border-hairline)',
                          }}
                        >
                          <span className="font-mono-index text-[11.5px] font-bold leading-none">
                            {opt.label}
                          </span>
                          <span className="text-[10px] mt-1 leading-none" style={{ opacity: 0.72 }}>
                            {opt.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </section>

              {/* Advanced Compressor Toggles */}
              <section
                className="px-3.5 py-2 rounded-xl border divide-y"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="py-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
                  <SwitchControl
                    id="toggle-compressor-grayscale"
                    checked={config.compressor.convertToGrayscale}
                    onChange={(checked) =>
                      updateCompressor({ profile: 'custom', convertToGrayscale: checked })
                    }
                    label="Converti in scala di grigi"
                    description="Riduce il peso di ~35–50%, ideale per ricevute e appunti"
                  />
                </div>
                <div className="py-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
                  <SwitchControl
                    id="toggle-compressor-strip-meta"
                    checked={config.compressor.stripMetadata}
                    onChange={(checked) =>
                      updateCompressor({ profile: 'custom', stripMetadata: checked })
                    }
                    label="Rimuovi metadati tecnici superflui"
                    description="Pulisce i campi software extra nel PDF per maggiore privacy"
                  />
                </div>
                <div className="py-1.5" style={{ borderColor: 'var(--border-hairline)' }}>
                  <SwitchControl
                    id="toggle-compressor-streams"
                    checked={config.compressor.compressObjectStreams}
                    onChange={(checked) =>
                      updateCompressor({ profile: 'custom', compressObjectStreams: checked })
                    }
                    label="Compressione struttura PDF (Lossless)"
                    description="Comprimi gli oggetti interni del PDF senza perdita visiva"
                  />
                </div>
              </section>
            </>
          )}

          {/* TAB 3: FILTRI & OCR */}
          {activeTab === 'ocr' && (
            <>
              <section className="space-y-2">
                <p className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                  Applica filtro visivo a tutte le pagine
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {GLOBAL_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      id={`btn-global-filter-${f.id}`}
                      type="button"
                      onClick={() => onApplyFilterToAll(f.id)}
                      className="min-h-[56px] px-3 py-2 rounded-xl text-left border cursor-pointer active:scale-[0.99] transition-transform"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      <p className="text-[13px] font-bold leading-tight">{f.label}</p>
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {f.desc}
                      </p>
                    </button>
                  ))}
                </div>
              </section>

              <section
                className="p-3.5 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <BookOpen
                    className="w-4 h-4 mt-1 shrink-0"
                    style={{ color: 'var(--accent)' }}
                  />
                  <div className="flex-1 min-w-0">
                    <SwitchControl
                      id="toggle-ocr"
                      checked={config.ocr.enabled}
                      onChange={(checked) =>
                        update({ ocr: { ...config.ocr, enabled: checked } })
                      }
                      label="OCR Locale (PDF ricercabile)"
                      description="Rende selezionabile il testo nelle foto. Scarica la lingua solo se attivo."
                    />
                  </div>
                </div>

                {config.ocr.enabled && (
                  <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                    <div className="grid grid-cols-3 gap-1.5">
                      {OCR_LANG_OPTIONS.map((opt) => {
                        const active = config.ocr.language === opt.id;
                        return (
                          <button
                            key={opt.id}
                            id={`btn-ocr-lang-${opt.id}`}
                            type="button"
                            onClick={() => update({ ocr: { ...config.ocr, language: opt.id } })}
                            className="min-h-[42px] rounded-xl text-[12px] font-semibold border cursor-pointer"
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
                        ? `Modello ${config.ocr.language} già pronto offline sul telefono.`
                        : `Il modello ${config.ocr.language} verrà salvato in cache locale al primo utilizzo.`}
                    </p>
                  </div>
                )}
              </section>
            </>
          )}

          {/* TAB 4: TESTO & SICUREZZA */}
          {activeTab === 'branding' && (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="input-pdf-title" className="block text-[12px] font-semibold mb-1.5">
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
                    className="w-full min-h-[44px] px-3 rounded-xl border text-[14px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="input-pdf-author" className="block text-[12px] font-semibold mb-1.5">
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
                    className="w-full min-h-[44px] px-3 rounded-xl border text-[14px]"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  />
                </div>
              </div>

              <div>
                <label htmlFor="input-header-text" className="block text-[12px] font-semibold mb-1.5">
                  Intestazione pagina
                </label>
                <input
                  id="input-header-text"
                  type="text"
                  value={config.headerText}
                  onChange={(e) => update({ headerText: e.target.value })}
                  placeholder="Es. Fascicolo · {data}"
                  className="w-full min-h-[44px] px-3 rounded-xl border text-[14px]"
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
                      className="min-h-[32px] px-2.5 rounded-full font-mono-index text-[11px] font-semibold border cursor-pointer"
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
                <label htmlFor="input-footer-text" className="block text-[12px] font-semibold mb-1.5">
                  Piè di pagina
                </label>
                <input
                  id="input-footer-text"
                  type="text"
                  value={config.footerText}
                  onChange={(e) => update({ footerText: e.target.value })}
                  placeholder="Pagina {pagina} di {totale}"
                  className="w-full min-h-[44px] px-3 rounded-xl border text-[14px]"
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
                      className="min-h-[32px] px-2.5 rounded-full font-mono-index text-[11px] font-semibold border cursor-pointer"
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
                className="p-3.5 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <SwitchControl
                  id="toggle-watermark"
                  checked={config.watermark.enabled}
                  onChange={(checked) =>
                    update({ watermark: { ...config.watermark, enabled: checked } })
                  }
                  label="Filigrana testuale"
                  description="Testo diagonale semitrasparente su ogni pagina"
                />

                {config.watermark.enabled && (
                  <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
                    <input
                      id="input-watermark-text"
                      type="text"
                      value={config.watermark.text}
                      onChange={(e) =>
                        update({ watermark: { ...config.watermark, text: e.target.value } })
                      }
                      placeholder="RISERVATO / BOZZA"
                      className="w-full min-h-[44px] px-3 rounded-xl border text-[14px]"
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
                className="p-3.5 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-start gap-2.5">
                  <Lock className="w-4 h-4 mt-1 shrink-0" style={{ color: 'var(--accent)' }} />
                  <div className="flex-1 min-w-0">
                    <SwitchControl
                      id="toggle-pdf-password"
                      checked={config.encryption.enabled}
                      onChange={(checked) =>
                        update({
                          encryption: { ...config.encryption, enabled: checked },
                        })
                      }
                      label="Protezione Password PDF"
                      description="Cifratura locale RC4-128 sul dispositivo"
                    />
                  </div>
                </div>

                {config.encryption.enabled && (
                  <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border-hairline)' }}>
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
                        className="flex-1 min-h-[44px] px-3 rounded-xl border text-[14px]"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-hairline)',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center cursor-pointer"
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
