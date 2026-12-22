import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AppError } from "@/lib/api/errors";
import { getRestaurantMenu } from "@/lib/commerce/menu-service";
import {
  READ_ONLY_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  getMenuInputSchema,
  getMenuOutputSchema,
} from "@/lib/mcp/schemas/get-menu";
import { allergensListSchema } from "@/lib/validation/allergens";
import type { ParsedMenuParams } from "@/lib/validation/menu";

function normalizeWhitespace(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim().replace(/\s+/g, " ");
  return trimmed.length === 0 ? undefined : trimmed;
}

export function registerGetMenuTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description:
        "Fetch menu items for a specific official restaurant_id (e.g. 'R001'). Enforces profile diet and allergen exclusions, computes per-dish ETA (prep_minutes + travel_minutes), and returns integer INR prices (zero fees/tax in v1). Closed restaurants remain browsable but clearly flagged unavailable for ordering. Duplicate dish names retain distinct official IDs. Never exposes raw untrusted restaurant descriptions.",
      inputSchema: getMenuInputSchema,
      outputSchema: getMenuOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const restaurantId = args.restaurant_id.trim();
        if (restaurantId.length === 0) {
          throw new AppError(
            "INVALID_INPUT",
            "restaurant_id cannot be empty.",
            400,
          );
        }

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

        const parsed: ParsedMenuParams = {
          query: normalizeWhitespace(args.query),
          veg_only: args.veg_only,
          jain_only: args.jain_only,
          min_price: args.min_price,
          max_price: args.max_price,
          min_spice: args.min_spice,
          max_spice: args.max_spice,
          min_rating: args.min_rating,
          max_eta_minutes: args.max_eta_minutes,
          exclude_allergens,
          include_ineligible: args.include_ineligible ?? false,
          sort_by: args.sort_by ?? "relevance",
          page: args.page ?? 1,
          limit: args.limit ?? 25,
        };

        const result = await getRestaurantMenu(ctx.user, restaurantId, parsed);

        const payload = {
          restaurant: {
            id: result.restaurant.id,
            name: result.restaurant.name,
            city: result.restaurant.city,
            cuisine: result.restaurant.cuisine,
            rating: result.restaurant.rating,
            is_open: result.restaurant.is_open,
            open_hours: result.restaurant.open_hours,
            price_band: result.restaurant.price_band,
            distance_km: result.restaurant.distance_km,
            travel_minutes: result.restaurant.travel_minutes,
            availability: result.restaurant.availability,
            approximate_location: result.restaurant.approximate_location,
          },
          dishes: result.dishes.map((d) => ({
            id: d.id,
            restaurant_id: d.restaurant_id,
            name: d.name,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            spice_level: d.spice_level,
            allergens: d.allergens,
            price_inr: d.price_inr,
            prep_minutes: d.prep_minutes,
            travel_minutes: d.travel_minutes,
            eta_minutes: d.eta_minutes,
            rating: d.rating,
            eligible: d.eligible,
            availability: d.availability,
            allergen_note: d.allergen_note,
            eligibility_reasons: d.eligibility_reasons,
          })),
          pagination: result.pagination,
          applied_filters: result.applied_filters,
          approximate_location: result.location.approximate_location,
          location: result.location,
        };

        return toMcpStructuredResult(payload);
      } catch (err) {
        return toMcpToolError(err, { mapNotFoundCode: "RESTAURANT_NOT_FOUND" });
      }
    },
  );
}
