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

export type PageFormat = 'a4' | 'letter' | 'a5' | 'fit';

export type OrientationMode = 'auto' | 'portrait' | 'landscape';

export type PhotosPerPage = 1 | 2 | 4;

export type OcrLanguage = 'ita' | 'eng' | 'ita+eng';

export type PresetId = 'scan' | 'album' | 'lightweight' | 'custom';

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

export interface PhotoItem {
  id: string;
  name: string;
  /** Normalized image blob (HEIC converted to JPEG/PNG on import) */
  blob: Blob;
  mimeType: string;
  originalWidth: number;
  originalHeight: number;
  /** Safe capped working dimensions respecting maxLongEdge */
  width: number;
  height: number;
  sizeBytes: number;
  /** Lightweight thumbnail ObjectURL for smooth mobile scrolling */
  thumbnailUrl: string;
  /** Working resolution preview ObjectURL for crop/filter editor */
  workingUrl: string;
  rotation: 0 | 90 | 180 | 270;
  cropEnabled: boolean;
  cropQuad: CropQuad;
  detectedQuad: CropQuad | null;
  detectedConfidence: number;
  filter: VisualFilter;
  exifDate: string | null;
  ocrResult: OcrPageResult | null;
}

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  /** 0.05 to 0.8 */
  opacity: number;
  /** Degrees, e.g. -45 */
  rotation: number;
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

export interface PdfConfig {
  preset: PresetId;
  format: PageFormat;
  orientation: OrientationMode;
  photosPerPage: PhotosPerPage;
  /** 0..30 mm */
  marginMm: number;
  /** Hex color e.g. #FFFFFF */
  backgroundColor: string;
  showExifCaption: boolean;
  headerText: string;
  footerText: string;
  watermark: WatermarkConfig;
  metadata: PdfMetadataConfig;
  /** JPEG quality 0.30..0.98 */
  quality: number;
  /** Max long edge in pixels (e.g. 2400) for mobile RAM safety */
  maxLongEdge: number;
  /** Optional target max PDF size in MB (e.g. 2, 5, 10) */
  maxSizeBudgetMb: number | null;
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
