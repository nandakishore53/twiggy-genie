import { z } from "zod";
import {
  DISH_VEG_TYPES,
  KNOWN_ALLERGENS,
  OFFICIAL_DATASET_EXPECTED,
  SUPPORTED_CITIES,
  USER_DIETS,
} from "@/lib/config/constants";

const openHoursRegex = /^\d{2}:\d{2}-\d{2}:\d{2}$/;

export const restaurantRecordSchema = z.object({
  id: z.string().trim().regex(/^R\d{3,}$/, "Restaurant ID must match R###"),
  name: z.string().trim().min(1),
  city: z.enum(SUPPORTED_CITIES),
  cuisine: z.string().trim().min(1),
  // Raw description is treated as untrusted inert data.
  description: z.string(),
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
  rating: z.number().finite().min(0).max(5),
  open_hours: z.string().trim().regex(openHoursRegex, "Invalid open_hours format"),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

export const dishRecordSchema = z.object({
  id: z.string().trim().regex(/^D\d{4,}$/, "Dish ID must match D####"),
  restaurant_id: z
    .string()
    .trim()
    .regex(/^R\d{3,}$/, "restaurant_id must match R###"),
  name: z.string().trim().min(1),
  veg_type: z.enum(DISH_VEG_TYPES),
  jain_friendly: z.boolean(),
  // Official dataset contains spice_level 0..5.
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(KNOWN_ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().finite().min(0).max(5),
});

export const intentRecordSchema = z.object({
  id: z.number().int().positive(),
  profile: z.object({
    diet: z.enum(USER_DIETS),
    allergens: z.array(z.enum(KNOWN_ALLERGENS)),
    city: z.enum(SUPPORTED_CITIES),
    budget: z.number().int().positive().optional(),
  }),
  text: z.string().trim().min(1),
  expect: z.record(z.string(), z.unknown()),
});

export type RestaurantRecord = z.infer<typeof restaurantRecordSchema>;
export type DishRecord = z.infer<typeof dishRecordSchema>;
export type IntentRecord = z.infer<typeof intentRecordSchema>;

export interface DatasetStats {
  restaurantCount: number;
  dishCount: number;
  intentCount: number;
  openRestaurants: number;
  closedRestaurants: number;
  closedRestaurantIds: string[];
  cities: Record<string, number>;
  cuisines: Record<string, number>;
  priceBands: Record<string, number>;
  vegTypes: Record<string, number>;
  jainFriendlyCount: number;
  spiceLevels: Record<string, number>;
  allergenCounts: Record<string, number>;
  duplicateDishNamePairs: number;
  priceRangeInr: { min: number; max: number; avg: number };
}

export interface DatasetValidationResult {
  valid: boolean;
  errors: string[];
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
  intents: IntentRecord[];
  stats: DatasetStats | null;
}

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

/**
 * Pure validator for the parsed official dataset JSON arrays.
 * Does not execute or interpret any strings inside restaurant descriptions or dish names.
 */
export function validateOfficialDataset(input: {
  restaurants: unknown;
  dishes: unknown;
  intents: unknown;
}): DatasetValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(input.restaurants)) {
    errors.push("restaurants.json must be a JSON array");
  }
  if (!Array.isArray(input.dishes)) {
    errors.push("dishes.json must be a JSON array");
  }
  if (!Array.isArray(input.intents)) {
    errors.push("intents.json must be a JSON array");
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
      restaurants: [],
      dishes: [],
      intents: [],
      stats: null,
    };
  }

  const restaurants: RestaurantRecord[] = [];
  const restaurantIds = new Set<string>();
  (input.restaurants as unknown[]).forEach((item, index) => {
    const parsed = restaurantRecordSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(
        `restaurants[${index}]: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
      );
      return;
    }
    if (restaurantIds.has(parsed.data.id)) {
      errors.push(`Duplicate restaurant ID: ${parsed.data.id}`);
      return;
    }
    restaurantIds.add(parsed.data.id);
    restaurants.push(parsed.data);
  });

  if (restaurants.length !== OFFICIAL_DATASET_EXPECTED.restaurants) {
    errors.push(
      `Expected ${OFFICIAL_DATASET_EXPECTED.restaurants} restaurants, found ${restaurants.length}`,
    );
  }

  const dishes: DishRecord[] = [];
  const dishIds = new Set<string>();
  const orphanDishIds: string[] = [];
  (input.dishes as unknown[]).forEach((item, index) => {
    const parsed = dishRecordSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(
        `dishes[${index}]: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
      );
      return;
    }
    if (dishIds.has(parsed.data.id)) {
      errors.push(`Duplicate dish ID: ${parsed.data.id}`);
      return;
    }
    if (!restaurantIds.has(parsed.data.restaurant_id)) {
      orphanDishIds.push(`${parsed.data.id}->${parsed.data.restaurant_id}`);
      return;
    }
    if (parsed.data.jain_friendly && parsed.data.veg_type !== "veg") {
      errors.push(
        `Dish ${parsed.data.id} is marked jain_friendly but veg_type is ${parsed.data.veg_type}`,
      );
    }
    dishIds.add(parsed.data.id);
    dishes.push(parsed.data);
  });

  if (orphanDishIds.length > 0) {
    errors.push(
      `Found ${orphanDishIds.length} orphan dishes referencing missing restaurants (sample: ${orphanDishIds.slice(0, 5).join(", ")})`,
    );
  }

  if (dishes.length !== OFFICIAL_DATASET_EXPECTED.dishes) {
    errors.push(
      `Expected ${OFFICIAL_DATASET_EXPECTED.dishes} dishes, found ${dishes.length}`,
    );
  }

  const intents: IntentRecord[] = [];
  const intentIds = new Set<number>();
  (input.intents as unknown[]).forEach((item, index) => {
    const parsed = intentRecordSchema.safeParse(item);
    if (!parsed.success) {
      errors.push(
        `intents[${index}]: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join(", ")}`,
      );
      return;
    }
    if (intentIds.has(parsed.data.id)) {
      errors.push(`Duplicate intent ID: ${parsed.data.id}`);
      return;
    }
    intentIds.add(parsed.data.id);
    intents.push(parsed.data);
  });

  if (intents.length !== OFFICIAL_DATASET_EXPECTED.intents) {
    errors.push(
      `Expected ${OFFICIAL_DATASET_EXPECTED.intents} intents, found ${intents.length}`,
    );
  }

  const cities: Record<string, number> = {};
  const cuisines: Record<string, number> = {};
  const priceBands: Record<string, number> = {};
  const closedRestaurantIds: string[] = [];
  for (const r of restaurants) {
    increment(cities, r.city);
    increment(cuisines, r.cuisine);
    increment(priceBands, String(r.price_band));
    if (!r.is_open) closedRestaurantIds.push(r.id);
  }

  const vegTypes: Record<string, number> = {};
  const spiceLevels: Record<string, number> = {};
  const allergenCounts: Record<string, number> = {};
  const nameCounts = new Map<string, number>();
  let jainFriendlyCount = 0;
  let minPrice = Number.POSITIVE_INFINITY;
  let maxPrice = Number.NEGATIVE_INFINITY;
  let sumPrice = 0;

  for (const d of dishes) {
    increment(vegTypes, d.veg_type);
    increment(spiceLevels, String(d.spice_level));
    if (d.jain_friendly) jainFriendlyCount += 1;
    if (d.allergens.length === 0) {
      increment(allergenCounts, "(none)");
    } else {
      for (const a of d.allergens) increment(allergenCounts, a);
    }
    const pairKey = `${d.restaurant_id}::${d.name}`;
    nameCounts.set(pairKey, (nameCounts.get(pairKey) ?? 0) + 1);
    minPrice = Math.min(minPrice, d.price);
    maxPrice = Math.max(maxPrice, d.price);
    sumPrice += d.price;
  }

  let duplicateDishNamePairs = 0;
  for (const count of nameCounts.values()) {
    if (count > 1) duplicateDishNamePairs += 1;
  }

  const stats: DatasetStats = {
    restaurantCount: restaurants.length,
    dishCount: dishes.length,
    intentCount: intents.length,
    openRestaurants: restaurants.length - closedRestaurantIds.length,
    closedRestaurants: closedRestaurantIds.length,
    closedRestaurantIds,
    cities,
    cuisines,
    priceBands,
    vegTypes,
    jainFriendlyCount,
    spiceLevels,
    allergenCounts,
    duplicateDishNamePairs,
    priceRangeInr: {
      min: Number.isFinite(minPrice) ? minPrice : 0,
      max: Number.isFinite(maxPrice) ? maxPrice : 0,
      avg: dishes.length > 0 ? Math.round(sumPrice / dishes.length) : 0,
    },
  };

  return {
    valid: errors.length === 0,
    errors,
    restaurants,
    dishes,
    intents,
    stats,
  };
}
