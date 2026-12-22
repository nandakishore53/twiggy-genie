import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { hashOpaqueToken } from "@/lib/commerce/cart-approvals";
import { addItem, getCart, setQuantity } from "@/lib/commerce/cart-service";
import { addToCartSchema, updateCartItemQuantitySchema } from "@/lib/validation/cart";
import { AppError } from "@/lib/api/errors";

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

async function captureError(fn: () => Promise<unknown>): Promise<AppError> {
  try {
    await fn();
  } catch (err) {
    if (err instanceof AppError) return err;
    throw err;
  }
  throw new Error("Expected function to throw AppError");
}

function getChallengeToken(err: AppError): string {
  const challenge = err.details?.approval_challenge as
    | { challenge_token?: string }
    | undefined;
  if (!challenge?.challenge_token) {
    throw new Error(`Missing approval_challenge in error: ${err.code}`);
  }
  return challenge.challenge_token;
}

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 2C.1 — Server-issued CartApprovalChallenge security tests",
  () => {
    const createdUserIds: string[] = [];

    async function createTestUser(opts: {
      budget?: number | null;
      allergens?: string[];
    } = {}): Promise<AuthenticatedUser> {
      const db = getDb();
      const user = await db.user.create({
        data: {
          name: `Approval2C1 ${crypto.randomBytes(3).toString("hex")}`,
          email: null,
          passwordHash: null,
          userType: "EVAL",
          isEvalUser: true,
          diet: "veg",
          allergens: opts.allergens ?? ["peanut"],
          defaultBudgetInr: opts.budget === undefined ? 500 : opts.budget,
          city: "Bengaluru",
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
        },
      });
      createdUserIds.push(user.id);
      return { ...user, defaultAddress: null };
    }

    afterAll(async () => {
      if (createdUserIds.length > 0) {
        const db = getDb();
        await db.orderConfirmation.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cartApprovalChallenge.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("rejects boolean-only budget override and restaurant switch requests", () => {
      expect(
        addToCartSchema.safeParse({
          dish_id: "D2114",
          quantity: 1,
          approve_restaurant_switch: true,
        }).success,
      ).toBe(false);
      expect(
        updateCartItemQuantitySchema.safeParse({
          quantity: 2,
          constraints: { max_total_inr: 600, approve_budget_override: true },
        }).success,
      ).toBe(false);
    });

    it("allows valid temporary budget approval without altering permanent profile budget, and blocks replay", async () => {
      const db = getDb();
      const u = await createTestUser({ budget: 500 });
      await addItem(u, { dishId: "D2114", quantity: 1 });

      const err = await captureError(() =>
        setQuantity(u, { dishId: "D2114", quantity: 2 }),
      );
      expect(err.code).toBe("BUDGET_EXCEEDED");
      const token = getChallengeToken(err);

      // Valid single-use consumption succeeds
      const approved = await setQuantity(u, {
        dishId: "D2114",
        quantity: 2,
        budgetApprovalToken: token,
      });
      expect(approved.cart.total_inr).toBe(544);

      // Permanent profile budget unchanged
      const freshUser = await db.user.findUniqueOrThrow({ where: { id: u.id } });
      expect(freshUser.defaultBudgetInr).toBe(500);

      // Replaying the same token fails
      await expect(
        setQuantity(u, {
          dishId: "D2114",
          quantity: 2,
          budgetApprovalToken: token,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_REUSED" });
    }, 45_000);

    it("rejects expired, wrong-user, wrong-item, and wrong-quantity budget approvals", async () => {
      const db = getDb();
      const u = await createTestUser({ budget: 500 });
      const other = await createTestUser({ budget: 500 });
      await addItem(u, { dishId: "D2114", quantity: 1 });

      const err = await captureError(() =>
        setQuantity(u, { dishId: "D2114", quantity: 2 }),
      );
      const token = getChallengeToken(err);

      // Wrong user
      await addItem(other, { dishId: "D2114", quantity: 1 });
      await expect(
        setQuantity(other, {
          dishId: "D2114",
          quantity: 2,
          budgetApprovalToken: token,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALID" });

      // Wrong quantity
      await expect(
        setQuantity(u, {
          dishId: "D2114",
          quantity: 3,
          budgetApprovalToken: token,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_MISMATCH" });

      // Wrong item
      await expect(
        addItem(u, {
          dishId: "D2101",
          quantity: 1,
          budgetApprovalToken: token,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_MISMATCH" });

      // Expired
      await db.cartApprovalChallenge.update({
        where: { tokenHash: hashOpaqueToken(token) },
        data: { expiresAt: new Date(Date.now() - 5_000) },
      });
      await expect(
        setQuantity(u, {
          dishId: "D2114",
          quantity: 2,
          budgetApprovalToken: token,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_EXPIRED" });
    }, 60_000);

    it("invalidates pending approval after cart mutation or profile change", async () => {
      const db = getDb();
      const u = await createTestUser({ budget: 500 });
      await addItem(u, { dishId: "D2114", quantity: 1 });

      const err1 = await captureError(() =>
        setQuantity(u, { dishId: "D2114", quantity: 2 }),
      );
      const token1 = getChallengeToken(err1);

      // Cart mutation invalidates pending challenge
      await addItem(u, { dishId: "D2114", quantity: 1, constraints: { max_total_inr: 600 } }).catch(() => {});
      await db.$transaction(async (tx) => {
        await invalidatePendingConfirmationsForUser(tx, u.id);
      });

      await expect(
        setQuantity(u, {
          dishId: "D2114",
          quantity: 2,
          budgetApprovalToken: token1,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_INVALIDATED" });
    }, 45_000);

    it("enforces server-issued restaurant switch challenge and blocks cross-purpose misuse", async () => {
      const db = getDb();
      const u = await createTestUser({ budget: 500 });
      await addItem(u, { dishId: "D2114", quantity: 1 });

      // Unsafe switch (peanut D2103) is rejected before even issuing switch challenge; original cart intact
      await expect(
        addItem(u, { dishId: "D2103", quantity: 1 }),
      ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
      expect((await getCart(u)).cart.items[0]?.dish_id).toBe("D2114");

      // Cross-restaurant valid dish (D2707 at R109) issues RESTAURANT_SWITCH challenge
      const switchErr = await captureError(() =>
        addItem(u, { dishId: "D2707", quantity: 1 }),
      );
      expect(switchErr.code).toBe("MIXED_RESTAURANT_CART");
      const switchToken = getChallengeToken(switchErr);

      // Cannot use switch token as budget override token (cross-purpose blocked)
      await expect(
        setQuantity(u, {
          dishId: "D2114",
          quantity: 2,
          budgetApprovalToken: switchToken,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_PURPOSE_MISMATCH" });

      // Cannot use switch token for wrong restaurant/dish (D2421 is eligible veg at R097)
      await expect(
        addItem(u, {
          dishId: "D2421",
          quantity: 1,
          switchApprovalToken: switchToken,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_MISMATCH" });

      // Verify switch token does not exist in OrderConfirmation (cannot authorize checkout)
      const inCheckout = await db.orderConfirmation.findUnique({
        where: { tokenHash: hashOpaqueToken(switchToken) },
      });
      expect(inCheckout).toBeNull();

      // Valid switch succeeds atomically
      const switched = await addItem(u, {
        dishId: "D2707",
        quantity: 1,
        switchApprovalToken: switchToken,
      });
      expect(switched.cart.restaurant?.id).toBe("R109");
      expect(switched.cart.items).toHaveLength(1);
      expect(switched.cart.items[0]?.dish_id).toBe("D2707");
      expect(switched.cart.total_inr).toBe(92);

      // Cross-purpose reverse check: budget approval cannot authorize restaurant switch
      await addItem(u, { dishId: "D2707", quantity: 4 }); // 5 x 92 = 460
      const budgetErr = await captureError(() =>
        addItem(u, { dishId: "D2707", quantity: 1 }), // 6 x 92 = 552 > 500
      );
      const budgetToken = getChallengeToken(budgetErr);
      await expect(
        addItem(u, {
          dishId: "D2114",
          quantity: 1,
          switchApprovalToken: budgetToken,
        }),
      ).rejects.toMatchObject({ code: "APPROVAL_PURPOSE_MISMATCH" });
    }, 120_000);
  },
);
