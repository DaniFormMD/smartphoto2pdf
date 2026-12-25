import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  Scissors,
  Share2,
  X,
} from 'lucide-react';
import { formatBytes, createTrackedObjectUrl, revokeTrackedObjectUrl } from '../lib/memoryGuard';
import { buildZipArchive } from '../lib/miniZip';
import {
  buildFixedChunkRanges,
  buildRangesFromCutPoints,
  inspectExistingPdf,
  parseManualRanges,
  splitExistingPdfBytes,
  splitPhotosIntoPdfs,
  type ExistingPdfInspection,
} from '../lib/pdfSplitter';
import {
  sharePreparedPdfFile,
  supportsNativeFileShare,
  triggerBlobDownload,
} from '../lib/shareExport';
import { detectChaptersFromPhotos } from '../lib/smartOrderEngine';
import type { ChapterSegment, PdfConfig, PhotoItem, SplitPartOutput } from '../types';

type SplitSource = 'photos' | 'pdf-file';
type SplitMode = 'auto' | 'manual';
type ManualSubMode = 'scissors' | 'ranges' | 'every-n';

interface SplitPartView extends SplitPartOutput {
  blobUrl: string;
}

interface SplitPdfSheetProps {
  isOpen: boolean;
  photos: PhotoItem[];
  detectedChapters: ChapterSegment[];
  config: PdfConfig;
  onClose: () => void;
  onNotify: (kind: 'info' | 'success' | 'error', message: string) => void;
}

export function SplitPdfSheet({
  isOpen,
  photos,
  detectedChapters,
  config,
  onClose,
  onNotify,
}: SplitPdfSheetProps) {
  const [sourceChoice, setSourceChoice] = useState<SplitSource | null>(null);
  const [mode, setMode] = useState<SplitMode>('auto');
  const [manualSubMode, setManualSubMode] = useState<ManualSubMode>('scissors');

  // Uploaded existing PDF state
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfInfo, setPdfInfo] = useState<ExistingPdfInspection | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);

  // User edits layered over derived defaults (eliminates cascading useEffect setState)
  const [chapterEdits, setChapterEdits] = useState<ChapterSegment[] | null>(null);
  const [cutAfterEdits, setCutAfterEdits] = useState<number[] | null>(null);
  const [manualRangesEdit, setManualRangesEdit] = useState<string | null>(null);
  const [everyN, setEveryN] = useState(5);

  // Split execution & output results
  const [isSplitting, setIsSplitting] = useState(false);
  const [splitProgressMsg, setSplitProgressMsg] = useState('');
  const [results, setResults] = useState<SplitPartView[]>([]);
  const [zipUrl, setZipUrl] = useState<string | null>(null);
  const [zipFileName, setZipFileName] = useState('PDF_MST_Capitoli.zip');

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<SplitPartView[]>([]);
  const zipUrlRef = useRef<string | null>(null);
  const canShare = useMemo(() => supportsNativeFileShare(), []);

  useEffect(() => {
    resultsRef.current = results;
    zipUrlRef.current = zipUrl;
  }, [results, zipUrl]);

  useEffect(() => {
    return () => {
      for (const item of resultsRef.current) revokeTrackedObjectUrl(item.blobUrl);
      if (zipUrlRef.current) revokeTrackedObjectUrl(zipUrlRef.current);
    };
  }, []);

  const source: SplitSource = sourceChoice ?? (photos.length > 0 ? 'photos' : 'pdf-file');
  const totalPages = source === 'photos' ? photos.length : (pdfInfo?.pageCount ?? 0);

  const baseAutoChapters = useMemo<ChapterSegment[]>(() => {
    if (source === 'photos') {
      if (photos.length === 0) return [];
      return detectedChapters.length > 0 ? detectedChapters : detectChaptersFromPhotos(photos);
    }
    return pdfInfo?.suggestedChapters ?? [];
  }, [source, photos, detectedChapters, pdfInfo]);

  const customChapters = chapterEdits ?? baseAutoChapters;
  const defaultMid = Math.max(1, Math.floor(totalPages / 2));
  const cutAfterPages = cutAfterEdits ?? (totalPages >= 2 ? [defaultMid] : []);
  const manualRangesText =
    manualRangesEdit ??
    (totalPages >= 2 ? `1-${defaultMid}, ${defaultMid + 1}-${totalPages}` : totalPages === 1 ? '1-1' : '');

  // Deterministic cleanup of generated split ObjectURLs
  const clearResults = () => {
    setResults((prev) => {
      for (const item of prev) revokeTrackedObjectUrl(item.blobUrl);
      return [];
    });
    setZipUrl((prev) => {
      if (prev) revokeTrackedObjectUrl(prev);
      return null;
    });
  };

  const resetEditsForSource = (nextSource: SplitSource) => {
    setSourceChoice(nextSource);
    setChapterEdits(null);
    setCutAfterEdits(null);
    setManualRangesEdit(null);
    clearResults();
  };

  if (!isOpen) return null;

  const handleUploadPdf = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setIsLoadingPdf(true);
    clearResults();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectExistingPdf(bytes, file.name);
      setPdfBytes(bytes);
      setPdfInfo(info);
      setSourceChoice('pdf-file');
      setChapterEdits(null);
      setCutAfterEdits(null);
      setManualRangesEdit(null);
      onNotify('success', `PDF caricato: ${info.pageCount} pagine · ${formatBytes(info.sizeBytes)}`);
    } catch {
      onNotify('error', 'Impossibile leggere il file PDF selezionato.');
    } finally {
      setIsLoadingPdf(false);
    }
  };

  const toggleCutAfter = (pageNum: number) => {
    const current = cutAfterPages;
    const next = current.includes(pageNum)
      ? current.filter((p) => p !== pageNum)
      : [...current, pageNum].sort((a, b) => a - b);
    setCutAfterEdits(next);
  };

  const updateChapterField = (
    idx: number,
    patch: Partial<Pick<ChapterSegment, 'title' | 'startPage' | 'endPage'>>,
  ) => {
    setChapterEdits(customChapters.map((ch, i) => (i === idx ? { ...ch, ...patch } : ch)));
  };

  // Compute active target segments for preview & execution
  const manualRangeCheck =
    mode === 'manual' && manualSubMode === 'ranges'
      ? parseManualRanges(manualRangesText, totalPages)
      : { segments: [] as ChapterSegment[], error: null as string | null };

  const activeSegments: ChapterSegment[] = (() => {
    if (totalPages <= 0) return [];
    if (mode === 'auto') return customChapters;
    if (manualSubMode === 'scissors') return buildRangesFromCutPoints(totalPages, cutAfterPages);
    if (manualSubMode === 'ranges') return manualRangeCheck.segments;
    return buildFixedChunkRanges(totalPages, everyN);
  })();

  const handleExecuteSplit = async () => {
    if (activeSegments.length === 0) {
      onNotify('error', manualRangeCheck.error ?? 'Definisci almeno una parte da estrarre.');
      return;
    }

    setIsSplitting(true);
    clearResults();
    setSplitProgressMsg('Preparazione taglio PDF...');

    try {
      let parts: SplitPartOutput[];

      if (source === 'photos') {
        parts = await splitPhotosIntoPdfs(photos, activeSegments, config, {
          onProgress: (p) => setSplitProgressMsg(p.message),
        });
      } else {
        if (!pdfBytes || !pdfInfo) {
          throw new Error('Carica prima un file PDF.');
        }
        const baseName = pdfInfo.fileName.replace(/\.pdf$/i, '') || 'PDF_MST';
        parts = await splitExistingPdfBytes(pdfBytes, activeSegments, baseName, (cur, tot) => {
          setSplitProgressMsg(`Estrazione capitolo ${cur}/${tot}...`);
        });
      }

      const views: SplitPartView[] = parts.map((part) => {
        const copy = new Uint8Array(part.bytes.byteLength);
        copy.set(part.bytes);
        const blobUrl = createTrackedObjectUrl(new Blob([copy], { type: 'application/pdf' }));
        return { ...part, blobUrl };
      });

      setResults(views);

      if (views.length > 1) {
        const zipBytes = buildZipArchive(
          views.map((v) => ({ name: v.fileName, bytes: v.bytes })),
        );
        const safeZip = new Uint8Array(zipBytes.byteLength);
        safeZip.set(zipBytes);
        const url = createTrackedObjectUrl(new Blob([safeZip], { type: 'application/zip' }));
        const archiveName =
          source === 'pdf-file' && pdfInfo
            ? `${pdfInfo.fileName.replace(/\.pdf$/i, '')}_Capitoli.zip`
            : `${(config.metadata.title.trim() || 'PDF_MST').replace(/\s+/g, '_')}_Capitoli.zip`;
        setZipUrl(url);
        setZipFileName(archiveName);
      }

      onNotify('success', `Creati ${views.length} file PDF separati pronti al salvataggio.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante il taglio del PDF.';
      onNotify('error', msg);
    } finally {
      setIsSplitting(false);
      setSplitProgressMsg('');
    }
  };

  const handleSharePart = (part: SplitPartView) => {
    const copy = new Uint8Array(part.bytes.byteLength);
    copy.set(part.bytes);
    const file = new File([copy], part.fileName, { type: 'application/pdf' });
    void sharePreparedPdfFile(file, part.title).then((res) => {
      if (res.method === 'fallback-ui') {
        triggerBlobDownload(part.bytes, part.fileName, part.blobUrl);
      }
    });
  };

  return (
    <div
      id="split-pdf-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Taglia PDF per capitoli o manualmente"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[90dvh] rounded-t-xl flex flex-col overflow-hidden">
        {/* Header */}
        <div
          className="px-4 pt-2.5 pb-3 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-10 h-1 mx-auto mb-2.5"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[19px] font-bold tracking-tight flex items-center gap-2">
                <Scissors className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                Taglia PDF
              </h2>
              <p className="font-mono-index text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                PER CAPITOLI / CONTESTO OPPURE MANUALE · 100% ON-DEVICE
              </p>
            </div>
            <button
              id="btn-split-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-md flex items-center justify-center cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
              aria-label="Chiudi Taglia PDF"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Source Switcher: Loaded Photos vs Existing PDF File */}
          <div
            className="grid grid-cols-2 border rounded-md overflow-hidden mt-3"
            style={{ borderColor: 'var(--border-strong)' }}
          >
            <button
              id="btn-split-source-photos"
              type="button"
              onClick={() => resetEditsForSource('photos')}
              className="min-h-[42px] px-2 text-[12px] font-semibold cursor-pointer"
              style={{
                backgroundColor: source === 'photos' ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                color: source === 'photos' ? 'var(--ink-btn-text)' : 'var(--text-primary)',
              }}
            >
              Foto caricate ({photos.length})
            </button>
            <button
              id="btn-split-source-file"
              type="button"
              onClick={() => resetEditsForSource('pdf-file')}
              className="min-h-[42px] px-2 text-[12px] font-semibold border-l cursor-pointer"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: source === 'pdf-file' ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                color: source === 'pdf-file' ? 'var(--ink-btn-text)' : 'var(--text-primary)',
              }}
            >
              File PDF esistente
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-4">
          <input
            ref={pdfInputRef}
            id="input-split-existing-pdf"
            type="file"
            accept="application/pdf,.pdf"
            className="sr-only"
            onChange={(e) => {
              void handleUploadPdf(e.target.files);
              e.target.value = '';
            }}
          />

          {/* Existing PDF Loader */}
          {source === 'pdf-file' && (
            <div
              className="p-3.5 rounded-md border space-y-2"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold truncate">
                    {pdfInfo ? pdfInfo.fileName : 'Seleziona un PDF dal dispositivo'}
                  </p>
                  <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {pdfInfo
                      ? `${pdfInfo.pageCount} PAGINE · ${formatBytes(pdfInfo.sizeBytes)} · ${pdfInfo.detectionSummary}`
                      : 'Taglio lossless istantaneo tramite pdf-lib (supporta file pesanti)'}
                  </p>
                </div>
                <button
                  id="btn-pick-existing-pdf"
                  type="button"
                  disabled={isLoadingPdf}
                  onClick={() => pdfInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                >
                  {isLoadingPdf ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileUp className="w-4 h-4" />
                  )}
                  {pdfInfo ? 'Cambia PDF' : 'Carica PDF'}
                </button>
              </div>
            </div>
          )}

          {totalPages === 0 ? (
            <p className="text-[13px] py-4 text-center" style={{ color: 'var(--text-muted)' }}>
              {source === 'photos'
                ? 'Aggiungi almeno una foto nella schermata principale oppure carica un file PDF esistente qui sopra.'
                : 'Carica un file .pdf dal pulsante qui sopra per rilevare i capitoli o tagliarlo manualmente.'}
            </p>
          ) : (
            <>
              {/* Split Mode Switcher: Auto Chapters/Context vs Manual */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  id="btn-split-mode-auto"
                  type="button"
                  onClick={() => setMode('auto')}
                  className="min-h-[44px] px-3 rounded-md text-[13px] font-semibold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: mode === 'auto' ? 'var(--accent)' : 'var(--bg-canvas)',
                    color: mode === 'auto' ? '#FAF8F4' : 'var(--text-primary)',
                    borderColor: mode === 'auto' ? 'var(--accent)' : 'var(--border-strong)',
                  }}
                >
                  <BookOpen className="w-4 h-4 shrink-0" />
                  Capitoli / Contesto
                </button>

                <button
                  id="btn-split-mode-manual"
                  type="button"
                  onClick={() => setMode('manual')}
                  className="min-h-[44px] px-3 rounded-md text-[13px] font-semibold border inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{
                    backgroundColor: mode === 'manual' ? 'var(--accent)' : 'var(--bg-canvas)',
                    color: mode === 'manual' ? '#FAF8F4' : 'var(--text-primary)',
                    borderColor: mode === 'manual' ? 'var(--accent)' : 'var(--border-strong)',
                  }}
                >
                  <Scissors className="w-4 h-4 shrink-0" />
                  Taglio Manuale
                </button>
              </div>

              {/* AUTO CHAPTERS / CONTEXT VIEW */}
              {mode === 'auto' && (
                <div className="space-y-2.5">
                  <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                    Capitoli/sezioni rilevati automaticamente (puoi modificare i titoli e gli
                    intervalli pagina prima di tagliare):
                  </p>
                  <div className="space-y-2">
                    {customChapters.map((ch, idx) => (
                      <div
                        key={ch.id}
                        className="p-2.5 rounded-md border space-y-2"
                        style={{
                          borderColor: 'var(--border-hairline)',
                          backgroundColor: 'var(--bg-canvas)',
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono-index text-[11px] font-bold px-1.5 py-0.5 rounded-sm surface-subtle">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <input
                            type="text"
                            value={ch.title}
                            onChange={(e) => updateChapterField(idx, { title: e.target.value })}
                            className="flex-1 min-h-[38px] px-2.5 rounded-sm text-[13px] font-medium border"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-hairline)',
                            }}
                            aria-label={`Titolo capitolo ${idx + 1}`}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[12px] flex-wrap">
                          <span style={{ color: 'var(--text-muted)' }}>{ch.reason}</span>
                          <div className="flex items-center gap-1.5 font-mono-index">
                            <label className="text-[11px]">Da</label>
                            <input
                              type="number"
                              min={1}
                              max={totalPages}
                              value={ch.startPage}
                              onChange={(e) =>
                                updateChapterField(idx, {
                                  startPage: Math.max(1, Math.min(totalPages, Number(e.target.value) || 1)),
                                })
                              }
                              className="w-14 min-h-[36px] px-1.5 rounded-sm text-center border"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-hairline)',
                              }}
                            />
                            <label className="text-[11px]">a</label>
                            <input
                              type="number"
                              min={ch.startPage}
                              max={totalPages}
                              value={ch.endPage}
                              onChange={(e) =>
                                updateChapterField(idx, {
                                  endPage: Math.max(
                                    ch.startPage,
                                    Math.min(totalPages, Number(e.target.value) || totalPages),
                                  ),
                                })
                              }
                              className="w-14 min-h-[36px] px-1.5 rounded-sm text-center border"
                              style={{
                                backgroundColor: 'var(--bg-surface)',
                                borderColor: 'var(--border-hairline)',
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* MANUAL MODE VIEW */}
              {mode === 'manual' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'scissors', label: 'Forbici ✂️' },
                        { id: 'ranges', label: 'Intervalli' },
                        { id: 'every-n', label: 'Ogni N pag.' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        id={`btn-manual-sub-${sub.id}`}
                        type="button"
                        onClick={() => setManualSubMode(sub.id)}
                        className="min-h-[40px] px-2 rounded-sm text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor:
                            manualSubMode === sub.id ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color:
                            manualSubMode === sub.id ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {manualSubMode === 'scissors' && (
                    <div className="space-y-2">
                      <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                        Tocca le forbici tra una pagina e la successiva per inserire un punto di
                        taglio:
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap max-h-[200px] overflow-y-auto p-2 rounded-md border" style={{ borderColor: 'var(--border-hairline)' }}>
                        {Array.from({ length: Math.min(totalPages, 120) }, (_, i) => {
                          const pageNum = i + 1;
                          const isCut = cutAfterPages.includes(pageNum);
                          return (
                            <div key={pageNum} className="inline-flex items-center gap-1">
                              <span className="font-mono-index text-[12px] font-semibold px-2 py-1.5 rounded-sm surface-subtle">
                                {String(pageNum).padStart(2, '0')}
                              </span>
                              {pageNum < totalPages && (
                                <button
                                  type="button"
                                  onClick={() => toggleCutAfter(pageNum)}
                                  aria-pressed={isCut}
                                  aria-label={`Taglia dopo pagina ${pageNum}`}
                                  className="min-w-[34px] min-h-[34px] rounded-sm flex items-center justify-center border cursor-pointer"
                                  style={{
                                    backgroundColor: isCut ? 'var(--accent)' : 'transparent',
                                    color: isCut ? '#FAF8F4' : 'var(--text-muted)',
                                    borderColor: isCut ? 'var(--accent)' : 'var(--border-hairline)',
                                  }}
                                >
                                  <Scissors className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {totalPages > 120 && (
                          <p className="text-[11px] w-full mt-1" style={{ color: 'var(--text-muted)' }}>
                            Documento esteso ({totalPages} pag.): per tagli oltre pagina 120 usa
                            &quot;Intervalli&quot; o &quot;Ogni N pag.&quot;.
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {manualSubMode === 'ranges' && (
                    <div className="space-y-1.5">
                      <label htmlFor="input-manual-ranges" className="block text-[12px] font-semibold">
                        Intervalli (puoi dare anche un nome con i due punti)
                      </label>
                      <input
                        id="input-manual-ranges"
                        type="text"
                        value={manualRangesText}
                        onChange={(e) => setManualRangesEdit(e.target.value)}
                        placeholder="Es. Copertina: 1, Cap1: 2-5, Cap2: 6-10"
                        className="w-full min-h-[44px] px-3 rounded-md font-mono-index text-[13px] border"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-strong)',
                        }}
                      />
                      {manualRangeCheck.error && (
                        <p className="text-[12px] font-medium" style={{ color: 'var(--danger)' }}>
                          {manualRangeCheck.error}
                        </p>
                      )}
                    </div>
                  )}

                  {manualSubMode === 'every-n' && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[13px] font-semibold">
                        <label htmlFor="slider-every-n">Pagine per singolo PDF</label>
                        <span className="font-mono-index">{everyN} pag./file</span>
                      </div>
                      <input
                        id="slider-every-n"
                        type="range"
                        min={1}
                        max={Math.max(2, Math.min(100, totalPages))}
                        value={Math.min(everyN, Math.max(1, totalPages))}
                        onChange={(e) => setEveryN(Number(e.target.value))}
                        className="touch-slider"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Split Summary + Execute Button */}
              <div
                className="p-3 rounded-md border flex items-center justify-between gap-3 flex-wrap"
                style={{
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-canvas)',
                }}
              >
                <div className="text-[12px]">
                  <span className="font-semibold">
                    Risultato: {activeSegments.length}{' '}
                    {activeSegments.length === 1 ? 'file PDF' : 'file PDF separati'}
                  </span>
                  <p className="font-mono-index text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {activeSegments
                      .slice(0, 4)
                      .map((s) => `${s.startPage}-${s.endPage}`)
                      .join(' · ')}
                    {activeSegments.length > 4 ? ` · +${activeSegments.length - 4}` : ''}
                  </p>
                </div>

                <button
                  id="btn-execute-split"
                  type="button"
                  disabled={isSplitting || activeSegments.length === 0}
                  onClick={handleExecuteSplit}
                  className="min-h-[46px] px-4 rounded-md font-bold text-[13px] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                >
                  {isSplitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {splitProgressMsg || 'Taglio...'}
                    </>
                  ) : (
                    <>
                      <Scissors className="w-4 h-4" />
                      Genera {activeSegments.length} PDF
                    </>
                  )}
                </button>
              </div>
            </>
          )}

          {/* Split Output Results */}
          {results.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--border-strong)' }}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  className="text-[13px] font-bold inline-flex items-center gap-1.5"
                  style={{ color: 'var(--success)' }}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {results.length} PDF pronti
                </span>

                {zipUrl && (
                  <a
                    id="btn-download-split-zip"
                    href={zipUrl}
                    download={zipFileName}
                    className="min-h-[44px] px-3.5 rounded-md font-bold text-[13px] inline-flex items-center gap-1.5 no-underline"
                    style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                  >
                    <Archive className="w-4 h-4" />
                    Scarica tutti (.zip)
                  </a>
                )}
              </div>

              <div className="space-y-2">
                {results.map((part, idx) => (
                  <div
                    key={part.id}
                    data-testid={`split-result-${idx}`}
                    className="p-2.5 rounded-md border flex items-center justify-between gap-2"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      backgroundColor: 'var(--bg-canvas)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-[13px] font-semibold truncate">{part.title}</p>
                      <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        PAG. {part.startPage}–{part.endPage} ({part.pageCount}) ·{' '}
                        {formatBytes(part.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        id={`btn-download-split-part-${idx}`}
                        href={part.blobUrl}
                        download={part.fileName}
                        className="min-h-[42px] px-3 rounded-sm text-[12px] font-semibold inline-flex items-center gap-1 no-underline"
                        style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF
                      </a>
                      {canShare && (
                        <button
                          type="button"
                          onClick={() => handleSharePart(part)}
                          className="min-w-[42px] min-h-[42px] rounded-sm flex items-center justify-center border cursor-pointer"
                          style={{ borderColor: 'var(--border-strong)' }}
                          aria-label={`Condividi ${part.title}`}
                        >
                          <Share2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
