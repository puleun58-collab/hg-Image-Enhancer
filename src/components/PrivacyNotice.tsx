import { useEffect, useRef } from "react";
import { Button } from "../ui";

type Props = {
  open: boolean;
  returnFocusTo: HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
};

export function PrivacyNotice({
  open,
  returnFocusTo,
  onConfirm,
  onCancel,
}: Props) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(
        "button:not([disabled]), [href], input:not([disabled])",
      )];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      returnFocusTo?.focus();
    };
  }, [onCancel, open, returnFocusTo]);

  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <div
        ref={dialogRef}
        className="privacy-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-title"
        aria-describedby="privacy-description"
      >
        <p className="eyebrow">로컬 개인정보 보호</p>
        <h2 id="privacy-title">얼굴 위치 분석 안내</h2>
        <p id="privacy-description">
          얼굴 보호 기능은 브라우저 안에서만 얼굴 위치를 분석합니다.
          이미지와 얼굴 정보는 서버로 전송되지 않으며 분석 결과를 영구 저장하지 않습니다.
        </p>
        <p>이 기능은 얼굴을 복원하거나 새 특징을 생성하지 않고 기존 픽셀의 필터 강도만 조절합니다.</p>
        <div className="prompt-actions">
          <Button ref={confirmRef} type="button" variant="primary" onClick={onConfirm}>
            확인하고 사용
          </Button>
          <Button type="button" variant="secondary" onClick={onCancel}>
            취소
          </Button>
        </div>
      </div>
    </div>
  );
}
