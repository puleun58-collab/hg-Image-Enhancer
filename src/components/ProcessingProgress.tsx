import type { ProcessingProgress as ProcessingProgressState } from "../types";
import { PROCESS_STAGE_LABELS } from "../lib/progress";
import { useElapsedTime } from "../hooks/useProcessingProgress";
import { Button } from "../ui";

type Props = {
  progress: ProcessingProgressState;
  onCancel: () => void;
};

export function ProcessingProgress({ progress, onCancel }: Props) {
  const elapsedMs = useElapsedTime(progress);
  const percent = Math.round(progress.progress * 100);
  const isTiles = progress.stage === "upscaling" && progress.total > 1;

  return (
    <section
      className="processing-progress"
      aria-live="polite"
      aria-atomic="true"
      data-progress-stage={progress.stage}
    >
      <div className="progress-copy">
        <div>
          <p className="progress-kicker">브라우저 내부 처리</p>
          <h3>{progress.cancelling ? "취소 중…" : PROCESS_STAGE_LABELS[progress.stage]}</h3>
        </div>
        <strong className="progress-percent">{percent}%</strong>
      </div>
      <progress max={1} value={progress.progress} aria-label="이미지 처리 진행률">
        {percent}%
      </progress>
      <div className="progress-meta">
        <span>
          {isTiles ? `${progress.completed} / ${progress.total} 타일 · ` : ""}
          {percent}%
        </span>
        <span className="tabular">경과 시간 {(elapsedMs / 1000).toFixed(1)}초</span>
      </div>
      {progress.message ? <p className="progress-message">{progress.message}</p> : null}
      <Button
        type="button"
        variant="secondary"
        data-action="cancel-processing"
        aria-label="현재 이미지 처리 취소"
        disabled={progress.cancelling}
        onClick={onCancel}
      >
        {progress.cancelling ? "취소 중…" : "취소"}
      </Button>
    </section>
  );
}
