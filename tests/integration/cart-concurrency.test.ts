import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import {
  addItem,
  getCart,
  removeItem,
  replaceItem,
  setQuantity,
} from "@/lib/commerce/cart-service";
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

describe.skipIf(!hasIsolatedTestDb)(
  "Phase 2C.1 — Real database concurrency tests (A–E)",
  () => {
    const createdUserIds: string[] = [];

    async function createUser(budget: number | null): Promise<AuthenticatedUser> {
      const db = getDb();
      const user = await db.user.create({
        data: {
          name: `Conc2C1 ${crypto.randomBytes(3).toString("hex")}`,
          email: null,
          passwordHash: null,
          userType: "EVAL",
          isEvalUser: true,
          diet: "veg",
          allergens: ["peanut"],
          defaultBudgetInr: budget,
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
        await db.cartApprovalChallenge.deleteMany({
          where: { userId: { in: createdUserIds } },
        });
        await db.cart.deleteMany({ where: { userId: { in: createdUserIds } } });
        await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      }
      await disconnectDb();
    });

    it("TEST A — Budget race (3 rounds): two concurrent ₹272 additions under ₹500", async () => {
      for (let round = 1; round <= 3; round += 1) {
        const u = await createUser(500);
        const results = await Promise.allSettled([
          addItem(u, { dishId: "D2114", quantity: 1 }),
          addItem(u, { dishId: "D2114", quantity: 1 }),
        ]);
        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const rejected = results.filter((r) => r.status === "rejected");
        expect(fulfilled.length).toBeLessThanOrEqual(1);
        expect(fulfilled.length).toBe(1);
        expect(rejected.length).toBe(1);

        const finalCart = (await getCart(u)).cart;
        expect(finalCart.items).toHaveLength(1);
        expect(finalCart.items[0]?.quantity).toBe(1);
        expect(finalCart.total_inr).toBe(272);
        console.log(`TEST A round ${round}: ok=${fulfilled.length}, rejected=${rejected.length}, total=${finalCart.total_inr}`);
      }
    }, 90_000);

    it("TEST B — Lost updates (2 rounds): 5 simultaneous additions preserve every committed increment", async () => {
      for (let round = 1; round <= 2; round += 1) {
        const u = await createUser(null);
        const results = await Promise.allSettled(
          Array.from({ length: 5 }, () =>
            addItem(u, { dishId: "D2114", quantity: 1 }),
          ),
        );
        const okCount = results.filter((r) => r.status === "fulfilled").length;
        const conflicts = results.filter(
          (r) =>
            r.status === "rejected" &&
            r.reason instanceof AppError &&
            r.reason.code === "CART_VERSION_CONFLICT",
        ).length;
        const finalCart = (await getCart(u)).cart;
        const actualQty = finalCart.items[0]?.quantity ?? 0;

        expect(actualQty).toBe(okCount);
        expect(finalCart.total_inr).toBe(okCount * 272);
        expect(finalCart.items).toHaveLength(okCount > 0 ? 1 : 0);
        console.log(`TEST B round ${round}: ok=${okCount}, versionConflicts=${conflicts}, finalQty=${actualQty}, total=${finalCart.total_inr}`);
      }
    }, 90_000);

    it("TEST C — Stale cart version (2 rounds): exactly one succeeds, other gets CART_VERSION_CONFLICT", async () => {
      for (let round = 1; round <= 2; round += 1) {
        const u = await createUser(null);
        const initial = await addItem(u, { dishId: "D2114", quantity: 1 });
        const v = initial.cart.version;

        const results = await Promise.allSettled([
          setQuantity(u, { dishId: "D2114", quantity: 2, expectedVersion: v }),
          replaceItem(u, {
            old_dish_id: "D2114",
            new_dish_id: "D2101",
            expected_version: v,
          }),
        ]);
        const fulfilled = results.filter((r) => r.status === "fulfilled");
        const versionConflicts = results.filter(
          (r) =>
            r.status === "rejected" &&
            r.reason instanceof AppError &&
            r.reason.code === "CART_VERSION_CONFLICT",
        );
        expect(fulfilled).toHaveLength(1);
        expect(versionConflicts).toHaveLength(1);
        console.log(`TEST C round ${round}: fulfilled=${fulfilled.length}, versionConflicts=${versionConflicts.length}`);
      }
    }, 60_000);

    it("TEST D — Concurrent single-use approval consumption (2 rounds): at most one commits", async () => {
      for (let round = 1; round <= 2; round += 1) {
        const u = await createUser(500);
        await addItem(u, { dishId: "D2114", quantity: 1 });

        let token = "";
        try {
          await setQuantity(u, { dishId: "D2114", quantity: 2 });
        } catch (err) {
          if (err instanceof AppError) {
            token = (
              err.details?.approval_challenge as { challenge_token: string }
            ).challenge_token;
          }
        }
        expect(token.length).toBeGreaterThan(16);

        const results = await Promise.allSettled([
          setQuantity(u, {
            dishId: "D2114",
            quantity: 2,
            budgetApprovalToken: token,
          }),
          setQuantity(u, {
            dishId: "D2114",
            quantity: 2,
            budgetApprovalToken: token,
          }),
        ]);
        const fulfilled = results.filter((r) => r.status === "fulfilled");
        expect(fulfilled).toHaveLength(1);
        expect((await getCart(u)).cart.total_inr).toBe(544);
        console.log(`TEST D round ${round}: fulfilled=${fulfilled.length}, rejected=${results.length - fulfilled.length}`);
      }
    }, 60_000);

    it("TEST E — Simultaneous replacement & removal (2 rounds): cart remains internally consistent", async () => {
      for (let round = 1; round <= 2; round += 1) {
        const u = await createUser(null);
        await addItem(u, { dishId: "D2114", quantity: 1 });

        await Promise.allSettled([
          replaceItem(u, { old_dish_id: "D2114", new_dish_id: "D2101" }),
          removeItem(u, "D2114"),
        ]);

        const finalCart = (await getCart(u)).cart;
        const dishIds = new Set(finalCart.items.map((i) => i.dish_id));
        expect(dishIds.size).toBe(finalCart.items.length);
        for (const item of finalCart.items) {
          expect(item.quantity).toBeGreaterThan(0);
        }
        if (finalCart.items.length === 0) {
          expect(finalCart.restaurant).toBeNull();
          expect(finalCart.total_inr).toBe(0);
        } else {
          expect(finalCart.restaurant?.id).toBe("R085");
          expect(finalCart.total_inr).toBe(
            finalCart.items.reduce((s, i) => s + i.line_total_inr, 0),
          );
        }
        console.log(`TEST E round ${round}: items=${finalCart.items.length}, total=${finalCart.total_inr}, version=${finalCart.version}`);
      }
    }, 60_000);
  },
);
