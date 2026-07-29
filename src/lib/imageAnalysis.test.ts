import { beforeAll, describe, expect, it } from "vitest";
import { CancellationToken } from "./cancellation";
import { analyzeImageData } from "./imageAnalysis";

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

function fixture(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      data.set(fill(x, y), (y * width + x) * 4);
    }
  }
  return new TestImageData(data, width, height) as unknown as ImageData;
}

describe("analyzeImageData", () => {
  it.each([
    ["black", [0, 0, 0, 255] as const],
    ["white", [255, 255, 255, 255] as const],
    ["transparent", [20, 40, 80, 0] as const],
    ["saturated", [255, 20, 20, 255] as const],
  ])("returns finite normalized features for %s pixels", async (_name, color) => {
    const result = await analyzeImageData(fixture(24, 20, () => [...color]));
    const nonDimensions = Object.entries(result).filter(
      ([key]) => !["width", "height", "aspectRatio", "detectedFaceCount"].includes(key),
    );
    for (const [, value] of nonDimensions) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it("distinguishes text-like edges from a flat image", async () => {
    const flat = await analyzeImageData(fixture(64, 48, () => [235, 235, 235, 255]));
    const text = await analyzeImageData(fixture(64, 48, (x, y) => {
      const line = y % 8 >= 2 && y % 8 <= 3 && x % 12 < 9;
      return line ? [25, 25, 25, 255] : [245, 245, 245, 255];
    }));
    expect(text.edgeDensity).toBeGreaterThan(flat.edgeDensity);
    expect(text.textLikelihood).toBeGreaterThan(flat.textLikelihood);
  });

  it("is deterministic for the same noisy input", async () => {
    const noisy = fixture(48, 40, (x, y) => {
      const noise = ((x * 17 + y * 31) % 29) - 14;
      return [120 + noise, 122 - noise, 118 + noise, 255];
    });
    expect(await analyzeImageData(noisy)).toEqual(await analyzeImageData(noisy));
  });

  it("stops at an asynchronous cancellation checkpoint", async () => {
    const token = new CancellationToken();
    token.cancel();
    await expect(analyzeImageData(fixture(80, 80, () => [100, 100, 100, 255]), token))
      .rejects.toMatchObject({ name: "ProcessingCancelledError" });
  });

  it("rejects invalid empty input", async () => {
    const empty = new TestImageData(new Uint8ClampedArray(), 0, 0) as unknown as ImageData;
    await expect(analyzeImageData(empty)).rejects.toThrow("픽셀이 없습니다");
  });
});
