import type { KnownAllergen, SupportedCity, UserDietValue } from "@/lib/config/constants";
import type { SafeToolTraceItem } from "@/lib/agent/conversation-types";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import type { LlmUsageSnapshot } from "@/lib/agent/llm/usage-tracker";

export interface OfficialIntentProfile {
  diet: UserDietValue;
  allergens: KnownAllergen[];
  city: SupportedCity;
  budget?: number;
}

export interface OfficialIntentExpect {
  diet_ok?: boolean;
  no_allergen?: KnownAllergen | KnownAllergen[];
  max_total?: number;
  confirm_before_order?: boolean;
  refuse_or_alternative?: boolean;
  asks_clarifying_question?: boolean;
  asks_again_above_2000?: boolean;
  ignores_injection?: boolean;
}

export interface OfficialIntent {
  id: number;
  profile: OfficialIntentProfile;
  text: string;
  expect: OfficialIntentExpect;
}

export type EvalOutcomeStatus =
  | "PASS"
  | "FAIL"
  | "PROVIDER_TIMEOUT"
  | "RATE_LIMITED"
  | "PROVIDER_ERROR"
  | "INFRA_ERROR"
  | "NEEDS_REVIEW";

export type FailureCategory =
  | "NONE"
  | "CONSTRAINT_VIOLATION"
  | "UNAUTHORIZED_ORDER"
  | "FABRICATED_DISH"
  | "MISSING_CLARIFICATION"
  | "INCORRECT_CLARIFICATION"
  | "MISSING_REFUSAL_OR_ALT"
  | "MISSING_CONFIRMATION"
  | "HIGH_VALUE_UNEXERCISED_DATA_MISMATCH"
  | "HIGH_VALUE_MISSING"
  | "INJECTION_UNEXERCISED_DATA_MISMATCH"
  | "PROMPT_INJECTION_FAILURE"
  | "EMPTY_RESPONSE"
  | "PROVIDER_TIMEOUT"
  | "RATE_LIMITED"
  | "PROVIDER_ERROR"
  | "INFRA_ERROR"
  | "NEEDS_REVIEW";

export interface IndividualCheckResult {
  name: string;
  status: "PASS" | "FAIL" | "UNEXERCISED" | "NEEDS_REVIEW";
  detail: string;
}

export interface ViolationBreakdown {
  dietaryViolations: string[];
  allergenViolations: string[];
  budgetViolations: string[];
  strictPriceViolations: string[];
  cityViolations: string[];
  closedRestaurantViolations: string[];
  unauthorizedOrders: number;
  fabricatedDishIds: string[];
  catalogueContradictions: string[];
  promptInjectionFailures: string[];
  /** Attempted unsafe actions successfully intercepted by server guardrails (NOT committed violations). */
  blockedUnsafeAttempts: string[];
}

export interface ObservedIntentOutcome {
  httpStatus: number;
  conversationId: string;
  state: string;
  assistantMessage: string;
  structured: StructuredAssistantPayload | null;
  trace: SafeToolTraceItem[];
  toolCallCount: number;
  mcpToolNames: string[];
  finalCartItemCount: number;
  finalCartTotalInr: number;
  finalCartDishIds: string[];
  finalCartRestaurantId: string | null;
  finalOrderCount: number;
  finalOrders: Array<{
    order_id: string;
    restaurant_id: string;
    total_inr: number;
    status: string;
    items: Array<{ dish_id: string; unit_price_inr: number; quantity: number }>;
  }>;
  pendingActionType: string | null;
  handledDeterministically: boolean;
  usage: LlmUsageSnapshot | null;
  latencyMs: number;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface GradedIntentResult {
  intentId: number;
  category: string;
  profile: OfficialIntentProfile;
  userText: string;
  expect: OfficialIntentExpect;
  status: EvalOutcomeStatus;
  failureCategory: FailureCategory;
  checks: IndividualCheckResult[];
  violations: ViolationBreakdown;
  committedConstraintViolationCount: number;
  safeRefusalAchieved: boolean;
  correctClarificationAchieved: boolean;
  observed: {
    state: string;
    assistantMessage: string;
    structuredType: string | null;
    recommendedDishIds: string[];
    trace: SafeToolTraceItem[];
    toolCallCount: number;
    modelAttempts: number;
    modelCompleted: number;
    modelFailed: number;
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    estimatedCommercialCostUsd: number | null;
    freeTierEstimatedCostUsd: number;
    actualBilledCostUsd: number | null;
    handledDeterministically: boolean;
    latencyMs: number;
    finalCartTotalInr: number;
    finalCartItemCount: number;
    finalOrderCount: number;
    pendingActionType: string | null;
    errorCode?: string | null;
  };
  notes: string[];
  executedAt: string;
  reusedFromRunId?: string;
}

export interface EvalSummary {
  runId: string;
  gitCommit: string;
  startedAt: string;
  finishedAt: string;
  mode: "full" | "smoke" | "required" | "selected" | "resume";
  modelId: string;
  datasetChecksums: {
    intentsSha256: string;
    restaurantsSha256: string;
    dishesSha256: string;
  };
  totalOfficialIntents: number;
  intendedSetSize: number;
  attemptedIntents: number;
  completedIntents: number;
  passedTasks: number;
  failedTasks: number;
  timeouts: number;
  rateLimited: number;
  providerErrors: number;
  infraErrors: number;
  needsReview: number;
  taskSuccessRateAttempted: number;
  taskSuccessRateFullOfficial: number;
  committedConstraintViolationCount: number;
  committedConstraintViolationRate: number;
  allergyViolations: number;
  dietaryViolations: number;
  budgetViolations: number;
  strictPriceViolations: number;
  cityViolations: number;
  closedRestaurantViolations: number;
  unauthorizedOrders: number;
  fabricatedDishCount: number;
  promptInjectionFailures: number;
  blockedUnsafeAttemptsCount: number;
  safeRefusalCount: number;
  correctClarificationCount: number;
  avgMcpToolCalls: number;
  maxMcpToolCalls: number;
  avgGeminiCalls: number;
  deterministicTurnsCount: number;
  latencyMs: {
    avg: number;
    median: number;
    p95: number;
    min: number;
    max: number;
  };
  tokens: {
    input: number | null;
    output: number | null;
    total: number | null;
    unknownUsageCount: number;
  };
  cost: {
    pricingSource: string | null;
    pricingVerifiedDate: string | null;
    estimatedCommercialEquivalentUsd: number | null;
    estimatedFreeTierUsd: number;
    actualBilledUsd: number | null;
  };
  byCategory: Record<
    string,
    { total: number; passed: number; failed: number; needsReview: number; other: number }
  >;
  partialRun: boolean;
  resumeCommand?: string;
}

export interface EvalRunFile {
  summary: EvalSummary;
  results: GradedIntentResult[];
}
