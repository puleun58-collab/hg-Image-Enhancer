import { useCallback, useRef, useState } from "react";
import type {
  AnalysisCacheEntry,
  ImageSource,
  ProcessingProgress,
} from "../types";
import { ANALYZER_VERSION, getCachedAnalysis, setCachedAnalysis } from "../lib/analysisCache";
import { CancellationToken, ProcessingCancelledError } from "../lib/cancellation";
import { detectFaces } from "../lib/faceDetection";
import { analyzeImageData, createAnalysisImage } from "../lib/imageAnalysis";
import { classifyPreset } from "../lib/presetClassifier";
import { stageProgress } from "../lib/progress";

export function useImageAnalysis() {
  const [progress, setProgress] = useState<ProcessingProgress | null>(null);
  const tokenRef = useRef<CancellationToken | null>(null);
  const requestIdRef = useRef(10_000);

  const update = useCallback((
    requestId: number,
    stage: ProcessingProgress["stage"],
    completed: number,
    total: number,
    message?: string,
  ) => {
    setProgress((current) => current?.requestId === requestId ? {
      ...current,
      stage,
      completed,
      total,
      progress: Math.max(current.progress, stageProgress(stage, completed, total)),
      message,
    } : current);
  }, []);

  const cancel = useCallback(() => {
    tokenRef.current?.cancel();
    setProgress((current) => current ? { ...current, cancelling: true } : current);
  }, []);

  const analyze = useCallback(async (
    source: ImageSource,
    force = false,
  ): Promise<AnalysisCacheEntry> => {
    if (!force) {
      const cached = getCachedAnalysis(source.sourceId);
      if (cached) {
        return {
          ...cached,
          faceDetection: { ...cached.faceDetection, cached: true },
        };
      }
    }
    tokenRef.current?.cancel();
    const token = new CancellationToken();
    tokenRef.current = token;
    const requestId = ++requestIdRef.current;
    const startedAt = performance.now();
    setProgress({
      requestId,
      stage: "preparing",
      completed: 0,
      total: 1,
      progress: 0,
      startedAt,
      cancelling: false,
    });
    try {
      update(requestId, "preparing", 0, 1, "분석용 축소 이미지를 만들고 있습니다.");
      const analysisImage = await createAnalysisImage(source, token);
      update(requestId, "preparing", 1, 1);
      update(requestId, "analyzing", 0, 1, "밝기, 색상, 노이즈와 경계를 확인하고 있습니다.");
      const features = await analyzeImageData(analysisImage, token);
      update(requestId, "analyzing", 1, 1);
      update(requestId, "detecting-faces", 0, 1);
      const faceDetection = await detectFaces(analysisImage, token);
      update(requestId, "detecting-faces", 1, 1);
      const faceArea = faceDetection.faces.reduce(
        (sum, face) => sum + face.width * face.height,
        0,
      ) / (analysisImage.width * analysisImage.height);
      const completedFeatures = {
        ...features,
        detectedFaceCount: faceDetection.faces.length,
        detectedFaceAreaRatio: Math.min(1, faceArea),
        portraitLikelihood: Math.min(
          1,
          faceArea * 4.5 + Math.min(faceDetection.faces.length, 2) * 0.12,
        ),
      };
      update(requestId, "recommending-preset", 0, 1);
      token.throwIfCancelled();
      const recommendation = classifyPreset(
        completedFeatures,
        performance.now() - startedAt,
      );
      update(requestId, "recommending-preset", 1, 1);
      const entry: AnalysisCacheEntry = {
        sourceId: source.sourceId,
        analyzerVersion: ANALYZER_VERSION,
        recommendation,
        faces: faceDetection.faces,
        faceDetection,
      };
      setCachedAnalysis(entry);
      return entry;
    } catch (error) {
      if (token.cancelled) throw new ProcessingCancelledError();
      throw error;
    } finally {
      if (tokenRef.current === token) tokenRef.current = null;
      setProgress((current) => current?.requestId === requestId ? null : current);
    }
  }, [update]);

  return { analyze, cancel, progress };
}
