import type {
  DetectedFace,
  ProcessRequest,
  ProcessResponse,
} from "../types";
import type { EnhancementPreset } from "./enhancementParameters";
import { getEnhancementParameters } from "./enhancementParameters";
import { captureDebugPreviewPng, imageDataToRenderResult } from "./export";
import type { CancellationSignal } from "./cancellation";
import { NEVER_CANCELLED } from "./cancellation";
import type { ProgressReporter } from "./progress";
import { enhanceDocument } from "./documentEnhance";
import { applyFaceProtection } from "./faceProtection";
import { scaleDetectedFaces } from "./faceDetection";
import {
  chooseOutputSizing,
  choosePreviewSizing,
  clampStrength,
  loadBitmapFromSource,
} from "./image";
interface EnhanceProcessOptions {
  usedWorker: boolean;
  signal: CancellationSignal;
  reportProgress: ProgressReporter;
  runSuperResolution: (
    source: ImageData,
    options: {
      signal: CancellationSignal;
      reportProgress: ProgressReporter;
    },
  ) => Promise<ImageData>;
}

interface PixelBuffers {
  source: Float32Array;
  denoised: Float32Array;
  atmosphere: Float32Array;
  dehazed: Float32Array;
  sharpenBase: Float32Array;
}

const LUMA_RED = 0.2126;
const LUMA_GREEN = 0.7152;
const LUMA_BLUE = 0.0722;
const DENOISE_SECOND_PASS_THRESHOLD = 0.55;
const SATURATION_PROTECTION_LOW = 96;
const SATURATION_PROTECTION_HIGH = 220;
const HIGHLIGHT_PROTECTION_LOW = 210;
const HIGHLIGHT_PROTECTION_HIGH = 248;
const DENOISE_SPATIAL_WEIGHTS = [1, 2, 1, 2, 4, 2, 1, 2, 1] as const;

export async function processImageRequest(
  request: ProcessRequest,
  options: Partial<EnhanceProcessOptions> = {},
): Promise<ProcessResponse> {
  const start = performance.now();
  const signal = options.signal ?? NEVER_CANCELLED;
  const reportProgress = options.reportProgress ?? (() => undefined);
  reportProgress("preparing", 0, 1);
  signal.throwIfCancelled();
  const strength = clampStrength(request.strength);
  const outputSizing = chooseOutputSizing(
    request.source.width,
    request.source.height,
    request.outputMode,
  );
  const previewSizing = choosePreviewSizing(outputSizing.width, outputSizing.height);
  const drawable = await loadBitmapFromSource(request.source);
  reportProgress("preparing", 1, 1);

  try {
    await signal.checkpoint();
    const shouldUpscaleOutput =
      outputSizing.width > request.source.width || outputSizing.height > request.source.height;
    const renderWidth = shouldUpscaleOutput ? request.source.width : outputSizing.width;
    const renderHeight = shouldUpscaleOutput ? request.source.height : outputSizing.height;
    const sourceImage = drawDrawableToImageData(drawable, renderWidth, renderHeight);
    reportProgress("enhancing", 0, 3, request.enhancementOptions?.preset === "document"
      ? "문서 배경과 글자 경계를 정리하고 있습니다."
      : "노이즈와 선명도를 조정하고 있습니다.");
    const enhancedBase = request.enhancementOptions?.preset === "document"
      ? await enhanceDocument(
          sourceImage,
          request.enhancementOptions.document,
          strength,
          signal,
        )
      : await enhanceImageDataCooperative(sourceImage, strength, request.preset, signal);
    reportProgress("enhancing", 1, 3);
    await signal.checkpoint();

    let exportImage = request.outputMode === "4x" && shouldUpscaleOutput
      ? await superResolveEnhancedImageData(
          enhancedBase,
          outputSizing.width,
          outputSizing.height,
          options.runSuperResolution,
          signal,
          reportProgress,
        )
      : shouldUpscaleOutput
        ? await upscaleEnhancedImageDataCooperative(
            enhancedBase,
            outputSizing.width,
            outputSizing.height,
            request.enhancementOptions?.preset === "document" ? "crisp" : request.preset,
            request.enhancementOptions?.preset === "document" ? strength * 0.45 : strength,
            signal,
          )
        : enhancedBase;
    reportProgress("enhancing", 2, 3);
    await signal.checkpoint();

    let faceProtectionApplied = false;
    if (
      request.enhancementOptions?.preset === "face-protection"
      && request.enhancementOptions.faceProtection.enabled
      && request.detectedFaces?.length
    ) {
      const outputFaces = scaleDetectedFaces(
        request.detectedFaces,
        request.source.width,
        request.source.height,
        outputSizing.width,
        outputSizing.height,
      );
      const protectedResult = await applyFaceProtection(exportImage, outputFaces, signal);
      exportImage = protectedResult.image;
      faceProtectionApplied = protectedResult.debug.applied;
    }
    reportProgress("enhancing", 3, 3);
    signal.throwIfCancelled();
    reportProgress("rendering-preview", 0, 1);
    const previewImage =
      previewSizing.width === outputSizing.width && previewSizing.height === outputSizing.height
        ? cloneImageData(exportImage)
        : resizeImageData(exportImage, previewSizing.width, previewSizing.height);

    reportProgress("rendering-preview", 1, 1);
    await signal.checkpoint();
    reportProgress("exporting", 0, 3);
    const preview = await imageDataToRenderResult(
      previewImage,
      request.outputMimeType,
      request.jpegQuality,
    );
    reportProgress("exporting", 1, 3);
    signal.throwIfCancelled();
    let fullExport: Awaited<ReturnType<typeof imageDataToRenderResult>> | null = null;
    try {
      fullExport = await imageDataToRenderResult(
        exportImage,
        request.outputMimeType,
        request.jpegQuality,
      );
      reportProgress("exporting", 2, 3);
      signal.throwIfCancelled();
      const debugPreviewPng = await captureDebugPreviewPng(previewImage);
      reportProgress("exporting", 3, 3);

      return {
        preview,
        export: fullExport,
        strategy: outputSizing.strategy,
        width: outputSizing.width,
        height: outputSizing.height,
        previewScale: previewSizing.scale,
        debugPreviewPng,
        timingMs: performance.now() - start,
        usedWorker: options.usedWorker ?? false,
        faceProtectionApplied,
      };
    } catch (error) {
      URL.revokeObjectURL(preview.objectUrl);
      if (fullExport) URL.revokeObjectURL(fullExport.objectUrl);
      throw error;
    }
  } finally {
    if (drawable instanceof ImageBitmap) {
      drawable.close();
    }
  }
}

export function renderEnhancedVariant(
  drawable: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
  preset: EnhancementPreset,
  strength: number,
): ImageData {
  const source = drawDrawableToImageData(drawable, width, height);
  return enhanceImageData(source, strength, preset);
}

export function enhanceImageData(
  source: ImageData,
  strength: number,
  preset: EnhancementPreset = "natural",
): ImageData {
  const parameters = getEnhancementParameters(preset, strength);
  const buffers = createPixelBuffers(source);
  const denoisePasses =
    parameters.denoiseStrength >= DENOISE_SECOND_PASS_THRESHOLD ? 2 : 1;

  if (parameters.denoiseStrength === 0) {
    buffers.denoised.set(buffers.source);
  } else {
    edgeAwareDenoise(
      buffers.source,
      source.width,
      source.height,
      buffers.denoised,
      parameters.denoiseStrength,
    );
    for (let pass = 1; pass < denoisePasses; pass += 1) {
      edgeAwareDenoise(
        buffers.denoised,
        source.width,
        source.height,
        buffers.source,
        parameters.denoiseStrength,
      );
      buffers.denoised.set(buffers.source);
    }
  }

  const hazeRadius = Math.max(2, Math.round(2 + parameters.dehazeStrength * 10));
  boxBlurRgb(buffers.denoised, source.width, source.height, hazeRadius, buffers.atmosphere);

  for (let index = 0; index < buffers.dehazed.length; index += 4) {
    const luminance = getLuminance(buffers.denoised, index);
    const atmosphereLuminance = getLuminance(buffers.atmosphere, index);
    const shadowProtection = smoothstep(
      parameters.shadowLow,
      parameters.shadowHigh,
      luminance,
    );
    const highlightProtection =
      1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, luminance);
    const dehazeEdgeProtection = 1 - Math.min(
      1,
      Math.abs(luminance - atmosphereLuminance) / (parameters.edgeThreshold * 2),
    );
    const localDehaze =
      parameters.dehazeStrength
      * shadowProtection
      * highlightProtection
      * dehazeEdgeProtection;
    const dr = buffers.denoised[index] - buffers.atmosphere[index];
    const dg = buffers.denoised[index + 1] - buffers.atmosphere[index + 1];
    const db = buffers.denoised[index + 2] - buffers.atmosphere[index + 2];

    buffers.dehazed[index] = clampChannel(buffers.denoised[index] + dr * localDehaze);
    buffers.dehazed[index + 1] = clampChannel(
      buffers.denoised[index + 1] + dg * localDehaze,
    );
    buffers.dehazed[index + 2] = clampChannel(
      buffers.denoised[index + 2] + db * localDehaze,
    );
    buffers.dehazed[index + 3] = buffers.denoised[index + 3];
  }

  boxBlurRgb(buffers.dehazed, source.width, source.height, 1, buffers.sharpenBase);

  const output = new Uint8ClampedArray(source.data.length);

  for (let index = 0; index < output.length; index += 4) {
    const baseLuminance = getLuminance(buffers.dehazed, index);
    const blurredLuminance = getLuminance(buffers.sharpenBase, index);
    const shadowProtection = smoothstep(
      parameters.shadowLow,
      parameters.shadowHigh,
      baseLuminance,
    );
    const highlightProtection =
      1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, baseLuminance);
    const edgeMagnitude = Math.abs(baseLuminance - blurredLuminance);
    const edgeProtection = 1 - Math.min(1, edgeMagnitude / parameters.edgeThreshold);
    const localSharpen =
      parameters.sharpenStrength
      * shadowProtection
      * highlightProtection
      * edgeProtection;
    const sharpenedR = clampChannel(
      buffers.dehazed[index]
        + (buffers.dehazed[index] - buffers.sharpenBase[index]) * localSharpen,
    );
    const sharpenedG = clampChannel(
      buffers.dehazed[index + 1]
        + (buffers.dehazed[index + 1] - buffers.sharpenBase[index + 1]) * localSharpen,
    );
    const sharpenedB = clampChannel(
      buffers.dehazed[index + 2]
        + (buffers.dehazed[index + 2] - buffers.sharpenBase[index + 2]) * localSharpen,
    );
    const luminance =
      sharpenedR * LUMA_RED + sharpenedG * LUMA_GREEN + sharpenedB * LUMA_BLUE;
    const chromaRange =
      Math.max(sharpenedR, sharpenedG, sharpenedB)
      - Math.min(sharpenedR, sharpenedG, sharpenedB);
    const saturationProtection =
      1 - smoothstep(SATURATION_PROTECTION_LOW, SATURATION_PROTECTION_HIGH, chromaRange);
    const localSaturation =
      1 + (parameters.saturationStrength - 1) * saturationProtection;

    output[index] = clampChannel(luminance + (sharpenedR - luminance) * localSaturation);
    output[index + 1] = clampChannel(
      luminance + (sharpenedG - luminance) * localSaturation,
    );
    output[index + 2] = clampChannel(
      luminance + (sharpenedB - luminance) * localSaturation,
    );
    output[index + 3] = source.data[index + 3];
  }

  return new ImageData(output, source.width, source.height);
}

export async function enhanceImageDataCooperative(
  source: ImageData,
  strength: number,
  preset: EnhancementPreset = "natural",
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<ImageData> {
  const parameters = getEnhancementParameters(preset, strength);
  const buffers = createPixelBuffers(source);
  const denoisePasses =
    parameters.denoiseStrength >= DENOISE_SECOND_PASS_THRESHOLD ? 2 : 1;

  signal.throwIfCancelled();
  if (parameters.denoiseStrength === 0) {
    buffers.denoised.set(buffers.source);
  } else {
    await edgeAwareDenoiseCooperative(
      buffers.source,
      source.width,
      source.height,
      buffers.denoised,
      parameters.denoiseStrength,
      signal,
    );
    for (let pass = 1; pass < denoisePasses; pass += 1) {
      await signal.checkpoint();
      await edgeAwareDenoiseCooperative(
        buffers.denoised,
        source.width,
        source.height,
        buffers.source,
        parameters.denoiseStrength,
        signal,
      );
      buffers.denoised.set(buffers.source);
    }
  }

  await signal.checkpoint();
  const hazeRadius = Math.max(2, Math.round(2 + parameters.dehazeStrength * 10));
  await boxBlurRgbCooperative(
    buffers.denoised,
    source.width,
    source.height,
    hazeRadius,
    buffers.atmosphere,
    signal,
  );

  for (let y = 0; y < source.height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    for (let x = 0; x < source.width; x += 1) {
      const index = (y * source.width + x) * 4;
      const luminance = getLuminance(buffers.denoised, index);
      const atmosphereLuminance = getLuminance(buffers.atmosphere, index);
      const shadowProtection = smoothstep(
        parameters.shadowLow,
        parameters.shadowHigh,
        luminance,
      );
      const highlightProtection =
        1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, luminance);
      const dehazeEdgeProtection = 1 - Math.min(
        1,
        Math.abs(luminance - atmosphereLuminance) / (parameters.edgeThreshold * 2),
      );
      const localDehaze =
        parameters.dehazeStrength
        * shadowProtection
        * highlightProtection
        * dehazeEdgeProtection;
      const dr = buffers.denoised[index] - buffers.atmosphere[index];
      const dg = buffers.denoised[index + 1] - buffers.atmosphere[index + 1];
      const db = buffers.denoised[index + 2] - buffers.atmosphere[index + 2];
      buffers.dehazed[index] = clampChannel(buffers.denoised[index] + dr * localDehaze);
      buffers.dehazed[index + 1] = clampChannel(
        buffers.denoised[index + 1] + dg * localDehaze,
      );
      buffers.dehazed[index + 2] = clampChannel(
        buffers.denoised[index + 2] + db * localDehaze,
      );
      buffers.dehazed[index + 3] = buffers.denoised[index + 3];
    }
  }

  await signal.checkpoint();
  await boxBlurRgbCooperative(
    buffers.dehazed,
    source.width,
    source.height,
    1,
    buffers.sharpenBase,
    signal,
  );
  const output = new Uint8ClampedArray(source.data.length);
  for (let y = 0; y < source.height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    for (let x = 0; x < source.width; x += 1) {
      const index = (y * source.width + x) * 4;
      const baseLuminance = getLuminance(buffers.dehazed, index);
      const blurredLuminance = getLuminance(buffers.sharpenBase, index);
      const shadowProtection = smoothstep(
        parameters.shadowLow,
        parameters.shadowHigh,
        baseLuminance,
      );
      const highlightProtection =
        1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, baseLuminance);
      const edgeMagnitude = Math.abs(baseLuminance - blurredLuminance);
      const edgeProtection = 1 - Math.min(1, edgeMagnitude / parameters.edgeThreshold);
      const localSharpen =
        parameters.sharpenStrength
        * shadowProtection
        * highlightProtection
        * edgeProtection;
      const sharpenedR = clampChannel(
        buffers.dehazed[index]
          + (buffers.dehazed[index] - buffers.sharpenBase[index]) * localSharpen,
      );
      const sharpenedG = clampChannel(
        buffers.dehazed[index + 1]
          + (buffers.dehazed[index + 1] - buffers.sharpenBase[index + 1]) * localSharpen,
      );
      const sharpenedB = clampChannel(
        buffers.dehazed[index + 2]
          + (buffers.dehazed[index + 2] - buffers.sharpenBase[index + 2]) * localSharpen,
      );
      const luminance =
        sharpenedR * LUMA_RED + sharpenedG * LUMA_GREEN + sharpenedB * LUMA_BLUE;
      const chromaRange =
        Math.max(sharpenedR, sharpenedG, sharpenedB)
        - Math.min(sharpenedR, sharpenedG, sharpenedB);
      const saturationProtection =
        1 - smoothstep(SATURATION_PROTECTION_LOW, SATURATION_PROTECTION_HIGH, chromaRange);
      const localSaturation =
        1 + (parameters.saturationStrength - 1) * saturationProtection;
      output[index] = clampChannel(luminance + (sharpenedR - luminance) * localSaturation);
      output[index + 1] = clampChannel(
        luminance + (sharpenedG - luminance) * localSaturation,
      );
      output[index + 2] = clampChannel(
        luminance + (sharpenedB - luminance) * localSaturation,
      );
      output[index + 3] = source.data[index + 3];
    }
  }

  return new ImageData(output, source.width, source.height);
}

export function upscaleEnhancedImageData(
  source: ImageData,
  width: number,
  height: number,
  preset: EnhancementPreset,
  strength: number,
): ImageData {
  const resized = resizeImageData(source, width, height, "upscale");
  return refineUpscaledImageData(resized, strength, preset);
}

export async function superResolveEnhancedImageData(
  source: ImageData,
  width: number,
  height: number,
  runSuperResolution?: EnhanceProcessOptions["runSuperResolution"],
  signal: CancellationSignal = NEVER_CANCELLED,
  reportProgress: ProgressReporter = () => undefined,
): Promise<ImageData> {
  if (!runSuperResolution) {
    throw new Error("4x 업스케일은 Web Worker를 사용할 수 있는 환경에서만 실행할 수 있습니다.");
  }

  const upscaled = await runSuperResolution(source, { signal, reportProgress });
  signal.throwIfCancelled();
  if (upscaled.width === width && upscaled.height === height) {
    return upscaled;
  }

  reportProgress("merging", 0, 1);
  return resizeImageData(upscaled, width, height, "preview");
}

async function upscaleEnhancedImageDataCooperative(
  source: ImageData,
  width: number,
  height: number,
  preset: EnhancementPreset,
  strength: number,
  signal: CancellationSignal,
): Promise<ImageData> {
  signal.throwIfCancelled();
  const resized = resizeImageData(source, width, height, "upscale");
  await signal.checkpoint();
  return refineUpscaledImageDataCooperative(resized, strength, preset, signal);
}

export function refineUpscaledImageData(
  source: ImageData,
  strength: number,
  preset: EnhancementPreset = "natural",
): ImageData {
  const parameters = getEnhancementParameters(preset, strength);
  const buffers = createPixelBuffers(source);
  boxBlurRgb(buffers.source, source.width, source.height, 1, buffers.sharpenBase);
  boxBlurRgb(buffers.source, source.width, source.height, 3, buffers.atmosphere);

  const output = new Uint8ClampedArray(source.data.length);

  for (let index = 0; index < output.length; index += 4) {
    const baseLuminance = getLuminance(buffers.source, index);
    const blurredLuminance = getLuminance(buffers.sharpenBase, index);
    const shadowProtection = smoothstep(
      parameters.shadowLow,
      parameters.shadowHigh,
      baseLuminance,
    );
    const highlightProtection =
      1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, baseLuminance);
    const edgeMagnitude = Math.abs(baseLuminance - blurredLuminance);
    const edgeProtection = 1 - Math.min(1, edgeMagnitude / parameters.edgeThreshold);
    const atmosphereLuminance = getLuminance(buffers.atmosphere, index);
    const dehazeEdgeProtection = 1 - Math.min(
      1,
      Math.abs(baseLuminance - atmosphereLuminance) / (parameters.edgeThreshold * 2),
    );
    const localSharpen =
      parameters.upscaleSharpenStrength
      * shadowProtection
      * highlightProtection
      * edgeProtection;
    const localDehaze =
      parameters.upscaleDehazeStrength
      * shadowProtection
      * highlightProtection
      * dehazeEdgeProtection;
    const refinedR = clampChannel(
      buffers.source[index]
        + (buffers.source[index] - buffers.sharpenBase[index]) * localSharpen
        + (buffers.source[index] - buffers.atmosphere[index]) * localDehaze,
    );
    const refinedG = clampChannel(
      buffers.source[index + 1]
        + (buffers.source[index + 1] - buffers.sharpenBase[index + 1]) * localSharpen
        + (buffers.source[index + 1] - buffers.atmosphere[index + 1]) * localDehaze,
    );
    const refinedB = clampChannel(
      buffers.source[index + 2]
        + (buffers.source[index + 2] - buffers.sharpenBase[index + 2]) * localSharpen
        + (buffers.source[index + 2] - buffers.atmosphere[index + 2]) * localDehaze,
    );

    output[index] = refinedR;
    output[index + 1] = refinedG;
    output[index + 2] = refinedB;
    output[index + 3] = source.data[index + 3];
  }

  return new ImageData(output, source.width, source.height);
}

async function refineUpscaledImageDataCooperative(
  source: ImageData,
  strength: number,
  preset: EnhancementPreset,
  signal: CancellationSignal,
): Promise<ImageData> {
  const parameters = getEnhancementParameters(preset, strength);
  const buffers = createPixelBuffers(source);
  await boxBlurRgbCooperative(
    buffers.source,
    source.width,
    source.height,
    1,
    buffers.sharpenBase,
    signal,
  );
  await boxBlurRgbCooperative(
    buffers.source,
    source.width,
    source.height,
    3,
    buffers.atmosphere,
    signal,
  );
  const output = new Uint8ClampedArray(source.data.length);
  for (let y = 0; y < source.height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    for (let x = 0; x < source.width; x += 1) {
      const index = (y * source.width + x) * 4;
      const baseLuminance = getLuminance(buffers.source, index);
      const blurredLuminance = getLuminance(buffers.sharpenBase, index);
      const shadowProtection = smoothstep(
        parameters.shadowLow,
        parameters.shadowHigh,
        baseLuminance,
      );
      const highlightProtection =
        1 - smoothstep(HIGHLIGHT_PROTECTION_LOW, HIGHLIGHT_PROTECTION_HIGH, baseLuminance);
      const edgeMagnitude = Math.abs(baseLuminance - blurredLuminance);
      const edgeProtection = 1 - Math.min(1, edgeMagnitude / parameters.edgeThreshold);
      const atmosphereLuminance = getLuminance(buffers.atmosphere, index);
      const dehazeEdgeProtection = 1 - Math.min(
        1,
        Math.abs(baseLuminance - atmosphereLuminance) / (parameters.edgeThreshold * 2),
      );
      const localSharpen =
        parameters.upscaleSharpenStrength
        * shadowProtection
        * highlightProtection
        * edgeProtection;
      const localDehaze =
        parameters.upscaleDehazeStrength
        * shadowProtection
        * highlightProtection
        * dehazeEdgeProtection;
      output[index] = clampChannel(
        buffers.source[index]
          + (buffers.source[index] - buffers.sharpenBase[index]) * localSharpen
          + (buffers.source[index] - buffers.atmosphere[index]) * localDehaze,
      );
      output[index + 1] = clampChannel(
        buffers.source[index + 1]
          + (buffers.source[index + 1] - buffers.sharpenBase[index + 1]) * localSharpen
          + (buffers.source[index + 1] - buffers.atmosphere[index + 1]) * localDehaze,
      );
      output[index + 2] = clampChannel(
        buffers.source[index + 2]
          + (buffers.source[index + 2] - buffers.sharpenBase[index + 2]) * localSharpen
          + (buffers.source[index + 2] - buffers.atmosphere[index + 2]) * localDehaze,
      );
      output[index + 3] = source.data[index + 3];
    }
  }
  return new ImageData(output, source.width, source.height);
}

function createPixelBuffers(source: ImageData): PixelBuffers {
  const length = source.data.length;
  const sourcePixels = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    sourcePixels[index] = source.data[index];
  }

  return {
    source: sourcePixels,
    denoised: new Float32Array(length),
    atmosphere: new Float32Array(length),
    dehazed: new Float32Array(length),
    sharpenBase: new Float32Array(length),
  };
}

function edgeAwareDenoise(
  input: Float32Array,
  width: number,
  height: number,
  output: Float32Array,
  strength: number,
): void {
  const edgeFactor = 0.04 + strength * 0.08;
  const inverseStrength = 1 - strength;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const centerLuma =
        input[index] * 0.2126 + input[index + 1] * 0.7152 + input[index + 2] * 0.0722;
      let weightSum = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let weightIndex = 0;

      for (let ky = -1; ky <= 1; ky += 1) {
        const sampleY = clampIndex(y + ky, height);
        for (let kx = -1; kx <= 1; kx += 1) {
          const sampleX = clampIndex(x + kx, width);
          const sampleIndex = (sampleY * width + sampleX) * 4;
          const sampleLuma =
            input[sampleIndex] * 0.2126 +
            input[sampleIndex + 1] * 0.7152 +
            input[sampleIndex + 2] * 0.0722;
          const lumaDelta = Math.abs(sampleLuma - centerLuma);
          const edgeWeight =
            DENOISE_SPATIAL_WEIGHTS[weightIndex] / (1 + lumaDelta * edgeFactor);

          weightSum += edgeWeight;
          r += input[sampleIndex] * edgeWeight;
          g += input[sampleIndex + 1] * edgeWeight;
          b += input[sampleIndex + 2] * edgeWeight;
          weightIndex += 1;
        }
      }

      output[index] = input[index] * inverseStrength + (r / weightSum) * strength;
      output[index + 1] =
        input[index + 1] * inverseStrength + (g / weightSum) * strength;
      output[index + 2] =
        input[index + 2] * inverseStrength + (b / weightSum) * strength;
      output[index + 3] = input[index + 3];
    }
  }
}

async function edgeAwareDenoiseCooperative(
  input: Float32Array,
  width: number,
  height: number,
  output: Float32Array,
  strength: number,
  signal: CancellationSignal,
): Promise<void> {
  const edgeFactor = 0.04 + strength * 0.08;
  const inverseStrength = 1 - strength;
  for (let y = 0; y < height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const centerLuma =
        input[index] * 0.2126 + input[index + 1] * 0.7152 + input[index + 2] * 0.0722;
      let weightSum = 0;
      let r = 0;
      let g = 0;
      let b = 0;
      let weightIndex = 0;
      for (let ky = -1; ky <= 1; ky += 1) {
        const sampleY = clampIndex(y + ky, height);
        for (let kx = -1; kx <= 1; kx += 1) {
          const sampleX = clampIndex(x + kx, width);
          const sampleIndex = (sampleY * width + sampleX) * 4;
          const sampleLuma =
            input[sampleIndex] * 0.2126
            + input[sampleIndex + 1] * 0.7152
            + input[sampleIndex + 2] * 0.0722;
          const lumaDelta = Math.abs(sampleLuma - centerLuma);
          const edgeWeight =
            DENOISE_SPATIAL_WEIGHTS[weightIndex] / (1 + lumaDelta * edgeFactor);
          weightSum += edgeWeight;
          r += input[sampleIndex] * edgeWeight;
          g += input[sampleIndex + 1] * edgeWeight;
          b += input[sampleIndex + 2] * edgeWeight;
          weightIndex += 1;
        }
      }
      output[index] = input[index] * inverseStrength + (r / weightSum) * strength;
      output[index + 1] =
        input[index + 1] * inverseStrength + (g / weightSum) * strength;
      output[index + 2] =
        input[index + 2] * inverseStrength + (b / weightSum) * strength;
      output[index + 3] = input[index + 3];
    }
  }
}

function boxBlurRgb(
  input: Float32Array,
  width: number,
  height: number,
  radius: number,
  output: Float32Array,
): void {
  if (radius <= 0) {
    output.set(input);
    return;
  }

  const horizontal = new Float32Array(input.length);

  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;

      for (let sampleX = x - radius; sampleX <= x + radius; sampleX += 1) {
        const clampedX = clampIndex(sampleX, width);
        const index = (rowOffset + clampedX) * 4;
        sumR += input[index];
        sumG += input[index + 1];
        sumB += input[index + 2];
        count += 1;
      }

      const writeIndex = (rowOffset + x) * 4;
      horizontal[writeIndex] = sumR / count;
      horizontal[writeIndex + 1] = sumG / count;
      horizontal[writeIndex + 2] = sumB / count;
      horizontal[writeIndex + 3] = input[writeIndex + 3];
    }
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;

      for (let sampleY = y - radius; sampleY <= y + radius; sampleY += 1) {
        const clampedY = clampIndex(sampleY, height);
        const index = (clampedY * width + x) * 4;
        sumR += horizontal[index];
        sumG += horizontal[index + 1];
        sumB += horizontal[index + 2];
        count += 1;
      }

      const writeIndex = (y * width + x) * 4;
      output[writeIndex] = sumR / count;
      output[writeIndex + 1] = sumG / count;
      output[writeIndex + 2] = sumB / count;
      output[writeIndex + 3] = input[writeIndex + 3];
    }
  }
}

async function boxBlurRgbCooperative(
  input: Float32Array,
  width: number,
  height: number,
  radius: number,
  output: Float32Array,
  signal: CancellationSignal,
): Promise<void> {
  if (radius <= 0) {
    output.set(input);
    return;
  }
  const horizontal = new Float32Array(input.length);
  for (let y = 0; y < height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    const rowOffset = y * width;
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let sampleX = x - radius; sampleX <= x + radius; sampleX += 1) {
        const clampedX = clampIndex(sampleX, width);
        const index = (rowOffset + clampedX) * 4;
        sumR += input[index];
        sumG += input[index + 1];
        sumB += input[index + 2];
        count += 1;
      }
      const writeIndex = (rowOffset + x) * 4;
      horizontal[writeIndex] = sumR / count;
      horizontal[writeIndex + 1] = sumG / count;
      horizontal[writeIndex + 2] = sumB / count;
      horizontal[writeIndex + 3] = input[writeIndex + 3];
    }
  }
  for (let y = 0; y < height; y += 1) {
    if (y % 128 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let count = 0;
      for (let sampleY = y - radius; sampleY <= y + radius; sampleY += 1) {
        const clampedY = clampIndex(sampleY, height);
        const index = (clampedY * width + x) * 4;
        sumR += horizontal[index];
        sumG += horizontal[index + 1];
        sumB += horizontal[index + 2];
        count += 1;
      }
      const writeIndex = (y * width + x) * 4;
      output[writeIndex] = sumR / count;
      output[writeIndex + 1] = sumG / count;
      output[writeIndex + 2] = sumB / count;
      output[writeIndex + 3] = input[writeIndex + 3];
    }
  }
}

function drawDrawableToImageData(
  drawable: ImageBitmap | HTMLImageElement,
  width: number,
  height: number,
): ImageData {
  if (typeof OffscreenCanvas !== "undefined") {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });

    if (!context) {
      throw new Error("보정 처리에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }

    context.drawImage(drawable, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  }

  if (typeof document !== "undefined") {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });

    if (!context) {
      throw new Error("보정 처리에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }

    context.drawImage(drawable, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  }

  throw new Error("보정 처리에 필요한 Canvas 2D를 사용할 수 없습니다.");
}

function resizeImageData(
  imageData: ImageData,
  width: number,
  height: number,
  mode: "preview" | "upscale" = "preview",
): ImageData {
  if (imageData.width === width && imageData.height === height) {
    return cloneImageData(imageData);
  }

  if (typeof OffscreenCanvas !== "undefined") {
    const sourceCanvas = new OffscreenCanvas(imageData.width, imageData.height);
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) {
      throw new Error("미리보기 축소에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    sourceContext.putImageData(imageData, 0, 0);

    const outputCanvas = new OffscreenCanvas(width, height);
    const outputContext = outputCanvas.getContext("2d", { willReadFrequently: true });
    if (!outputContext) {
      throw new Error("미리보기 축소에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    configureResizeContext(outputContext, mode);
    outputContext.drawImage(sourceCanvas, 0, 0, width, height);
    return outputContext.getImageData(0, 0, width, height);
  }

  if (typeof document !== "undefined") {
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = imageData.width;
    sourceCanvas.height = imageData.height;
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext) {
      throw new Error("미리보기 축소에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    sourceContext.putImageData(imageData, 0, 0);

    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = width;
    outputCanvas.height = height;
    const outputContext = outputCanvas.getContext("2d", { willReadFrequently: true });
    if (!outputContext) {
      throw new Error("미리보기 축소에 필요한 Canvas 2D를 사용할 수 없습니다.");
    }
    configureResizeContext(outputContext, mode);
    outputContext.drawImage(sourceCanvas, 0, 0, width, height);
    return outputContext.getImageData(0, 0, width, height);
  }

  throw new Error("미리보기 축소에 필요한 Canvas 2D를 사용할 수 없습니다.");
}

function cloneImageData(imageData: ImageData): ImageData {
  return new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height);
}

function configureResizeContext(
  context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
  mode: "preview" | "upscale",
) {
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = mode === "upscale" ? "high" : "medium";
}

function clampIndex(value: number, limit: number): number {
  return Math.min(limit - 1, Math.max(0, value));
}

function clampChannel(value: number): number {
  return Math.min(255, Math.max(0, value));
}

function getLuminance(input: Float32Array, index: number): number {
  return input[index] * LUMA_RED
    + input[index + 1] * LUMA_GREEN
    + input[index + 2] * LUMA_BLUE;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) {
    return value >= edge1 ? 1 : 0;
  }

  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
