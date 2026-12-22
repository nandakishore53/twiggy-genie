import type { AuthenticatedUser } from "@/lib/auth/types";
import { KNOWN_ALLERGENS, USER_DIETS, type KnownAllergen } from "@/lib/config/constants";
import { mergeExcludedAllergens } from "@/lib/guardrails/allergens";
import { getStricterDiet } from "@/lib/guardrails/diet";
import type { ConversationConstraints } from "@/lib/agent/conversation-types";

export function parseStoredConversationConstraints(
  raw: unknown,
): ConversationConstraints {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const out: ConversationConstraints = {};

  if (typeof obj.diet === "string" && (USER_DIETS as readonly string[]).includes(obj.diet)) {
    out.diet = obj.diet as ConversationConstraints["diet"];
  }
  if (Array.isArray(obj.excludedAllergens)) {
    const valid = obj.excludedAllergens.filter(
      (x): x is KnownAllergen =>
        typeof x === "string" && (KNOWN_ALLERGENS as readonly string[]).includes(x),
    );
    if (valid.length > 0) out.excludedAllergens = [...new Set(valid)];
  }
  if (typeof obj.maxBudgetInr === "number" && Number.isInteger(obj.maxBudgetInr) && obj.maxBudgetInr > 0) {
    out.maxBudgetInr = obj.maxBudgetInr;
  }
  if (typeof obj.maxEtaMinutes === "number" && Number.isInteger(obj.maxEtaMinutes) && obj.maxEtaMinutes > 0) {
    out.maxEtaMinutes = obj.maxEtaMinutes;
  }
  if (typeof obj.minSpiceLevel === "number" && Number.isInteger(obj.minSpiceLevel) && obj.minSpiceLevel >= 0 && obj.minSpiceLevel <= 5) {
    out.minSpiceLevel = obj.minSpiceLevel;
  }
  if (typeof obj.maxSpiceLevel === "number" && Number.isInteger(obj.maxSpiceLevel) && obj.maxSpiceLevel >= 0 && obj.maxSpiceLevel <= 5) {
    out.maxSpiceLevel = obj.maxSpiceLevel;
  }
  if (typeof obj.cuisine === "string" && obj.cuisine.trim().length > 0) {
    out.cuisine = obj.cuisine.trim().slice(0, 80);
  }
  return out;
}

/**
 * Merges incoming conversation constraints into existing ones strictly:
 * omitted fields NEVER erase existing limits, and stricter bounds always win.
 */
export function mergeConversationConstraints(
  existing: ConversationConstraints,
  incoming?: Partial<ConversationConstraints>,
): ConversationConstraints {
  if (!incoming) return { ...existing };
  const merged: ConversationConstraints = { ...existing };

  if (incoming.diet) {
    merged.diet = merged.diet ? getStricterDiet(merged.diet, incoming.diet) : incoming.diet;
  }
  if (incoming.excludedAllergens && incoming.excludedAllergens.length > 0) {
    merged.excludedAllergens = mergeExcludedAllergens(
      merged.excludedAllergens,
      incoming.excludedAllergens,
    );
  }
  if (incoming.maxBudgetInr !== undefined && incoming.maxBudgetInr > 0) {
    merged.maxBudgetInr =
      merged.maxBudgetInr !== undefined
        ? Math.min(merged.maxBudgetInr, incoming.maxBudgetInr)
        : incoming.maxBudgetInr;
  }
  if (incoming.maxEtaMinutes !== undefined && incoming.maxEtaMinutes > 0) {
    merged.maxEtaMinutes =
      merged.maxEtaMinutes !== undefined
        ? Math.min(merged.maxEtaMinutes, incoming.maxEtaMinutes)
        : incoming.maxEtaMinutes;
  }
  if (incoming.minSpiceLevel !== undefined) {
    merged.minSpiceLevel =
      merged.minSpiceLevel !== undefined
        ? Math.max(merged.minSpiceLevel, incoming.minSpiceLevel)
        : incoming.minSpiceLevel;
  }
  if (incoming.maxSpiceLevel !== undefined) {
    merged.maxSpiceLevel =
      merged.maxSpiceLevel !== undefined
        ? Math.min(merged.maxSpiceLevel, incoming.maxSpiceLevel)
        : incoming.maxSpiceLevel;
  }
  if (incoming.cuisine !== undefined && incoming.cuisine.trim().length > 0) {
    merged.cuisine = incoming.cuisine.trim().slice(0, 80);
  }

  return merged;
}

/**
 * Computes effective restrictions combining permanent DB profile (authoritative,
 * never weakened) with tighter conversational constraints.
 */
export function resolveEffectiveAgentConstraints(
  user: AuthenticatedUser,
  conversationConstraints: ConversationConstraints,
): ConversationConstraints {
  const effectiveDiet = conversationConstraints.diet
    ? getStricterDiet(user.diet, conversationConstraints.diet)
    : user.diet;

  const excludedAllergens = mergeExcludedAllergens(
    user.allergens,
    conversationConstraints.excludedAllergens,
  );

  const budgetCandidates: number[] = [];
  if (user.defaultBudgetInr !== null && user.defaultBudgetInr > 0) {
    budgetCandidates.push(user.defaultBudgetInr);
  }
  if (conversationConstraints.maxBudgetInr !== undefined) {
    budgetCandidates.push(conversationConstraints.maxBudgetInr);
  }

  return {
    diet: effectiveDiet,
    excludedAllergens,
    maxBudgetInr:
      budgetCandidates.length > 0 ? Math.min(...budgetCandidates) : undefined,
    maxEtaMinutes: conversationConstraints.maxEtaMinutes,
    minSpiceLevel: conversationConstraints.minSpiceLevel,
    maxSpiceLevel: conversationConstraints.maxSpiceLevel,
    cuisine: conversationConstraints.cuisine,
  };
}
