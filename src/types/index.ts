export interface Point {
  /** Normalized horizontal coordinate in range [0, 1] */
  x: number;
  /** Normalized vertical coordinate in range [0, 1] */
  y: number;
}

export interface CropQuad {
  topLeft: Point;
  topRight: Point;
  bottomRight: Point;
  bottomLeft: Point;
}

export type CornerKey = keyof CropQuad;

export type VisualFilter = 'original' | 'document' | 'bw' | 'balanced';

export type ImageFitMode = 'smart' | 'fill' | 'contain';

export type PageFormat = 'a4' | 'letter' | 'a5' | 'fit';

export type OrientationMode = 'auto' | 'portrait' | 'landscape';

export type PhotosPerPage = 1 | 2 | 4;

export type OcrLanguage = 'ita' | 'eng' | 'ita+eng';

export type PresetId = 'scan' | 'album' | 'lightweight' | 'custom';

export type SourceFileKind =
  | 'photo'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'ppt'
  | 'csv'
  | 'markdown'
  | 'text'
  | 'html'
  | 'svg'
  | 'note';

export interface OcrWordBox {
  text: string;
  /** Normalized bounding box [0..1] relative to the processed image */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrPageResult {
  text: string;
  words: OcrWordBox[];
  confidence: number;
  language: OcrLanguage;
}

/**
 * Compact visual & layout fingerprint computed at import time (~1 ms per image)
 * for on-device context clustering, chapter detection, and cover-page heuristics.
 */
export interface PhotoVisualProfile {
  /** 16-bin normalized color/luminance vector (length 48: 4x4 grid of RGB means in [0..1]) */
  gridRgb: number[];
  /** Global average brightness [0..1] */
  meanBrightness: number;
  /** Colorfulness / chroma variance [0..1] (low = document/page, high = photograph) */
  colorfulness: number;
  /** Edge / ink density estimate [0..1] */
  edgeDensity: number;
  /** Fraction of pixels that look like bright paper (> 0.78 luma, low chroma) */
  paperRatio: number;
  /** True when the image resembles a document / book page rather than a camera photo */
  looksLikeDocument: boolean;
}

export interface PhotoItem {
  id: string;
  name: string;
  /** Normalized image blob (HEIC/DOCX/XLSX/PPTX/PPT/MD/CSV/TXT/SVG rendered into image Blob) */
  blob: Blob;
  mimeType: string;
  sourceKind?: SourceFileKind;
  originalWidth: number;
  originalHeight: number;
  /** Safe capped working dimensions respecting maxLongEdge */
  width: number;
  height: number;
  sizeBytes: number;
  /** Lightweight thumbnail ObjectURL for smooth scrolling even with 200+ photos */
  thumbnailUrl: string;
  /** Lazily generated only when opening the Crop Editor (null at rest to save mobile RAM) */
  workingUrl: string | null;
  rotation: 0 | 90 | 180 | 270;
  cropEnabled: boolean;
  cropQuad: CropQuad;
  detectedQuad: CropQuad | null;
  detectedConfidence: number;
  filter: VisualFilter;
  exifDate: string | null;
  /** Unix ms timestamp from EXIF DateTimeOriginal or file.lastModified */
  exifTimestampMs: number | null;
  /** Compact visual fingerprint for smart ordering & chapter/context detection */
  visualProfile: PhotoVisualProfile | null;
  /** Page number detected during Smart Analysis (e.g. from OCR header/footer or filename) */
  detectedPageNumber?: number | null;
  /** Chapter or section heading detected during Smart Analysis */
  detectedChapterTitle?: string | null;
  ocrResult: OcrPageResult | null;
}

export interface ChapterSegment {
  id: string;
  title: string;
  /** 1-based inclusive start page/item index */
  startPage: number;
  /** 1-based inclusive end page/item index */
  endPage: number;
  reason: string;
  /** Explicit 1-based page list when combining non-contiguous chapters into 1 single PDF */
  pageNumbers?: number[];
  /** Extracted chapter number (e.g. 1, 2, 3) when chapter numbering was recognized */
  chapterNumber?: number | null;
  /** Top keywords / topics characterizing this chapter or context block */
  keywords?: string[];
}

export interface SmartOrderResult {
  orderedIds: string[];
  chapters: ChapterSegment[];
  strategy: 'ocr-page-numbers' | 'exif-chronological' | 'natural-filename' | 'visual-context';
  summary: string;
  detectedPageNumbers: Record<string, number | null>;
  detectedChapterTitles: Record<string, string | null>;
  changedOrder: boolean;
}

export interface SplitPartOutput {
  id: string;
  title: string;
  fileName: string;
  startPage: number;
  endPage: number;
  pageCount: number;
  bytes: Uint8Array;
  sizeBytes: number;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  /** 0.05 to 0.8 */
  opacity: number;
  /** Degrees, e.g. -45 */
  rotation: number;
}

export interface CoverPageConfig {
  enabled: boolean;
  title: string;
  subtitle: string;
  author: string;
  dateText: string;
}

export type SignaturePosition = 'bottom-right' | 'bottom-left' | 'bottom-center' | 'top-right';

export interface SignatureConfig {
  enabled: boolean;
  /** Transparent PNG data URL captured from SignatureModal */
  pngDataUrl: string;
  pageTarget: 'last' | 'first' | 'all';
  position: SignaturePosition;
  /** Width ratio relative to page width (0.14..0.45) */
  widthRatio: number;
  /** Optional caption stamped beneath signature (e.g. "Firmato il 26/12/2026") */
  caption: string;
}

export interface PdfMetadataConfig {
  title: string;
  author: string;
}

export interface OcrConfig {
  enabled: boolean;
  language: OcrLanguage;
}

export interface EncryptionConfig {
  enabled: boolean;
  userPassword: string;
}

export type CompressionProfile = 'original' | 'balanced' | 'compact' | 'extreme' | 'custom';

export interface CompressorConfig {
  /** Selected quick compressor preset or 'custom' when tweaked manually */
  profile: CompressionProfile;
  /** Downscale percentage applied before JPEG encoding (40..100, default 100) */
  imageScalePercent: number;
  /** Convert color images to soft grayscale to cut PDF size ~35-50% */
  convertToGrayscale: boolean;
  /** Omit software creator/producer metadata boilerplate from output PDF */
  stripMetadata: boolean;
  /** Enable lossless PDF object-stream compression (pdf-lib useObjectStreams) */
  compressObjectStreams: boolean;
}

export interface PdfConfig {
  preset: PresetId;
  format: PageFormat;
  orientation: OrientationMode;
  photosPerPage: PhotosPerPage;
  /** How each photo adapts to its page/cell ('smart' reduces borders automatically) */
  imageFit: ImageFitMode;
  /** 0..30 mm */
  marginMm: number;
  /** Hex color e.g. #FFFFFF */
  backgroundColor: string;
  showExifCaption: boolean;
  headerText: string;
  footerText: string;
  watermark: WatermarkConfig;
  coverPage: CoverPageConfig;
  signature: SignatureConfig;
  metadata: PdfMetadataConfig;
  /** JPEG quality 0.20..0.98 */
  quality: number;
  /** Max long edge in pixels (1000..4096) */
  maxLongEdge: number;
  /** Optional user-selected target max PDF size in MB (null = disabled by default, manual 0.3..1024 MB) */
  maxSizeBudgetMb: number | null;
  /** Dedicated on-device PDF & image compressor controls */
  compressor: CompressorConfig;
  ocr: OcrConfig;
  encryption: EncryptionConfig;
}

export type ExportStage =
  | 'idle'
  | 'preparing'
  | 'processing-images'
  | 'ocr'
  | 'building-pdf'
  | 'compressing'
  | 'encrypting'
  | 'done'
  | 'error';

export interface ExportProgress {
  stage: ExportStage;
  current: number;
  total: number;
  message: string;
  percent: number;
}

export interface ProcessedImagePayload {
  id: string;
  bytes: Uint8Array;
  format: 'jpeg' | 'png';
  width: number;
  height: number;
  exifDate: string | null;
  ocrResult: OcrPageResult | null;
  sourceKind?: SourceFileKind;
}

export interface PdfGenerationResult {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  sizeBytes: number;
  appliedQuality: number;
  appliedScale: number;
  compressionIterations: number;
  budgetMet: boolean;
  encrypted: boolean;
  ocrApplied: boolean;
  ocrWarning?: string;
}

export interface DocumentDetectionResult {
  quad: CropQuad;
  confidence: number;
  isFullFrame: boolean;
}

export const FULL_FRAME_QUAD: CropQuad = {
  topLeft: { x: 0, y: 0 },
  topRight: { x: 1, y: 0 },
  bottomRight: { x: 1, y: 1 },
  bottomLeft: { x: 0, y: 1 },
};
