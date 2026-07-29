import type {
  ProcessProgressMessage,
  ProcessProgressStage,
} from "../types";

export const PROCESS_STAGE_LABELS: Record<ProcessProgressStage, string> = {
  preparing: "이미지 준비 중",
  analyzing: "이미지 분석 중",
  "detecting-faces": "얼굴 위치 확인 중",
  "recommending-preset": "프리셋 추천 중",
  enhancing: "이미지 보정 중",
  "loading-model": "4x 모델 불러오는 중",
  upscaling: "4x 업스케일 중",
  merging: "결과 합치는 중",
  "rendering-preview": "미리보기 생성 중",
  exporting: "내보내기 준비 중",
};

const STAGE_RANGES: Record<ProcessProgressStage, readonly [number, number]> = {
  preparing: [0, 0.06],
  analyzing: [0.06, 0.18],
  "detecting-faces": [0.18, 0.25],
  "recommending-preset": [0.25, 0.3],
  enhancing: [0.3, 0.62],
  "loading-model": [0.62, 0.68],
  upscaling: [0.68, 0.9],
  merging: [0.9, 0.94],
  "rendering-preview": [0.94, 0.97],
  exporting: [0.97, 1],
};

export type ProgressReporter = (
  stage: ProcessProgressStage,
  completed: number,
  total: number,
  message?: string,
) => void;

export function stageProgress(
  stage: ProcessProgressStage,
  completed: number,
  total: number,
): number {
  const [start, end] = STAGE_RANGES[stage];
  const fraction = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  return start + (end - start) * fraction;
}

export function createProgressMessage(
  requestId: number,
  stage: ProcessProgressStage,
  completed: number,
  total: number,
  message?: string,
): ProcessProgressMessage {
  return {
    type: "progress",
    requestId,
    stage,
    completed: Math.max(0, completed),
    total: Math.max(0, total),
    progress: stageProgress(stage, completed, total),
    message,
  };
}
