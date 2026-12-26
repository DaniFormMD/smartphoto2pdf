import { useState } from 'react';
import { CornerDownLeft, Terminal, Undo2 } from 'lucide-react';

interface CommandPromptBarProps {
  lastAppliedLabels: string[];
  canUndoCommand: boolean;
  onRunCommand: (prompt: string) => void;
  onUndoCommand: () => void;
}

const EXAMPLE_PROMPTS: readonly string[] = [
  'A4 senza bordi, documento nitido, max 2 MB, ordina per pagina',
  'Album carta avorio 2 foto per pagina con data EXIF e copertina "Ricordi"',
  'Orizzontale B&N stampa, filigrana BOZZA, password 2026',
];

export function CommandPromptBar({
  lastAppliedLabels,
  canUndoCommand,
  onRunCommand,
  onUndoCommand,
}: CommandPromptBarProps) {
  const [input, setInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    onRunCommand(input.trim());
    setInput('');
  };

  return (
    <section
      aria-label="Descrivi come vuoi il PDF"
      className="surface-card rounded-md p-3 space-y-2"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="input-nl-command"
          className="font-mono-index text-[10px] font-semibold uppercase tracking-[0.14em] inline-flex items-center gap-1.5"
          style={{ color: 'var(--text-muted)' }}
        >
          <Terminal className="w-3 h-3" style={{ color: 'var(--accent)' }} />
          Scrivi come vuoi il file (On-Device)
        </label>

        {canUndoCommand && (
          <button
            id="btn-undo-nl-command"
            type="button"
            onClick={onUndoCommand}
            className="min-h-[30px] px-2 rounded-sm text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer"
            style={{
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <Undo2 className="w-3 h-3" />
            Annulla
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex items-stretch gap-1.5">
        <input
          id="input-nl-command"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Es: "A4 senza bordi, B&N, max 2 MB, titolo Fatture, ordina"'
          className="flex-1 min-h-[44px] px-3 rounded-sm border text-[13px]"
          style={{
            backgroundColor: 'var(--bg-canvas)',
            borderColor: 'var(--border-strong)',
            color: 'var(--text-primary)',
          }}
        />
        <button
          id="btn-run-nl-command"
          type="submit"
          disabled={!input.trim()}
          className="min-h-[44px] px-3.5 rounded-sm font-semibold text-[12px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
          style={{
            backgroundColor: 'var(--ink-btn)',
            color: 'var(--ink-btn-text)',
          }}
        >
          <span>Applica</span>
          <CornerDownLeft className="w-3.5 h-3.5" />
        </button>
      </form>

      {/* Subtle quick-fill suggestion chips */}
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-0.5">
        {EXAMPLE_PROMPTS.map((sample, i) => (
          <button
            key={`nl-sample-${i}`}
            type="button"
            onClick={() => setInput(sample)}
            className="shrink-0 min-h-[30px] px-2 rounded-sm text-[11px] border cursor-pointer truncate max-w-[260px]"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
            title={sample}
          >
            {sample}
          </button>
        ))}
      </div>

      {/* Confirmation ledger of parsed instructions */}
      {lastAppliedLabels.length > 0 && (
        <div
          id="nl-command-applied-pills"
          className="flex items-center gap-1.5 flex-wrap pt-1 border-t"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {lastAppliedLabels.map((lbl, idx) => (
            <span
              key={`${lbl}-${idx}`}
              className="font-mono-index text-[10px] font-semibold px-1.5 py-0.5 rounded-sm"
              style={{
                backgroundColor: 'var(--success-soft)',
                color: 'var(--success)',
              }}
            >
              ✓ {lbl}
            </span>
          ))}
        </div>
      )}
    </section>
  );
}
