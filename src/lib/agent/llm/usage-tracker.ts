export interface ModelPricingEntry {
  model: string;
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
  cacheReadPerMillionUsd?: number;
  source: string;
  verifiedDate: string;
}

/**
 * Verified standard Gemini API pricing (USD per 1M tokens).
 * Source verified via search on 2026-12-22:
 *   Gemini 3.5 Flash-Lite: Input $0.30 / 1M, Output (incl. thinking) $2.50 / 1M,
 *   Prompt cache read $0.03 / 1M.
 */
export const MODEL_PRICING_TABLE: Record<string, ModelPricingEntry> = {
  "gemini-3.5-flash-lite": {
    model: "gemini-3.5-flash-lite",
    inputPerMillionUsd: 0.3,
    outputPerMillionUsd: 2.5,
    cacheReadPerMillionUsd: 0.03,
    source: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedDate: "2026-12-22",
  },
  "gemini-2.5-flash-lite": {
    model: "gemini-2.5-flash-lite",
    inputPerMillionUsd: 0.1,
    outputPerMillionUsd: 0.4,
    cacheReadPerMillionUsd: 0.01,
    source: "https://ai.google.dev/gemini-api/docs/pricing",
    verifiedDate: "2026-12-22",
  },
};

export interface LatencyBreakdownMs {
  authMs?: number;
  conversationLoadMs?: number;
  modelMs: number;
  mcpInitMs?: number;
  mcpExecMs: number;
  dbPersistMs?: number;
  totalMs: number;
}

export interface LlmUsageSnapshot {
  model: string;
  pricingSource: string | null;
  pricingVerifiedDate: string | null;
  /** Token usage — null when provider did not report usage (e.g. timeout/error). */
  inputTokens: number | null;
  outputTokens: number | null;
  thinkingTokens: number | null;
  totalTokens: number | null;
  /** Honest attempt accounting: incomplete/timeout calls increment modelAttempts & modelFailed. */
  modelAttempts: number;
  modelCompleted: number;
  modelFailed: number;
  modelTimeouts: number;
  modelRateLimited: number;
  /** Kept for compatibility — equals modelCompleted. */
  modelCallCount: number;
  mcpCallCount: number;
  modelLatencyMs: number;
  mcpLatencyMs: number;
  totalLatencyMs: number;
  latencyBreakdownMs?: LatencyBreakdownMs;
  /** Unverifiable without a billing API — always null unless externally verified. */
  actualBilledCostUsd: number | null;
  /** Estimated free-tier cost under Google AI Studio free tier ($0). */
  freeTierEstimatedCostUsd: number;
  /** Commercial equivalent estimate using MODEL_PRICING_TABLE; null when tokens unknown. */
  estimatedCommercialCostUsd: number | null;
}

export function getModelPricing(model: string): ModelPricingEntry | null {
  return MODEL_PRICING_TABLE[model] ?? null;
}

/**
 * Computes exact commercial-equivalent USD cost from verified per-1M pricing.
 * Returns null if pricing or token usage is unavailable.
 */
export function calculateCommercialCostUsd(params: {
  model: string;
  inputTokens: number | null | undefined;
  outputTokens: number | null | undefined;
  thinkingTokens?: number | null;
}): number | null {
  const pricing = getModelPricing(params.model);
  if (!pricing) return null;
  if (
    params.inputTokens === null ||
    params.inputTokens === undefined ||
    params.outputTokens === null ||
    params.outputTokens === undefined
  ) {
    return null;
  }
  const billableOutput =
    params.outputTokens + (params.thinkingTokens && params.thinkingTokens > 0 ? params.thinkingTokens : 0);
  const cost =
    (params.inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (billableOutput / 1_000_000) * pricing.outputPerMillionUsd;
  return Number(cost.toFixed(7));
}

export function createEmptyUsage(model: string): LlmUsageSnapshot {
  const pricing = getModelPricing(model);
  return {
    model,
    pricingSource: pricing?.source ?? null,
    pricingVerifiedDate: pricing?.verifiedDate ?? null,
    inputTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    modelAttempts: 0,
    modelCompleted: 0,
    modelFailed: 0,
    modelTimeouts: 0,
    modelRateLimited: 0,
    modelCallCount: 0,
    mcpCallCount: 0,
    modelLatencyMs: 0,
    mcpLatencyMs: 0,
    totalLatencyMs: 0,
    actualBilledCostUsd: null,
    freeTierEstimatedCostUsd: 0,
    estimatedCommercialCostUsd: 0,
  };
}

export function recordModelAttemptFailure(
  usage: LlmUsageSnapshot,
  sample: {
    code: string;
    latencyMs: number;
  },
): LlmUsageSnapshot {
  return {
    ...usage,
    modelAttempts: usage.modelAttempts + 1,
    modelFailed: usage.modelFailed + 1,
    modelTimeouts:
      usage.modelTimeouts + (sample.code === "TIMEOUT" ? 1 : 0),
    modelRateLimited:
      usage.modelRateLimited + (sample.code === "RATE_LIMITED" ? 1 : 0),
    modelLatencyMs: usage.modelLatencyMs + Math.round(sample.latencyMs),
    // Usage metadata was absent on the failed call — report unknown honestly.
    inputTokens: usage.modelCompleted === 0 ? null : usage.inputTokens,
    outputTokens: usage.modelCompleted === 0 ? null : usage.outputTokens,
    thinkingTokens: usage.modelCompleted === 0 ? null : usage.thinkingTokens,
    totalTokens: usage.modelCompleted === 0 ? null : usage.totalTokens,
    estimatedCommercialCostUsd:
      usage.modelCompleted === 0 ? null : usage.estimatedCommercialCostUsd,
  };
}

export function addModelUsage(
  usage: LlmUsageSnapshot,
  sample: {
    inputTokens?: number;
    outputTokens?: number;
    thinkingTokens?: number;
    totalTokens?: number;
    latencyMs: number;
  },
): LlmUsageSnapshot {
  const hasKnownCounts =
    typeof sample.inputTokens === "number" &&
    typeof sample.outputTokens === "number";

  const prevIn = usage.inputTokens ?? 0;
  const prevOut = usage.outputTokens ?? 0;
  const prevThink = usage.thinkingTokens ?? 0;
  const prevTotal = usage.totalTokens ?? 0;

  const inputTokens = hasKnownCounts ? prevIn + sample.inputTokens! : null;
  const outputTokens = hasKnownCounts ? prevOut + sample.outputTokens! : null;
  const thinkingTokens =
    typeof sample.thinkingTokens === "number"
      ? prevThink + sample.thinkingTokens
      : hasKnownCounts
        ? prevThink
        : null;
  const totalTokens = hasKnownCounts
    ? prevTotal +
      (sample.totalTokens ??
        sample.inputTokens! +
          sample.outputTokens! +
          (sample.thinkingTokens ?? 0))
    : null;

  const estimatedCommercialCostUsd = calculateCommercialCostUsd({
    model: usage.model,
    inputTokens,
    outputTokens,
    thinkingTokens,
  });

  return {
    ...usage,
    inputTokens,
    outputTokens,
    thinkingTokens,
    totalTokens,
    modelAttempts: usage.modelAttempts + 1,
    modelCompleted: usage.modelCompleted + 1,
    modelCallCount: usage.modelCompleted + 1,
    modelLatencyMs: usage.modelLatencyMs + Math.round(sample.latencyMs),
    estimatedCommercialCostUsd,
  };
}
