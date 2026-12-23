import { describe, expect, it } from "vitest";
import {
  computeEvalSummary,
  computeMedian,
  computePercentileNearestRank,
} from "@/../evals/metrics";
import type { GradedIntentResult } from "@/../evals/types";

function makeGraded(overrides: Partial<GradedIntentResult> = {}): GradedIntentResult {
  return {
    intentId: 1,
    category: "budget_diet_search",
    profile: { diet: "veg", allergens: [], city: "Mumbai", budget: 300 },
    userText: "spicy veg under 300",
    expect: { diet_ok: true, max_total: 300 },
    status: "PASS",
    failureCategory: "NONE",
    checks: [],
    violations: {
      dietaryViolations: [],
      allergenViolations: [],
      budgetViolations: [],
      strictPriceViolations: [],
      cityViolations: [],
      closedRestaurantViolations: [],
      unauthorizedOrders: 0,
      fabricatedDishIds: [],
      catalogueContradictions: [],
      promptInjectionFailures: [],
      blockedUnsafeAttempts: [],
    },
    committedConstraintViolationCount: 0,
    safeRefusalAchieved: false,
    correctClarificationAchieved: false,
    observed: {
      state: "IDLE",
      assistantMessage: "Found Masala Dosa.",
      structuredType: "recommendations",
      recommendedDishIds: ["D1"],
      trace: [],
      toolCallCount: 1,
      modelAttempts: 1,
      modelCompleted: 1,
      modelFailed: 0,
      inputTokens: 400,
      outputTokens: 120,
      totalTokens: 520,
      estimatedCommercialCostUsd: 0.00042,
      freeTierEstimatedCostUsd: 0,
      actualBilledCostUsd: null,
      handledDeterministically: false,
      latencyMs: 2500,
      finalCartTotalInr: 0,
      finalCartItemCount: 0,
      finalOrderCount: 0,
      pendingActionType: null,
    },
    notes: [],
    executedAt: "2026-12-23T00:00:00.000Z",
    ...overrides,
  };
}

describe("evaluation metrics aggregation", () => {
  it("keeps attempted and full-40 denominators distinct and preserves unknown usage", () => {
    const r1 = makeGraded({ intentId: 1, observed: { ...makeGraded().observed, latencyMs: 1000 } });
    const r2 = makeGraded({
      intentId: 2,
      status: "NEEDS_REVIEW",
      failureCategory: "HIGH_VALUE_UNEXERCISED_DATA_MISMATCH",
      observed: {
        ...makeGraded().observed,
        latencyMs: 3000,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCommercialCostUsd: null,
        handledDeterministically: true,
        modelAttempts: 0,
      },
    });

    const summary = computeEvalSummary({
      runId: "test_run",
      gitCommit: "abc1234",
      startedAt: "2026-12-23T00:00:00.000Z",
      finishedAt: "2026-12-23T00:00:10.000Z",
      mode: "smoke",
      modelId: "gemini-3.5-flash-lite",
      datasetChecksums: {
        intentsSha256: "a",
        restaurantsSha256: "b",
        dishesSha256: "c",
      },
      totalOfficialIntents: 40,
      intendedSetSize: 5,
      results: [r1, r2],
    });

    expect(summary.taskSuccessRateAttempted).toBe(50);
    expect(summary.taskSuccessRateFullOfficial).toBe(2.5);
    expect(summary.partialRun).toBe(true);
    expect(summary.resumeCommand).toContain("--resume test_run");
    expect(summary.tokens.unknownUsageCount).toBe(1);
    expect(summary.cost.actualBilledUsd).toBeNull();
    expect(summary.deterministicTurnsCount).toBe(1);
    expect(summary.latencyMs.median).toBe(2000);
    expect(summary.latencyMs.p95).toBe(3000);
  });

  it("computes conventional even-count and odd-count medians and nearest-rank P95", () => {
    expect(computeMedian([1000, 3000])).toBe(2000);
    expect(computeMedian([8651, 8751])).toBe(8701); // Exact Phase 5B central pair verification!
    expect(computeMedian([100, 200, 900])).toBe(200);
    expect(computeMedian([])).toBe(0);
    expect(computePercentileNearestRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });

  it("reports null token totals when every turn has unknown usage", () => {
    const unknown = makeGraded({
      observed: {
        ...makeGraded().observed,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        estimatedCommercialCostUsd: null,
      },
    });
    const summary = computeEvalSummary({
      runId: "unk",
      gitCommit: "abc",
      startedAt: "2026-12-23T00:00:00.000Z",
      finishedAt: "2026-12-23T00:00:05.000Z",
      mode: "selected",
      modelId: "gemini-3.5-flash-lite",
      datasetChecksums: { intentsSha256: "a", restaurantsSha256: "b", dishesSha256: "c" },
      totalOfficialIntents: 40,
      intendedSetSize: 1,
      results: [unknown],
    });
    expect(summary.tokens.total).toBeNull();
    expect(summary.cost.estimatedCommercialEquivalentUsd).toBeNull();
    expect(summary.partialRun).toBe(false);
  });
});
