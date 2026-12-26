import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Gauge, Info, Loader2, SlidersHorizontal } from 'lucide-react';
import { BottomActionBar } from './components/BottomActionBar';
import { CommandPromptBar } from './components/CommandPromptBar';
import { CropEditorModal } from './components/CropEditorModal';
import { EmptyState } from './components/EmptyState';
import { ExportReadySheet, type ReadyExportState } from './components/ExportReadySheet';
import { HeaderBar, type ThemePreference } from './components/HeaderBar';
import { PdfToolsSheet, type ToolsTab } from './components/PdfToolsSheet';
import { PhotoGrid } from './components/PhotoGrid';
import { PresetStrip } from './components/PresetStrip';
import { PreviewSheet } from './components/PreviewSheet';
import { SettingsSheet, type SettingsTab } from './components/SettingsSheet';
import { SignatureModal } from './components/SignatureModal';
import { SplitPdfSheet } from './components/SplitPdfSheet';
import {
  disposeImageWorker,
  disposePhotoItem,
  disposePhotoList,
  importPhotoBatch,
} from './lib/imagePipeline';
import { formatBytes, revokeAllTrackedObjectUrls } from './lib/memoryGuard';
import { parseNaturalPdfCommand } from './lib/nlCommandEngine';
import {
  estimateBaselinePdfSizeBytes,
  estimatePdfSizeBytes,
  generateSmartPdf,
} from './lib/pdfEngine';
import { validatePdfPassword } from './lib/pdfEncryption';
import { createDefaultPdfConfig, getPresetById, type PresetDefinition } from './lib/presets';
import {
  createPreparedPdfUrls,
  revokePreparedPdfUrls,
  shareOrDownloadPdf,
} from './lib/shareExport';
import { analyzeAndOrderPhotos, detectChaptersFromPhotos } from './lib/smartOrderEngine';
import type {
  ChapterSegment,
  CropQuad,
  ExportProgress,
  PdfConfig,
  PhotoItem,
  VisualFilter,
} from './types';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface ToastState {
  kind: 'info' | 'success' | 'error';
  message: string;
}

const IDLE_PROGRESS: ExportProgress = {
  stage: 'idle',
  current: 0,
  total: 0,
  message: '',
  percent: 0,
};

export function App() {
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [previousOrderIds, setPreviousOrderIds] = useState<string[] | null>(null);
  const [detectedChapters, setDetectedChapters] = useState<ChapterSegment[]>([]);
  const [config, setConfig] = useState<PdfConfig>(() => createDefaultPdfConfig());
  const [previousConfigSnapshot, setPreviousConfigSnapshot] = useState<PdfConfig | null>(null);
  const [lastCommandLabels, setLastCommandLabels] = useState<string[]>([]);

  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('layout');
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isSplitOpen, setIsSplitOpen] = useState(false);
  const [isToolsOpen, setIsToolsOpen] = useState(false);
  const [toolsTab, setToolsTab] = useState<ToolsTab>('compress');
  const [routedPdfFiles, setRoutedPdfFiles] = useState<File[]>([]);
  const [isSignatureOpen, setIsSignatureOpen] = useState(false);

  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [isAnalyzingOrder, setIsAnalyzingOrder] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState('');
  const [exportProgress, setExportProgress] = useState<ExportProgress>(IDLE_PROGRESS);
  const [readyExport, setReadyExport] = useState<ReadyExportState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [theme, setTheme] = useState<ThemePreference>('auto');
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((kind: ToastState['kind'], message: string) => {
    setToast({ kind, message });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 5200);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'auto') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
  }, [theme]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  useEffect(() => {
    return () => {
      revokeAllTrackedObjectUrls();
      disposeImageWorker();
    };
  }, []);

  const activeChapters = useMemo(() => {
    if (photos.length === 0) return [];
    if (detectedChapters.length > 0) return detectedChapters;
    return detectChaptersFromPhotos(photos);
  }, [photos, detectedChapters]);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('success', 'PDF MST aggiunta alla schermata Home.');
    }
    setInstallPrompt(null);
  };

  const handleCycleTheme = () => {
    setTheme((prev) => (prev === 'auto' ? 'dark' : prev === 'dark' ? 'light' : 'auto'));
  };

  const handleImportArrayFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setIsImporting(true);
      setDetectedChapters([]);
      setPreviousOrderIds(null);

      const presetDef = config.preset !== 'custom' ? getPresetById(config.preset) : null;
      const defaultFilter: VisualFilter = presetDef?.defaultFilter ?? 'original';
      const autoEnableCrop = presetDef?.defaultAutoCrop ?? true;

      const { importedCount, failedCount, pdfFiles } = await importPhotoBatch(files, {
        maxLongEdge: config.maxLongEdge,
        defaultFilter,
        autoEnableCrop,
        onProgress: (done, total, name) => {
          setImportStatus(`Conversione e carico ${done}/${total} · ${name}`);
        },
        onChunkReady: (chunk) => {
          setPhotos((prev) => [...prev, ...chunk]);
        },
      });

      if (importedCount > 0) {
        showToast(
          'success',
          importedCount === 1
            ? '1 pagina aggiunta e indicizzata in memoria locale.'
            : `${importedCount} pagine aggiunte (modalità salva-RAM attiva).`,
        );
      }

      if (pdfFiles.length > 0) {
        setRoutedPdfFiles(pdfFiles);
        setToolsTab(pdfFiles.length >= 2 ? 'merge' : 'edit');
        setIsToolsOpen(true);
        showToast(
          'info',
          pdfFiles.length >= 2
            ? `${pdfFiles.length} PDF aperti in Strumenti → Unisci PDF.`
            : `PDF aperto in Strumenti → Modifica PDF.`,
        );
      }

      if (failedCount > 0) {
        showToast('error', `${failedCount} file non supportati o danneggiati sono stati saltati.`);
      }

      setIsImporting(false);
      setImportStatus('');
    },
    [config.maxLongEdge, config.preset, showToast],
  );

  const handleImportFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      await handleImportArrayFiles(Array.from(fileList));
    },
    [handleImportArrayFiles],
  );

  const handleAutoOrder = useCallback(
    async (useOcr: boolean) => {
      if (photos.length < 2) return;
      setIsAnalyzingOrder(true);
      setAnalysisStatus(
        useOcr
          ? 'Avvio lettura OCR di numeri pagina e capitoli...'
          : 'Analisi EXIF, nomi file e contesto visivo...',
      );

      try {
        const snapshotOrder = photos.map((p) => p.id);
        const result = await analyzeAndOrderPhotos(photos, {
          useOcr,
          ocrLanguage: config.ocr.language,
          onProgress: (_cur, _tot, msg) => setAnalysisStatus(msg),
        });

        const byId = new Map(photos.map((p) => [p.id, p]));
        const reordered: PhotoItem[] = [];
        for (const id of result.orderedIds) {
          const item = byId.get(id);
          if (item) {
            reordered.push({
              ...item,
              detectedPageNumber: result.detectedPageNumbers[id] ?? item.detectedPageNumber ?? null,
              detectedChapterTitle:
                result.detectedChapterTitles[id] ?? item.detectedChapterTitle ?? null,
            });
          }
        }

        setPhotos(reordered);
        setDetectedChapters(result.chapters);
        if (result.changedOrder) {
          setPreviousOrderIds(snapshotOrder);
        }
        showToast('success', result.summary);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Errore analisi automatica ordine.';
        showToast('error', msg);
      } finally {
        setIsAnalyzingOrder(false);
        setAnalysisStatus('');
      }
    },
    [photos, config.ocr.language, showToast],
  );

  const handleUndoOrder = () => {
    if (!previousOrderIds) return;
    setPhotos((prev) => {
      const byId = new Map(prev.map((p) => [p.id, p]));
      const restored: PhotoItem[] = [];
      for (const id of previousOrderIds) {
        const item = byId.get(id);
        if (item) restored.push(item);
      }
      for (const p of prev) {
        if (!previousOrderIds.includes(p.id)) restored.push(p);
      }
      return restored;
    });
    setPreviousOrderIds(null);
    setDetectedChapters([]);
    showToast('info', 'Ordine precedente ripristinato.');
  };

  const handleReorderManual = (nextPhotos: PhotoItem[]) => {
    setPhotos(nextPhotos);
    setDetectedChapters([]);
    setPreviousOrderIds(null);
  };

  const handleCloseReadyExport = useCallback(() => {
    setReadyExport((prev) => {
      if (prev) revokePreparedPdfUrls(prev.prepared);
      return null;
    });
  }, []);

  const executeExportWithConfig = useCallback(
    async (targetPhotos: PhotoItem[], targetConfig: PdfConfig) => {
      if (targetPhotos.length === 0) return;

      if (targetConfig.encryption.enabled) {
        const pwdCheck = validatePdfPassword(targetConfig.encryption.userPassword);
        if (!pwdCheck.valid) {
          setIsSettingsOpen(true);
          showToast('error', pwdCheck.reason ?? 'Controlla la password PDF nelle Opzioni.');
          return;
        }
      }

      try {
        setExportProgress({
          stage: 'preparing',
          current: 0,
          total: targetPhotos.length,
          message: 'Avvio composizione streaming on-device...',
          percent: 5,
        });

        const result = await generateSmartPdf(targetPhotos, targetConfig, {
          onProgress: (prog) => setExportProgress(prog),
        });

        const prepared = createPreparedPdfUrls(result.bytes, result.fileName);
        const exportTitle = targetConfig.metadata.title || result.fileName;

        setReadyExport((prev) => {
          if (prev) revokePreparedPdfUrls(prev.prepared);
          return { result, prepared, title: exportTitle };
        });

        const shareRes = await shareOrDownloadPdf(
          result.bytes,
          result.fileName,
          exportTitle,
          prepared.pdfUrl,
        );

        if (shareRes.method === 'cancelled') {
          showToast('info', 'Condivisione annullata: puoi scaricare il PDF dalla scheda aperta.');
        } else {
          const suffixParts: string[] = [
            `${result.pageCount} pag.`,
            formatBytes(result.sizeBytes),
          ];
          if (result.ocrApplied) suffixParts.push('OCR');
          if (result.encrypted) suffixParts.push('Protetto');
          showToast(
            'success',
            `${shareRes.method === 'web-share' ? 'PDF condiviso' : 'PDF pronto'}: ${suffixParts.join(' · ')}`,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Errore durante la generazione del PDF.';
        showToast('error', msg);
      } finally {
        window.setTimeout(() => setExportProgress(IDLE_PROGRESS), 600);
      }
    },
    [showToast],
  );

  const handleRunNaturalCommand = useCallback(
    (prompt: string) => {
      const parsed = parseNaturalPdfCommand(prompt, config);
      if (!parsed.hasChanges) {
        showToast(
          'info',
          'Non ho riconosciuto parametri specifici: prova es. "A4 senza bordi, B&N, max 2 MB, titolo Fatture, ordina".',
        );
        return;
      }

      setPreviousConfigSnapshot(config);
      setConfig(parsed.nextConfig);
      setLastCommandLabels(parsed.appliedLabels);

      let updatedPhotos = photos;
      const { actions } = parsed;
      if (actions.applyFilterToAll || actions.setCropAll !== undefined || actions.rotateAllDegrees) {
        updatedPhotos = photos.map((p) => ({
          ...p,
          filter: actions.applyFilterToAll ?? p.filter,
          cropEnabled:
            actions.setCropAll !== undefined
              ? actions.setCropAll && Boolean(p.detectedQuad)
              : p.cropEnabled,
          rotation: actions.rotateAllDegrees
            ? (((p.rotation + actions.rotateAllDegrees) % 360) as 0 | 90 | 180 | 270)
            : p.rotation,
        }));
        setPhotos(updatedPhotos);
      }

      showToast('success', `Applicato: ${parsed.appliedLabels.join(' · ')}`);

      if (actions.triggerAutoOrder && updatedPhotos.length >= 2) {
        void handleAutoOrder(actions.triggerAutoOrder.useOcr);
      }
      if (actions.openSplitWith) {
        setIsSplitOpen(true);
      }
      if (actions.triggerExport && updatedPhotos.length > 0) {
        void executeExportWithConfig(updatedPhotos, parsed.nextConfig);
      }
    },
    [config, photos, showToast, handleAutoOrder, executeExportWithConfig],
  );

  const handleUndoNaturalCommand = () => {
    if (!previousConfigSnapshot) return;
    setConfig(previousConfigSnapshot);
    setPreviousConfigSnapshot(null);
    setLastCommandLabels([]);
    showToast('info', 'Impostazioni precedenti ripristinate.');
  };

  const handleSelectPreset = (preset: PresetDefinition) => {
    setConfig((prev) => ({
      ...prev,
      ...preset.patch,
      preset: preset.id,
    }));

    setPhotos((prev) =>
      prev.map((photo) => ({
        ...photo,
        filter: photo.sourceKind && photo.sourceKind !== 'photo' ? 'original' : preset.defaultFilter,
        cropEnabled:
          (!photo.sourceKind || photo.sourceKind === 'photo') &&
          preset.defaultAutoCrop &&
          Boolean(photo.detectedQuad),
      })),
    );

    showToast('info', `Profilo "${preset.label}" applicato.`);
  };

  const handleRotatePhoto = (id: string) => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === id ? { ...p, rotation: ((p.rotation + 90) % 360) as 0 | 90 | 180 | 270 } : p,
      ),
    );
  };

  const handleRemovePhoto = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) disposePhotoItem(target);
      return prev.filter((p) => p.id !== id);
    });
    setDetectedChapters([]);
  };

  const handleClearAll = () => {
    setPhotos((prev) => {
      disposePhotoList(prev);
      return [];
    });
    setDetectedChapters([]);
    setPreviousOrderIds(null);
    showToast('info', 'Archivio temporaneo svuotato.');
  };

  const handleApplyFilterToAll = (filter: VisualFilter) => {
    setPhotos((prev) => prev.map((p) => ({ ...p, filter })));
    showToast('info', 'Profilo stampa applicato a tutti i fogli.');
  };

  const handleSaveEditor = (updated: {
    id: string;
    cropEnabled: boolean;
    cropQuad: CropQuad;
    filter: VisualFilter;
    rotation: 0 | 90 | 180 | 270;
  }) => {
    setPhotos((prev) =>
      prev.map((p) =>
        p.id === updated.id
          ? {
              ...p,
              cropEnabled: updated.cropEnabled,
              cropQuad: updated.cropQuad,
              filter: updated.filter,
              rotation: updated.rotation,
              ocrResult: null,
            }
          : p,
      ),
    );
    setEditingPhotoId(null);
  };

  const handleSaveSignature = (pngDataUrl: string) => {
    setConfig((prev) => ({
      ...prev,
      preset: 'custom',
      signature: {
        ...prev.signature,
        enabled: true,
        pngDataUrl,
      },
    }));
    setIsSignatureOpen(false);
    showToast('success', 'Firma salvata e attivata per il PDF.');
  };

  const editingPhoto = useMemo(
    () => photos.find((p) => p.id === editingPhotoId) ?? null,
    [photos, editingPhotoId],
  );

  const pageCount = useMemo(() => {
    if (photos.length === 0) return 0;
    const perPage = config.format === 'fit' ? 1 : config.photosPerPage;
    return Math.ceil(photos.length / perPage) + (config.coverPage.enabled ? 1 : 0);
  }, [photos.length, config.format, config.photosPerPage, config.coverPage.enabled]);

  const estimatedSizeBytes = useMemo(
    () => estimatePdfSizeBytes(photos, config),
    [photos, config],
  );

  const baselineSizeBytes = useMemo(
    () => estimateBaselinePdfSizeBytes(photos),
    [photos],
  );

  const openSettingsAt = (tab: SettingsTab) => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  };

  return (
    <div className="min-h-dvh flex flex-col">
      <HeaderBar
        photoCount={photos.length}
        pageCount={pageCount}
        estimatedSizeBytes={estimatedSizeBytes}
        isOffline={isOffline}
        canInstallPwa={installPrompt !== null}
        theme={theme}
        onInstallPwa={handleInstallPwa}
        onCycleTheme={handleCycleTheme}
        onClearAll={handleClearAll}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-3.5 pb-dock-clearance space-y-3.5">
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="px-3.5 py-2.5 rounded-xl border text-[13px] font-medium flex items-center gap-2.5"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor:
                toast.kind === 'error'
                  ? 'var(--danger)'
                  : toast.kind === 'success'
                    ? 'var(--success)'
                    : 'var(--border-strong)',
              color:
                toast.kind === 'error'
                  ? 'var(--danger)'
                  : toast.kind === 'success'
                    ? 'var(--success)'
                    : 'var(--text-primary)',
            }}
          >
            {toast.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : toast.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <Info className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            )}
            <span className="flex-1">{toast.message}</span>
          </div>
        )}

        {isImporting && (
          <div
            className="surface-card px-3.5 py-2.5 rounded-xl flex items-center gap-2.5 text-[12.5px] font-medium"
            role="status"
          >
            <Loader2
              className="w-4 h-4 animate-spin shrink-0"
              style={{ color: 'var(--accent)' }}
            />
            <span className="truncate">{importStatus || 'Conversione e caricamento file...'}</span>
          </div>
        )}

        {photos.length === 0 ? (
          <>
            <EmptyState
              onOpenCamera={() => cameraInputRef.current?.click()}
              onOpenGallery={() => galleryInputRef.current?.click()}
              onOpenSplitter={() => setIsSplitOpen(true)}
              onOpenCompressPdf={() => {
                setToolsTab('compress');
                setIsToolsOpen(true);
              }}
              onOpenMergePdf={() => {
                setToolsTab('merge');
                setIsToolsOpen(true);
              }}
              onOpenTools={() => {
                setToolsTab('sign-note');
                setIsToolsOpen(true);
              }}
            />

            <CommandPromptBar
              lastAppliedLabels={lastCommandLabels}
              canUndoCommand={previousConfigSnapshot !== null}
              onRunCommand={handleRunNaturalCommand}
              onUndoCommand={handleUndoNaturalCommand}
            />

            <PresetStrip activePreset={config.preset} onSelectPreset={handleSelectPreset} />
          </>
        ) : (
          <>
            <CommandPromptBar
              lastAppliedLabels={lastCommandLabels}
              canUndoCommand={previousConfigSnapshot !== null}
              onRunCommand={handleRunNaturalCommand}
              onUndoCommand={handleUndoNaturalCommand}
            />

            <PresetStrip activePreset={config.preset} onSelectPreset={handleSelectPreset} />

            {/* Interactive quick-shortcut pills (1-tap jump to Page / Compressor / OCR / Branding) */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                id="btn-quick-layout"
                type="button"
                onClick={() => openSettingsAt('layout')}
                className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-hairline)',
                  color: 'var(--text-primary)',
                }}
              >
                <SlidersHorizontal className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
                {config.format === 'fit' ? 'Adatta' : config.format.toUpperCase()} ·{' '}
                {config.imageFit === 'fill'
                  ? 'Zero bordi'
                  : config.imageFit === 'smart'
                    ? 'Anti-Bordi'
                    : 'Intera'}{' '}
                · {config.marginMm} mm
              </button>

              <button
                id="btn-quick-compressor"
                type="button"
                onClick={() => openSettingsAt('quality')}
                className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border inline-flex items-center gap-1.5 cursor-pointer"
                style={{
                  backgroundColor: config.maxSizeBudgetMb ? 'var(--accent-soft)' : 'var(--bg-surface)',
                  borderColor: config.maxSizeBudgetMb ? 'var(--accent)' : 'var(--border-hairline)',
                  color: config.maxSizeBudgetMb ? 'var(--accent)' : 'var(--text-primary)',
                }}
              >
                <Gauge className="w-3.5 h-3.5" />
                {config.maxSizeBudgetMb
                  ? `Limite: ${config.maxSizeBudgetMb >= 1024 ? '1 GB' : `${config.maxSizeBudgetMb} MB`}`
                  : `Compressore: ${Math.round(config.quality * 100)}%`}
                {config.compressor.convertToGrayscale ? ' · Grigi' : ''}
              </button>

              {config.coverPage.enabled && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsTab('sign-note');
                    setIsToolsOpen(true);
                  }}
                  className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    borderColor: 'var(--accent)',
                    color: 'var(--accent)',
                  }}
                >
                  Copertina
                </button>
              )}

              {config.signature.enabled && config.signature.pngDataUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsTab('sign-note');
                    setIsToolsOpen(true);
                  }}
                  className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--success-soft)',
                    borderColor: 'var(--success)',
                    color: 'var(--success)',
                  }}
                >
                  Firma attiva
                </button>
              )}

              {config.ocr.enabled && (
                <button
                  type="button"
                  onClick={() => openSettingsAt('ocr')}
                  className="min-h-[34px] px-3 rounded-full text-[11.5px] font-semibold border cursor-pointer"
                  style={{
                    backgroundColor: 'var(--success-soft)',
                    borderColor: 'var(--success)',
                    color: 'var(--success)',
                  }}
                >
                  OCR {config.ocr.language.toUpperCase()}
                </button>
              )}
            </div>

            <PhotoGrid
              photos={photos}
              chapters={activeChapters}
              isAnalyzingOrder={isAnalyzingOrder}
              analysisStatus={analysisStatus}
              canUndoOrder={previousOrderIds !== null}
              onReorder={handleReorderManual}
              onAutoOrder={handleAutoOrder}
              onUndoOrder={handleUndoOrder}
              onOpenSplitter={() => setIsSplitOpen(true)}
              onEdit={(photo) => setEditingPhotoId(photo.id)}
              onRotate={handleRotatePhoto}
              onRemove={handleRemovePhoto}
            />
          </>
        )}
      </main>

      <BottomActionBar
        photoCount={photos.length}
        isImporting={isImporting}
        hasCustomBadge={config.maxSizeBudgetMb !== null || config.encryption.enabled}
        exportProgress={exportProgress}
        onCameraFiles={handleImportFiles}
        onGalleryFiles={handleImportFiles}
        onOpenSplitter={() => setIsSplitOpen(true)}
        onOpenTools={() => {
          setToolsTab(photos.length > 0 ? 'sign-note' : 'compress');
          setIsToolsOpen(true);
        }}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenPreview={() => setIsPreviewOpen(true)}
        onExportPdf={() => void executeExportWithConfig(photos, config)}
        cameraInputRef={cameraInputRef}
        galleryInputRef={galleryInputRef}
      />

      {editingPhoto && (
        <CropEditorModal
          photo={editingPhoto}
          onSave={handleSaveEditor}
          onClose={() => setEditingPhotoId(null)}
        />
      )}

      <SettingsSheet
        isOpen={isSettingsOpen}
        activeTab={settingsTab}
        onChangeTab={setSettingsTab}
        config={config}
        photoCount={photos.length}
        estimatedSizeBytes={estimatedSizeBytes}
        baselineSizeBytes={baselineSizeBytes}
        onChangeConfig={setConfig}
        onApplyFilterToAll={handleApplyFilterToAll}
        onClose={() => setIsSettingsOpen(false)}
      />

      <PreviewSheet
        isOpen={isPreviewOpen}
        photos={photos}
        config={config}
        estimatedSizeBytes={estimatedSizeBytes}
        onClose={() => setIsPreviewOpen(false)}
      />

      <SplitPdfSheet
        isOpen={isSplitOpen}
        photos={photos}
        detectedChapters={activeChapters}
        config={config}
        onClose={() => setIsSplitOpen(false)}
        onNotify={showToast}
      />

      <PdfToolsSheet
        isOpen={isToolsOpen}
        activeTab={toolsTab}
        onChangeTab={setToolsTab}
        initialPdfFiles={routedPdfFiles}
        photos={photos}
        config={config}
        onChangeConfig={setConfig}
        onOpenSignaturePad={() => setIsSignatureOpen(true)}
        onInsertConvertedFiles={handleImportArrayFiles}
        onClose={() => setIsToolsOpen(false)}
        onNotify={showToast}
      />

      <SignatureModal
        isOpen={isSignatureOpen}
        initialDataUrl={config.signature.pngDataUrl}
        onSave={handleSaveSignature}
        onClose={() => setIsSignatureOpen(false)}
      />

      <ExportReadySheet
        readyExport={readyExport}
        onClose={handleCloseReadyExport}
        onNotify={showToast}
      />
    </div>
  );
}

export default App;
