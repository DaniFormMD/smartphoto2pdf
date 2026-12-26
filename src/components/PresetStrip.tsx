import { Feather, Images, ScanLine } from 'lucide-react';
import { PRESETS, type PresetDefinition } from '../lib/presets';
import type { PresetId } from '../types';

interface PresetStripProps {
  activePreset: PresetId;
  onSelectPreset: (preset: PresetDefinition) => void;
}

const PRESET_ICONS = {
  scan: ScanLine,
  album: Images,
  lightweight: Feather,
} as const;

export function PresetStrip({ activePreset, onSelectPreset }: PresetStripProps) {
  return (
    <section aria-label="Profili rapidi 1-Tap" className="w-full space-y-2">
      <div className="flex items-center justify-between px-0.5">
        <span className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Stili rapidi (1-Tap)
        </span>
        {activePreset === 'custom' && (
          <span
            className="text-[11px] font-medium px-2 py-0.5 rounded-full"
            style={{
              backgroundColor: 'var(--bg-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            Personalizzato
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {PRESETS.map((preset) => {
          const isActive = activePreset === preset.id;
          const Icon = PRESET_ICONS[preset.id];
          return (
            <button
              key={preset.id}
              id={`btn-preset-${preset.id}`}
              type="button"
              onClick={() => onSelectPreset(preset)}
              aria-pressed={isActive}
              className="min-h-[68px] px-3 py-2.5 rounded-xl text-left flex flex-col justify-between border transition-colors cursor-pointer"
              style={{
                backgroundColor: isActive ? 'var(--ink-btn)' : 'var(--bg-surface)',
                color: isActive ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                borderColor: isActive ? 'var(--ink-btn)' : 'var(--border-hairline)',
              }}
            >
              <div className="flex items-center justify-between gap-1">
                <Icon
                  className="w-4 h-4 shrink-0"
                  style={{ color: isActive ? 'var(--accent)' : 'var(--text-secondary)' }}
                />
                {isActive && (
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: 'var(--accent)' }}
                    aria-hidden="true"
                  />
                )}
              </div>
              <div className="mt-1.5">
                <span className="block text-[13px] font-bold leading-tight truncate">
                  {preset.shortLabel}
                </span>
                <span
                  className="block text-[10.5px] leading-tight mt-0.5 truncate"
                  style={{
                    color: isActive ? 'var(--bg-subtle)' : 'var(--text-muted)',
                    opacity: isActive ? 0.85 : 1,
                  }}
                >
                  {preset.badge}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
