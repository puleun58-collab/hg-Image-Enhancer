import { describe, expect, it } from "vitest";

import {
  classifySceneMetrics,
  getRecommendedPreset,
  type SceneMetrics,
} from "./sceneDetection";

function metrics(overrides: Partial<SceneMetrics>): SceneMetrics {
  return {
    meanLuminance: 128,
    luminanceDeviation: 45,
    darkPixelRatio: 0.1,
    brightPixelRatio: 0.1,
    meanSaturation: 0.25,
    edgeEnergy: 4,
    ...overrides,
  };
}

describe("classifySceneMetrics", () => {
  it("prioritizes low-light protection even when noise creates many edges", () => {
    expect(classifySceneMetrics(metrics({
      meanLuminance: 44,
      darkPixelRatio: 0.7,
      edgeEnergy: 10,
    }))).toBe("low-light");
  });

  it("recognizes bright low-saturation text layouts", () => {
    expect(classifySceneMetrics(metrics({
      meanLuminance: 225,
      brightPixelRatio: 0.58,
      meanSaturation: 0.05,
      edgeEnergy: 7,
    }))).toBe("document");
  });

  it("recognizes low-contrast haze without treating it as a document", () => {
    expect(classifySceneMetrics(metrics({
      meanLuminance: 156,
      luminanceDeviation: 18,
      meanSaturation: 0.12,
      edgeEnergy: 0.6,
    }))).toBe("haze");
  });

  it("keeps high-frequency, normally lit imagery in the detail category", () => {
    expect(classifySceneMetrics(metrics({
      meanLuminance: 135,
      luminanceDeviation: 48,
      edgeEnergy: 10,
    }))).toBe("detail");
  });

  it("recommends crisp only for document and detail scenes", () => {
    expect(getRecommendedPreset("document")).toBe("crisp");
    expect(getRecommendedPreset("detail")).toBe("crisp");
    expect(getRecommendedPreset("low-light")).toBe("natural");
    expect(getRecommendedPreset("haze")).toBe("natural");
    expect(getRecommendedPreset("general")).toBe("natural");
  });
});
