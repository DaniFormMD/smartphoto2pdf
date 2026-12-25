import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import { BottomActionBar } from './components/BottomActionBar';
import { CropEditorModal } from './components/CropEditorModal';
import { EmptyState } from './components/EmptyState';
import { ExportReadySheet, type ReadyExportState } from './components/ExportReadySheet';
import { HeaderBar, type ThemePreference } from './components/HeaderBar';
import { PhotoGrid } from './components/PhotoGrid';
import { PresetStrip } from './components/PresetStrip';
import { PreviewSheet } from './components/PreviewSheet';
import { SettingsSheet } from './components/SettingsSheet';
import {
  disposeImageWorker,
  disposePhotoItem,
  disposePhotoList,
  importPhotoFile,
} from './lib/imagePipeline';
import { formatBytes, revokeAllTrackedObjectUrls } from './lib/memoryGuard';
import { estimatePdfSizeBytes, generateSmartPdf } from './lib/pdfEngine';
import { validatePdfPassword } from './lib/pdfEncryption';
import { createDefaultPdfConfig, getPresetById, type PresetDefinition } from './lib/presets';
import {
  createPreparedPdfUrls,
  revokePreparedPdfUrls,
  shareOrDownloadPdf,
} from './lib/shareExport';
import type { CropQuad, ExportProgress, PdfConfig, PhotoItem, VisualFilter } from './types';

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
  const [config, setConfig] = useState<PdfConfig>(() => createDefaultPdfConfig());
  const [editingPhotoId, setEditingPhotoId] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState('');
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
    }, 4500);
  }, []);

  // Theme preference syncing
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'auto') {
      root.removeAttribute('data-theme');
    } else {
      root.setAttribute('data-theme', theme);
    }
  }, [theme]);

  // Online/offline + PWA beforeinstallprompt listeners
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

  // Deterministic memory cleanup on unmount
  useEffect(() => {
    return () => {
      revokeAllTrackedObjectUrls();
      disposeImageWorker();
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      showToast('success', 'SmartPhoto2PDF aggiunta alla schermata Home.');
    }
    setInstallPrompt(null);
  };

  const handleCycleTheme = () => {
    setTheme((prev) => (prev === 'auto' ? 'dark' : prev === 'dark' ? 'light' : 'auto'));
  };

  const handleImportFiles = useCallback(
    async (fileList: FileList | null) => {
      if (!fileList || fileList.length === 0) return;
      const files = Array.from(fileList);
      setIsImporting(true);

      const presetDef = config.preset !== 'custom' ? getPresetById(config.preset) : null;
      const defaultFilter: VisualFilter = presetDef?.defaultFilter ?? 'original';
      const autoEnableCrop = presetDef?.defaultAutoCrop ?? true;

      const imported: PhotoItem[] = [];
      let failedCount = 0;

      for (let i = 0; i < files.length; i++) {
        const file = files[i]!;
        setImportStatus(`Importazione ${i + 1}/${files.length}: ${file.name}`);
        try {
          const item = await importPhotoFile(file, {
            fileName: file.name,
            maxLongEdge: config.maxLongEdge,
            defaultFilter,
            autoEnableCrop,
          });
          imported.push(item);
        } catch {
          failedCount++;
        }
      }

      if (imported.length > 0) {
        setPhotos((prev) => [...prev, ...imported]);
        showToast(
          'success',
          imported.length === 1
            ? 'Foto aggiunta e ottimizzata in memoria locale.'
            : `${imported.length} foto aggiunte e ottimizzate in locale.`,
        );
      }

      if (failedCount > 0) {
        showToast(
          'error',
          `${failedCount} file non supportati o corrotti sono stati saltati.`,
        );
      }

      setIsImporting(false);
      setImportStatus('');
    },
    [config.maxLongEdge, config.preset, showToast],
  );

  const handleSelectPreset = (preset: PresetDefinition) => {
    setConfig((prev) => ({
      ...prev,
      ...preset.patch,
      preset: preset.id,
    }));

    setPhotos((prev) =>
      prev.map((photo) => ({
        ...photo,
        filter: preset.defaultFilter,
        cropEnabled: preset.defaultAutoCrop && Boolean(photo.detectedQuad),
      })),
    );

    showToast('info', `Preset "${preset.label}" applicato.`);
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
  };

  const handleClearAll = () => {
    setPhotos((prev) => {
      disposePhotoList(prev);
      return [];
    });
    showToast('info', 'Tutte le foto rimosse dalla memoria.');
  };

  const handleApplyFilterToAll = (filter: VisualFilter) => {
    setPhotos((prev) => prev.map((p) => ({ ...p, filter })));
    showToast('info', 'Profilo visivo applicato a tutte le foto.');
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
              // Clear cached OCR if visual geometry changed
              ocrResult: null,
            }
          : p,
      ),
    );
    setEditingPhotoId(null);
  };

  const handleCloseReadyExport = useCallback(() => {
    setReadyExport((prev) => {
      if (prev) revokePreparedPdfUrls(prev.prepared);
      return null;
    });
  }, []);

  const handleExportPdf = async () => {
    if (photos.length === 0) return;

    if (config.encryption.enabled) {
      const pwdCheck = validatePdfPassword(config.encryption.userPassword);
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
        total: photos.length,
        message: 'Preparazione elaborazione on-device...',
        percent: 5,
      });

      const result = await generateSmartPdf(photos, config, {
        onProgress: (prog) => setExportProgress(prog),
      });

      const prepared = createPreparedPdfUrls(result.bytes, result.fileName);
      const exportTitle = config.metadata.title || result.fileName;

      // Keep PDF ready in a dedicated sheet with fresh user-gesture Download, Share, Open, & Viewer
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
          `${result.pageCount} ${result.pageCount === 1 ? 'pag.' : 'pag.'}`,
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
  };

  const editingPhoto = useMemo(
    () => photos.find((p) => p.id === editingPhotoId) ?? null,
    [photos, editingPhotoId],
  );

  const pageCount = useMemo(() => {
    if (photos.length === 0) return 0;
    const perPage = config.format === 'fit' ? 1 : config.photosPerPage;
    return Math.ceil(photos.length / perPage);
  }, [photos.length, config.format, config.photosPerPage]);

  const estimatedSizeBytes = useMemo(
    () => estimatePdfSizeBytes(photos, config),
    [photos, config],
  );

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

      <main className="flex-1 w-full max-w-2xl mx-auto px-4 pt-4 pb-dock-clearance space-y-5">
        {/* Feedback Toast */}
        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="px-3.5 py-2.5 rounded-2xl text-[13px] font-medium flex items-center gap-2.5 shadow-sm"
            style={{
              backgroundColor:
                toast.kind === 'error'
                  ? 'var(--danger-soft)'
                  : toast.kind === 'success'
                    ? 'var(--success-soft)'
                    : 'var(--accent-soft)',
              color:
                toast.kind === 'error'
                  ? 'var(--danger)'
                  : toast.kind === 'success'
                    ? 'var(--success)'
                    : 'var(--accent)',
            }}
          >
            {toast.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : toast.kind === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0" />
            )}
            <span className="flex-1">{toast.message}</span>
          </div>
        )}

        {/* Active Import Spinner Banner */}
        {isImporting && (
          <div
            className="surface-card px-4 py-3 rounded-2xl flex items-center gap-3 text-[13px] font-medium"
            role="status"
          >
            <Loader2
              className="w-4 h-4 animate-spin shrink-0"
              style={{ color: 'var(--accent)' }}
            />
            <span className="truncate">{importStatus || 'Elaborazione immagini...'}</span>
          </div>
        )}

        {/* 1-Tap Presets Strip */}
        <PresetStrip activePreset={config.preset} onSelectPreset={handleSelectPreset} />

        {/* Active Configuration Summary Pills */}
        {photos.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-[12px]">
            <span
              className="px-2.5 py-1 rounded-full font-semibold"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-primary)' }}
            >
              {config.format === 'fit' ? 'Adatta foto' : config.format.toUpperCase()} ·{' '}
              {config.format === 'fit' ? '1/pag' : `${config.photosPerPage}/pag`}
            </span>
            <span
              className="px-2.5 py-1 rounded-full font-medium"
              style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-secondary)' }}
            >
              Margini {config.marginMm} mm
            </span>
            {config.maxSizeBudgetMb && (
              <span
                className="px-2.5 py-1 rounded-full font-semibold"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                Max {config.maxSizeBudgetMb} MB
              </span>
            )}
            {config.ocr.enabled && (
              <span
                className="px-2.5 py-1 rounded-full font-semibold"
                style={{ backgroundColor: 'var(--success-soft)', color: 'var(--success)' }}
              >
                OCR {config.ocr.language.toUpperCase()}
              </span>
            )}
          </div>
        )}

        {/* Main Workspace: Empty State OR Sortable Photo Grid */}
        {photos.length === 0 ? (
          <EmptyState
            onOpenCamera={() => cameraInputRef.current?.click()}
            onOpenGallery={() => galleryInputRef.current?.click()}
          />
        ) : (
          <PhotoGrid
            photos={photos}
            onReorder={setPhotos}
            onEdit={(photo) => setEditingPhotoId(photo.id)}
            onRotate={handleRotatePhoto}
            onRemove={handleRemovePhoto}
          />
        )}
      </main>

      <BottomActionBar
        photoCount={photos.length}
        isImporting={isImporting}
        exportProgress={exportProgress}
        onCameraFiles={handleImportFiles}
        onGalleryFiles={handleImportFiles}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenPreview={() => setIsPreviewOpen(true)}
        onExportPdf={handleExportPdf}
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
        config={config}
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

      <ExportReadySheet
        readyExport={readyExport}
        onClose={handleCloseReadyExport}
        onNotify={showToast}
      />
    </div>
  );
}

export default App;
