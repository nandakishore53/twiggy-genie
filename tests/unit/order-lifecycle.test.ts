import { describe, expect, it } from "vitest";
import {
  buildCanonicalOrderSnapshot,
  generateOrderNumber,
  requiresHighValueConfirmation,
} from "@/lib/commerce/order-calculator";
import {
  buildOrderTimeline,
  calculateOrderStatus,
  canCancelOrderStatus,
} from "@/lib/commerce/order-lifecycle";
import {
  cancelOrderSchema,
  parseListOrdersParams,
  placeOrderSchema,
  previewOrderSchema,
} from "@/lib/validation/order";

describe("order lifecycle timestamp simulator", () => {
  const placedAt = new Date("2026-12-22T04:00:00.000Z");
  const atSec = (sec: number) => new Date(placedAt.getTime() + sec * 1000);

  it("matches exact elapsed-time stage boundaries", () => {
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(0) })).toBe("PLACED");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(29) })).toBe("PLACED");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(30) })).toBe("ACCEPTED");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(89) })).toBe("ACCEPTED");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(90) })).toBe("PREPARING");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(179) })).toBe("PREPARING");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(180) })).toBe("OUT_FOR_DELIVERY");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(299) })).toBe("OUT_FOR_DELIVERY");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(300) })).toBe("DELIVERED");
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(9999) })).toBe("DELIVERED");
    // Clock skew before placedAt clamps safely to PLACED.
    expect(calculateOrderStatus({ placedAt, persistedStatus: "PLACED", now: atSec(-10) })).toBe("PLACED");
    // CANCELLED overrides progression forever.
    expect(calculateOrderStatus({ placedAt, persistedStatus: "CANCELLED", now: atSec(9999) })).toBe("CANCELLED");
  });

  it("populates completed_at only for completed stages and enforces cancellation policy", () => {
    const prep = buildOrderTimeline({
      placedAt,
      persistedStatus: "PLACED",
      cancelledAt: null,
      now: atSec(100),
    });
    expect(prep.status).toBe("PREPARING");
    expect(prep.canCancel).toBe(false);
    expect(prep.timeline.find((s) => s.status === "PLACED")?.completed).toBe(true);
    expect(prep.timeline.find((s) => s.status === "ACCEPTED")?.completed).toBe(true);
    expect(prep.timeline.find((s) => s.status === "PREPARING")?.completed).toBe(true);
    expect(prep.timeline.find((s) => s.status === "OUT_FOR_DELIVERY")?.completed_at).toBeNull();
    expect(prep.timeline.find((s) => s.status === "DELIVERED")?.completed_at).toBeNull();

    expect(canCancelOrderStatus("PLACED")).toBe(true);
    expect(canCancelOrderStatus("ACCEPTED")).toBe(true);
    expect(canCancelOrderStatus("PREPARING")).toBe(false);
    expect(canCancelOrderStatus("OUT_FOR_DELIVERY")).toBe(false);
    expect(canCancelOrderStatus("DELIVERED")).toBe(false);
    expect(canCancelOrderStatus("CANCELLED")).toBe(false);
  });
});

describe("high-value threshold, canonical snapshot hash, and order schemas", () => {
  it("enforces strict > ₹2000 high-value boundary", () => {
    expect(requiresHighValueConfirmation(1999)).toBe(false);
    expect(requiresHighValueConfirmation(2000)).toBe(false);
    expect(requiresHighValueConfirmation(2001)).toBe(true);
    expect(requiresHighValueConfirmation(2176)).toBe(true);
    expect(generateOrderNumber()).toMatch(/^TWG-\d{8}-[A-F0-9]{8}$/);
  });

  it("hashes canonical order snapshots deterministically regardless of item/allergen order", () => {
    const base = {
      userId: "u1",
      cartId: "c1",
      cartVersion: 2,
      restaurantId: "R001",
      restaurantName: "Chaat Hub 1",
      subtotalInr: 629,
      deliveryFeeInr: 0,
      taxInr: 0,
      totalInr: 629,
      address: {
        id: "a1",
        label: "Home",
        street: "MG Road",
        city: "Bengaluru",
        lat: 12.97,
        lng: 77.59,
        version: 1,
        approximate_location: false,
      },
      effectiveDiet: "veg",
      effectiveBudgetInr: null,
      constraints: {},
    };

    const h1 = buildCanonicalOrderSnapshot({
      ...base,
      items: [
        { dish_id: "D0004", dish_name: "Rava Upma", unit_price_inr: 286, quantity: 1, line_total_inr: 286, veg_type: "veg", jain_friendly: true, allergens: ["tree_nut", "gluten"], spice_level: 1 },
        { dish_id: "D0001", dish_name: "Mysore Masala Dosa", unit_price_inr: 343, quantity: 1, line_total_inr: 343, veg_type: "veg", jain_friendly: false, allergens: [], spice_level: 4 },
      ],
      excludedAllergens: ["soy", "peanut"],
    });

    const h2 = buildCanonicalOrderSnapshot({
      ...base,
      items: [
        { dish_id: "D0001", dish_name: "Mysore Masala Dosa", unit_price_inr: 343, quantity: 1, line_total_inr: 343, veg_type: "veg", jain_friendly: false, allergens: [], spice_level: 4 },
        { dish_id: "D0004", dish_name: "Rava Upma", unit_price_inr: 286, quantity: 1, line_total_inr: 286, veg_type: "veg", jain_friendly: true, allergens: ["gluten", "tree_nut"], spice_level: 1 },
      ],
      excludedAllergens: ["peanut", "soy"],
    });

    expect(h1.hash).toBe(h2.hash);
  });

  it("rejects boolean confirmation shortcuts, untrusted totals, and invalid params", () => {
    expect(previewOrderSchema.safeParse({}).success).toBe(true);
    expect(previewOrderSchema.safeParse({ total_inr: 1 }).success).toBe(false);

    expect(placeOrderSchema.safeParse({}).success).toBe(false);
    expect(placeOrderSchema.safeParse({ confirmation_id: "" }).success).toBe(false);
    expect(
      placeOrderSchema.safeParse({ confirmation_id: "abc", high_value_confirmed: true }).success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({ confirmation_id: "abc", confirmed: true }).success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({ confirmation_id: "abc", total_inr: 1 }).success,
    ).toBe(false);
    expect(
      placeOrderSchema.safeParse({
        confirmation_id: "abc",
        high_value_confirmation_id: "def",
      }).success,
    ).toBe(true);

    expect(cancelOrderSchema.safeParse({}).success).toBe(true);
    expect(cancelOrderSchema.safeParse({ reason: "Changed my mind" }).success).toBe(true);
    expect(cancelOrderSchema.safeParse({ refund_amount: 9999 }).success).toBe(false);

    expect(parseListOrdersParams(new URLSearchParams("status=preparing&page=1&limit=5"))).toEqual({
      page: 1,
      limit: 5,
      status: "PREPARING",
    });
    expect(() => parseListOrdersParams(new URLSearchParams("status=UNKNOWN"))).toThrow();
    expect(() => parseListOrdersParams(new URLSearchParams("userId=evil"))).toThrow();
  });
});
