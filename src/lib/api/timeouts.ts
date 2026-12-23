import { AppError } from "@/lib/api/errors";

export interface StageTimeoutOptions {
  correlationId?: string;
  /**
   * True for stages that may perform DB/order/cart mutations (e.g. chat_turn,
   * ui_action, place_order, cancel_order). When true, timeout messages NEVER
   * claim the operation was rolled back or that no order was placed.
   */
  mutating?: boolean;
  /** Optional parent AbortSignal to chain cancellation for non-mutating ops. */
  parentSignal?: AbortSignal;
  /** Optional verified reconciliation snapshot attached to 504 error details. */
  reconciliation?: Record<string, unknown>;
}

export class StageTimeoutError extends AppError {
  public readonly stage: string;
  public readonly timeoutMs: number;
  public readonly mutating: boolean;
  public readonly outcomeUnknown: boolean;
  public readonly correlationId?: string;

  constructor(
    stage: string,
    timeoutMs: number,
    options?: StageTimeoutOptions,
  ) {
    const mutating = Boolean(options?.mutating);
    const message = mutating
      ? "This request timed out before finishing, so its final outcome could not be confirmed yet. Please check your cart and order history before trying again — we will not retry automatically."
      : "This request took longer than expected and timed out. Please try again.";

    super(
      mutating ? "OUTCOME_UNKNOWN_TIMEOUT" : "TIMEOUT",
      message,
      504,
      {
        stage,
        timeout_ms: timeoutMs,
        mutating,
        outcome_unknown: mutating,
        ...(options?.correlationId
          ? { correlation_id: options.correlationId }
          : {}),
        ...(options?.reconciliation
          ? { reconciliation: options.reconciliation }
          : {}),
      },
    );
    this.stage = stage;
    this.timeoutMs = timeoutMs;
    this.mutating = mutating;
    this.outcomeUnknown = mutating;
    this.correlationId = options?.correlationId;
  }
}

export function withReconciliation(
  err: StageTimeoutError,
  reconciliation: Record<string, unknown>,
): StageTimeoutError {
  return new StageTimeoutError(err.stage, err.timeoutMs, {
    correlationId: err.correlationId,
    mutating: err.mutating,
    reconciliation,
  });
}

/**
 * Runs an async operation with a bounded deadline and an AbortSignal passed to `fn`.
 *
 * Important semantics:
 * - For non-mutating stages (`mutating: false`), callers should forward `signal`
 *   so underlying HTTP/LLM calls abort promptly when the deadline expires.
 * - For mutating stages (`mutating: true`), timing out does NOT guarantee a
 *   database transaction rolled back! Callers MUST catch `StageTimeoutError`,
 *   reconcile persisted state from PostgreSQL, and report an honest unknown or
 *   reconciled outcome — never claiming "no order was placed" unverified.
 */
export async function withStageTimeout<T>(
  stage: string,
  timeoutMs: number,
  fn: (signal: AbortSignal) => Promise<T>,
  optionsOrCorrelationId?: string | StageTimeoutOptions,
): Promise<T> {
  const options: StageTimeoutOptions =
    typeof optionsOrCorrelationId === "string"
      ? { correlationId: optionsOrCorrelationId, mutating: false }
      : (optionsOrCorrelationId ?? {});

  const controller = new AbortController();
  const onParentAbort = () => controller.abort(options.parentSignal?.reason);
  if (options.parentSignal) {
    if (options.parentSignal.aborted) {
      controller.abort(options.parentSignal.reason);
    } else {
      options.parentSignal.addEventListener("abort", onParentAbort, {
        once: true,
      });
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  const deadlinePromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      const err = new StageTimeoutError(stage, timeoutMs, options);
      // Signal cancellation to downstream abort-aware operations (e.g. reads/LLM).
      controller.abort(err);
      reject(err);
    }, timeoutMs);
  });

  try {
    return await Promise.race([fn(controller.signal), deadlinePromise]);
  } catch (err) {
    if (timedOut) {
      throw new StageTimeoutError(stage, timeoutMs, options);
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
    if (options.parentSignal) {
      options.parentSignal.removeEventListener("abort", onParentAbort);
    }
  }
}
