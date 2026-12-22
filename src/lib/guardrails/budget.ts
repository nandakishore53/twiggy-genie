/**
 * Returns the strictest active budget ceiling in integer INR.
 * Never introduces an artificial default limit when all budgets are omitted.
 */
export function resolveEffectiveMaxBudget(params: {
  profileBudgetInr?: number | null;
  sessionMaxTotalInr?: number | null;
  explicitMaxPriceInr?: number | null;
}): number | null {
  const candidates: number[] = [];
  if (
    typeof params.profileBudgetInr === "number" &&
    params.profileBudgetInr > 0
  ) {
    candidates.push(params.profileBudgetInr);
  }
  if (
    typeof params.sessionMaxTotalInr === "number" &&
    params.sessionMaxTotalInr > 0
  ) {
    candidates.push(params.sessionMaxTotalInr);
  }
  if (
    typeof params.explicitMaxPriceInr === "number" &&
    params.explicitMaxPriceInr > 0
  ) {
    candidates.push(params.explicitMaxPriceInr);
  }
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

export interface BudgetCheckResult {
  allowed: boolean;
  unitPriceInr: number;
  quantity: number;
  lineSubtotalInr: number;
  currentCartSubtotalInr: number;
  projectedTotalInr: number;
  maxBudgetInr: number | null;
  remainingBudgetBeforeInr: number | null;
  remainingBudgetAfterInr: number | null;
}

/**
 * Reusable budget check distinguishing individual dish price, quantity-adjusted
 * line subtotal, remaining cart budget, and total order budget.
 * v1 has zero delivery fee and zero tax.
 */
export function evaluateBudget(params: {
  unitPriceInr: number;
  quantity: number;
  currentCartSubtotalInr?: number;
  maxBudgetInr: number | null;
}): BudgetCheckResult {
  const currentCartSubtotalInr = params.currentCartSubtotalInr ?? 0;
  const lineSubtotalInr = params.unitPriceInr * params.quantity;
  const projectedTotalInr = currentCartSubtotalInr + lineSubtotalInr;

  if (params.maxBudgetInr === null) {
    return {
      allowed: true,
      unitPriceInr: params.unitPriceInr,
      quantity: params.quantity,
      lineSubtotalInr,
      currentCartSubtotalInr,
      projectedTotalInr,
      maxBudgetInr: null,
      remainingBudgetBeforeInr: null,
      remainingBudgetAfterInr: null,
    };
  }

  return {
    allowed: projectedTotalInr <= params.maxBudgetInr,
    unitPriceInr: params.unitPriceInr,
    quantity: params.quantity,
    lineSubtotalInr,
    currentCartSubtotalInr,
    projectedTotalInr,
    maxBudgetInr: params.maxBudgetInr,
    remainingBudgetBeforeInr: params.maxBudgetInr - currentCartSubtotalInr,
    remainingBudgetAfterInr: params.maxBudgetInr - projectedTotalInr,
  };
}
