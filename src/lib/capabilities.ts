import type { BrowserBucket, CapabilityReport } from "../types";

const DESKTOP_SAFARI_REASON = "데스크톱 Safari는 현재 공식 지원 범위가 아닙니다.";
const MOBILE_BROWSER_REASON = "모바일 브라우저는 현재 데스크톱 우선 지원 범위 밖입니다.";

function getUserAgent(): string {
  return typeof navigator === "undefined" ? "" : navigator.userAgent;
}

function hasCanvas2DContext(runtime: typeof globalThis): boolean {
  if (typeof runtime.OffscreenCanvas !== "undefined") {
    try {
      return runtime.OffscreenCanvas.prototype.getContext.call(
        new runtime.OffscreenCanvas(1, 1),
        "2d",
      ) !== null;
    } catch {
      return false;
    }
  }
  if (typeof runtime.document !== "undefined") {
    return runtime.document.createElement("canvas").getContext("2d") !== null;
  }
  return false;
}

export function detectBrowserBucket(userAgent = getUserAgent()): BrowserBucket {
  const isAndroid = /Android/i.test(userAgent);
  const isIOS = /iPhone|iPad|iPod/i.test(userAgent);
  const isMobile = isAndroid || isIOS || /Mobile/i.test(userAgent);
  const isDesktopFirefox = /Firefox\//i.test(userAgent) && !isMobile;
  const isDesktopChromium =
    /(?:Chrome|Chromium|Edg)\/(\d+)/i.test(userAgent)
    && !isMobile
    && !/OPR/i.test(userAgent);
  const isMobileSafari =
    isIOS
    && /Version\/(\d+)/i.test(userAgent)
    && /Safari/i.test(userAgent)
    && !/CriOS|FxiOS|EdgiOS|OPiOS/i.test(userAgent);
  const isAndroidChrome =
    isAndroid
    && /Chrome\/(\d+)/i.test(userAgent)
    && !/EdgA|OPR/i.test(userAgent);
  const isDesktopSafari =
    /Safari/i.test(userAgent)
    && !isMobile
    && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(userAgent);

  if (isDesktopSafari) return "unsupported";
  if (isDesktopChromium) return "desktop-chromium";
  if (isDesktopFirefox) return "desktop-firefox";
  if (isMobileSafari) return "mobile-safari";
  if (isAndroidChrome) return "mobile-chromium";
  return "unsupported";
}

function extractMajorVersion(bucket: BrowserBucket, userAgent: string): number | null {
  const pick = (pattern: RegExp) => {
    const match = userAgent.match(pattern);
    return match ? Number(match[1]) : null;
  };
  switch (bucket) {
    case "desktop-chromium":
      return pick(/(?:Chrome|Chromium|Edg)\/(\d+)/);
    case "mobile-chromium":
      return pick(/Chrome\/(\d+)/);
    case "desktop-firefox":
      return pick(/Firefox\/(\d+)/);
    case "mobile-safari":
      return pick(/Version\/(\d+)/);
    default:
      return null;
  }
}

function meetsLaunchFloor(bucket: BrowserBucket, userAgent: string): boolean {
  const version = extractMajorVersion(bucket, userAgent);
  if (version === null || bucket === "unsupported") return false;
  const minimums: Record<Exclude<BrowserBucket, "unsupported">, number> = {
    "desktop-chromium": 121,
    "desktop-firefox": 122,
    "mobile-safari": 17,
    "mobile-chromium": 121,
  };
  return version >= minimums[bucket];
}

export function getCapabilityReport(
  runtime: typeof globalThis = globalThis,
  userAgent = getUserAgent(),
): CapabilityReport {
  const bucket = detectBrowserBucket(userAgent);
  const hasCanvas2D = hasCanvas2DContext(runtime);
  const hasWorker = typeof runtime.Worker !== "undefined";
  const hasCreateImageBitmap = typeof runtime.createImageBitmap === "function";
  const hasOffscreenCanvas = typeof runtime.OffscreenCanvas !== "undefined";
  const hasWebGPU =
    typeof runtime.navigator !== "undefined" && "gpu" in runtime.navigator;
  const hasWebGL2 = (() => {
    if (typeof runtime.document === "undefined") return false;
    return runtime.document.createElement("canvas").getContext("webgl2") !== null;
  })();
  let reason: string | undefined;

  if (bucket === "unsupported") {
    reason = /Safari/i.test(userAgent) && !/Mobile/i.test(userAgent)
      ? DESKTOP_SAFARI_REASON
      : "이 브라우저 계열은 현재 공식 지원 대상이 아닙니다.";
  } else if (bucket === "mobile-safari" || bucket === "mobile-chromium") {
    reason = MOBILE_BROWSER_REASON;
  } else if (!meetsLaunchFloor(bucket, userAgent)) {
    reason = "브라우저 버전이 최소 지원 버전보다 낮습니다.";
  } else if (!hasCanvas2D) {
    reason = "Canvas 2D 지원이 필요합니다.";
  } else if (!hasWorker) {
    reason = "Web Worker 지원이 필요합니다.";
  }

  return {
    bucket,
    supported: reason === undefined,
    hasCanvas2D,
    hasWorker,
    hasCreateImageBitmap,
    hasOffscreenCanvas,
    hasWebGL2,
    hasWebGPU,
    reason,
  };
}

export function isSupportedBrowser(
  runtime: typeof globalThis = globalThis,
  userAgent = getUserAgent(),
): boolean {
  return getCapabilityReport(runtime, userAgent).supported;
}

export function getFourXSupport(capabilities: CapabilityReport) {
  if (capabilities.bucket !== "desktop-chromium") {
    return {
      supported: false,
      reason: "4x 업스케일은 현재 데스크톱 Chromium에서만 지원합니다.",
    };
  }
  if (!capabilities.hasCanvas2D || !capabilities.hasWorker || !capabilities.hasOffscreenCanvas) {
    return {
      supported: false,
      reason: "4x 업스케일에는 Canvas 2D, Web Worker와 OffscreenCanvas가 필요합니다.",
    };
  }
  return { supported: true, reason: null };
}

export const unsupportedDesktopSafariReason = DESKTOP_SAFARI_REASON;
