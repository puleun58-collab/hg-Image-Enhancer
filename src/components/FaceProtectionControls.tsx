type Props = {
  enabled: boolean;
  disabled?: boolean;
  supportMessage?: string | null;
  onChange: (enabled: boolean) => void;
};

export function FaceProtectionControls({
  enabled,
  disabled = false,
  supportMessage,
  onChange,
}: Props) {
  return (
    <fieldset className="feature-controls" aria-describedby="face-protection-description">
      <legend>얼굴 보호 설정</legend>
      <label className="checkbox-control">
        <input
          type="checkbox"
          checked={enabled}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span>
          <strong>얼굴 보호</strong>
          <small id="face-protection-description">
            피부 질감은 부드럽게 유지하고 눈·머리카락·윤곽의 선명도는 보존합니다.
          </small>
        </span>
      </label>
      {supportMessage ? <p className="feature-notice" role="status">{supportMessage}</p> : null}
    </fieldset>
  );
}
