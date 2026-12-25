import { Download, FileText, Moon, ShieldCheck, Sun, Trash2, WifiOff } from 'lucide-react';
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
        backdropFilter: 'blur(18px)',
        WebkitBackdropFilter: 'blur(18px)',
      }}
    >
      <div className="max-w-2xl mx-auto flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent)', color: '#FFFFFF' }}
            aria-hidden="true"
          >
            <FileText className="w-5 h-5" strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h1 className="text-[17px] font-bold tracking-tight leading-tight truncate">
                SmartPhoto2PDF
              </h1>
              {isOffline && (
                <span
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-semibold"
                  style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
                >
                  <WifiOff className="w-3 h-3" />
                  Offline
                </span>
              )}
            </div>
            <p
              className="text-[12px] leading-tight mt-0.5 truncate"
              style={{ color: 'var(--text-secondary)' }}
            >
              {photoCount > 0 ? (
                <span>
                  {photoCount} {photoCount === 1 ? 'foto' : 'foto'} · {pageCount}{' '}
                  {pageCount === 1 ? 'pag.' : 'pag.'} · ~{formatBytes(estimatedSizeBytes)}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" style={{ color: 'var(--success)' }} />
                  100% On-Device · Privato
                </span>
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
              className="min-h-[44px] px-3 rounded-xl text-[13px] font-semibold inline-flex items-center gap-1.5 active:scale-[0.97] transition-transform cursor-pointer"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              aria-label="Installa app sulla schermata Home"
            >
              <Download className="w-4 h-4" />
              <span className="hidden xs:inline">Installa</span>
            </button>
          )}

          <button
            id="btn-toggle-theme"
            type="button"
            onClick={onCycleTheme}
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center active:scale-[0.95] transition-transform cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            aria-label={`Tema attuale: ${theme}. Tocca per cambiare`}
            title={`Tema: ${theme}`}
          >
            {theme === 'dark' ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          {photoCount > 0 && (
            <button
              id="btn-clear-all"
              type="button"
              onClick={onClearAll}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center active:scale-[0.95] transition-transform cursor-pointer"
              style={{ color: 'var(--danger)' }}
              aria-label="Svuota tutte le foto"
              title="Svuota tutte le foto"
            >
              <Trash2 className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
