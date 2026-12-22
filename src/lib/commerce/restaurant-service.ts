import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { getDb } from "@/lib/db/client";
import { computeRouteMetrics } from "@/lib/geo/eta";
import { mergeExcludedAllergens } from "@/lib/guardrails/allergens";
import { getAllowedDishVegTypes, resolveEffectiveDiet } from "@/lib/guardrails/diet";
import { evaluateDishEligibility } from "@/lib/guardrails/eligibility";
import type { ParsedSearchParams } from "@/lib/validation/search";
import { resolveLocationContext } from "@/lib/commerce/location";
import {
  compareBySortOption,
  computeTextRelevanceScore,
  paginateItems,
} from "@/lib/commerce/search-ranking";
import type {
  AppliedFiltersSummary,
  LocationContext,
  PaginationMeta,
  RestaurantResultDTO,
} from "@/lib/commerce/types";

export interface RestaurantSearchResponse {
  restaurants: RestaurantResultDTO[];
  location: LocationContext;
  applied_filters: AppliedFiltersSummary;
  pagination: PaginationMeta;
  eta_policy: string;
}

/**
 * Shared restaurant discovery service used by REST (`GET /api/restaurants`)
 * and future MCP `search_restaurants` tool.
 *
 * Uses a SINGLE Prisma query (zero N+1) and evaluates ALL combined dish filters
 * simultaneously on each individual dish BEFORE calculating counts, min price,
 * fastest ETA, ranking, and pagination. Never returns raw restaurant descriptions.
 */
export async function searchRestaurants(
  user: AuthenticatedUser,
  params: ParsedSearchParams,
  options?: { overrideCoords?: { lat: number; lng: number } },
): Promise<RestaurantSearchResponse> {
  const location = await resolveLocationContext({
    user,
    requestedCity: params.city,
    overrideCoords: options?.overrideCoords,
  });

  const effectiveDiet = resolveEffectiveDiet({
    profileDiet: user.diet,
    vegOnly: params.veg_only,
    jainOnly: params.jain_only,
  });

  const excludedAllergens = mergeExcludedAllergens(
    user.allergens,
    params.exclude_allergens,
  );

  const allowedVegTypes = getAllowedDishVegTypes(effectiveDiet);
  const queryLower = params.query?.toLowerCase();
  const cuisineLower = params.cuisine?.toLowerCase();

  const db = getDb();

  // Single DB query fetching city restaurants + structurally eligible dishes.
  // Intentionally omits `description` from the select projection!
  const rows = await db.restaurant.findMany({
    where: {
      city: location.city,
      ...(params.include_closed ? {} : { isOpen: true }),
      ...(params.min_rating !== undefined
        ? { rating: { gte: params.min_rating } }
        : {}),
      ...(params.cuisine
        ? { cuisine: { contains: params.cuisine, mode: "insensitive" } }
        : {}),
    },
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
        where: {
          vegType: { in: [...allowedVegTypes] },
          ...(effectiveDiet === "jain" ? { jainFriendly: true } : {}),
          ...(params.min_price !== undefined
            ? { priceInr: { gte: params.min_price } }
            : {}),
          ...(params.max_price !== undefined
            ? { priceInr: { lte: params.max_price } }
            : {}),
          ...(params.min_spice !== undefined
            ? { spiceLevel: { gte: params.min_spice } }
            : {}),
          ...(params.max_spice !== undefined
            ? { spiceLevel: { lte: params.max_spice } }
            : {}),
        },
        select: {
          id: true,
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

  const ranked: Array<{
    id: string;
    relevanceScore: number;
    rating: number;
    price: number | null;
    etaMinutes: number | null;
    distanceKm: number;
    dto: RestaurantResultDTO;
  }> = [];

  for (const r of rows) {
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) {
      continue;
    }

    const route = computeRouteMetrics(
      { lat: location.lat, lng: location.lng },
      { lat: r.lat, lng: r.lng },
    );

    const restaurantOrCuisineMatchesQuery =
      !queryLower ||
      r.name.toLowerCase().includes(queryLower) ||
      r.cuisine.toLowerCase().includes(queryLower);

    const qualifyingDishes: Array<{
      id: string;
      name: string;
      vegType: (typeof r.dishes)[number]["vegType"];
      jainFriendly: boolean;
      spiceLevel: number;
      allergens: string[];
      priceInr: number;
      prepMinutes: number;
      etaMinutes: number;
      rating: number;
      allergenNote: string;
    }> = [];

    for (const d of r.dishes) {
      const dishEta = d.prepMinutes + route.travelMinutes;

      // Evaluate EVERY constraint simultaneously on this single dish.
      const eligibility = evaluateDishEligibility(
        {
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
          allergens: d.allergens,
          priceInr: d.priceInr,
          spiceLevel: d.spiceLevel,
          rating: d.rating,
          etaMinutes: dishEta,
          restaurantIsOpen: r.isOpen,
        },
        {
          effectiveDiet,
          excludedAllergens,
          requireOpenRestaurant: !params.include_closed,
          minPriceInr: params.min_price,
          maxPriceInr: params.max_price,
          minSpiceLevel: params.min_spice,
          maxSpiceLevel: params.max_spice,
          maxEtaMinutes: params.max_eta_minutes,
        },
      );

      if (!eligibility.eligible) continue;

      if (
        !restaurantOrCuisineMatchesQuery &&
        queryLower &&
        !d.name.toLowerCase().includes(queryLower)
      ) {
        continue;
      }

      qualifyingDishes.push({
        id: d.id,
        name: d.name,
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        priceInr: d.priceInr,
        prepMinutes: d.prepMinutes,
        etaMinutes: dishEta,
        rating: d.rating,
        allergenNote: eligibility.allergenNote,
      });
    }

    // A restaurant only matches when at least one single dish meets ALL constraints.
    if (qualifyingDishes.length === 0) {
      continue;
    }

    // Sort matching summaries deterministically (cheapest then fastest then ID).
    qualifyingDishes.sort(
      (a, b) =>
        a.priceInr - b.priceInr ||
        a.etaMinutes - b.etaMinutes ||
        a.id.localeCompare(b.id),
    );

    const minPrice = Math.min(...qualifyingDishes.map((d) => d.priceInr));
    const fastestEta = Math.min(...qualifyingDishes.map((d) => d.etaMinutes));

    const relevanceScore = computeTextRelevanceScore({
      query: params.query,
      restaurantName: r.name,
      cuisine: r.cuisine,
      dishNames: qualifyingDishes.map((d) => d.name),
      rating: r.rating,
      etaMinutes: fastestEta,
    });

    ranked.push({
      id: r.id,
      relevanceScore,
      rating: r.rating,
      price: minPrice,
      etaMinutes: fastestEta,
      distanceKm: route.rawDistanceKm,
      dto: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        rating: r.rating,
        is_open: r.isOpen,
        open_hours: r.openHours,
        price_band: r.priceBand,
        distance_km: route.displayDistanceKm,
        travel_minutes: route.travelMinutes,
        estimated_eta_minutes: fastestEta,
        matching_dish_count: qualifyingDishes.length,
        minimum_matching_price: minPrice,
        matching_dishes: qualifyingDishes.slice(0, 5).map((d) => ({
          id: d.id,
          name: d.name,
          veg_type: d.vegType,
          jain_friendly: d.jainFriendly,
          spice_level: d.spiceLevel,
          allergens: d.allergens,
          price_inr: d.priceInr,
          prep_minutes: d.prepMinutes,
          eta_minutes: d.etaMinutes,
          rating: d.rating,
          allergen_note: d.allergenNote,
        })),
        approximate_location: location.approximate_location,
      },
    });
  }

  ranked.sort((a, b) => compareBySortOption(a, b, params.sort_by));

  const paged = paginateItems(ranked, params.page, params.limit);

  return {
    restaurants: paged.items.map((item) => item.dto),
    location,
    applied_filters: {
      city: location.city,
      effective_diet: effectiveDiet,
      excluded_allergens: excludedAllergens,
      min_price: params.min_price ?? null,
      max_price: params.max_price ?? null,
      min_spice: params.min_spice ?? null,
      max_spice: params.max_spice ?? null,
      min_rating: params.min_rating ?? null,
      max_eta_minutes: params.max_eta_minutes ?? null,
      include_closed: params.include_closed,
      price_boundary_note:
        "API max_price/min_price are inclusive. For strict wording like 'under 300', pass max_price=299.",
    },
    pagination: paged.pagination,
    eta_policy:
      "estimated_eta_minutes is the fastest eligible matching dish (prep_minutes + travel_minutes). Travel uses roadDistance = haversine * 1.3 at 20 km/h, min 5 min.",
  };
}

/**
 * Retrieves safe restaurant metadata (omitting raw untrusted `description`).
 */
export async function getRestaurantDetails(
  user: AuthenticatedUser,
  restaurantId: string,
  options?: { overrideCoords?: { lat: number; lng: number } },
) {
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
      _count: { select: { dishes: true } },
    },
  });

  if (!restaurant) {
    throw new AppError("NOT_FOUND", `Restaurant '${restaurantId}' not found.`, 404);
  }

  const location = await resolveLocationContext({
    user,
    requestedCity: restaurant.city as ParsedSearchParams["city"],
    overrideCoords: options?.overrideCoords,
  });

  const route = computeRouteMetrics(
    { lat: location.lat, lng: location.lng },
    { lat: restaurant.lat, lng: restaurant.lng },
  );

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
      total_dishes: restaurant._count.dishes,
      distance_km: route.displayDistanceKm,
      travel_minutes: route.travelMinutes,
      availability: restaurant.isOpen
        ? "OPEN_FOR_ORDERS"
        : "CLOSED_UNAVAILABLE",
      approximate_location: location.approximate_location,
    },
    location,
  };
}
