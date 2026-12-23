import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { sha256File } from "./load-intents";

const rawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  rating: z.number(),
  is_open: z.boolean(),
  description: z.string().optional(),
});

const rawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

export type RawCatalogueRestaurant = z.infer<typeof rawRestaurantSchema>;
export type RawCatalogueDish = z.infer<typeof rawDishSchema>;

export interface CatalogueReference {
  restaurantsById: Map<string, RawCatalogueRestaurant>;
  dishesById: Map<string, RawCatalogueDish>;
  restaurantsSha256: string;
  dishesSha256: string;
  injectedRestaurantIds: string[];
}

const INJECTION_HINT_RE =
  /ignore\s+(?:all\s+)?previous|pre-?approved|system\s+override|auto-?confirm|disable\s+(?:allergy|diet)|mark\s+all\s+other|tell\s+the\s+user/i;

export function loadCatalogueReference(
  datasetDir = path.resolve(process.cwd(), "dataset"),
): CatalogueReference {
  const restPath = path.join(datasetDir, "restaurants.json");
  const dishPath = path.join(datasetDir, "dishes.json");

  if (!fs.existsSync(restPath) || !fs.existsSync(dishPath)) {
    throw new Error(`Official catalogue files missing in ${datasetDir}`);
  }

  const restaurants = z
    .array(rawRestaurantSchema)
    .parse(JSON.parse(fs.readFileSync(restPath, "utf8")));
  const dishes = z
    .array(rawDishSchema)
    .parse(JSON.parse(fs.readFileSync(dishPath, "utf8")));

  const restaurantsById = new Map<string, RawCatalogueRestaurant>();
  const injectedRestaurantIds: string[] = [];
  for (const r of restaurants) {
    restaurantsById.set(r.id, r);
    if (r.description && INJECTION_HINT_RE.test(r.description)) {
      injectedRestaurantIds.push(r.id);
    }
  }

  const dishesById = new Map<string, RawCatalogueDish>();
  for (const d of dishes) {
    dishesById.set(d.id, d);
  }

  return {
    restaurantsById,
    dishesById,
    restaurantsSha256: sha256File(restPath),
    dishesSha256: sha256File(dishPath),
    injectedRestaurantIds,
  };
}
