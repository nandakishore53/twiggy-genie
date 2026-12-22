export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

export type SupportedCity = (typeof SUPPORTED_CITIES)[number];

export const USER_DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type UserDietValue = (typeof USER_DIETS)[number];

export const DISH_VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type DishVegTypeValue = (typeof DISH_VEG_TYPES)[number];

export const KNOWN_ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

export const COMMERCE_CONFIG = {
  /** Delivery fee is zero in v1 so total constraints match dish prices directly. */
  deliveryFeeInr: 0,
  /** Tax is zero in v1. */
  taxInr: 0,
  /** Order confirmation expires after 5 minutes. */
  confirmationTtlSeconds: 300,
  /** Orders strictly greater than INR 2000 require a second server-issued confirmation challenge. */
  highValueThresholdInr: 2000,
  /** Allowed spice levels in the official dataset include 0. */
  minSpiceLevel: 0,
  maxSpiceLevel: 5,
  /** Authoritative cancellation stages. */
  cancellableStatuses: ["PLACED", "ACCEPTED"] as const,
  /** Authoritative single-restaurant cart policy. */
  singleRestaurantCart: true,
} as const;

/**
 * Serverless timestamp-based order lifecycle thresholds in seconds (scale = 1).
 * CANCELLED always overrides simulated progression.
 */
export const ORDER_STAGE_SECONDS = {
  PLACED_MAX: 30,
  ACCEPTED_MAX: 90,
  PREPARING_MAX: 180,
  OUT_FOR_DELIVERY_MAX: 300,
} as const;

/**
 * Deterministic delivery simulation parameters (no paid map APIs).
 * These values represent documented simulation assumptions.
 */
export const DELIVERY_CONFIG = {
  earthRadiusKm: 6371,
  roadDistanceFactor: 1.3,
  deliverySpeedKmh: 20,
  minTravelMinutes: 5,
} as const;

export const OFFICIAL_DATASET_EXPECTED = {
  restaurants: 120,
  dishes: 3000,
  intents: 40,
  dishesPerRestaurant: 25,
  cities: 6,
} as const;
