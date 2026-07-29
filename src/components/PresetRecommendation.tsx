import type { AutoPreset, PresetRecommendation as Recommendation } from "../types";
import { Button } from "../ui";

export const AUTO_PRESET_LABELS: Record<AutoPreset, string> = {
  document: "문서·스크린샷",
  portrait: "인물",
  landscape: "풍경",
  "low-light": "저조도",
  denoise: "노이즈 제거",
  "old-photo": "오래된 사진",
  general: "일반 사진",
};

type Props = {
  recommendation: Recommendation;
  state: "recommended" | "applied" | "modified" | "other-selected";
  onApply: () => void;
  onDismiss: () => void;
  onReanalyze: () => void;
  disabled?: boolean;
};

export function PresetRecommendation({
  recommendation,
  state,
  onApply,
  onDismiss,
  onReanalyze,
  disabled = false,
}: Props) {
  const confidence = Math.round(recommendation.confidence * 100);
  return (
    <aside
      className="recommendation-card"
      aria-labelledby="recommendation-title"
      aria-live="polite"
      data-recommendation={recommendation.recommendedPreset}
    >
      <div className="recommendation-heading">
        <div>
          <p className="recommendation-label">자동 분석 추천</p>
          <h3 id="recommendation-title">
            {AUTO_PRESET_LABELS[recommendation.recommendedPreset]}
          </h3>
        </div>
        <span className="confidence-badge">신뢰도 {confidence}%</span>
      </div>
      <ul>
        {recommendation.reasons.map((reason) => <li key={reason}>{reason}</li>)}
      </ul>
      {state !== "recommended" ? (
        <p className="recommendation-state">
          {state === "applied"
            ? "추천 설정을 적용했습니다."
            : state === "modified"
              ? "추천 적용 후 사용자가 설정을 수정했습니다."
              : "다른 프리셋을 선택했습니다."}
        </p>
      ) : null}
      <div className="recommendation-actions">
        {state !== "applied" ? (
          <Button
            type="button"
            variant="primary"
            data-action="apply-recommendation"
            onClick={onApply}
            disabled={disabled}
          >
            추천 적용
          </Button>
        ) : null}
        <Button type="button" variant="quiet" onClick={onDismiss} disabled={disabled}>
          직접 선택
        </Button>
        <Button type="button" variant="quiet" onClick={onReanalyze} disabled={disabled}>
          다시 분석
        </Button>
      </div>
    </aside>
  );
}
