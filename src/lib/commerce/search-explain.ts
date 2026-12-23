import { getDb } from "@/lib/db/client";
import type { KnownAllergen, UserDietValue } from "@/lib/config/constants";
import { checkDishAllergens } from "@/lib/guardrails/allergens";
import { getAllowedDishVegTypes } from "@/lib/guardrails/diet";
import { computeRouteMetrics } from "@/lib/geo/eta";

export interface ZeroSearchExplanation {
  reason:
    | "allergen_conflict"
    | "diet_conflict"
    | "budget_too_low"
    | "eta_too_tight"
    | "restaurant_closed"
    | "not_found";
  conflictingAllergens?: KnownAllergen[];
  minEligiblePriceInr?: number;
  minEligibleEtaMinutes?: number;
  suggestedFallbackQuery?: string;
  humanMessage: string;
}

const GENERIC_DISH_SUFFIXES = [
  "curry",
  "biryani",
  "dosa",
  "masala",
  "tikka",
  "fried rice",
  "noodles",
  "soup",
  "roll",
  "burger",
  "pizza",
  "thali",
  "paratha",
];

function extractFallbackCategory(query?: string): string | undefined {
  if (!query) return undefined;
  const lower = query.toLowerCase();
  for (const suffix of GENERIC_DISH_SUFFIXES) {
    if (lower.includes(suffix) && lower.trim() !== suffix) {
      return suffix;
    }
  }
  return undefined;
}

/**
 * Read-only diagnostic explaining WHY a search yielded 0 eligible items using
 * ONLY verified catalogue fields (never reads `Restaurant.description`).
 */
export async function explainZeroSearchResults(params: {
  city: string;
  userLat: number;
  userLng: number;
  query?: string;
  cuisine?: string;
  effectiveDiet: UserDietValue;
  excludedAllergens: readonly KnownAllergen[];
  maxPrice?: number;
  maxEtaMinutes?: number;
  minSpice?: number;
}): Promise<ZeroSearchExplanation> {
  const db = getDb();
  const q = params.query?.trim();
  const fallbackQuery = extractFallbackCategory(q);

  if (!q && !params.cuisine) {
    return {
      reason: "not_found",
      humanMessage:
        "No eligible dishes matched all of your active restrictions. Would you like to try a different cuisine or adjust a preference (never your diet or allergies)?",
    };
  }

  // Fetch matching dishes/restaurants strictly omitting Restaurant.description.
  const candidates = await db.dish.findMany({
    where: {
      restaurant: {
        city: params.city,
        ...(params.cuisine
          ? { cuisine: { contains: params.cuisine, mode: "insensitive" } }
          : {}),
      },
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { restaurant: { name: { contains: q, mode: "insensitive" } } },
              { restaurant: { cuisine: { contains: q, mode: "insensitive" } } },
            ],
          }
        : {}),
    },
    select: {
      name: true,
      vegType: true,
      jainFriendly: true,
      allergens: true,
      priceInr: true,
      prepMinutes: true,
      spiceLevel: true,
      restaurant: {
        select: { isOpen: true, lat: true, lng: true },
      },
    },
    take: 50,
  });

  if (candidates.length === 0) {
    return {
      reason: "not_found",
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: q
        ? `I couldn't find "${q}" at any open restaurant in ${params.city}. Would you like to browse similar dishes instead?`
        : `No ${params.cuisine ?? ""} dishes were found in ${params.city}. Would you like to explore another cuisine?`,
    };
  }

  const openOnly = candidates.filter((d) => d.restaurant.isOpen);
  if (openOnly.length === 0) {
    return {
      reason: "restaurant_closed",
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: `Matching restaurants for "${q ?? params.cuisine}" in ${params.city} are currently closed. Would you like me to check open alternatives?`,
    };
  }

  const allowedVeg = getAllowedDishVegTypes(params.effectiveDiet);
  const dietSafe = openOnly.filter(
    (d) =>
      allowedVeg.includes(d.vegType) &&
      (params.effectiveDiet !== "jain" || d.jainFriendly),
  );
  if (dietSafe.length === 0) {
    return {
      reason: "diet_conflict",
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: `Matching options for "${q ?? params.cuisine}" conflict with your ${params.effectiveDiet} diet restriction. Would you like me to find a ${params.effectiveDiet}-friendly alternative?`,
    };
  }

  const allergenConflicts = new Set<string>();
  const allergenSafe = dietSafe.filter((d) => {
    const check = checkDishAllergens(d.allergens, params.excludedAllergens);
    if (!check.compatible) {
      for (const h of check.conflicts) allergenConflicts.add(h);
      return false;
    }
    return true;
  });

  if (allergenSafe.length === 0 && allergenConflicts.size > 0) {
    const list = [...allergenConflicts].join(", ");
    const normQ = (q ?? "").toLowerCase().trim();
    const matchedCuisineRecord = Boolean(
      params.cuisine ||
        (normQ &&
          openOnly.some((d) =>
            // Check whether query matched a cuisine label rather than a specific dish name.
            !d.name.toLowerCase().includes(normQ),
          )),
    );
    const matchesSpecificDish = Boolean(
      normQ &&
        !params.cuisine &&
        openOnly.some((d) => d.name.toLowerCase().includes(normQ)),
    );

    // Never generalize an allergen across an entire cuisine (e.g. "Chinese contains soy").
    // Distinguish specific dish allergen metadata vs. zero eligible dishes for a cuisine search.
    if (matchesSpecificDish) {
      const subject = q!.charAt(0).toUpperCase() + q!.slice(1);
      const isPlural = /\b(?:dishes|options|items|noodles|prawns|shrimps|fries|pakoras|bhature|momos)\b/i.test(q!);
      const verb = isPlural ? "list" : "lists";
      const altNoun = fallbackQuery ?? "alternative";
      return {
        reason: "allergen_conflict",
        conflictingAllergens: [...allergenConflicts] as KnownAllergen[],
        suggestedFallbackQuery: fallbackQuery,
        humanMessage: `${subject} ${verb} ${list} as an allergen in the menu data, which conflicts with your ${list} restriction. Would you like me to look for a different ${altNoun}?`,
      };
    }

    const cuisineLabel = params.cuisine ?? (matchedCuisineRecord && q ? q.charAt(0).toUpperCase() + q.slice(1) : "matching");
    return {
      reason: "allergen_conflict",
      conflictingAllergens: [...allergenConflicts] as KnownAllergen[],
      suggestedFallbackQuery: undefined,
      humanMessage: `I couldn't find any eligible ${cuisineLabel} dishes in ${params.city} that match your ${list} restriction. Would you like me to suggest another cuisine?`,
    };
  }

  if (params.maxPrice !== undefined) {
    const prices = allergenSafe.map((d) => d.priceInr);
    const minPrice = prices.length > 0 ? Math.min(...prices) : undefined;
    if (minPrice !== undefined && minPrice > params.maxPrice) {
      return {
        reason: "budget_too_low",
        minEligiblePriceInr: minPrice,
        suggestedFallbackQuery: fallbackQuery,
        humanMessage: `Eligible ${q ?? params.cuisine ?? "dishes"} start at ₹${minPrice}, which is above your ₹${params.maxPrice} limit. Would you like to see cheaper options instead?`,
      };
    }
  }

  if (params.maxEtaMinutes !== undefined) {
    const etas = allergenSafe.map(
      (d) =>
        Math.ceil(d.prepMinutes) +
        computeRouteMetrics(
          { lat: params.userLat, lng: params.userLng },
          { lat: d.restaurant.lat, lng: d.restaurant.lng },
        ).travelMinutes,
    );
    const minEta = etas.length > 0 ? Math.min(...etas) : undefined;
    if (minEta !== undefined && minEta > params.maxEtaMinutes) {
      return {
        reason: "eta_too_tight",
        minEligibleEtaMinutes: minEta,
        suggestedFallbackQuery: fallbackQuery,
        humanMessage: `Eligible ${q ?? params.cuisine ?? "dishes"} take at least ~${minEta} min, which exceeds your ${params.maxEtaMinutes}-minute limit. Would you like faster alternatives?`,
      };
    }
  }

  return {
    reason: "not_found",
    suggestedFallbackQuery: fallbackQuery,
    humanMessage: `No eligible options matched all of your combined restrictions for "${q ?? params.cuisine}". Would you like me to check a different cuisine or preference (never your diet or allergies)?`,
  };
}
