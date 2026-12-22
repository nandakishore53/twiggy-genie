import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getCart } from "@/lib/commerce/cart-service";
import {
  READ_ONLY_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  viewCartInputSchema,
  viewCartOutputSchema,
} from "@/lib/mcp/schemas/view-cart";

export function registerViewCartTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "Read the authenticated user's persistent cart and revalidate all items against current profile diet, allergens, restaurant availability, ETA, and budget rules. Takes an empty object ({}); ownership is strictly derived from the bearer token. Never mutates the cart, removes items silently, or exposes sensitive tokens/hashes. Monetary values are integer INR (zero fees/tax in v1); orders above ₹2000 require additional high-value confirmation at checkout.",
      inputSchema: viewCartInputSchema,
      outputSchema: viewCartOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      try {
        const { cart } = await getCart(ctx.user);

        // Explicit safe projection (never exposes internal hashes, tokens, or raw descriptions).
        const safeCart = {
          id: cart.id,
          version: cart.version,
          restaurant: cart.restaurant
            ? {
                id: cart.restaurant.id,
                name: cart.restaurant.name,
                city: cart.restaurant.city,
                cuisine: cart.restaurant.cuisine,
                rating: cart.restaurant.rating,
                is_open: cart.restaurant.is_open,
                open_hours: cart.restaurant.open_hours,
                price_band: cart.restaurant.price_band,
                distance_km: cart.restaurant.distance_km,
                travel_minutes: cart.restaurant.travel_minutes,
                approximate_location: cart.restaurant.approximate_location,
              }
            : null,
          items: cart.items.map((item) => ({
            dish_id: item.dish_id,
            dish_name: item.dish_name,
            restaurant_id: item.restaurant_id,
            quantity: item.quantity,
            unit_price_inr: item.unit_price_inr,
            line_total_inr: item.line_total_inr,
            veg_type: item.veg_type,
            jain_friendly: item.jain_friendly,
            allergens: item.allergens,
            spice_level: item.spice_level,
            prep_minutes: item.prep_minutes,
            rating: item.rating,
            eligible: item.eligible,
            allergen_note: item.allergen_note,
            eligibility_reasons: item.eligibility_reasons,
          })),
          item_count: cart.item_count,
          subtotal_inr: cart.subtotal_inr,
          delivery_fee_inr: cart.delivery_fee_inr,
          tax_inr: cart.tax_inr,
          total_inr: cart.total_inr,
          estimated_eta_minutes: cart.estimated_eta_minutes,
          budget_inr: cart.budget_inr,
          remaining_budget_inr: cart.remaining_budget_inr,
          requires_high_value_confirmation:
            cart.requires_high_value_confirmation,
          checkout_eligible: cart.checkout_eligible,
          active_constraints: cart.active_constraints,
          violations: cart.violations,
          warnings: cart.warnings,
        };

        return toMcpStructuredResult({
          cart: safeCart,
          version: safeCart.version,
          restaurant: safeCart.restaurant,
          items: safeCart.items,
          item_count: safeCart.item_count,
          subtotal_inr: safeCart.subtotal_inr,
          delivery_fee_inr: safeCart.delivery_fee_inr,
          tax_inr: safeCart.tax_inr,
          total_inr: safeCart.total_inr,
          estimated_eta_minutes: safeCart.estimated_eta_minutes,
          budget_inr: safeCart.budget_inr,
          remaining_budget_inr: safeCart.remaining_budget_inr,
          requires_high_value_confirmation:
            safeCart.requires_high_value_confirmation,
          checkout_eligible: safeCart.checkout_eligible,
          active_constraints: safeCart.active_constraints,
          violations: safeCart.violations,
          warnings: safeCart.warnings,
        });
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
