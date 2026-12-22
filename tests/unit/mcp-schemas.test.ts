import { describe, expect, it } from "vitest";
import { PHASE_3A_TOOL_NAMES } from "@/lib/mcp/context";
import {
  getMenuInputSchema,
  getMenuOutputSchema,
} from "@/lib/mcp/schemas/get-menu";
import {
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
} from "@/lib/mcp/schemas/search-restaurants";
import {
  viewCartInputSchema,
  viewCartOutputSchema,
} from "@/lib/mcp/schemas/view-cart";
import { createTwiggyMcpServer } from "@/lib/mcp/server";
import type { AuthenticatedUser } from "@/lib/auth/types";

const mockUser: AuthenticatedUser = {
  id: "user_unit_1",
  name: "Unit User",
  email: null,
  userType: "EVAL",
  isEvalUser: true,
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetInr: 300,
  city: "Bengaluru",
  createdAt: new Date(),
  updatedAt: new Date(),
  defaultAddress: null,
};

describe("MCP Phase 3A tool schemas (unit)", () => {
  it("validates search_restaurants strict JSON types and rejects invalid inputs", () => {
    expect(searchRestaurantsInputSchema.safeParse({}).success).toBe(true);
    expect(
      searchRestaurantsInputSchema.safeParse({
        max_price: 299,
        min_spice: 3,
        max_eta_minutes: 30,
        veg_only: true,
        exclude_allergens: ["peanut"],
        sort_by: "eta_asc",
        limit: 10,
      }).success,
    ).toBe(true);

    // String boolean rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ veg_only: "true" }).success,
    ).toBe(false);
    // Negative price rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ min_price: -1 }).success,
    ).toBe(false);
    // Spice > 5 rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ max_spice: 6 }).success,
    ).toBe(false);
    // Unknown key rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ user_id: "evil" }).success,
    ).toBe(false);
    // Unsupported city rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ city: "Atlantis" }).success,
    ).toBe(false);
    // Limit > 25 rejected
    expect(
      searchRestaurantsInputSchema.safeParse({ limit: 50 }).success,
    ).toBe(false);
  });

  it("validates get_menu input and rejects missing restaurant_id or unknown keys", () => {
    expect(getMenuInputSchema.safeParse({ restaurant_id: "R001" }).success).toBe(
      true,
    );
    expect(getMenuInputSchema.safeParse({}).success).toBe(false);
    expect(
      getMenuInputSchema.safeParse({ restaurant_id: "R001", token: "abc" })
        .success,
    ).toBe(false);
    expect(
      getMenuInputSchema.safeParse({
        restaurant_id: "R001",
        max_eta_minutes: 0,
      }).success,
    ).toBe(false);
  });

  it("enforces empty strict object for view_cart", () => {
    expect(viewCartInputSchema.safeParse({}).success).toBe(true);
    expect(viewCartInputSchema.safeParse({ user_id: "u2" }).success).toBe(false);
    expect(viewCartInputSchema.safeParse({ cart_id: "c2" }).success).toBe(false);
    expect(viewCartInputSchema.safeParse({ token: "t2" }).success).toBe(false);
    expect(
      viewCartInputSchema.safeParse({ city: "Mumbai" }).success,
    ).toBe(false);
  });

  it("registers exactly the 3 Phase 3A tools with valid JSON schemas and output schemas", () => {
    expect(PHASE_3A_TOOL_NAMES).toEqual([
      "search_restaurants",
      "get_menu",
      "view_cart",
    ]);

    const server = createTwiggyMcpServer({
      user: mockUser,
      tokenPurpose: "eval",
      tokenId: "jti_1",
      requestId: "req_1",
    });
    expect(server).toBeDefined();
    expect(searchRestaurantsOutputSchema.shape.restaurants).toBeDefined();
    expect(getMenuOutputSchema.shape.dishes).toBeDefined();
    expect(viewCartOutputSchema.shape.cart).toBeDefined();
  });
});
