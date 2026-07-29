import { describe, expect, it } from "vitest";
import {
  AUTO_APPLY_CONFIDENCE_THRESHOLD,
  OLD_PHOTO_AUTO_APPLY_THRESHOLD,
  PRESET_CONFIGURATIONS,
  RECOMMENDATION_CONFIDENCE_THRESHOLD,
  configurationToOptions,
} from "./presetConfigurations";

describe("preset configurations", () => {
  it("keeps recommendation thresholds ordered and old-photo conservative", () => {
    expect(RECOMMENDATION_CONFIDENCE_THRESHOLD).toBeLessThan(AUTO_APPLY_CONFIDENCE_THRESHOLD);
    expect(OLD_PHOTO_AUTO_APPLY_THRESHOLD).toBeGreaterThan(AUTO_APPLY_CONFIDENCE_THRESHOLD);
  });

  it("maps document and portrait into mutually exclusive processing modes", () => {
    const document = configurationToOptions("document");
    const portrait = configurationToOptions("portrait");
    expect(document.preset).toBe("document");
    expect(document.faceProtection.enabled).toBe(false);
    expect(document.document.ocrPreprocess).toBe(false);
    expect(portrait.preset).toBe("face-protection");
    expect(portrait.faceProtection.enabled).toBe(true);
    expect(PRESET_CONFIGURATIONS.general.enhancementPreset).toBe("photo");
  });
});
