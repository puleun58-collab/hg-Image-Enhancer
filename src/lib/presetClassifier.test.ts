import { describe, expect, it } from "vitest";
import type { ImageAnalysisFeatures } from "../types";
import { classifyPreset } from "./presetClassifier";

function features(overrides: Partial<ImageAnalysisFeatures>): ImageAnalysisFeatures {
  return {
    meanLuminance: 0.55,
    medianLuminance: 0.55,
    luminanceVariance: 0.25,
    shadowRatio: 0.12,
    highlightRatio: 0.08,
    meanSaturation: 0.25,
    saturationVariance: 0.15,
    colorVariance: 0.25,
    warmColorBias: 0.15,
    chromaNoiseEstimate: 0.1,
    edgeDensity: 0.25,
    horizontalEdgeRatio: 0.2,
    verticalEdgeRatio: 0.2,
    fineDetailRatio: 0.25,
    noiseEstimate: 0.1,
    blurEstimate: 0.2,
    localContrast: 0.35,
    textLikelihood: 0.15,
    screenshotLikelihood: 0.1,
    portraitLikelihood: 0,
    landscapeLikelihood: 0.2,
    lowLightLikelihood: 0.15,
    oldPhotoLikelihood: 0.1,
    detectedFaceCount: 0,
    detectedFaceAreaRatio: 0,
    width: 512,
    height: 384,
    aspectRatio: 4 / 3,
    ...overrides,
  };
}

describe("classifyPreset", () => {
  it("ranks document first for regular text structures", () => {
    const result = classifyPreset(features({
      edgeDensity: 0.8,
      horizontalEdgeRatio: 0.55,
      verticalEdgeRatio: 0.45,
      textLikelihood: 0.9,
      screenshotLikelihood: 0.8,
      meanSaturation: 0.04,
    }));
    expect(result.scores[0].preset).toBe("document");
    expect(result.reasons.join(" ")).toContain("문서");
  });

  it("does not let a small face in a document force portrait", () => {
    const result = classifyPreset(features({
      textLikelihood: 0.9,
      screenshotLikelihood: 0.75,
      edgeDensity: 0.72,
      detectedFaceCount: 1,
      detectedFaceAreaRatio: 0.012,
      portraitLikelihood: 0.16,
    }));
    expect(result.scores[0].preset).toBe("document");
  });

  it("ranks a large detected face as portrait", () => {
    const result = classifyPreset(features({
      detectedFaceCount: 1,
      detectedFaceAreaRatio: 0.22,
      portraitLikelihood: 0.95,
      aspectRatio: 0.72,
      width: 360,
      height: 500,
    }));
    expect(result.scores[0].preset).toBe("portrait");
  });

  it("ranks low-light and includes noise in its reason", () => {
    const result = classifyPreset(features({
      meanLuminance: 0.12,
      shadowRatio: 0.82,
      lowLightLikelihood: 0.94,
      chromaNoiseEstimate: 0.55,
      noiseEstimate: 0.48,
    }));
    expect(result.scores[0].preset).toBe("low-light");
    expect(result.scores[0].score).toBeGreaterThan(result.scores[1].score);
  });

  it("falls back to general when no class is sufficiently confident", () => {
    const result = classifyPreset(features({}));
    expect(result.recommendedPreset).toBe("general");
    expect(result.confidence).toBeLessThan(0.55);
  });
});
