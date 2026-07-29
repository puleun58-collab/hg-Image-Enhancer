import type { ImageSource } from "../types";
import type { EnhancementPreset } from "./enhancementParameters";
import { loadBitmapFromSource } from "./image";

export type DetectedScene = "low-light" | "document" | "haze" | "detail" | "general";

export interface SceneMetrics {
  meanLuminance: number;
  luminanceDeviation: number;
  darkPixelRatio: number;
  brightPixelRatio: number;
  meanSaturation: number;
  edgeEnergy: number;
}

export interface SceneAnalysis {
  scene: DetectedScene;
  recommendedPreset: EnhancementPreset;
  metrics: SceneMetrics;
}

const ANALYSIS_MAX_EDGE = 96;
const LOW_LIGHT_MEAN = 72;
const LOW_LIGHT_DARK_RATIO = 0.55;
const DOCUMENT_MEAN = 175;
const DOCUMENT_BRIGHT_RATIO = 0.35;
const DOCUMENT_EDGE_ENERGY = 4;
const DOCUMENT_SATURATION = 0.22;
const HAZE_MIN_MEAN = 90;
const HAZE_MAX_MEAN = 220;
const HAZE_MAX_DEVIATION = 55;
const HAZE_MAX_EDGE_ENERGY = 9;
const HAZE_MAX_SATURATION = 0.26;
const DETAIL_EDGE_ENERGY = 8;

export async function detectImageScene(source: ImageSource): Promise<SceneAnalysis> {
  const drawable = await loadBitmapFromSource(source);

  try {
    const scale = Math.min(1, ANALYSIS_MAX_EDGE / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const imageData = drawForAnalysis(drawable, width, height);
    const metrics = measureSceneMetrics(imageData);
    const scene = classifySceneMetrics(metrics);

    return {
      scene,
      recommendedPreset: getRecommendedPreset(scene),
      metrics,
    };
  } finally {
    if (drawable instanceof ImageBitmap) {
      drawable.close();
    }
  }
}

export function measureSceneMetrics(imageData: ImageData): SceneMetrics {
  const { data, width, height } = imageData;
  const pixelCount = width * height;
  let luminanceTotal = 0;
  let luminanceSquaredTotal = 0;
  let darkPixels = 0;
  let brightPixels = 0;
  let saturationTotal = 0;
  let edgeTotal = 0;
  let edgeSamples = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      const maximum = Math.max(red, green, blue);
      const minimum = Math.min(red, green, blue);

      luminanceTotal += luminance;
      luminanceSquaredTotal += luminance * luminance;
      saturationTotal += maximum === 0 ? 0 : (maximum - minimum) / maximum;
      if (luminance < 70) darkPixels += 1;
      if (luminance > 220) brightPixels += 1;

      if (x + 1 < width) {
        edgeTotal += Math.abs(luminance - getLuminance(data, width, x + 1, y));
        edgeSamples += 1;
      }
      if (y + 1 < height) {
        edgeTotal += Math.abs(luminance - getLuminance(data, width, x, y + 1));
        edgeSamples += 1;
      }
    }
  }

  const meanLuminance = luminanceTotal / Math.max(pixelCount, 1);
  const variance = Math.max(
    0,
    luminanceSquaredTotal / Math.max(pixelCount, 1) - meanLuminance * meanLuminance,
  );

  return {
    meanLuminance,
    luminanceDeviation: Math.sqrt(variance),
    darkPixelRatio: darkPixels / Math.max(pixelCount, 1),
    brightPixelRatio: brightPixels / Math.max(pixelCount, 1),
    meanSaturation: saturationTotal / Math.max(pixelCount, 1),
    edgeEnergy: edgeTotal / Math.max(edgeSamples, 1),
  };
}

export function classifySceneMetrics(metrics: SceneMetrics): DetectedScene {
  if (
    metrics.meanLuminance < LOW_LIGHT_MEAN
    || metrics.darkPixelRatio >= LOW_LIGHT_DARK_RATIO
  ) {
    return "low-light";
  }

  if (
    metrics.meanLuminance >= DOCUMENT_MEAN
    && metrics.brightPixelRatio >= DOCUMENT_BRIGHT_RATIO
    && metrics.edgeEnergy >= DOCUMENT_EDGE_ENERGY
    && metrics.meanSaturation <= DOCUMENT_SATURATION
  ) {
    return "document";
  }

  if (
    metrics.meanLuminance >= HAZE_MIN_MEAN
    && metrics.meanLuminance <= HAZE_MAX_MEAN
    && metrics.luminanceDeviation <= HAZE_MAX_DEVIATION
    && metrics.edgeEnergy <= HAZE_MAX_EDGE_ENERGY
    && metrics.meanSaturation <= HAZE_MAX_SATURATION
  ) {
    return "haze";
  }

  if (metrics.edgeEnergy >= DETAIL_EDGE_ENERGY) {
    return "detail";
  }

  return "general";
}

export function getRecommendedPreset(scene: DetectedScene): EnhancementPreset {
  return scene === "document" || scene === "detail" ? "crisp" : "natural";
}

export function getSceneLabel(scene: DetectedScene): string {
  switch (scene) {
    case "low-light":
      return "저조도";
    case "document":
      return "문서·텍스트";
    case "haze":
      return "안개·저대비";
    case "detail":
      return "디테일";
    default:
      return "일반 이미지";
  }
}

export function getSceneDescription(scene: DetectedScene): string {
  switch (scene) {
    case "low-light":
      return "어두운 영역의 노이즈와 윤곽 과장을 줄이는 설정이 안전합니다.";
    case "document":
      return "밝은 바탕과 반복 경계가 많아 글자 디테일 중심 설정이 어울립니다.";
    case "haze":
      return "전체 대비가 낮아 암부를 보호하는 보수적인 안개 제거가 어울립니다.";
    case "detail":
      return "미세 경계가 많아 보호된 샤프닝을 조금 더 적용할 수 있습니다.";
    default:
      return "밝기와 경계 분포가 한쪽으로 치우치지 않은 일반 이미지입니다.";
  }
}

function drawForAnalysis(
  drawable: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
): ImageData {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) {
      throw new Error("장면 감지에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    context.drawImage(drawable, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  }

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("장면 감지에 필요한 Canvas 2D를 사용할 수 없습니다.");
  }
  context.drawImage(drawable, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

function getLuminance(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
): number {
  const index = (y * width + x) * 4;
  return data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
}
