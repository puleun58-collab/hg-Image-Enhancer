import { describe, expect, it } from "vitest";

import {
  ENHANCEMENT_PRESET_POLICIES,
  compressHighStrength,
  getEnhancementParameters,
} from "./enhancementParameters";

describe("compressHighStrength", () => {
  it("keeps the existing scale through 75% and compresses only the high range", () => {
    expect(compressHighStrength(0)).toBe(0);
    expect(compressHighStrength(0.4)).toBeCloseTo(0.4);
    expect(compressHighStrength(0.75)).toBeCloseTo(0.75);
    expect(compressHighStrength(1)).toBeLessThan(0.86);
    expect(compressHighStrength(1) - compressHighStrength(0.75)).toBeLessThan(0.12);
  });

  it("clamps invalid or out-of-range inputs", () => {
    expect(compressHighStrength(-1)).toBe(0);
    expect(compressHighStrength(Number.NaN)).toBe(0);
    expect(compressHighStrength(2)).toBeCloseTo(compressHighStrength(1));
  });
});

describe("getEnhancementParameters", () => {
  it("returns an original-like policy at zero strength", () => {
    for (const preset of ["natural", "crisp"] as const) {
      expect(getEnhancementParameters(preset, 0)).toEqual(
        expect.objectContaining({
          denoiseStrength: 0,
          dehazeStrength: 0,
          sharpenStrength: 0,
          saturationStrength: 1,
          upscaleDehazeStrength: 0,
          upscaleSharpenStrength: 0,
        }),
      );
    }
  });

  it("keeps every calculated value inside the centralized preset caps", () => {
    for (const preset of ["natural", "crisp"] as const) {
      const parameters = getEnhancementParameters(preset, 100);
      const { caps } = ENHANCEMENT_PRESET_POLICIES[preset];

      expect(parameters.denoiseStrength).toBeLessThanOrEqual(caps.denoise);
      expect(parameters.dehazeStrength).toBeLessThanOrEqual(caps.dehaze);
      expect(parameters.sharpenStrength).toBeLessThanOrEqual(caps.sharpen);
      expect(parameters.saturationStrength).toBeLessThanOrEqual(caps.saturation);
      expect(parameters.upscaleDehazeStrength).toBeLessThanOrEqual(caps.upscaleDehaze);
      expect(parameters.upscaleSharpenStrength).toBeLessThanOrEqual(caps.upscaleSharpen);
    }
  });

  it("makes crisp stronger while retaining shadow and edge protection", () => {
    const natural = getEnhancementParameters("natural", 1);
    const crisp = getEnhancementParameters("crisp", 1);

    expect(crisp.sharpenStrength).toBeGreaterThan(natural.sharpenStrength);
    expect(crisp.dehazeStrength).toBeGreaterThan(natural.dehazeStrength);
    expect(crisp.saturationStrength).toBeGreaterThan(natural.saturationStrength);
    expect(crisp.upscaleSharpenStrength).toBeGreaterThan(natural.upscaleSharpenStrength);
    expect(natural.shadowHigh).toBeGreaterThan(crisp.shadowHigh);
    expect(natural.edgeThreshold).toBeLessThan(crisp.edgeThreshold);
  });
});
