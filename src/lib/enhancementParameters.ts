export type EnhancementPreset = "natural" | "crisp";

export interface EnhancementParameters {
  denoiseStrength: number;
  dehazeStrength: number;
  sharpenStrength: number;
  saturationStrength: number;
  upscaleDehazeStrength: number;
  upscaleSharpenStrength: number;
  shadowLow: number;
  shadowHigh: number;
  edgeThreshold: number;
}

interface PresetPolicy {
  ranges: {
    denoise: number;
    dehaze: number;
    sharpen: number;
    saturation: number;
    upscaleDehaze: number;
    upscaleSharpen: number;
  };
  caps: {
    denoise: number;
    dehaze: number;
    sharpen: number;
    saturation: number;
    upscaleDehaze: number;
    upscaleSharpen: number;
  };
  protection: {
    shadowLow: number;
    shadowHigh: number;
    edgeThreshold: number;
  };
}

const HIGH_STRENGTH_START = 0.75;
const HIGH_STRENGTH_DECAY = 8;

export const ENHANCEMENT_PRESET_POLICIES: Readonly<Record<EnhancementPreset, PresetPolicy>> = {
  natural: {
    ranges: {
      denoise: 0.78,
      dehaze: 0.36,
      sharpen: 0.22,
      saturation: 0.023,
      upscaleDehaze: 0.07,
      upscaleSharpen: 0.18,
    },
    caps: {
      denoise: 0.68,
      dehaze: 0.32,
      sharpen: 0.2,
      saturation: 1.02,
      upscaleDehaze: 0.065,
      upscaleSharpen: 0.16,
    },
    protection: {
      shadowLow: 28,
      shadowHigh: 112,
      edgeThreshold: 30,
    },
  },
  crisp: {
    ranges: {
      denoise: 0.62,
      dehaze: 0.49,
      sharpen: 0.31,
      saturation: 0.041,
      upscaleDehaze: 0.105,
      upscaleSharpen: 0.25,
    },
    caps: {
      denoise: 0.54,
      dehaze: 0.43,
      sharpen: 0.28,
      saturation: 1.04,
      upscaleDehaze: 0.095,
      upscaleSharpen: 0.22,
    },
    protection: {
      shadowLow: 20,
      shadowHigh: 96,
      edgeThreshold: 42,
    },
  },
};

export function compressHighStrength(value: number): number {
  const clamped = clamp(value, 0, 1);
  if (clamped <= HIGH_STRENGTH_START) {
    return clamped;
  }

  const highRange = clamped - HIGH_STRENGTH_START;
  return HIGH_STRENGTH_START
    + (1 - Math.exp(-HIGH_STRENGTH_DECAY * highRange)) / HIGH_STRENGTH_DECAY;
}

export function getEnhancementParameters(
  preset: EnhancementPreset,
  strength: number,
): EnhancementParameters {
  const policy = ENHANCEMENT_PRESET_POLICIES[preset];
  const easedStrength = compressHighStrength(strength);

  return {
    denoiseStrength: clamp(easedStrength * policy.ranges.denoise, 0, policy.caps.denoise),
    dehazeStrength: clamp(easedStrength * policy.ranges.dehaze, 0, policy.caps.dehaze),
    sharpenStrength: clamp(easedStrength * policy.ranges.sharpen, 0, policy.caps.sharpen),
    saturationStrength: clamp(
      1 + easedStrength * policy.ranges.saturation,
      1,
      policy.caps.saturation,
    ),
    upscaleDehazeStrength: clamp(
      easedStrength * policy.ranges.upscaleDehaze,
      0,
      policy.caps.upscaleDehaze,
    ),
    upscaleSharpenStrength: clamp(
      easedStrength * policy.ranges.upscaleSharpen,
      0,
      policy.caps.upscaleSharpen,
    ),
    shadowLow: policy.protection.shadowLow,
    shadowHigh: policy.protection.shadowHigh,
    edgeThreshold: policy.protection.edgeThreshold,
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, value));
}
