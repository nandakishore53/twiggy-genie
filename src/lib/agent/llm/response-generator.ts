export type StructuredAssistantPayload =
  | { type: "text"; message: string }
  | { type: "clarification"; question: string }
  | {
      type: "recommendations";
      message: string;
      items: Array<{
        index: number;
        restaurant_id: string;
        restaurant_name: string;
        dish_id: string;
        dish_name: string;
        price_inr: number;
        eta_minutes: number;
        spice_level: number;
        allergen_note: string;
      }>;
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
      total_inr: number;
      estimated_eta_minutes: number;
      requires_high_value_confirmation: boolean;
    }
  | {
      type: "approval_required";
      action_type: string;
      message: string;
      expires_at: string;
    }
  | {
      type: "order_confirmation";
      order_id: string;
      order_number: string;
      total_inr: number;
      status: string;
      message: string;
    }
  | {
      type: "order_tracking";
      order_id: string;
      status: string;
      progress_percent: number;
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

  const lines = items.slice(0, 5).map(
    (item) =>
      `${item.index}. ${item.dish_name} — ${item.restaurant_name} | ₹${item.price_inr} | ~${item.eta_minutes} min (${item.allergen_note})`,
  );

  const footer = isHinglish
    ? "\nKaunsi item add karni hai? Jaise 'pehle wala add karo'."
    : "\nReply with which option you'd like to add (e.g., 'add the first one').";

  return (
    (isHinglish ? "Ye safe options mile:\n" : "Here are your eligible options:\n") +
    lines.join("\n") +
    footer
  );
}
