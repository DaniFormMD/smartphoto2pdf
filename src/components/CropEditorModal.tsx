import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Maximize2, RotateCw, Scan, Sparkles, X } from 'lucide-react';
import { applyVisualFilter } from '../lib/documentDetector';
import { redetectPhotoDocument } from '../lib/imagePipeline';
import { releaseCanvas } from '../lib/memoryGuard';
import {
  FULL_FRAME_QUAD,
  type CornerKey,
  type CropQuad,
  type PhotoItem,
  type VisualFilter,
} from '../types';

interface CropEditorModalProps {
  photo: PhotoItem;
  onSave: (updated: {
    id: string;
    cropEnabled: boolean;
    cropQuad: CropQuad;
    filter: VisualFilter;
    rotation: 0 | 90 | 180 | 270;
  }) => void;
  onClose: () => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ id: VisualFilter; label: string }> = [
  { id: 'original', label: 'Originale' },
  { id: 'document', label: 'Documento Nitido' },
  { id: 'bw', label: 'B&N Stampa' },
  { id: 'balanced', label: 'Foto Bilanciata' },
];

const CORNER_KEYS: readonly CornerKey[] = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

const CORNER_LABELS: Record<CornerKey, string> = {
  topLeft: 'Alto Sx',
  topRight: 'Alto Dx',
  bottomRight: 'Basso Dx',
  bottomLeft: 'Basso Sx',
};

const LOUPE_SIZE = 112;
const LOUPE_ZOOM = 2.6;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function CropEditorModal({ photo, onSave, onClose }: CropEditorModalProps) {
  const [cropEnabled, setCropEnabled] = useState(photo.cropEnabled);
  const [quad, setQuad] = useState<CropQuad>(photo.cropQuad);
  const [filter, setFilter] = useState<VisualFilter>(photo.filter);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(photo.rotation);
  const [activeCorner, setActiveCorner] = useState<CornerKey | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);
  const [canvasDims, setCanvasDims] = useState<{ w: number; h: number }>({ w: 300, h: 400 });

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sourceRgbaRef = useRef<{ data: Uint8ClampedArray; width: number; height: number } | null>(
    null,
  );
  const [imageReady, setImageReady] = useState(false);

  // Decode working preview image once and store raw RGBA for instant filter switching
  useEffect(() => {
    let cancelled = false;
    const mainCanvasNode = canvasRef.current;
    const loupeCanvasNode = loupeCanvasRef.current;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (cancelled) return;
      const maxPreview = 900;
      const scale = Math.min(1, maxPreview / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(16, Math.round(img.naturalWidth * scale));
      const h = Math.max(16, Math.round(img.naturalHeight * scale));

      const tmp = document.createElement('canvas');
      try {
        tmp.width = w;
        tmp.height = h;
        const ctx = tmp.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const raw = ctx.getImageData(0, 0, w, h);
        sourceRgbaRef.current = { data: raw.data, width: w, height: h };
        setCanvasDims({ w, h });
        setImageReady(true);
      } finally {
        releaseCanvas(tmp);
      }
    };
    img.src = photo.workingUrl;

    return () => {
      cancelled = true;
      sourceRgbaRef.current = null;
      releaseCanvas(mainCanvasNode);
      releaseCanvas(loupeCanvasNode);
    };
  }, [photo.workingUrl]);

  // Render live visual filter onto preview canvas
  useEffect(() => {
    const src = sourceRgbaRef.current;
    const canvas = canvasRef.current;
    if (!imageReady || !src || !canvas) return;

    canvas.width = src.width;
    canvas.height = src.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const filtered = applyVisualFilter(src.data, src.width, src.height, filter);
    const copy = new Uint8ClampedArray(filtered.length);
    copy.set(filtered);
    ctx.putImageData(new ImageData(copy, src.width, src.height), 0, 0);
  }, [imageReady, filter]);

  // Render magnifying loupe pixels around active dragged corner
  const drawLoupe = useCallback(
    (cornerKey: CornerKey, nextQuad: CropQuad) => {
      const mainCanvas = canvasRef.current;
      const loupe = loupeCanvasRef.current;
      if (!mainCanvas || !loupe || mainCanvas.width === 0) return;

      const ctx = loupe.getContext('2d');
      if (!ctx) return;

      const pt = nextQuad[cornerKey];
      const srcX = pt.x * mainCanvas.width;
      const srcY = pt.y * mainCanvas.height;
      const sampleSpan = LOUPE_SIZE / LOUPE_ZOOM;

      ctx.clearRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(0, 0, LOUPE_SIZE, LOUPE_SIZE);

      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(
        mainCanvas,
        srcX - sampleSpan / 2,
        srcY - sampleSpan / 2,
        sampleSpan,
        sampleSpan,
        0,
        0,
        LOUPE_SIZE,
        LOUPE_SIZE,
      );

      // Precision crosshair in center of loupe
      const half = LOUPE_SIZE / 2;
      ctx.strokeStyle = 'rgba(29, 92, 229, 0.95)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(half - 16, half);
      ctx.lineTo(half + 16, half);
      ctx.moveTo(half, half - 16);
      ctx.lineTo(half, half + 16);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(half, half, 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2;
      ctx.stroke();
    },
    [],
  );

  useEffect(() => {
    if (activeCorner) {
      drawLoupe(activeCorner, quad);
    }
  }, [activeCorner, quad, drawLoupe]);

  const updateCornerFromPointer = useCallback(
    (corner: CornerKey, clientX: number, clientY: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = clamp((clientX - rect.left) / rect.width, 0, 1);
      const ny = clamp((clientY - rect.top) / rect.height, 0, 1);

      setQuad((prev) => {
        const updated: CropQuad = { ...prev, [corner]: { x: nx, y: ny } };
        return updated;
      });
    },
    [],
  );

  const handlePointerDown = (corner: CornerKey, e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setCropEnabled(true);
    setActiveCorner(corner);
    updateCornerFromPointer(corner, e.clientX, e.clientY);
  };

  const handlePointerMove = (corner: CornerKey, e: React.PointerEvent<HTMLButtonElement>) => {
    if (activeCorner !== corner) return;
    e.preventDefault();
    updateCornerFromPointer(corner, e.clientX, e.clientY);
  };

  const handlePointerUp = (corner: CornerKey, e: React.PointerEvent<HTMLButtonElement>) => {
    if (activeCorner !== corner) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setActiveCorner(null);
  };

  const handleAutoDetect = async () => {
    setIsDetecting(true);
    try {
      const result = await redetectPhotoDocument(photo);
      setQuad(result.quad);
      setCropEnabled(!result.isFullFrame);
    } finally {
      setIsDetecting(false);
    }
  };

  const handleResetFullFrame = () => {
    setQuad({ ...FULL_FRAME_QUAD });
    setCropEnabled(false);
  };

  const handleRotate = () => {
    setRotation((prev) => ((prev + 90) % 360) as 0 | 90 | 180 | 270);
  };

  const handleApply = () => {
    onSave({
      id: photo.id,
      cropEnabled,
      cropQuad: quad,
      filter,
      rotation,
    });
  };

  // Compute loupe screen offset above the finger
  const activePt = activeCorner ? quad[activeCorner] : null;
  const loupeLeftPct = activePt ? clamp(activePt.x * 100, 18, 82) : 50;
  const loupeTopPct = activePt ? (activePt.y < 0.34 ? activePt.y * 100 + 26 : activePt.y * 100 - 26) : 20;

  return (
    <div
      id="crop-editor-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Editor ritaglio e filtri immagine"
      className="fixed inset-0 z-50 flex flex-col"
      style={{ backgroundColor: '#0B0E14', color: '#F8FAFC' }}
    >
      {/* Top Modal Header */}
      <div className="pt-safe px-3 pb-2.5 flex items-center justify-between gap-2 border-b border-white/10">
        <button
          id="btn-crop-close"
          type="button"
          onClick={onClose}
          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-300 active:scale-95 cursor-pointer"
          aria-label="Chiudi editor"
        >
          <X className="w-6 h-6" />
        </button>

        <div className="text-center min-w-0">
          <p className="text-[15px] font-semibold truncate">Ritaglio &amp; Miglioramento</p>
          <p className="text-[11px] text-slate-400">
            {cropEnabled ? 'Trascina i 4 angoli con la lente' : 'Ritaglio disattivato (foto intera)'}
          </p>
        </div>

        <button
          id="btn-crop-apply"
          type="button"
          onClick={handleApply}
          className="min-h-[44px] px-4 rounded-xl font-semibold text-[14px] inline-flex items-center gap-1.5 active:scale-95 cursor-pointer"
          style={{ backgroundColor: 'var(--accent)', color: '#FFFFFF' }}
        >
          <Check className="w-4 h-4" />
          Applica
        </button>
      </div>

      {/* Interactive Canvas & Quad Handles Stage */}
      <div
        ref={stageRef}
        className="flex-1 min-h-0 relative flex items-center justify-center p-4 overflow-hidden select-none"
      >
        <div
          className="relative max-w-full max-h-full flex items-center justify-center"
          style={{
            aspectRatio: `${canvasDims.w} / ${canvasDims.h}`,
          }}
        >
          <canvas
            ref={canvasRef}
            className="block max-w-full max-h-[54dvh] w-auto h-auto rounded-lg shadow-2xl"
          />

          {/* Interactive SVG quadrilateral overlay + dark exterior mask */}
          {cropEnabled && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none rounded-lg"
            >
              <path
                fill="rgba(0, 0, 0, 0.48)"
                fillRule="evenodd"
                d={`M0,0 H100 V100 H0 Z M${quad.topLeft.x * 100},${quad.topLeft.y * 100} L${quad.topRight.x * 100},${quad.topRight.y * 100} L${quad.bottomRight.x * 100},${quad.bottomRight.y * 100} L${quad.bottomLeft.x * 100},${quad.bottomLeft.y * 100} Z`}
              />
              <polygon
                points={`${quad.topLeft.x * 100},${quad.topLeft.y * 100} ${quad.topRight.x * 100},${quad.topRight.y * 100} ${quad.bottomRight.x * 100},${quad.bottomRight.y * 100} ${quad.bottomLeft.x * 100},${quad.bottomLeft.y * 100}`}
                fill="none"
                stroke="#3B82F6"
                strokeWidth="0.9"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}

          {/* 4 Draggable 44x44px Touch Corner Handles */}
          {cropEnabled &&
            CORNER_KEYS.map((cornerKey) => {
              const pt = quad[cornerKey];
              const isDraggingThis = activeCorner === cornerKey;
              return (
                <button
                  key={cornerKey}
                  id={`crop-handle-${cornerKey}`}
                  type="button"
                  onPointerDown={(e) => handlePointerDown(cornerKey, e)}
                  onPointerMove={(e) => handlePointerMove(cornerKey, e)}
                  onPointerUp={(e) => handlePointerUp(cornerKey, e)}
                  onPointerCancel={(e) => handlePointerUp(cornerKey, e)}
                  aria-label={`Maniglia angolo ${CORNER_LABELS[cornerKey]}`}
                  className="absolute -translate-x-1/2 -translate-y-1/2 w-[44px] h-[44px] flex items-center justify-center touch-none cursor-move"
                  style={{
                    left: `${pt.x * 100}%`,
                    top: `${pt.y * 100}%`,
                  }}
                >
                  <span
                    className="block rounded-full border-2 border-white shadow-lg transition-transform"
                    style={{
                      width: isDraggingThis ? '24px' : '20px',
                      height: isDraggingThis ? '24px' : '20px',
                      backgroundColor: isDraggingThis ? '#60A5FA' : '#2563EB',
                    }}
                  />
                </button>
              );
            })}

          {/* Magnifying Precision Loupe above active corner */}
          {cropEnabled && activeCorner && (
            <div
              id="crop-magnifier-loupe"
              className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 flex flex-col items-center gap-1 z-20"
              style={{
                left: `${loupeLeftPct}%`,
                top: `${clamp(loupeTopPct, 14, 86)}%`,
              }}
            >
              <div className="rounded-full overflow-hidden border-[3px] border-white shadow-2xl">
                <canvas
                  ref={loupeCanvasRef}
                  width={LOUPE_SIZE}
                  height={LOUPE_SIZE}
                  className="block"
                />
              </div>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-900/90 text-white border border-white/15">
                {CORNER_LABELS[activeCorner]}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Controls Drawer */}
      <div className="px-4 pt-3 pb-safe bg-[#141923] border-t border-white/10 space-y-3">
        {/* Crop toggle + quick tools */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <label className="min-h-[44px] inline-flex items-center gap-2.5 text-[14px] font-medium cursor-pointer">
            <input
              id="toggle-single-photo-crop"
              type="checkbox"
              checked={cropEnabled}
              onChange={(e) => setCropEnabled(e.target.checked)}
              className="w-5 h-5 accent-blue-500 rounded cursor-pointer"
            />
            Ritaglio attivo
          </label>

          <div className="flex items-center gap-1.5">
            <button
              id="btn-crop-autodetect"
              type="button"
              disabled={isDetecting}
              onClick={handleAutoDetect}
              className="min-h-[44px] px-3 rounded-xl bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 active:scale-95 cursor-pointer disabled:opacity-50"
            >
              <Scan className="w-4 h-4" />
              {isDetecting ? 'Rilevo...' : 'Auto-Bordi'}
            </button>

            <button
              id="btn-crop-reset"
              type="button"
              onClick={handleResetFullFrame}
              className="min-h-[44px] px-3 rounded-xl bg-white/10 text-[13px] font-medium inline-flex items-center gap-1.5 active:scale-95 cursor-pointer"
              title="Foto intera"
            >
              <Maximize2 className="w-4 h-4" />
              Intera
            </button>

            <button
              id="btn-crop-rotate"
              type="button"
              onClick={handleRotate}
              className="min-w-[44px] min-h-[44px] rounded-xl bg-white/10 flex items-center justify-center active:scale-95 cursor-pointer"
              aria-label={`Ruota 90 gradi (attuale ${rotation} gradi)`}
              title={`Ruota (${rotation}°)`}
            >
              <RotateCw className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 4 Visual Profiles */}
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
            <Sparkles className="w-3.5 h-3.5" />
            Profilo Visivo
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {FILTER_OPTIONS.map((opt) => {
              const selected = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  id={`btn-editor-filter-${opt.id}`}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className="min-h-[44px] px-2.5 rounded-xl text-[13px] font-semibold transition-all active:scale-95 cursor-pointer"
                  style={{
                    backgroundColor: selected ? 'var(--accent)' : 'rgba(255,255,255,0.08)',
                    color: selected ? '#FFFFFF' : '#CBD5E1',
                  }}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
