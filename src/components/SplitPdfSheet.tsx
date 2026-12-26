import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  MessageSquareText,
  ScanText,
  Scissors,
  SendHorizontal,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { formatBytes, createTrackedObjectUrl, revokeTrackedObjectUrl } from '../lib/memoryGuard';
import { buildZipArchive } from '../lib/miniZip';
import { scanScannedPdfBookWithOcr } from '../lib/pdfBookAnalyzer';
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
import {
  buildBookWelcomeMessage,
  buildInitialChatQuickReplies,
  processSplitChatMessage,
} from '../lib/splitChatEngine';
import type { ChapterSegment, PdfConfig, PhotoItem, SplitPartOutput } from '../types';

type SplitSource = 'photos' | 'pdf-file';
type SplitMode = 'chat' | 'auto' | 'manual';
type ManualSubMode = 'scissors' | 'ranges' | 'every-n';

interface SplitPartView extends SplitPartOutput {
  blobUrl: string;
}

interface ChatMessage {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  matchedSegments?: ChapterSegment[] | null;
}

interface SplitPdfSheetProps {
  isOpen: boolean;
  photos: PhotoItem[];
  detectedChapters: ChapterSegment[];
  config: PdfConfig;
  onClose: () => void;
  onNotify: (kind: 'info' | 'success' | 'error', message: string) => void;
}

/** Render simple **bold** and *italic* markers safely without dangerouslySetInnerHTML */
function renderFormattedChatLine(line: string, lineIdx: number) {
  const parts = line.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g);
  return (
    <span key={lineIdx} className="block">
      {parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
          return (
            <strong key={i} className="font-bold">
              {part.slice(2, -2)}
            </strong>
          );
        }
        if (part.startsWith('*') && part.endsWith('*')) {
          return (
            <em key={i} className="italic opacity-90">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </span>
  );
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
  const [mode, setMode] = useState<SplitMode>('chat');
  const [manualSubMode, setManualSubMode] = useState<ManualSubMode>('scissors');

  // Uploaded existing PDF state
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfInfo, setPdfInfo] = useState<ExistingPdfInspection | null>(null);
  const [isLoadingPdf, setIsLoadingPdf] = useState(false);
  const [loadProgressMsg, setLoadProgressMsg] = useState('');
  const [isScanningOcrBook, setIsScanningOcrBook] = useState(false);
  const [ocrScanProgress, setOcrScanProgress] = useState('');
  const ocrAbortRef = useRef<AbortController | null>(null);

  // User edits layered over derived defaults
  const [chapterEdits, setChapterEdits] = useState<ChapterSegment[] | null>(null);
  const [cutAfterEdits, setCutAfterEdits] = useState<number[] | null>(null);
  const [manualRangesEdit, setManualRangesEdit] = useState<string | null>(null);
  const [everyN, setEveryN] = useState(5);

  // Interactive Chat state
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [customQuickReplies, setCustomQuickReplies] = useState<string[] | null>(null);

  // Split execution & output results
  const [isSplitting, setIsSplitting] = useState(false);
  const [splitProgressMsg, setSplitProgressMsg] = useState('');
  const [results, setResults] = useState<SplitPartView[]>([]);
  const [zipUrl, setZipUrl] = useState<string | null>(null);
  const [zipFileName, setZipFileName] = useState('PDF_MST_Capitoli.zip');

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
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
  const activeFileName =
    source === 'pdf-file' && pdfInfo
      ? pdfInfo.fileName
      : config.metadata.title.trim() || 'Fascicolo Foto';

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

  const welcomeMessage = useMemo<ChatMessage | null>(() => {
    if (totalPages === 0) return null;
    return {
      id: `welcome-${source}-${activeFileName}-${totalPages}`,
      role: 'assistant',
      text: buildBookWelcomeMessage(
        activeFileName,
        totalPages,
        baseAutoChapters,
        source === 'pdf-file' ? (pdfInfo?.bookAnalysis ?? null) : null,
      ),
    };
  }, [totalPages, source, activeFileName, baseAutoChapters, pdfInfo]);

  const visibleMessages = useMemo<ChatMessage[]>(() => {
    const base = welcomeMessage ? [welcomeMessage] : [];
    return [...base, ...chatHistory];
  }, [welcomeMessage, chatHistory]);

  const quickReplies =
    customQuickReplies ??
    buildInitialChatQuickReplies(
      baseAutoChapters,
      source === 'pdf-file' ? Boolean(pdfInfo?.bookAnalysis?.hasDigitalText) : false,
    );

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
    setChatHistory([]);
    setCustomQuickReplies(null);
    clearResults();
  };

  if (!isOpen) return null;

  const handleUploadPdf = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setIsLoadingPdf(true);
    setLoadProgressMsg('Lettura struttura e testo del libro...');
    clearResults();
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectExistingPdf(bytes, file.name, (_done, _total, msg) => {
        setLoadProgressMsg(msg);
      });
      setPdfBytes(bytes);
      setPdfInfo(info);
      setSourceChoice('pdf-file');
      setChapterEdits(null);
      setCutAfterEdits(null);
      setManualRangesEdit(null);
      setChatHistory([]);
      setCustomQuickReplies(null);
      onNotify(
        'success',
        `Analizzato ${info.fileName}: ${info.pageCount} pag. · ${info.suggestedChapters.length} sezioni rilevate`,
      );
    } catch {
      onNotify('error', 'Impossibile leggere il file PDF selezionato.');
    } finally {
      setIsLoadingPdf(false);
      setLoadProgressMsg('');
    }
  };

  const handleScanScannedBookWithOcr = async () => {
    if (!pdfBytes || !pdfInfo || isScanningOcrBook) return;
    const ctrl = new AbortController();
    ocrAbortRef.current = ctrl;
    setIsScanningOcrBook(true);
    setOcrScanProgress('Avvio lettura OCR indice e capitoli...');
    try {
      const scannedAnalysis = await scanScannedPdfBookWithOcr(
        pdfBytes,
        config.ocr.language === 'eng' ? 'eng' : 'ita+eng',
        (pct, msg) => setOcrScanProgress(`${pct}% · ${msg}`),
        ctrl.signal,
      );
      setPdfInfo((prev) =>
        prev
          ? {
              ...prev,
              suggestedChapters: scannedAnalysis.chapters,
              detectionSummary: scannedAnalysis.summary,
              bookAnalysis: scannedAnalysis,
            }
          : prev,
      );
      setChapterEdits(null);
      setChatHistory([]);
      setCustomQuickReplies(null);
      onNotify(
        'success',
        `OCR completato: rilevate ${scannedAnalysis.chapters.length} sezioni nel libro scansionato.`,
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Errore durante la lettura OCR del PDF.',
      );
    } finally {
      setIsScanningOcrBook(false);
      setOcrScanProgress('');
      ocrAbortRef.current = null;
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

  const removeChapterAt = (idx: number) => {
    setChapterEdits(customChapters.filter((_, i) => i !== idx));
  };

  const executeSplitForSegments = async (targetSegments: readonly ChapterSegment[]) => {
    if (targetSegments.length === 0) {
      onNotify('error', 'Definisci almeno un capitolo o intervallo da estrarre.');
      return;
    }

    setIsSplitting(true);
    clearResults();
    setSplitProgressMsg('Preparazione taglio PDF...');

    try {
      let parts: SplitPartOutput[];

      if (source === 'photos') {
        parts = await splitPhotosIntoPdfs(photos, targetSegments, config, {
          onProgress: (p) => setSplitProgressMsg(p.message),
        });
      } else {
        if (!pdfBytes || !pdfInfo) {
          throw new Error('Carica prima un file PDF.');
        }
        const baseName = pdfInfo.fileName.replace(/\.pdf$/i, '') || 'PDF_MST';
        parts = await splitExistingPdfBytes(pdfBytes, targetSegments, baseName, (cur, tot) => {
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

      onNotify(
        'success',
        views.length === 1
          ? `PDF "${views[0]!.title}" pronto al download.`
          : `Creati ${views.length} PDF separati pronti al salvataggio.`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante il taglio del PDF.';
      onNotify('error', msg);
    } finally {
      setIsSplitting(false);
      setSplitProgressMsg('');
    }
  };

  const handleSendChat = (overrideText?: string) => {
    const prompt = (overrideText ?? chatInput).trim();
    if (!prompt || totalPages === 0) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      text: prompt,
    };

    const response = processSplitChatMessage(prompt, {
      fileName: activeFileName,
      totalPages,
      detectedChapters: baseAutoChapters,
      currentSelection: customChapters,
      bookAnalysis: source === 'pdf-file' ? (pdfInfo?.bookAnalysis ?? null) : null,
    });

    const assistantMsg: ChatMessage = {
      id: `a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'assistant',
      text: response.reply,
      matchedSegments: response.segments,
    };

    setChatHistory((prev) => [...prev, userMsg, assistantMsg]);
    setCustomQuickReplies(response.quickReplies);
    setChatInput('');

    window.setTimeout(() => {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 40);

    if (response.segments && response.segments.length > 0) {
      setChapterEdits(response.segments);
      if (response.autoExecute) {
        void executeSplitForSegments(response.segments);
      }
    }
  };

  // Compute active target segments for preview & execution
  const manualRangeCheck =
    mode === 'manual' && manualSubMode === 'ranges'
      ? parseManualRanges(manualRangesText, totalPages)
      : { segments: [] as ChapterSegment[], error: null as string | null };

  const activeSegments: ChapterSegment[] = (() => {
    if (totalPages <= 0) return [];
    if (mode === 'chat' || mode === 'auto') return customChapters;
    if (manualSubMode === 'scissors') return buildRangesFromCutPoints(totalPages, cutAfterPages);
    if (manualSubMode === 'ranges') return manualRangeCheck.segments;
    return buildFixedChunkRanges(totalPages, everyN);
  })();

  const handleExecuteSplit = () => {
    if (activeSegments.length === 0) {
      onNotify('error', manualRangeCheck.error ?? 'Definisci almeno una parte da estrarre.');
      return;
    }
    void executeSplitForSegments(activeSegments);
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
      aria-label="Taglia PDF con chat per capitoli, contesto o intervalli"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[92dvh] rounded-t-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div
          className="px-4 pt-3 pb-3 border-b"
          style={{ borderColor: 'var(--border-hairline)' }}
        >
          <div
            className="w-10 h-1 rounded-full mx-auto mb-3"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[20px] font-bold tracking-tight flex items-center gap-2 leading-tight">
                <Scissors className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                Taglia PDF Intelligente
              </h2>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Chiedi in chat quali capitoli o argomenti estrarre, oppure taglia a mano
              </p>
            </div>
            <button
              id="btn-split-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
              aria-label="Chiudi Taglia PDF"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Source Switcher: Loaded Photos vs Existing PDF File */}
          <div
            className="grid grid-cols-2 gap-1 p-1 rounded-xl border mt-3"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            <button
              id="btn-split-source-photos"
              type="button"
              onClick={() => resetEditsForSource('photos')}
              className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors"
              style={{
                backgroundColor: source === 'photos' ? 'var(--ink-btn)' : 'transparent',
                color: source === 'photos' ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
              }}
            >
              Foto/File caricati ({photos.length})
            </button>
            <button
              id="btn-split-source-file"
              type="button"
              onClick={() => resetEditsForSource('pdf-file')}
              className="min-h-[38px] px-2 rounded-lg text-[12px] font-semibold cursor-pointer transition-colors"
              style={{
                backgroundColor: source === 'pdf-file' ? 'var(--ink-btn)' : 'transparent',
                color: source === 'pdf-file' ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
              }}
            >
              Libro / File PDF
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
              className="p-3.5 rounded-xl border space-y-2"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold truncate">
                    {pdfInfo ? pdfInfo.fileName : 'Carica un libro o documento PDF'}
                  </p>
                  <p className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                    {isLoadingPdf
                      ? loadProgressMsg || 'Analisi testo e capitoli...'
                      : pdfInfo
                        ? `${pdfInfo.pageCount} pagine · ${formatBytes(pdfInfo.sizeBytes)} · ${pdfInfo.detectionSummary}`
                        : 'Legge capitoli, indici e contesto di tutto il libro direttamente sul telefono'}
                  </p>
                </div>
                <button
                  id="btn-pick-existing-pdf"
                  type="button"
                  disabled={isLoadingPdf}
                  onClick={() => pdfInputRef.current?.click()}
                  className="min-h-[42px] px-3.5 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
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

              {pdfInfo && pdfInfo.bookAnalysis && !pdfInfo.bookAnalysis.hasDigitalText && (
                <div
                  id="scanned-pdf-ocr-banner"
                  className="pt-2.5 mt-1 border-t flex items-center justify-between gap-2.5 flex-wrap"
                  style={{ borderColor: 'var(--border-hairline)' }}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold" style={{ color: 'var(--accent)' }}>
                      PDF scansionato rilevato (pagine immagine)
                    </p>
                    <p className="text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                      {isScanningOcrBook
                        ? ocrScanProgress || 'Lettura OCR in corso...'
                        : 'Fai leggere l’indice e i titoli dei capitoli con OCR locale sul dispositivo.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isScanningOcrBook ? (
                      <button
                        type="button"
                        onClick={() => ocrAbortRef.current?.abort()}
                        className="min-h-[38px] px-3 rounded-xl text-[12px] font-semibold border cursor-pointer"
                        style={{
                          borderColor: 'var(--danger)',
                          color: 'var(--danger)',
                        }}
                      >
                        Ferma
                      </button>
                    ) : (
                      <button
                        id="btn-ocr-scan-book"
                        type="button"
                        onClick={() => void handleScanScannedBookWithOcr()}
                        className="min-h-[40px] px-3.5 rounded-xl text-[12px] font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                      >
                        <ScanText className="w-4 h-4" />
                        Leggi capitoli con OCR
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {totalPages === 0 ? (
            <div
              className="p-6 rounded-2xl border text-center space-y-2"
              style={{
                borderColor: 'var(--border-hairline)',
                backgroundColor: 'var(--bg-canvas)',
              }}
            >
              <BookOpen className="w-7 h-7 mx-auto" style={{ color: 'var(--accent)' }} />
              <p className="text-[14px] font-semibold">
                {source === 'photos'
                  ? 'Nessun foglio caricato nella schermata principale'
                  : 'Carica un libro o un PDF per iniziare la chat'}
              </p>
              <p className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
                {source === 'photos'
                  ? 'Aggiungi delle foto oppure passa a "Libro / File PDF" qui sopra.'
                  : 'Potrai scrivere es. "dammi solo il Capitolo 1 e 2" oppure cercare un argomento nel testo.'}
              </p>
            </div>
          ) : (
            <>
              {/* 3-Tab Mode Switcher: Chat vs Chapters vs Manual */}
              <div
                className="grid grid-cols-3 gap-1 p-1 rounded-xl border"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <button
                  id="btn-split-mode-chat"
                  type="button"
                  onClick={() => setMode('chat')}
                  className="min-h-[42px] px-2 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: mode === 'chat' ? 'var(--accent)' : 'transparent',
                    color: mode === 'chat' ? '#FAF8F4' : 'var(--text-secondary)',
                  }}
                >
                  <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
                  Chat Taglia
                </button>

                <button
                  id="btn-split-mode-auto"
                  type="button"
                  onClick={() => setMode('auto')}
                  className="min-h-[42px] px-2 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: mode === 'auto' ? 'var(--accent)' : 'transparent',
                    color: mode === 'auto' ? '#FAF8F4' : 'var(--text-secondary)',
                  }}
                >
                  <BookOpen className="w-3.5 h-3.5 shrink-0" />
                  Capitoli ({customChapters.length})
                </button>

                <button
                  id="btn-split-mode-manual"
                  type="button"
                  onClick={() => setMode('manual')}
                  className="min-h-[42px] px-2 rounded-lg text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: mode === 'manual' ? 'var(--accent)' : 'transparent',
                    color: mode === 'manual' ? '#FAF8F4' : 'var(--text-secondary)',
                  }}
                >
                  <Scissors className="w-3.5 h-3.5 shrink-0" />
                  Manuale
                </button>
              </div>

              {/* MODE 1: CONVERSATIONAL BOOK SPLIT CHAT */}
              {mode === 'chat' && (
                <div className="space-y-3">
                  {/* Chat Transcript */}
                  <div
                    id="split-chat-messages"
                    className="rounded-2xl border p-3 space-y-2.5 max-h-[300px] overflow-y-auto overscroll-contain"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    {visibleMessages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className="max-w-[92%] px-3.5 py-2.5 rounded-2xl text-[13px] leading-relaxed space-y-1.5"
                          style={
                            m.role === 'user'
                              ? {
                                  backgroundColor: 'var(--ink-btn)',
                                  color: 'var(--ink-btn-text)',
                                }
                              : {
                                  backgroundColor: 'var(--bg-surface)',
                                  color: 'var(--text-primary)',
                                  border: '1px solid var(--border-hairline)',
                                  borderLeft: '3px solid var(--accent)',
                                }
                          }
                        >
                          <div className="space-y-0.5">
                            {m.text.split('\n').map((line, i) => renderFormattedChatLine(line, i))}
                          </div>
                        </div>
                      </div>
                    ))}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Dynamic Tailored Quick-Reply Chips */}
                  <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                    {quickReplies.map((chip, idx) => (
                      <button
                        key={`qr-${idx}`}
                        type="button"
                        onClick={() => handleSendChat(chip)}
                        className="shrink-0 min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border cursor-pointer active:translate-y-[1px] transition-transform"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--border-strong)',
                          color: 'var(--text-primary)',
                        }}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>

                  {/* Chat Input Form */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleSendChat();
                    }}
                    className="flex items-stretch gap-2"
                  >
                    <input
                      id="input-split-chat"
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder='Es. "Dammi solo il Capitolo 1 e Capitolo 2" o un argomento...'
                      className="flex-1 min-h-[46px] px-3.5 rounded-xl border text-[13.5px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-strong)',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <button
                      id="btn-send-split-chat"
                      type="submit"
                      disabled={!chatInput.trim() || isSplitting}
                      className="min-w-[48px] min-h-[46px] px-3.5 rounded-xl font-bold text-[13px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40 shrink-0"
                      style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                      aria-label="Invia richiesta di taglio"
                    >
                      {isSplitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <SendHorizontal className="w-4 h-4" />
                      )}
                    </button>
                  </form>
                </div>
              )}

              {/* MODE 2: DETECTED CHAPTERS / CONTEXT EDITABLE LIST */}
              {mode === 'auto' && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      Sezioni selezionate per l&apos;estrazione (puoi rimuovere quelle che non ti servono o modificare i limiti):
                    </p>
                    {chapterEdits !== null && (
                      <button
                        type="button"
                        onClick={() => setChapterEdits(null)}
                        className="shrink-0 min-h-[30px] px-2.5 rounded-full text-[11px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-canvas)',
                          borderColor: 'var(--border-strong)',
                        }}
                      >
                        Ripristina tutti
                      </button>
                    )}
                  </div>
                  <div className="space-y-2">
                    {customChapters.map((ch, idx) => (
                      <div
                        key={ch.id}
                        className="p-3 rounded-xl border space-y-2"
                        style={{
                          borderColor: 'var(--border-hairline)',
                          backgroundColor: 'var(--bg-canvas)',
                        }}
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono-index text-[11px] font-bold px-2 py-1 rounded-lg surface-subtle">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <input
                            type="text"
                            value={ch.title}
                            onChange={(e) => updateChapterField(idx, { title: e.target.value })}
                            className="flex-1 min-h-[38px] px-2.5 rounded-lg text-[13px] font-medium border"
                            style={{
                              backgroundColor: 'var(--bg-surface)',
                              borderColor: 'var(--border-hairline)',
                            }}
                            aria-label={`Titolo capitolo ${idx + 1}`}
                          />
                          {customChapters.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeChapterAt(idx)}
                              className="min-w-[38px] min-h-[38px] rounded-lg flex items-center justify-center cursor-pointer"
                              style={{ color: 'var(--danger)' }}
                              aria-label={`Rimuovi ${ch.title}`}
                              title="Escludi questa sezione"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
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
                              className="w-16 min-h-[36px] px-1.5 rounded-lg text-center border"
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
                              className="w-16 min-h-[36px] px-1.5 rounded-lg text-center border"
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

              {/* MODE 3: MANUAL MODE VIEW */}
              {mode === 'manual' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'scissors', label: 'Forbici' },
                        { id: 'ranges', label: 'Intervalli' },
                        { id: 'every-n', label: 'Ogni N pag.' },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        id={`btn-manual-sub-${sub.id}`}
                        type="button"
                        onClick={() => setManualSubMode(sub.id)}
                        className="min-h-[40px] px-2 rounded-xl text-[12px] font-semibold border cursor-pointer"
                        style={{
                          backgroundColor:
                            manualSubMode === sub.id ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                          color:
                            manualSubMode === sub.id ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                          borderColor:
                            manualSubMode === sub.id ? 'var(--ink-btn)' : 'var(--border-hairline)',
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
                      <div
                        className="flex items-center gap-1.5 flex-wrap max-h-[200px] overflow-y-auto p-2.5 rounded-xl border"
                        style={{ borderColor: 'var(--border-hairline)' }}
                      >
                        {Array.from({ length: Math.min(totalPages, 120) }, (_, i) => {
                          const pageNum = i + 1;
                          const isCut = cutAfterPages.includes(pageNum);
                          return (
                            <div key={pageNum} className="inline-flex items-center gap-1">
                              <span className="font-mono-index text-[12px] font-semibold px-2 py-1.5 rounded-lg surface-subtle">
                                {String(pageNum).padStart(2, '0')}
                              </span>
                              {pageNum < totalPages && (
                                <button
                                  type="button"
                                  onClick={() => toggleCutAfter(pageNum)}
                                  aria-pressed={isCut}
                                  aria-label={`Taglia dopo pagina ${pageNum}`}
                                  className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center border cursor-pointer"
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
                            Documento esteso ({totalPages} pag.): per tagli oltre pagina 120 usa la
                            Chat o &quot;Intervalli&quot;.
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
                        className="w-full min-h-[44px] px-3 rounded-xl font-mono-index text-[13px] border"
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
                className="p-3.5 rounded-xl border flex items-center justify-between gap-3 flex-wrap"
                style={{
                  borderColor: 'var(--border-hairline)',
                  backgroundColor: 'var(--bg-canvas)',
                }}
              >
                <div className="text-[12.5px] min-w-0">
                  <span className="font-semibold">
                    Pronti da estrarre: {activeSegments.length}{' '}
                    {activeSegments.length === 1 ? 'PDF' : 'PDF separati'}
                  </span>
                  <p className="font-mono-index text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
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
                  className="min-h-[46px] px-4 rounded-xl font-bold text-[13px] inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 shrink-0"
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
            <div className="space-y-2.5 pt-3 border-t" style={{ borderColor: 'var(--border-strong)' }}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span
                  className="text-[13.5px] font-bold inline-flex items-center gap-1.5"
                  style={{ color: 'var(--success)' }}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {results.length} {results.length === 1 ? 'PDF pronto' : 'PDF pronti'}
                </span>

                {zipUrl && (
                  <a
                    id="btn-download-split-zip"
                    href={zipUrl}
                    download={zipFileName}
                    className="min-h-[42px] px-3.5 rounded-xl font-bold text-[13px] inline-flex items-center gap-1.5 no-underline"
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
                    className="p-3 rounded-xl border flex items-center justify-between gap-2"
                    style={{
                      borderColor: 'var(--border-hairline)',
                      backgroundColor: 'var(--bg-canvas)',
                    }}
                  >
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold truncate">{part.title}</p>
                      <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        PAG. {part.startPage}–{part.endPage} ({part.pageCount} pag.) ·{' '}
                        {formatBytes(part.sizeBytes)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        id={`btn-download-split-part-${idx}`}
                        href={part.blobUrl}
                        download={part.fileName}
                        className="min-h-[42px] px-3.5 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 no-underline"
                        style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF
                      </a>
                      {canShare && (
                        <button
                          type="button"
                          onClick={() => handleSharePart(part)}
                          className="min-w-[42px] min-h-[42px] rounded-xl flex items-center justify-center border cursor-pointer"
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
