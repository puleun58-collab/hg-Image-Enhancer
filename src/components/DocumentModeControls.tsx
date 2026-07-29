import type { DocumentOptions } from "../types";
import { Button } from "../ui";

type Props = {
  value: DocumentOptions;
  disabled?: boolean;
  suggestReduceMoire?: boolean;
  onChange: (value: DocumentOptions) => void;
};

export function DocumentModeControls({
  value,
  disabled = false,
  suggestReduceMoire = false,
  onChange,
}: Props) {
  const patch = (next: Partial<DocumentOptions>) => onChange({ ...value, ...next });
  return (
    <fieldset className="document-controls" aria-describedby="document-mode-description">
      <legend>문서 세부 설정</legend>
      <p id="document-mode-description">
        문서 배경과 글자 경계를 사진 보정과 다른 순서로 처리합니다.
      </p>
      {suggestReduceMoire && !value.reduceMoire ? (
        <div className="document-suggestion" role="status">
          <div>
            <strong>촬영된 화면 패턴이 보입니다.</strong>
            <small>모아레 감소는 글자를 부드럽게 만들 수 있어 확인 후 적용합니다.</small>
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => patch({ reduceMoire: true })}
          >
            모아레 감소 적용
          </Button>
        </div>
      ) : null}
      <div className="document-grid">
        <label>
          <span>문서 유형</span>
          <select
            value={value.type}
            disabled={disabled}
            onChange={(event) => patch({ type: event.target.value as DocumentOptions["type"] })}
          >
            <option value="auto">자동</option>
            <option value="printed">인쇄 문서</option>
            <option value="handwriting">손글씨</option>
            <option value="screenshot">스크린샷</option>
            <option value="camera-captured">간판·촬영 문서</option>
          </select>
        </label>
        <label>
          <span>출력 색상</span>
          <select
            value={value.colorMode}
            disabled={disabled}
            onChange={(event) => patch({
              colorMode: event.target.value as DocumentOptions["colorMode"],
            })}
          >
            <option value="original">원본 색상</option>
            <option value="clean-color">색상 정리</option>
            <option value="grayscale">회색조</option>
            <option value="black-and-white">흑백</option>
          </select>
        </label>
      </div>
      <label className="checkbox-control compact">
        <input
          type="checkbox"
          checked={value.ocrPreprocess}
          disabled={disabled}
          onChange={(event) => patch({ ocrPreprocess: event.target.checked })}
        />
        <span>
          <strong>OCR 전처리 강화</strong>
          <small>배경 잡점과 글자 대비를 OCR 친화적으로 조정합니다. OCR 엔진은 실행하지 않습니다.</small>
        </span>
      </label>
      <label className="checkbox-control compact">
        <input
          type="checkbox"
          checked={value.reduceMoire}
          disabled={disabled}
          onChange={(event) => patch({ reduceMoire: event.target.checked })}
        />
        <span>
          <strong>스크린샷 모아레 감소</strong>
          <small>촬영된 화면의 반복 색 패턴을 보수적으로 줄입니다.</small>
        </span>
      </label>
    </fieldset>
  );
}
