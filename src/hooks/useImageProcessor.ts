import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CapabilityReport,
  ProcessRequest,
  ProcessResponse,
  ProcessingProgress,
  WorkerOutboundMessage,
} from "../types";
import {
  CancellationToken,
  ProcessingCancelledError,
  isProcessingCancelled,
} from "../lib/cancellation";
import { processImageRequest } from "../lib/enhance";
import { stageProgress } from "../lib/progress";

type PendingRequest = {
  resolve: (result: ProcessResponse) => void;
  reject: (error: Error) => void;
  startedAt: number;
};

export function useImageProcessor(capabilities: CapabilityReport) {
  const [progress, setProgress] = useState<ProcessingProgress | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef(new Map<number, PendingRequest>());
  const mainTokenRef = useRef<CancellationToken | null>(null);
  const activeRequestIdRef = useRef<number | null>(null);
  const nextRequestIdRef = useRef(0);
  const cancelledRequestIdsRef = useRef(new Set<number>());

  useEffect(() => {
    if (!capabilities.supported
      || !capabilities.hasWorker
      || !capabilities.hasOffscreenCanvas
      || !capabilities.hasCreateImageBitmap) {
      return;
    }
    const worker = new Worker(new URL("../workers/enhanceWorker.ts", import.meta.url), {
      type: "module",
    });
    const onMessage = (event: MessageEvent<WorkerOutboundMessage>) => {
      const message = event.data;
      const pending = pendingRef.current.get(message.requestId);
      if (!pending) return;

      if (message.type === "progress") {
        setProgress((current) => {
          if (current?.requestId !== message.requestId) return current;
          return {
            ...current,
            stage: message.stage,
            completed: message.completed,
            total: message.total,
            progress: Math.max(current.progress, message.progress),
            message: message.message,
          };
        });
        return;
      }

      pendingRef.current.delete(message.requestId);
      if (activeRequestIdRef.current === message.requestId) {
        activeRequestIdRef.current = null;
        setProgress(null);
      }
      const cancellationRequested = cancelledRequestIdsRef.current.delete(message.requestId);
      if (message.type === "success" && cancellationRequested) {
        URL.revokeObjectURL(message.result.preview.objectUrl);
        URL.revokeObjectURL(message.result.export.objectUrl);
        pending.reject(new ProcessingCancelledError());
      } else if (message.type === "success") {
        pending.resolve(message.result);
      } else if (message.type === "cancelled") {
        pending.reject(new ProcessingCancelledError());
      } else {
        pending.reject(new Error(message.message));
      }
    };
    const onError = (event: ErrorEvent) => {
      for (const pending of pendingRef.current.values()) {
        pending.reject(new Error(event.message || "이미지 Worker가 중단되었습니다."));
      }
      pendingRef.current.clear();
      activeRequestIdRef.current = null;
      setProgress(null);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    workerRef.current = worker;
    return () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.terminate();
      workerRef.current = null;
      for (const pending of pendingRef.current.values()) {
        pending.reject(new ProcessingCancelledError());
      }
      pendingRef.current.clear();
    };
  }, [capabilities]);

  const cancel = useCallback(() => {
    const requestId = activeRequestIdRef.current;
    if (requestId === null) return;
    if (cancelledRequestIdsRef.current.has(requestId)) return;
    cancelledRequestIdsRef.current.add(requestId);
    setProgress((current) => current?.requestId === requestId
      ? { ...current, cancelling: true }
      : current);
    if (workerRef.current) {
      workerRef.current.postMessage({ type: "cancel", requestId });
    } else {
      mainTokenRef.current?.cancel();
    }
  }, []);

  const process = useCallback(async (request: ProcessRequest): Promise<ProcessResponse> => {
    if (activeRequestIdRef.current !== null) {
      cancel();
      throw new ProcessingCancelledError();
    }
    const requestId = ++nextRequestIdRef.current;
    cancelledRequestIdsRef.current.delete(requestId);
    const startedAt = performance.now();
    activeRequestIdRef.current = requestId;
    setProgress({
      requestId,
      stage: "preparing",
      completed: 0,
      total: 1,
      progress: 0,
      startedAt,
      cancelling: false,
    });

    if (workerRef.current) {
      return new Promise<ProcessResponse>((resolve, reject) => {
        pendingRef.current.set(requestId, { resolve, reject, startedAt });
        workerRef.current?.postMessage({ type: "process", requestId, payload: request });
      });
    }

    const token = new CancellationToken();
    mainTokenRef.current = token;
    try {
      return await processImageRequest(request, {
        usedWorker: false,
        signal: token,
        reportProgress(stage, completed, total, message) {
          setProgress((current) => current?.requestId === requestId
            ? {
                ...current,
                stage,
                completed,
                total,
                progress: Math.max(current.progress, stageProgress(stage, completed, total)),
                message,
              }
            : current);
        },
      });
    } catch (error) {
      if (isProcessingCancelled(error)) throw error;
      throw error;
    } finally {
      cancelledRequestIdsRef.current.delete(requestId);
      mainTokenRef.current = null;
      activeRequestIdRef.current = null;
      setProgress(null);
    }
  }, [cancel]);

  return {
    process,
    cancel,
    progress,
    activeRequestId: activeRequestIdRef.current,
    usingWorker: Boolean(workerRef.current),
  };
}
