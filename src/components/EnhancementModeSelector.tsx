import type { EnhancementPreset } from "../types";

type Props = {
  value: EnhancementPreset;
  disabled?: boolean;
  onChange: (value: EnhancementPreset) => void;
};

const MODES: Array<{
  value: EnhancementPreset;
  label: string;
  description: string;
}> = [
  {
    value: "photo",
    label: "일반 사진",
    description: "노이즈와 대비를 정리하면서 자연스러운 질감을 유지합니다.",
  },
  {
    value: "face-protection",
    label: "얼굴 보호",
    description: "피부의 과도한 선명화를 줄이고 눈·머리카락·윤곽을 보존합니다.",
  },
  {
    value: "document",
    label: "문서·텍스트",
    description: "배경 조명을 고르게 하고 글자와 표 선의 대비를 높입니다.",
  },
];

export function EnhancementModeSelector({ value, disabled = false, onChange }: Props) {
  return (
    <fieldset className="mode-selector">
      <legend>보정 모드</legend>
      <div className="mode-options">
        {MODES.map((mode) => (
          <label key={mode.value} className={value === mode.value ? "is-active" : ""}>
            <input
              type="radio"
              name="enhancement-mode"
              value={mode.value}
              checked={value === mode.value}
              disabled={disabled}
              onChange={() => onChange(mode.value)}
            />
            <span>
              <strong>{mode.label}</strong>
              <small>{mode.description}</small>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
