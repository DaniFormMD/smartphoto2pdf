import { BookImage, Feather, ScanLine } from 'lucide-react';
import { PRESETS, type PresetDefinition } from '../lib/presets';
import type { PresetId } from '../types';

interface PresetStripProps {
  activePreset: PresetId;
  onSelectPreset: (preset: PresetDefinition) => void;
}

function PresetIcon({ id }: { id: PresetDefinition['id'] }) {
  if (id === 'scan') return <ScanLine className="w-4 h-4 shrink-0" />;
  if (id === 'album') return <BookImage className="w-4 h-4 shrink-0" />;
  return <Feather className="w-4 h-4 shrink-0" />;
}

export function PresetStrip({ activePreset, onSelectPreset }: PresetStripProps) {
  return (
    <section aria-label="Preset rapidi 1-Tap" className="w-full">
      <div className="flex items-center justify-between mb-2">
        <span
          className="text-[12px] font-semibold uppercase tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          Preset 1-Tap
        </span>
        {activePreset === 'custom' && (
          <span
            className="text-[11px] font-medium px-2 py-0.5 rounded-full"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
          >
            Personalizzato
          </span>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {PRESETS.map((preset) => {
          const isActive = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              id={`btn-preset-${preset.id}`}
              type="button"
              onClick={() => onSelectPreset(preset)}
              aria-pressed={isActive}
              className="min-h-[68px] p-2.5 rounded-2xl text-left flex flex-col justify-between gap-1 transition-all active:scale-[0.97] cursor-pointer"
              style={{
                backgroundColor: isActive ? 'var(--accent)' : 'var(--bg-surface)',
                color: isActive ? '#FFFFFF' : 'var(--text-primary)',
                border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border-hairline)'}`,
                boxShadow: isActive ? '0 4px 14px rgba(29, 92, 229, 0.25)' : 'var(--shadow-card)',
              }}
            >
              <div className="flex items-center justify-between gap-1">
                <PresetIcon id={preset.id} />
                <span
                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md leading-none truncate"
                  style={{
                    backgroundColor: isActive ? 'rgba(255,255,255,0.2)' : 'var(--bg-subtle)',
                    color: isActive ? '#FFFFFF' : 'var(--text-secondary)',
                  }}
                >
                  {preset.badge}
                </span>
              </div>
              <span className="text-[13px] font-semibold leading-tight truncate">
                {preset.shortLabel}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
