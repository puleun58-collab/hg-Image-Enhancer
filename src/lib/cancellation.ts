export class ProcessingCancelledError extends Error {
  readonly code = "PROCESS_CANCELLED";

  constructor() {
    super("처리가 취소되었습니다.");
    this.name = "ProcessingCancelledError";
  }
}

export interface CancellationSignal {
  readonly cancelled: boolean;
  throwIfCancelled(): void;
  checkpoint(): Promise<void>;
}

export class CancellationToken implements CancellationSignal {
  private isCancelled = false;

  get cancelled(): boolean {
    return this.isCancelled;
  }

  cancel(): void {
    this.isCancelled = true;
  }

  throwIfCancelled(): void {
    if (this.isCancelled) {
      throw new ProcessingCancelledError();
    }
  }

  async checkpoint(): Promise<void> {
    this.throwIfCancelled();
    const runtimeScheduler = (
      globalThis as typeof globalThis & {
        scheduler?: { yield?: () => Promise<void> };
      }
    ).scheduler;
    if (runtimeScheduler?.yield) {
      await runtimeScheduler.yield();
    } else {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    this.throwIfCancelled();
  }
}

export const NEVER_CANCELLED: CancellationSignal = {
  cancelled: false,
  throwIfCancelled() {
    return;
  },
  async checkpoint() {
    return;
  },
};

export function isProcessingCancelled(error: unknown): error is ProcessingCancelledError {
  return error instanceof ProcessingCancelledError
    || (error instanceof Error && error.name === "ProcessingCancelledError");
}
