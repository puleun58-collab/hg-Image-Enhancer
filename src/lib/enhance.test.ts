import { beforeAll, describe, expect, it } from "vitest";

import {
  enhanceImageData,
  enhanceImageDataCooperative,
  refineUpscaledImageData,
} from "./enhance";
import { CancellationToken } from "./cancellation";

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

beforeAll(() => {
  Object.assign(globalThis, { ImageData: TestImageData });
});

function createImageData(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]) {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const [r, g, b, a] = fill(x, y);
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = a;
    }
  }

  return new TestImageData(data, width, height) as unknown as ImageData;
}

function meanHorizontalLumaDelta(image: ImageData, onlyShadows = false) {
  let total = 0;
  let samples = 0;

  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x + 1 < image.width; x += 1) {
      const left = (y * image.width + x) * 4;
      const right = left + 4;
      const leftLuma =
        image.data[left] * 0.2126 + image.data[left + 1] * 0.7152 + image.data[left + 2] * 0.0722;
      const rightLuma =
        image.data[right] * 0.2126 + image.data[right + 1] * 0.7152 + image.data[right + 2] * 0.0722;

      if (!onlyShadows || (leftLuma < 80 && rightLuma < 80)) {
        total += Math.abs(leftLuma - rightLuma);
        samples += 1;
      }
    }
  }

  return total / Math.max(samples, 1);
}

describe("enhanceImageData", () => {
  it("keeps cooperative Worker output byte-identical to the legacy synchronous path", async () => {
    const source = createImageData(32, 24, (x, y) => [
      (x * 13 + y * 7) % 256,
      (x * 5 + y * 17) % 256,
      (x * 19 + y * 3) % 256,
      100 + ((x + y) % 156),
    ]);
    const synchronous = enhanceImageData(source, 0.67, "natural");
    const cooperative = await enhanceImageDataCooperative(source, 0.67, "natural");
    expect([...cooperative.data]).toEqual([...synchronous.data]);
  });

  it("cancels inside cooperative denoise rows without returning a result", async () => {
    const source = createImageData(320, 240, (x, y) => {
      const value = (x * 11 + y * 23) % 256;
      return [value, value, value, 255];
    });
    const token = new CancellationToken();
    const pending = enhanceImageDataCooperative(source, 0.9, "natural", token);
    setTimeout(() => token.cancel(), 0);
    await expect(pending).rejects.toMatchObject({ name: "ProcessingCancelledError" });
  });

  it("keeps zero strength original-like, including alpha", () => {
    const source = createImageData(4, 3, (x, y) => [
      20 + x * 40,
      15 + y * 50,
      30 + (x + y) * 20,
      80 + x * 20,
    ]);

    const result = enhanceImageData(source, 0, "natural");

    expect([...result.data]).toEqual([...source.data]);
  });

  it("reduces isolated noise while preserving image dimensions and alpha", () => {
    const source = createImageData(3, 3, (x, y) => {
      const noisy = x === 1 && y === 1;
      return noisy ? [155, 155, 155, 255] : [100, 100, 100, 255];
    });

    const result = enhanceImageData(source, 0.8);
    const center = (1 * 3 + 1) * 4;

    expect(result.width).toBe(3);
    expect(result.height).toBe(3);
    expect(result.data[center]).toBeLessThan(source.data[center]);
    expect(result.data[center + 3]).toBe(255);
  });

  it("does not amplify high-frequency detail in deep shadows", () => {
    const source = createImageData(9, 9, (x, y) => {
      const value = (x + y) % 2 === 0 ? 14 : 34;
      return [value + 3, value, value + 5, 210];
    });

    const natural = enhanceImageData(source, 1, "natural");
    const crisp = enhanceImageData(source, 1, "crisp");
    const sourceEnergy = meanHorizontalLumaDelta(source, true);

    expect(meanHorizontalLumaDelta(natural, true)).toBeLessThanOrEqual(sourceEnergy);
    expect(meanHorizontalLumaDelta(crisp, true)).toBeLessThanOrEqual(sourceEnergy);
    expect([...natural.data].filter((_, index) => index % 4 === 3))
      .toEqual([...source.data].filter((_, index) => index % 4 === 3));
  });

  it("keeps natural edge enhancement below crisp without adding strong-edge clipping", () => {
    const source = createImageData(11, 7, (x) => {
      if (x < 4) return [72, 72, 72, 255];
      if (x < 7) return [118, 118, 118, 255];
      return [180, 180, 180, 255];
    });

    const natural = enhanceImageData(source, 1, "natural");
    const crisp = enhanceImageData(source, 1, "crisp");
    const naturalEnergy = meanHorizontalLumaDelta(natural);
    const crispEnergy = meanHorizontalLumaDelta(crisp);

    expect(naturalEnergy).toBeLessThanOrEqual(crispEnergy);
    expect(Math.min(...natural.data)).toBeGreaterThanOrEqual(70);
    expect(Math.max(...natural.data)).toBeLessThanOrEqual(255);
  });

  it("protects bright text backgrounds at maximum crisp strength", () => {
    const source = createImageData(11, 7, (x, y) => {
      if (x === 5 || y === 3) return [36, 36, 36, 255];
      return [248, 248, 248, 255];
    });

    const crisp = enhanceImageData(source, 1, "crisp");
    const whitePixels = [...crisp.data].filter((value, index) => index % 4 !== 3 && value === 255);

    expect(whitePixels).toHaveLength(0);
    expect(Math.max(...crisp.data.filter((_, index) => index % 4 !== 3))).toBeLessThanOrEqual(250);
  });

  it("keeps a bright edge feature visibly distinct", () => {
    const source = createImageData(5, 5, (x, y) => {
      if (x === 2) {
        return [235, 235, 235, 255];
      }
      if (y === 2) {
        return [220, 220, 220, 255];
      }
      return [24, 24, 24, 255];
    });

    const result = enhanceImageData(source, 0.75);
    const center = (2 * 5 + 2) * 4;
    const corner = 0;

    expect(result.data[center]).toBeGreaterThan(180);
    expect(result.data[center] - result.data[corner]).toBeGreaterThan(120);
  });
});

describe("refineUpscaledImageData", () => {
  it("uses the same shadow protection for 2x post-processing", () => {
    const source = createImageData(9, 9, (x, y) => {
      const value = (x + y) % 2 === 0 ? 18 : 38;
      return [value, value + 2, value + 4, 190];
    });

    const natural = refineUpscaledImageData(source, 1, "natural");
    const crisp = refineUpscaledImageData(source, 1, "crisp");
    const sourceEnergy = meanHorizontalLumaDelta(source, true);

    expect(meanHorizontalLumaDelta(natural, true)).toBeLessThanOrEqual(sourceEnergy);
    expect(meanHorizontalLumaDelta(crisp, true)).toBeLessThanOrEqual(sourceEnergy);
    expect([...natural.data].filter((_, index) => index % 4 === 3))
      .toEqual([...source.data].filter((_, index) => index % 4 === 3));
  });

  it("boosts edge contrast for upscaled imagery without changing dimensions", () => {
    const source = createImageData(5, 5, (x) => {
      if (x <= 1) {
        return [88, 88, 88, 255];
      }
      if (x === 2) {
        return [124, 124, 124, 255];
      }
      return [164, 164, 164, 255];
    });

    const result = refineUpscaledImageData(source, 0.9);
    const left = (2 * 5 + 1) * 4;
    const edge = (2 * 5 + 2) * 4;
    const right = (2 * 5 + 3) * 4;
    const beforeContrast = source.data[right] - source.data[left];
    const afterContrast = result.data[right] - result.data[left];

    expect(result.width).toBe(5);
    expect(result.height).toBe(5);
    expect(afterContrast).toBeGreaterThan(beforeContrast);
    expect(result.data[right]).toBeGreaterThan(source.data[right]);
    expect(result.data[edge + 3]).toBe(255);
  });
});
