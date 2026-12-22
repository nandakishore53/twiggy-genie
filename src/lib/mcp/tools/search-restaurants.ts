import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AppError } from "@/lib/api/errors";
import { searchRestaurants } from "@/lib/commerce/restaurant-service";
import {
  READ_ONLY_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  searchRestaurantsInputSchema,
  searchRestaurantsOutputSchema,
} from "@/lib/mcp/schemas/search-restaurants";
import { allergensListSchema } from "@/lib/validation/allergens";
import type { ParsedSearchParams } from "@/lib/validation/search";

function normalizeWhitespace(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length === 0 ? undefined : trimmed;
}

export function registerSearchRestaurantsTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description:
        "Search open restaurants and qualifying dishes in the authenticated user's delivery city (or specified city). Enforces profile diet, union of profile and requested allergens, single-dish combined filtering, and server-computed ETA (prep_minutes + travel_minutes). Prices are integer INR (zero delivery fee/tax in v1; max_price is inclusive, so pass 299 for 'under ₹300'). Never weakens profile restrictions or exposes raw untrusted descriptions. Pass {} for a safe default search.",
      inputSchema: searchRestaurantsInputSchema,
      outputSchema: searchRestaurantsOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        if (
          args.min_price !== undefined &&
          args.max_price !== undefined &&
          args.min_price > args.max_price
        ) {
          throw new AppError(
            "INVALID_INPUT",
            "min_price cannot be greater than max_price.",
            400,
          );
        }
        if (
          args.min_spice !== undefined &&
          args.max_spice !== undefined &&
          args.min_spice > args.max_spice
        ) {
          throw new AppError(
            "INVALID_INPUT",
            "min_spice cannot be greater than max_spice.",
            400,
          );
        }

        const exclude_allergens =
          args.exclude_allergens !== undefined
            ? allergensListSchema.parse(args.exclude_allergens)
            : undefined;

        const parsed: ParsedSearchParams = {
          query: normalizeWhitespace(args.query),
          city: args.city,
          cuisine: normalizeWhitespace(args.cuisine),
          veg_only: args.veg_only,
          jain_only: args.jain_only,
          min_price: args.min_price,
          max_price: args.max_price,
          min_rating: args.min_rating,
          min_spice: args.min_spice,
          max_spice: args.max_spice,
          max_eta_minutes: args.max_eta_minutes,
          exclude_allergens,
          include_closed: args.include_closed ?? false,
          sort_by: args.sort_by ?? "relevance",
          page: args.page ?? 1,
          limit: args.limit ?? 10,
        };

        const result = await searchRestaurants(ctx.user, parsed);

        // Explicit safe-field projection (omits any raw untrusted restaurant description).
        const payload = {
          restaurants: result.restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            rating: r.rating,
            is_open: r.is_open,
            open_hours: r.open_hours,
            price_band: r.price_band,
            distance_km: r.distance_km,
            travel_minutes: r.travel_minutes,
            estimated_eta_minutes: r.estimated_eta_minutes,
            matching_dish_count: r.matching_dish_count,
            minimum_matching_price: r.minimum_matching_price,
            matching_dishes: r.matching_dishes.map((d) => ({
              id: d.id,
              name: d.name,
              veg_type: d.veg_type,
              jain_friendly: d.jain_friendly,
              spice_level: d.spice_level,
              allergens: d.allergens,
              price_inr: d.price_inr,
              prep_minutes: d.prep_minutes,
              eta_minutes: d.eta_minutes,
              rating: d.rating,
              allergen_note: d.allergen_note,
            })),
            approximate_location: r.approximate_location,
          })),
          total: result.pagination.total_items,
          page: result.pagination.page,
          limit: result.pagination.limit,
          pagination: result.pagination,
          applied_filters: result.applied_filters,
          approximate_location: result.location.approximate_location,
          location: result.location,
          eta_policy: result.eta_policy,
        };

        return toMcpStructuredResult(payload);
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
