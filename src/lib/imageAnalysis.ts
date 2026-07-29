import type { ImageAnalysisFeatures, ImageSource } from "../types";
import type { CancellationSignal } from "./cancellation";
import { NEVER_CANCELLED } from "./cancellation";

export const ANALYSIS_MAX_EDGE = 512;
export const ANALYSIS_MAX_PIXELS = 512 * 512;

export async function createAnalysisImage(
  source: ImageSource,
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<ImageData> {
  signal.throwIfCancelled();
  const scale = Math.min(
    1,
    ANALYSIS_MAX_EDGE / Math.max(source.width, source.height),
    Math.sqrt(ANALYSIS_MAX_PIXELS / (source.width * source.height)),
  );
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const bitmap = typeof createImageBitmap === "function"
    ? await createImageBitmap(source.file)
    : await loadImage(source.objectUrl);

  try {
    signal.throwIfCancelled();
    const canvas = createCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true }) as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null;
    if (!context) {
      throw new Error("이미지 분석에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    context.clearRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    const data = context.getImageData(0, 0, width, height);
    signal.throwIfCancelled();
    return data;
  } finally {
    if (bitmap instanceof ImageBitmap) {
      bitmap.close();
    }
  }
}

export async function analyzeImageData(
  image: ImageData,
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<ImageAnalysisFeatures> {
  if (image.width <= 0 || image.height <= 0 || image.data.length === 0) {
    throw new Error("분석할 이미지 픽셀이 없습니다.");
  }

  const width = image.width;
  const height = image.height;
  const count = width * height;
  const luminances = new Float32Array(count);
  const saturations = new Float32Array(count);
  let luminanceSum = 0;
  let saturationSum = 0;
  let warmPixels = 0;
  let colorSpreadSum = 0;
  let shadowPixels = 0;
  let highlightPixels = 0;

  for (let y = 0; y < height; y += 1) {
    if (y % 24 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      const alpha = image.data[index + 3] / 255;
      const red = image.data[index] * alpha + 255 * (1 - alpha);
      const green = image.data[index + 1] * alpha + 255 * (1 - alpha);
      const blue = image.data[index + 2] * alpha + 255 * (1 - alpha);
      const luminance = (red * 0.2126 + green * 0.7152 + blue * 0.0722) / 255;
      const max = Math.max(red, green, blue);
      const min = Math.min(red, green, blue);
      const saturation = max === 0 ? 0 : (max - min) / max;
      luminances[pixel] = luminance;
      saturations[pixel] = saturation;
      luminanceSum += luminance;
      saturationSum += saturation;
      colorSpreadSum += (Math.abs(red - green) + Math.abs(green - blue) + Math.abs(blue - red)) / 765;
      if (red > blue * 1.08 && green > blue * 0.9 && red > green * 0.95) warmPixels += 1;
      if (luminance < 0.22) shadowPixels += 1;
      if (luminance > 0.88) highlightPixels += 1;
    }
  }

  const meanLuminance = luminanceSum / count;
  const meanSaturation = saturationSum / count;
  let luminanceVariance = 0;
  let saturationVariance = 0;
  let edgePixels = 0;
  let horizontalEdges = 0;
  let verticalEdges = 0;
  let fineEdges = 0;
  let residualSum = 0;
  let residualChroma = 0;
  let residualSamples = 0;
  let laplacianSum = 0;
  let localContrastSum = 0;

  for (let y = 1; y < height - 1; y += 1) {
    if (y % 20 === 0) await signal.checkpoint();
    for (let x = 1; x < width - 1; x += 1) {
      const pixel = y * width + x;
      const luma = luminances[pixel];
      luminanceVariance += (luma - meanLuminance) ** 2;
      saturationVariance += (saturations[pixel] - meanSaturation) ** 2;
      const left = luminances[pixel - 1];
      const right = luminances[pixel + 1];
      const top = luminances[pixel - width];
      const bottom = luminances[pixel + width];
      const gx = right - left;
      const gy = bottom - top;
      const magnitude = Math.hypot(gx, gy);
      if (magnitude > 0.12) {
        edgePixels += 1;
        if (Math.abs(gx) > Math.abs(gy) * 1.4) verticalEdges += 1;
        if (Math.abs(gy) > Math.abs(gx) * 1.4) horizontalEdges += 1;
        if (magnitude > 0.28) fineEdges += 1;
      } else if (magnitude < 0.07) {
        const neighborMean = (left + right + top + bottom) / 4;
        residualSum += Math.abs(luma - neighborMean);
        const index = pixel * 4;
        const r = image.data[index];
        const g = image.data[index + 1];
        const b = image.data[index + 2];
        residualChroma += Math.abs((r - g) - (g - b)) / 510;
        residualSamples += 1;
      }
      laplacianSum += Math.abs(left + right + top + bottom - 4 * luma);
      localContrastSum += Math.abs(luma - (left + right + top + bottom) / 4);
    }
  }

  const interiorCount = Math.max(1, (width - 2) * (height - 2));
  const edgeDensity = clamp01(edgePixels / interiorCount * 3.2);
  const axisEdges = Math.max(1, edgePixels);
  const horizontalEdgeRatio = clamp01(horizontalEdges / axisEdges);
  const verticalEdgeRatio = clamp01(verticalEdges / axisEdges);
  const fineDetailRatio = clamp01(fineEdges / axisEdges);
  const noiseEstimate = clamp01((residualSum / Math.max(1, residualSamples)) * 16);
  const chromaNoiseEstimate = clamp01((residualChroma / Math.max(1, residualSamples)) * 5);
  const localContrast = clamp01((localContrastSum / interiorCount) * 9);
  const laplacian = laplacianSum / interiorCount;
  const blurEstimate = clamp01(1 - laplacian * 7);
  const axisRegularity = clamp01((horizontalEdgeRatio + verticalEdgeRatio) * 1.4);
  const brightBackground = clamp01((meanLuminance - 0.45) / 0.45);
  const limitedColor = 1 - clamp01(meanSaturation * 2.1);
  const textLikelihood = clamp01(
    edgeDensity * 0.45
      + axisRegularity * edgeDensity * 0.35
      + limitedColor * 0.1
      + brightBackground * 0.1,
  );
  const screenshotLikelihood = clamp01(
    edgeDensity * 0.38
      + axisRegularity * edgeDensity * 0.38
      + limitedColor * 0.12
      + (1 - noiseEstimate) * 0.06,
  );
  const aspectRatio = width / height;
  const landscapeLikelihood = clamp01(
    clamp01((aspectRatio - 1.05) / 0.95) * 0.45
      + meanSaturation * 0.25
      + clamp01(colorSpreadSum / count * 2) * 0.2
      + (1 - axisRegularity) * 0.1,
  );
  const shadowRatio = shadowPixels / count;
  const lowLightLikelihood = clamp01(
    (1 - meanLuminance) * 0.42 + shadowRatio * 0.43 + chromaNoiseEstimate * 0.15,
  );
  const warmColorBias = warmPixels / count;
  const oldPhotoLikelihood = clamp01(
    (1 - meanSaturation) * 0.28
      + warmColorBias * 0.35
      + (1 - clamp01(Math.sqrt(luminanceVariance / interiorCount) * 2.4)) * 0.22
      + noiseEstimate * 0.15,
  );

  const sortedLuminances = Array.from(luminances).sort((a, b) => a - b);
  return {
    meanLuminance: clamp01(meanLuminance),
    medianLuminance: clamp01(sortedLuminances[Math.floor(sortedLuminances.length / 2)] ?? 0),
    luminanceVariance: clamp01((luminanceVariance / interiorCount) * 4),
    shadowRatio: clamp01(shadowRatio),
    highlightRatio: clamp01(highlightPixels / count),
    meanSaturation: clamp01(meanSaturation),
    saturationVariance: clamp01((saturationVariance / interiorCount) * 4),
    colorVariance: clamp01(colorSpreadSum / count * 1.7),
    warmColorBias: clamp01(warmColorBias),
    chromaNoiseEstimate,
    edgeDensity,
    horizontalEdgeRatio,
    verticalEdgeRatio,
    fineDetailRatio,
    noiseEstimate,
    blurEstimate,
    localContrast,
    textLikelihood,
    screenshotLikelihood,
    portraitLikelihood: 0,
    landscapeLikelihood,
    lowLightLikelihood,
    oldPhotoLikelihood,
    detectedFaceCount: 0,
    detectedFaceAreaRatio: 0,
    width,
    height,
    aspectRatio,
  };
}

function createCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("분석용 이미지를 디코딩하지 못했습니다."));
    image.src = url;
  });
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
