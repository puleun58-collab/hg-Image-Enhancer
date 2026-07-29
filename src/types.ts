import type { EnhancementPreset as PhotoEnhancementStyle } from "./lib/enhancementParameters";

export type BrowserBucket =
  | "desktop-chromium"
  | "desktop-firefox"
  | "mobile-safari"
  | "mobile-chromium"
  | "unsupported";

export type AppPhase =
  | "idle"
  | "awaiting-oversize-decision"
  | "processing"
  | "ready"
  | "exporting"
  | "compatibility-blocked"
  | "error";

export type OutputMode = "original" | "2x" | "4x";
export type ExportFormat = "image/png" | "image/jpeg";

export type ProcessProgressStage =
  | "preparing"
  | "analyzing"
  | "detecting-faces"
  | "recommending-preset"
  | "enhancing"
  | "loading-model"
  | "upscaling"
  | "merging"
  | "rendering-preview"
  | "exporting";

export type AutoPreset =
  | "document"
  | "portrait"
  | "landscape"
  | "low-light"
  | "denoise"
  | "old-photo"
  | "general";

export type EnhancementPreset = "photo" | "face-protection" | "document";
export type DocumentColorMode =
  | "original"
  | "clean-color"
  | "grayscale"
  | "black-and-white";
export type DocumentType =
  | "auto"
  | "printed"
  | "handwriting"
  | "screenshot"
  | "camera-captured";

export interface DocumentOptions {
  type: DocumentType;
  colorMode: DocumentColorMode;
  ocrPreprocess: boolean;
  reduceMoire: boolean;
}

export interface EnhancementOptions {
  preset: EnhancementPreset;
  autoPreset: AutoPreset | null;
  recommendationApplied: boolean;
  strength: number;
  denoiseStrength: number;
  dehazeStrength: number;
  sharpenStrength: number;
  contrastStrength: number;
  saturationStrength: number;
  faceProtection: {
    enabled: boolean;
  };
  document: DocumentOptions;
}

export interface PresetConfiguration {
  enhancementPreset: EnhancementPreset;
  strength: number;
  denoiseStrength: number;
  dehazeStrength: number;
  sharpenStrength: number;
  contrastStrength: number;
  saturationStrength: number;
  faceProtectionEnabled: boolean;
  documentOptions?: DocumentOptions;
}

export interface ImageAnalysisFeatures {
  meanLuminance: number;
  medianLuminance: number;
  luminanceVariance: number;
  shadowRatio: number;
  highlightRatio: number;
  meanSaturation: number;
  saturationVariance: number;
  colorVariance: number;
  warmColorBias: number;
  chromaNoiseEstimate: number;
  edgeDensity: number;
  horizontalEdgeRatio: number;
  verticalEdgeRatio: number;
  fineDetailRatio: number;
  noiseEstimate: number;
  blurEstimate: number;
  localContrast: number;
  textLikelihood: number;
  screenshotLikelihood: number;
  portraitLikelihood: number;
  landscapeLikelihood: number;
  lowLightLikelihood: number;
  oldPhotoLikelihood: number;
  detectedFaceCount: number;
  detectedFaceAreaRatio: number;
  width: number;
  height: number;
  aspectRatio: number;
}

export interface PresetScore {
  preset: AutoPreset;
  score: number;
  reasons: string[];
}

export interface PresetRecommendation {
  recommendedPreset: AutoPreset;
  confidence: number;
  reasons: string[];
  scores: PresetScore[];
  features: ImageAnalysisFeatures;
  analysisTimeMs: number;
}

export interface DetectedFace {
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export interface FaceDetectionResult {
  faces: DetectedFace[];
  backend: "native-face-detector" | "local-skin-cluster" | "unsupported";
  detectionTimeMs: number;
  cached: boolean;
  analysisWidth: number;
  analysisHeight: number;
}

export interface CapabilityReport {
  bucket: BrowserBucket;
  supported: boolean;
  hasCanvas2D: boolean;
  hasWorker: boolean;
  hasCreateImageBitmap: boolean;
  hasOffscreenCanvas: boolean;
  hasWebGL2: boolean;
  hasWebGPU: boolean;
  reason?: string;
}

export interface ImageSource {
  file: File;
  sourceId: string;
  name: string;
  mimeType: string;
  width: number;
  height: number;
  megapixels: number;
  estimatedRgbaBytes: number;
  objectUrl: string;
}

export interface RenderResult {
  width: number;
  height: number;
  blob: Blob;
  objectUrl: string;
}

export interface ProcessedImageSet {
  preview: RenderResult;
  export: RenderResult;
  strategy: "original" | "original-clamped" | "2x" | "2x-clamped" | "4x" | "4x-clamped";
  width: number;
  height: number;
  previewScale: number;
  debugPreviewPng: Blob;
}

export interface ProcessRequest {
  source: ImageSource;
  preset: PhotoEnhancementStyle;
  strength: number;
  outputMode: OutputMode;
  outputMimeType: ExportFormat;
  jpegQuality: number;
  enhancementOptions?: EnhancementOptions;
  detectedFaces?: DetectedFace[];
}

export interface ProcessResponse extends ProcessedImageSet {
  timingMs: number;
  usedWorker: boolean;
  faceProtectionApplied: boolean;
}

export type ProcessRequestMessage = {
  type: "process";
  requestId: number;
  payload: ProcessRequest;
};

export type ProcessProgressMessage = {
  type: "progress";
  requestId: number;
  stage: ProcessProgressStage;
  completed: number;
  total: number;
  progress: number;
  message?: string;
};

export type ProcessSuccessMessage = {
  type: "success";
  requestId: number;
  result: ProcessResponse;
};

export type ProcessErrorMessage = {
  type: "error";
  requestId: number;
  message: string;
  code?: string;
};

export type ProcessCancelledMessage = {
  type: "cancelled";
  requestId: number;
};

export type ProcessCancelMessage = {
  type: "cancel";
  requestId: number;
};

export type WorkerInboundMessage = ProcessRequestMessage | ProcessCancelMessage;
export type WorkerOutboundMessage =
  | ProcessProgressMessage
  | ProcessSuccessMessage
  | ProcessErrorMessage
  | ProcessCancelledMessage;

export interface ProcessingProgress {
  requestId: number;
  stage: ProcessProgressStage;
  completed: number;
  total: number;
  progress: number;
  message?: string;
  startedAt: number;
  cancelling: boolean;
}

export interface AnalysisCacheEntry {
  sourceId: string;
  analyzerVersion: string;
  recommendation: PresetRecommendation;
  faces: DetectedFace[];
  faceDetection: FaceDetectionResult;
}

export interface ImageEnhancerDebug {
  sourceName: string | null;
  sourceId: string | null;
  exportFormat: ExportFormat;
  preset: PhotoEnhancementStyle;
  enhancementPreset: EnhancementPreset;
  detectedScene: string | null;
  recommendedPreset: PhotoEnhancementStyle | null;
  autoRecommendedPreset: AutoPreset | null;
  sceneMetrics: Record<string, number> | null;
  analysisFeatures: ImageAnalysisFeatures | null;
  presetScores: PresetScore[];
  recommendationConfidence: number | null;
  analysisTimeMs: number | null;
  analyzerVersion: string;
  faces: DetectedFace[];
  faceBackend: FaceDetectionResult["backend"] | null;
  faceDetectionTimeMs: number | null;
  faceCacheUsed: boolean;
  faceProtectionApplied: boolean;
  cacheHitCount: number;
  strength: number;
  previewObjectUrl: string | null;
  exportObjectUrl: string | null;
  debugPreviewUrl: string | null;
  strategy: string | null;
  dimensions: { width: number; height: number } | null;
  requestId: number | null;
  progress: ProcessingProgress | null;
  usedWorker: boolean | null;
}

export interface OversizeDecision {
  message: string;
}

declare global {
  interface Window {
    __imageEnhancerDebug?: ImageEnhancerDebug;
  }
}
