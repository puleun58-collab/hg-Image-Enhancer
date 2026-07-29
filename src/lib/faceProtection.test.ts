import { beforeAll, describe, expect, it } from "vitest";
import { applyFaceProtection, createFaceProtectionMask } from "./faceProtection";

class TestImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

beforeAll(() => Object.assign(globalThis, { ImageData: TestImageData }));

describe("face protection", () => {
  it("creates a feathered mask for multiple faces with protected eye details", () => {
    const mask = createFaceProtectionMask(100, 80, [
      { x: 10, y: 8, width: 32, height: 44, confidence: 0.8 },
      { x: 58, y: 18, width: 28, height: 38, confidence: 0.7 },
    ]);
    expect(Math.max(...mask)).toBeGreaterThan(0.8);
    expect(mask[0]).toBe(0);
    const skin = mask[32 * 100 + 26];
    const eye = mask[23 * 100 + 20];
    expect(skin).toBeGreaterThan(eye);
  });

  it("keeps the exact output when no face is available", async () => {
    const data = new Uint8ClampedArray(8 * 8 * 4).fill(120);
    const image = new TestImageData(data, 8, 8) as unknown as ImageData;
    const result = await applyFaceProtection(image, []);
    expect(result.image).toBe(image);
    expect(result.debug.applied).toBe(false);
  });
});
