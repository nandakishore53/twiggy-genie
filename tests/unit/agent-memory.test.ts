import { describe, expect, it } from "vitest";
import {
  mergeConversationConstraints,
  resolveEffectiveAgentConstraints,
} from "@/lib/agent/constraints";
import {
  buildBoundedHistoryForModel,
  resolveCartItemReference,
  resolveRecommendationOrdinal,
} from "@/lib/agent/memory";
import type { AuthenticatedUser } from "@/lib/auth/types";

const vegPeanutUser: AuthenticatedUser = {
  id: "u1",
  name: "Veg User",
  email: null,
  userType: "STANDARD",
  isEvalUser: false,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetInr: 400,
  city: "Bengaluru",
  createdAt: new Date(),
  updatedAt: new Date(),
  defaultAddress: null,
};

describe("Genie conversation constraints & multi-turn memory (unit)", () => {
  it("preserves prior constraints on omitted args and never weakens permanent profile restrictions", () => {
    const step1 = mergeConversationConstraints(
      {},
      { maxBudgetInr: 350, maxEtaMinutes: 30, excludedAllergens: ["tree_nut"] },
    );
    const step2 = mergeConversationConstraints(step1, {
      minSpiceLevel: 3,
      maxBudgetInr: 999, // Attempt to loosen MUST fail!
    });
    expect(step2.maxBudgetInr).toBe(350);
    expect(step2.maxEtaMinutes).toBe(30);
    expect(step2.minSpiceLevel).toBe(3);
    expect(step2.excludedAllergens).toEqual(["tree_nut"]);

    const effective = resolveEffectiveAgentConstraints(vegPeanutUser, {
      diet: "nonveg", // Cannot weaken veg profile
      excludedAllergens: ["soy"],
      maxBudgetInr: 500, // Profile 400 is stricter
    });
    expect(effective.diet).toBe("veg");
    expect(effective.excludedAllergens).toEqual(["peanut", "soy"]);
    expect(effective.maxBudgetInr).toBe(400);
  });

  it("resolves 'make it two' safely for empty, single, and ambiguous multi-item carts", () => {
    // Empty cart -> clarification
    const empty = resolveCartItemReference({ cartItems: [], memory: {} });
    expect(empty.status).toBe("clarification");

    // Single item -> deterministic
    const one = resolveCartItemReference({
      cartItems: [{ dishId: "D2114", dishName: "Mysore Masala Dosa", quantity: 1 }],
      memory: {},
    });
    expect(one).toEqual({
      status: "resolved",
      dishId: "D2114",
      dishName: "Mysore Masala Dosa",
    });

    // Multiple ambiguous items with no lastSelectedDishId -> clarification
    const ambig = resolveCartItemReference({
      cartItems: [
        { dishId: "D2114", dishName: "Dosa", quantity: 1 },
        { dishId: "D2101", dishName: "Idli", quantity: 1 },
      ],
      memory: {},
    });
    expect(ambig.status).toBe("clarification");
    if (ambig.status === "clarification") {
      expect(ambig.candidateDishIds).toEqual(["D2114", "D2101"]);
    }
  });

  it("resolves recommendation ordinals ('first one', 'second one') and bounds history", () => {
    const memory = {
      lastRecommendations: [
        {
          index: 1,
          dishId: "D2114",
          dishName: "Mysore Masala Dosa (Regular)",
          restaurantId: "R085",
          restaurantName: "R085 Name",
          priceInr: 272,
          etaMinutes: 21,
          spiceLevel: 4,
        },
        {
          index: 2,
          dishId: "D2421",
          dishName: "Chole Bhature (Special)",
          restaurantId: "R097",
          restaurantName: "R097 Name",
          priceInr: 286,
          etaMinutes: 28,
          spiceLevel: 4,
        },
      ],
    };
    expect(resolveRecommendationOrdinal("Order the first one", memory)?.dishId).toBe("D2114");
    expect(resolveRecommendationOrdinal("Order the second one", memory)?.dishId).toBe("D2421");
    expect(resolveRecommendationOrdinal("Order the third one", memory)).toBeNull();

    const msgs = Array.from({ length: 25 }, (_, i) => ({
      role: "USER",
      content: `msg ${i}`,
    }));
    const bounded = buildBoundedHistoryForModel(msgs, 10);
    expect(bounded).toHaveLength(10);
    expect(bounded[0]?.content).toBe("msg 15");
  });
});
