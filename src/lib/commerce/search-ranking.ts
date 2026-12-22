import type { SortOption } from "@/lib/validation/search";

/**
 * Deterministic relevance scorer (never overrides dietary/allergen filters):
 *   1. Exact dish or restaurant name match
 *   2. Prefix / word-boundary / partial text match
 *   3. Cuisine match
 *   4. Rating & ETA contribution
 */
export function computeTextRelevanceScore(params: {
  query?: string;
  restaurantName: string;
  cuisine: string;
  dishNames: readonly string[];
  rating: number;
  etaMinutes: number | null;
}): number {
  const q = params.query?.toLowerCase();
  if (!q) {
    // Without a text query, gently favor higher-rated and faster options.
    const etaBonus = params.etaMinutes !== null ? Math.max(0, 60 - params.etaMinutes) * 0.05 : 0;
    return params.rating * 10 + etaBonus;
  }

  const rName = params.restaurantName.toLowerCase();
  const cuis = params.cuisine.toLowerCase();
  let score = 0;

  if (params.dishNames.some((d) => d.toLowerCase() === q)) {
    score += 100;
  } else if (rName === q) {
    score += 95;
  } else if (params.dishNames.some((d) => d.toLowerCase().startsWith(q))) {
    score += 70;
  } else if (rName.startsWith(q)) {
    score += 65;
  } else if (params.dishNames.some((d) => d.toLowerCase().includes(q))) {
    score += 50;
  } else if (rName.includes(q)) {
    score += 45;
  }

  if (cuis === q) {
    score += 40;
  } else if (cuis.includes(q)) {
    score += 25;
  }

  // Secondary deterministic quality tie-breaker
  score += params.rating * 2;
  if (params.etaMinutes !== null) {
    score += Math.max(0, 60 - params.etaMinutes) * 0.05;
  }
  return score;
}

export function compareBySortOption<
  T extends {
    id: string;
    relevanceScore: number;
    rating: number;
    price: number | null;
    etaMinutes: number | null;
    distanceKm: number;
  },
>(a: T, b: T, sortBy: SortOption): number {
  const numNullLast = (x: number | null, y: number | null, asc: boolean) => {
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return asc ? x - y : y - x;
  };

  let diff = 0;
  switch (sortBy) {
    case "relevance":
      diff = b.relevanceScore - a.relevanceScore;
      break;
    case "rating_desc":
      diff = b.rating - a.rating;
      break;
    case "price_asc":
      diff = numNullLast(a.price, b.price, true);
      break;
    case "price_desc":
      diff = numNullLast(a.price, b.price, false);
      break;
    case "eta_asc":
      diff = numNullLast(a.etaMinutes, b.etaMinutes, true);
      break;
    case "distance_asc":
      diff = a.distanceKm - b.distanceKm;
      break;
  }

  if (diff !== 0) return diff;
  // Deterministic ID tie-breaker
  return a.id.localeCompare(b.id);
}

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  limit: number,
) {
  const total_items = items.length;
  const total_pages = Math.max(1, Math.ceil(total_items / limit));
  const start = (page - 1) * limit;
  const sliced = items.slice(start, start + limit);

  return {
    items: sliced,
    pagination: {
      page,
      limit,
      total_items,
      total_pages,
      has_next: page < total_pages && total_items > 0,
      has_prev: page > 1,
    },
  };
}
