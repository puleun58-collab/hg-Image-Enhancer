import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import process from "node:process";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const artifactsDir = path.join(root, "artifacts", "generated", "qa-presets");
const previewPort = 4576;
const previewUrl = `http://127.0.0.1:${previewPort}`;
const viteCliPath = path.join(root, "node_modules", "vite", "bin", "vite.js");
const fixtures = [
  { file: "text-heavy.png", expected: "document", license: "repository synthetic fixture" },
  {
    file: "synthetic-portrait.png",
    expected: "portrait",
    license: "runtime-generated repository synthetic fixture",
    generated: "portrait",
  },
  {
    file: "synthetic-landscape.png",
    expected: "landscape",
    license: "runtime-generated repository synthetic fixture",
    generated: "landscape",
  },
  { file: "noisy-low-light.png", expected: "low-light", license: "repository synthetic fixture" },
  {
    file: "synthetic-chroma-noise.png",
    expected: "denoise",
    license: "runtime-generated repository synthetic fixture",
    generated: "denoise",
  },
  {
    file: "synthetic-old-photo.png",
    expected: "old-photo",
    license: "runtime-generated repository synthetic fixture",
    generated: "old-photo",
  },
  { file: "haze-heavy.png", expected: "general", license: "repository synthetic fixture" },
];

await rm(artifactsDir, { recursive: true, force: true });
await mkdir(artifactsDir, { recursive: true });
const server = spawn(
  process.execPath,
  [viteCliPath, "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"], shell: false },
);

try {
  await waitForPreview(server);
  const browser = await chromium.launch({ headless: true });
  const results = [];
  const externalRequests = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const generatedFixtures = await createGeneratedFixtures(context, fixtures);
    const page = await context.newPage();
    page.on("request", (request) => {
      const url = request.url();
      if (/^https?:/i.test(url) && new URL(url).origin !== new URL(previewUrl).origin) {
        externalRequests.push(url);
      }
    });
    await page.goto(previewUrl, { waitUntil: "networkidle" });
    for (const fixture of fixtures) {
      const previousUrl = await page.evaluate(
        () => window.__imageEnhancerDebug?.previewObjectUrl ?? null,
      );
      const generatedBuffer = fixture.generated
        ? generatedFixtures.get(fixture.generated)
        : null;
      await page.locator('input[type="file"]').setInputFiles(generatedBuffer
        ? {
            name: fixture.file,
            mimeType: "image/png",
            buffer: generatedBuffer,
          }
        : path.join(root, "fixtures", fixture.file));
      await page.waitForFunction(
        ({ file, previous }) => {
          const debug = window.__imageEnhancerDebug;
          return document.querySelector("[data-phase]")?.getAttribute("data-phase") === "ready"
            && debug?.sourceName === file
            && Boolean(debug.previewObjectUrl)
            && debug.previewObjectUrl !== previous;
        },
        { file: fixture.file, previous: previousUrl },
        { timeout: 45000 },
      );
      const result = await page.evaluate(() => {
        const debug = window.__imageEnhancerDebug;
        return {
          recommendedPreset: debug?.autoRecommendedPreset ?? null,
          confidence: debug?.recommendationConfidence ?? 0,
          reasons: [...document.querySelectorAll(".recommendation-card li")]
            .map((element) => element.textContent?.trim())
            .filter(Boolean),
          scores: Object.fromEntries(
            (debug?.presetScores ?? []).map((score) => [score.preset, score.score]),
          ),
          analysisTimeMs: debug?.analysisTimeMs ?? 0,
          faceDetectionUsed: debug?.faceBackend === "local-skin-cluster"
            || debug?.faceBackend === "native-face-detector",
          diagnosticFeatures: debug?.analysisFeatures
            ? {
                detectedFaceCount: debug.analysisFeatures.detectedFaceCount,
                detectedFaceAreaRatio: debug.analysisFeatures.detectedFaceAreaRatio,
                landscapeLikelihood: debug.analysisFeatures.landscapeLikelihood,
                noiseEstimate: debug.analysisFeatures.noiseEstimate,
                chromaNoiseEstimate: debug.analysisFeatures.chromaNoiseEstimate,
                oldPhotoLikelihood: debug.analysisFeatures.oldPhotoLikelihood,
                textLikelihood: debug.analysisFeatures.textLikelihood,
              }
            : null,
        };
      });
      results.push({
        fixture: fixture.file,
        expectedPreset: fixture.expected,
        license: fixture.license,
        ...result,
        matchesExpected: result.recommendedPreset === fixture.expected,
        hasValidDetails: result.reasons.length > 0
          && Object.values(result.scores).every(Number.isFinite),
      });
    }
  } finally {
    await browser.close();
  }

  const labels = [...new Set(fixtures.flatMap((fixture) => [
    fixture.expected,
    ...results.map((result) => result.recommendedPreset),
  ]).filter(Boolean))];
  const confusionMatrix = Object.fromEntries(labels.map((expected) => [
    expected,
    Object.fromEntries(labels.map((predicted) => [
      predicted,
      results.filter(
        (result) => result.expectedPreset === expected
          && result.recommendedPreset === predicted,
      ).length,
    ])),
  ]));
  const perPreset = Object.fromEntries(labels.map((preset) => {
    const truePositive = results.filter(
      (result) => result.expectedPreset === preset && result.recommendedPreset === preset,
    ).length;
    const predicted = results.filter((result) => result.recommendedPreset === preset).length;
    const expected = results.filter((result) => result.expectedPreset === preset).length;
    return [preset, {
      precision: predicted ? truePositive / predicted : 0,
      recall: expected ? truePositive / expected : 0,
    }];
  }));
  const analysisTimes = results.map((result) => result.analysisTimeMs);
  const report = {
    status: results.every((result) => result.matchesExpected && result.hasValidDetails)
      && externalRequests.length === 0
      ? "passed"
      : "failed",
    generatedAt: new Date().toISOString(),
    analyzerVersion: "browser-statistics-v2",
    fixtureLicensePolicy: "All fixtures in this report are repository-owned synthetic QA assets.",
    results,
    metrics: {
      accuracy: results.filter((result) => result.matchesExpected).length / results.length,
      perPreset,
      lowConfidenceRatio: results.filter((result) => result.confidence < 0.55).length / results.length,
      averageAnalysisTimeMs: analysisTimes.reduce((sum, value) => sum + value, 0) / analysisTimes.length,
      maximumAnalysisTimeMs: Math.max(...analysisTimes),
      oldPhotoFalsePositiveRate: results.filter(
        (result) => result.expectedPreset !== "old-photo"
          && result.recommendedPreset === "old-photo",
      ).length / results.length,
    },
    confusionMatrix,
    externalRequests,
  };
  const reportPath = path.join(artifactsDir, "qa-presets.json");
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    report: path.relative(root, reportPath).split(path.sep).join("/"),
    status: report.status,
    metrics: report.metrics,
  }, null, 2));
  if (report.status !== "passed") process.exitCode = 1;
} finally {
  await stopPreviewServer(server);
}

async function createGeneratedFixtures(context, fixtureDefinitions) {
  const generated = fixtureDefinitions.filter((fixture) => fixture.generated);
  const buffers = new Map();
  if (generated.length === 0) return buffers;
  const page = await context.newPage();
  try {
    for (const fixture of generated) {
      await page.setContent('<canvas id="fixture"></canvas>');
      await page.evaluate((kind) => {
        const canvas = document.querySelector("#fixture");
        if (!(canvas instanceof HTMLCanvasElement)) throw new Error("Fixture canvas unavailable.");
        const portrait = kind === "portrait";
        canvas.width = portrait ? 384 : kind === "landscape" ? 720 : 512;
        canvas.height = portrait ? 512 : 320;
        const context2d = canvas.getContext("2d");
        if (!context2d) throw new Error("Fixture 2D context unavailable.");
        const { width, height } = canvas;
        let seed = 0x1a2b3c4d;
        const random = () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 0x100000000;
        };

        if (kind === "portrait") {
          const background = context2d.createLinearGradient(0, 0, width, height);
          background.addColorStop(0, "#36577c");
          background.addColorStop(1, "#17304e");
          context2d.fillStyle = background;
          context2d.fillRect(0, 0, width, height);
          context2d.fillStyle = "#aeb8c4";
          context2d.beginPath();
          context2d.ellipse(192, 480, 154, 130, 0, 0, Math.PI * 2);
          context2d.fill();
          context2d.fillStyle = "#b97954";
          context2d.beginPath();
          context2d.ellipse(192, 236, 102, 136, 0, 0, Math.PI * 2);
          context2d.fill();
          context2d.fillStyle = "#34251f";
          context2d.beginPath();
          context2d.arc(192, 170, 105, Math.PI, Math.PI * 2);
          context2d.lineTo(292, 197);
          context2d.quadraticCurveTo(258, 132, 192, 128);
          context2d.quadraticCurveTo(126, 132, 92, 197);
          context2d.closePath();
          context2d.fill();
          context2d.fillStyle = "#2a211f";
          for (const x of [154, 230]) {
            context2d.beginPath();
            context2d.ellipse(x, 230, 11, 7, 0, 0, Math.PI * 2);
            context2d.fill();
          }
          context2d.strokeStyle = "#713d38";
          context2d.lineWidth = 6;
          context2d.beginPath();
          context2d.arc(192, 286, 32, 0.2, Math.PI - 0.2);
          context2d.stroke();
        } else if (kind === "landscape") {
          const sky = context2d.createLinearGradient(0, 0, 0, height);
          sky.addColorStop(0, "#147fc4");
          sky.addColorStop(0.58, "#6fc6cf");
          sky.addColorStop(1, "#e5a33f");
          context2d.fillStyle = sky;
          context2d.fillRect(0, 0, width, height);
          const layer = (color, offset, amplitude) => {
            context2d.fillStyle = color;
            context2d.beginPath();
            context2d.moveTo(0, height);
            context2d.lineTo(0, offset);
            for (let x = 0; x <= width; x += 24) {
              context2d.lineTo(x, offset + Math.sin(x * 0.021) * amplitude + (random() - 0.5) * 18);
            }
            context2d.lineTo(width, height);
            context2d.closePath();
            context2d.fill();
          };
          layer("#3b8b52", 180, 32);
          layer("#135b38", 235, 24);
          context2d.fillStyle = "#173a2e";
          for (let x = 18; x < width; x += 28 + Math.floor(random() * 18)) {
            const treeHeight = 24 + random() * 50;
            context2d.beginPath();
            context2d.moveTo(x, 315 - treeHeight);
            context2d.lineTo(x - 11, 315);
            context2d.lineTo(x + 12, 315);
            context2d.closePath();
            context2d.fill();
          }
        } else if (kind === "denoise") {
          const pixels = context2d.createImageData(width, height);
          for (let index = 0; index < pixels.data.length; index += 4) {
            const pixel = index / 4;
            const x = pixel % width;
            const y = Math.floor(pixel / width);
            const sign = (x + y) % 2 === 0 ? 1 : -1;
            const lumaNoise = sign * 20;
            const chromaNoise = sign * 45;
            pixels.data[index] = 170 + lumaNoise + chromaNoise;
            pixels.data[index + 1] = 170 + lumaNoise - Math.round(chromaNoise * 0.4);
            pixels.data[index + 2] = 170 + lumaNoise + chromaNoise;
            pixels.data[index + 3] = 255;
          }
          context2d.putImageData(pixels, 0, 0);
        } else if (kind === "old-photo") {
          const paper = context2d.createRadialGradient(320, 170, 30, 320, 170, 390);
          paper.addColorStop(0, "#c3a774");
          paper.addColorStop(1, "#806a45");
          context2d.fillStyle = paper;
          context2d.fillRect(0, 0, width, height);
          context2d.globalAlpha = 0.28;
          context2d.fillStyle = "#5f5037";
          for (let index = 0; index < 18; index += 1) {
            context2d.beginPath();
            context2d.ellipse(
              random() * width,
              170 + (random() - 0.5) * 110,
              28 + random() * 82,
              18 + random() * 55,
              random() * Math.PI,
              0,
              Math.PI * 2,
            );
            context2d.fill();
          }
          context2d.globalAlpha = 0.55;
          context2d.fillStyle = "#ead7a9";
          for (let index = 0; index < 80; index += 1) {
            context2d.beginPath();
            context2d.arc(random() * width, random() * height, 0.5 + random() * 1.6, 0, Math.PI * 2);
            context2d.fill();
          }
          context2d.globalAlpha = 1;
        }
      }, fixture.generated);
      const buffer = await page.locator("#fixture").screenshot({ type: "png" });
      buffers.set(fixture.generated, buffer);
      await writeFile(path.join(artifactsDir, fixture.file), buffer);
    }
  } finally {
    await page.close();
  }
  return buffers;
}

async function waitForPreview(child) {
  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for preview server.")), 20000);
    const onData = (chunk) => {
      if (!chunk.toString().includes("Local:")) return;
      clearTimeout(timeout);
      cleanup();
      resolve();
    };
    const onExit = (code) => {
      clearTimeout(timeout);
      cleanup();
      reject(new Error(`Preview server exited early with code ${code}.`));
    };
    const cleanup = () => {
      child.stdout.off("data", onData);
      child.stderr.off("data", onData);
      child.off("exit", onExit);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", onExit);
  });
}

async function stopPreviewServer(child) {
  if (child.exitCode !== null) return;
  if (process.platform === "win32" && child.pid) {
    const killer = spawn(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", `taskkill /PID ${child.pid} /T /F`],
      { cwd: root, stdio: "ignore", shell: false },
    );
    await new Promise((resolve) => killer.on("exit", resolve));
    return;
  }
  child.kill("SIGTERM");
  await new Promise((resolve) => child.on("exit", resolve));
}
