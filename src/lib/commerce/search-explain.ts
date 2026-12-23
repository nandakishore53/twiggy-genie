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
    | "spice_mismatch"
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
 * Works for BOTH specific dish/cuisine queries AND broad exploratory searches!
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
  isHinglish?: boolean;
}): Promise<ZeroSearchExplanation> {
  const db = getDb();
  const q = params.query?.trim();
  const fallbackQuery = extractFallbackCategory(q);
  const hi = Boolean(params.isHinglish);

  // Fetch matching dishes/restaurants strictly omitting Restaurant.description.
  // For broad exploratory searches (no q & no cuisine), inspect the whole city catalog
  // so we can report the REAL limiting constraint (price, ETA, spice, allergen, diet).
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
    take: q || params.cuisine ? 50 : 600,
  });

  if (candidates.length === 0) {
    return {
      reason: "not_found",
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: q
        ? hi
          ? `${params.city} mein kisi open restaurant par "${q}" nahi mila. Kya main milte-julte safe options dikhaun?`
          : `I couldn't find "${q}" at any open restaurant in ${params.city}. Would you like to browse similar dishes instead?`
        : hi
          ? `${params.city} mein koi ${params.cuisine ?? ""} dish nahi mili. Kya main koi doosra cuisine dikhaun?`
          : `No ${params.cuisine ?? ""} dishes were found in ${params.city}. Would you like to explore another cuisine?`,
    };
  }

  const openOnly = candidates.filter((d) => d.restaurant.isOpen);
  if (openOnly.length === 0) {
    return {
      reason: "restaurant_closed",
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: hi
        ? `${params.city} mein "${q ?? params.cuisine ?? "matching"}" wale restaurants abhi band hain. Kya main khule hue alternatives dikhaun?`
        : `Matching restaurants for "${q ?? params.cuisine}" in ${params.city} are currently closed. Would you like me to check open alternatives?`,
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
      humanMessage: hi
        ? `"${q ?? params.cuisine ?? "Ye"}" options aapke ${params.effectiveDiet} diet restriction se match nahi karte. Kya main ${params.effectiveDiet}-friendly alternative dikhaun?`
        : `Matching options for "${q ?? params.cuisine}" conflict with your ${params.effectiveDiet} diet restriction. Would you like me to find a ${params.effectiveDiet}-friendly alternative?`,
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
    const matchesSpecificDish = Boolean(
      normQ &&
        !params.cuisine &&
        openOnly.some((d) => d.name.toLowerCase().includes(normQ)),
    );

    // Never generalize an allergen across an entire cuisine (e.g. "Chinese contains soy").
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

    const cuisineLabel =
      params.cuisine ??
      (q ? q.charAt(0).toUpperCase() + q.slice(1) : "matching");
    return {
      reason: "allergen_conflict",
      conflictingAllergens: [...allergenConflicts] as KnownAllergen[],
      suggestedFallbackQuery: undefined,
      humanMessage: hi
        ? `${params.city} mein aapke ${list} restriction ke saath koi eligible ${cuisineLabel} dish nahi mili. Kya main koi doosra cuisine suggest karoon?`
        : `I couldn't find any eligible ${cuisineLabel} dishes in ${params.city} that match your ${list} restriction. Would you like me to suggest another cuisine?`,
    };
  }

  const pricePool =
    params.maxPrice !== undefined
      ? allergenSafe.filter((d) => d.priceInr <= params.maxPrice!)
      : allergenSafe;

  if (params.maxPrice !== undefined && pricePool.length === 0) {
    const minPrice = Math.min(...allergenSafe.map((d) => d.priceInr));
    return {
      reason: "budget_too_low",
      minEligiblePriceInr: minPrice,
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: hi
        ? `Aapki active ₹${params.maxPrice} limit se upar options mil rahe hain — sabse sasta eligible option ₹${minPrice} ka hai. Kya main budget adjust karke dikhaun?`
        : `I found ${allergenSafe.length} eligible option${allergenSafe.length === 1 ? "" : "s"} matching your diet and allergy restrictions, and the cheapest costs ₹${minPrice} (above your active ₹${params.maxPrice} limit). Would you like to adjust your budget?`,
    };
  }

  const withEtas = pricePool.map((d) => ({
    ...d,
    etaMin:
      Math.ceil(d.prepMinutes) +
      computeRouteMetrics(
        { lat: params.userLat, lng: params.userLng },
        { lat: d.restaurant.lat, lng: d.restaurant.lng },
      ).travelMinutes,
  }));

  const etaPool =
    params.maxEtaMinutes !== undefined
      ? withEtas.filter((d) => d.etaMin <= params.maxEtaMinutes!)
      : withEtas;

  if (params.maxEtaMinutes !== undefined && etaPool.length === 0 && withEtas.length > 0) {
    const minEta = Math.min(...withEtas.map((d) => d.etaMin));
    const suggestedEta = Math.ceil(minEta / 5) * 5;
    const budgetPart =
      params.maxPrice !== undefined ? ` under ₹${params.maxPrice}` : "";
    const budgetPartHi =
      params.maxPrice !== undefined ? `₹${params.maxPrice} ke andar ` : "";
    const allergyPart =
      params.excludedAllergens.length > 0
        ? ` without listed ${params.excludedAllergens.join(", ")} allergen`
        : "";
    return {
      reason: "eta_too_tight",
      minEligibleEtaMinutes: minEta,
      suggestedFallbackQuery: fallbackQuery,
      humanMessage: hi
        ? `${budgetPartHi}${params.effectiveDiet} options check kiye, lekin ${params.maxEtaMinutes} minutes mein delivery available nahi hai (sabse jaldi ~${minEta} min). Kya main ${suggestedEta} minutes tak ke options dikhaun?`
        : `I found ${withEtas.length} eligible ${params.effectiveDiet} dish${withEtas.length === 1 ? "" : "es"}${budgetPart}${allergyPart}, but none can arrive within ${params.maxEtaMinutes} minutes (fastest is ~${minEta} min). Would you like me to check ${suggestedEta}-minute options?`,
    };
  }

  if (params.minSpice !== undefined && etaPool.length > 0) {
    const spicePool = etaPool.filter((d) => d.spiceLevel >= params.minSpice!);
    if (spicePool.length === 0) {
      return {
        reason: "spice_mismatch",
        humanMessage: hi
          ? `Aapke budget aur time ke andar ${etaPool.length} safe options mile, lekin unka spice level kam hai. Kya main mild options dikhaun?`
          : `I found ${etaPool.length} eligible option${etaPool.length === 1 ? "" : "s"} within your budget and delivery time, though none match spice level ${params.minSpice}+. Would you like to see milder options?`,
      };
    }
  }

  return {
    reason: "not_found",
    suggestedFallbackQuery: fallbackQuery,
    humanMessage: hi
      ? `Aapki saari active restrictions ke saath koi matching dish nahi mili. Kya main doosra cuisine ya preference check karoon (diet ya allergy nahi badlenge)?`
      : `No eligible options matched all of your combined restrictions${q ? ` for "${q}"` : ""}. Would you like me to check a different cuisine or preference (never your diet or allergies)?`,
  };
}
