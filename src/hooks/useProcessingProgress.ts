import { useEffect, useState } from "react";
import type { ProcessingProgress } from "../types";

export function useElapsedTime(progress: ProcessingProgress | null): number {
  const [elapsedMs, setElapsedMs] = useState(0);

  useEffect(() => {
    if (!progress) {
      setElapsedMs(0);
      return;
    }
    const update = () => setElapsedMs(performance.now() - progress.startedAt);
    update();
    const interval = window.setInterval(update, 100);
    return () => window.clearInterval(interval);
  }, [progress?.requestId, progress]);

  return elapsedMs;
}
