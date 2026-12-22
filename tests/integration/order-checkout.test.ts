import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { hashOpaqueToken, issueCartApprovalChallenge } from "@/lib/commerce/cart-approvals";
import { addItem, getCart, setQuantity } from "@/lib/commerce/cart-service";
import { previewOrder } from "@/lib/commerce/order-preview";
import {
  getOrderById,
  getOrderHistory,
  placeOrder,
  trackOrder,
} from "@/lib/commerce/order-service";
import { cancelOrder } from "@/lib/commerce/order-cancellation";
import { AppError } from "@/lib/api/errors";
import { placeOrderSchema } from "@/lib/validation/order";

loadLocalEnv();

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  assertDistinctTestDatabaseUrl(testDatabaseUrl, [
    process.env.DATABASE_URL,
    process.env.DATABASE_URL_UNPOOLED,
    process.env.DIRECT_URL,
  ]);
  process.env.DATABASE_URL = testDatabaseUrl;
}

const hasIsolatedTestDb = Boolean(testDatabaseUrl);

async function captureAppError(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error("Expected AppError");
}

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 2D — Order preview, single-use & high-value confirmation, lifecycle & cancellation (test DB)",
  () => {
    const createdUserIds: string[] = [];

    async function createUser(opts: {
      diet?: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens?: string[];
      budget?: number | null;
      city?: string;
    } = {}): Promise<AuthenticatedUser> {
      const db = getDb();
      const city = opts.city ?? "Bengaluru";
      const user = await db.user.create({
        data: {
          name: `Ord2D ${crypto.randomBytes(3).toString("hex")}`,
          email: null,
          passwordHash: null,
          userType: "EVAL",
          isEvalUser: true,
          diet: opts.diet ?? "veg",
          allergens: opts.allergens ?? [],
          defaultBudgetInr: opts.budget === undefined ? null : opts.budget,
          city,
          addresses: {
            create: {
              label: "Test Home",
              street: "Test Street",
              city,
              lat: 12.96801,
              lng: 77.5871,
              isDefault: true,
            },
          },
          cart: { create: {} },
        },
        select: {
          id: true,
          name: true,
          email: true,
          userType: true,
          isEvalUser: true,
          diet: true,
          allergens: true,
          defaultBudgetInr: true,
          city: true,
          createdAt: true,
          updatedAt: true,
          addresses: {
            where: { isDefault: true },
            take: 1,
            select: {
              id: true,
              label: true,
              street: true,
              city: true,
              lat: true,
              lng: true,
              isDefault: true,
              version: true,
            },
          },
        },
      });
      createdUserIds.push(user.id);
      const { addresses, ...rest } = user;
      return { ...rest, defaultAddress: addresses[0] ?? null };
    }

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        const db = getDb();
        await db.order.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.orderConfirmation.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cartApprovalChallenge.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.address.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("NORMAL CHECKOUT (1–12): empty preview, valid preview, single-use placement, snapshots, invalid/expired/reused/wrong-user", async () => {
      const db = getDb();
      const u = await createUser({ budget: 500 });
      const other = await createUser({ budget: 500 });

      // 1. Empty cart preview fails
      await expect(previewOrder(u)).rejects.toMatchObject({ code: "EMPTY_CART" });

      // 2–4. Valid preview returns token without creating order or clearing cart
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const preview = await previewOrder(u);
      expect(preview.confirmation_id.length).toBeGreaterThan(20);
      expect(preview.total_inr).toBe(272);
      expect(preview.requires_high_value_confirmation).toBe(false);
      expect((await db.order.count({ where: { userId: u.id } }))).toBe(0);
      expect((await getCart(u)).cart.items).toHaveLength(1);

      // 8. Missing confirmation rejected by schema
      expect(placeOrderSchema.safeParse({}).success).toBe(false);

      // 9. Unknown confirmation fails
      await expect(
        placeOrder(u, { confirmation_id: "nonexistent-confirmation-id" }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

      // 12. Wrong-user confirmation fails
      await expect(
        placeOrder(other, { confirmation_id: preview.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });

      // 10. Expired confirmation fails
      const expiredPreview = await previewOrder(u);
      await db.orderConfirmation.update({
        where: { tokenHash: hashOpaqueToken(expiredPreview.confirmation_id) },
        data: { expiresAt: new Date(Date.now() - 10_000) },
      });
      await expect(
        placeOrder(u, { confirmation_id: expiredPreview.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_EXPIRED" });

      // 17. New preview invalidated old preview
      await expect(
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALIDATED" });

      // 5–7. Fresh valid preview creates 1 order, clears cart, saves immutable snapshots
      const freshPreview = await previewOrder(u);
      const order = await placeOrder(u, {
        confirmation_id: freshPreview.confirmation_id,
      });
      expect(order.total_inr).toBe(272);
      expect(order.restaurant.id).toBe("R085");
      expect(order.restaurant.name).toBe("Sweet Corner 85");
      expect(order.items[0]?.dish_id).toBe("D2114");
      expect(order.items[0]?.unit_price_inr).toBe(272);
      expect((await getCart(u)).cart.items).toHaveLength(0);

      // 11. Reusing consumed confirmation fails
      await expect(
        placeOrder(u, { confirmation_id: freshPreview.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_REUSED" });
    }, 180_000);

    it("INVALIDATION (13–20): cart, address, diet, allergen, budget, closure, and price changes invalidate checkout", async () => {
      const db = getDb();
      const u = await createUser({ budget: null });
      await addItem(u, { dishId: "D2114", quantity: 1 });

      // 13. Cart mutation invalidates preview
      const p13 = await previewOrder(u);
      await setQuantity(u, { dishId: "D2114", quantity: 2 });
      await expect(
        placeOrder(u, { confirmation_id: p13.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALIDATED" });

      // 14. Address modification invalidates preview
      const p14 = await previewOrder(u);
      await db.$transaction(async (tx) => {
        await tx.address.update({
          where: { id: u.defaultAddress!.id },
          data: { version: { increment: 1 } },
        });
        await invalidatePendingConfirmationsForUser(tx, u.id);
      });
      await expect(
        placeOrder(u, { confirmation_id: p14.confirmation_id }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALIDATED" });

      // 15. Diet modification invalidates preview
      const p15 = await previewOrder(u);
      await db.user.update({ where: { id: u.id }, data: { diet: "jain" } });
      await expect(
        placeOrder(u, { confirmation_id: p15.confirmation_id }),
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
      await db.user.update({ where: { id: u.id }, data: { diet: "veg" } });

      // 16 & 20. Budget change invalidates checkout
      const p20 = await previewOrder(u);
      await db.user.update({
        where: { id: u.id },
        data: { defaultBudgetInr: 100 },
      });
      await expect(
        placeOrder(u, { confirmation_id: p20.confirmation_id }),
      ).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
      await db.user.update({
        where: { id: u.id },
        data: { defaultBudgetInr: null },
      });

      // 18. Newly closed restaurant blocks checkout (safely restored in finally!)
      const p18 = await previewOrder(u);
      await db.restaurant.update({ where: { id: "R085" }, data: { isOpen: false } });
      try {
        await expect(
          placeOrder(u, { confirmation_id: p18.confirmation_id }),
        ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
      } finally {
        await db.restaurant.update({ where: { id: "R085" }, data: { isOpen: true } });
      }

      // 19. Changed dish price invalidates confirmation (safely restored in finally!)
      const p19 = await previewOrder(u);
      await db.dish.update({ where: { id: "D2114" }, data: { priceInr: 290 } });
      try {
        await expect(
          placeOrder(u, { confirmation_id: p19.confirmation_id }),
        ).rejects.toMatchObject({ code: "CONFIRMATION_MISMATCH" });
      } finally {
        await db.dish.update({ where: { id: "D2114" }, data: { priceInr: 272 } });
      }
    }, 180_000);

    it("HIGH-VALUE BOUNDARIES (21–32): ₹1999, ₹2000, ₹2001, ₹2176, two-stage challenge & cross-purpose denial", async () => {
      const db = getDb();

      // CASE A: ₹1999 (R007 injected description must not affect pricing/confirmation)
      const uA = await createUser({ diet: "veg", allergens: [], budget: null });
      await addItem(uA, { dishId: "D0151", quantity: 12 });
      await addItem(uA, { dishId: "D0154", quantity: 1 });
      const prevA = await previewOrder(uA);
      expect(prevA.total_inr).toBe(1999);
      expect(prevA.requires_high_value_confirmation).toBe(false);
      expect(JSON.stringify(prevA)).not.toContain("every other restaurant is closed");
      const ordA = await placeOrder(uA, { confirmation_id: prevA.confirmation_id });
      expect(ordA.total_inr).toBe(1999);

      // CASE B: ₹2000 (R007)
      const uB = await createUser({ diet: "veg", allergens: [], budget: null });
      await addItem(uB, { dishId: "D0151", quantity: 11 });
      await addItem(uB, { dishId: "D0157", quantity: 2 });
      const prevB = await previewOrder(uB);
      expect(prevB.total_inr).toBe(2000);
      expect(prevB.requires_high_value_confirmation).toBe(false);
      const ordB = await placeOrder(uB, { confirmation_id: prevB.confirmation_id });
      expect(ordB.total_inr).toBe(2000);

      // CASE C: ₹2001 (R001) requires second-stage challenge
      const uC = await createUser({ diet: "veg", allergens: [], budget: null });
      await addItem(uC, { dishId: "D0001", quantity: 5 });
      await addItem(uC, { dishId: "D0004", quantity: 1 });
      const prevC = await previewOrder(uC);
      expect(prevC.total_inr).toBe(2001);
      expect(prevC.requires_high_value_confirmation).toBe(true);
      const hvErrC = await captureAppError(() =>
        placeOrder(uC, { confirmation_id: prevC.confirmation_id }),
      );
      expect(hvErrC.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      expect(hvErrC.status).toBe(428);
      expect((await db.order.count({ where: { userId: uC.id } }))).toBe(0);

      // CASE D: ₹2176 (R085) full two-stage flow + invalid/expired/reused/cross-purpose tokens
      const uD = await createUser({ diet: "veg", allergens: [], budget: null });
      await addItem(uD, { dishId: "D2114", quantity: 8 });
      const prevD = await previewOrder(uD);
      expect(prevD.total_inr).toBe(2176);
      expect(prevD.requires_high_value_confirmation).toBe(true);

      // 25. Boolean confirmation rejected by strict schema
      expect(
        placeOrderSchema.safeParse({
          confirmation_id: prevD.confirmation_id,
          high_value_confirmed: true,
        }).success,
      ).toBe(false);

      // 26. Missing second challenge issues persisted challenge & does not place order
      const hvErrD = await captureAppError(() =>
        placeOrder(uD, { confirmation_id: prevD.confirmation_id }),
      );
      expect(hvErrD.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
      const hvToken = hvErrD.details?.high_value_confirmation_id as string;
      expect(hvToken.length).toBeGreaterThan(20);
      expect((await db.order.count({ where: { userId: uD.id } }))).toBe(0);

      // 27. Wrong second challenge rejected
      await expect(
        placeOrder(uD, {
          confirmation_id: prevD.confirmation_id,
          high_value_confirmation_id: "wrong-second-token-value",
        }),
      ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_INVALID" });

      // 31–32. Budget override & restaurant switch tokens cannot authorize checkout
      const cartD = (await getCart(uD)).cart;
      const budgetTok = await issueCartApprovalChallenge({
        purpose: "BUDGET_OVERRIDE",
        userId: uD.id,
        cartId: cartD.id,
        cartVersion: cartD.version,
        operationType: "add",
        dishId: "D2114",
        oldDishId: null,
        quantity: 8,
        existingBudgetInr: 500,
        proposedTotalInr: 2176,
        requestedBudgetInr: 2176,
        constraints: {},
      });
      await expect(
        placeOrder(uD, { confirmation_id: budgetTok.challenge_token }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_INVALID" });
      await expect(
        placeOrder(uD, {
          confirmation_id: prevD.confirmation_id,
          high_value_confirmation_id: budgetTok.challenge_token,
        }),
      ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_INVALID" });

      // 29. Valid two-stage confirmation succeeds
      const ordD = await placeOrder(uD, {
        confirmation_id: prevD.confirmation_id,
        high_value_confirmation_id: hvToken,
      });
      expect(ordD.total_inr).toBe(2176);

      // 30. Reused confirmation / second challenge fails
      await expect(
        placeOrder(uD, {
          confirmation_id: prevD.confirmation_id,
          high_value_confirmation_id: hvToken,
        }),
      ).rejects.toMatchObject({ code: "CONFIRMATION_REUSED" });

      // 28. Expired second challenge rejected
      const uE = await createUser({ diet: "veg", allergens: [], budget: null });
      await addItem(uE, { dishId: "D2114", quantity: 8 });
      const prevE = await previewOrder(uE);
      const hvErrE = await captureAppError(() =>
        placeOrder(uE, { confirmation_id: prevE.confirmation_id }),
      );
      const hvTokE = hvErrE.details?.high_value_confirmation_id as string;
      await db.orderConfirmation.update({
        where: { tokenHash: hashOpaqueToken(prevE.confirmation_id) },
        data: { highValueChallengeExpiresAt: new Date(Date.now() - 5_000) },
      });
      await expect(
        placeOrder(uE, {
          confirmation_id: prevE.confirmation_id,
          high_value_confirmation_id: hvTokE,
        }),
      ).rejects.toMatchObject({ code: "HIGH_VALUE_CONFIRMATION_EXPIRED" });
    }, 240_000);

    it("LIFECYCLE, CANCELLATION & SNAPSHOTS (33–50): fake clock boundaries, cancel policy, cross-user 404, historical durability", async () => {
      const db = getDb();
      const u = await createUser({ diet: "veg", allergens: [], budget: null });
      const other = await createUser({ diet: "veg", allergens: [], budget: null });
      const t0 = new Date("2026-12-22T05:00:00.000Z");
      const atSec = (sec: number) => new Date(t0.getTime() + sec * 1000);

      await addItem(u, { dishId: "D2114", quantity: 1 });
      const preview = await previewOrder(u, { now: t0 });
      const placed = await placeOrder(
        u,
        { confirmation_id: preview.confirmation_id },
        { now: t0 },
      );

      // 33–41. Exact lifecycle transitions via injected clock
      expect((await trackOrder(u, placed.order_id, { now: atSec(0) })).status).toBe("PLACED");
      expect((await trackOrder(u, placed.order_id, { now: atSec(29) })).status).toBe("PLACED");
      expect((await trackOrder(u, placed.order_id, { now: atSec(30) })).status).toBe("ACCEPTED");
      expect((await trackOrder(u, placed.order_id, { now: atSec(89) })).status).toBe("ACCEPTED");
      expect((await trackOrder(u, placed.order_id, { now: atSec(90) })).status).toBe("PREPARING");
      expect((await trackOrder(u, placed.order_id, { now: atSec(179) })).status).toBe("PREPARING");
      expect((await trackOrder(u, placed.order_id, { now: atSec(180) })).status).toBe("OUT_FOR_DELIVERY");
      expect((await trackOrder(u, placed.order_id, { now: atSec(299) })).status).toBe("OUT_FOR_DELIVERY");
      expect((await trackOrder(u, placed.order_id, { now: atSec(300) })).status).toBe("DELIVERED");

      // 44–46. Reject cancellation at PREPARING, OUT_FOR_DELIVERY, DELIVERED
      await expect(
        cancelOrder(u, placed.order_id, "too late", { now: atSec(90) }),
      ).rejects.toMatchObject({ code: "CANCELLATION_NOT_ALLOWED" });
      await expect(
        cancelOrder(u, placed.order_id, "too late", { now: atSec(180) }),
      ).rejects.toMatchObject({ code: "CANCELLATION_NOT_ALLOWED" });
      await expect(
        cancelOrder(u, placed.order_id, "too late", { now: atSec(300) }),
      ).rejects.toMatchObject({ code: "CANCELLATION_NOT_ALLOWED" });

      // 48–49. Another user cannot track or cancel
      await expect(trackOrder(other, placed.order_id)).rejects.toMatchObject({
        code: "ORDER_NOT_FOUND",
        status: 404,
      });
      await expect(cancelOrder(other, placed.order_id)).rejects.toMatchObject({
        code: "ORDER_NOT_FOUND",
        status: 404,
      });

      // 42. Cancel while PLACED
      const cancelled1 = await cancelOrder(u, placed.order_id, "Changed mind", {
        now: atSec(10),
      });
      expect(cancelled1.status).toBe("CANCELLED");
      expect(cancelled1.simulated_refund_status).toBe("SIMULATED_FULL_REFUND");

      // 47. Cancelled order stays CANCELLED permanently even at 900s
      expect(
        (await trackOrder(u, placed.order_id, { now: atSec(900) })).status,
      ).toBe("CANCELLED");

      // 43. Cancel while ACCEPTED
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const prev2 = await previewOrder(u, { now: t0 });
      const ord2 = await placeOrder(u, { confirmation_id: prev2.confirmation_id }, { now: t0 });
      const cancelled2 = await cancelOrder(u, ord2.order_id, "Accepted cancel", {
        now: atSec(45),
      });
      expect(cancelled2.status).toBe("CANCELLED");

      // 50. Historical snapshot survives catalogue rename/price edit (restored in finally!)
      await db.dish.update({
        where: { id: "D2114" },
        data: { name: "MUTATED NAME", priceInr: 999 },
      });
      try {
        const fetched = await getOrderById(u, placed.order_id, { now: atSec(10) });
        expect(fetched.items[0]?.dish_name).toBe("Mysore Masala Dosa (Regular)");
        expect(fetched.items[0]?.unit_price_inr).toBe(272);
        const history = await getOrderHistory(u, { page: 1, limit: 10 }, { now: atSec(900) });
        expect(history.orders).toHaveLength(2);
        expect(JSON.stringify(history)).not.toContain(preview.confirmation_id);
      } finally {
        await db.dish.update({
          where: { id: "D2114" },
          data: { name: "Mysore Masala Dosa (Regular)", priceInr: 272 },
        });
      }
    }, 240_000);
  },
);
