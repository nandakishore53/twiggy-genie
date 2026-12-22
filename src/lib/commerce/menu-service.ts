import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import type { SupportedCity } from "@/lib/config/constants";
import { getDb } from "@/lib/db/client";
import { computeRouteMetrics } from "@/lib/geo/eta";
import { mergeExcludedAllergens } from "@/lib/guardrails/allergens";
import { resolveEffectiveDiet } from "@/lib/guardrails/diet";
import { evaluateDishEligibility } from "@/lib/guardrails/eligibility";
import type { ParsedMenuParams } from "@/lib/validation/menu";
import { resolveLocationContext } from "@/lib/commerce/location";
import {
  compareBySortOption,
  computeTextRelevanceScore,
  paginateItems,
} from "@/lib/commerce/search-ranking";
import type {
  DishResultDTO,
  LocationContext,
  PaginationMeta,
} from "@/lib/commerce/types";

export interface RestaurantMenuResponse {
  restaurant: {
    id: string;
    name: string;
    city: string;
    cuisine: string;
    rating: number;
    is_open: boolean;
    open_hours: string;
    price_band: number;
    distance_km: number;
    travel_minutes: number;
    availability: "OPEN_FOR_ORDERS" | "CLOSED_UNAVAILABLE";
    approximate_location: boolean;
  };
  dishes: DishResultDTO[];
  location: LocationContext;
  applied_filters: {
    effective_diet: string;
    excluded_allergens: string[];
    include_ineligible: boolean;
    min_price: number | null;
    max_price: number | null;
    min_spice: number | null;
    max_spice: number | null;
    min_rating: number | null;
    max_eta_minutes: number | null;
  };
  pagination: PaginationMeta;
}

/**
 * Shared menu retrieval service for REST (`GET /api/restaurants/[id]/menu`)
 * and future MCP `get_menu` tool.
 *
 * Returns 404 when the restaurant does not exist. Closed restaurants remain
 * browsable with `is_open: false` and `availability: "UNAVAILABLE_CLOSED_RESTAURANT"`.
 * Restricted dishes are excluded by default so they are never surfaced as eligible suggestions.
 */
export async function getRestaurantMenu(
  user: AuthenticatedUser,
  restaurantId: string,
  params: ParsedMenuParams,
  options?: { overrideCoords?: { lat: number; lng: number } },
): Promise<RestaurantMenuResponse> {
  const db = getDb();

  const restaurant = await db.restaurant.findUnique({
    where: { id: restaurantId },
    select: {
      id: true,
      name: true,
      city: true,
      cuisine: true,
      lat: true,
      lng: true,
      rating: true,
      isOpen: true,
      openHours: true,
      priceBand: true,
      dishes: {
        select: {
          id: true,
          restaurantId: true,
          name: true,
          vegType: true,
          jainFriendly: true,
          spiceLevel: true,
          allergens: true,
          priceInr: true,
          prepMinutes: true,
          rating: true,
        },
      },
    },
  });

  if (!restaurant) {
    throw new AppError("NOT_FOUND", `Restaurant '${restaurantId}' not found.`, 404);
  }

  const location = await resolveLocationContext({
    user,
    requestedCity: restaurant.city as SupportedCity,
    overrideCoords: options?.overrideCoords,
  });

  const route = computeRouteMetrics(
    { lat: location.lat, lng: location.lng },
    { lat: restaurant.lat, lng: restaurant.lng },
  );

  const effectiveDiet = resolveEffectiveDiet({
    profileDiet: user.diet,
    vegOnly: params.veg_only,
    jainOnly: params.jain_only,
  });
  const excludedAllergens = mergeExcludedAllergens(
    user.allergens,
    params.exclude_allergens,
  );
  const queryLower = params.query?.toLowerCase();

  const evaluated: Array<{
    id: string;
    relevanceScore: number;
    rating: number;
    price: number;
    etaMinutes: number;
    distanceKm: number;
    dto: DishResultDTO;
  }> = [];

  for (const d of restaurant.dishes) {
    if (queryLower && !d.name.toLowerCase().includes(queryLower)) {
      continue;
    }

    const etaMinutes = d.prepMinutes + route.travelMinutes;

    // Evaluate diet/allergen/attribute constraints independently of open status so
    // closed restaurant menus can still show which items match dietary rules while
    // clearly flagging them UNAVAILABLE_CLOSED_RESTAURANT.
    const filterResult = evaluateDishEligibility(
      {
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        allergens: d.allergens,
        priceInr: d.priceInr,
        spiceLevel: d.spiceLevel,
        rating: d.rating,
        etaMinutes,
        restaurantIsOpen: restaurant.isOpen,
      },
      {
        effectiveDiet,
        excludedAllergens,
        requireOpenRestaurant: false,
        minPriceInr: params.min_price,
        maxPriceInr: params.max_price,
        minSpiceLevel: params.min_spice,
        maxSpiceLevel: params.max_spice,
        minRating: params.min_rating,
        maxEtaMinutes: params.max_eta_minutes,
      },
    );

    if (!filterResult.eligible && !params.include_ineligible) {
      continue;
    }

    const orderingEligible = filterResult.eligible && restaurant.isOpen;
    const availability: DishResultDTO["availability"] = !filterResult.eligible
      ? "RESTRICTED"
      : !restaurant.isOpen
        ? "UNAVAILABLE_CLOSED_RESTAURANT"
        : "AVAILABLE";

    const reasons = !restaurant.isOpen
      ? (["RESTAURANT_CLOSED", ...filterResult.reasons] as DishResultDTO["eligibility_reasons"])
      : filterResult.reasons;

    const relevanceScore = computeTextRelevanceScore({
      query: params.query,
      restaurantName: restaurant.name,
      cuisine: restaurant.cuisine,
      dishNames: [d.name],
      rating: d.rating,
      etaMinutes,
    });

    evaluated.push({
      id: d.id,
      relevanceScore,
      rating: d.rating,
      price: d.priceInr,
      etaMinutes,
      distanceKm: route.rawDistanceKm,
      dto: {
        id: d.id,
        restaurant_id: d.restaurantId,
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        price_inr: d.priceInr,
        prep_minutes: d.prepMinutes,
        travel_minutes: route.travelMinutes,
        eta_minutes: etaMinutes,
        rating: d.rating,
        eligible: orderingEligible,
        availability,
        allergen_note: filterResult.allergenNote,
        eligibility_reasons: reasons,
      },
    });
  }

  evaluated.sort((a, b) => compareBySortOption(a, b, params.sort_by));
  const paged = paginateItems(evaluated, params.page, params.limit);

  return {
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
      rating: restaurant.rating,
      is_open: restaurant.isOpen,
      open_hours: restaurant.openHours,
      price_band: restaurant.priceBand,
      distance_km: route.displayDistanceKm,
      travel_minutes: route.travelMinutes,
      availability: restaurant.isOpen
        ? "OPEN_FOR_ORDERS"
        : "CLOSED_UNAVAILABLE",
      approximate_location: location.approximate_location,
    },
    dishes: paged.items.map((x) => x.dto),
    location,
    applied_filters: {
      effective_diet: effectiveDiet,
      excluded_allergens: excludedAllergens,
      include_ineligible: params.include_ineligible,
      min_price: params.min_price ?? null,
      max_price: params.max_price ?? null,
      min_spice: params.min_spice ?? null,
      max_spice: params.max_spice ?? null,
      min_rating: params.min_rating ?? null,
      max_eta_minutes: params.max_eta_minutes ?? null,
    },
    pagination: paged.pagination,
  };
}
