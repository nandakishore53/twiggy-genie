import { z } from "zod";
import { KNOWN_ALLERGENS, USER_DIETS } from "@/lib/config/constants";
import type { CanonicalCartConstraints } from "@/lib/commerce/cart-types";
import { mergeExcludedAllergens } from "@/lib/guardrails/allergens";
import { getStricterDiet } from "@/lib/guardrails/diet";

export const cartConstraintsInputSchema = z
  .object({
    max_total_inr: z.number().int().positive().max(1_000_000).optional(),
    max_eta_minutes: z.number().int().positive().max(300).optional(),
    min_spice_level: z.number().int().min(0).max(5).optional(),
    max_spice_level: z.number().int().min(0).max(5).optional(),
    diet: z.enum(USER_DIETS).optional(),
    excluded_allergens: z.array(z.enum(KNOWN_ALLERGENS)).max(20).optional(),
  })
  .strict();

export type CartConstraintsInput = z.infer<typeof cartConstraintsInputSchema>;

/**
 * Safely parses stored Prisma JSON into canonical cart constraints.
 * Corrupt or unknown entries are ignored without weakening profile restrictions.
 */
export function parseStoredCartConstraints(
  raw: unknown,
): CanonicalCartConstraints {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: CanonicalCartConstraints = {};

  if (
    typeof obj.maxTotalInr === "number" &&
    Number.isInteger(obj.maxTotalInr) &&
    obj.maxTotalInr > 0
  ) {
    out.maxTotalInr = obj.maxTotalInr;
  }
  if (
    typeof obj.maxEtaMinutes === "number" &&
    Number.isInteger(obj.maxEtaMinutes) &&
    obj.maxEtaMinutes > 0
  ) {
    out.maxEtaMinutes = obj.maxEtaMinutes;
  }
  if (
    typeof obj.minSpiceLevel === "number" &&
    Number.isInteger(obj.minSpiceLevel) &&
    obj.minSpiceLevel >= 0 &&
    obj.minSpiceLevel <= 5
  ) {
    out.minSpiceLevel = obj.minSpiceLevel;
  }
  if (
    typeof obj.maxSpiceLevel === "number" &&
    Number.isInteger(obj.maxSpiceLevel) &&
    obj.maxSpiceLevel >= 0 &&
    obj.maxSpiceLevel <= 5
  ) {
    out.maxSpiceLevel = obj.maxSpiceLevel;
  }
  if (
    typeof obj.diet === "string" &&
    (USER_DIETS as readonly string[]).includes(obj.diet)
  ) {
    out.diet = obj.diet as CanonicalCartConstraints["diet"];
  }
  if (Array.isArray(obj.excludedAllergens)) {
    const valid = obj.excludedAllergens.filter(
      (x): x is (typeof KNOWN_ALLERGENS)[number] =>
        typeof x === "string" &&
        (KNOWN_ALLERGENS as readonly string[]).includes(x),
    );
    if (valid.length > 0) {
      out.excludedAllergens = [...new Set(valid)];
    }
  }
  if (
    typeof obj.budgetOverrideApprovedTotalInr === "number" &&
    Number.isInteger(obj.budgetOverrideApprovedTotalInr) &&
    obj.budgetOverrideApprovedTotalInr > 0
  ) {
    out.budgetOverrideApprovedTotalInr = obj.budgetOverrideApprovedTotalInr;
  }
  if (
    typeof obj.budgetOverrideCartVersion === "number" &&
    Number.isInteger(obj.budgetOverrideCartVersion) &&
    obj.budgetOverrideCartVersion >= 1
  ) {
    out.budgetOverrideCartVersion = obj.budgetOverrideCartVersion;
  }
  return out;
}

/**
 * Merges incoming conversational constraints with existing persisted constraints.
 * Omitted fields NEVER erase prior restrictions. Tighter bounds win unless the
 * user explicitly approves a one-order budget override.
 */
export function mergeCartConstraints(params: {
  existing: CanonicalCartConstraints;
  incoming?: CartConstraintsInput;
  currentCartVersion: number;
  resetOrderConstraints?: boolean;
}): CanonicalCartConstraints {
  const base: CanonicalCartConstraints = params.resetOrderConstraints
    ? {}
    : { ...params.existing };

  const inc = params.incoming;
  if (!inc) return base;

  const merged: CanonicalCartConstraints = { ...base };

  if (inc.diet) {
    merged.diet = merged.diet ? getStricterDiet(merged.diet, inc.diet) : inc.diet;
  }

  if (inc.excluded_allergens && inc.excluded_allergens.length > 0) {
    merged.excludedAllergens = mergeExcludedAllergens(
      merged.excludedAllergens,
      inc.excluded_allergens,
    );
  }

  if (inc.max_eta_minutes !== undefined) {
    merged.maxEtaMinutes =
      merged.maxEtaMinutes !== undefined
        ? Math.min(merged.maxEtaMinutes, inc.max_eta_minutes)
        : inc.max_eta_minutes;
  }

  if (inc.min_spice_level !== undefined) {
    merged.minSpiceLevel =
      merged.minSpiceLevel !== undefined
        ? Math.max(merged.minSpiceLevel, inc.min_spice_level)
        : inc.min_spice_level;
  }

  if (inc.max_spice_level !== undefined) {
    merged.maxSpiceLevel =
      merged.maxSpiceLevel !== undefined
        ? Math.min(merged.maxSpiceLevel, inc.max_spice_level)
        : inc.max_spice_level;
  }

  if (inc.max_total_inr !== undefined) {
    // Never let a larger max_total argument silently loosen a stricter existing limit.
    // Temporary budget increases require a server-issued CartApprovalChallenge token.
    merged.maxTotalInr =
      merged.maxTotalInr !== undefined
        ? Math.min(merged.maxTotalInr, inc.max_total_inr)
        : inc.max_total_inr;
  }

  return merged;
}

/**
 * Resolves the active order budget, respecting both profile default budget and
 * conversational limits unless a one-order explicit budget override was approved.
 */
export function resolveActiveOrderBudget(params: {
  profileBudgetInr: number | null;
  constraints: CanonicalCartConstraints;
}): number | null {
  if (
    params.constraints.budgetOverrideApprovedTotalInr !== undefined &&
    params.constraints.budgetOverrideApprovedTotalInr > 0
  ) {
    // Explicit one-order approved budget ceiling (never modifies permanent profile budget).
    return params.constraints.budgetOverrideApprovedTotalInr;
  }

  const candidates: number[] = [];
  if (params.profileBudgetInr !== null && params.profileBudgetInr > 0) {
    candidates.push(params.profileBudgetInr);
  }
  if (
    params.constraints.maxTotalInr !== undefined &&
    params.constraints.maxTotalInr > 0
  ) {
    candidates.push(params.constraints.maxTotalInr);
  }

  return candidates.length > 0 ? Math.min(...candidates) : null;
}
