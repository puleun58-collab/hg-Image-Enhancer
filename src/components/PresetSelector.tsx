import type { AutoPreset } from "../types";
import { AUTO_PRESET_LABELS } from "./PresetRecommendation";

type Props = {
  value: AutoPreset | null;
  disabled?: boolean;
  onChange: (preset: AutoPreset) => void;
};

const PRESETS = Object.keys(AUTO_PRESET_LABELS) as AutoPreset[];

export function PresetSelector({ value, disabled = false, onChange }: Props) {
  return (
    <label className="select-control" htmlFor="auto-preset">
      <span>세부 프리셋</span>
      <select
        id="auto-preset"
        value={value ?? "general"}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value as AutoPreset)}
      >
        {PRESETS.map((preset) => (
          <option key={preset} value={preset}>{AUTO_PRESET_LABELS[preset]}</option>
        ))}
      </select>
      <small>직접 선택하면 현재 이미지의 자동 추천이 설정을 덮어쓰지 않습니다.</small>
    </label>
  );
}
