import type {
  AutoPreset,
  EnhancementOptions,
  PresetConfiguration,
} from "../types";

export const RECOMMENDATION_CONFIDENCE_THRESHOLD = 0.55;
export const AUTO_APPLY_CONFIDENCE_THRESHOLD = 0.8;
export const OLD_PHOTO_AUTO_APPLY_THRESHOLD = 0.9;

export const PRESET_CONFIGURATIONS: Readonly<Record<AutoPreset, PresetConfiguration>> = {
  general: {
    enhancementPreset: "photo",
    strength: 0.55,
    denoiseStrength: 0.45,
    dehazeStrength: 0.4,
    sharpenStrength: 0.5,
    contrastStrength: 0.4,
    saturationStrength: 0.25,
    faceProtectionEnabled: false,
  },
  portrait: {
    enhancementPreset: "face-protection",
    strength: 0.45,
    denoiseStrength: 0.55,
    dehazeStrength: 0.2,
    sharpenStrength: 0.3,
    contrastStrength: 0.25,
    saturationStrength: 0.15,
    faceProtectionEnabled: true,
  },
  landscape: {
    enhancementPreset: "photo",
    strength: 0.6,
    denoiseStrength: 0.25,
    dehazeStrength: 0.6,
    sharpenStrength: 0.55,
    contrastStrength: 0.5,
    saturationStrength: 0.35,
    faceProtectionEnabled: false,
  },
  "low-light": {
    enhancementPreset: "photo",
    strength: 0.65,
    denoiseStrength: 0.75,
    dehazeStrength: 0.25,
    sharpenStrength: 0.25,
    contrastStrength: 0.4,
    saturationStrength: 0.15,
    faceProtectionEnabled: false,
  },
  denoise: {
    enhancementPreset: "photo",
    strength: 0.6,
    denoiseStrength: 0.8,
    dehazeStrength: 0.15,
    sharpenStrength: 0.25,
    contrastStrength: 0.2,
    saturationStrength: 0.1,
    faceProtectionEnabled: false,
  },
  "old-photo": {
    enhancementPreset: "photo",
    strength: 0.5,
    denoiseStrength: 0.55,
    dehazeStrength: 0.25,
    sharpenStrength: 0.3,
    contrastStrength: 0.55,
    saturationStrength: 0.15,
    faceProtectionEnabled: false,
  },
  document: {
    enhancementPreset: "document",
    strength: 0.6,
    denoiseStrength: 0.35,
    dehazeStrength: 0.2,
    sharpenStrength: 0.65,
    contrastStrength: 0.7,
    saturationStrength: 0,
    faceProtectionEnabled: false,
    documentOptions: {
      type: "auto",
      colorMode: "clean-color",
      ocrPreprocess: false,
      reduceMoire: false,
    },
  },
};

export function createDefaultEnhancementOptions(): EnhancementOptions {
  const configuration = PRESET_CONFIGURATIONS.general;
  return configurationToOptions("general", configuration, false);
}

export function configurationToOptions(
  autoPreset: AutoPreset,
  configuration = PRESET_CONFIGURATIONS[autoPreset],
  recommendationApplied = true,
): EnhancementOptions {
  return {
    preset: configuration.enhancementPreset,
    autoPreset,
    recommendationApplied,
    strength: configuration.strength,
    denoiseStrength: configuration.denoiseStrength,
    dehazeStrength: configuration.dehazeStrength,
    sharpenStrength: configuration.sharpenStrength,
    contrastStrength: configuration.contrastStrength,
    saturationStrength: configuration.saturationStrength,
    faceProtection: {
      enabled: configuration.faceProtectionEnabled,
    },
    document: configuration.documentOptions ?? {
      type: "auto",
      colorMode: "original",
      ocrPreprocess: false,
      reduceMoire: false,
    },
  };
}
