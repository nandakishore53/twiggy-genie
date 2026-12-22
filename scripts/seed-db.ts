import { loadLocalEnv } from "../src/lib/env/load-env";
import { disconnectDb, getDb } from "../src/lib/db/client";
import { Prisma } from "../src/generated/prisma/client";
import { OFFICIAL_DATASET_EXPECTED } from "../src/lib/config/constants";
import { loadAndValidateOfficialDataset } from "./validate-dataset";

const RESTAURANT_BATCH_SIZE = 120;
const DISH_BATCH_SIZE = 250;

function chunk<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    batches.push(items.slice(i, i + size));
  }
  return batches;
}

async function main(): Promise<void> {
  loadLocalEnv();

  const validation = await loadAndValidateOfficialDataset();
  if (!validation.valid) {
    console.error("Refusing to seed: dataset validation failed.");
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  const { restaurants, dishes } = validation;
  const db = getDb();
  const now = new Date();

  try {
    console.log(
      `Seeding ${restaurants.length} restaurants in ${Math.ceil(restaurants.length / RESTAURANT_BATCH_SIZE)} batch(es)...`,
    );

    for (const batch of chunk(restaurants, RESTAURANT_BATCH_SIZE)) {
      const values = batch.map(
        (r) => Prisma.sql`(
          ${r.id},
          ${r.name},
          ${r.city},
          ${r.cuisine},
          ${r.description},
          ${r.lat},
          ${r.lng},
          ${r.rating},
          ${r.open_hours},
          ${r.is_open},
          ${r.price_band},
          ${now},
          ${now}
        )`,
      );

      await db.$executeRaw(Prisma.sql`
        INSERT INTO "Restaurant" (
          "id", "name", "city", "cuisine", "description",
          "lat", "lng", "rating", "openHours", "isOpen", "priceBand",
          "createdAt", "updatedAt"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("id") DO UPDATE SET
          "name" = EXCLUDED."name",
          "city" = EXCLUDED."city",
          "cuisine" = EXCLUDED."cuisine",
          "description" = EXCLUDED."description",
          "lat" = EXCLUDED."lat",
          "lng" = EXCLUDED."lng",
          "rating" = EXCLUDED."rating",
          "openHours" = EXCLUDED."openHours",
          "isOpen" = EXCLUDED."isOpen",
          "priceBand" = EXCLUDED."priceBand",
          "updatedAt" = EXCLUDED."updatedAt"
      `);
    }

    console.log(
      `Seeding ${dishes.length} dishes in ${Math.ceil(dishes.length / DISH_BATCH_SIZE)} batch(es)...`,
    );

    for (const batch of chunk(dishes, DISH_BATCH_SIZE)) {
      const values = batch.map(
        (d) => Prisma.sql`(
          ${d.id},
          ${d.restaurant_id},
          ${d.name},
          ${d.veg_type}::"DishVegType",
          ${d.jain_friendly},
          ${d.spice_level},
          ${d.allergens}::text[],
          ${d.price},
          ${d.prep_minutes},
          ${d.rating},
          ${now},
          ${now}
        )`,
      );

      await db.$executeRaw(Prisma.sql`
        INSERT INTO "Dish" (
          "id", "restaurantId", "name", "vegType", "jainFriendly",
          "spiceLevel", "allergens", "priceInr", "prepMinutes", "rating",
          "createdAt", "updatedAt"
        )
        VALUES ${Prisma.join(values)}
        ON CONFLICT ("id") DO UPDATE SET
          "restaurantId" = EXCLUDED."restaurantId",
          "name" = EXCLUDED."name",
          "vegType" = EXCLUDED."vegType",
          "jainFriendly" = EXCLUDED."jainFriendly",
          "spiceLevel" = EXCLUDED."spiceLevel",
          "allergens" = EXCLUDED."allergens",
          "priceInr" = EXCLUDED."priceInr",
          "prepMinutes" = EXCLUDED."prepMinutes",
          "rating" = EXCLUDED."rating",
          "updatedAt" = EXCLUDED."updatedAt"
      `);
    }

    const expectedRestaurantIds = new Set(restaurants.map((r) => r.id));
    const expectedDishIds = new Set(dishes.map((d) => d.id));

    const [dbRestaurants, dbDishes] = await Promise.all([
      db.restaurant.findMany({ select: { id: true } }),
      db.dish.findMany({ select: { id: true } }),
    ]);

    const dbRestaurantIds = new Set(dbRestaurants.map((r) => r.id));
    const dbDishIds = new Set(dbDishes.map((d) => d.id));

    const missingRestaurants = [...expectedRestaurantIds].filter(
      (id) => !dbRestaurantIds.has(id),
    );
    const unexpectedRestaurants = [...dbRestaurantIds].filter(
      (id) => !expectedRestaurantIds.has(id),
    );
    const missingDishes = [...expectedDishIds].filter(
      (id) => !dbDishIds.has(id),
    );
    const unexpectedDishes = [...dbDishIds].filter(
      (id) => !expectedDishIds.has(id),
    );

    console.log(
      JSON.stringify(
        {
          expectedRestaurants: OFFICIAL_DATASET_EXPECTED.restaurants,
          actualRestaurants: dbRestaurants.length,
          missingRestaurants,
          unexpectedRestaurants,
          expectedDishes: OFFICIAL_DATASET_EXPECTED.dishes,
          actualDishes: dbDishes.length,
          missingDishCount: missingDishes.length,
          unexpectedDishCount: unexpectedDishes.length,
        },
        null,
        2,
      ),
    );

    if (missingRestaurants.length > 0 || missingDishes.length > 0) {
      console.error("Seed verification FAILED: missing official records.");
      process.exitCode = 1;
      return;
    }

    console.log("Seed completed successfully. No users, carts, or orders were modified.");
  } finally {
    await disconnectDb();
  }
}

main().catch((err: unknown) => {
  console.error(
    "Database seed failed:",
    err instanceof Error ? err.message : String(err),
  );
  process.exitCode = 1;
});
