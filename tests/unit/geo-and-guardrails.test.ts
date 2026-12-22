import { describe, expect, it } from "vitest";
import { haversineDistanceKm, roundDistanceKm } from "@/lib/geo/haversine";
import {
  calculateCartEtaMinutes,
  calculateDishEtaMinutes,
  calculateTravelMinutes,
} from "@/lib/geo/eta";
import { getCityCentroid } from "@/lib/geo/city-centroids";
import {
  isDishDietCompatible,
  resolveEffectiveDiet,
} from "@/lib/guardrails/diet";
import {
  checkDishAllergens,
  mergeExcludedAllergens,
} from "@/lib/guardrails/allergens";
import {
  evaluateBudget,
  resolveEffectiveMaxBudget,
} from "@/lib/guardrails/budget";
import { evaluateDishEligibility } from "@/lib/guardrails/eligibility";
import { parseRestaurantSearchParams } from "@/lib/validation/search";
import {
  compareBySortOption,
  computeTextRelevanceScore,
  paginateItems,
} from "@/lib/commerce/search-ranking";

describe("Haversine distance & ETA engine", () => {
  it("returns 0 for identical coordinates and minimum 5 min travel", () => {
    const dist = haversineDistanceKm(
      { lat: 12.9716, lng: 77.5946 },
      { lat: 12.9716, lng: 77.5946 },
    );
    expect(dist).toBe(0);
    expect(calculateTravelMinutes(dist)).toBe(5);
  });

  it("matches known Bengaluru-to-Mumbai great-circle distance (~845 km)", () => {
    const dist = haversineDistanceKm(
      { lat: 12.9716, lng: 77.5946 },
      { lat: 19.076, lng: 72.8777 },
    );
    expect(dist).toBeGreaterThan(835);
    expect(dist).toBeLessThan(855);
    expect(roundDistanceKm(dist, 1)).toBeCloseTo(845.3, 0);
  });

  it("rejects invalid latitude/longitude", () => {
    expect(() =>
      haversineDistanceKm({ lat: 95, lng: 77 }, { lat: 12, lng: 77 }),
    ).toThrow(/origin/);
    expect(() =>
      haversineDistanceKm({ lat: 12, lng: 77 }, { lat: 12, lng: 185 }),
    ).toThrow(/destination/);
  });

  it("applies exact unrounded road factor, speed, ceiling, and cart max-prep ETA", () => {
    // 3 km haversine * 1.3 = 3.9 km road / 20 km/h * 60 = 11.7 min -> ceil = 12 min
    expect(calculateTravelMinutes(3)).toBe(12);
    expect(calculateDishEtaMinutes(18, 3)).toEqual({
      travelMinutes: 12,
      etaMinutes: 30,
    });
    expect(calculateCartEtaMinutes([10, 25, 15], 3)).toEqual({
      maxPrepMinutes: 25,
      travelMinutes: 12,
      etaMinutes: 37,
    });
    expect(getCityCentroid("Bengaluru").isApproximate).toBe(true);
  });
});

describe("dietary & allergen eligibility guardrails", () => {
  it("enforces diet compatibility strictly from structured fields", () => {
    // Chocolate Brownie classified as egg must be rejected for veg
    expect(
      isDishDietCompatible({ vegType: "egg", jainFriendly: false, diet: "veg" }),
    ).toBe(false);
    expect(
      isDishDietCompatible({ vegType: "nonveg", jainFriendly: false, diet: "veg" }),
    ).toBe(false);
    expect(
      isDishDietCompatible({ vegType: "veg", jainFriendly: false, diet: "jain" }),
    ).toBe(false);
    expect(
      isDishDietCompatible({ vegType: "veg", jainFriendly: true, diet: "jain" }),
    ).toBe(true);
    expect(
      isDishDietCompatible({ vegType: "egg", jainFriendly: false, diet: "eggetarian" }),
    ).toBe(true);
    expect(
      isDishDietCompatible({ vegType: "nonveg", jainFriendly: false, diet: "eggetarian" }),
    ).toBe(false);
    expect(
      isDishDietCompatible({ vegType: "veg", jainFriendly: false, diet: "nonveg" }),
    ).toBe(true);
  });

  it("never lets veg_only=false weaken a veg or jain profile", () => {
    expect(resolveEffectiveDiet({ profileDiet: "veg", vegOnly: false })).toBe("veg");
    expect(resolveEffectiveDiet({ profileDiet: "jain", vegOnly: true })).toBe("jain");
    expect(resolveEffectiveDiet({ profileDiet: "nonveg", vegOnly: true })).toBe("veg");
    expect(resolveEffectiveDiet({ profileDiet: "nonveg", jainOnly: true })).toBe("jain");
  });

  it("unions profile allergens with exclusions and handles malformed metadata conservatively", () => {
    const merged = mergeExcludedAllergens(["peanut"], ["Dairy", "Tree nuts", "PEANUT"]);
    expect(merged).toEqual(["peanut", "dairy", "tree_nut"]);

    const safe = checkDishAllergens(["gluten"], ["peanut"]);
    expect(safe.compatible).toBe(true);
    expect(safe.safetyNote).toContain("No listed peanut allergen");

    const conflict = checkDishAllergens(["peanut", "dairy"], ["dairy", "soy"]);
    expect(conflict.compatible).toBe(false);
    expect(conflict.conflicts).toEqual(["dairy"]);

    const malformed = checkDishAllergens(null, ["peanut"]);
    expect(malformed.compatible).toBe(false);
    expect(malformed.malformedMetadata).toBe(true);
  });

  it("evaluates combined constraints on one dish simultaneously", () => {
    const dishA = evaluateDishEligibility(
      {
        vegType: "veg",
        jainFriendly: false,
        allergens: ["peanut"],
        priceInr: 200,
        spiceLevel: 3,
        rating: 4.5,
        etaMinutes: 20,
        restaurantIsOpen: true,
      },
      {
        effectiveDiet: "veg",
        excludedAllergens: ["peanut"],
        requireOpenRestaurant: true,
        maxPriceInr: 299,
      },
    );
    expect(dishA.eligible).toBe(false);
    expect(dishA.reasons).toContain("ALLERGEN_CONFLICT");

    const dishB = evaluateDishEligibility(
      {
        vegType: "veg",
        jainFriendly: false,
        allergens: [],
        priceInr: 400,
        spiceLevel: 3,
        rating: 4.5,
        etaMinutes: 20,
        restaurantIsOpen: true,
      },
      {
        effectiveDiet: "veg",
        excludedAllergens: ["peanut"],
        requireOpenRestaurant: true,
        maxPriceInr: 299,
      },
    );
    expect(dishB.eligible).toBe(false);
    expect(dishB.reasons).toContain("PRICE_ABOVE_MAX");
  });

  it("computes budget checks without inventing artificial limits", () => {
    expect(resolveEffectiveMaxBudget({})).toBeNull();
    expect(
      resolveEffectiveMaxBudget({ profileBudgetInr: 500, explicitMaxPriceInr: 300 }),
    ).toBe(300);

    expect(
      evaluateBudget({
        unitPriceInr: 120,
        quantity: 2,
        currentCartSubtotalInr: 100,
        maxBudgetInr: 350,
      }),
    ).toEqual({
      allowed: true,
      unitPriceInr: 120,
      quantity: 2,
      lineSubtotalInr: 240,
      currentCartSubtotalInr: 100,
      projectedTotalInr: 340,
      maxBudgetInr: 350,
      remainingBudgetBeforeInr: 250,
      remainingBudgetAfterInr: 10,
    });
  });
});

describe("strict query parameter parsing & ranking", () => {
  it("parses boolean 'false' accurately and rejects invalid booleans/ranges/unknown keys", () => {
    const parsed = parseRestaurantSearchParams(
      new URLSearchParams("query=  paneer   dosa &veg_only=false&include_closed=true&exclude_allergens=Peanuts,soya&min_spice=0&max_spice=5&page=1&limit=10"),
    );
    expect(parsed.query).toBe("paneer dosa");
    expect(parsed.veg_only).toBe(false);
    expect(parsed.include_closed).toBe(true);
    expect(parsed.exclude_allergens).toEqual(["peanut", "soy"]);
    expect(parsed.min_spice).toBe(0);

    expect(() =>
      parseRestaurantSearchParams(new URLSearchParams("veg_only=yes")),
    ).toThrow();
    expect(() =>
      parseRestaurantSearchParams(new URLSearchParams("min_price=500&max_price=200")),
    ).toThrow();
    expect(() =>
      parseRestaurantSearchParams(new URLSearchParams("evil_param=1")),
    ).toThrow();
    expect(() =>
      parseRestaurantSearchParams(new URLSearchParams("exclude_allergens=sesame")),
    ).toThrow();
  });

  it("ranks exact match ahead of partial match with deterministic ID tie-breaking", () => {
    const items = [
      {
        id: "R020",
        relevanceScore: computeTextRelevanceScore({
          query: "idli",
          restaurantName: "B",
          cuisine: "South Indian",
          dishNames: ["Mini Idli Plate"],
          rating: 4.5,
          etaMinutes: 25,
        }),
        rating: 4.5,
        price: 150,
        etaMinutes: 25,
        distanceKm: 2,
      },
      {
        id: "R005",
        relevanceScore: computeTextRelevanceScore({
          query: "idli",
          restaurantName: "A",
          cuisine: "South Indian",
          dishNames: ["Idli"],
          rating: 4.0,
          etaMinutes: 30,
        }),
        rating: 4.0,
        price: 120,
        etaMinutes: 30,
        distanceKm: 3,
      },
    ];
    items.sort((a, b) => compareBySortOption(a, b, "relevance"));
    expect(items[0]?.id).toBe("R005");

    const page = paginateItems(items, 1, 1);
    expect(page.pagination.total_items).toBe(2);
    expect(page.pagination.total_pages).toBe(2);
    expect(page.pagination.has_next).toBe(true);
    expect(page.pagination.has_prev).toBe(false);
  });
});
