import crypto from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { assertDistinctTestDatabaseUrl } from "@/lib/db/test-guard";
import { disconnectDb, getDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { updateUserProfile } from "@/lib/auth/profile-service";
import { addItem, getCart, setQuantity } from "@/lib/commerce/cart-service";
import { previewOrder } from "@/lib/commerce/order-preview";
import { placeOrder } from "@/lib/commerce/order-service";
import { cancelOrder } from "@/lib/commerce/order-cancellation";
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
  "Phase 2D — Real database order concurrency tests (A–F)",
  () => {
    const createdUserIds: string[] = [];

    async function createUser(options?: {
      diet?: "veg" | "jain" | "eggetarian" | "nonveg";
      allergens?: string[];
      budget?: number | null;
      city?: string;
    }): Promise<AuthenticatedUser> {
      const city = options?.city ?? "Bengaluru";
      const db = getDb();
      const user = await db.user.create({
        data: {
          name: `OrdConc ${crypto.randomBytes(3).toString("hex")}`,
          email: null,
          passwordHash: null,
          userType: "EVAL",
          isEvalUser: true,
          diet: options?.diet ?? "veg",
          allergens: options?.allergens ?? [],
          defaultBudgetInr: options?.budget ?? null,
          city,
          addresses: {
            create: {
              label: "Home",
              street: "Test Rd",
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

    it("TEST A — 5 simultaneous placeOrder calls with same confirmation create exactly 1 order", async () => {
      const db = getDb();
      const u = await createUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const preview = await previewOrder(u);

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, () =>
          placeOrder(u, { confirmation_id: preview.confirmation_id }),
        ),
      );
      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(4);
      expect(await db.order.count({ where: { userId: u.id } })).toBe(1);
      console.log(`ORDER TEST A: fulfilled=${fulfilled.length}, rejected=${rejected.length}`);
    }, 60_000);

    it("TEST B — concurrent high-value confirmation attempts create at most 1 order", async () => {
      const db = getDb();
      const u = await createUser();
      await addItem(u, { dishId: "D2114", quantity: 8 });
      const preview = await previewOrder(u);

      // Concurrent initial calls -> only 1 should issue a usable second-stage challenge
      const stage1 = await Promise.allSettled([
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
      ]);
      const issued = stage1
        .filter((r): r is PromiseRejectedResult => r.status === "rejected")
        .map((r) => r.reason)
        .filter(
          (e): e is AppError =>
            e instanceof AppError &&
            e.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" &&
            typeof e.details?.high_value_confirmation_id === "string",
        );
      expect(issued).toHaveLength(1);
      const hvTok = issued[0]!.details!.high_value_confirmation_id as string;

      // Concurrent final calls -> exactly 1 order
      const stage2 = await Promise.allSettled([
        placeOrder(u, {
          confirmation_id: preview.confirmation_id,
          high_value_confirmation_id: hvTok,
        }),
        placeOrder(u, {
          confirmation_id: preview.confirmation_id,
          high_value_confirmation_id: hvTok,
        }),
      ]);
      expect(stage2.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(await db.order.count({ where: { userId: u.id } })).toBe(1);
      console.log(`ORDER TEST B: challengesIssued=${issued.length}, ordersCreated=1`);
    }, 60_000);

    it("TEST C — simultaneous cart mutation and checkout stay consistent", async () => {
      const db = getDb();
      const u = await createUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const preview = await previewOrder(u);

      const [mut, place] = await Promise.allSettled([
        setQuantity(u, { dishId: "D2114", quantity: 2 }),
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
      ]);
      const orders = await db.order.findMany({ where: { userId: u.id } });
      if (orders.length === 1) {
        // Must have charged exact previewed ₹272, never unapproved ₹544
        expect(orders[0]?.totalInr).toBe(272);
      } else {
        expect(orders).toHaveLength(0);
        expect((await getCart(u)).cart.items[0]?.quantity).toBe(2);
      }
      console.log(`ORDER TEST C: mutation=${mut.status}, checkout=${place.status}, orders=${orders.length}`);
    }, 60_000);

    it("TEST D — concurrent order cancellation succeeds exactly once", async () => {
      const u = await createUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });
      const preview = await previewOrder(u);
      const order = await placeOrder(u, {
        confirmation_id: preview.confirmation_id,
      });

      const results = await Promise.allSettled([
        cancelOrder(u, order.order_id, "r1"),
        cancelOrder(u, order.order_id, "r2"),
      ]);
      const fulfilled = results.filter((r) => r.status === "fulfilled");
      const rejected = results.filter((r) => r.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      console.log(`ORDER TEST D: fulfilled=${fulfilled.length}, rejected=${rejected.length}`);
    }, 60_000);

    it("TEST E — concurrent preview generation leaves at most 1 active preview", async () => {
      const db = getDb();
      const u = await createUser();
      await addItem(u, { dishId: "D2114", quantity: 1 });

      const results = await Promise.allSettled([
        previewOrder(u),
        previewOrder(u),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
      const active = await db.orderConfirmation.count({
        where: {
          userId: u.id,
          consumedAt: null,
          invalidatedAt: null,
          stage: "PREVIEWED",
        },
      });
      expect(active).toBe(1);
      console.log(`ORDER TEST E: activePreviews=${active}`);
    }, 60_000);

    it("TEST F — concurrent checkout and profile restriction change serialize strictly via Cart lock", async () => {
      const db = getDb();
      const nonvegDish = await db.dish.findFirstOrThrow({
        where: {
          vegType: "nonveg",
          restaurant: { city: "Bengaluru", isOpen: true },
        },
        select: { id: true, name: true },
      });

      const u = await createUser({ diet: "nonveg" });
      await addItem(u, { dishId: nonvegDish.id, quantity: 1 });
      const preview = await previewOrder(u);

      const [placeRes, profileRes] = await Promise.allSettled([
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
        updateUserProfile(u.id, { diet: "veg" }),
      ]);

      expect(profileRes.status).toBe("fulfilled");
      const invalidatedCount =
        profileRes.status === "fulfilled"
          ? profileRes.value.invalidatedConfirmations
          : -1;

      const updatedUser = await db.user.findUniqueOrThrow({
        where: { id: u.id },
        select: { diet: true },
      });
      expect(updatedUser.diet).toBe("veg");

      const orders = await db.order.findMany({
        where: { userId: u.id },
        include: { items: true },
      });

      if (orders.length === 1) {
        // placeOrder won the Cart lock BEFORE updateUserProfile:
        // confirmation was already consumed, so profile update invalidated 0 confirmations.
        expect(placeRes.status).toBe("fulfilled");
        expect(invalidatedCount).toBe(0);
        expect(orders[0]?.items[0]?.vegTypeSnapshot).toBe("nonveg");
      } else {
        // updateUserProfile won the Cart lock BEFORE placeOrder:
        // confirmation was invalidated (count=1), so checkout MUST fail cleanly.
        expect(orders).toHaveLength(0);
        expect(placeRes.status).toBe("rejected");
        expect(invalidatedCount).toBe(1);
      }

      console.log(
        `ORDER TEST F: checkout=${placeRes.status}, profileChange=${profileRes.status}, invalidated=${invalidatedCount}, orders=${orders.length}`,
      );
    }, 60_000);

    it("SCENARIO A — nonveg preview invalidated when profile switches to veg before checkout", async () => {
      const db = getDb();
      const nonvegDish = await db.dish.findFirstOrThrow({
        where: {
          vegType: "nonveg",
          restaurant: { city: "Bengaluru", isOpen: true },
        },
        select: { id: true },
      });

      const u = await createUser({ diet: "nonveg" });
      await addItem(u, { dishId: nonvegDish.id, quantity: 1 });
      const preview = await previewOrder(u);

      const profileUpdate = await updateUserProfile(u.id, { diet: "veg" });
      expect(profileUpdate.invalidatedConfirmations).toBe(1);

      await expect(
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
      ).rejects.toThrow();

      expect(await db.order.count({ where: { userId: u.id } })).toBe(0);
      console.log("SCENARIO A: invalidated=1, stale nonveg checkout rejected, orders=0");
    }, 60_000);

    it("SCENARIO B — peanut dish preview invalidated when profile adds peanut allergy before checkout", async () => {
      const db = getDb();
      const peanutDish = await db.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          allergens: { has: "peanut" },
          restaurant: { city: "Bengaluru", isOpen: true },
        },
        select: { id: true },
      });

      const u = await createUser({ diet: "veg", allergens: [] });
      await addItem(u, { dishId: peanutDish.id, quantity: 1 });
      const preview = await previewOrder(u);

      const profileUpdate = await updateUserProfile(u.id, {
        allergens: ["peanut"],
      });
      expect(profileUpdate.invalidatedConfirmations).toBe(1);

      await expect(
        placeOrder(u, { confirmation_id: preview.confirmation_id }),
      ).rejects.toThrow();

      expect(await db.order.count({ where: { userId: u.id } })).toBe(0);
      console.log("SCENARIO B: invalidated=1, peanut checkout rejected, orders=0");
    }, 60_000);

    it("SCENARIO C — high-value challenge cannot bypass allergen restrictions added after challenge issuance", async () => {
      const db = getDb();
      const peanutDish = await db.dish.findFirstOrThrow({
        where: {
          vegType: "veg",
          allergens: { has: "peanut" },
          priceInr: { gte: 250 },
          restaurant: { city: "Bengaluru", isOpen: true },
        },
        select: { id: true, priceInr: true },
      });
      const qty = Math.ceil(2001 / peanutDish.priceInr);

      const u = await createUser({ diet: "veg", allergens: [] });
      await addItem(u, { dishId: peanutDish.id, quantity: qty });
      const preview = await previewOrder(u);
      expect(preview.requires_high_value_confirmation).toBe(true);

      let hvToken = "";
      try {
        await placeOrder(u, { confirmation_id: preview.confirmation_id });
        throw new Error("Expected HIGH_VALUE_CONFIRMATION_REQUIRED");
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        const appErr = err as AppError;
        expect(appErr.code).toBe("HIGH_VALUE_CONFIRMATION_REQUIRED");
        hvToken = appErr.details?.high_value_confirmation_id as string;
      }
      expect(hvToken.length).toBeGreaterThan(16);

      // Now add peanut allergy and verify HV challenge + original confirmation are BOTH blocked.
      const profileUpdate = await updateUserProfile(u.id, {
        allergens: ["peanut"],
      });
      expect(profileUpdate.invalidatedConfirmations).toBe(1);

      await expect(
        placeOrder(u, {
          confirmation_id: preview.confirmation_id,
          high_value_confirmation_id: hvToken,
        }),
      ).rejects.toThrow();

      expect(await db.order.count({ where: { userId: u.id } })).toBe(0);
      // Cart items remain preserved (never silently deleted on failed checkout).
      expect((await getCart(u)).cart.items.length).toBe(1);
      console.log("SCENARIO C (HV + allergen): invalidated=1, checkout rejected, orders=0, cart preserved");
    }, 60_000);
  },
);
