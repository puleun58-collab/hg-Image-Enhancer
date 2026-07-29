import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from "../types";
import { CancellationToken, isProcessingCancelled } from "../lib/cancellation";
import { processImageRequest } from "../lib/enhance";
import { createProgressMessage } from "../lib/progress";
import { runFourXSuperResolution } from "../lib/srModel";

type WorkerScope = typeof globalThis & {
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
  postMessage: (message: WorkerOutboundMessage) => void;
};

const workerScope = self as WorkerScope;
const cancellations = new Map<number, CancellationToken>();

workerScope.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
  const message = event.data;
  if (message.type === "cancel") {
    cancellations.get(message.requestId)?.cancel();
    return;
  }

  const token = new CancellationToken();
  cancellations.set(message.requestId, token);
  void processRequest(message.requestId, message.payload, token);
};

async function processRequest(
  requestId: number,
  payload: Extract<WorkerInboundMessage, { type: "process" }>["payload"],
  token: CancellationToken,
): Promise<void> {
  try {
    const result = await processImageRequest(payload, {
      usedWorker: true,
      signal: token,
      reportProgress(stage, completed, total, message) {
        workerScope.postMessage(
          createProgressMessage(requestId, stage, completed, total, message),
        );
      },
      runSuperResolution: runFourXSuperResolution,
    });
    token.throwIfCancelled();
    workerScope.postMessage({ type: "success", requestId, result });
  } catch (error) {
    if (isProcessingCancelled(error) || token.cancelled) {
      workerScope.postMessage({ type: "cancelled", requestId });
      return;
    }
    workerScope.postMessage({
      type: "error",
      requestId,
      message: error instanceof Error ? error.message : "이미지 보정 처리에 실패했습니다.",
      code: error instanceof Error && "code" in error ? String(error.code) : undefined,
    });
  } finally {
    cancellations.delete(requestId);
  }
}

export {};
