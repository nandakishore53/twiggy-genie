import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { disconnectDb, getDb } from "@/lib/db/client";

loadLocalEnv();

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());

describe.skipIf(!hasDatabaseUrl)("Neon PostgreSQL catalogue integrity", () => {
  beforeAll(() => {
    getDb();
  });

  afterAll(async () => {
    await disconnectDb();
  });

  it("connects to PostgreSQL and exposes all 12 application tables", async () => {
    const db = getDb();
    const ping = await db.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    expect(ping[0]?.ok).toBe(1);

    const tables = await db.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name::text AS table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `;
    const names = tables.map((t) => t.table_name);

    for (const expectedTable of [
      "User",
      "Address",
      "Restaurant",
      "Dish",
      "Cart",
      "CartItem",
      "OrderConfirmation",
      "Order",
      "OrderItem",
      "Conversation",
      "Message",
      "EvalRun",
      "_prisma_migrations",
    ]) {
      expect(names).toContain(expectedTable);
    }
  });

  it("contains exactly 120 restaurants across 6 cities and 3000 dishes", async () => {
    const db = getDb();
    const [restaurantCount, dishCount, cityGroups, perRestaurant] =
      await Promise.all([
        db.restaurant.count(),
        db.dish.count(),
        db.restaurant.groupBy({ by: ["city"], _count: { id: true } }),
        db.dish.groupBy({ by: ["restaurantId"], _count: { id: true } }),
      ]);

    expect(restaurantCount).toBe(120);
    expect(dishCount).toBe(3000);
    expect(cityGroups).toHaveLength(6);
    expect(cityGroups.every((g) => g._count.id === 20)).toBe(true);
    expect(perRestaurant).toHaveLength(120);
    expect(perRestaurant.every((g) => g._count.id === 25)).toBe(true);
  });

  it("retrieves R001 and D0001 with expected official values", async () => {
    const db = getDb();
    const r001 = await db.restaurant.findUnique({ where: { id: "R001" } });
    const d0001 = await db.dish.findUnique({ where: { id: "D0001" } });

    expect(r001).not.toBeNull();
    expect(r001?.city).toBe("Bengaluru");
    expect(r001?.isOpen).toBe(true);

    expect(d0001).not.toBeNull();
    expect(d0001?.restaurantId).toBe("R001");
    expect(d0001?.priceInr).toBe(343);
    expect(d0001?.vegType).toBe("veg");
  });

  it("stores closed restaurant R013 as unavailable (9 closed total)", async () => {
    const db = getDb();
    const [r013, closedCount] = await Promise.all([
      db.restaurant.findUnique({ where: { id: "R013" } }),
      db.restaurant.count({ where: { isOpen: false } }),
    ]);

    expect(r013).not.toBeNull();
    expect(r013?.isOpen).toBe(false);
    expect(closedCount).toBe(9);
  });

  it("supports Jain-friendly, spice_level=0, and allergen filtering queries", async () => {
    const db = getDb();
    const [jainCount, jainNonVegCount, zeroSpiceCount, peanutFreeCount, peanutCount] =
      await Promise.all([
        db.dish.count({ where: { jainFriendly: true } }),
        db.dish.count({ where: { jainFriendly: true, vegType: { not: "veg" } } }),
        db.dish.count({ where: { spiceLevel: 0 } }),
        db.dish.count({ where: { NOT: { allergens: { has: "peanut" } } } }),
        db.dish.count({ where: { allergens: { has: "peanut" } } }),
      ]);

    expect(jainCount).toBe(768);
    expect(jainNonVegCount).toBe(0);
    expect(zeroSpiceCount).toBe(430);
    expect(peanutCount).toBe(372);
    expect(peanutFreeCount).toBe(3000 - 372);
  });

  it("has zero orphan dishes", async () => {
    const db = getDb();
    const orphans = await db.$queryRaw<Array<{ count: number }>>`
      SELECT COUNT(*)::int AS count
      FROM "Dish" d
      LEFT JOIN "Restaurant" r ON r."id" = d."restaurantId"
      WHERE r."id" IS NULL
    `;
    expect(orphans[0]?.count ?? 0).toBe(0);
  });
});
