import type { PdfConfig, PresetId, VisualFilter } from '../types';
import { DEFAULT_MAX_LONG_EDGE } from './memoryGuard';

export interface PresetDefinition {
  id: Exclude<PresetId, 'custom'>;
  label: string;
  shortLabel: string;
  description: string;
  badge: string;
  defaultFilter: VisualFilter;
  defaultAutoCrop: boolean;
  patch: Partial<PdfConfig>;
}

export const PRESETS: readonly PresetDefinition[] = [
  {
    id: 'scan',
    label: 'Scansione Documento',
    shortLabel: 'Scansione',
    description: 'A4, auto-crop, filtro nitido, OCR ricercabile attivo',
    badge: 'A4 · OCR',
    defaultFilter: 'document',
    defaultAutoCrop: true,
    patch: {
      preset: 'scan',
      format: 'a4',
      orientation: 'auto',
      photosPerPage: 1,
      marginMm: 8,
      backgroundColor: '#FFFFFF',
      showExifCaption: false,
      quality: 0.85,
      maxLongEdge: 2200,
      maxSizeBudgetMb: null,
      ocr: { enabled: true, language: 'ita+eng' },
    },
  },
  {
    id: 'album',
    label: 'Album Foto',
    shortLabel: 'Album Foto',
    description: '2 foto/pagina, margini 12 mm, data EXIF, colori originali',
    badge: '2/pag · EXIF',
    defaultFilter: 'original',
    defaultAutoCrop: false,
    patch: {
      preset: 'album',
      format: 'a4',
      orientation: 'portrait',
      photosPerPage: 2,
      marginMm: 12,
      backgroundColor: '#FAF9F6',
      showExifCaption: true,
      quality: 0.9,
      maxLongEdge: 2400,
      maxSizeBudgetMb: null,
      ocr: { enabled: false, language: 'ita' },
    },
  },
  {
    id: 'lightweight',
    label: 'Allegato Leggero',
    shortLabel: 'Leggero <5MB',
    description: 'A4, target massimo 5 MB, orientamento automatico',
    badge: 'Max 5 MB',
    defaultFilter: 'balanced',
    defaultAutoCrop: false,
    patch: {
      preset: 'lightweight',
      format: 'a4',
      orientation: 'auto',
      photosPerPage: 1,
      marginMm: 6,
      backgroundColor: '#FFFFFF',
      showExifCaption: false,
      quality: 0.78,
      maxLongEdge: 1800,
      maxSizeBudgetMb: 5,
      ocr: { enabled: false, language: 'ita' },
    },
  },
] as const;

export function createDefaultPdfConfig(): PdfConfig {
  return {
    preset: 'lightweight',
    format: 'a4',
    orientation: 'auto',
    photosPerPage: 1,
    marginMm: 8,
    backgroundColor: '#FFFFFF',
    showExifCaption: false,
    headerText: '',
    footerText: 'Pagina {pagina} di {totale}',
    watermark: {
      enabled: false,
      text: 'RISERVATO',
      opacity: 0.16,
      rotation: -40,
    },
    metadata: {
      title: 'Documento SmartPhoto2PDF',
      author: '',
    },
    quality: 0.84,
    maxLongEdge: DEFAULT_MAX_LONG_EDGE,
    maxSizeBudgetMb: null,
    ocr: {
      enabled: false,
      language: 'ita',
    },
    encryption: {
      enabled: false,
      userPassword: '',
    },
  };
}

export function getPresetById(id: Exclude<PresetId, 'custom'>): PresetDefinition {
  const found = PRESETS.find((p) => p.id === id);
  return found ?? PRESETS[0]!;
}
