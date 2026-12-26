import { useState } from 'react';
import { ChevronDown, CornerDownLeft, MessageSquareText, Undo2 } from 'lucide-react';

interface CommandPromptBarProps {
  lastAppliedLabels: string[];
  canUndoCommand: boolean;
  onRunCommand: (prompt: string) => void;
  onUndoCommand: () => void;
}

const EXAMPLE_PROMPTS: readonly string[] = [
  'A4 senza bordi, documento nitido, max 3 MB, ordina per pagina',
  'Album carta avorio 2 foto per pagina con data EXIF e copertina "Ricordi"',
  'Orizzontale scala di grigi, qualità 65%, filigrana BOZZA, password 2026',
];

export function CommandPromptBar({
  lastAppliedLabels,
  canUndoCommand,
  onRunCommand,
  onUndoCommand,
}: CommandPromptBarProps) {
  const [input, setInput] = useState('');
  const [showExamples, setShowExamples] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    onRunCommand(input.trim());
    setInput('');
    setShowExamples(false);
  };

  return (
    <section
      aria-label="Descrivi come vuoi il PDF"
      className="surface-card rounded-2xl p-3.5 space-y-2.5"
    >
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="input-nl-command"
          className="text-[12.5px] font-semibold inline-flex items-center gap-1.5"
          style={{ color: 'var(--text-primary)' }}
        >
          <MessageSquareText className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
          Dimmi come vuoi il PDF
        </label>

        <div className="flex items-center gap-1.5">
          {canUndoCommand && (
            <button
              id="btn-undo-nl-command"
              type="button"
              onClick={onUndoCommand}
              className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-strong)',
                color: 'var(--text-primary)',
              }}
            >
              <Undo2 className="w-3 h-3" />
              Annulla
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowExamples((v) => !v)}
            className="min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 border cursor-pointer"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
              color: 'var(--text-secondary)',
            }}
            aria-expanded={showExamples}
          >
            Esempi
            <ChevronDown
              className="w-3 h-3 transition-transform"
              style={{ transform: showExamples ? 'rotate(180deg)' : 'rotate(0deg)' }}
            />
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex items-stretch gap-2">
        <input
          id="input-nl-command"
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder='Es. "A4 senza bordi, max 3 MB, titolo Fatture"'
          className="flex-1 min-h-[44px] px-3.5 rounded-xl border text-[13.5px]"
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
          className="min-h-[44px] px-4 rounded-xl font-semibold text-[13px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
          style={{
            backgroundColor: 'var(--ink-btn)',
            color: 'var(--ink-btn-text)',
          }}
        >
          <span>Applica</span>
          <CornerDownLeft className="w-3.5 h-3.5" />
        </button>
      </form>

      {/* Collapsible quick-fill examples to keep the screen calm */}
      {showExamples && (
        <div className="space-y-1.5 pt-0.5">
          {EXAMPLE_PROMPTS.map((sample, i) => (
            <button
              key={`nl-sample-${i}`}
              type="button"
              onClick={() => {
                setInput(sample);
                setShowExamples(false);
              }}
              className="w-full text-left min-h-[36px] px-3 py-1.5 rounded-xl text-[12px] border cursor-pointer transition-colors"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                borderColor: 'var(--border-hairline)',
                color: 'var(--text-secondary)',
              }}
            >
              &ldquo;{sample}&rdquo;
            </button>
          ))}
        </div>
      )}

      {/* Confirmation pills */}
      {lastAppliedLabels.length > 0 && (
        <div
          id="nl-command-applied-pills"
          className="flex items-center gap-1.5 flex-wrap pt-2 border-t"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          {lastAppliedLabels.map((lbl, idx) => (
            <span
              key={`${lbl}-${idx}`}
              className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full"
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
