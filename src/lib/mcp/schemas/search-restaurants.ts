import { z } from "zod";
import {
  allergenInputArraySchema,
  locationContextSchema,
  matchingDishSummarySchema,
  paginationMetaSchema,
  sortBySchema,
  supportedCitySchema,
  userDietSchema,
} from "@/lib/mcp/schemas/common";

export const searchRestaurantsInputSchema = z
  .object({
    query: z
      .string()
      .max(120)
      .optional()
      .describe(
        "Optional partial search text matching restaurant name, cuisine, or dish name (case-insensitive).",
      ),
    city: supportedCitySchema
      .optional()
      .describe(
        "Optional target city. Defaults to the authenticated user's delivery city. Does not reuse coordinates from another city.",
      ),
    cuisine: z
      .string()
      .max(80)
      .optional()
      .describe("Optional partial cuisine filter (case-insensitive)."),
    veg_only: z
      .boolean()
      .optional()
      .describe(
        "If true, restrict to vegetarian dishes. Cannot weaken a vegetarian or Jain profile when false.",
      ),
    jain_only: z
      .boolean()
      .optional()
      .describe(
        "If true, restrict strictly to veg dishes marked jain_friendly=true.",
      ),
    min_price: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe("Optional inclusive minimum dish price in integer INR."),
    max_price: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Optional inclusive maximum dish price in integer INR. For 'under ₹300', pass 299.",
      ),
    min_rating: z
      .number()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional minimum restaurant rating (0 to 5)."),
    min_spice: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional minimum dish spice level (0 to 5)."),
    max_spice: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional maximum dish spice level (0 to 5)."),
    max_eta_minutes: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Optional maximum delivery ETA in minutes (prep_minutes + travel_minutes).",
      ),
    exclude_allergens: allergenInputArraySchema.optional(),
    include_closed: z
      .boolean()
      .optional()
      .describe("If true, include closed restaurants for browsing (default false)."),
    sort_by: sortBySchema
      .optional()
      .describe("Sorting option (default 'relevance')."),
    page: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("1-based page number (default 1)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(25)
      .optional()
      .describe("Results per page, 1 to 25 (default 10)."),
  })
  .strict();

export type SearchRestaurantsMcpInput = z.infer<
  typeof searchRestaurantsInputSchema
>;

export const restaurantMcpItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number().min(0).max(5),
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: z.number().int(),
  distance_km: z.number(),
  travel_minutes: z.number().int().positive(),
  estimated_eta_minutes: z.number().int().positive().nullable(),
  matching_dish_count: z.number().int().min(0),
  minimum_matching_price: z.number().int().positive().nullable(),
  matching_dishes: z.array(matchingDishSummarySchema),
  approximate_location: z.boolean(),
});

export const searchRestaurantsOutputSchema = z.object({
  restaurants: z.array(restaurantMcpItemSchema),
  total: z.number().int().min(0),
  page: z.number().int().min(1),
  limit: z.number().int().min(1),
  pagination: paginationMetaSchema,
  applied_filters: z.object({
    city: supportedCitySchema,
    effective_diet: userDietSchema,
    excluded_allergens: z.array(z.string()),
    min_price: z.number().int().nullable(),
    max_price: z.number().int().nullable(),
    min_spice: z.number().int().nullable(),
    max_spice: z.number().int().nullable(),
    min_rating: z.union([z.number(), z.null()]),
    max_eta_minutes: z.number().int().nullable(),
    include_closed: z.boolean(),
    price_boundary_note: z.string(),
  }),
  approximate_location: z.boolean(),
  location: locationContextSchema,
  eta_policy: z.string(),
});
