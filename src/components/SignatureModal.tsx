import { useEffect, useRef, useState } from 'react';
import { Check, Eraser, PenTool, X } from 'lucide-react';
import { releaseCanvas } from '../lib/memoryGuard';

const SAVED_SIG_KEY = 'pdf_mst_saved_signature_v1';

const INK_SWATCHES: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#181715', label: 'Inchiostro Nero' },
  { hex: '#1B365D', label: 'Blu Notarile' },
  { hex: '#9A3224', label: 'Timbro Rosso' },
];

interface SignatureModalProps {
  isOpen: boolean;
  initialDataUrl?: string;
  onSave: (pngDataUrl: string) => void;
  onClose: () => void;
}

export function SignatureModal({
  isOpen,
  initialDataUrl,
  onSave,
  onClose,
}: SignatureModalProps) {
  const [inkColor, setInkColor] = useState('#181715');
  const [hasStrokes, setHasStrokes] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = 900;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Load previously saved signature if present
    const saved = initialDataUrl || window.localStorage.getItem(SAVED_SIG_KEY) || '';
    if (saved) {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        setHasStrokes(true);
      };
      img.src = saved;
    }

    return () => {
      releaseCanvas(canvas);
    };
  }, [isOpen, initialDataUrl]);

  if (!isOpen) return null;

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;

    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.fillStyle = inkColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }
    setHasStrokes(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const prev = lastPtRef.current;
    if (!ctx || !prev) return;

    const pt = getCanvasPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = false;
    lastPtRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasStrokes(false);
  };

  const handleConfirm = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStrokes) return;
    const dataUrl = canvas.toDataURL('image/png');
    try {
      window.localStorage.setItem(SAVED_SIG_KEY, dataUrl);
    } catch {
      // Ignore storage limits in private mode
    }
    onSave(dataUrl);
  };

  return (
    <div
      id="signature-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Firma a mano libera"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-xl rounded-t-xl sm:rounded-lg overflow-hidden">
        <div
          className="px-4 py-3 border-b flex items-center justify-between gap-2"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <h2 className="font-editorial text-[18px] font-bold flex items-center gap-2">
            <PenTool className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            Firma Autografa Locale
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center cursor-pointer"
            style={{ color: 'var(--text-secondary)' }}
            aria-label="Chiudi lavagna firma"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 pb-safe space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              {INK_SWATCHES.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  onClick={() => setInkColor(swatch.hex)}
                  className="min-h-[38px] px-2.5 rounded-sm text-[11px] font-semibold inline-flex items-center gap-1.5 border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor:
                      inkColor === swatch.hex ? 'var(--accent)' : 'var(--border-hairline)',
                  }}
                >
                  <span
                    className="w-3.5 h-3.5 rounded-full border border-black/20"
                    style={{ backgroundColor: swatch.hex }}
                  />
                  {swatch.label}
                </button>
              ))}
            </div>

            <button
              id="btn-signature-clear"
              type="button"
              onClick={handleClear}
              className="min-h-[38px] px-2.5 rounded-sm text-[12px] font-semibold border inline-flex items-center gap-1 cursor-pointer"
              style={{ borderColor: 'var(--border-hairline)', color: 'var(--danger)' }}
            >
              <Eraser className="w-3.5 h-3.5" />
              Pulisci
            </button>
          </div>

          <div
            className="relative rounded-md border overflow-hidden"
            style={{
              backgroundColor: '#FAF8F4',
              borderColor: 'var(--border-strong)',
            }}
          >
            <canvas
              ref={canvasRef}
              id="signature-pad-canvas"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              className="w-full h-[180px] block touch-none cursor-crosshair"
            />
            <div
              className="pointer-events-none absolute inset-x-8 bottom-8 border-b border-dashed"
              style={{ borderColor: 'rgba(24, 23, 21, 0.25)' }}
            />
            {!hasStrokes && (
              <span
                className="pointer-events-none absolute inset-0 flex items-center justify-center font-editorial italic text-[15px]"
                style={{ color: 'rgba(24, 23, 21, 0.35)' }}
              >
                Firma qui con il dito o pennino
              </span>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              id="btn-signature-save"
              type="button"
              disabled={!hasStrokes}
              onClick={handleConfirm}
              className="min-h-[46px] px-5 rounded-md font-bold text-[14px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45"
              style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
            >
              <Check className="w-4 h-4" />
              Salva e Applica Firma
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
