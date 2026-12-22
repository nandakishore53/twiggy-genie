import { z } from "zod";
import {
  allergenInputArraySchema,
  dishResultSchema,
  locationContextSchema,
  paginationMetaSchema,
  sortBySchema,
} from "@/lib/mcp/schemas/common";

export const getMenuInputSchema = z
  .object({
    restaurant_id: z
      .string()
      .min(1)
      .max(32)
      .describe("Official restaurant ID (e.g. 'R001')."),
    query: z
      .string()
      .max(120)
      .optional()
      .describe("Optional partial dish name filter (case-insensitive)."),
    veg_only: z
      .boolean()
      .optional()
      .describe(
        "If true, restrict to vegetarian dishes. Cannot weaken profile diet.",
      ),
    jain_only: z
      .boolean()
      .optional()
      .describe("If true, restrict strictly to jain_friendly=true veg dishes."),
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
    min_rating: z
      .number()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional minimum dish rating (0 to 5)."),
    max_eta_minutes: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        "Optional maximum delivery ETA in minutes (prep_minutes + travel_minutes).",
      ),
    exclude_allergens: allergenInputArraySchema.optional(),
    include_ineligible: z
      .boolean()
      .optional()
      .describe(
        "If true, include restricted items clearly flagged eligible=false / availability='RESTRICTED' (default false).",
      ),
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
      .max(100)
      .optional()
      .describe("Dishes per page, 1 to 100 (default 25)."),
  })
  .strict();

export type GetMenuMcpInput = z.infer<typeof getMenuInputSchema>;

export const getMenuOutputSchema = z.object({
  restaurant: z.object({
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
    availability: z.enum(["OPEN_FOR_ORDERS", "CLOSED_UNAVAILABLE"]),
    approximate_location: z.boolean(),
  }),
  dishes: z.array(dishResultSchema),
  pagination: paginationMetaSchema,
  applied_filters: z.object({
    effective_diet: z.string(),
    excluded_allergens: z.array(z.string()),
    include_ineligible: z.boolean(),
    min_price: z.number().int().nullable(),
    max_price: z.number().int().nullable(),
    min_spice: z.number().int().nullable(),
    max_spice: z.number().int().nullable(),
    min_rating: z.union([z.number(), z.null()]),
    max_eta_minutes: z.number().int().nullable(),
  }),
  approximate_location: z.boolean(),
  location: locationContextSchema,
});
