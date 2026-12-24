export interface RecommendationCardDTO {
  index: number;
  restaurant_id: string;
  restaurant_name: string;
  restaurant_rating?: number;
  cuisine?: string;
  dish_id: string;
  dish_name: string;
  veg_type?: "veg" | "egg" | "nonveg";
  jain_friendly?: boolean;
  price_inr: number;
  eta_minutes: number;
  spice_level: number;
  allergens?: string[];
  allergen_note: string;
}

export interface OrderPreviewItemDTO {
  dish_id?: string;
  dish_name: string;
  quantity: number;
  unit_price_inr?: number;
  line_total_inr: number;
}

export type StructuredAssistantPayload =
  | { type: "text"; message: string }
  | { type: "clarification"; question: string }
  | {
      type: "recommendations";
      message: string;
      items: RecommendationCardDTO[];
    }
  | {
      type: "cart_summary";
      message: string;
      item_count: number;
      total_inr: number;
      remaining_budget_inr: number | null;
      estimated_eta_minutes: number | null;
    }
  | {
      type: "order_preview";
      message: string;
      pending_action_id?: string;
      expires_at?: string;
      restaurant_name?: string;
      items?: OrderPreviewItemDTO[];
      subtotal_inr?: number;
      delivery_fee_inr?: number;
      tax_inr?: number;
      total_inr: number;
      estimated_eta_minutes: number;
      delivery_address?: {
        label: string;
        city: string;
        approximate_location: boolean;
      };
      requires_high_value_confirmation: boolean;
    }
  | {
      type: "approval_required";
      pending_action_id?: string;
      action_type: string;
      summary?: string;
      message: string;
      expires_at: string;
      current_budget_inr?: number;
      strict_under_budget_inr?: number | null;
      proposed_total_inr?: number;
      exceeded_by_inr?: number;
      current_restaurant_name?: string;
      proposed_restaurant_name?: string;
      dish_name?: string;
      quantity?: number;
      total_inr?: number;
      threshold_inr?: number;
      order_number?: string;
      restaurant_name?: string;
      item_summary?: string;
    }
  | {
      type: "order_confirmation";
      order_id: string;
      order_number: string;
      restaurant_name?: string;
      items?: OrderPreviewItemDTO[];
      total_inr: number;
      estimated_eta_minutes?: number;
      status: string;
      can_cancel?: boolean;
      placed_at?: string;
      message: string;
    }
  | {
      type: "order_tracking";
      order_id: string;
      order_number?: string;
      restaurant_name?: string;
      total_inr?: number;
      status: string;
      progress_percent: number;
      can_cancel?: boolean;
      estimated_eta_minutes?: number;
      message: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export function formatGroundedRecommendationsMessage(
  items: Array<{
    index: number;
    restaurant_name: string;
    dish_name: string;
    price_inr: number;
    eta_minutes: number;
    allergen_note: string;
  }>,
  isHinglish = false,
): string {
  if (items.length === 0) {
    return isHinglish
      ? "Aapki saari conditions (diet, allergy, budget/ETA) ke saath koi matching dish nahi mili. Kya main thoda alag cuisine ya option dikhaun?"
      : "No eligible dishes matched all of your restrictions right now. Would you like me to check a different cuisine or relax a preference (never your diet or allergies)?";
  }

  const lines = items
    .slice(0, 5)
    .map(
      (item) =>
        `${item.index}. ${item.dish_name} — ${item.restaurant_name} | ₹${item.price_inr} | ~${item.eta_minutes} min (${item.allergen_note})`,
    );

  const footer = isHinglish
    ? "\nKaunsi item add karni hai? Jaise 'pehle wala add karo'."
    : "\nClick Add to cart on any card, or reply with which option you'd like (e.g., 'add the first one').";

  return (
    (isHinglish ? "Ye safe options mile:\n" : "Here are your eligible options:\n") +
    lines.join("\n") +
    footer
  );
}
