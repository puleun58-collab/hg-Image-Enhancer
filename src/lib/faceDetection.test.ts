import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { CancellationToken } from "./cancellation";
import { detectFaces, scaleDetectedFaces } from "./faceDetection";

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
afterEach(() => {
  Reflect.deleteProperty(globalThis, "FaceDetector");
  Reflect.deleteProperty(globalThis, "createImageBitmap");
});

function faceFixture(
  boxes: Array<{ x: number; y: number; width: number; height: number }>,
  shape: "face" | "solid" = "face",
) {
  const width = 160;
  const height = 120;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const containingBox = boxes.find((box) => {
        if (shape === "solid") {
          return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
        }
        const normalizedX = (x - (box.x + box.width / 2)) / (box.width / 2);
        const normalizedY = (y - (box.y + box.height / 2)) / (box.height / 2);
        return normalizedX * normalizedX + normalizedY * normalizedY <= 1;
      });
      let color: [number, number, number, number] = containingBox
        ? [184, 122, 88, 255]
        : [28, 62, 112, 255];
      if (containingBox && shape === "face") {
        const localX = (x - containingBox.x) / containingBox.width;
        const localY = (y - containingBox.y) / containingBox.height;
        const eye = localY > 0.32 && localY < 0.44
          && ((localX > 0.22 && localX < 0.38) || (localX > 0.62 && localX < 0.78));
        const mouth = localY > 0.7 && localY < 0.76 && localX > 0.34 && localX < 0.66;
        if (eye || mouth) color = [46, 34, 32, 255];
      }
      data.set(color, (y * width + x) * 4);
    }
  }
  return new TestImageData(data, width, height) as unknown as ImageData;
}

describe("local face detection", () => {
  it("returns no face safely when no skin cluster exists", async () => {
    const result = await detectFaces(faceFixture([]));
    expect(result.faces).toHaveLength(0);
    expect(result.backend).toBe("local-skin-cluster");
  });

  it("finds multiple separated face-like clusters", async () => {
    const result = await detectFaces(faceFixture([
      { x: 18, y: 14, width: 32, height: 44 },
      { x: 96, y: 34, width: 28, height: 40 },
    ]));
    expect(result.faces).toHaveLength(2);
    expect(result.faces.every((face) => face.confidence > 0 && face.confidence <= 1)).toBe(true);
  });

  it("rejects a uniform skin-colored rectangle", async () => {
    const result = await detectFaces(
      faceFixture([{ x: 42, y: 24, width: 56, height: 68 }], "solid"),
    );
    expect(result.faces).toHaveLength(0);
  });

  it("prefers the browser-local FaceDetector and closes its bitmap", async () => {
    const close = vi.fn();
    const detect = vi.fn().mockResolvedValue([
      { boundingBox: { x: 12, y: 16, width: 30, height: 38 } },
    ]);
    Object.assign(globalThis, {
      createImageBitmap: vi.fn().mockResolvedValue({ close }),
      FaceDetector: class {
        detect = detect;
      },
    });

    const result = await detectFaces(faceFixture([]));

    expect(result.backend).toBe("native-face-detector");
    expect(result.faces).toEqual([
      { x: 12, y: 16, width: 30, height: 38, confidence: 0.9 },
    ]);
    expect(detect).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("scales analysis coordinates to output coordinates deterministically", () => {
    expect(scaleDetectedFaces(
      [{ x: 10, y: 12, width: 20, height: 24, confidence: 0.7 }],
      100,
      80,
      400,
      320,
    )).toEqual([
      { x: 40, y: 48, width: 80, height: 96, confidence: 0.7 },
    ]);
  });

  it("supports cancellation before detection begins", async () => {
    const token = new CancellationToken();
    token.cancel();
    await expect(detectFaces(faceFixture([]), token))
      .rejects.toMatchObject({ name: "ProcessingCancelledError" });
  });
});
