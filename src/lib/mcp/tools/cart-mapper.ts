import type { CartDTO } from "@/lib/commerce/cart-types";

/**
 * Projects a CartDTO into an explicit safe payload shared by `view_cart` and
 * `add_to_cart`. Omits internal tokens, hashes, and raw descriptions.
 */
export function buildSafeCartMcpPayload(cart: CartDTO) {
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
    requires_high_value_confirmation: cart.requires_high_value_confirmation,
    checkout_eligible: cart.checkout_eligible,
    active_constraints: cart.active_constraints,
    violations: cart.violations,
    warnings: cart.warnings,
  };

  return {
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
    requires_high_value_confirmation: safeCart.requires_high_value_confirmation,
    checkout_eligible: safeCart.checkout_eligible,
    active_constraints: safeCart.active_constraints,
    violations: safeCart.violations,
    warnings: safeCart.warnings,
  };
}
