import { describe, expect, it } from "vitest";
import {
  assertDistinctTestDatabaseUrl,
  canonicalizeDatabaseIdentity,
} from "@/lib/db/test-guard";
import {
  MAX_QUANTITY_PER_DISH,
  assertSafeQuantity,
  calculateCartEta,
  calculateCartTotals,
} from "@/lib/commerce/cart-calculator";
import {
  mergeCartConstraints,
  resolveActiveOrderBudget,
} from "@/lib/commerce/cart-constraints";
import {
  assertDishAllowedForCart,
  assertProposedCartEtaAndBudget,
  evaluateExistingCartHealth,
  resolveEffectiveCartPolicy,
} from "@/lib/guardrails/cart-guardrails";
import {
  addToCartSchema,
  replaceCartItemSchema,
  updateCartItemQuantitySchema,
} from "@/lib/validation/cart";
import type { AuthenticatedUser } from "@/lib/auth/types";

const BASE_USER: AuthenticatedUser = {
  id: "u-unit-1",
  name: "Unit Tester",
  email: "unit@example.com",
  userType: "STANDARD",
  isEvalUser: false,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetInr: 500,
  city: "Bengaluru",
  createdAt: new Date(),
  updatedAt: new Date(),
};

const R085 = {
  id: "R085",
  name: "Sweet Corner 85",
  city: "Bengaluru",
  cuisine: "South Indian",
  lat: 12.98349,
  lng: 77.57642,
  rating: 4.6,
  isOpen: true,
  openHours: "10:00-23:00",
  priceBand: 3,
};

const R013_CLOSED = {
  ...R085,
  id: "R013",
  name: "Spice Junction 13",
  isOpen: false,
};

const D2114 = {
  id: "D2114",
  restaurantId: "R085",
  name: "Mysore Masala Dosa (Regular)",
  vegType: "veg" as const,
  jainFriendly: false,
  spiceLevel: 4,
  allergens: [] as string[],
  priceInr: 272,
  prepMinutes: 12,
  rating: 4.2,
};

const D2103_PEANUT = {
  ...D2114,
  id: "D2103",
  name: "Lemon Rice",
  allergens: ["peanut"],
  prepMinutes: 18,
};

const D2107_TREE_NUT = {
  ...D2114,
  id: "D2107",
  name: "Rava Upma",
  allergens: ["gluten", "tree_nut"],
  prepMinutes: 12,
};

const D2121_NONVEG = {
  ...D2114,
  id: "D2121",
  name: "Chettinad Chicken (Combo)",
  vegType: "nonveg" as const,
  priceInr: 409,
};

describe("test database isolation guard", () => {
  it("blocks pooled and unpooled URLs resolving to the same Neon endpoint/db", () => {
    const pooled =
      "postgresql://user:pass@ep-demo-pooler.c-10.us-east-2.aws.neon.tech/neondb?sslmode=require";
    const unpooled =
      "postgresql://user:pass@ep-demo.c-10.us-east-2.aws.neon.tech/neondb?sslmode=require";
    const distinct =
      "postgresql://user:pass@ep-test-branch.c-10.us-east-2.aws.neon.tech/neondb?sslmode=require";

    expect(canonicalizeDatabaseIdentity(pooled)).toBe(
      canonicalizeDatabaseIdentity(unpooled),
    );
    expect(() => assertDistinctTestDatabaseUrl(unpooled, [pooled])).toThrow(
      /same database as production/,
    );
    expect(() =>
      assertDistinctTestDatabaseUrl(distinct, [pooled, unpooled]),
    ).not.toThrow();
  });
});

describe("cart calculator & high-value threshold boundaries", () => {
  it("enforces zero fees/taxes and exact > ₹2000 threshold boundary", () => {
    expect(
      calculateCartTotals([
        { unitPriceInr: 1999, quantity: 1, prepMinutes: 10 },
      ]),
    ).toMatchObject({
      totalInr: 1999,
      deliveryFeeInr: 0,
      taxInr: 0,
      requiresHighValueConfirmation: false,
    });

    expect(
      calculateCartTotals([
        { unitPriceInr: 2000, quantity: 1, prepMinutes: 10 },
      ]).requiresHighValueConfirmation,
    ).toBe(false);

    expect(
      calculateCartTotals([
        { unitPriceInr: 2001, quantity: 1, prepMinutes: 10 },
      ]).requiresHighValueConfirmation,
    ).toBe(true);

    // 8 x D2114 = 2176 -> high value
    expect(
      calculateCartTotals([
        { unitPriceInr: 272, quantity: 8, prepMinutes: 12 },
      ]),
    ).toMatchObject({
      itemCount: 8,
      subtotalInr: 2176,
      totalInr: 2176,
      requiresHighValueConfirmation: true,
    });
  });

  it("computes parallel-prep cart ETA using max prep time (never sums prep times)", () => {
    // 3 km haversine * 1.3 / 20 * 60 = 11.7 -> ceil 12 min travel
    expect(
      calculateCartEta(
        [
          { unitPriceInr: 272, quantity: 1, prepMinutes: 12 },
          { unitPriceInr: 341, quantity: 1, prepMinutes: 20 },
        ],
        3,
      ),
    ).toBe(32);
  });

  it("rejects negative, decimal, and >50 quantities", () => {
    expect(() => assertSafeQuantity(-1, true)).toThrow();
    expect(() => assertSafeQuantity(0, false)).toThrow();
    expect(() => assertSafeQuantity(1.5, true)).toThrow();
    expect(() => assertSafeQuantity(MAX_QUANTITY_PER_DISH + 1, false)).toThrow();
    expect(assertSafeQuantity(0, true)).toBeUndefined();
    expect(assertSafeQuantity(50, false)).toBeUndefined();
  });
});

describe("strict cart Zod validation (REST + future MCP add_to_cart contract)", () => {
  it("supports simple default increment call and rejects untrusted price/ownership fields", () => {
    const simple = addToCartSchema.parse({ dish_id: "D2114", quantity: 1 });
    expect(simple.mode).toBe("increment");

    expect(
      addToCartSchema.safeParse({ dish_id: "D2114", quantity: 1, price: 1 })
        .success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({ dish_id: "D2114", quantity: "2" }).success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({ dish_id: "D2114", quantity: 1.5 }).success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({ dish_id: "D2114", quantity: null }).success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({
        mode: "increment",
        dish_id: "D2114",
        replace_dish_id: "D2101",
      }).success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({ mode: "replace", dish_id: "D2101" }).success,
    ).toBe(false);
    expect(
      updateCartItemQuantitySchema.safeParse({ quantity: 0 }).success,
    ).toBe(true);
    expect(
      updateCartItemQuantitySchema.safeParse({ quantity: -1 }).success,
    ).toBe(false);
    expect(
      replaceCartItemSchema.safeParse({
        old_dish_id: "D2114",
        new_dish_id: "D2101",
        total_inr: 1,
      }).success,
    ).toBe(false);
  });
});

describe("persistent conversational constraints & cart guardrails", () => {
  it("never erases earlier constraints when omitted and requires explicit budget override", () => {
    const existing = {
      maxTotalInr: 300,
      maxEtaMinutes: 30,
      diet: "veg" as const,
      excludedAllergens: ["peanut" as const],
    };

    // Omitted fields preserved; larger max_total without override ignored (stricter wins)
    const merged = mergeCartConstraints({
      existing,
      incoming: { max_total_inr: 600 },
      currentCartVersion: 2,
    });
    expect(merged.maxTotalInr).toBe(300);
    expect(merged.maxEtaMinutes).toBe(30);
    expect(merged.excludedAllergens).toEqual(["peanut"]);

    // Larger max_total without server-issued approval never loosens stricter existing limit
    const stillStricter = mergeCartConstraints({
      existing,
      incoming: { max_total_inr: 600 },
      currentCartVersion: 2,
    });
    expect(stillStricter.maxTotalInr).toBe(300);
    expect(stillStricter.excludedAllergens).toEqual(["peanut"]);

    // Boolean-only bypass fields are rejected strictly by Zod
    expect(
      addToCartSchema.safeParse({
        dish_id: "D2114",
        quantity: 1,
        approve_restaurant_switch: true,
      }).success,
    ).toBe(false);
    expect(
      addToCartSchema.safeParse({
        dish_id: "D2114",
        quantity: 1,
        constraints: { max_total_inr: 600, approve_budget_override: true },
      }).success,
    ).toBe(false);

    // Server-recorded temporary budget override applies without weakening diet/allergens
    expect(
      resolveActiveOrderBudget({
        profileBudgetInr: 500,
        constraints: {
          ...existing,
          budgetOverrideApprovedTotalInr: 600,
          budgetOverrideCartVersion: 3,
        },
      }),
    ).toBe(600);
  });

  it("enforces deterministic error codes for closed, diet, allergen, spice, ETA, and budget", () => {
    const policy = resolveEffectiveCartPolicy(BASE_USER, {
      maxEtaMinutes: 30,
      minSpiceLevel: 3,
    });

    expect(() =>
      assertDishAllowedForCart({
        dish: D2114,
        restaurant: R013_CLOSED,
        policy,
        deliveryCity: "Bengaluru",
      }),
    ).toThrow(/closed/i);

    expect(() =>
      assertDishAllowedForCart({
        dish: D2121_NONVEG,
        restaurant: R085,
        policy,
        deliveryCity: "Bengaluru",
      }),
    ).toThrow(/dietary restriction/i);

    expect(() =>
      assertDishAllowedForCart({
        dish: D2103_PEANUT,
        restaurant: R085,
        policy,
        deliveryCity: "Bengaluru",
      }),
    ).toThrow(/peanut/i);

    const treeNutPolicy = resolveEffectiveCartPolicy(
      { ...BASE_USER, allergens: ["tree_nut"] },
      {},
    );
    expect(() =>
      assertDishAllowedForCart({
        dish: D2107_TREE_NUT,
        restaurant: R085,
        policy: treeNutPolicy,
        deliveryCity: "Bengaluru",
      }),
    ).toThrow(/tree_nut/i);

    expect(() =>
      assertProposedCartEtaAndBudget({
        proposedTotalInr: 544,
        proposedEtaMinutes: 21,
        policy,
      }),
    ).toThrow(/₹544/);

    expect(() =>
      assertProposedCartEtaAndBudget({
        proposedTotalInr: 272,
        proposedEtaMinutes: 35,
        policy,
      }),
    ).toThrow(/35 min/);
  });

  it("marks existing cart checkout-ineligible after allergy change without dropping items", () => {
    const health = evaluateExistingCartHealth({
      items: [{ dish: D2103_PEANUT, quantity: 1 }],
      restaurant: R085,
      policy: resolveEffectiveCartPolicy(BASE_USER, {}),
      totalInr: 272,
      etaMinutes: 27,
      location: {
        city: "Bengaluru",
        lat: 12.96801,
        lng: 77.5871,
        approximate_location: true,
        location_source: "city_centroid_fallback",
      },
      requiresHighValueConfirmation: false,
    });

    expect(health.checkoutEligible).toBe(false);
    expect(health.violations.some((v) => v.code === "ALLERGEN_CONFLICT")).toBe(
      true,
    );
  });
});
