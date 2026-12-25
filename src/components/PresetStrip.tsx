import { PRESETS, type PresetDefinition } from '../lib/presets';
import type { PresetId } from '../types';

interface PresetStripProps {
  activePreset: PresetId;
  onSelectPreset: (preset: PresetDefinition) => void;
}

export function PresetStrip({ activePreset, onSelectPreset }: PresetStripProps) {
  return (
    <section aria-label="Profili rapidi 1-Tap" className="w-full">
      <div className="flex items-center justify-between mb-2">
        <span
          className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em]"
          style={{ color: 'var(--text-muted)' }}
        >
          Profili Rapidi
        </span>
        {activePreset === 'custom' && (
          <span
            className="font-mono-index text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-sm border"
            style={{
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
          >
            Custom
          </span>
        )}
      </div>

      <div
        className="grid grid-cols-3 border rounded-md overflow-hidden"
        style={{
          borderColor: 'var(--border-strong)',
          backgroundColor: 'var(--bg-surface)',
        }}
      >
        {PRESETS.map((preset, idx) => {
          const isActive = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              id={`btn-preset-${preset.id}`}
              type="button"
              onClick={() => onSelectPreset(preset)}
              aria-pressed={isActive}
              className="min-h-[58px] px-2.5 py-2 text-left flex flex-col justify-between transition-colors cursor-pointer relative"
              style={{
                backgroundColor: isActive ? 'var(--ink-btn)' : 'transparent',
                color: isActive ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                borderLeft: idx > 0 ? '1px solid var(--border-hairline)' : 'none',
              }}
            >
              {isActive && (
                <span
                  className="absolute top-0 inset-x-0 h-[3px]"
                  style={{ backgroundColor: 'var(--accent)' }}
                  aria-hidden="true"
                />
              )}
              <span className="text-[13px] font-semibold leading-tight truncate">
                {preset.shortLabel}
              </span>
              <span
                className="font-mono-index text-[10px] leading-none mt-1 truncate"
                style={{
                  color: isActive ? 'var(--bg-subtle)' : 'var(--text-muted)',
                  opacity: isActive ? 0.85 : 1,
                }}
              >
                {preset.badge}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
