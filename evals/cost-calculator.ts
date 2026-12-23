import {
  MODEL_PRICING_TABLE,
  calculateCommercialCostUsd,
} from "@/lib/agent/llm/usage-tracker";

export function getVerifiedPricingInfo(modelId: string) {
  const entry = MODEL_PRICING_TABLE[modelId] ?? null;
  return {
    modelId,
    pricingSource: entry?.source ?? null,
    pricingVerifiedDate: entry?.verifiedDate ?? null,
    inputPerMillionUsd: entry?.inputPerMillionUsd ?? null,
    outputPerMillionUsd: entry?.outputPerMillionUsd ?? null,
  };
}

export function estimateTurnCommercialCost(params: {
  modelId: string;
  inputTokens: number | null;
  outputTokens: number | null;
  thinkingTokens?: number | null;
}): number | null {
  return calculateCommercialCostUsd({
    model: params.modelId,
    inputTokens: params.inputTokens,
    outputTokens: params.outputTokens,
    thinkingTokens: params.thinkingTokens,
  });
}

export function sumNullableNumbers(
  values: ReadonlyArray<number | null>,
): { total: number | null; unknownCount: number } {
  let unknownCount = 0;
  let sum = 0;
  let knownCount = 0;
  for (const v of values) {
    if (v === null || v === undefined || !Number.isFinite(v)) {
      unknownCount += 1;
    } else {
      sum += v;
      knownCount += 1;
    }
  }
  return {
    total: knownCount === 0 && unknownCount > 0 ? null : Number(sum.toFixed(7)),
    unknownCount,
  };
}
