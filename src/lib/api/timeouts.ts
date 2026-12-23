import { AppError } from "@/lib/api/errors";

export class StageTimeoutError extends AppError {
  public readonly stage: string;
  public readonly timeoutMs: number;

  constructor(stage: string, timeoutMs: number, correlationId?: string) {
    super(
      "TIMEOUT",
      "This request took longer than expected and was safely stopped. No duplicate order was placed — please check your cart or orders before retrying.",
      504,
      {
        stage,
        timeout_ms: timeoutMs,
        ...(correlationId ? { correlation_id: correlationId } : {}),
      },
    );
    this.stage = stage;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Runs an async operation with a bounded timeout.
 * Never cancels or retries potentially committed DB mutations silently — callers
 * should reconcile state explicitly when a mutation stage times out.
 */
export async function withStageTimeout<T>(
  stage: string,
  timeoutMs: number,
  fn: () => Promise<T>,
  correlationId?: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new StageTimeoutError(stage, timeoutMs, correlationId)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
