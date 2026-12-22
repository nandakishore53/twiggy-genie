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
  CrossRestaurantDishDTO,
  LocationContext,
  PaginationMeta,
} from "@/lib/commerce/types";

export interface DishSearchResponse {
  dishes: CrossRestaurantDishDTO[];
  location: LocationContext;
  applied_filters: AppliedFiltersSummary;
  pagination: PaginationMeta;
}

/**
 * Cross-restaurant dish discovery reusing the exact same dietary, allergen,
 * ETA, and ranking engine as restaurant search and menu retrieval.
 * Single database query (zero N+1); omits raw restaurant descriptions.
 */
export async function searchDishes(
  user: AuthenticatedUser,
  params: ParsedSearchParams,
  options?: { overrideCoords?: { lat: number; lng: number } },
): Promise<DishSearchResponse> {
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

  const dishes = await db.dish.findMany({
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
      ...(params.min_rating !== undefined
        ? { rating: { gte: params.min_rating } }
        : {}),
      restaurant: {
        city: location.city,
        ...(params.include_closed ? {} : { isOpen: true }),
        ...(params.cuisine
          ? { cuisine: { contains: params.cuisine, mode: "insensitive" } }
          : {}),
      },
    },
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
      restaurant: {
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
        },
      },
    },
  });

  // Cache route math per restaurant to avoid redundant trig calls.
  const routeCache = new Map<string, ReturnType<typeof computeRouteMetrics>>();
  const ranked: Array<{
    id: string;
    relevanceScore: number;
    rating: number;
    price: number;
    etaMinutes: number;
    distanceKm: number;
    dto: CrossRestaurantDishDTO;
  }> = [];

  for (const d of dishes) {
    const r = d.restaurant;
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) {
      continue;
    }

    if (
      queryLower &&
      !d.name.toLowerCase().includes(queryLower) &&
      !r.name.toLowerCase().includes(queryLower) &&
      !r.cuisine.toLowerCase().includes(queryLower)
    ) {
      continue;
    }

    let route = routeCache.get(r.id);
    if (!route) {
      route = computeRouteMetrics(
        { lat: location.lat, lng: location.lng },
        { lat: r.lat, lng: r.lng },
      );
      routeCache.set(r.id, route);
    }

    const etaMinutes = d.prepMinutes + route.travelMinutes;

    const eligibility = evaluateDishEligibility(
      {
        vegType: d.vegType,
        jainFriendly: d.jainFriendly,
        allergens: d.allergens,
        priceInr: d.priceInr,
        spiceLevel: d.spiceLevel,
        rating: d.rating,
        etaMinutes,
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
        minRating: params.min_rating,
        maxEtaMinutes: params.max_eta_minutes,
      },
    );

    if (!eligibility.eligible) continue;

    const relevanceScore = computeTextRelevanceScore({
      query: params.query,
      restaurantName: r.name,
      cuisine: r.cuisine,
      dishNames: [d.name],
      rating: d.rating,
      etaMinutes,
    });

    ranked.push({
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
        eligible: r.isOpen,
        availability: r.isOpen ? "AVAILABLE" : "UNAVAILABLE_CLOSED_RESTAURANT",
        allergen_note: eligibility.allergenNote,
        eligibility_reasons: eligibility.reasons,
        restaurant: {
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          rating: r.rating,
          is_open: r.isOpen,
          open_hours: r.openHours,
          price_band: r.priceBand,
          distance_km: route.displayDistanceKm,
        },
      },
    });
  }

  ranked.sort((a, b) => compareBySortOption(a, b, params.sort_by));
  const paged = paginateItems(ranked, params.page, params.limit);

  return {
    dishes: paged.items.map((x) => x.dto),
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
  };
}
