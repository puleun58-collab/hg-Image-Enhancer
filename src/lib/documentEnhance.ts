import type { DocumentOptions } from "../types";
import type { CancellationSignal } from "./cancellation";
import { NEVER_CANCELLED } from "./cancellation";

export async function enhanceDocument(
  source: ImageData,
  options: DocumentOptions,
  strength: number,
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<ImageData> {
  signal.throwIfCancelled();
  const width = source.width;
  const height = source.height;
  const count = width * height;
  const luminance = new Float32Array(count);
  const red = new Float32Array(count);
  const green = new Float32Array(count);
  const blue = new Float32Array(count);

  for (let y = 0; y < height; y += 1) {
    if (y % 96 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      red[pixel] = source.data[index];
      green[pixel] = source.data[index + 1];
      blue[pixel] = source.data[index + 2];
      luminance[pixel] = red[pixel] * 0.2126 + green[pixel] * 0.7152 + blue[pixel] * 0.0722;
    }
  }

  const chromaRadius = options.reduceMoire ? 2 : 1;
  const smoothRed = boxBlur(red, width, height, chromaRadius);
  const smoothGreen = boxBlur(green, width, height, chromaRadius);
  const smoothBlue = boxBlur(blue, width, height, chromaRadius);
  const backgroundRadius = Math.max(8, Math.round(Math.min(width, height) * 0.045));
  const background = boxBlur(luminance, width, height, backgroundRadius);
  const normalized = new Float32Array(count);
  const contrast = 1.12 + Math.min(1, Math.max(0, strength)) * 0.42;

  await signal.checkpoint();
  for (let y = 0; y < height; y += 1) {
    if (y % 96 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const corrected = luminance[pixel] + (228 - background[pixel]) * (0.46 + strength * 0.22);
      normalized[pixel] = clampByte(128 + (corrected - 128) * contrast);
    }
  }

  const edgeBase = boxBlur(normalized, width, height, 1);
  const output = new Uint8ClampedArray(source.data.length);
  const adaptiveThreshold = options.colorMode === "black-and-white"
    ? boxBlur(normalized, width, height, options.ocrPreprocess ? 9 : 12)
    : null;

  for (let y = 0; y < height; y += 1) {
    if (y % 96 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      const detail = normalized[pixel] - edgeBase[pixel];
      const sharpened = clampByte(normalized[pixel] + detail * (0.45 + strength * 0.45));
      let r: number;
      let g: number;
      let b: number;

      if (options.colorMode === "black-and-white" && adaptiveThreshold) {
        const thresholdOffset = options.ocrPreprocess ? 8 : 5;
        const localThreshold = adaptiveThreshold[pixel] - thresholdOffset;
        const transition = 10;
        const value = clampByte(((sharpened - localThreshold) / transition + 0.5) * 255);
        const despeckled = value < 55 && isIsolatedDark(normalized, width, height, x, y)
          ? 255
          : value;
        r = despeckled;
        g = despeckled;
        b = despeckled;
      } else if (options.colorMode === "grayscale") {
        r = sharpened;
        g = sharpened;
        b = sharpened;
      } else {
        const originalLuma = Math.max(1, luminance[pixel]);
        const cleanedR = options.reduceMoire
          ? smoothRed[pixel]
          : red[pixel] * 0.72 + smoothRed[pixel] * 0.28;
        const cleanedG = options.reduceMoire
          ? smoothGreen[pixel]
          : green[pixel] * 0.72 + smoothGreen[pixel] * 0.28;
        const cleanedB = options.reduceMoire
          ? smoothBlue[pixel]
          : blue[pixel] * 0.72 + smoothBlue[pixel] * 0.28;
        const ratio = sharpened / originalLuma;
        const saturation = options.colorMode === "clean-color" ? 0.72 : 1;
        const mean = (cleanedR + cleanedG + cleanedB) / 3;
        r = clampByte((mean + (cleanedR - mean) * saturation) * ratio);
        g = clampByte((mean + (cleanedG - mean) * saturation) * ratio);
        b = clampByte((mean + (cleanedB - mean) * saturation) * ratio);
      }

      output[index] = r;
      output[index + 1] = g;
      output[index + 2] = b;
      output[index + 3] = source.data[index + 3];
    }
  }

  return new ImageData(output, width, height);
}

function boxBlur(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  const horizontal = new Float32Array(input.length);
  const output = new Float32Array(input.length);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = -radius; x <= radius; x += 1) {
      sum += input[y * width + clamp(x, 0, width - 1)];
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[y * width + x] = sum / (radius * 2 + 1);
      sum -= input[y * width + clamp(x - radius, 0, width - 1)];
      sum += input[y * width + clamp(x + radius + 1, 0, width - 1)];
    }
  }
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = -radius; y <= radius; y += 1) {
      sum += horizontal[clamp(y, 0, height - 1) * width + x];
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum / (radius * 2 + 1);
      sum -= horizontal[clamp(y - radius, 0, height - 1) * width + x];
      sum += horizontal[clamp(y + radius + 1, 0, height - 1) * width + x];
    }
  }
  return output;
}

function isIsolatedDark(
  values: Float32Array,
  width: number,
  height: number,
  x: number,
  y: number,
): boolean {
  let darkNeighbors = 0;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const sampleX = clamp(x + dx, 0, width - 1);
      const sampleY = clamp(y + dy, 0, height - 1);
      if (values[sampleY * width + sampleX] < 128) darkNeighbors += 1;
    }
  }
  return darkNeighbors <= 1;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value: number): number {
  return Math.min(255, Math.max(0, value));
}
