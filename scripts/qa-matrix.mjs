import { createHash } from "node:crypto";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import process from "node:process";
import { chromium, devices, firefox } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const artifactsDir = path.join(root, "artifacts", "generated", "qa-matrix");
const previewPort = 4574;
const previewUrl = `http://127.0.0.1:${previewPort}`;
const shellCommand = process.env.ComSpec || "cmd.exe";
const viteCliPath = path.join(root, "node_modules", "vite", "bin", "vite.js");

const targets = [
  {
    id: "desktop-chromium",
    browserType: chromium,
    contextOptions: { viewport: { width: 1440, height: 1024 }, acceptDownloads: true },
  },
  {
    id: "desktop-firefox",
    browserType: firefox,
    contextOptions: { viewport: { width: 1440, height: 1024 }, acceptDownloads: true },
  },
];

const fixtureNames = {
  text: "text-heavy-12mp.jpg",
  haze: "haze-heavy-12mp.jpg",
  noisy: "noisy-low-light-12mp.jpg",
  oversize: "force-downscale-28mp.jpg",
};
// Calibrated from the existing small fixtures at 100% strength after highlight protection.
// The measured maxima were 1.326 luma drift and 0.00349 text halo ratio.
const qualityGuardThresholds = {
  meanLuminanceDrift: 2,
  hazeMeanLuminanceDrift: 0.5,
  clippingRatioIncrease: 0.005,
  textHaloPixelRatio: 0.01,
  presetComparisonTolerance: 0.02,
};

await rm(artifactsDir, { recursive: true, force: true });
await mkdir(artifactsDir, { recursive: true });
const startedAt = Date.now();
const server = startPreviewServer();
const report = {
  status: "running",
  url: previewUrl,
  generatedAt: new Date().toISOString(),
  targets: [],
};

try {
  await waitForPreview(server, previewUrl);

  for (const target of targets) {
    report.targets.push(await runTarget(target));
  }

  report.responsive = await runResponsiveVisual();
  report.accessibility = await runAccessibilityChecks();
  report.featureWorkflow = await runFeatureWorkflowChecks();
  report.darkMode = await runDarkModeVisual();
  report.mobileSupport = await runMobileSupportVisual();
  report.durationMs = Date.now() - startedAt;
  report.status = allChecksPassed(report) ? "passed" : "failed";

  const outPath = path.join(artifactsDir, "qa-matrix.json");
  await writeFile(outPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    report: toRepoPath(outPath),
    status: report.status,
    targets: report.targets.map((target) => ({ id: target.id, status: target.status })),
  }, null, 2));

  if (report.status !== "passed") {
    process.exitCode = 1;
  }
} catch (error) {
  report.status = "failed";
  report.durationMs = Date.now() - startedAt;
  report.error = error instanceof Error ? error.message : String(error);
  await writeFile(path.join(artifactsDir, "qa-matrix.json"), JSON.stringify(report, null, 2));
  throw error;
} finally {
  await stopPreviewServer(server);
}

function startPreviewServer() {
  return spawn(process.execPath, [viteCliPath, "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    shell: false,
  });
}

async function stopPreviewServer(server) {
  if (server.exitCode !== null) {
    return;
  }

  if (process.platform === 'win32' && server.pid) {
    const killer = spawn(shellCommand, ['/d', '/s', '/c', `taskkill /PID ${server.pid} /T /F`], {
      cwd: root,
      stdio: 'ignore',
      shell: false,
    });
    await new Promise((resolve) => killer.on('exit', resolve));
    return;
  }

  server.kill('SIGTERM');
  await new Promise((resolve) => server.on('exit', resolve));
}

async function waitForPreview(server, url) {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for preview server.")), 20000);
    const onData = (chunk) => {
      const text = chunk.toString();
      if (text.includes(url) || text.includes("Local:")) {
        clearTimeout(timeout);
        cleanup();
        resolve();
      }
    };
    const onExit = (code) => {
      clearTimeout(timeout);
      cleanup();
      reject(new Error(`Preview server exited early with code ${code}.`));
    };
    const cleanup = () => {
      server.stdout.off("data", onData);
      server.stderr.off("data", onData);
      server.off("exit", onExit);
    };
    server.stdout.on("data", onData);
    server.stderr.on("data", onData);
    server.on("exit", onExit);
  });
}

async function runTarget(target) {
  const browser = await target.browserType.launch({ headless: true });
  try {
    const targetDir = path.join(artifactsDir, target.id);
    await mkdir(targetDir, { recursive: true });
    const context = await browser.newContext(target.contextOptions);
    const page = await context.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle" });

    const timingSeries = [];
    const parity = [];
    const downloads = [];
    let readyScreenshotPath = null;

    const oversizePrompt = await triggerOversizePrompt(page, path.join(root, "fixtures", fixtureNames.oversize));
    const oversizeDownscaled = await finishOversizeDownscale(page);

    for (const fixture of [fixtureNames.text, fixtureNames.haze, fixtureNames.noisy]) {
      const fixturePath = path.join(root, "fixtures", fixture);
      const previewRuns = [];
      const exportRuns = { png: [], jpg: [] };

      for (let iteration = 1; iteration <= 3; iteration += 1) {
        await page.goto(previewUrl, { waitUntil: "networkidle" });
        const result = await uploadAndWait(page, fixturePath);
        previewRuns.push({ iteration, ...result });

        const pngParity = iteration === 1 ? await collectParityMetrics(page) : null;
        const pngDownload = await captureDownload(page, target.id, fixture, "PNG", iteration);
        exportRuns.png.push(pngDownload);
        downloads.push({ fixture, ...pngDownload });

        const jpgDownload = await captureDownload(page, target.id, fixture, "JPG", iteration);
        exportRuns.jpg.push(jpgDownload);
        downloads.push({ fixture, ...jpgDownload });
        const jpgParity = iteration === 1 ? await collectParityMetrics(page) : null;

        if (iteration === 1 && pngParity && jpgParity) {
          parity.push({ fixture, png: pngParity, jpg: jpgParity });
        }

        if (fixture === fixtureNames.text && iteration === 1) {
          const readyPath = path.join(targetDir, "ready.png");
          await page.screenshot({ path: readyPath, fullPage: true });
          readyScreenshotPath = await fileMetadata(readyPath);
        }
      }

      const previewValues = previewRuns
        .map((entry) => entry.processingMs)
        .filter((value) => Number.isFinite(value));
      const pngExportValues = exportRuns.png
        .map((entry) => entry.durationMs)
        .filter((value) => Number.isFinite(value));
      const jpgExportValues = exportRuns.jpg
        .map((entry) => entry.durationMs)
        .filter((value) => Number.isFinite(value));
      timingSeries.push({
        fixture,
        previewRuns,
        previewMedianMs: previewValues.length > 0 ? median(previewValues) : Number.NaN,
        exportRuns,
        exportMedianMs: {
          png: pngExportValues.length > 0 ? median(pngExportValues) : Number.NaN,
          jpg: jpgExportValues.length > 0 ? median(jpgExportValues) : Number.NaN,
        },
      });
    }

    const screenshotFile = path.join(targetDir, "final.png");
    await page.screenshot({ path: screenshotFile, fullPage: true });
    const screenshotPath = await fileMetadata(screenshotFile);

    const maxPreviewMedianMs = Math.max(...timingSeries.map((entry) => entry.previewMedianMs));
    const previewTimingPass = timingSeries.every((entry) => entry.previewMedianMs <= 10000);
    const exportTimingCaptured = timingSeries.every((entry) => (
      Number.isFinite(entry.exportMedianMs.png)
      && Number.isFinite(entry.exportMedianMs.jpg)
    ));
    const parityPass = parity.every((entry) => (
      entry.png.edgeDriftPercent <= 5
      && entry.png.meanChannelDelta <= 18
      && entry.jpg.edgeDriftPercent <= 5
      && entry.jpg.meanChannelDelta <= 18
    ));
    const qualityGuards = await runQualityGuardChecks(page);
    const qualityGuardPass = qualityGuards.status === "passed";
    const downloadFilenamePass = downloads.every((entry) => (
      entry.suggestedFilename.includes("-자연스럽게-보정본.")
    ));
    const status = previewTimingPass
      && exportTimingCaptured
      && parityPass
      && qualityGuardPass
      && downloads.every((entry) => entry.suggestedFilename.includes("_enhanced."))
      && oversizeDownscaled.phase === "ready"
      ? "passed"
      : "failed";

    return {
      id: target.id,
      status,
      timings: timingSeries,
      maxPreviewMedianMs,
      parity,
      qualityGuards,
      downloadFilenamePass: downloads.every((entry) => entry.suggestedFilename.includes("_enhanced.")),
      downloads,
      oversizePrompt,
      oversizeDownscaled,
      screenshotPath,
      readyScreenshotPath,
    };
  } finally {
    await browser.close();
  }
}

async function getUiState(page) {
  return page.evaluate(() => ({
    phaseText: document.querySelector('[data-phase]')?.textContent?.trim() ?? 'unknown',
    phaseValue: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? null,
    sourceName: window.__imageEnhancerDebug?.sourceName ?? null,
    exportFormat: window.__imageEnhancerDebug?.exportFormat ?? null,
    preset: window.__imageEnhancerDebug?.preset ?? null,
    detectedScene: window.__imageEnhancerDebug?.detectedScene ?? null,
    recommendedPreset: window.__imageEnhancerDebug?.recommendedPreset ?? null,
    cacheHitCount: window.__imageEnhancerDebug?.cacheHitCount ?? 0,
    previewObjectUrl: window.__imageEnhancerDebug?.previewObjectUrl ?? null,
    exportObjectUrl: window.__imageEnhancerDebug?.exportObjectUrl ?? null,
    status: document.querySelector('.live-status p')?.textContent?.trim() ?? '',
    renderMeta: document.querySelector('.render-meta')?.textContent?.trim() ?? '',
  }));
}

async function waitForReadyResult(page, expectedSourceName, previousPreviewUrl, timeout) {
  await page.waitForFunction(
    ({ sourceName, previewUrl }) => {
      const phase = document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? '';
      const renderMeta = document.querySelector('.render-meta')?.textContent?.trim() ?? '';
      const debug = window.__imageEnhancerDebug;
      return phase === 'ready'
        && debug?.sourceName === sourceName
        && Boolean(debug?.previewObjectUrl)
        && debug.previewObjectUrl !== previewUrl
        && /\d+\s*ms/.test(renderMeta);
    },
    { sourceName: expectedSourceName, previewUrl: previousPreviewUrl },
    { timeout },
  );
}

async function waitForExportResult(page, expectedFormat, previousExportUrl, timeout) {
  await page.waitForFunction(
    ({ format, exportUrl }) => {
      const phase = document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? '';
      const debug = window.__imageEnhancerDebug;
      return phase === 'ready'
        && debug?.exportFormat === format
        && Boolean(debug?.exportObjectUrl)
        && debug.exportObjectUrl !== exportUrl;
    },
    { format: expectedFormat, exportUrl: previousExportUrl },
    { timeout },
  );
}

async function uploadAndWait(page, fixturePath) {
  const previousState = await getUiState(page);
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  await waitForReadyResult(page, path.basename(fixturePath), previousState.previewObjectUrl, 45000);
  return page.evaluate(() => {
    const phase = document.querySelector('[data-phase]')?.getAttribute('data-phase')
      ?? document.querySelector('[data-phase]')?.textContent?.trim()
      ?? 'unknown';
    const status = document.querySelector('.live-status p')?.textContent?.trim() ?? '';
    const renderMeta = document.querySelector('.render-meta')?.textContent?.trim() ?? '';
    const match = renderMeta.match(/(\d+)\s*ms/);
    return {
      phase,
      status,
      renderMeta,
      processingMs: match ? Number(match[1]) : Number.NaN,
    };
  });
}

async function collectParityMetrics(page) {
  await page.waitForFunction(
    () => Boolean(window.__imageEnhancerDebug?.debugPreviewUrl && window.__imageEnhancerDebug?.exportObjectUrl),
    undefined,
    { timeout: 30000 },
  );

  return page.evaluate(async () => {
    const debug = window.__imageEnhancerDebug;
    if (!debug?.debugPreviewUrl || !debug?.exportObjectUrl) {
      throw new Error("Debug preview data is unavailable.");
    }

    const loadImage = async (url) => {
      const blob = await fetch(url).then((response) => response.blob());
      const bitmap = await createImageBitmap(blob);
      return { blob, bitmap };
    };

    const preview = await loadImage(debug.debugPreviewUrl);
    const exported = await loadImage(debug.exportObjectUrl);
    const width = preview.bitmap.width;
    const height = preview.bitmap.height;

    const cropInsetX = Math.max(1, Math.floor(width * 0.12));
    const cropInsetY = Math.max(1, Math.floor(height * 0.12));
    const cropStartX = cropInsetX;
    const cropStartY = cropInsetY;
    const cropEndX = Math.max(cropStartX + 2, width - cropInsetX);
    const cropEndY = Math.max(cropStartY + 2, height - cropInsetY);

    const makeCanvas = () => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };

    const previewCanvas = makeCanvas();
    const exportCanvas = makeCanvas();
    const previewCtx = previewCanvas.getContext('2d', { willReadFrequently: true });
    const exportCtx = exportCanvas.getContext('2d', { willReadFrequently: true });
    if (!previewCtx || !exportCtx) {
      throw new Error('Canvas 2D unavailable during parity collection.');
    }

    previewCtx.imageSmoothingEnabled = true;
    previewCtx.imageSmoothingQuality = 'medium';
    exportCtx.imageSmoothingEnabled = true;
    exportCtx.imageSmoothingQuality = 'medium';
    previewCtx.drawImage(preview.bitmap, 0, 0, width, height);
    exportCtx.drawImage(exported.bitmap, 0, 0, width, height);

    const previewData = previewCtx.getImageData(0, 0, width, height).data;
    const exportData = exportCtx.getImageData(0, 0, width, height).data;

    let channelDelta = 0;
    let samples = 0;
    for (let y = cropStartY; y < cropEndY; y += 1) {
      for (let x = cropStartX; x < cropEndX; x += 1) {
        const index = (y * width + x) * 4;
        channelDelta += Math.abs(previewData[index] - exportData[index]);
        channelDelta += Math.abs(previewData[index + 1] - exportData[index + 1]);
        channelDelta += Math.abs(previewData[index + 2] - exportData[index + 2]);
        samples += 3;
      }
    }

    const lumaAt = (data, x, y) => {
      const index = (y * width + x) * 4;
      return data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
    };

    const meanEdge = (data) => {
      let total = 0;
      let count = 0;
      for (let y = cropStartY; y < cropEndY; y += 1) {
        for (let x = cropStartX; x < cropEndX; x += 1) {
          const gx =
            -lumaAt(data, x - 1, y - 1) - 2 * lumaAt(data, x - 1, y) - lumaAt(data, x - 1, y + 1)
            + lumaAt(data, x + 1, y - 1) + 2 * lumaAt(data, x + 1, y) + lumaAt(data, x + 1, y + 1);
          const gy =
            -lumaAt(data, x - 1, y - 1) - 2 * lumaAt(data, x, y - 1) - lumaAt(data, x + 1, y - 1)
            + lumaAt(data, x - 1, y + 1) + 2 * lumaAt(data, x, y + 1) + lumaAt(data, x + 1, y + 1);
          total += Math.sqrt(gx * gx + gy * gy);
          count += 1;
        }
      }
      return total / Math.max(count, 1);
    };

    const previewEdge = meanEdge(previewData);
    const exportEdge = meanEdge(exportData);
    const edgeDriftPercent = Math.abs(previewEdge - exportEdge) / Math.max(previewEdge, 1) * 100;

    preview.bitmap.close();
    exported.bitmap.close();

    return {
      crop: {
        x: cropStartX,
        y: cropStartY,
        width: cropEndX - cropStartX,
        height: cropEndY - cropStartY,
      },
      meanChannelDelta: Number((channelDelta / samples).toFixed(2)),
      edgeDriftPercent: Number(edgeDriftPercent.toFixed(2)),
    };
  });
}

async function captureDownload(page, targetId, fixture, formatLabel, iteration) {
  const targetFormat = formatLabel === 'JPG' ? 'image/jpeg' : 'image/png';
  const previousState = await getUiState(page);

  await page.locator(`input[name="export-format"][value="${targetFormat}"]`).check();

  if (previousState.exportFormat !== targetFormat) {
    await waitForExportResult(page, targetFormat, previousState.exportObjectUrl, 45000);
  } else {
    await waitForPhase(page, 'ready', 30000);
  }

  const startedAt = Date.now();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-action="export-image"]').click(),
  ]);
  const suggestedFilename = download.suggestedFilename();
  const extension = path.extname(suggestedFilename) || (formatLabel === 'JPG' ? '.jpg' : '.png');
  const fixtureStem = path.parse(fixture).name;
  const exportDir = path.join(artifactsDir, targetId, "exports", fixtureStem);
  await mkdir(exportDir, { recursive: true });
  const savedPath = path.join(exportDir, `${formatLabel.toLowerCase()}-run${iteration}${extension}`);
  await download.saveAs(savedPath);

  return {
    format: formatLabel,
    iteration,
    durationMs: Date.now() - startedAt,
    suggestedFilename,
    savedFile: await fileMetadata(savedPath),
  };
}

async function runQualityGuardChecks(page) {
  const fixtures = {
    text: "text-heavy.png",
    haze: "haze-heavy.png",
    noisy: "noisy-low-light.png",
  };
  const expectedScenes = {
    text: "document",
    haze: "haze",
    noisy: "low-light",
  };
  const metrics = {};

  for (const [kind, fixture] of Object.entries(fixtures)) {
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    await uploadAndWait(page, path.join(root, "fixtures", fixture));
    const defaultState = await getUiState(page);

    await page.locator("#strength").fill("1");
    await waitForReadyResult(page, fixture, defaultState.previewObjectUrl, 45000);
    const natural = await collectQualityMetrics(page);
    const previousState = await getUiState(page);

    await page.locator('input[name="enhancement-preset"][value="crisp"]').check();
    await waitForReadyResult(page, fixture, previousState.previewObjectUrl, 45000);
    const crisp = await collectQualityMetrics(page);
    const crispState = await getUiState(page);

    await page.locator('input[name="enhancement-preset"][value="natural"]').check();
    await waitForReadyResult(page, fixture, crispState.previewObjectUrl, 45000);
    const restoredState = await getUiState(page);
    metrics[kind] = {
      fixture,
      expectedScene: expectedScenes[kind],
      natural,
      crisp,
      presetCacheHit: restoredState.cacheHitCount > crispState.cacheHitCount,
    };
  }

  const variants = Object.values(metrics).flatMap((entry) => [entry.natural, entry.crisp]);
  const commonChecks = {
    dimensionsPreserved: variants.every((entry) => (
      entry.source.width === entry.output.width
      && entry.source.height === entry.output.height
    )),
    alphaPreserved: variants.every((entry) => entry.output.alphaMismatchPixels === 0),
    channelsValid: variants.every((entry) => entry.output.invalidChannelValues === 0),
    scenesDetected: Object.values(metrics).every((entry) => (
      entry.natural.detectedScene === entry.expectedScene
      && entry.crisp.detectedScene === entry.expectedScene
    )),
    presetCacheUsed: Object.values(metrics).every((entry) => entry.presetCacheHit),
    luminanceStable: variants.every((entry) => (
      entry.output.meanLuminanceDrift <= qualityGuardThresholds.meanLuminanceDrift
    )),
    blackClippingStable: variants.every((entry) => (
      entry.output.blackPixelRatio - entry.source.blackPixelRatio
      <= qualityGuardThresholds.clippingRatioIncrease
    )),
    whiteClippingStable: variants.every((entry) => (
      entry.output.whitePixelRatio - entry.source.whitePixelRatio
      <= qualityGuardThresholds.clippingRatioIncrease
    )),
  };
  const presetChecks = {
    naturalTextEdgesBelowCrisp:
      metrics.text.natural.output.edgeEnergy <= metrics.text.crisp.output.edgeEnergy * 1.005,
    naturalLowLightBelowCrisp:
      metrics.noisy.natural.output.shadowHighFrequency
      <= metrics.noisy.crisp.output.shadowHighFrequency
        * (1 + qualityGuardThresholds.presetComparisonTolerance),
    lowLightDoesNotRegress:
      metrics.noisy.natural.output.shadowHighFrequency
      <= metrics.noisy.natural.source.shadowHighFrequency
        * (1 + qualityGuardThresholds.presetComparisonTolerance),
    textHaloGuard:
      metrics.text.natural.output.haloPixelRatio <= qualityGuardThresholds.textHaloPixelRatio
      && metrics.text.crisp.output.haloPixelRatio <= qualityGuardThresholds.textHaloPixelRatio,
    hazeBrightnessGuard:
      metrics.haze.natural.output.meanLuminanceDrift
        <= qualityGuardThresholds.hazeMeanLuminanceDrift
      && metrics.haze.crisp.output.meanLuminanceDrift
        <= qualityGuardThresholds.hazeMeanLuminanceDrift,
  };
  const passed = Object.values(commonChecks).every(Boolean)
    && Object.values(presetChecks).every(Boolean);

  return {
    status: passed ? "passed" : "failed",
    strength: 1,
    thresholds: qualityGuardThresholds,
    checks: {
      ...commonChecks,
      ...presetChecks,
    },
    metrics,
  };
}

async function collectQualityMetrics(page) {
  return page.evaluate(async () => {
    const debug = window.__imageEnhancerDebug;
    const sourceUrl = document.querySelector(".base-image")?.src;
    if (!debug?.debugPreviewUrl || !sourceUrl) {
      throw new Error("Quality guard image data is unavailable.");
    }

    const loadBitmap = async (url) => {
      const blob = await fetch(url).then((response) => response.blob());
      return createImageBitmap(blob);
    };
    const [sourceBitmap, outputBitmap] = await Promise.all([
      loadBitmap(sourceUrl),
      loadBitmap(debug.debugPreviewUrl),
    ]);
    const width = outputBitmap.width;
    const height = outputBitmap.height;
    const makeCanvas = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };
    const sourceCanvas = makeCanvas();
    const outputCanvas = makeCanvas();
    const sourceContext = sourceCanvas.getContext("2d", { willReadFrequently: true });
    const outputContext = outputCanvas.getContext("2d", { willReadFrequently: true });
    if (!sourceContext || !outputContext) {
      throw new Error("Canvas 2D unavailable during quality guard collection.");
    }
    sourceContext.drawImage(sourceBitmap, 0, 0, width, height);
    outputContext.drawImage(outputBitmap, 0, 0, width, height);
    const sourceData = sourceContext.getImageData(0, 0, width, height).data;
    const outputData = outputContext.getImageData(0, 0, width, height).data;
    const pixelCount = width * height;
    const lumaAt = (data, x, y) => {
      const index = (y * width + x) * 4;
      return data[index] * 0.2126 + data[index + 1] * 0.7152 + data[index + 2] * 0.0722;
    };
    const summarize = (data, compareAlpha) => {
      let luminanceTotal = 0;
      let blackPixels = 0;
      let whitePixels = 0;
      let alphaMismatchPixels = 0;
      let invalidChannelValues = 0;
      let edgeTotal = 0;
      let edgeSamples = 0;
      let shadowFrequencyTotal = 0;
      let shadowFrequencySamples = 0;
      let haloPixels = 0;
      let edgePixels = 0;

      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const index = (y * width + x) * 4;
          const luminance = lumaAt(data, x, y);
          luminanceTotal += luminance;
          if (luminance <= 1) blackPixels += 1;
          if (luminance >= 254) whitePixels += 1;
          if (compareAlpha && data[index + 3] !== sourceData[index + 3]) {
            alphaMismatchPixels += 1;
          }
          for (let channel = 0; channel < 4; channel += 1) {
            const value = data[index + channel];
            if (!Number.isFinite(value) || value < 0 || value > 255) {
              invalidChannelValues += 1;
            }
          }
          if (x + 1 < width) {
            const rightLuminance = lumaAt(data, x + 1, y);
            const delta = Math.abs(luminance - rightLuminance);
            edgeTotal += delta;
            edgeSamples += 1;
            if (lumaAt(sourceData, x, y) < 80 && lumaAt(sourceData, x + 1, y) < 80) {
              shadowFrequencyTotal += delta;
              shadowFrequencySamples += 1;
            }
          }
          if (y + 1 < height) {
            edgeTotal += Math.abs(luminance - lumaAt(data, x, y + 1));
            edgeSamples += 1;
          }
          if (compareAlpha && x > 0 && y > 0 && x + 1 < width && y + 1 < height) {
            let sourceMin = 255;
            let sourceMax = 0;
            for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
              for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
                const sample = lumaAt(sourceData, x + offsetX, y + offsetY);
                sourceMin = Math.min(sourceMin, sample);
                sourceMax = Math.max(sourceMax, sample);
              }
            }
            if (sourceMax - sourceMin >= 24) {
              edgePixels += 1;
              if (luminance > sourceMax + 3 || luminance < sourceMin - 3) {
                haloPixels += 1;
              }
            }
          }
        }
      }

      return {
        width,
        height,
        meanLuminance: Number((luminanceTotal / pixelCount).toFixed(3)),
        blackPixelRatio: Number((blackPixels / pixelCount).toFixed(6)),
        whitePixelRatio: Number((whitePixels / pixelCount).toFixed(6)),
        alphaMismatchPixels,
        invalidChannelValues,
        edgeEnergy: Number((edgeTotal / Math.max(edgeSamples, 1)).toFixed(3)),
        shadowHighFrequency: Number((
          shadowFrequencyTotal / Math.max(shadowFrequencySamples, 1)
        ).toFixed(3)),
        haloPixelRatio: Number((haloPixels / Math.max(edgePixels, 1)).toFixed(6)),
      };
    };
    const source = summarize(sourceData, false);
    const output = summarize(outputData, true);
    output.meanLuminanceDrift = Number(
      Math.abs(output.meanLuminance - source.meanLuminance).toFixed(3),
    );

    sourceBitmap.close();
    outputBitmap.close();
    return {
      source,
      output,
      detectedScene: debug.detectedScene ?? null,
      recommendedPreset: debug.recommendedPreset ?? null,
      sceneMetrics: debug.sceneMetrics ?? null,
    };
  });
}

async function triggerOversizePrompt(page, fixturePath) {
  await page.locator('input[type="file"]').setInputFiles(fixturePath);
  try {
    await waitForPhase(page, 'awaiting-oversize-decision', 10000);
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      phase: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? 'unknown',
      error: document.querySelector('.error-panel')?.textContent?.trim() ?? '',
      prompt: document.querySelector('.prompt-panel')?.textContent?.trim() ?? '',
      sourceName: window.__imageEnhancerDebug?.sourceName ?? null,
    }));
    throw new Error(`Oversize prompt did not appear: ${JSON.stringify(diagnostic)}`, { cause: error });
  }
  return page.evaluate(() => ({
    phase: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? 'unknown',
    message: document.querySelector('.prompt-panel p')?.textContent?.trim() ?? '',
    keepOriginalDisabled: document.querySelector('.prompt-panel .button-primary')?.hasAttribute('disabled') ?? true,
  }));
}

async function finishOversizeDownscale(page) {
  await page.locator('[data-action="downscale"]').click();
  await waitForPhase(page, 'ready', 45000);
  return page.evaluate(() => ({
    phase: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? 'unknown',
    status: document.querySelector('.live-status p')?.textContent?.trim() ?? '',
    renderMeta: document.querySelector('.render-meta')?.textContent?.trim() ?? '',
  }));
}

async function waitForPhase(page, expected, timeout) {
  await page.waitForFunction(
    (phase) => {
      const badge = document.querySelector('[data-phase]');
      const raw = badge?.getAttribute('data-phase') ?? badge?.textContent ?? '';
      return raw.trim().toLowerCase() === phase;
    },
    expected.toLowerCase(),
    { timeout },
  );
}

async function runResponsiveVisual() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    await uploadAndWait(page, path.join(root, "fixtures", fixtureNames.text));

    const compareControl = page.locator('#compare-position');
    await compareControl.focus();
    await compareControl.press('ArrowRight');

    const screenshotFile = path.join(artifactsDir, 'visuals', 'responsive-390-ready.png');
    await mkdir(path.dirname(screenshotFile), { recursive: true });
    await page.screenshot({ path: screenshotFile, fullPage: true });
    const screenshotPath = await fileMetadata(screenshotFile);

    return await page.evaluate((savedPath) => ({
      status: document.documentElement.scrollWidth <= window.innerWidth ? 'passed' : 'failed',
      viewportWidth: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      comparePosition: document.querySelector('#compare-position')?.value ?? null,
      phase: document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? 'unknown',
      screenshotPath: savedPath,
    }), screenshotPath);
  } finally {
    await browser.close();
  }
}

async function runAccessibilityChecks() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const page = await context.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle" });

    await page.keyboard.press('Tab');
    const skipLink = await page.evaluate(() => {
      const active = document.activeElement;
      const rect = active?.getBoundingClientRect();
      return {
        isActive: active?.classList.contains('skip-link') ?? false,
        isVisible: Boolean(rect && rect.width > 1 && rect.height > 1),
      };
    });

    await page.keyboard.press('Tab');
    const primaryAction = await page.evaluate(() => ({
      tagName: document.activeElement?.tagName ?? null,
      label: document.activeElement?.textContent?.trim() ?? null,
    }));

    const headings = await page.evaluate(() => {
      const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')]
        .map((heading) => Number(heading.tagName.slice(1)));
      return {
        levels,
        hasSingleH1: levels.filter((level) => level === 1).length === 1,
        hasNoLevelJump: levels.every((level, index) => index === 0 || level <= levels[index - 1] + 1),
      };
    });

    const previousState = await getUiState(page);
    await page.locator('input[type="file"]').setInputFiles(path.join(root, "fixtures", fixtureNames.text));
    await waitForPhase(page, 'processing', 10000);
    const processingLock = await page.evaluate(() => ({
      exportDisabled: document.querySelector('[data-action="export-image"]')?.hasAttribute('disabled') ?? false,
      radiosDisabled: [...document.querySelectorAll('input[type="radio"]')]
        .every((input) => input instanceof HTMLInputElement && input.disabled),
      compareBusy: document.querySelector('.compare-frame')?.getAttribute('aria-busy') === 'true',
    }));
    await waitForReadyResult(page, fixtureNames.text, previousState.previewObjectUrl, 45000);

    const compareControl = page.locator('#compare-position');
    await compareControl.focus();
    const focusIndicator = await compareControl.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outlineStyle: style.outlineStyle,
        outlineWidth: style.outlineWidth,
        outlineColor: style.outlineColor,
      };
    });

    await page.goto(previewUrl, { waitUntil: "networkidle" });
    await page.locator('input[type="file"]').setInputFiles(path.join(root, "fixtures", fixtureNames.oversize));
    await waitForPhase(page, 'awaiting-oversize-decision', 10000);
    const promptFocus = await page.evaluate(() => ({
      activeId: document.activeElement?.id ?? null,
      role: document.querySelector('.prompt-panel')?.getAttribute('role') ?? null,
    }));

    const status = skipLink.isActive
      && skipLink.isVisible
      && primaryAction.tagName === 'BUTTON'
      && headings.hasSingleH1
      && headings.hasNoLevelJump
      && processingLock.exportDisabled
      && processingLock.radiosDisabled
      && processingLock.compareBusy
      && focusIndicator.outlineStyle !== 'none'
      && Number.parseFloat(focusIndicator.outlineWidth) >= 3
      && promptFocus.activeId === 'oversize-title'
      && promptFocus.role === 'alert'
      ? 'passed'
      : 'failed';

    return {
      status,
      skipLink,
      primaryAction,
      headings,
      processingLock,
      focusIndicator,
      promptFocus,
    };
  } finally {
    await browser.close();
  }
}

async function runDarkModeVisual() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 1024 },
      colorScheme: 'dark',
    });
    const page = await context.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    const screenshotFile = path.join(artifactsDir, 'visuals', 'desktop-dark-idle.png');
    await mkdir(path.dirname(screenshotFile), { recursive: true });
    await page.screenshot({ path: screenshotFile, fullPage: true });
    const screenshotPath = await fileMetadata(screenshotFile);

    return await page.evaluate((savedPath) => {
      const rootStyle = getComputedStyle(document.documentElement);
      const panelStyle = getComputedStyle(document.querySelector('.panel'));
      const responsive = document.documentElement.scrollWidth <= window.innerWidth;
      return {
        status: rootStyle.colorScheme.includes('dark') && responsive ? 'passed' : 'failed',
        colorScheme: rootStyle.colorScheme,
        pageBackground: rootStyle.backgroundColor,
        surfaceBackground: panelStyle.backgroundColor,
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        screenshotPath: savedPath,
      };
    }, screenshotPath);
  } finally {
    await browser.close();
  }
}

async function runMobileSupportVisual() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ ...devices['Pixel 7'] });
    const page = await context.newPage();
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    const screenshotFile = path.join(artifactsDir, 'visuals', 'mobile-chromium-blocked.png');
    await mkdir(path.dirname(screenshotFile), { recursive: true });
    await page.screenshot({ path: screenshotFile, fullPage: true });
    const screenshotPath = await fileMetadata(screenshotFile);

    return await page.evaluate((savedPath) => {
      const phase = document.querySelector('[data-phase]')?.getAttribute('data-phase') ?? null;
      const bucket = document.querySelector('.capability-pill strong')?.textContent?.trim() ?? null;
      const responsive = document.documentElement.scrollWidth <= window.innerWidth;
      return {
        status: phase === 'compatibility-blocked' && responsive ? 'passed' : 'failed',
        phase,
        bucket,
        viewportWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        screenshotPath: savedPath,
      };
    }, screenshotPath);
  } finally {
    await browser.close();
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

async function runFeatureWorkflowChecks() {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1024 } });
    const page = await context.newPage();
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    await page.goto(previewUrl, { waitUntil: "networkidle" });

    await page.locator('input[type="file"]').setInputFiles(
      path.join(root, "fixtures", fixtureNames.text),
    );
    const cancelButton = page.locator('[data-action="cancel-processing"]');
    await cancelButton.waitFor({ state: "visible", timeout: 10000 });
    const progressSemantics = await page.evaluate(() => ({
      hasProgress: Boolean(document.querySelector("progress")),
      live: document.querySelector(".processing-progress")?.getAttribute("aria-live") ?? null,
      stage: document.querySelector(".processing-progress")?.getAttribute("data-progress-stage") ?? null,
    }));
    await cancelButton.click();
    await page.waitForFunction(
      () => {
        const phase = document.querySelector("[data-phase]")?.getAttribute("data-phase");
        return phase === "idle" || phase === "ready";
      },
      undefined,
      { timeout: 15000 },
    );
    const cancelled = await page.evaluate(() => ({
      phase: document.querySelector("[data-phase]")?.getAttribute("data-phase") ?? null,
      hasError: Boolean(document.querySelector(".error-panel")),
      sourceName: window.__imageEnhancerDebug?.sourceName ?? null,
    }));

    const beforeRetry = await getUiState(page);
    await page.locator('input[type="file"]').setInputFiles(
      path.join(root, "fixtures", "text-heavy.png"),
    );
    await waitForReadyResult(page, "text-heavy.png", beforeRetry.previewObjectUrl, 45000);
    const recommendation = await page.evaluate(() => ({
      preset: window.__imageEnhancerDebug?.autoRecommendedPreset ?? null,
      confidence: window.__imageEnhancerDebug?.recommendationConfidence ?? null,
      hasCard: Boolean(document.querySelector(".recommendation-card")),
    }));

    const applyButton = page.locator('[data-action="apply-recommendation"]');
    await applyButton.click();
    await page.waitForFunction(
      () => document.querySelector('input[name="enhancement-mode"][value="document"]')?.checked === true,
      undefined,
      { timeout: 5000 },
    );
    const beforeDocument = await getUiState(page);
    await page.getByLabel("출력 색상").selectOption("black-and-white");
    await page.getByLabel(/OCR 전처리 강화/).check();
    await waitForReadyResult(page, "text-heavy.png", beforeDocument.previewObjectUrl, 45000);
    const documentMode = await page.evaluate(() => ({
      mode: window.__imageEnhancerDebug?.enhancementPreset ?? null,
      colorMode: document.querySelectorAll(".document-controls select")[1]?.value ?? null,
      ocrEnabled: document.querySelector(".document-controls input[type=checkbox]")?.checked ?? false,
    }));

    const beforeFace = await getUiState(page);
    await page.locator('.mode-options label:has(input[value="face-protection"])').click();
    await waitForReadyResult(page, "text-heavy.png", beforeFace.previewObjectUrl, 45000);
    await page.locator(".feature-controls .checkbox-control").click();
    await page.getByRole("dialog").waitFor({ state: "visible", timeout: 5000 });
    const privacy = await page.evaluate(() => ({
      modal: Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
      text: document.querySelector(".privacy-dialog")?.textContent?.includes("서버로 전송되지") ?? false,
    }));
    await page.getByRole("button", { name: "취소" }).click();

    const externalRequests = requests.filter((url) => (
      /^https?:/i.test(url) && new URL(url).origin !== new URL(previewUrl).origin
    ));
    const passed = progressSemantics.hasProgress
      && progressSemantics.live === "polite"
      && !cancelled.hasError
      && cancelled.sourceName === fixtureNames.text
      && recommendation.preset === "document"
      && recommendation.hasCard
      && documentMode.mode === "document"
      && documentMode.ocrEnabled
      && privacy.modal
      && privacy.text
      && externalRequests.length === 0;

    return {
      status: passed ? "passed" : "failed",
      progressSemantics,
      cancelled,
      recommendation,
      documentMode,
      privacy,
      externalRequests,
    };
  } finally {
    await browser.close();
  }
}

function allChecksPassed(currentReport) {
  return currentReport.targets.length === targets.length
    && currentReport.targets.every((target) => target.status === "passed")
    && currentReport.responsive?.status === "passed"
    && currentReport.accessibility?.status === "passed"
    && currentReport.featureWorkflow?.status === "passed"
    && currentReport.darkMode?.status === "passed"
    && currentReport.mobileSupport?.status === "passed";
}

function toRepoPath(filePath) {
  return path.relative(root, filePath).split(path.sep).join("/");
}

async function fileMetadata(filePath) {
  const [contents, details] = await Promise.all([readFile(filePath), stat(filePath)]);
  return {
    path: toRepoPath(filePath),
    bytes: details.size,
    sha256: createHash("sha256").update(contents).digest("hex"),
  };
}
