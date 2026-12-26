import type { CompressionProfile, CompressorConfig, PdfConfig, PresetId, VisualFilter } from '../types';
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

export interface CompressorProfileDefinition {
  id: Exclude<CompressionProfile, 'custom'>;
  label: string;
  hint: string;
  quality: number;
  maxLongEdge: number;
  imageScalePercent: number;
  convertToGrayscale: boolean;
  stripMetadata: boolean;
  compressObjectStreams: boolean;
}

export const COMPRESSOR_PROFILES: readonly CompressorProfileDefinition[] = [
  {
    id: 'original',
    label: 'Massima',
    hint: 'Qualità stampa · 94%',
    quality: 0.94,
    maxLongEdge: 3200,
    imageScalePercent: 100,
    convertToGrayscale: false,
    stripMetadata: false,
    compressObjectStreams: true,
  },
  {
    id: 'balanced',
    label: 'Bilanciata',
    hint: 'Uso quotidiano · 82%',
    quality: 0.82,
    maxLongEdge: 2400,
    imageScalePercent: 100,
    convertToGrayscale: false,
    stripMetadata: true,
    compressObjectStreams: true,
  },
  {
    id: 'compact',
    label: 'Compatta',
    hint: 'Email / Chat · 68%',
    quality: 0.68,
    maxLongEdge: 1800,
    imageScalePercent: 85,
    convertToGrayscale: false,
    stripMetadata: true,
    compressObjectStreams: true,
  },
  {
    id: 'extreme',
    label: 'Leggera B/N',
    hint: 'Peso minimo · Grigi',
    quality: 0.56,
    maxLongEdge: 1400,
    imageScalePercent: 75,
    convertToGrayscale: true,
    stripMetadata: true,
    compressObjectStreams: true,
  },
] as const;

export function createDefaultCompressorConfig(): CompressorConfig {
  return {
    profile: 'balanced',
    imageScalePercent: 100,
    convertToGrayscale: false,
    stripMetadata: true,
    compressObjectStreams: true,
  };
}

export const PRESETS: readonly PresetDefinition[] = [
  {
    id: 'scan',
    label: 'Scansione Documento',
    shortLabel: 'Scansione',
    description: 'A4, auto-crop, anti-bordi, filtro nitido, OCR ricercabile',
    badge: 'A4 · Nitido · OCR',
    defaultFilter: 'document',
    defaultAutoCrop: true,
    patch: {
      preset: 'scan',
      format: 'a4',
      orientation: 'auto',
      photosPerPage: 1,
      imageFit: 'smart',
      marginMm: 3,
      backgroundColor: '#FFFFFF',
      showExifCaption: false,
      quality: 0.85,
      maxLongEdge: 2400,
      maxSizeBudgetMb: null,
      compressor: {
        profile: 'balanced',
        imageScalePercent: 100,
        convertToGrayscale: false,
        stripMetadata: true,
        compressObjectStreams: true,
      },
      ocr: { enabled: true, language: 'ita+eng' },
    },
  },
  {
    id: 'album',
    label: 'Album Foto',
    shortLabel: 'Album Foto',
    description: '2 foto/pagina, riempimento pulito, data EXIF, carta avorio',
    badge: '2/pag · Carta Avorio',
    defaultFilter: 'original',
    defaultAutoCrop: false,
    patch: {
      preset: 'album',
      format: 'a4',
      orientation: 'portrait',
      photosPerPage: 2,
      imageFit: 'smart',
      marginMm: 6,
      backgroundColor: '#FAF8F4',
      showExifCaption: true,
      quality: 0.9,
      maxLongEdge: 2400,
      maxSizeBudgetMb: null,
      compressor: {
        profile: 'original',
        imageScalePercent: 100,
        convertToGrayscale: false,
        stripMetadata: false,
        compressObjectStreams: true,
      },
      ocr: { enabled: false, language: 'ita' },
    },
  },
  {
    id: 'lightweight',
    label: 'Compatto Mail',
    shortLabel: 'Compatto',
    description: 'A4, anti-bordi, compressione bilanciata senza limite forzato',
    badge: 'Leggero · Modificabile',
    defaultFilter: 'balanced',
    defaultAutoCrop: false,
    patch: {
      preset: 'lightweight',
      format: 'a4',
      orientation: 'auto',
      photosPerPage: 1,
      imageFit: 'smart',
      marginMm: 2,
      backgroundColor: '#FFFFFF',
      showExifCaption: false,
      quality: 0.72,
      maxLongEdge: 1800,
      // Explicitly null: weight limit is opt-in & manual in Compressor settings
      maxSizeBudgetMb: null,
      compressor: {
        profile: 'compact',
        imageScalePercent: 85,
        convertToGrayscale: false,
        stripMetadata: true,
        compressObjectStreams: true,
      },
      ocr: { enabled: false, language: 'ita' },
    },
  },
] as const;

export function createDefaultPdfConfig(): PdfConfig {
  return {
    preset: 'custom',
    format: 'a4',
    orientation: 'auto',
    photosPerPage: 1,
    imageFit: 'smart',
    marginMm: 2,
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
    coverPage: {
      enabled: false,
      title: 'Documento PDF MST',
      subtitle: '',
      author: '',
      dateText: '',
    },
    signature: {
      enabled: false,
      pngDataUrl: '',
      pageTarget: 'last',
      position: 'bottom-right',
      widthRatio: 0.26,
      caption: '',
    },
    metadata: {
      title: 'Documento PDF MST',
      author: '',
    },
    quality: 0.84,
    maxLongEdge: DEFAULT_MAX_LONG_EDGE,
    maxSizeBudgetMb: null,
    compressor: createDefaultCompressorConfig(),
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
