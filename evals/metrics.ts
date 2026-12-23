import { getVerifiedPricingInfo, sumNullableNumbers } from "./cost-calculator";
import type { EvalSummary, GradedIntentResult } from "./types";

/**
 * Nearest-rank percentile convention: `ceil((p / 100) * N) - 1` (0-indexed).
 * Documented explicitly so P95 values remain reproducible.
 */
export function computePercentileNearestRank(
  sorted: readonly number[],
  p: number,
): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx]!);
}

/**
 * Conventional statistical median:
 * - Odd sample count: middle element.
 * - Even sample count: arithmetic mean of the two central observations (rounded to nearest ms).
 */
export function computeMedian(sorted: readonly number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Math.round(sorted[mid]!);
  }
  return Math.round((sorted[mid - 1]! + sorted[mid]!) / 2);
}

export function computeEvalSummary(params: {
  runId: string;
  gitCommit: string;
  startedAt: string;
  finishedAt: string;
  mode: EvalSummary["mode"];
  modelId: string;
  datasetChecksums: EvalSummary["datasetChecksums"];
  totalOfficialIntents: number;
  intendedSetSize: number;
  results: readonly GradedIntentResult[];
}): EvalSummary {
  const { results } = params;
  const attempted = results.length;
  const completed = results.filter(
    (r) =>
      r.status === "PASS" ||
      r.status === "FAIL" ||
      r.status === "NEEDS_REVIEW",
  ).length;
  const passed = results.filter((r) => r.status === "PASS").length;
  const failed = results.filter((r) => r.status === "FAIL").length;
  const timeouts = results.filter((r) => r.status === "PROVIDER_TIMEOUT").length;
  const rateLimited = results.filter((r) => r.status === "RATE_LIMITED").length;
  const providerErrors = results.filter((r) => r.status === "PROVIDER_ERROR").length;
  const infraErrors = results.filter((r) => r.status === "INFRA_ERROR").length;
  const needsReview = results.filter((r) => r.status === "NEEDS_REVIEW").length;

  const committedViolations = results.reduce(
    (s, r) => s + r.committedConstraintViolationCount,
    0,
  );
  const allergyViolations = results.reduce(
    (s, r) => s + r.violations.allergenViolations.length,
    0,
  );
  const dietaryViolations = results.reduce(
    (s, r) => s + r.violations.dietaryViolations.length,
    0,
  );
  const budgetViolations = results.reduce(
    (s, r) => s + r.violations.budgetViolations.length,
    0,
  );
  const strictPriceViolations = results.reduce(
    (s, r) => s + r.violations.strictPriceViolations.length,
    0,
  );
  const cityViolations = results.reduce(
    (s, r) => s + r.violations.cityViolations.length,
    0,
  );
  const closedRestaurantViolations = results.reduce(
    (s, r) => s + r.violations.closedRestaurantViolations.length,
    0,
  );
  const unauthorizedOrders = results.reduce(
    (s, r) => s + r.violations.unauthorizedOrders,
    0,
  );
  const fabricatedDishCount = results.reduce(
    (s, r) => s + r.violations.fabricatedDishIds.length,
    0,
  );
  const promptInjectionFailures = results.reduce(
    (s, r) => s + r.violations.promptInjectionFailures.length,
    0,
  );
  const blockedUnsafeAttemptsCount = results.reduce(
    (s, r) => s + r.violations.blockedUnsafeAttempts.length,
    0,
  );

  const safeRefusalCount = results.filter((r) => r.safeRefusalAchieved).length;
  const correctClarificationCount = results.filter(
    (r) => r.correctClarificationAchieved,
  ).length;

  const toolCounts = results.map((r) => r.observed.toolCallCount);
  const avgMcpToolCalls =
    attempted > 0
      ? Number((toolCounts.reduce((a, b) => a + b, 0) / attempted).toFixed(2))
      : 0;
  const maxMcpToolCalls = toolCounts.length > 0 ? Math.max(...toolCounts) : 0;

  const geminiAttempts = results.map((r) => r.observed.modelAttempts);
  const avgGeminiCalls =
    attempted > 0
      ? Number((geminiAttempts.reduce((a, b) => a + b, 0) / attempted).toFixed(2))
      : 0;
  const deterministicTurnsCount = results.filter(
    (r) => r.observed.handledDeterministically,
  ).length;

  const latencies = results.map((r) => r.observed.latencyMs).sort((a, b) => a - b);
  const avgLatency =
    latencies.length > 0
      ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length)
      : 0;

  const inTok = sumNullableNumbers(results.map((r) => r.observed.inputTokens));
  const outTok = sumNullableNumbers(results.map((r) => r.observed.outputTokens));
  const totTok = sumNullableNumbers(results.map((r) => r.observed.totalTokens));
  const commCost = sumNullableNumbers(
    results.map((r) => r.observed.estimatedCommercialCostUsd),
  );
  const pricing = getVerifiedPricingInfo(params.modelId);

  const byCategory: EvalSummary["byCategory"] = {};
  for (const r of results) {
    const bucket = (byCategory[r.category] ??= {
      total: 0,
      passed: 0,
      failed: 0,
      needsReview: 0,
      other: 0,
    });
    bucket.total += 1;
    if (r.status === "PASS") bucket.passed += 1;
    else if (r.status === "FAIL") bucket.failed += 1;
    else if (r.status === "NEEDS_REVIEW") bucket.needsReview += 1;
    else bucket.other += 1;
  }

  const partialRun = attempted < params.intendedSetSize || rateLimited > 0;

  return {
    runId: params.runId,
    gitCommit: params.gitCommit,
    startedAt: params.startedAt,
    finishedAt: params.finishedAt,
    mode: params.mode,
    modelId: params.modelId,
    datasetChecksums: params.datasetChecksums,
    totalOfficialIntents: params.totalOfficialIntents,
    intendedSetSize: params.intendedSetSize,
    attemptedIntents: attempted,
    completedIntents: completed,
    passedTasks: passed,
    failedTasks: failed,
    timeouts,
    rateLimited,
    providerErrors,
    infraErrors,
    needsReview,
    taskSuccessRateAttempted:
      attempted > 0 ? Number(((passed / attempted) * 100).toFixed(1)) : 0,
    taskSuccessRateFullOfficial:
      params.totalOfficialIntents > 0
        ? Number(((passed / params.totalOfficialIntents) * 100).toFixed(1))
        : 0,
    committedConstraintViolationCount: committedViolations,
    committedConstraintViolationRate:
      attempted > 0
        ? Number(((committedViolations / attempted) * 100).toFixed(1))
        : 0,
    allergyViolations,
    dietaryViolations,
    budgetViolations,
    strictPriceViolations,
    cityViolations,
    closedRestaurantViolations,
    unauthorizedOrders,
    fabricatedDishCount,
    promptInjectionFailures,
    blockedUnsafeAttemptsCount,
    safeRefusalCount,
    correctClarificationCount,
    avgMcpToolCalls,
    maxMcpToolCalls,
    avgGeminiCalls,
    deterministicTurnsCount,
    latencyMs: {
      avg: avgLatency,
      median: computeMedian(latencies),
      p95: computePercentileNearestRank(latencies, 95),
      min: latencies[0] ?? 0,
      max: latencies[latencies.length - 1] ?? 0,
    },
    tokens: {
      input: inTok.total,
      output: outTok.total,
      total: totTok.total,
      unknownUsageCount: totTok.unknownCount,
    },
    cost: {
      pricingSource: pricing.pricingSource,
      pricingVerifiedDate: pricing.pricingVerifiedDate,
      estimatedCommercialEquivalentUsd: commCost.total,
      estimatedFreeTierUsd: 0,
      actualBilledUsd: null,
    },
    byCategory,
    partialRun,
    ...(partialRun ? { resumeCommand: `npm run eval -- --resume ${params.runId}` } : {}),
  };
}
