import { z } from "zod";
import {
  DISH_VEG_TYPES,
  SUPPORTED_CITIES,
  USER_DIETS,
} from "@/lib/config/constants";
import { SORT_OPTIONS } from "@/lib/validation/search";

export const sortBySchema = z.enum(SORT_OPTIONS);
export const supportedCitySchema = z.enum(SUPPORTED_CITIES);
export const userDietSchema = z.enum(USER_DIETS);
export const dishVegTypeSchema = z.enum(DISH_VEG_TYPES);

/**
 * Pure JSON-Schema-friendly string array for MCP input schemas.
 * Alias normalization and unsupported-allergen rejection run via
 * `allergensListSchema` inside tool handlers so emitted JSON Schema stays clean.
 */
export const allergenInputArraySchema = z
  .array(z.string().min(1).max(40))
  .max(20)
  .describe(
    "Additional allergens to exclude (supported: peanut, tree_nut, dairy, gluten, soy, egg, shellfish; aliases like 'peanuts' normalized). Cannot remove profile allergens.",
  );

export const locationContextSchema = z.object({
  city: supportedCitySchema,
  lat: z.number(),
  lng: z.number(),
  approximate_location: z.boolean(),
  location_source: z.enum(["saved_default_address", "city_centroid_fallback"]),
});

export const paginationMetaSchema = z.object({
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  total_items: z.number().int().min(0),
  total_pages: z.number().int().min(0),
  has_next: z.boolean(),
  has_prev: z.boolean(),
});

export const eligibilityReasonSchema = z.string();

export const matchingDishSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price_inr: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  eta_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  allergen_note: z.string(),
});

export const dishResultSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price_inr: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  travel_minutes: z.number().int().positive(),
  eta_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  eligible: z.boolean(),
  availability: z.enum([
    "AVAILABLE",
    "UNAVAILABLE_CLOSED_RESTAURANT",
    "RESTRICTED",
  ]),
  allergen_note: z.string(),
  eligibility_reasons: z.array(eligibilityReasonSchema),
});
