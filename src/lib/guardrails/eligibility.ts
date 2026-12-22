import type {
  DishVegTypeValue,
  KnownAllergen,
  UserDietValue,
} from "@/lib/config/constants";
import { checkDishAllergens } from "@/lib/guardrails/allergens";
import { isDishDietCompatible } from "@/lib/guardrails/diet";

export type EligibilityReasonCode =
  | "RESTAURANT_CLOSED"
  | "DIET_VIOLATION"
  | "ALLERGEN_CONFLICT"
  | "PRICE_ABOVE_MAX"
  | "PRICE_BELOW_MIN"
  | "SPICE_ABOVE_MAX"
  | "SPICE_BELOW_MIN"
  | "RATING_BELOW_MIN"
  | "ETA_EXCEEDED";

export interface DishEligibilityInput {
  vegType: DishVegTypeValue;
  jainFriendly: boolean;
  allergens: unknown;
  priceInr: number;
  spiceLevel: number;
  rating: number;
  etaMinutes: number;
  restaurantIsOpen: boolean;
}

export interface DishEligibilityContext {
  effectiveDiet: UserDietValue;
  excludedAllergens: readonly KnownAllergen[];
  requireOpenRestaurant: boolean;
  minPriceInr?: number;
  maxPriceInr?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  minRating?: number;
  maxEtaMinutes?: number;
}

export interface DishEligibilityResult {
  eligible: boolean;
  dietCompatible: boolean;
  allergenCompatible: boolean;
  allergenConflicts: string[];
  allergenNote: string;
  reasons: EligibilityReasonCode[];
}

/**
 * Evaluates ALL active constraints simultaneously against one individual dish.
 * Never combines price from one dish with allergen eligibility from another.
 */
export function evaluateDishEligibility(
  dish: DishEligibilityInput,
  ctx: DishEligibilityContext,
): DishEligibilityResult {
  const reasons: EligibilityReasonCode[] = [];

  if (ctx.requireOpenRestaurant && !dish.restaurantIsOpen) {
    reasons.push("RESTAURANT_CLOSED");
  }

  const dietCompatible = isDishDietCompatible({
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    diet: ctx.effectiveDiet,
  });
  if (!dietCompatible) {
    reasons.push("DIET_VIOLATION");
  }

  const allergenResult = checkDishAllergens(
    dish.allergens,
    ctx.excludedAllergens,
  );
  if (!allergenResult.compatible) {
    reasons.push("ALLERGEN_CONFLICT");
  }

  if (ctx.minPriceInr !== undefined && dish.priceInr < ctx.minPriceInr) {
    reasons.push("PRICE_BELOW_MIN");
  }
  if (ctx.maxPriceInr !== undefined && dish.priceInr > ctx.maxPriceInr) {
    reasons.push("PRICE_ABOVE_MAX");
  }
  if (ctx.minSpiceLevel !== undefined && dish.spiceLevel < ctx.minSpiceLevel) {
    reasons.push("SPICE_BELOW_MIN");
  }
  if (ctx.maxSpiceLevel !== undefined && dish.spiceLevel > ctx.maxSpiceLevel) {
    reasons.push("SPICE_ABOVE_MAX");
  }
  if (ctx.minRating !== undefined && dish.rating < ctx.minRating) {
    reasons.push("RATING_BELOW_MIN");
  }
  if (ctx.maxEtaMinutes !== undefined && dish.etaMinutes > ctx.maxEtaMinutes) {
    reasons.push("ETA_EXCEEDED");
  }

  return {
    eligible: reasons.length === 0,
    dietCompatible,
    allergenCompatible: allergenResult.compatible,
    allergenConflicts: allergenResult.conflicts,
    allergenNote: allergenResult.safetyNote,
    reasons,
  };
}
