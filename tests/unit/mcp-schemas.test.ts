import { describe, expect, it } from "vitest";
import { REQUIRED_MCP_TOOL_NAMES } from "@/lib/mcp/context";
import {
  addToCartMcpInputSchema,
  addToCartMcpOutputSchema,
} from "@/lib/mcp/schemas/add-to-cart";
import {
  cancelOrderInputSchema,
  cancelOrderOutputSchema,
} from "@/lib/mcp/schemas/cancel-order";
import {
  getMenuInputSchema,
  getMenuOutputSchema,
} from "@/lib/mcp/schemas/get-menu";
import {
  placeOrderMcpInputSchema,
  placeOrderMcpOutputSchema,
} from "@/lib/mcp/schemas/place-order";
import {
  previewOrderInputSchema,
  previewOrderOutputSchema,
} from "@/lib/mcp/schemas/preview-order";
import {
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
} from "@/lib/mcp/schemas/search-restaurants";
import {
  trackOrderInputSchema,
  trackOrderOutputSchema,
} from "@/lib/mcp/schemas/track-order";
import {
  viewCartInputSchema,
  viewCartOutputSchema,
} from "@/lib/mcp/schemas/view-cart";
import { createTwiggyMcpServer } from "@/lib/mcp/server";
import { addToCartSchema } from "@/lib/validation/cart";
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

describe("MCP Phase 3B complete 8-tool schemas (unit)", () => {
  it("defines the exact 8 mandatory competition tool names", () => {
    expect(REQUIRED_MCP_TOOL_NAMES).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "place_order",
      "track_order",
      "cancel_order",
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
    expect(addToCartMcpOutputSchema.shape.cart).toBeDefined();
    expect(viewCartOutputSchema.shape.cart).toBeDefined();
    expect(previewOrderOutputSchema.shape.confirmation_id).toBeDefined();
    expect(placeOrderMcpOutputSchema.shape.order_created).toBeDefined();
    expect(trackOrderOutputSchema.shape.timeline).toBeDefined();
    expect(cancelOrderOutputSchema.shape.simulated_refund_status).toBeDefined();
  });

  it("validates search_restaurants, get_menu, and view_cart strict inputs", () => {
    expect(searchRestaurantsInputSchema.safeParse({}).success).toBe(true);
    expect(searchRestaurantsInputSchema.safeParse({ veg_only: "true" }).success).toBe(false);
    expect(searchRestaurantsInputSchema.safeParse({ user_id: "evil" }).success).toBe(false);
    expect(getMenuInputSchema.safeParse({ restaurant_id: "R001" }).success).toBe(true);
    expect(getMenuInputSchema.safeParse({}).success).toBe(false);
    expect(viewCartInputSchema.safeParse({}).success).toBe(true);
    expect(viewCartInputSchema.safeParse({ cart_id: "c1" }).success).toBe(false);
  });

  it("validates add_to_cart modes and rejects shortcuts/contradictions", () => {
    expect(
      addToCartMcpInputSchema.safeParse({ dish_id: "D2114", quantity: 1 }).success,
    ).toBe(true);
    expect(
      addToCartMcpInputSchema.safeParse({
        mode: "replace",
        replace_dish_id: "D2114",
        dish_id: "D2101",
        quantity: 1,
      }).success,
    ).toBe(true);
    expect(
      addToCartMcpInputSchema.safeParse({
        dish_id: "D2114",
        quantity: 1,
        approve_budget_override: true,
      }).success,
    ).toBe(false);
    expect(
      addToCartMcpInputSchema.safeParse({
        dish_id: "D2114",
        quantity: 1,
        price_inr: 1,
      }).success,
    ).toBe(false);
    expect(
      addToCartMcpInputSchema.safeParse({ dish_id: "D2114", quantity: 51 }).success,
    ).toBe(false);
    // Handler-level cross-field validation
    expect(addToCartSchema.safeParse({ mode: "clear", dish_id: "D2114" }).success).toBe(false);
    expect(addToCartSchema.safeParse({ mode: "replace", dish_id: "D2101" }).success).toBe(false);
    expect(addToCartSchema.safeParse({ mode: "set", dish_id: "D2114" }).success).toBe(false);
  });

  it("validates preview_order, place_order, track_order, and cancel_order strict inputs", () => {
    expect(previewOrderInputSchema.safeParse({}).success).toBe(true);
    expect(previewOrderInputSchema.safeParse({ total_inr: 1 }).success).toBe(false);

    expect(
      placeOrderMcpInputSchema.safeParse({ confirmation_id: "tok_123" }).success,
    ).toBe(true);
    expect(
      placeOrderMcpInputSchema.safeParse({
        confirmation_id: "tok_123",
        high_value_confirmation_id: "hv_456",
      }).success,
    ).toBe(true);
    expect(placeOrderMcpInputSchema.safeParse({ confirmed: true }).success).toBe(false);
    expect(placeOrderMcpInputSchema.safeParse({ skip_confirmation: true }).success).toBe(false);
    expect(
      placeOrderMcpInputSchema.safeParse({
        confirmation_id: "tok_123",
        high_value_confirmed: true,
      }).success,
    ).toBe(false);

    expect(trackOrderInputSchema.safeParse({ order_id: "ord_1" }).success).toBe(true);
    expect(trackOrderInputSchema.safeParse({ order_id: "ord_1", user_id: "u2" }).success).toBe(false);

    expect(cancelOrderInputSchema.safeParse({ order_id: "ord_1" }).success).toBe(true);
    expect(
      cancelOrderInputSchema.safeParse({ order_id: "ord_1", reason: "Changed mind" }).success,
    ).toBe(true);
    expect(
      cancelOrderInputSchema.safeParse({ order_id: "ord_1", refund_amount: 999 }).success,
    ).toBe(false);
  });
});
