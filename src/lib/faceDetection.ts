import type {
  CancellationSignal,
} from "./cancellation";
import { NEVER_CANCELLED } from "./cancellation";
import type {
  DetectedFace,
  FaceDetectionResult,
} from "../types";

type Component = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pixels: number;
};

type NativeFaceDetection = {
  boundingBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
};

type NativeFaceDetector = {
  detect: (image: ImageBitmap) => Promise<NativeFaceDetection[]>;
};

type NativeFaceDetectorConstructor = new (options?: {
  fastMode?: boolean;
  maxDetectedFaces?: number;
}) => NativeFaceDetector;

export async function detectFaces(
  image: ImageData,
  signal: CancellationSignal = NEVER_CANCELLED,
): Promise<FaceDetectionResult> {
  const startedAt = performance.now();
  const width = image.width;
  const height = image.height;
  await signal.checkpoint();

  const nativeFaces = await detectFacesWithNativeApi(image, signal);
  if (nativeFaces) {
    return {
      faces: nativeFaces,
      backend: "native-face-detector",
      detectionTimeMs: performance.now() - startedAt,
      cached: false,
      analysisWidth: width,
      analysisHeight: height,
    };
  }

  const mask = new Uint8Array(width * height);

  for (let y = 0; y < height; y += 1) {
    if (y % 24 === 0) await signal.checkpoint();
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const r = image.data[index];
      const g = image.data[index + 1];
      const b = image.data[index + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const skin = r > 45
        && g > 25
        && b > 15
        && r > g * 1.03
        && r > b * 1.12
        && max - min > 12
        && Math.abs(r - g) > 6;
      mask[y * width + x] = skin ? 1 : 0;
    }
  }

  const coarse = 4;
  const gridWidth = Math.ceil(width / coarse);
  const gridHeight = Math.ceil(height / coarse);
  const grid = new Uint8Array(gridWidth * gridHeight);
  for (let gy = 0; gy < gridHeight; gy += 1) {
    for (let gx = 0; gx < gridWidth; gx += 1) {
      let skin = 0;
      let samples = 0;
      for (let y = gy * coarse; y < Math.min(height, (gy + 1) * coarse); y += 1) {
        for (let x = gx * coarse; x < Math.min(width, (gx + 1) * coarse); x += 1) {
          skin += mask[y * width + x];
          samples += 1;
        }
      }
      grid[gy * gridWidth + gx] = skin / samples >= 0.32 ? 1 : 0;
    }
  }

  const visited = new Uint8Array(grid.length);
  const components: Component[] = [];
  for (let gy = 0; gy < gridHeight; gy += 1) {
    if (gy % 20 === 0) await signal.checkpoint();
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const start = gy * gridWidth + gx;
      if (!grid[start] || visited[start]) continue;
      const queue = [start];
      visited[start] = 1;
      const component: Component = { minX: gx, minY: gy, maxX: gx, maxY: gy, pixels: 0 };
      while (queue.length) {
        const current = queue.pop() as number;
        const x = current % gridWidth;
        const y = Math.floor(current / gridWidth);
        component.minX = Math.min(component.minX, x);
        component.minY = Math.min(component.minY, y);
        component.maxX = Math.max(component.maxX, x);
        component.maxY = Math.max(component.maxY, y);
        component.pixels += 1;
        for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= gridWidth || ny >= gridHeight) continue;
          const next = ny * gridWidth + nx;
          if (grid[next] && !visited[next]) {
            visited[next] = 1;
            queue.push(next);
          }
        }
      }
      components.push(component);
    }
  }

  const faces: DetectedFace[] = components.flatMap((component) => {
    const componentWidth = component.maxX - component.minX + 1;
    const componentHeight = component.maxY - component.minY + 1;
    const boxWidth = (component.maxX - component.minX + 1) * coarse;
    const boxHeight = (component.maxY - component.minY + 1) * coarse;
    const areaRatio = (boxWidth * boxHeight) / (width * height);
    const aspect = boxWidth / boxHeight;
    const density = component.pixels / (componentWidth * componentHeight);
    const shapeVariation = getRowShapeVariation(
      grid,
      gridWidth,
      component,
    );
    const detailRatio = getCentralDarkDetailRatio(
      image,
      component,
      coarse,
    );
    if (areaRatio < 0.004 || areaRatio > 0.48 || aspect < 0.5 || aspect > 1.45 || density < 0.3) {
      return [];
    }
    if (
      detailRatio < 0.006
      ||
      (density > 0.93 && detailRatio < 0.012)
      || (shapeVariation < 0.06 && detailRatio < 0.018)
    ) {
      return [];
    }
    const paddingX = boxWidth * 0.18;
    const paddingTop = boxHeight * 0.2;
    const paddingBottom = boxHeight * 0.08;
    const x = Math.max(0, component.minX * coarse - paddingX);
    const y = Math.max(0, component.minY * coarse - paddingTop);
    const right = Math.min(width, (component.maxX + 1) * coarse + paddingX);
    const bottom = Math.min(height, (component.maxY + 1) * coarse + paddingBottom);
    return [{
      x,
      y,
      width: right - x,
      height: bottom - y,
      confidence: Math.min(
        0.86,
        0.38
          + Math.min(density, 0.86) * 0.28
          + Math.min(shapeVariation, 0.3) * 0.35
          + Math.min(detailRatio, 0.12) * 0.65
          + Math.min(areaRatio, 0.15),
      ),
    }];
  }).sort((a, b) => b.width * b.height - a.width * a.height).slice(0, 12);

  return {
    faces,
    backend: "local-skin-cluster",
    detectionTimeMs: performance.now() - startedAt,
    cached: false,
    analysisWidth: width,
    analysisHeight: height,
  };
}

async function detectFacesWithNativeApi(
  image: ImageData,
  signal: CancellationSignal,
): Promise<DetectedFace[] | null> {
  const scope = globalThis as typeof globalThis & {
    FaceDetector?: NativeFaceDetectorConstructor;
  };
  if (!scope.FaceDetector || typeof createImageBitmap !== "function") return null;

  let bitmap: ImageBitmap | null = null;
  try {
    await signal.checkpoint();
    bitmap = await createImageBitmap(image);
    await signal.checkpoint();
    const detector = new scope.FaceDetector({ fastMode: true, maxDetectedFaces: 12 });
    const detections = await detector.detect(bitmap);
    await signal.checkpoint();
    return detections
      .map(({ boundingBox }) => ({
        x: clamp(boundingBox.x, 0, image.width),
        y: clamp(boundingBox.y, 0, image.height),
        width: clamp(boundingBox.width, 0, image.width),
        height: clamp(boundingBox.height, 0, image.height),
        confidence: 0.9,
      }))
      .filter((face) => face.width > 0 && face.height > 0)
      .slice(0, 12);
  } catch {
    await signal.checkpoint();
    return null;
  } finally {
    bitmap?.close();
  }
}

function getRowShapeVariation(
  grid: Uint8Array,
  gridWidth: number,
  component: Component,
): number {
  let minimum = Number.POSITIVE_INFINITY;
  let maximum = 0;
  for (let y = component.minY; y <= component.maxY; y += 1) {
    let occupied = 0;
    for (let x = component.minX; x <= component.maxX; x += 1) {
      occupied += grid[y * gridWidth + x];
    }
    minimum = Math.min(minimum, occupied);
    maximum = Math.max(maximum, occupied);
  }
  const width = component.maxX - component.minX + 1;
  return width > 0 ? (maximum - minimum) / width : 0;
}

function getCentralDarkDetailRatio(
  image: ImageData,
  component: Component,
  coarse: number,
): number {
  const left = Math.max(0, Math.floor((component.minX + (component.maxX - component.minX) * 0.2) * coarse));
  const right = Math.min(image.width, Math.ceil((component.minX + (component.maxX - component.minX) * 0.8 + 1) * coarse));
  const top = Math.max(0, Math.floor((component.minY + (component.maxY - component.minY) * 0.2) * coarse));
  const bottom = Math.min(image.height, Math.ceil((component.minY + (component.maxY - component.minY) * 0.8 + 1) * coarse));
  let darkDetails = 0;
  let samples = 0;
  for (let y = top; y < bottom; y += 2) {
    for (let x = left; x < right; x += 2) {
      const index = (y * image.width + x) * 4;
      const luminance = image.data[index] * 0.2126
        + image.data[index + 1] * 0.7152
        + image.data[index + 2] * 0.0722;
      if (luminance < 92) darkDetails += 1;
      samples += 1;
    }
  }
  return samples ? darkDetails / samples : 0;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export function scaleDetectedFaces(
  faces: DetectedFace[],
  fromWidth: number,
  fromHeight: number,
  toWidth: number,
  toHeight: number,
): DetectedFace[] {
  const scaleX = toWidth / fromWidth;
  const scaleY = toHeight / fromHeight;
  return faces.map((face) => ({
    ...face,
    x: face.x * scaleX,
    y: face.y * scaleY,
    width: face.width * scaleX,
    height: face.height * scaleY,
  }));
}
