import { beforeAll, describe, expect, it } from "vitest";
import { enhanceDocument } from "./documentEnhance";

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

function documentFixture(): ImageData {
  const width = 64;
  const height = 48;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const background = 170 + Math.round((x / width) * 60);
      const isText = y % 10 >= 3 && y % 10 <= 4 && x > 8 && x < 54;
      const value = isText ? 35 : background;
      data.set([value, value + 2, value, x % 7 === 0 ? 180 : 255], (y * width + x) * 4);
    }
  }
  return new TestImageData(data, width, height) as unknown as ImageData;
}

function backgroundRange(image: ImageData) {
  const values: number[] = [];
  for (let y = 0; y < image.height; y += 10) {
    for (let x = 0; x < image.width; x += 1) {
      values.push(image.data[(y * image.width + x) * 4]);
    }
  }
  return Math.max(...values) - Math.min(...values);
}

describe("enhanceDocument", () => {
  it("reduces background illumination variation and preserves alpha", async () => {
    const source = documentFixture();
    const result = await enhanceDocument(source, {
      type: "camera-captured",
      colorMode: "clean-color",
      ocrPreprocess: false,
      reduceMoire: false,
    }, 0.6);
    expect(backgroundRange(result)).toBeLessThan(backgroundRange(source));
    expect([...result.data].filter((_, index) => index % 4 === 3))
      .toEqual([...source.data].filter((_, index) => index % 4 === 3));
  });

  it("produces channel-equal grayscale and adaptive black-and-white output", async () => {
    const source = documentFixture();
    for (const colorMode of ["grayscale", "black-and-white"] as const) {
      const result = await enhanceDocument(source, {
        type: "printed",
        colorMode,
        ocrPreprocess: true,
        reduceMoire: false,
      }, 0.7);
      for (let index = 0; index < result.data.length; index += 4) {
        expect(result.data[index]).toBe(result.data[index + 1]);
        expect(result.data[index + 1]).toBe(result.data[index + 2]);
      }
    }
  });
});
