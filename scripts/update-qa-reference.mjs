import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const generatedDir = path.join(root, "artifacts", "generated");
const referenceDir = path.join(root, "artifacts", "reference");
const matrixReportPath = path.join(generatedDir, "qa-matrix", "qa-matrix.json");
const fourXReportPath = path.join(generatedDir, "qa-four-x", "qa-four-x.json");
const sourceScreenshotPath = path.join(generatedDir, "qa-matrix", "desktop-chromium", "ready.png");
const referenceScreenshotPath = path.join(referenceDir, "browser-smoke-ko.png");
const summaryPath = path.join(referenceDir, "latest-summary.json");

const [matrix, fourX] = await Promise.all([
  readJson(matrixReportPath),
  readJson(fourXReportPath),
]);

assertMatrixPassed(matrix);
assertFourXPassed(fourX);
await assertReferenceScreenshot(matrix, sourceScreenshotPath);
runUnitTests();

const targets = Object.fromEntries(matrix.targets.map((target) => [target.id, target.status]));
targets.fourX = fourX.status;

const summary = {
  verifiedAt: new Date().toISOString(),
  commit: currentCommit(),
  targets,
  checks: {
    unit: true,
    build: true,
    previewExportParity: matrix.targets.every((target) => (
      target.parity.length > 0
      && target.parity.every((entry) => (
        entry.png.edgeDriftPercent <= 5
        && entry.png.meanChannelDelta <= 18
        && entry.jpg.edgeDriftPercent <= 5
        && entry.jpg.meanChannelDelta <= 18
      ))
    )),
    localModelOnly: fourX.modelRequests.length > 0
      && fourX.wasmRequests.length > 0
      && fourX.remoteRuntimeRequests.length === 0,
  },
};

await mkdir(referenceDir, { recursive: true });
await copyFile(sourceScreenshotPath, referenceScreenshotPath);
await writeFile(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);

console.log(JSON.stringify({
  screenshot: toRepoPath(referenceScreenshotPath),
  summary: toRepoPath(summaryPath),
  verifiedAt: summary.verifiedAt,
}, null, 2));

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, "utf8"));
  } catch (error) {
    throw new Error(`필수 QA 보고서를 읽을 수 없습니다: ${toRepoPath(filePath)}`, { cause: error });
  }
}

function assertMatrixPassed(matrix) {
  const passed = matrix.status === "passed"
    && Array.isArray(matrix.targets)
    && matrix.targets.length === 2
    && matrix.targets.every((target) => target.status === "passed")
    && matrix.responsive?.status === "passed"
    && matrix.accessibility?.status === "passed"
    && matrix.darkMode?.status === "passed"
    && matrix.mobileSupport?.status === "passed";

  if (!passed) {
    throw new Error("최신 qa:matrix 결과가 성공 상태가 아니어서 대표 자료를 갱신하지 않았습니다.");
  }
}

function assertFourXPassed(fourX) {
  const passed = fourX.status === "passed"
    && fourX.dimensionsPassed === true
    && Array.isArray(fourX.modelRequests)
    && fourX.modelRequests.length > 0
    && Array.isArray(fourX.wasmRequests)
    && fourX.wasmRequests.length > 0
    && Array.isArray(fourX.remoteRuntimeRequests)
    && fourX.remoteRuntimeRequests.length === 0
    && Array.isArray(fourX.failedRequests)
    && fourX.failedRequests.length === 0;

  if (!passed) {
    throw new Error("최신 qa:4x 결과가 성공 상태가 아니어서 대표 자료를 갱신하지 않았습니다.");
  }
}

async function assertReferenceScreenshot(matrix, filePath) {
  const chromium = matrix.targets.find((target) => target.id === "desktop-chromium");
  const expected = chromium?.readyScreenshotPath;
  const [contents, details] = await Promise.all([readFile(filePath), stat(filePath)]);
  const actualHash = createHash("sha256").update(contents).digest("hex");

  if (
    expected?.path !== toRepoPath(filePath)
    || expected?.bytes !== details.size
    || expected?.sha256 !== actualHash
  ) {
    throw new Error("대표 스크린샷의 경로·크기·해시가 qa:matrix 보고서와 일치하지 않습니다.");
  }
}

function runUnitTests() {
  if (!process.env.npm_execpath) {
    throw new Error("qa:reference는 npm run qa:reference로 실행해야 합니다.");
  }

  const result = spawnSync(process.execPath, [process.env.npm_execpath, "test"], {
    cwd: root,
    stdio: "inherit",
    shell: false,
  });

  if (result.status !== 0) {
    throw new Error("단위 테스트가 실패하여 대표 자료를 갱신하지 않았습니다.");
  }
}

function currentCommit() {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    shell: false,
  });
  return result.status === 0 ? result.stdout.trim() : undefined;
}

function toRepoPath(filePath) {
  return path.relative(root, filePath).split(path.sep).join("/");
}
