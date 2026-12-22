import { loadLocalEnv } from "../src/lib/env/load-env";
import { disconnectDb, getDb } from "../src/lib/db/client";
import { loadAndValidateOfficialDataset } from "./validate-dataset";

async function main(): Promise<void> {
  loadLocalEnv();

  const validation = await loadAndValidateOfficialDataset();
  if (!validation.valid) {
    console.error("Dataset validation failed before DB verification.");
    for (const err of validation.errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  const db = getDb();

  try {
    const [dbRestaurants, dbDishes] = await Promise.all([
      db.restaurant.findMany({
        select: { id: true, isOpen: true, city: true },
      }),
      db.dish.findMany({
        select: { id: true, restaurantId: true, name: true },
      }),
    ]);

    const expectedRestaurantIds = new Set(validation.restaurants.map((r) => r.id));
    const expectedDishIds = new Set(validation.dishes.map((d) => d.id));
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
    const orphanDishes = dbDishes.filter(
      (d) => !dbRestaurantIds.has(d.restaurantId),
    );
    const closedCount = dbRestaurants.filter((r) => !r.isOpen).length;

    const report = {
      status:
        missingRestaurants.length === 0 &&
        missingDishes.length === 0 &&
        orphanDishes.length === 0
          ? "ok"
          : "mismatch",
      restaurants: {
        expected: expectedRestaurantIds.size,
        actual: dbRestaurants.length,
        closed: closedCount,
        missing: missingRestaurants,
        unexpected: unexpectedRestaurants,
      },
      dishes: {
        expected: expectedDishIds.size,
        actual: dbDishes.length,
        orphans: orphanDishes.length,
        missingCount: missingDishes.length,
        missingSample: missingDishes.slice(0, 10),
        unexpectedCount: unexpectedDishes.length,
        unexpectedSample: unexpectedDishes.slice(0, 10),
      },
    };

    console.log(JSON.stringify(report, null, 2));

    if (report.status !== "ok") {
      process.exitCode = 1;
    }
  } finally {
    await disconnectDb();
  }
}

main().catch((err: unknown) => {
  console.error(
    "Seed verification failed:",
    err instanceof Error ? err.message : String(err),
  );
  process.exitCode = 1;
});
