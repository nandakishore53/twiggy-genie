export type ModelErrorCode =
  | "MISSING_API_KEY"
  | "AUTH_ERROR"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "TIMEOUT"
  | "INVALID_MODEL_OUTPUT"
  | "MODEL_REFUSAL";

import type { LlmUsageSnapshot } from "@/lib/agent/llm/usage-tracker";

export class GenieModelError extends Error {
  public readonly code: ModelErrorCode;
  public readonly status: number;
  public readonly retryAfterMs?: number;
  public usage?: LlmUsageSnapshot;

  constructor(
    code: ModelErrorCode,
    message: string,
    status: number,
    retryAfterMs?: number,
    usage?: LlmUsageSnapshot,
  ) {
    super(message);
    this.name = "GenieModelError";
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.usage = usage;
  }
}

export function sanitizeProviderError(raw: string): string {
  return raw
    .replace(/AIza[0-9A-Za-z_-]+/g, "[REDACTED_KEY]")
    .replace(/key=[A-Za-z0-9._-]+/gi, "key=[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .slice(0, 300);
}

export function classifyModelError(err: unknown): GenieModelError {
  if (err instanceof GenieModelError) return err;

  const message = sanitizeProviderError(
    err instanceof Error ? err.message : String(err),
  );
  const lower = message.toLowerCase();
  const statusCode =
    typeof err === "object" && err !== null && "statusCode" in err
      ? Number((err as { statusCode?: unknown }).statusCode)
      : undefined;

  if (lower.includes("gemini_api_key") && lower.includes("missing")) {
    return new GenieModelError(
      "MISSING_API_KEY",
      "AI service is not configured yet. Your cart and conversation are safe.",
      503,
    );
  }
  if (statusCode === 401 || statusCode === 403 || lower.includes("api key")) {
    return new GenieModelError(
      "AUTH_ERROR",
      "AI provider authentication failed. Your cart and conversation are safe.",
      503,
    );
  }
  if (statusCode === 429 || lower.includes("quota") || lower.includes("rate limit")) {
    return new GenieModelError(
      "RATE_LIMITED",
      "AI provider free-tier rate limit reached. Please wait a moment and try again. Your cart is safe.",
      429,
      10_000,
    );
  }
  if (lower.includes("abort") || lower.includes("timeout")) {
    return new GenieModelError(
      "TIMEOUT",
      "AI provider timed out. No order was placed and your cart is safe.",
      504,
    );
  }
  if (lower.includes("schema") || lower.includes("validation") || lower.includes("json")) {
    return new GenieModelError(
      "INVALID_MODEL_OUTPUT",
      "I had trouble understanding that request cleanly. Could you rephrase it?",
      502,
    );
  }
  return new GenieModelError(
    "PROVIDER_UNAVAILABLE",
    "AI service is temporarily unavailable. Your cart and conversation are preserved.",
    503,
  );
}
