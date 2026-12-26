import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  Download,
  FilePlus2,
  FileText,
  FileUp,
  Gauge,
  Image as ImageIcon,
  Layers,
  Loader2,
  PenTool,
  RotateCw,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import { renderPhotoForExport } from '../lib/imagePipeline';
import {
  createTrackedObjectUrl,
  formatBytes,
  releaseCanvas,
  revokeTrackedObjectUrl,
} from '../lib/memoryGuard';
import { buildZipArchive } from '../lib/miniZip';
import { runOcrOnImage, terminateOcrWorker } from '../lib/ocrEngine';
import { inspectExistingPdf, type ExistingPdfInspection } from '../lib/pdfSplitter';
import {
  compressExistingPdf,
  editExistingPdf,
  mergeExistingPdfs,
  type MergePdfInput,
} from '../lib/pdfToolkit';
import { COMPRESSOR_PROFILES } from '../lib/presets';
import { createNotePageFiles } from '../lib/universalConverter';
import type { PdfConfig, PhotoItem, SignaturePosition } from '../types';

export type ToolsTab = 'compress' | 'merge' | 'edit' | 'sign-note' | 'extract';

interface PdfToolsSheetProps {
  isOpen: boolean;
  activeTab: ToolsTab;
  onChangeTab: (tab: ToolsTab) => void;
  initialPdfFiles?: File[];
  photos: PhotoItem[];
  config: PdfConfig;
  onChangeConfig: (updater: (prev: PdfConfig) => PdfConfig) => void;
  onOpenSignaturePad: () => void;
  onInsertConvertedFiles: (files: File[]) => Promise<void>;
  onClose: () => void;
  onNotify: (kind: 'info' | 'success' | 'error', message: string) => void;
}

interface DownloadableResult {
  url: string;
  fileName: string;
  sizeBytes: number;
  summary: string;
}

export function PdfToolsSheet({
  isOpen,
  activeTab,
  onChangeTab,
  initialPdfFiles,
  photos,
  config,
  onChangeConfig,
  onOpenSignaturePad,
  onInsertConvertedFiles,
  onClose,
  onNotify,
}: PdfToolsSheetProps) {
  const tab = activeTab;
  const setTab = onChangeTab;

  // Compress existing PDF state
  const [compressPdfBytes, setCompressPdfBytes] = useState<Uint8Array | null>(null);
  const [compressPdfInfo, setCompressPdfInfo] = useState<ExistingPdfInspection | null>(null);
  const [compQuality, setCompQuality] = useState<number>(72);
  const [compMaxEdge, setCompMaxEdge] = useState<number>(1800);
  const [compScale, setCompScale] = useState<number>(85);
  const [compGrayscale, setCompGrayscale] = useState<boolean>(false);
  const [compStripMeta, setCompStripMeta] = useState<boolean>(true);
  const [compObjectStreams, setCompObjectStreams] = useState<boolean>(true);
  const [compLimitEnabled, setCompLimitEnabled] = useState<boolean>(false);
  const [compLimitMb, setCompLimitMb] = useState<string>('5');
  const [isCompressingPdf, setIsCompressingPdf] = useState<boolean>(false);
  const [compressProgressMsg, setCompressProgressMsg] = useState<string>('');

  // Merge state
  const [mergeList, setMergeList] = useState<MergePdfInput[]>([]);
  const [mergeTitle, setMergeTitle] = useState('PDF_MST_Unito');
  const [isMerging, setIsMerging] = useState(false);

  // Edit existing PDF state
  const [editPdfBytes, setEditPdfBytes] = useState<Uint8Array | null>(null);
  const [editPdfInfo, setEditPdfInfo] = useState<ExistingPdfInspection | null>(null);
  const [deletedPages, setDeletedPages] = useState<number[]>([]);
  const [editRotate, setEditRotate] = useState<0 | 90 | 180 | 270>(0);
  const [editFooter, setEditFooter] = useState('Pagina {pagina} di {totale}');
  const [editWatermark, setEditWatermark] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editApplySig, setEditApplySig] = useState(false);
  const [isEditingPdf, setIsEditingPdf] = useState(false);

  // Note creator state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteBody, setNoteBody] = useState('');
  const [isCreatingNote, setIsCreatingNote] = useState(false);

  // OCR Text extractor + Image converter state
  const [extractedText, setExtractedText] = useState('');
  const [isExtractingText, setIsExtractingText] = useState(false);
  const [extractProgress, setExtractProgress] = useState('');
  const [copiedText, setCopiedText] = useState(false);
  const [targetImgFormat, setTargetImgFormat] = useState<'jpeg' | 'png' | 'webp'>('jpeg');
  const [isConvertingImgs, setIsConvertingImgs] = useState(false);

  // Shared downloadable output for Compress / Merge / Edit / Image Convert
  const [downloadResult, setDownloadResult] = useState<DownloadableResult | null>(null);
  const downloadUrlRef = useRef<string | null>(null);
  const compressInputRef = useRef<HTMLInputElement | null>(null);
  const mergeInputRef = useRef<HTMLInputElement | null>(null);
  const editInputRef = useRef<HTMLInputElement | null>(null);
  const consumedInitialRef = useRef<File[] | undefined>(undefined);

  useEffect(() => {
    downloadUrlRef.current = downloadResult?.url ?? null;
  }, [downloadResult]);

  useEffect(() => {
    return () => {
      if (downloadUrlRef.current) revokeTrackedObjectUrl(downloadUrlRef.current);
    };
  }, []);

  const setResultSafely = (next: DownloadableResult | null) => {
    setDownloadResult((prev) => {
      if (prev) revokeTrackedObjectUrl(prev.url);
      return next;
    });
  };

  // Load any PDF files routed from the main universal file picker
  useEffect(() => {
    if (!isOpen || !initialPdfFiles || initialPdfFiles.length === 0) return;
    if (consumedInitialRef.current === initialPdfFiles) return;
    consumedInitialRef.current = initialPdfFiles;

    const ingest = async () => {
      if (initialPdfFiles.length >= 2) {
        onChangeTab('merge');
        const loaded: MergePdfInput[] = [];
        for (const f of initialPdfFiles) {
          try {
            const bytes = new Uint8Array(await f.arrayBuffer());
            const info = await inspectExistingPdf(bytes, f.name);
            loaded.push({
              id: `${f.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: f.name,
              bytes,
              pageCount: info.pageCount,
              sizeBytes: bytes.byteLength,
            });
          } catch {
            // Skip invalid PDF
          }
        }
        if (loaded.length > 0) setMergeList((prev) => [...prev, ...loaded]);
      } else {
        const f = initialPdfFiles[0]!;
        try {
          const bytes = new Uint8Array(await f.arrayBuffer());
          const info = await inspectExistingPdf(bytes, f.name);
          setEditPdfBytes(bytes);
          setEditPdfInfo(info);
          setCompressPdfBytes(bytes);
          setCompressPdfInfo(info);
          setDeletedPages([]);
        } catch {
          // Ignore
        }
      }
    };
    void ingest();
  }, [isOpen, initialPdfFiles, onChangeTab]);

  if (!isOpen) return null;

  const handleLoadCompressPdf = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectExistingPdf(bytes, file.name);
      setCompressPdfBytes(bytes);
      setCompressPdfInfo(info);
      setResultSafely(null);
      onNotify('info', `Caricato ${file.name} (${info.pageCount} pag. · ${formatBytes(bytes.byteLength)}).`);
    } catch {
      onNotify('error', 'File PDF non valido o non leggibile.');
    }
  };

  const handleExecuteCompressPdf = async () => {
    if (!compressPdfBytes || !compressPdfInfo) return;
    setIsCompressingPdf(true);
    setCompressProgressMsg('Analisi immagini e oggetti PDF...');
    setResultSafely(null);
    try {
      const parsedMb = parseFloat(compLimitMb.replace(',', '.'));
      const budgetMb =
        compLimitEnabled && Number.isFinite(parsedMb) && parsedMb >= 0.3
          ? Math.min(1024, parsedMb)
          : null;

      const out = await compressExistingPdf(
        compressPdfBytes,
        {
          quality: compQuality / 100,
          maxLongEdge: compMaxEdge,
          imageScalePercent: compScale,
          convertToGrayscale: compGrayscale,
          stripMetadata: compStripMeta,
          compressObjectStreams: compObjectStreams,
          maxSizeBudgetMb: budgetMb,
          outputTitle: `${compressPdfInfo.fileName.replace(/\.pdf$/i, '')}_compresso`,
        },
        {
          onProgress: (_pct, msg) => setCompressProgressMsg(msg),
        },
      );

      const copy = new Uint8Array(out.bytes.byteLength);
      copy.set(out.bytes);
      const url = createTrackedObjectUrl(new Blob([copy], { type: 'application/pdf' }));
      const deltaText =
        out.savedPercent > 0
          ? `-${out.savedPercent}% (${formatBytes(out.originalSizeBytes)} → ${formatBytes(out.compressedSizeBytes)})`
          : `${formatBytes(out.compressedSizeBytes)} (già ottimizzato)`;
      setResultSafely({
        url,
        fileName: out.fileName,
        sizeBytes: out.compressedSizeBytes,
        summary: `${deltaText} · ${out.imagesRecompressed} imm. ricompresse`,
      });
      onNotify(
        'success',
        out.savedPercent > 0
          ? `PDF compresso del ${out.savedPercent}% (${formatBytes(out.compressedSizeBytes)}).`
          : `PDF salvato (${formatBytes(out.compressedSizeBytes)}).`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Errore durante la compressione PDF.');
    } finally {
      setIsCompressingPdf(false);
      setCompressProgressMsg('');
    }
  };

  const handleAddMergePdfs = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: MergePdfInput[] = [];
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const info = await inspectExistingPdf(bytes, file.name);
        added.push({
          id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: file.name,
          bytes,
          pageCount: info.pageCount,
          sizeBytes: bytes.byteLength,
        });
      } catch {
        onNotify('error', `Impossibile leggere ${file.name}.`);
      }
    }
    if (added.length > 0) {
      setMergeList((prev) => [...prev, ...added]);
      setResultSafely(null);
    }
  };

  const moveMergeItem = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= mergeList.length) return;
    setMergeList((prev) => {
      const copy = [...prev];
      const item = copy[idx]!;
      copy[idx] = copy[nextIdx]!;
      copy[nextIdx] = item;
      return copy;
    });
  };

  const handleExecuteMerge = async () => {
    setIsMerging(true);
    setResultSafely(null);
    try {
      const merged = await mergeExistingPdfs(mergeList, mergeTitle);
      const safe = new Uint8Array(merged.bytes.byteLength);
      safe.set(merged.bytes);
      const url = createTrackedObjectUrl(new Blob([safe], { type: 'application/pdf' }));
      setResultSafely({
        url,
        fileName: merged.fileName,
        sizeBytes: merged.sizeBytes,
        summary: `${merged.pageCount} pagine unite · ${formatBytes(merged.sizeBytes)}`,
      });
      onNotify('success', `PDF unito pronto (${merged.pageCount} pagine).`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Errore unione PDF.');
    } finally {
      setIsMerging(false);
    }
  };

  const handleLoadEditPdf = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setResultSafely(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectExistingPdf(bytes, file.name);
      setEditPdfBytes(bytes);
      setEditPdfInfo(info);
      setDeletedPages([]);
      onNotify('success', `PDF caricato: ${info.pageCount} pagine.`);
    } catch {
      onNotify('error', 'Impossibile aprire il file PDF.');
    }
  };

  const toggleDeletePage = (pageNum: number) => {
    setDeletedPages((prev) =>
      prev.includes(pageNum) ? prev.filter((p) => p !== pageNum) : [...prev, pageNum],
    );
  };

  const handleApplyEditPdf = async () => {
    if (!editPdfBytes || !editPdfInfo) return;
    setIsEditingPdf(true);
    setResultSafely(null);
    try {
      const kept = Array.from({ length: editPdfInfo.pageCount }, (_, i) => i + 1).filter(
        (n) => !deletedPages.includes(n),
      );
      const edited = await editExistingPdf(editPdfBytes, {
        keptPageNumbers: kept,
        rotateAllDegrees: editRotate,
        footerText: editFooter,
        watermarkText: editWatermark,
        signaturePngDataUrl: editApplySig ? config.signature.pngDataUrl : undefined,
        signaturePosition: config.signature.position,
        signaturePageTarget: config.signature.pageTarget,
        signatureCaption: config.signature.caption,
        password: editPassword.trim() || undefined,
        title: `${editPdfInfo.fileName.replace(/\.pdf$/i, '')}_mod`,
      });
      const safe = new Uint8Array(edited.bytes.byteLength);
      safe.set(edited.bytes);
      const url = createTrackedObjectUrl(new Blob([safe], { type: 'application/pdf' }));
      setResultSafely({
        url,
        fileName: edited.fileName,
        sizeBytes: edited.sizeBytes,
        summary: `${edited.pageCount} pagine · ${formatBytes(edited.sizeBytes)}`,
      });
      onNotify('success', 'PDF modificato pronto al download.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Errore modifica PDF.');
    } finally {
      setIsEditingPdf(false);
    }
  };

  const handleAddNotePage = async () => {
    if (!noteTitle.trim() && !noteBody.trim()) {
      onNotify('error', 'Scrivi almeno un titolo o del testo per la nota.');
      return;
    }
    setIsCreatingNote(true);
    try {
      const pages = await createNotePageFiles(
        noteTitle.trim() || 'Nota Documento',
        noteBody.trim() || noteTitle.trim(),
      );
      await onInsertConvertedFiles(pages.map((p) => p.file));
      setNoteTitle('');
      setNoteBody('');
      onNotify('success', `Aggiunte ${pages.length} pagine di testo al progetto.`);
    } catch {
      onNotify('error', 'Errore durante la creazione della pagina nota.');
    } finally {
      setIsCreatingNote(false);
    }
  };

  const handleExtractOcrText = async () => {
    if (photos.length === 0) {
      onNotify('error', 'Carica almeno una foto o scansione per estrarre il testo.');
      return;
    }
    setIsExtractingText(true);
    setExtractedText('');
    const chunks: string[] = [];
    try {
      for (let i = 0; i < photos.length; i++) {
        const photo = photos[i]!;
        setExtractProgress(`Lettura testo foglio ${i + 1}/${photos.length}...`);
        const rendered = await renderPhotoForExport(photo, {
          maxLongEdge: 1400,
          quality: 0.85,
          backgroundColor: '#FFFFFF',
        });
        const res = await runOcrOnImage(
          rendered.bytes,
          rendered.format === 'png' ? 'image/png' : 'image/jpeg',
          rendered.width,
          rendered.height,
          config.ocr.language,
        );
        if (res.text.trim()) {
          chunks.push(`--- Pagina ${i + 1} (${photo.name}) ---\n${res.text.trim()}`);
        }
      }
      const joined = chunks.join('\n\n');
      setExtractedText(joined || 'Nessun testo rilevato nelle immagini caricate.');
      onNotify('success', 'Estrazione testo OCR completata.');
    } catch {
      onNotify('error', 'Impossibile completare OCR (verifica connessione per scaricare il modello lingua la prima volta).');
    } finally {
      await terminateOcrWorker();
      setIsExtractingText(false);
      setExtractProgress('');
    }
  };

  const handleCopyExtracted = async () => {
    if (!extractedText) return;
    try {
      await navigator.clipboard.writeText(extractedText);
      setCopiedText(true);
      onNotify('success', 'Testo copiato negli appunti.');
      window.setTimeout(() => setCopiedText(false), 2500);
    } catch {
      onNotify('error', 'Copia automatica non disponibile: seleziona e copia il testo manualmente.');
    }
  };

  const handleConvertImagesBatch = async () => {
    if (photos.length === 0) {
      onNotify('error', 'Carica almeno un file/foto prima di convertire.');
      return;
    }
    setIsConvertingImgs(true);
    setResultSafely(null);
    try {
      const mime =
        targetImgFormat === 'png'
          ? 'image/png'
          : targetImgFormat === 'webp'
            ? 'image/webp'
            : 'image/jpeg';
      const ext = targetImgFormat === 'jpeg' ? 'jpg' : targetImgFormat;
      const converted: Array<{ name: string; bytes: Uint8Array }> = [];

      for (let i = 0; i < photos.length; i++) {
        const photo = photos[i]!;
        const rendered = await renderPhotoForExport(photo, {
          maxLongEdge: config.maxLongEdge,
          quality: config.quality,
          backgroundColor: config.backgroundColor,
          preferPng: targetImgFormat === 'png',
        });

        let finalBytes = rendered.bytes;
        if (targetImgFormat === 'webp') {
          const safeBuf = new Uint8Array(rendered.bytes.byteLength);
          safeBuf.set(rendered.bytes);
          const bmp = await createImageBitmap(new Blob([safeBuf], { type: 'image/jpeg' }));
          const c = document.createElement('canvas');
          try {
            c.width = bmp.width;
            c.height = bmp.height;
            c.getContext('2d')!.drawImage(bmp, 0, 0);
            const webpBlob = await new Promise<Blob>((resolve, reject) => {
              c.toBlob((b) => (b ? resolve(b) : reject(new Error('WEBP non supportato'))), 'image/webp', config.quality);
            });
            finalBytes = new Uint8Array(await webpBlob.arrayBuffer());
          } finally {
            bmp.close();
            releaseCanvas(c);
          }
        }

        const base = photo.name.replace(/\.[^.]+$/, '') || `foglio_${i + 1}`;
        converted.push({ name: `${String(i + 1).padStart(2, '0')}_${base}.${ext}`, bytes: finalBytes });
      }

      if (converted.length === 1) {
        const one = converted[0]!;
        const copy = new Uint8Array(one.bytes.byteLength);
        copy.set(one.bytes);
        const url = createTrackedObjectUrl(new Blob([copy], { type: mime }));
        setResultSafely({
          url,
          fileName: one.name,
          sizeBytes: one.bytes.byteLength,
          summary: `Immagine convertita in ${ext.toUpperCase()} · ${formatBytes(one.bytes.byteLength)}`,
        });
      } else {
        const zip = buildZipArchive(converted);
        const copy = new Uint8Array(zip.byteLength);
        copy.set(zip);
        const url = createTrackedObjectUrl(new Blob([copy], { type: 'application/zip' }));
        setResultSafely({
          url,
          fileName: `PDF_MST_Immagini_${ext.toUpperCase()}.zip`,
          sizeBytes: zip.byteLength,
          summary: `${converted.length} immagini ${ext.toUpperCase()} in archivio .zip · ${formatBytes(zip.byteLength)}`,
        });
      }
      onNotify('success', `Conversione in ${ext.toUpperCase()} completata.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Errore conversione immagini.');
    } finally {
      setIsConvertingImgs(false);
    }
  };

  return (
    <div
      id="pdf-tools-sheet-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Strumenti PDF MST tutto in uno"
      className="fixed inset-0 z-40 flex items-end justify-center bg-black/55"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="surface-sheet animate-sheet-up w-full max-w-2xl max-h-[90dvh] rounded-t-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 pt-3 pb-3 border-b" style={{ borderColor: 'var(--border-hairline)' }}>
          <div
            className="w-10 h-1 rounded-full mx-auto mb-3"
            style={{ backgroundColor: 'var(--border-strong)' }}
            aria-hidden="true"
          />
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-editorial text-[20px] font-bold flex items-center gap-2 leading-tight">
                <Wrench className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                Strumenti Studio PDF
              </h2>
              <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Comprimi, unisci, modifica, firma, crea note ed estrai testo
              </p>
            </div>
            <button
              id="btn-tools-close"
              type="button"
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--text-primary)' }}
              aria-label="Chiudi Strumenti"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="grid grid-cols-5 gap-1 p-1 rounded-xl border mt-3"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: 'var(--border-hairline)',
            }}
          >
            {(
              [
                { id: 'compress', label: 'Comprimi', icon: Gauge },
                { id: 'merge', label: 'Unisci', icon: Layers },
                { id: 'edit', label: 'Modifica', icon: FileText },
                { id: 'sign-note', label: 'Firma/Note', icon: PenTool },
                { id: 'extract', label: 'Estrai', icon: ImageIcon },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  id={`btn-tools-tab-${item.id}`}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setResultSafely(null);
                  }}
                  className="min-h-[44px] px-1 rounded-lg text-[10.5px] font-semibold inline-flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: active ? 'var(--ink-btn)' : 'transparent',
                    color: active ? 'var(--ink-btn-text)' : 'var(--text-secondary)',
                  }}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 pb-safe space-y-4">
          {/* Shared download banner when any tool finishes */}
          {downloadResult && (
            <div
              id="tools-download-banner"
              className="p-3.5 rounded-xl border flex items-center justify-between gap-2 flex-wrap"
              style={{
                backgroundColor: 'var(--success-soft)',
                borderColor: 'var(--success)',
              }}
            >
              <div className="min-w-0">
                <p className="text-[13px] font-bold truncate" style={{ color: 'var(--success)' }}>
                  Pronto: {downloadResult.fileName}
                </p>
                <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {downloadResult.summary}
                </p>
              </div>
              <a
                id="btn-tools-download-output"
                href={downloadResult.url}
                download={downloadResult.fileName}
                className="min-h-[42px] px-3.5 rounded-xl font-bold text-[13px] inline-flex items-center gap-1.5 no-underline shrink-0"
                style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
              >
                <Download className="w-4 h-4" />
                Scarica
              </a>
            </div>
          )}

          {/* TAB 0: COMPRESS EXISTING PDF */}
          {tab === 'compress' && (
            <div className="space-y-3.5">
              <input
                ref={compressInputRef}
                id="input-compress-pdf"
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                onChange={(e) => {
                  void handleLoadCompressPdf(e.target.files);
                  e.target.value = '';
                }}
              />

              <div
                className="p-3.5 rounded-xl border flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold truncate">
                    {compressPdfInfo ? compressPdfInfo.fileName : 'Comprimi un PDF esistente'}
                  </p>
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    {compressPdfInfo
                      ? `${compressPdfInfo.pageCount} pag. · ${formatBytes(compressPdfInfo.sizeBytes)}`
                      : 'Riduce il peso delle immagini interne mantenendo il testo selezionabile'}
                  </p>
                </div>
                <button
                  id="btn-load-compress-pdf"
                  type="button"
                  onClick={() => compressInputRef.current?.click()}
                  className="min-h-[42px] px-3.5 rounded-xl text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                >
                  <FileUp className="w-4 h-4" />
                  {compressPdfInfo ? 'Cambia PDF' : 'Scegli PDF'}
                </button>
              </div>

              {/* Quick Profiles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {COMPRESSOR_PROFILES.map((prof) => (
                  <button
                    key={`tool-comp-${prof.id}`}
                    type="button"
                    onClick={() => {
                      setCompQuality(Math.round(prof.quality * 100));
                      setCompMaxEdge(prof.maxLongEdge);
                      setCompScale(prof.imageScalePercent);
                      setCompGrayscale(prof.convertToGrayscale);
                      setCompStripMeta(prof.stripMetadata);
                      setCompObjectStreams(prof.compressObjectStreams);
                    }}
                    className="min-h-[48px] px-2.5 py-1.5 rounded-xl border text-left cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-canvas)',
                      borderColor: 'var(--border-hairline)',
                    }}
                  >
                    <p className="text-[12px] font-bold leading-tight">{prof.label}</p>
                    <p className="text-[10.5px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                      {prof.hint}
                    </p>
                  </button>
                ))}
              </div>

              {/* Manual Sliders */}
              <div
                className="p-3.5 rounded-xl border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div>
                  <div className="flex justify-between text-[12.5px] font-semibold mb-1">
                    <label htmlFor="slider-tool-comp-quality">Qualità immagini JPEG</label>
                    <span className="font-mono-index">{compQuality}%</span>
                  </div>
                  <input
                    id="slider-tool-comp-quality"
                    type="range"
                    min={20}
                    max={95}
                    value={compQuality}
                    onChange={(e) => setCompQuality(Number(e.target.value))}
                    className="touch-slider"
                  />
                </div>

                <div>
                  <div className="flex justify-between text-[12.5px] font-semibold mb-1">
                    <label htmlFor="slider-tool-comp-scale">Scala immagini</label>
                    <span className="font-mono-index">{compScale}% · max {compMaxEdge} px</span>
                  </div>
                  <input
                    id="slider-tool-comp-scale"
                    type="range"
                    min={40}
                    max={100}
                    step={5}
                    value={compScale}
                    onChange={(e) => setCompScale(Number(e.target.value))}
                    className="touch-slider"
                  />
                </div>

                <div className="flex items-center gap-2 flex-wrap pt-1">
                  <label className="min-h-[38px] px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                    <input
                      type="checkbox"
                      checked={compGrayscale}
                      onChange={(e) => setCompGrayscale(e.target.checked)}
                      className="w-4 h-4 accent-[#9A3224]"
                    />
                    Scala di grigi
                  </label>
                  <label className="min-h-[38px] px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                    <input
                      type="checkbox"
                      checked={compStripMeta}
                      onChange={(e) => setCompStripMeta(e.target.checked)}
                      className="w-4 h-4 accent-[#9A3224]"
                    />
                    Rimuovi metadati
                  </label>
                  <label className="min-h-[38px] px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-2 cursor-pointer" style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-hairline)' }}>
                    <input
                      type="checkbox"
                      checked={compObjectStreams}
                      onChange={(e) => setCompObjectStreams(e.target.checked)}
                      className="w-4 h-4 accent-[#9A3224]"
                    />
                    Object Streams
                  </label>
                </div>

                {/* Optional manual MB budget */}
                <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-hairline)' }}>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[12.5px] font-semibold">
                      Imposta limite peso manuale (opzionale)
                    </span>
                    <input
                      id="toggle-tool-comp-limit"
                      type="checkbox"
                      checked={compLimitEnabled}
                      onChange={(e) => setCompLimitEnabled(e.target.checked)}
                      className="w-5 h-5 accent-[#9A3224]"
                    />
                  </label>
                  {compLimitEnabled && (
                    <div className="flex items-center gap-2">
                      <input
                        id="input-compress-pdf-budget-mb"
                        type="number"
                        inputMode="decimal"
                        min={0.3}
                        max={1024}
                        step={0.5}
                        value={compLimitMb}
                        onChange={(e) => setCompLimitMb(e.target.value)}
                        className="w-28 min-h-[42px] px-3 rounded-xl border font-mono-index text-[14px] font-bold"
                        style={{
                          backgroundColor: 'var(--bg-surface)',
                          borderColor: 'var(--accent)',
                        }}
                      />
                      <span className="font-mono-index text-[12px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                        MB massimi
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <button
                id="btn-execute-compress-pdf"
                type="button"
                disabled={!compressPdfBytes || isCompressingPdf}
                onClick={() => void handleExecuteCompressPdf()}
                className="w-full min-h-[48px] px-4 rounded-xl font-bold text-[14px] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
                style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
              >
                {isCompressingPdf ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    {compressProgressMsg || 'Compressione in corso...'}
                  </>
                ) : (
                  <>
                    <Gauge className="w-4 h-4" />
                    Comprimi PDF
                  </>
                )}
              </button>
            </div>
          )}

          {/* TAB 1: MERGE PDFs */}
          {tab === 'merge' && (
            <div className="space-y-3">
              <input
                ref={mergeInputRef}
                id="input-merge-pdfs"
                type="file"
                accept="application/pdf,.pdf"
                multiple
                className="sr-only"
                onChange={(e) => {
                  void handleAddMergePdfs(e.target.files);
                  e.target.value = '';
                }}
              />

              <div className="flex items-center justify-between gap-2">
                <p className="text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                  Unisci 2 o più file PDF senza perdita di qualità.
                </p>
                <button
                  id="btn-add-merge-pdfs"
                  type="button"
                  onClick={() => mergeInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                >
                  <FileUp className="w-4 h-4" />
                  Aggiungi PDF
                </button>
              </div>

              {mergeList.length > 0 && (
                <div className="space-y-1.5">
                  {mergeList.map((item, idx) => (
                    <div
                      key={item.id}
                      className="p-2.5 rounded-md border flex items-center justify-between gap-2"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      <div className="min-w-0">
                        <p className="text-[13px] font-semibold truncate">
                          {String(idx + 1).padStart(2, '0')} · {item.name}
                        </p>
                        <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {item.pageCount} PAG · {formatBytes(item.sizeBytes)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveMergeItem(idx, -1)}
                          className="min-w-[36px] min-h-[36px] rounded-sm border flex items-center justify-center cursor-pointer disabled:opacity-30"
                          style={{ borderColor: 'var(--border-hairline)' }}
                          aria-label="Sposta su"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === mergeList.length - 1}
                          onClick={() => moveMergeItem(idx, 1)}
                          className="min-w-[36px] min-h-[36px] rounded-sm border flex items-center justify-center cursor-pointer disabled:opacity-30"
                          style={{ borderColor: 'var(--border-hairline)' }}
                          aria-label="Sposta giù"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setMergeList((prev) => prev.filter((x) => x.id !== item.id))}
                          className="min-w-[36px] min-h-[36px] rounded-sm flex items-center justify-center cursor-pointer"
                          style={{ color: 'var(--danger)' }}
                          aria-label="Rimuovi PDF"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="text"
                  value={mergeTitle}
                  onChange={(e) => setMergeTitle(e.target.value)}
                  placeholder="Nome file unito"
                  className="flex-1 min-h-[44px] px-3 rounded-md border text-[13px]"
                  style={{
                    backgroundColor: 'var(--bg-canvas)',
                    borderColor: 'var(--border-hairline)',
                  }}
                />
                <button
                  id="btn-execute-merge"
                  type="button"
                  disabled={mergeList.length < 2 || isMerging}
                  onClick={handleExecuteMerge}
                  className="min-h-[44px] px-4 rounded-md font-bold text-[13px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 shrink-0"
                  style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                >
                  {isMerging ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                  Unisci ({mergeList.length})
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: EDIT EXISTING PDF */}
          {tab === 'edit' && (
            <div className="space-y-3.5">
              <input
                ref={editInputRef}
                id="input-edit-existing-pdf"
                type="file"
                accept="application/pdf,.pdf"
                className="sr-only"
                onChange={(e) => {
                  void handleLoadEditPdf(e.target.files);
                  e.target.value = '';
                }}
              />

              <div
                className="p-3 rounded-md border flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold truncate">
                    {editPdfInfo ? editPdfInfo.fileName : 'Carica un PDF da modificare'}
                  </p>
                  <p className="font-mono-index text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {editPdfInfo
                      ? `${editPdfInfo.pageCount - deletedPages.length}/${editPdfInfo.pageCount} PAGINE ATTIVE · ${formatBytes(editPdfInfo.sizeBytes)}`
                      : 'Elimina pagine, ruota, numera, firma, applica filigrana o password'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => editInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                >
                  <FileUp className="w-4 h-4" />
                  {editPdfInfo ? 'Cambia' : 'Carica PDF'}
                </button>
              </div>

              {editPdfInfo && (
                <>
                  {/* Delete/Keep Page Chips */}
                  <div>
                    <p className="text-[12px] font-semibold mb-1.5">
                      Tocca una pagina per rimuoverla dal PDF:
                    </p>
                    <div className="flex items-center gap-1.5 flex-wrap max-h-[130px] overflow-y-auto p-2 rounded-md border" style={{ borderColor: 'var(--border-hairline)' }}>
                      {Array.from({ length: Math.min(editPdfInfo.pageCount, 100) }, (_, i) => {
                        const num = i + 1;
                        const removed = deletedPages.includes(num);
                        return (
                          <button
                            key={num}
                            type="button"
                            onClick={() => toggleDeletePage(num)}
                            className="min-w-[38px] min-h-[36px] px-2 rounded-sm font-mono-index text-[12px] font-semibold border cursor-pointer"
                            style={{
                              backgroundColor: removed ? 'var(--danger-soft)' : 'var(--bg-canvas)',
                              borderColor: removed ? 'var(--danger)' : 'var(--border-hairline)',
                              color: removed ? 'var(--danger)' : 'var(--text-primary)',
                              textDecoration: removed ? 'line-through' : 'none',
                            }}
                          >
                            {String(num).padStart(2, '0')}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rotate all */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold">Ruota tutte le pagine</span>
                    <div className="flex items-center gap-1">
                      {([0, 90, 180, 270] as const).map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => setEditRotate(deg)}
                          className="min-h-[38px] px-2.5 rounded-sm font-mono-index text-[12px] font-semibold border cursor-pointer"
                          style={{
                            backgroundColor: editRotate === deg ? 'var(--ink-btn)' : 'var(--bg-canvas)',
                            color: editRotate === deg ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                            borderColor: 'var(--border-hairline)',
                          }}
                        >
                          {deg}°
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={editFooter}
                      onChange={(e) => setEditFooter(e.target.value)}
                      placeholder="Piè di pagina (es. Pagina {pagina} di {totale})"
                      className="min-h-[44px] px-3 rounded-md border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                    <input
                      type="text"
                      value={editWatermark}
                      onChange={(e) => setEditWatermark(e.target.value)}
                      placeholder="Filigrana opzionale (es. COPIA)"
                      className="min-h-[44px] px-3 rounded-md border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                    <input
                      type="password"
                      value={editPassword}
                      onChange={(e) => setEditPassword(e.target.value)}
                      placeholder="Password apertura opzionale"
                      autoComplete="new-password"
                      className="min-h-[44px] px-3 rounded-md border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-canvas)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />

                    <label className="min-h-[44px] px-3 rounded-md border flex items-center justify-between gap-2 text-[12px] font-semibold cursor-pointer" style={{ borderColor: 'var(--border-hairline)', backgroundColor: 'var(--bg-canvas)' }}>
                      <span>Applica firma salvata</span>
                      <input
                        type="checkbox"
                        checked={editApplySig}
                        disabled={!config.signature.pngDataUrl}
                        onChange={(e) => setEditApplySig(e.target.checked)}
                        className="w-4 h-4 accent-[#9A3224]"
                      />
                    </label>
                  </div>

                  <button
                    id="btn-apply-edit-pdf"
                    type="button"
                    disabled={isEditingPdf}
                    onClick={handleApplyEditPdf}
                    className="w-full min-h-[48px] rounded-md font-bold text-[14px] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                  >
                    {isEditingPdf ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <RotateCw className="w-4 h-4" />
                    )}
                    Salva PDF Modificato
                  </button>
                </>
              )}
            </div>
          )}

          {/* TAB 3: SIGNATURE, COVER PAGE & TEXT NOTE */}
          {tab === 'sign-note' && (
            <div className="space-y-4">
              {/* Handwritten Signature Card */}
              <div
                className="p-3.5 rounded-md border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-bold">Firma Autografa sul PDF</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      Disegna con il dito e timbra automaticamente prima/ultima/tutte le pagine.
                    </p>
                  </div>
                  <button
                    id="btn-open-signature-pad"
                    type="button"
                    onClick={onOpenSignaturePad}
                    className="min-h-[42px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    {config.signature.pngDataUrl ? 'Ridisegna' : 'Firma'}
                  </button>
                </div>

                {config.signature.pngDataUrl && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex items-center justify-between gap-3">
                      <img
                        src={config.signature.pngDataUrl}
                        alt="Anteprima firma salvata"
                        className="h-12 px-2 py-1 rounded-sm border bg-[#FAF8F4] object-contain"
                        style={{ borderColor: 'var(--border-hairline)' }}
                      />
                      <label className="inline-flex items-center gap-2 text-[13px] font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={config.signature.enabled}
                          onChange={(e) =>
                            onChangeConfig((prev) => ({
                              ...prev,
                              signature: { ...prev.signature, enabled: e.target.checked },
                            }))
                          }
                          className="w-5 h-5 accent-[#9A3224]"
                        />
                        Attiva su export
                      </label>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'last', label: 'Ultima pag.' },
                          { id: 'first', label: 'Prima pag.' },
                          { id: 'all', label: 'Tutte' },
                        ] as const
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() =>
                            onChangeConfig((prev) => ({
                              ...prev,
                              signature: { ...prev.signature, pageTarget: t.id },
                            }))
                          }
                          className="min-h-[38px] rounded-sm text-[11px] font-semibold border cursor-pointer"
                          style={{
                            backgroundColor:
                              config.signature.pageTarget === t.id
                                ? 'var(--ink-btn)'
                                : 'var(--bg-surface)',
                            color:
                              config.signature.pageTarget === t.id
                                ? 'var(--ink-btn-text)'
                                : 'var(--text-primary)',
                            borderColor: 'var(--border-hairline)',
                          }}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'bottom-right', label: 'Basso Dx' },
                          { id: 'bottom-left', label: 'Basso Sx' },
                          { id: 'bottom-center', label: 'Basso Centro' },
                          { id: 'top-right', label: 'Alto Dx' },
                        ] as ReadonlyArray<{ id: SignaturePosition; label: string }>
                      ).map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() =>
                            onChangeConfig((prev) => ({
                              ...prev,
                              signature: { ...prev.signature, position: pos.id },
                            }))
                          }
                          className="min-h-[38px] rounded-sm text-[11px] font-semibold border cursor-pointer"
                          style={{
                            backgroundColor:
                              config.signature.position === pos.id
                                ? 'var(--accent)'
                                : 'var(--bg-surface)',
                            color:
                              config.signature.position === pos.id
                                ? '#FAF8F4'
                                : 'var(--text-primary)',
                            borderColor: 'var(--border-hairline)',
                          }}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={config.signature.caption}
                      onChange={(e) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          signature: { ...prev.signature, caption: e.target.value },
                        }))
                      }
                      placeholder="Didascalia sotto firma (es. Milano, 26/12/2026)"
                      className="w-full min-h-[42px] px-3 rounded-sm border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Cover Page Builder */}
              <div
                className="p-3.5 rounded-md border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <label className="min-h-[40px] flex items-center justify-between gap-2 cursor-pointer">
                  <div>
                    <p className="text-[14px] font-bold">Pagina Copertina Editoriale</p>
                    <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      Genera un frontespizio tipografico come pagina 1 del PDF.
                    </p>
                  </div>
                  <input
                    id="toggle-cover-page"
                    type="checkbox"
                    checked={config.coverPage.enabled}
                    onChange={(e) =>
                      onChangeConfig((prev) => ({
                        ...prev,
                        coverPage: { ...prev.coverPage, enabled: e.target.checked },
                      }))
                    }
                    className="w-5 h-5 accent-[#9A3224]"
                  />
                </label>

                {config.coverPage.enabled && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={config.coverPage.title}
                      onChange={(e) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          coverPage: { ...prev.coverPage, title: e.target.value },
                        }))
                      }
                      placeholder="Titolo copertina"
                      className="w-full min-h-[42px] px-3 rounded-sm border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                    <input
                      type="text"
                      value={config.coverPage.subtitle}
                      onChange={(e) =>
                        onChangeConfig((prev) => ({
                          ...prev,
                          coverPage: { ...prev.coverPage, subtitle: e.target.value },
                        }))
                      }
                      placeholder="Sottotitolo opzionale"
                      className="w-full min-h-[42px] px-3 rounded-sm border text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                  </div>
                )}
              </div>

              {/* Add Text / Markdown Note Page */}
              <div
                className="p-3.5 rounded-md border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <p className="text-[14px] font-bold flex items-center gap-1.5">
                  <FilePlus2 className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                  Crea Pagina Nota / Testo
                </p>
                <input
                  id="input-note-title"
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Titolo della nota o sezione"
                  className="w-full min-h-[42px] px-3 rounded-sm border text-[13px]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                  }}
                />
                <textarea
                  id="input-note-body"
                  rows={4}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Scrivi o incolla testo/Markdown da inserire come pagina nel fascicolo..."
                  className="w-full p-3 rounded-sm border text-[13px]"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-hairline)',
                  }}
                />
                <button
                  id="btn-add-note-page"
                  type="button"
                  disabled={isCreatingNote}
                  onClick={handleAddNotePage}
                  className="min-h-[44px] px-4 rounded-md font-semibold text-[13px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                >
                  {isCreatingNote ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FilePlus2 className="w-4 h-4" />
                  )}
                  Inserisci pagina nel PDF
                </button>
              </div>
            </div>
          )}

          {/* TAB 4: EXTRACT OCR TEXT & CONVERT IMAGES */}
          {tab === 'extract' && (
            <div className="space-y-4">
              {/* OCR Text Extractor */}
              <div
                className="p-3.5 rounded-md border space-y-2.5"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[14px] font-bold flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      Estrai Testo da Foto (OCR)
                    </p>
                    <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      Legge il testo dalle {photos.length} pagine caricate per copiarlo subito.
                    </p>
                  </div>
                  <button
                    id="btn-run-extract-ocr"
                    type="button"
                    disabled={photos.length === 0 || isExtractingText}
                    onClick={handleExtractOcrText}
                    className="min-h-[42px] px-3 rounded-md text-[12px] font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-45"
                    style={{ backgroundColor: 'var(--ink-btn)', color: 'var(--ink-btn-text)' }}
                  >
                    {isExtractingText ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Leggi Testo'}
                  </button>
                </div>

                {extractProgress && (
                  <p className="font-mono-index text-[11px]" style={{ color: 'var(--accent)' }}>
                    {extractProgress}
                  </p>
                )}

                {extractedText && (
                  <div className="space-y-2">
                    <textarea
                      readOnly
                      rows={6}
                      value={extractedText}
                      className="w-full p-2.5 rounded-sm border font-mono-index text-[12px]"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleCopyExtracted}
                      className="min-h-[40px] px-3 rounded-sm text-[12px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-strong)',
                      }}
                    >
                      {copiedText ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                      {copiedText ? 'Copiato!' : 'Copia testo'}
                    </button>
                  </div>
                )}
              </div>

              {/* Batch Image Format Converter */}
              <div
                className="p-3.5 rounded-md border space-y-3"
                style={{
                  backgroundColor: 'var(--bg-canvas)',
                  borderColor: 'var(--border-hairline)',
                }}
              >
                <div>
                  <p className="text-[14px] font-bold flex items-center gap-1.5">
                    <Archive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                    Converti Foto/Pagine in JPG · PNG · WEBP
                  </p>
                  <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    Esporta i fogli caricati (HEIC, SVG, DOCX, foto ritagliate) in formato immagine.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {(['jpeg', 'png', 'webp'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setTargetImgFormat(fmt)}
                      className="min-h-[40px] rounded-sm font-mono-index text-[12px] font-semibold uppercase border cursor-pointer"
                      style={{
                        backgroundColor:
                          targetImgFormat === fmt ? 'var(--ink-btn)' : 'var(--bg-surface)',
                        color:
                          targetImgFormat === fmt ? 'var(--ink-btn-text)' : 'var(--text-primary)',
                        borderColor: 'var(--border-hairline)',
                      }}
                    >
                      {fmt === 'jpeg' ? 'JPG' : fmt}
                    </button>
                  ))}
                </div>

                <button
                  id="btn-convert-images-batch"
                  type="button"
                  disabled={photos.length === 0 || isConvertingImgs}
                  onClick={handleConvertImagesBatch}
                  className="w-full min-h-[46px] rounded-md font-bold text-[13px] inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
                  style={{ backgroundColor: 'var(--accent)', color: '#FAF8F4' }}
                >
                  {isConvertingImgs ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImageIcon className="w-4 h-4" />
                  )}
                  Converti {photos.length} {photos.length === 1 ? 'foglio' : 'fogli'} in{' '}
                  {targetImgFormat === 'jpeg' ? 'JPG' : targetImgFormat.toUpperCase()}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
