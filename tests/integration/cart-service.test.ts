import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import {
  addItem,
  clearCart,
  getCart,
  removeItem,
  replaceItem,
  setQuantity,
} from "@/lib/commerce/cart-service";
import { addToCartSchema } from "@/lib/validation/cart";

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

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 2C — 18 individual cart scenarios (isolated TEST_DATABASE_URL)",
  () => {
    const createdUserIds: string[] = [];

    async function createTestUser(opts: {
      diet?: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens?: string[];
      budget?: number | null;
      city?: string;
    } = {}): Promise<AuthenticatedUser> {
      const db = getDb();
      const user = await db.user.create({
        data: {
          name: `Cart2C1 ${crypto.randomBytes(3).toString("hex")}`,
          email: null,
          passwordHash: null,
          userType: "EVAL",
          isEvalUser: true,
          diet: opts.diet ?? "veg",
          allergens: opts.allergens ?? ["peanut"],
          defaultBudgetInr: opts.budget === undefined ? 500 : opts.budget,
          city: opts.city ?? "Bengaluru",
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

    it("1. adds D2114 quantity 1 (₹272, remaining ₹228, ETA 21 min)", async () => {
      const u = await createTestUser();
      const res = await addItem(u, { dishId: "D2114", quantity: 1 });
      expect(res.cart.total_inr).toBe(272);
      expect(res.cart.remaining_budget_inr).toBe(228);
      expect(res.cart.estimated_eta_minutes).toBe(21);
    }, 30_000);

    it("2. rejects D2114 quantity 2 under ₹500 budget (excess ₹44, qty stays 1)", async () => {
      const u = await createTestUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      await expect(
        setQuantity(u, { dishId: "D2114", quantity: 2 }),
      ).rejects.toMatchObject({
        code: "BUDGET_EXCEEDED",
        details: {
          proposed_total_inr: 544,
          current_budget_inr: 500,
          exceeded_by_inr: 44,
          can_request_override: true,
        },
      });
      expect((await getCart(u)).cart.items[0]?.quantity).toBe(1);
    }, 30_000);

    it("3. rejects D2103 for peanut allergy", async () => {
      const u = await createTestUser();
      await expect(
        addItem(u, { dishId: "D2103", quantity: 1 }),
      ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
    }, 30_000);

    it("4. rejects D2121 for vegetarian user", async () => {
      const u = await createTestUser();
      await expect(
        addItem(u, { dishId: "D2121", quantity: 1 }),
      ).rejects.toMatchObject({ code: "DIET_VIOLATION" });
    }, 30_000);

    it("5. replaces D2114 with D2101 (₹272, ETA 24 min)", async () => {
      const u = await createTestUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const res = await replaceItem(u, {
        old_dish_id: "D2114",
        new_dish_id: "D2101",
        quantity: 1,
      });
      expect(res.cart.total_inr).toBe(272);
      expect(res.cart.estimated_eta_minutes).toBe(24);
      expect(res.cart.items[0]?.dish_id).toBe("D2101");
    }, 30_000);

    it("6. failed unsafe replacement (D2103) preserves original cart", async () => {
      const u = await createTestUser();
      const added = await addItem(u, { dishId: "D2114", quantity: 1 });
      await expect(
        replaceItem(u, {
          old_dish_id: "D2114",
          new_dish_id: "D2103",
          quantity: 1,
        }),
      ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
      const after = await getCart(u);
      expect(after.cart.items[0]?.dish_id).toBe("D2114");
      expect(after.cart.version).toBe(added.cart.version);
    }, 30_000);

    it("7. cross-restaurant conflict (D2707 from R109) preserves cart", async () => {
      const u = await createTestUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      await expect(
        addItem(u, { dishId: "D2707", quantity: 1 }),
      ).rejects.toMatchObject({
        code: "MIXED_RESTAURANT_CART",
        details: { requires_switch_approval: true },
      });
      expect((await getCart(u)).cart.restaurant?.id).toBe("R085");
    }, 30_000);

    it("8. rejects dish D0301 from closed restaurant R013", async () => {
      const u = await createTestUser({
        diet: "nonveg",
        allergens: [],
        budget: null,
      });
      await expect(
        addItem(u, { dishId: "D0301", quantity: 1 }),
      ).rejects.toMatchObject({ code: "RESTAURANT_CLOSED" });
    }, 30_000);

    it("9. removes final cart item and clears restaurant association", async () => {
      const u = await createTestUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const res = await removeItem(u, "D2114");
      expect(res.cart.items).toHaveLength(0);
      expect(res.cart.total_inr).toBe(0);
      expect(res.cart.restaurant).toBeNull();
      expect(res.cart.estimated_eta_minutes).toBeNull();
      expect(res.cart.checkout_eligible).toBe(false);
    }, 30_000);

    it("10. detects high-value cart for 8x D2114 (₹2176)", async () => {
      const u = await createTestUser({ budget: null });
      const res = await addItem(u, { dishId: "D2114", quantity: 8 });
      expect(res.cart.total_inr).toBe(2176);
      expect(res.cart.requires_high_value_confirmation).toBe(true);
    }, 30_000);

    it("11. preserves duplicate dish names as distinct cart lines (D2114 + D2120 = ₹613, ETA 29)", async () => {
      const u = await createTestUser({ budget: null });
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const res = await addItem(u, { dishId: "D2120", quantity: 1 });
      expect(res.cart.items).toHaveLength(2);
      expect(res.cart.total_inr).toBe(613);
      expect(res.cart.estimated_eta_minutes).toBe(29);
    }, 30_000);

    it("12. rejects D2107 for tree_nut allergy", async () => {
      const u = await createTestUser({ allergens: ["tree_nut"] });
      await expect(
        addItem(u, { dishId: "D2107", quantity: 1 }),
      ).rejects.toMatchObject({ code: "ALLERGEN_CONFLICT" });
    }, 30_000);

    it("13. enforces persistent max ETA restriction on subsequent replacement", async () => {
      const u = await createTestUser({ budget: null });
      await addItem(u, {
        dishId: "D2114",
        quantity: 1,
        constraints: { max_eta_minutes: 22 },
      });
      await expect(
        replaceItem(u, { old_dish_id: "D2114", new_dish_id: "D2101" }),
      ).rejects.toMatchObject({ code: "ETA_EXCEEDED" });
    }, 30_000);

    it("14. enforces cross-user cart isolation", async () => {
      const uA = await createTestUser();
      const uB = await createTestUser();
      await addItem(uA, { dishId: "D2114", quantity: 1 });
      expect((await getCart(uB)).cart.items).toHaveLength(0);
      await expect(removeItem(uB, "D2114")).rejects.toMatchObject({
        code: "CART_ITEM_NOT_FOUND",
      });
    }, 30_000);

    it("15. invalidates pending OrderConfirmation after cart quantity change", async () => {
      const db = getDb();
      const u = await createTestUser({ budget: null });
      const added = await addItem(u, { dishId: "D2114", quantity: 1 });
      const conf = await db.orderConfirmation.create({
        data: {
          userId: u.id,
          cartId: added.cart.id,
          cartVersion: added.cart.version,
          restaurantId: "R085",
          tokenHash: crypto.randomBytes(32).toString("hex"),
          cartSnapshotHash: "snap-15",
          cartSnapshot: {},
          subtotalInr: 272,
          totalInr: 272,
          addressSnapshot: {},
          constraintsSnapshot: {},
          stage: "PREVIEWED",
          expiresAt: new Date(Date.now() + 300_000),
        },
      });
      await setQuantity(u, { dishId: "D2114", quantity: 2 });
      const after = await db.orderConfirmation.findUniqueOrThrow({
        where: { id: conf.id },
      });
      expect(after.stage).toBe("INVALIDATED");
      expect(after.invalidatedAt).not.toBeNull();
    }, 30_000);

    it("16. enforces ₹500 budget under concurrent additions (no ₹544 cart)", async () => {
      const u = await createTestUser({ budget: 500 });
      const [a, b] = await Promise.allSettled([
        addItem(u, { dishId: "D2114", quantity: 1 }),
        addItem(u, { dishId: "D2114", quantity: 1 }),
      ]);
      expect([a, b].filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const finalCart = (await getCart(u)).cart;
      expect(finalCart.total_inr).toBe(272);
      expect(finalCart.items[0]?.quantity).toBe(1);
      await clearCart(u);
    }, 30_000);

    it("17. rejects untrusted client-supplied price field", () => {
      const parsed = addToCartSchema.safeParse({
        dish_id: "D2114",
        quantity: 1,
        price: 1,
      });
      expect(parsed.success).toBe(false);
    });

    it("18. marks existing cart ineligible after allergy profile change while allowing removal", async () => {
      const u = await createTestUser({ allergens: [], budget: null });
      await addItem(u, { dishId: "D2103", quantity: 1 });
      const updatedUser: AuthenticatedUser = { ...u, allergens: ["peanut"] };
      const view = await getCart(updatedUser);
      expect(view.cart.checkout_eligible).toBe(false);
      expect(
        view.cart.violations.some((v) => v.code === "ALLERGEN_CONFLICT"),
      ).toBe(true);
      const cleared = await removeItem(updatedUser, "D2103");
      expect(cleared.cart.items).toHaveLength(0);
    }, 30_000);
  },
);
