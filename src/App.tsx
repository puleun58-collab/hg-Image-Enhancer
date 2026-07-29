import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  ChangeEvent,
  PointerEvent as ReactPointerEvent,
  TouchEvent as ReactTouchEvent,
} from "react";
import type {
  AnalysisCacheEntry,
  AppPhase,
  AutoPreset,
  BrowserBucket,
  EnhancementOptions,
  EnhancementPreset,
  ExportFormat,
  ImageSource,
  OutputMode,
  OversizeDecision,
  ProcessResponse,
  ProcessingProgress as ProcessingProgressState,
} from "./types";
import type { EnhancementPreset as PhotoEnhancementStyle } from "./lib/enhancementParameters";
import { getCapabilityReport, getFourXSupport } from "./lib/capabilities";
import {
  FOUR_X_MAX_MEGAPIXELS,
  OUTPUT_MAX_MEGAPIXELS,
  canUseFourXSource,
  getOversizeDecision,
  inspectImageFile,
  revokeObjectUrl,
} from "./lib/image";
import { DEFAULT_JPEG_QUALITY } from "./lib/export";
import { isProcessingCancelled } from "./lib/cancellation";
import { scaleDetectedFaces } from "./lib/faceDetection";
import {
  PRESET_CONFIGURATIONS,
  configurationToOptions,
  createDefaultEnhancementOptions,
} from "./lib/presetConfigurations";
import { ANALYZER_VERSION } from "./lib/analysisCache";
import { useImageAnalysis } from "./hooks/useImageAnalysis";
import { useImageProcessor } from "./hooks/useImageProcessor";
import { ProcessingProgress } from "./components/ProcessingProgress";
import {
  AUTO_PRESET_LABELS,
  PresetRecommendation,
} from "./components/PresetRecommendation";
import { PresetSelector } from "./components/PresetSelector";
import { EnhancementModeSelector } from "./components/EnhancementModeSelector";
import { FaceProtectionControls } from "./components/FaceProtectionControls";
import { DocumentModeControls } from "./components/DocumentModeControls";
import { PrivacyNotice } from "./components/PrivacyNotice";
import { Button, SectionHeader, StatusBadge, WorkflowSteps } from "./ui";

type PendingSource = {
  source: ImageSource;
  decision: OversizeDecision | null;
};

type RecommendationState = "recommended" | "applied" | "modified" | "other-selected";

const DEFAULT_PHOTO_STYLE: PhotoEnhancementStyle = "natural";
const DEFAULT_STRENGTH = 0.4;
const PROCESS_DEBOUNCE_MS = 180;
const FACE_PRIVACY_STORAGE_KEY = "image-enhancer.face-privacy-ack.v1";
const RESULT_CACHE_LIMIT = 4;

function formatMegapixels(value: number) {
  return `${value.toFixed(1)} MP`;
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatDimensionLabel(width: number, height: number) {
  return `${width.toLocaleString()} × ${height.toLocaleString()} px`;
}

function formatBytes(value: number) {
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} B`;
}

function getBaseName(name: string) {
  const dotIndex = name.lastIndexOf(".");
  return dotIndex > 0 ? name.slice(0, dotIndex) : name;
}

function formatPhaseLabel(phase: AppPhase) {
  const labels: Record<AppPhase, string> = {
    idle: "대기",
    "awaiting-oversize-decision": "대용량 결정 대기",
    processing: "처리 중",
    ready: "준비 완료",
    exporting: "내보내는 중",
    "compatibility-blocked": "호환성 차단",
    error: "오류",
  };
  return labels[phase];
}

function formatBucketLabel(bucket: BrowserBucket) {
  const labels: Record<BrowserBucket, string> = {
    "desktop-chromium": "데스크톱 Chromium",
    "desktop-firefox": "데스크톱 Firefox",
    "mobile-safari": "iOS Safari",
    "mobile-chromium": "Android Chrome",
    unsupported: "지원되지 않음",
  };
  return labels[bucket];
}

function buildProcessKey(
  source: ImageSource,
  outputMode: OutputMode,
  photoStyle: PhotoEnhancementStyle,
  options: EnhancementOptions,
  exportFormat: ExportFormat,
) {
  return [
    source.sourceId,
    ANALYZER_VERSION,
    outputMode,
    photoStyle,
    exportFormat,
    options.preset,
    options.strength.toFixed(2),
    options.denoiseStrength.toFixed(2),
    options.dehazeStrength.toFixed(2),
    options.sharpenStrength.toFixed(2),
    options.contrastStrength.toFixed(2),
    options.saturationStrength.toFixed(2),
    options.faceProtection.enabled ? "face-on" : "face-off",
    options.document.type,
    options.document.colorMode,
    options.document.ocrPreprocess ? "ocr-on" : "ocr-off",
    options.document.reduceMoire ? "moire-on" : "moire-off",
  ].join("|");
}

function getDownloadSuffix(options: EnhancementOptions) {
  if (options.preset !== "document") return "enhanced";
  if (options.document.ocrPreprocess) return "document_ocr";
  if (options.document.colorMode === "black-and-white") return "document_bw";
  return "document";
}

function deriveLegacyScene(entry: AnalysisCacheEntry | null): string | null {
  const features = entry?.recommendation.features;
  if (!features) return null;
  if (features.lowLightLikelihood > 0.62) return "low-light";
  if (
    features.meanLuminance > 0.35
    && features.meanLuminance < 0.86
    && features.meanSaturation < 0.3
    && features.localContrast < 0.28
  ) return "haze";
  if (features.textLikelihood > 0.48) return "document";
  if (features.edgeDensity > 0.48) return "detail";
  return "general";
}

export default function App() {
  const capabilities = useMemo(() => getCapabilityReport(), []);
  const debugMode = useMemo(
    () => import.meta.env.DEV || ["localhost", "127.0.0.1"].includes(window.location.hostname),
    [],
  );
  const processor = useImageProcessor(capabilities);
  const analysis = useImageAnalysis();
  const [phase, setPhase] = useState<AppPhase>(
    capabilities.supported ? "idle" : "compatibility-blocked",
  );
  const [source, setSource] = useState<ImageSource | null>(null);
  const [pendingSource, setPendingSource] = useState<PendingSource | null>(null);
  const [result, setResult] = useState<ProcessResponse | null>(null);
  const [analysisEntry, setAnalysisEntry] = useState<AnalysisCacheEntry | null>(null);
  const [recommendationState, setRecommendationState] =
    useState<RecommendationState>("recommended");
  const [photoStyle, setPhotoStyle] =
    useState<PhotoEnhancementStyle>(DEFAULT_PHOTO_STYLE);
  const [options, setOptions] = useState<EnhancementOptions>(() => ({
    ...createDefaultEnhancementOptions(),
    strength: DEFAULT_STRENGTH,
  }));
  const [exportFormat, setExportFormat] = useState<ExportFormat>("image/png");
  const [outputMode, setOutputMode] = useState<OutputMode>("original");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [comparePosition, setComparePosition] = useState(50);
  const [isComparing, setIsComparing] = useState(false);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(
    () => localStorage.getItem(FACE_PRIVACY_STORAGE_KEY) === "true",
  );
  const [privacyReturnFocus, setPrivacyReturnFocus] = useState<HTMLElement | null>(null);
  const [faceSupportMessage, setFaceSupportMessage] = useState<string | null>(null);
  const resultCacheRef = useRef(new Map<string, ProcessResponse>());
  const completedProcessKeyRef = useRef("");
  const cacheHitCountRef = useRef(0);
  const debounceRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const compareFrameRef = useRef<HTMLDivElement | null>(null);
  const promptHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const latestSourceRef = useRef<ImageSource | null>(null);
  const debugPreviewUrlRef = useRef<string | null>(null);

  const activeProgress: ProcessingProgressState | null =
    analysis.progress ?? processor.progress;
  const busy = Boolean(activeProgress) || phase === "exporting";
  const fourXSupport = useMemo(() => getFourXSupport(capabilities), [capabilities]);

  const processCurrent = useCallback(async (
    targetSource: ImageSource,
    targetOutputMode: OutputMode,
    targetPhotoStyle: PhotoEnhancementStyle,
    targetOptions: EnhancementOptions,
    targetExportFormat: ExportFormat,
    targetAnalysis: AnalysisCacheEntry | null,
  ) => {
    const processKey = buildProcessKey(
      targetSource,
      targetOutputMode,
      targetPhotoStyle,
      targetOptions,
      targetExportFormat,
    );
    const cached = resultCacheRef.current.get(processKey);
    if (cached) {
      cacheHitCountRef.current += 1;
      completedProcessKeyRef.current = processKey;
      setResult(cached);
      setComparePosition(50);
      setErrorMessage(null);
      setPhase("ready");
      return;
    }

    setErrorMessage(null);
    setPhase("processing");
    const faces = targetAnalysis
      ? scaleDetectedFaces(
          targetAnalysis.faces,
          targetAnalysis.faceDetection.analysisWidth,
          targetAnalysis.faceDetection.analysisHeight,
          targetSource.width,
          targetSource.height,
        )
      : [];
    try {
      const response = await processor.process({
        source: targetSource,
        preset: targetPhotoStyle,
        strength: targetOptions.strength,
        outputMode: targetOutputMode,
        outputMimeType: targetExportFormat,
        jpegQuality: DEFAULT_JPEG_QUALITY,
        enhancementOptions: targetOptions,
        detectedFaces: faces,
      });
      resultCacheRef.current.set(processKey, response);
      while (resultCacheRef.current.size > RESULT_CACHE_LIMIT) {
        const oldestKey = resultCacheRef.current.keys().next().value as string | undefined;
        if (!oldestKey) break;
        const oldest = resultCacheRef.current.get(oldestKey);
        if (oldest && oldest !== result) {
          revokeObjectUrl(oldest.preview.objectUrl);
          revokeObjectUrl(oldest.export.objectUrl);
        }
        resultCacheRef.current.delete(oldestKey);
      }
      completedProcessKeyRef.current = processKey;
      setResult(response);
      setComparePosition(50);
      setPhase("ready");
      if (
        targetOptions.preset === "face-protection"
        && targetOptions.faceProtection.enabled
        && faces.length === 0
      ) {
        setFaceSupportMessage(
          "얼굴 후보를 찾지 못해 일반 보정으로 완료했습니다. 이미지 처리는 정상적으로 유지됩니다.",
        );
      } else {
        setFaceSupportMessage(null);
      }
    } catch (error) {
      if (isProcessingCancelled(error)) {
        setPhase(result ? "ready" : "idle");
        return;
      }
      setPhase("error");
      setErrorMessage(error instanceof Error ? error.message : "이미지 처리에 실패했습니다.");
    }
  }, [processor, result]);

  const analyzeAndProcess = useCallback(async (
    nextSource: ImageSource,
    force = false,
  ) => {
    setPhase("processing");
    setErrorMessage(null);
    try {
      const nextAnalysis = await analysis.analyze(nextSource, force);
      setAnalysisEntry(nextAnalysis);
      setRecommendationState("recommended");
      await processCurrent(
        nextSource,
        outputMode,
        photoStyle,
        options,
        exportFormat,
        nextAnalysis,
      );
    } catch (error) {
      if (isProcessingCancelled(error)) {
        setPhase(result ? "ready" : "idle");
        return;
      }
      setPhase("error");
      setErrorMessage(error instanceof Error ? error.message : "이미지 분석에 실패했습니다.");
    }
  }, [analysis, exportFormat, options, outputMode, photoStyle, processCurrent, result]);

  useEffect(() => {
    latestSourceRef.current = source;
  }, [source]);

  useEffect(() => {
    if (phase === "awaiting-oversize-decision") promptHeadingRef.current?.focus();
  }, [phase]);

  useEffect(() => {
    if (!source || pendingSource || phase !== "ready") return;
    const key = buildProcessKey(source, outputMode, photoStyle, options, exportFormat);
    if (key === completedProcessKeyRef.current) return;
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      void processCurrent(
        source,
        outputMode,
        photoStyle,
        options,
        exportFormat,
        analysisEntry,
      );
    }, PROCESS_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [
    analysisEntry,
    exportFormat,
    options,
    outputMode,
    pendingSource,
    phase,
    photoStyle,
    processCurrent,
    source,
  ]);

  useEffect(() => {
    if (!debugMode) {
      window.__imageEnhancerDebug = undefined;
      return;
    }
    revokeObjectUrl(debugPreviewUrlRef.current ?? undefined);
    debugPreviewUrlRef.current = result ? URL.createObjectURL(result.debugPreviewPng) : null;
    const recommendation = analysisEntry?.recommendation ?? null;
    window.__imageEnhancerDebug = {
      sourceName: source?.name ?? null,
      sourceId: source?.sourceId ?? null,
      exportFormat,
      preset: photoStyle,
      enhancementPreset: options.preset,
      detectedScene: deriveLegacyScene(analysisEntry),
      recommendedPreset: recommendation
        ? recommendation.recommendedPreset === "document"
          ? "crisp"
          : "natural"
        : null,
      autoRecommendedPreset: recommendation?.recommendedPreset ?? null,
      sceneMetrics: recommendation?.features
        ? {
            meanLuminance: recommendation.features.meanLuminance,
            edgeDensity: recommendation.features.edgeDensity,
            noiseEstimate: recommendation.features.noiseEstimate,
          }
        : null,
      analysisFeatures: recommendation?.features ?? null,
      presetScores: recommendation?.scores ?? [],
      recommendationConfidence: recommendation?.confidence ?? null,
      analysisTimeMs: recommendation?.analysisTimeMs ?? null,
      analyzerVersion: ANALYZER_VERSION,
      faces: analysisEntry?.faces ?? [],
      faceBackend: analysisEntry?.faceDetection.backend ?? null,
      faceDetectionTimeMs: analysisEntry?.faceDetection.detectionTimeMs ?? null,
      faceCacheUsed: analysisEntry?.faceDetection.cached ?? false,
      faceProtectionApplied: result?.faceProtectionApplied ?? false,
      cacheHitCount: cacheHitCountRef.current,
      strength: options.strength,
      previewObjectUrl: result?.preview.objectUrl ?? null,
      exportObjectUrl: result?.export.objectUrl ?? null,
      debugPreviewUrl: debugPreviewUrlRef.current,
      strategy: result ? `${outputMode}:${result.strategy}` : null,
      dimensions: result ? { width: result.width, height: result.height } : null,
      requestId: activeProgress?.requestId ?? null,
      progress: activeProgress,
      usedWorker: result?.usedWorker ?? null,
    };
  }, [
    activeProgress,
    analysisEntry,
    debugMode,
    exportFormat,
    options,
    outputMode,
    photoStyle,
    result,
    source,
  ]);

  useEffect(() => () => {
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    revokeObjectUrl(latestSourceRef.current?.objectUrl);
    revokeObjectUrl(debugPreviewUrlRef.current ?? undefined);
    const seen = new Set<string>();
    for (const cached of resultCacheRef.current.values()) {
      if (!seen.has(cached.preview.objectUrl)) revokeObjectUrl(cached.preview.objectUrl);
      if (!seen.has(cached.export.objectUrl)) revokeObjectUrl(cached.export.objectUrl);
      seen.add(cached.preview.objectUrl);
      seen.add(cached.export.objectUrl);
    }
    window.__imageEnhancerDebug = undefined;
  }, []);

  const handleFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    analysis.cancel();
    processor.cancel();
    try {
      const nextSource = await inspectImageFile(file);
      if (source?.objectUrl && source.objectUrl !== nextSource.objectUrl) {
        revokeObjectUrl(source.objectUrl);
      }
      setSource(nextSource);
      setAnalysisEntry(null);
      setFaceSupportMessage(null);
      completedProcessKeyRef.current = "";
      const nextMode = outputMode === "4x"
        && !canUseFourXSource(nextSource.width, nextSource.height)
        ? "original"
        : outputMode;
      setOutputMode(nextMode);
      if (nextSource.megapixels > OUTPUT_MAX_MEGAPIXELS) {
        await analysis.analyze(nextSource).then((entry) => {
          setAnalysisEntry(entry);
          setRecommendationState("recommended");
        });
        setPendingSource({ source: nextSource, decision: getOversizeDecision(nextSource) });
        setPhase("awaiting-oversize-decision");
        return;
      }
      await analyzeAndProcess(nextSource);
    } catch (error) {
      if (isProcessingCancelled(error)) {
        setPhase(result ? "ready" : "idle");
        return;
      }
      setPhase("error");
      setErrorMessage(error instanceof Error ? error.message : "이미지를 불러오지 못했습니다.");
    }
  }, [analysis, analyzeAndProcess, outputMode, processor, result, source]);

  const handleOversizeChoice = useCallback(async (mode: OutputMode) => {
    if (!pendingSource) return;
    setPendingSource(null);
    setOutputMode(mode);
    await processCurrent(
      pendingSource.source,
      mode,
      photoStyle,
      options,
      exportFormat,
      analysisEntry,
    );
  }, [analysisEntry, exportFormat, options, pendingSource, photoStyle, processCurrent]);

  const applyAutoPreset = useCallback((preset: AutoPreset, state: RecommendationState) => {
    let next = configurationToOptions(preset, PRESET_CONFIGURATIONS[preset], true);
    if (preset === "portrait" && !privacyAcknowledged) {
      next = { ...next, faceProtection: { enabled: false } };
    }
    if (preset === "document" && analysisEntry) {
      const features = analysisEntry.recommendation.features;
      const cameraCaptured = features.screenshotLikelihood > 0.4
        && (features.chromaNoiseEstimate > 0.2 || features.noiseEstimate > 0.25);
      next = {
        ...next,
        document: {
          ...next.document,
          type: cameraCaptured
            ? "camera-captured"
            : features.screenshotLikelihood > 0.58
              ? "screenshot"
              : "auto",
          reduceMoire: false,
          ocrPreprocess: false,
        },
      };
    }
    setOptions(next);
    setPhotoStyle(
      preset === "document"
        ? "crisp"
        : preset === "low-light" || preset === "denoise" || preset === "portrait"
          ? "natural"
          : "crisp",
    );
    setRecommendationState(state);
  }, [analysisEntry, privacyAcknowledged]);

  const markModified = useCallback(() => {
    setRecommendationState((current) => current === "recommended" ? "other-selected" : "modified");
  }, []);

  const handleModeChange = useCallback((preset: EnhancementPreset) => {
    setOptions((current) => ({
      ...current,
      preset,
      faceProtection: {
        enabled: preset === "face-protection"
          ? current.faceProtection.enabled
          : false,
      },
    }));
    markModified();
  }, [markModified]);

  const handleFaceProtectionChange = useCallback((enabled: boolean) => {
    if (enabled && !privacyAcknowledged) {
      setPrivacyReturnFocus(document.activeElement as HTMLElement | null);
      setPrivacyOpen(true);
      return;
    }
    setOptions((current) => ({
      ...current,
      preset: enabled ? "face-protection" : "photo",
      faceProtection: { enabled },
    }));
    markModified();
  }, [markModified, privacyAcknowledged]);

  const confirmPrivacy = useCallback(() => {
    localStorage.setItem(FACE_PRIVACY_STORAGE_KEY, "true");
    setPrivacyAcknowledged(true);
    setPrivacyOpen(false);
    setOptions((current) => ({
      ...current,
      preset: "face-protection",
      faceProtection: { enabled: true },
    }));
    markModified();
  }, [markModified]);

  const cancelActive = useCallback(() => {
    if (analysis.progress) analysis.cancel();
    else processor.cancel();
  }, [analysis, processor]);

  const updateComparePosition = useCallback((clientX: number) => {
    const rect = compareFrameRef.current?.getBoundingClientRect();
    if (!rect?.width) return;
    setComparePosition(Math.min(100, Math.max(0, ((clientX - rect.left) / rect.width) * 100)));
  }, []);

  const handleComparePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    setIsComparing(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    updateComparePosition(event.clientX);
  }, [updateComparePosition]);

  const handleComparePointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (isComparing) updateComparePosition(event.clientX);
  }, [isComparing, updateComparePosition]);

  const handleComparePointerUp = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    setIsComparing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handleCompareTouch = useCallback((event: ReactTouchEvent<HTMLDivElement>) => {
    const touch = event.touches[0] ?? event.changedTouches[0];
    if (touch) updateComparePosition(touch.clientX);
  }, [updateComparePosition]);

  const handleExport = useCallback(() => {
    if (!result || !source || phase !== "ready") return;
    setPhase("exporting");
    try {
      const link = document.createElement("a");
      link.href = result.export.objectUrl;
      link.download = `${getBaseName(source.name)}_${getDownloadSuffix(options)}.${
        exportFormat === "image/png" ? "png" : "jpg"
      }`;
      document.body.append(link);
      link.click();
      link.remove();
      setPhase("ready");
    } catch (error) {
      setPhase("error");
      setErrorMessage(error instanceof Error ? error.message : "파일을 저장하지 못했습니다.");
    }
  }, [exportFormat, options, phase, result, source]);

  const fourXDisabledReason = useMemo(() => {
    if (!fourXSupport.supported) return fourXSupport.reason ?? "이 환경에서는 4x를 지원하지 않습니다.";
    if (source && !canUseFourXSource(source.width, source.height)) {
      return `4x는 ${FOUR_X_MAX_MEGAPIXELS.toFixed(1)}MP 이하 원본에서 사용할 수 있습니다.`;
    }
    return null;
  }, [fourXSupport, source]);

  const capabilityRows = [
    ["브라우저", formatBucketLabel(capabilities.bucket)],
    ["Canvas 2D", capabilities.hasCanvas2D ? "지원" : "미지원"],
    ["Web Worker", capabilities.hasWorker ? "지원" : "메인 스레드 fallback"],
    ["OffscreenCanvas", capabilities.hasOffscreenCanvas ? "지원" : "미지원"],
    ["4x", fourXSupport.supported ? "로컬 모델 지원" : "기능 제한"],
  ];
  const workflowStep: 1 | 2 | 3 = result && phase === "ready" ? 3 : source ? 2 : 1;
  const promptState = phase === "awaiting-oversize-decision" ? pendingSource : null;

  return (
    <>
      <a className="skip-link" href="#main-content">본문으로 건너뛰기</a>
      <main className="app-shell" id="main-content">
        <section className="panel hero-panel">
          <div className="hero-content">
            <p className="eyebrow">브라우저 기반 이미지 보정</p>
            <h1 lang="ko">
              <span>이미지를 더 선명하게,</span>
              <span>브라우저에서 바로</span>
            </h1>
            <p className="hero-copy">
              이미지는 기기 밖으로 나가지 않습니다. 일반 보정부터 4x 업스케일까지
              브라우저에서 처리하세요.
            </p>
            {capabilities.supported ? (
              <div className="hero-actions">
                <Button
                  variant="primary"
                  type="button"
                  data-action="choose-image"
                  onClick={() => fileInputRef.current?.click()}
                >
                  이미지 선택
                </Button>
                <span>PNG, JPG, WebP · 최대 출력 {OUTPUT_MAX_MEGAPIXELS}MP</span>
              </div>
            ) : null}
            <input
              ref={fileInputRef}
              id="image-input"
              className="sr-only"
              type="file"
              tabIndex={-1}
              accept="image/png,image/jpeg,image/webp,image/heic,image/heif"
              aria-label="보정할 이미지 선택"
              onChange={handleFileChange}
            />
          </div>
          <div className={`capability-pill ${capabilities.supported ? "is-supported" : "is-blocked"}`}>
            <span>{capabilities.supported ? "지원 브라우저" : "지원 제한"}</span>
            <strong>{formatBucketLabel(capabilities.bucket)}</strong>
          </div>
        </section>

        {capabilities.supported ? <WorkflowSteps currentStep={workflowStep} /> : null}

        <section className="panel summary-panel">
          <SectionHeader
            title="실행 환경"
            description="기능별 지원 상태를 확인합니다. 한 기능의 제한이 전체 처리를 막지 않습니다."
            action={(
              <StatusBadge className={`phase-${phase}`}>
                <span data-phase={phase}>{formatPhaseLabel(phase)}</span>
              </StatusBadge>
            )}
          />
          <details className="capability-details">
            <summary>환경 세부 정보</summary>
            <dl className="capability-grid">
              {capabilityRows.map(([label, value]) => (
                <div key={label} className="capability-row">
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </details>
        </section>

        {!capabilities.supported ? (
          <section className="panel blocked-panel">
            <h2>지원되지 않는 브라우저</h2>
            <p>{capabilities.reason ?? "데스크톱 Chromium 또는 Firefox에서 다시 실행해 주세요."}</p>
          </section>
        ) : (
          <>
            <section className="panel control-panel" id="controls">
              <SectionHeader
                title="이미지 조정"
                description="분석 결과를 확인한 뒤 추천 설정을 적용하거나 원하는 설정을 직접 선택하세요."
                action={source ? (
                  <Button variant="quiet" type="button" onClick={() => fileInputRef.current?.click()}>
                    다른 이미지 선택
                  </Button>
                ) : null}
              />

              {activeProgress ? (
                <ProcessingProgress progress={activeProgress} onCancel={cancelActive} />
              ) : null}
              {source && phase === "idle" && !activeProgress ? (
                <div className="cancelled-panel" role="status">
                  <div>
                    <strong>처리를 취소했습니다.</strong>
                    <p>원본과 현재 설정은 그대로 유지됩니다.</p>
                  </div>
                  <Button
                    type="button"
                    variant="primary"
                    data-action="restart-processing"
                    onClick={() => {
                      if (analysisEntry) {
                        void processCurrent(
                          source,
                          outputMode,
                          photoStyle,
                          options,
                          exportFormat,
                          analysisEntry,
                        );
                      } else {
                        void analyzeAndProcess(source);
                      }
                    }}
                  >
                    다시 처리
                  </Button>
                </div>
              ) : null}

              {analysisEntry ? (
                <PresetRecommendation
                  recommendation={analysisEntry.recommendation}
                  state={recommendationState}
                  disabled={busy}
                  onApply={() => applyAutoPreset(
                    analysisEntry.recommendation.recommendedPreset,
                    "applied",
                  )}
                  onDismiss={() => setRecommendationState("other-selected")}
                  onReanalyze={() => source && void analyzeAndProcess(source, true)}
                />
              ) : null}

              <EnhancementModeSelector
                value={options.preset}
                disabled={!source || busy || Boolean(promptState)}
                onChange={handleModeChange}
              />

              <div className="control-grid">
                <fieldset className="preset-card">
                  <legend>사진 처리 질감</legend>
                  <div className="preset-options">
                    {([
                      ["natural", "자연스럽게", "암부와 피부 질감을 보수적으로 유지합니다."],
                      ["crisp", "선명하게", "문서와 세부 경계를 조금 더 강조합니다."],
                    ] as const).map(([value, label, description]) => (
                      <label key={value} className={photoStyle === value ? "is-active" : ""}>
                        <input
                          type="radio"
                          name="enhancement-preset"
                          value={value}
                          checked={photoStyle === value}
                          disabled={!source || busy || Boolean(promptState)}
                          onChange={() => {
                            setPhotoStyle(value);
                            markModified();
                          }}
                        />
                        <span><strong>{label}</strong><small>{description}</small></span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <label className="slider-card" htmlFor="strength">
                  <span className="slider-label-row">
                    <span>보정 강도</span>
                    <strong>{formatPercent(options.strength)}</strong>
                  </span>
                  <input
                    id="strength"
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={options.strength}
                    disabled={!source || busy || Boolean(promptState)}
                    onChange={(event) => {
                      setOptions((current) => ({ ...current, strength: Number(event.target.value) }));
                      markModified();
                    }}
                  />
                  <small>변경하면 현재 분석 결과를 재사용해 보정만 다시 실행합니다.</small>
                </label>

                <PresetSelector
                  value={options.autoPreset}
                  disabled={!source || busy || Boolean(promptState)}
                  onChange={(preset) => applyAutoPreset(preset, "other-selected")}
                />

                <div className="output-settings">
                  <fieldset className="export-card">
                    <legend>출력 크기</legend>
                    {(["original", "2x", "4x"] as const).map((mode) => (
                      <label key={mode}>
                        <input
                          type="radio"
                          name="output-mode"
                          value={mode}
                          checked={outputMode === mode}
                          disabled={!source || busy || (mode === "4x" && Boolean(fourXDisabledReason))}
                          onChange={() => setOutputMode(mode)}
                        />
                        {mode === "original" ? "Original" : `${mode} 업스케일`}
                      </label>
                    ))}
                    {fourXDisabledReason ? <small>{fourXDisabledReason}</small> : null}
                    {options.preset === "document" && outputMode === "4x" ? (
                      <small className="strength-warning">
                        4x AI 업스케일은 작은 글자 모양을 일부 변경할 수 있습니다. 확대해 확인하세요.
                      </small>
                    ) : null}
                  </fieldset>

                  <fieldset className="export-card">
                    <legend>저장 형식</legend>
                    {(["image/png", "image/jpeg"] as const).map((format) => (
                      <label key={format}>
                        <input
                          type="radio"
                          name="export-format"
                          value={format}
                          checked={exportFormat === format}
                          disabled={!source || busy}
                          onChange={() => setExportFormat(format)}
                        />
                        {format === "image/png" ? "PNG" : "JPG"}
                      </label>
                    ))}
                  </fieldset>
                </div>
              </div>

              {options.preset === "face-protection" ? (
                <FaceProtectionControls
                  enabled={options.faceProtection.enabled}
                  disabled={!source || busy}
                  supportMessage={faceSupportMessage}
                  onChange={handleFaceProtectionChange}
                />
              ) : null}
              {options.preset === "document" ? (
                <DocumentModeControls
                  value={options.document}
                  disabled={!source || busy}
                  suggestReduceMoire={Boolean(
                    analysisEntry
                    && options.document.type === "camera-captured"
                    && (
                      analysisEntry.recommendation.features.chromaNoiseEstimate > 0.2
                      || analysisEntry.recommendation.features.noiseEstimate > 0.25
                    )
                  )}
                  onChange={(document) => {
                    setOptions((current) => ({ ...current, document }));
                    markModified();
                  }}
                />
              ) : null}

              {source ? (
                <div className="source-meta">
                  <span>{source.name}</span>
                  <span>{formatMegapixels(source.megapixels)}</span>
                  <span>{formatDimensionLabel(source.width, source.height)}</span>
                  <span>{formatBytes(source.estimatedRgbaBytes)}</span>
                </div>
              ) : null}
            </section>

            {promptState ? (
              <section className="panel prompt-panel" role="alert" aria-labelledby="oversize-title">
                <h2 ref={promptHeadingRef} id="oversize-title" tabIndex={-1}>
                  대용량 이미지 출력 방식 선택
                </h2>
                <p>{promptState.decision?.message}</p>
                <div className="prompt-actions">
                  <Button
                    type="button"
                    variant="primary"
                    data-action="keep-original"
                    onClick={() => void handleOversizeChoice("original")}
                  >
                    Original로 계속
                  </Button>
                  <Button
                    type="button"
                    data-action="downscale"
                    onClick={() => void handleOversizeChoice("2x")}
                  >
                    2x로 계속
                  </Button>
                </div>
              </section>
            ) : null}

            {errorMessage ? (
              <section className="panel error-panel" role="alert">
                <h2>복구 가능한 오류</h2>
                <p>{errorMessage}</p>
                <div className="error-actions">
                  {source ? (
                    <Button
                      type="button"
                      onClick={() => void processCurrent(
                        source,
                        outputMode,
                        photoStyle,
                        options,
                        exportFormat,
                        analysisEntry,
                      )}
                    >
                      다시 시도
                    </Button>
                  ) : null}
                  <Button type="button" onClick={() => fileInputRef.current?.click()}>
                    다른 이미지 선택
                  </Button>
                </div>
              </section>
            ) : null}

            <section className="panel compare-panel" id="compare">
              <SectionHeader
                title="결과 비교"
                description="프레임을 드래그하거나 슬라이더로 원본과 보정 결과를 비교하세요."
                action={result ? (
                  <div className="render-meta">
                    <span>{result.strategy}</span>
                    <span>{AUTO_PRESET_LABELS[options.autoPreset ?? "general"]}</span>
                    <span>{formatDimensionLabel(result.width, result.height)}</span>
                    <span>{result.usedWorker ? "Worker 처리" : "메인 스레드 fallback"}</span>
                    <span>{Math.round(result.timingMs)} ms</span>
                  </div>
                ) : null}
              />
              <div
                ref={compareFrameRef}
                className={`compare-frame ${result && !busy ? "is-ready" : "is-empty"}`}
                aria-busy={busy || undefined}
                onPointerDown={result && !busy ? handleComparePointerDown : undefined}
                onPointerMove={result && !busy ? handleComparePointerMove : undefined}
                onPointerUp={result && !busy ? handleComparePointerUp : undefined}
                onPointerCancel={result && !busy ? handleComparePointerUp : undefined}
                onTouchStart={result && !busy ? handleCompareTouch : undefined}
                onTouchMove={result && !busy ? handleCompareTouch : undefined}
              >
                {source ? (
                  <img className="compare-image base-image" src={source.objectUrl} alt="원본 이미지" draggable={false} />
                ) : null}
                {result && !busy ? (
                  <div className="compare-overlay" style={{ clipPath: `inset(0 ${100 - comparePosition}% 0 0)` }}>
                    <img className="compare-image" src={result.preview.objectUrl} alt="보정 결과 미리보기" draggable={false} />
                  </div>
                ) : null}
                {result && !busy ? (
                  <div className="compare-handle" style={{ left: `${comparePosition}%` }} aria-hidden="true">
                    <span />
                  </div>
                ) : null}
                {!source ? (
                  <div className="empty-state">이미지를 업로드하면 비교를 시작할 수 있습니다.</div>
                ) : null}
                {source && busy ? (
                  <div className="processing-state" role="status" aria-live="polite">
                    <span className="processing-skeleton" aria-hidden="true" />
                    <strong>브라우저 안에서 이미지를 처리하는 중</strong>
                    <span>취소해도 원본과 이전 완료 결과는 유지됩니다.</span>
                  </div>
                ) : null}
              </div>
              <label className={`compare-control ${result ? "" : "is-disabled"}`} htmlFor="compare-position">
                <span>비교 위치</span>
                <strong>{Math.round(comparePosition)}%</strong>
                <input
                  id="compare-position"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={comparePosition}
                  disabled={!result || busy}
                  aria-valuetext={`보정 이미지 ${Math.round(comparePosition)}% 표시`}
                  onChange={(event) => setComparePosition(Number(event.target.value))}
                />
              </label>
              <div className="export-row" id="export">
                <div className="live-status" role="status" aria-live="polite" aria-atomic="true">
                  <strong>{busy ? "처리 중" : result ? "저장 준비 완료" : "이미지 대기 중"}</strong>
                  <p>
                    {result
                      ? `${formatDimensionLabel(result.width, result.height)} · ${
                          exportFormat === "image/png" ? "PNG" : "JPG"
                        }`
                      : "이미지를 선택하면 자동 분석을 한 번 실행합니다."}
                  </p>
                </div>
                <Button
                  variant="primary"
                  type="button"
                  data-action="export-image"
                  onClick={handleExport}
                  disabled={!result || phase !== "ready"}
                  busy={phase === "exporting"}
                >
                  {exportFormat === "image/png" ? "PNG로 저장" : "JPG로 저장"}
                </Button>
              </div>
            </section>
          </>
        )}
      </main>
      <PrivacyNotice
        open={privacyOpen}
        returnFocusTo={privacyReturnFocus}
        onConfirm={confirmPrivacy}
        onCancel={() => setPrivacyOpen(false)}
      />
    </>
  );
}
