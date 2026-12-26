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
        borderColor: 'var(--border-hairline)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {/* Editorial folio monogram */}
          <div
            className="w-10 h-10 rounded-xl flex flex-col items-center justify-center shrink-0 border"
            style={{
              backgroundColor: 'var(--ink-btn)',
              color: 'var(--ink-btn-text)',
              borderColor: 'var(--ink-btn)',
            }}
            aria-hidden="true"
          >
            <span className="font-mono-index text-[9.5px] font-bold tracking-widest leading-none">
              MST
            </span>
            <span
              className="w-4 h-[2.5px] rounded-full mt-1"
              style={{ backgroundColor: 'var(--accent)' }}
            />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="font-editorial text-[20px] font-bold tracking-tight leading-none">
                PDF MST
              </h1>
              {isOffline && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border"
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
              className="text-[12px] leading-tight mt-0.5 truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              {photoCount > 0 ? (
                <span className="font-mono-index text-[11.5px]">
                  {photoCount} {photoCount === 1 ? 'file' : 'file'} · {pageCount}{' '}
                  {pageCount === 1 ? 'pag.' : 'pag.'} · ~{formatBytes(estimatedSizeBytes)}
                </span>
              ) : (
                <span>Privato sul dispositivo · Offline · Fino a 1 GB</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {canInstallPwa && (
            <button
              id="btn-install-pwa"
              type="button"
              onClick={onInstallPwa}
              className="min-h-[40px] px-3 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 border active:translate-y-[1px] transition-transform cursor-pointer"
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
            className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            aria-label={`Tema attuale: ${theme}. Tocca per cambiare`}
            title={`Tema: ${theme}`}
          >
            {theme === 'dark' ? (
              <Sun className="w-[18px] h-[18px]" />
            ) : (
              <Moon className="w-[18px] h-[18px]" />
            )}
          </button>

          {photoCount > 0 && (
            <button
              id="btn-clear-all"
              type="button"
              onClick={onClearAll}
              className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center active:translate-y-[1px] transition-transform cursor-pointer"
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
