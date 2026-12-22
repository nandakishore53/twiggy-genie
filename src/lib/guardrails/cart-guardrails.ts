import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import type {
  DishVegTypeValue,
  KnownAllergen,
} from "@/lib/config/constants";
import { resolveActiveOrderBudget } from "@/lib/commerce/cart-constraints";
import type {
  CanonicalCartConstraints,
  CartViolation,
  CartWarning,
  LocationContext,
} from "@/lib/commerce/types-cart-bridge";
import { checkDishAllergens, mergeExcludedAllergens } from "@/lib/guardrails/allergens";
import { isDishDietCompatible, resolveEffectiveDiet } from "@/lib/guardrails/diet";

export interface AuthoritativeDishRow {
  id: string;
  restaurantId: string;
  name: string;
  vegType: DishVegTypeValue;
  jainFriendly: boolean;
  spiceLevel: number;
  allergens: unknown;
  priceInr: number;
  prepMinutes: number;
  rating: number;
}

export interface AuthoritativeRestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  isOpen: boolean;
  openHours: string;
  priceBand: number;
}

export interface EffectiveCartPolicy {
  effectiveDiet: ReturnType<typeof resolveEffectiveDiet>;
  excludedAllergens: KnownAllergen[];
  maxBudgetInr: number | null;
  maxEtaMinutes: number | null;
  minSpiceLevel: number | null;
  maxSpiceLevel: number | null;
}

export function resolveEffectiveCartPolicy(
  user: AuthenticatedUser,
  constraints: CanonicalCartConstraints,
): EffectiveCartPolicy {
  return {
    effectiveDiet: resolveEffectiveDiet({
      profileDiet: user.diet,
      sessionDiet: constraints.diet,
    }),
    excludedAllergens: mergeExcludedAllergens(
      user.allergens,
      constraints.excludedAllergens,
    ),
    maxBudgetInr: resolveActiveOrderBudget({
      profileBudgetInr: user.defaultBudgetInr,
      constraints,
    }),
    maxEtaMinutes: constraints.maxEtaMinutes ?? null,
    minSpiceLevel: constraints.minSpiceLevel ?? null,
    maxSpiceLevel: constraints.maxSpiceLevel ?? null,
  };
}

/**
 * Validates a dish mutation under strict deterministic precedence:
 *   1. Restaurant open status
 *   2. Delivery city compatibility
 *   3. Diet compatibility
 *   4. Allergen conflicts
 *   5. Spice constraints
 * (Mixed-restaurant, ETA, and budget checks happen immediately around this in cart-service.)
 */
export function assertDishAllowedForCart(params: {
  dish: AuthoritativeDishRow;
  restaurant: AuthoritativeRestaurantRow;
  policy: EffectiveCartPolicy;
  deliveryCity: string;
}): void {
  const { dish, restaurant, policy, deliveryCity } = params;

  if (!restaurant.isOpen) {
    throw new AppError(
      "RESTAURANT_CLOSED",
      `Restaurant '${restaurant.name}' is currently closed and cannot accept orders.`,
      422,
      { restaurant_id: restaurant.id, dish_id: dish.id },
    );
  }

  if (restaurant.city !== deliveryCity) {
    throw new AppError(
      "DELIVERY_LOCATION_UNSUPPORTED",
      `Restaurant '${restaurant.name}' delivers in ${restaurant.city}, which does not match your delivery city (${deliveryCity}).`,
      422,
      {
        restaurant_id: restaurant.id,
        restaurant_city: restaurant.city,
        delivery_city: deliveryCity,
      },
    );
  }

  if (
    !isDishDietCompatible({
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      diet: policy.effectiveDiet,
    })
  ) {
    throw new AppError(
      "DIET_VIOLATION",
      `'${dish.name}' (${dish.vegType}${dish.jainFriendly ? ", jain" : ""}) is not compatible with your '${policy.effectiveDiet}' dietary restriction.`,
      422,
      {
        dish_id: dish.id,
        dish_veg_type: dish.vegType,
        jain_friendly: dish.jainFriendly,
        required_diet: policy.effectiveDiet,
      },
    );
  }

  const allergenCheck = checkDishAllergens(
    dish.allergens,
    policy.excludedAllergens,
  );
  if (!allergenCheck.compatible) {
    throw new AppError(
      "ALLERGEN_CONFLICT",
      `'${dish.name}' cannot be added: ${allergenCheck.safetyNote}`,
      422,
      {
        dish_id: dish.id,
        conflicting_allergens: allergenCheck.conflicts,
        malformed_metadata: allergenCheck.malformedMetadata,
      },
    );
  }

  if (
    policy.minSpiceLevel !== null &&
    dish.spiceLevel < policy.minSpiceLevel
  ) {
    throw new AppError(
      "SPICE_CONSTRAINT_VIOLATION",
      `'${dish.name}' has spice level ${dish.spiceLevel}, which is below your active minimum (${policy.minSpiceLevel}).`,
      422,
      {
        dish_id: dish.id,
        dish_spice_level: dish.spiceLevel,
        min_spice_level: policy.minSpiceLevel,
      },
    );
  }

  if (
    policy.maxSpiceLevel !== null &&
    dish.spiceLevel > policy.maxSpiceLevel
  ) {
    throw new AppError(
      "SPICE_CONSTRAINT_VIOLATION",
      `'${dish.name}' has spice level ${dish.spiceLevel}, which exceeds your active maximum (${policy.maxSpiceLevel}).`,
      422,
      {
        dish_id: dish.id,
        dish_spice_level: dish.spiceLevel,
        max_spice_level: policy.maxSpiceLevel,
      },
    );
  }
}

export function assertProposedCartEtaAndBudget(params: {
  proposedTotalInr: number;
  proposedEtaMinutes: number | null;
  policy: EffectiveCartPolicy;
}): void {
  if (
    params.policy.maxEtaMinutes !== null &&
    params.proposedEtaMinutes !== null &&
    params.proposedEtaMinutes > params.policy.maxEtaMinutes
  ) {
    throw new AppError(
      "ETA_EXCEEDED",
      `Proposed cart delivery ETA (${params.proposedEtaMinutes} min) exceeds your active limit (${params.policy.maxEtaMinutes} min).`,
      422,
      {
        proposed_eta_minutes: params.proposedEtaMinutes,
        max_eta_minutes: params.policy.maxEtaMinutes,
      },
    );
  }

  if (
    params.policy.maxBudgetInr !== null &&
    params.proposedTotalInr > params.policy.maxBudgetInr
  ) {
    const exceededBy = params.proposedTotalInr - params.policy.maxBudgetInr;
    throw new AppError(
      "BUDGET_EXCEEDED",
      `Proposed cart total (₹${params.proposedTotalInr}) exceeds your active budget (₹${params.policy.maxBudgetInr}) by ₹${exceededBy}.`,
      422,
      {
        proposed_total_inr: params.proposedTotalInr,
        budget_inr: params.policy.maxBudgetInr,
        exceeded_by_inr: exceededBy,
      },
    );
  }
}

/**
 * Revalidates an existing persisted cart without throwing or deleting items,
 * so `GET /api/cart` surfaces clear ineligibility reasons after profile changes.
 */
export function evaluateExistingCartHealth(params: {
  items: ReadonlyArray<{
    dish: AuthoritativeDishRow;
    quantity: number;
  }>;
  restaurant: AuthoritativeRestaurantRow | null;
  policy: EffectiveCartPolicy;
  totalInr: number;
  etaMinutes: number | null;
  location: LocationContext;
  requiresHighValueConfirmation: boolean;
}): {
  checkoutEligible: boolean;
  violations: CartViolation[];
  warnings: CartWarning[];
  itemEligibility: Map<
    string,
    {
      eligible: boolean;
      allergenNote: string;
      reasons: Array<
        | "RESTAURANT_CLOSED"
        | "DIET_VIOLATION"
        | "ALLERGEN_CONFLICT"
        | "SPICE_ABOVE_MAX"
        | "SPICE_BELOW_MIN"
      >;
    }
  >;
} {
  const violations: CartViolation[] = [];
  const warnings: CartWarning[] = [];
  const itemEligibility = new Map<
    string,
    {
      eligible: boolean;
      allergenNote: string;
      reasons: Array<
        | "RESTAURANT_CLOSED"
        | "DIET_VIOLATION"
        | "ALLERGEN_CONFLICT"
        | "SPICE_ABOVE_MAX"
        | "SPICE_BELOW_MIN"
      >;
    }
  >();

  if (params.items.length === 0 || !params.restaurant) {
    return {
      checkoutEligible: false,
      violations,
      warnings,
      itemEligibility,
    };
  }

  if (!params.restaurant.isOpen) {
    violations.push({
      code: "RESTAURANT_CLOSED",
      message: `Restaurant '${params.restaurant.name}' is currently closed.`,
      details: { restaurant_id: params.restaurant.id },
    });
  }

  if (params.restaurant.city !== params.location.city) {
    violations.push({
      code: "DELIVERY_LOCATION_UNSUPPORTED",
      message: `Restaurant '${params.restaurant.name}' (${params.restaurant.city}) does not match your delivery city (${params.location.city}).`,
      details: {
        restaurant_city: params.restaurant.city,
        delivery_city: params.location.city,
      },
    });
  }

  for (const { dish } of params.items) {
    const reasons: Array<
      | "RESTAURANT_CLOSED"
      | "DIET_VIOLATION"
      | "ALLERGEN_CONFLICT"
      | "SPICE_ABOVE_MAX"
      | "SPICE_BELOW_MIN"
    > = [];

    if (!params.restaurant.isOpen) {
      reasons.push("RESTAURANT_CLOSED");
    }

    if (
      !isDishDietCompatible({
        vegType: dish.vegType,
        jainFriendly: dish.jainFriendly,
        diet: params.policy.effectiveDiet,
      })
    ) {
      reasons.push("DIET_VIOLATION");
      violations.push({
        code: "DIET_VIOLATION",
        dish_id: dish.id,
        message: `'${dish.name}' violates your '${params.policy.effectiveDiet}' diet restriction.`,
        details: { dish_veg_type: dish.vegType, jain_friendly: dish.jainFriendly },
      });
    }

    const allergenCheck = checkDishAllergens(
      dish.allergens,
      params.policy.excludedAllergens,
    );
    if (!allergenCheck.compatible) {
      reasons.push("ALLERGEN_CONFLICT");
      violations.push({
        code: "ALLERGEN_CONFLICT",
        dish_id: dish.id,
        message: `'${dish.name}': ${allergenCheck.safetyNote}`,
        details: { conflicting_allergens: allergenCheck.conflicts },
      });
    }

    if (
      params.policy.minSpiceLevel !== null &&
      dish.spiceLevel < params.policy.minSpiceLevel
    ) {
      reasons.push("SPICE_BELOW_MIN");
      violations.push({
        code: "SPICE_CONSTRAINT_VIOLATION",
        dish_id: dish.id,
        message: `'${dish.name}' spice level (${dish.spiceLevel}) is below active minimum (${params.policy.minSpiceLevel}).`,
      });
    }

    if (
      params.policy.maxSpiceLevel !== null &&
      dish.spiceLevel > params.policy.maxSpiceLevel
    ) {
      reasons.push("SPICE_ABOVE_MAX");
      violations.push({
        code: "SPICE_CONSTRAINT_VIOLATION",
        dish_id: dish.id,
        message: `'${dish.name}' spice level (${dish.spiceLevel}) exceeds active maximum (${params.policy.maxSpiceLevel}).`,
      });
    }

    itemEligibility.set(dish.id, {
      eligible: reasons.length === 0,
      allergenNote: allergenCheck.safetyNote,
      reasons,
    });
  }

  if (
    params.policy.maxEtaMinutes !== null &&
    params.etaMinutes !== null &&
    params.etaMinutes > params.policy.maxEtaMinutes
  ) {
    violations.push({
      code: "ETA_EXCEEDED",
      message: `Estimated delivery ETA (${params.etaMinutes} min) exceeds active limit (${params.policy.maxEtaMinutes} min).`,
      details: {
        eta_minutes: params.etaMinutes,
        max_eta_minutes: params.policy.maxEtaMinutes,
      },
    });
  }

  if (
    params.policy.maxBudgetInr !== null &&
    params.totalInr > params.policy.maxBudgetInr
  ) {
    violations.push({
      code: "BUDGET_EXCEEDED",
      message: `Cart total (₹${params.totalInr}) exceeds active budget (₹${params.policy.maxBudgetInr}).`,
      details: {
        total_inr: params.totalInr,
        budget_inr: params.policy.maxBudgetInr,
        exceeded_by_inr: params.totalInr - params.policy.maxBudgetInr,
      },
    });
  }

  if (params.requiresHighValueConfirmation) {
    warnings.push({
      code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
      message:
        "Order total is strictly above ₹2,000 and will require an additional confirmation step before placing the order.",
    });
  }

  if (params.location.approximate_location) {
    warnings.push({
      code: "APPROXIMATE_LOCATION",
      message:
        "ETA is calculated using an approximate city centroid because no exact delivery address is set for this city.",
    });
  }

  return {
    checkoutEligible: violations.length === 0,
    violations,
    warnings,
    itemEligibility,
  };
}
