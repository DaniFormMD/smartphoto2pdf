import { Download, Moon, Sun, Trash2, WifiOff } from 'lucide-react';
import { formatBytes } from '../lib/memoryGuard';

export type ThemePreference = 'auto' | 'light' | 'dark';

interface HeaderBarProps {
  photoCount: number;
  pageCount: number;
  estimatedSizeBytes: number;
  isOffline: boolean;
  canInstallPwa: boolean;
  theme: ThemePreference;
  onInstallPwa: () => void;
  onCycleTheme: () => void;
  onClearAll: () => void;
}

export function HeaderBar({
  photoCount,
  pageCount,
  estimatedSizeBytes,
  isOffline,
  canInstallPwa,
  theme,
  onInstallPwa,
  onCycleTheme,
  onClearAll,
}: HeaderBarProps) {
  return (
    <header
      className="sticky top-0 z-30 pt-safe pb-2.5 px-4 border-b"
      style={{
        backgroundColor: 'var(--bg-dock)',
        borderColor: 'var(--border-strong)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {/* Editorial folio monogram */}
          <div
            className="w-9 h-9 rounded-md flex flex-col items-center justify-center shrink-0 border"
            style={{
              backgroundColor: 'var(--ink-btn)',
              color: 'var(--ink-btn-text)',
              borderColor: 'var(--ink-btn)',
            }}
            aria-hidden="true"
          >
            <span className="font-mono-index text-[9px] font-bold tracking-widest leading-none">
              MST
            </span>
            <span
              className="w-4 h-[2px] mt-1"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <h1 className="font-editorial text-[20px] font-bold tracking-tight leading-none">
                PDF MST
              </h1>
              {isOffline && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-mono-index uppercase tracking-wider border"
                  style={{
                    backgroundColor: 'var(--success-soft)',
                    color: 'var(--success)',
                    borderColor: 'var(--success)',
                  }}
                >
                  <WifiOff className="w-2.5 h-2.5" />
                  Offline
                </span>
              )}
            </div>

            <p
              className="font-mono-index text-[11px] leading-tight mt-1 truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              {photoCount > 0 ? (
                <span>
                  {String(photoCount).padStart(2, '0')} FOTO · {String(pageCount).padStart(2, '0')}{' '}
                  PAG · ~{formatBytes(estimatedSizeBytes)}
                </span>
              ) : (
                <span>ON-DEVICE · OFFLINE · PORTATA 1 GB</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          {canInstallPwa && (
            <button
              id="btn-install-pwa"
              type="button"
              onClick={onInstallPwa}
              className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-surface)',
                color: 'var(--text-primary)',
                borderColor: 'var(--border-strong)',
              }}
              aria-label="Installa PDF MST sulla schermata Home"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Installa</span>
            </button>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onCycleTheme}
            className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            aria-label={`Tema attuale: ${theme}. Tocca per cambiare`}
            title={`Tema: ${theme}`}
          >
            {theme === 'dark' ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
          </button>

          {photoCount > 0 && (
            <button
              id="btn-clear-all"
              type="button"
              onClick={onClearAll}
              className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
              style={{ color: 'var(--danger)' }}
              aria-label="Svuota tutte le foto"
              title="Svuota tutte le foto"
            >
              <Trash2 className="w-[18px] h-[18px]" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
