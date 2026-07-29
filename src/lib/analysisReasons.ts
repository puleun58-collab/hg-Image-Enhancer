import type { AutoPreset, ImageAnalysisFeatures } from "../types";

const REASONS: Record<AutoPreset, (features: ImageAnalysisFeatures) => string[]> = {
  document: (features) => [
    features.textLikelihood > 0.55
      ? "작은 글자와 직선 형태가 많이 감지되었습니다."
      : "문서와 유사한 규칙적인 경계 구조가 감지되었습니다.",
    "문서·텍스트 모드로 배경을 정리하고 글자 대비를 높이는 것을 추천합니다.",
  ],
  portrait: () => [
    "얼굴이 주요 피사체로 감지되었습니다.",
    "피부의 과도한 선명화를 줄이는 얼굴 보호 모드를 추천합니다.",
  ],
  landscape: () => [
    "넓은 화면과 다양한 자연 색상이 감지되었습니다.",
    "풍경 프리셋으로 안개 제거와 세부 표현을 강화하는 것을 추천합니다.",
  ],
  "low-light": (features) => [
    features.chromaNoiseEstimate > 0.35
      ? "어두운 영역이 많고 암부 색상 노이즈가 감지되었습니다."
      : "이미지에서 어두운 영역이 많이 감지되었습니다.",
    "저조도 프리셋으로 노이즈를 줄이고 어두운 부분을 보정하는 것을 추천합니다.",
  ],
  denoise: () => [
    "평탄한 영역에서 노이즈가 감지되었습니다.",
    "세부 손실을 제한하면서 노이즈 제거를 강화하는 것을 추천합니다.",
  ],
  "old-photo": () => [
    "색이 바래고 노란색 계열의 색조 편향이 감지되었습니다.",
    "오래된 사진 프리셋으로 대비와 색상 균형을 정리하는 것을 추천합니다.",
  ],
  general: () => [
    "사진 유형을 하나로 판단하기 어려웠습니다.",
    "색감과 선명도를 자연스럽게 다듬는 기본 보정을 추천합니다.",
  ],
};

export function getAnalysisReasons(
  preset: AutoPreset,
  features: ImageAnalysisFeatures,
): string[] {
  return REASONS[preset](features).slice(0, 3);
}
