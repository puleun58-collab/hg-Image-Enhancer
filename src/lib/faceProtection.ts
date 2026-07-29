import type { DetectedFace } from "../types";
import type { CancellationSignal } from "./cancellation";
import { NEVER_CANCELLED } from "./cancellation";

export interface FaceProtectionDebug {
  applied: boolean;
  maskWidth: number;
  maskHeight: number;
}

export async function applyFaceProtection(
  normal: ImageData,
  faces: DetectedFace[],
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<{ image: ImageData; debug: FaceProtectionDebug }> {
  if (faces.length === 0) {
    return {
      image: normal,
      debug: { applied: false, maskWidth: normal.width, maskHeight: normal.height },
    };
  }

  const mask = createFaceProtectionMask(normal.width, normal.height, faces);
  const softened = blurRgb(normal);
  const output = new Uint8ClampedArray(normal.data);

  for (let y = 0; y < normal.height; y += 1) {
    if (y % 96 === 0) await signal.checkpoint();
    for (let x = 0; x < normal.width; x += 1) {
      const pixel = y * normal.width + x;
      const amount = mask[pixel] * 0.48;
      const index = pixel * 4;
      output[index] = mix(normal.data[index], softened[index], amount);
      output[index + 1] = mix(normal.data[index + 1], softened[index + 1], amount);
      output[index + 2] = mix(normal.data[index + 2], softened[index + 2], amount);
      output[index + 3] = normal.data[index + 3];
    }
  }

  return {
    image: new ImageData(output, normal.width, normal.height),
    debug: { applied: true, maskWidth: normal.width, maskHeight: normal.height },
  };
}

export function createFaceProtectionMask(
  width: number,
  height: number,
  faces: DetectedFace[],
): Float32Array {
  const mask = new Float32Array(width * height);
  for (const face of faces) {
    const centerX = face.x + face.width / 2;
    const centerY = face.y + face.height * 0.5;
    const radiusX = Math.max(1, face.width * 0.6);
    const radiusY = Math.max(1, face.height * 0.66);
    const left = Math.max(0, Math.floor(centerX - radiusX));
    const right = Math.min(width - 1, Math.ceil(centerX + radiusX));
    const top = Math.max(0, Math.floor(centerY - radiusY));
    const bottom = Math.min(height - 1, Math.ceil(centerY + radiusY));

    for (let y = top; y <= bottom; y += 1) {
      const relativeY = (y - face.y) / face.height;
      for (let x = left; x <= right; x += 1) {
        const nx = (x - centerX) / radiusX;
        const ny = (y - centerY) / radiusY;
        const distance = Math.sqrt(nx * nx + ny * ny);
        if (distance >= 1) continue;
        const feather = smoothstep(1, 0.7, distance);
        const relativeX = (x - face.x) / face.width;
        const inEyes = relativeY > 0.25 && relativeY < 0.46
          && ((relativeX > 0.14 && relativeX < 0.46) || (relativeX > 0.54 && relativeX < 0.86));
        const inMouth = relativeY > 0.66 && relativeY < 0.82
          && relativeX > 0.27 && relativeX < 0.73;
        const detailProtection = inEyes ? 0.12 : inMouth ? 0.35 : 1;
        const index = y * width + x;
        mask[index] = Math.max(mask[index], feather * detailProtection);
      }
    }
  }
  return mask;
}

function blurRgb(image: ImageData): Uint8ClampedArray {
  const output = new Uint8ClampedArray(image.data.length);
  for (let y = 0; y < image.height; y += 1) {
    for (let x = 0; x < image.width; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let weight = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const sampleX = Math.max(0, Math.min(image.width - 1, x + dx));
          const sampleY = Math.max(0, Math.min(image.height - 1, y + dy));
          const index = (sampleY * image.width + sampleX) * 4;
          const localWeight = dx === 0 && dy === 0 ? 4 : dx === 0 || dy === 0 ? 2 : 1;
          red += image.data[index] * localWeight;
          green += image.data[index + 1] * localWeight;
          blue += image.data[index + 2] * localWeight;
          weight += localWeight;
        }
      }
      const target = (y * image.width + x) * 4;
      output[target] = red / weight;
      output[target + 1] = green / weight;
      output[target + 2] = blue / weight;
      output[target + 3] = image.data[target + 3];
    }
  }
  return output;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, amount: number): number {
  return Math.round(a + (b - a) * amount);
}
