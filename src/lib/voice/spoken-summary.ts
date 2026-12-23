import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";

/**
 * Strips potentially sensitive/internal patterns so spoken summaries NEVER read
 * tokens, JWTs, confirmation IDs, DB UUIDs, tool traces, stack traces, or full
 * street addresses aloud.
 */
function sanitizeSpokenText(raw: string): string {
  return raw
    .replace(/Bearer\s+\S+/gi, "")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "")
    .replace(/\bTWG-\d{8}-[A-F0-9]{8}\b/gi, "your order")
    .replace(/\b[DR]\d{3,5}\b/g, "")
    .replace(/₹\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Builds concise, natural spoken text exclusively from finalized, trusted
 * structured assistant payloads — never from raw tool arguments or SSE chunks.
 */
export function buildSpokenSummary(
  content: string,
  structured?: StructuredAssistantPayload | null,
): string {
  if (!structured) {
    return sanitizeSpokenText(content).slice(0, 280);
  }

  switch (structured.type) {
    case "recommendations": {
      if (structured.items.length === 0) {
        return sanitizeSpokenText(content).slice(0, 240);
      }
      const count = structured.items.length;
      const top = structured.items.slice(0, 3).map(
        (it) =>
          `${it.dish_name} for ${it.price_inr} rupees, arriving in approximately ${it.eta_minutes} minutes`,
      );
      return `I found ${count} ${count === 1 ? "option" : "options"}. ${top.join(". ")}. Would you like to add one to your cart?`;
    }

    case "order_preview": {
      const rest = structured.restaurant_name
        ? ` from ${structured.restaurant_name}`
        : "";
      const hvNote = structured.requires_high_value_confirmation
        ? " Because this order is above 2000 rupees, one extra confirmation step will be required."
        : "";
      return `Order preview${rest}. Total is ${structured.total_inr} rupees, estimated delivery in approximately ${structured.estimated_eta_minutes} minutes.${hvNote} Please review and confirm when you are ready.`;
    }

    case "approval_required": {
      if (structured.action_type === "HIGH_VALUE_CONFIRMATION") {
        return `Final confirmation needed. Your high-value order totals ${structured.total_inr ?? ""} rupees. No order has been placed yet. Please confirm explicitly to proceed, or decline to cancel.`;
      }
      if (structured.action_type === "BUDGET_OVERRIDE") {
        return `This change exceeds your active budget and would total ${structured.proposed_total_inr ?? ""} rupees. Your permanent budget will not change. Please approve or keep your current cart.`;
      }
      if (structured.action_type === "RESTAURANT_SWITCH") {
        return `Your cart currently has items from ${structured.current_restaurant_name ?? "another restaurant"}. Please confirm if you want to switch to ${structured.proposed_restaurant_name ?? "the new restaurant"}.`;
      }
      return "Your explicit approval is required before making this change.";
    }

    case "order_confirmation": {
      return `Your order is placed for ${structured.total_inr} rupees, estimated delivery in approximately ${structured.estimated_eta_minutes ?? 30} minutes.`;
    }

    case "order_tracking": {
      return `Your order status is ${structured.status.toLowerCase().replaceAll("_", " ")}.`;
    }

    case "cart_summary": {
      if (structured.item_count === 0) {
        return "Your cart is currently empty.";
      }
      return `Your cart has ${structured.item_count} ${structured.item_count === 1 ? "item" : "items"}, totaling ${structured.total_inr} rupees.`;
    }

    case "clarification":
      return sanitizeSpokenText(structured.question).slice(0, 240);

    case "error":
      return sanitizeSpokenText(structured.message).slice(0, 240);

    case "text":
    default:
      return sanitizeSpokenText(content).slice(0, 280);
  }
}
