import type {
  AutoPreset,
  ImageAnalysisFeatures,
  PresetRecommendation,
  PresetScore,
} from "../types";
import { getAnalysisReasons } from "./analysisReasons";
import { RECOMMENDATION_CONFIDENCE_THRESHOLD } from "./presetConfigurations";

const PRESET_ORDER: AutoPreset[] = [
  "document",
  "portrait",
  "landscape",
  "low-light",
  "denoise",
  "old-photo",
  "general",
];

export function classifyPreset(
  features: ImageAnalysisFeatures,
  analysisTimeMs = 0,
): PresetRecommendation {
  const faceArea = clamp01(features.detectedFaceAreaRatio * 5);
  const faceCountWeight = clamp01(features.detectedFaceCount / 2);
  const document = clamp01(
    features.textLikelihood * 0.44
      + features.screenshotLikelihood * 0.24
      + features.edgeDensity * 0.13
      + (features.horizontalEdgeRatio + features.verticalEdgeRatio) * 0.09
      + (1 - faceArea) * 0.1,
  );
  const portrait = clamp01(
    faceArea * 0.52
      + faceCountWeight * 0.2
      + features.portraitLikelihood * 0.18
      + (features.aspectRatio < 1 ? 0.1 : 0)
      - document * 0.22,
  );
  const landscape = clamp01(
    features.landscapeLikelihood * 0.72
      + features.colorVariance * 0.17
      + (1 - faceArea) * 0.11
      - features.textLikelihood * 0.15,
  );
  const lowLight = clamp01(
    features.lowLightLikelihood * 0.68
      + features.shadowRatio * 0.22
      + features.chromaNoiseEstimate * 0.1
      - document * 0.12,
  );
  const denoise = clamp01(
    features.noiseEstimate * 0.58
      + features.chromaNoiseEstimate * 0.3
      + (1 - features.lowLightLikelihood) * 0.12
      - features.edgeDensity * 0.12,
  );
  const oldPhoto = clamp01(
    features.oldPhotoLikelihood * 0.7
      + features.warmColorBias * 0.15
      + (1 - features.meanSaturation) * 0.15
      - document * 0.35,
  );
  const rawScores: Record<AutoPreset, number> = {
    document,
    portrait,
    landscape,
    "low-light": lowLight,
    denoise,
    "old-photo": oldPhoto,
    general: clamp01(0.52 - Math.max(document, portrait, landscape, lowLight, denoise, oldPhoto) * 0.28),
  };
  const scores: PresetScore[] = PRESET_ORDER.map((preset) => ({
    preset,
    score: rawScores[preset],
    reasons: getAnalysisReasons(preset, features),
  })).sort((a, b) => b.score - a.score);
  const top = scores[0];
  const runnerUp = scores[1];
  const separation = Math.max(0, top.score - runnerUp.score);
  const confidence = clamp01(top.score * 0.82 + separation * 0.35);
  const recommendedPreset = confidence >= RECOMMENDATION_CONFIDENCE_THRESHOLD
    ? top.preset
    : "general";

  return {
    recommendedPreset,
    confidence: recommendedPreset === "general" ? Math.max(confidence, rawScores.general) : confidence,
    reasons: getAnalysisReasons(recommendedPreset, features),
    scores,
    features,
    analysisTimeMs,
  };
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
