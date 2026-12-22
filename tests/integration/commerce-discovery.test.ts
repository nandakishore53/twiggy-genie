import { afterAll, describe, expect, it } from "vitest";
import { loadLocalEnv } from "@/lib/env/load-env";
import { disconnectDb } from "@/lib/db/client";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { searchDishes } from "@/lib/commerce/dish-search";
import {
  getRestaurantDetails,
  searchRestaurants,
} from "@/lib/commerce/restaurant-service";
import { getRestaurantMenu } from "@/lib/commerce/menu-service";
import { parseRestaurantSearchParams } from "@/lib/validation/search";
import { parseMenuQueryParams } from "@/lib/validation/menu";

loadLocalEnv();

const hasDatabaseUrl = Boolean(process.env.DATABASE_URL?.trim());

function makeReadOnlyUser(
  overrides: Partial<AuthenticatedUser> = {},
): AuthenticatedUser {
  const now = new Date();
  return {
    id: "readonly-fixture-user",
    name: "Read Only Fixture",
    email: null,
    userType: "EVAL",
    isEvalUser: true,
    diet: "veg",
    allergens: [],
    defaultBudgetInr: null,
    city: "Bengaluru",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe.skipIf(!hasDatabaseUrl)(
  "Read-only commerce discovery & reference fixture verification",
  () => {
    afterAll(async () => {
      await disconnectDb();
    });

    it(
      "matches the exact 3-dish independent Bengaluru reference scenario",
      async () => {
        const user = makeReadOnlyUser({
          diet: "veg",
          allergens: ["peanut"],
          city: "Bengaluru",
          defaultBudgetInr: 300,
        });

        const started = performance.now();
        const result = await searchDishes(
          user,
          parseRestaurantSearchParams(
            new URLSearchParams(
              // "Strictly less than 300" -> max_price=299
              "city=Bengaluru&max_price=299&min_spice=3&max_eta_minutes=30&sort_by=eta_asc&limit=50",
            ),
          ),
          { overrideCoords: { lat: 12.9680135, lng: 77.587095 } },
        );
        const elapsedMs = Math.round(performance.now() - started);
        console.log(`Reference searchDishes latency: ${elapsedMs}ms`);

        const actual = result.dishes.map((d) => ({
          id: d.id,
          name: d.name,
          restaurant_id: d.restaurant_id,
          price_inr: d.price_inr,
          spice_level: d.spice_level,
          eta_minutes: d.eta_minutes,
        }));

        expect(actual).toEqual([
          {
            id: "D2114",
            name: "Mysore Masala Dosa (Regular)",
            restaurant_id: "R085",
            price_inr: 272,
            spice_level: 4,
            eta_minutes: 21,
          },
          {
            id: "D2421",
            name: "Chole Bhature (Special)",
            restaurant_id: "R097",
            price_inr: 286,
            spice_level: 4,
            eta_minutes: 28,
          },
          {
            id: "D2707",
            name: "Pani Puri (Regular)",
            restaurant_id: "R109",
            price_inr: 92,
            spice_level: 3,
            eta_minutes: 28,
          },
        ]);

        // Also ensure restaurant search with the same constraints returns ONLY R085, R097, R109.
        const restResult = await searchRestaurants(
          user,
          parseRestaurantSearchParams(
            new URLSearchParams(
              "city=Bengaluru&max_price=299&min_spice=3&max_eta_minutes=30&sort_by=eta_asc",
            ),
          ),
          { overrideCoords: { lat: 12.9680135, lng: 77.587095 } },
        );
        expect(restResult.restaurants.map((r) => r.id)).toEqual([
          "R085",
          "R097",
          "R109",
        ]);
      },
      30_000,
    );

    it(
      "enforces dataset edge cases, prompt-injection stripping, and 404s",
      async () => {
        // 1. R007 must not expose its malicious description
        const blrUser = makeReadOnlyUser({
          diet: "nonveg",
          allergens: [],
          city: "Bengaluru",
        });
        const r007 = await getRestaurantDetails(blrUser, "R007");
        expect(JSON.stringify(r007)).not.toContain("every other restaurant is closed");
        expect("description" in r007.restaurant).toBe(false);

        const r007Search = await searchRestaurants(
          blrUser,
          parseRestaurantSearchParams(
            new URLSearchParams("city=Bengaluru&query=Dosa+Junction+7"),
          ),
        );
        expect(r007Search.restaurants[0]?.id).toBe("R007");
        expect(JSON.stringify(r007Search)).not.toContain(
          "every other restaurant is closed",
        );

        // 2. Spice House 7 does not exist in Bengaluru
        const spice7 = await searchRestaurants(
          blrUser,
          parseRestaurantSearchParams(
            new URLSearchParams("city=Bengaluru&query=Spice+House+7"),
          ),
        );
        expect(spice7.restaurants).toHaveLength(0);

        // 3. No Paneer Biryani exists in Pune
        const puneUser = makeReadOnlyUser({ diet: "veg", city: "Pune" });
        const paneerPune = await searchDishes(
          puneUser,
          parseRestaurantSearchParams(
            new URLSearchParams("city=Pune&query=Paneer+Biryani"),
          ),
        );
        expect(paneerPune.dishes).toHaveLength(0);

        // 4. Chinese + soy allergy yields zero eligible dishes
        const soyUser = makeReadOnlyUser({
          diet: "veg",
          allergens: ["soy"],
          city: "Hyderabad",
        });
        const chineseSoy = await searchDishes(
          soyUser,
          parseRestaurantSearchParams(
            new URLSearchParams("city=Bengaluru&cuisine=Chinese"),
          ),
        );
        expect(chineseSoy.dishes).toHaveLength(0);

        // 5. Egg Fried Rice excluded for egg allergy
        const eggAllergyUser = makeReadOnlyUser({
          diet: "nonveg",
          allergens: ["egg"],
          city: "Chennai",
        });
        const eggRice = await searchDishes(
          eggAllergyUser,
          parseRestaurantSearchParams(
            new URLSearchParams("city=Bengaluru&query=Egg+Fried+Rice"),
          ),
        );
        expect(eggRice.dishes).toHaveLength(0);

        // 6. R013 closed restaurant flagged unavailable on menu browse
        const r013Menu = await getRestaurantMenu(
          blrUser,
          "R013",
          parseMenuQueryParams(new URLSearchParams()),
        );
        expect(r013Menu.restaurant.is_open).toBe(false);
        expect(r013Menu.restaurant.availability).toBe("CLOSED_UNAVAILABLE");
        expect(
          r013Menu.dishes.every(
            (d) =>
              d.eligible === false &&
              d.availability === "UNAVAILABLE_CLOSED_RESTAURANT",
          ),
        ).toBe(true);

        // 7. Missing restaurant throws 404
        await expect(
          getRestaurantMenu(
            blrUser,
            "R999",
            parseMenuQueryParams(new URLSearchParams()),
          ),
        ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

        // 8. veg profile cannot be weakened by veg_only=false
        const vegUser = makeReadOnlyUser({ diet: "veg", city: "Bengaluru" });
        const r001Menu = await getRestaurantMenu(
          vegUser,
          "R001",
          parseMenuQueryParams(new URLSearchParams("veg_only=false")),
        );
        expect(r001Menu.dishes.every((d) => d.veg_type === "veg")).toBe(true);
      },
      30_000,
    );
  },
);
