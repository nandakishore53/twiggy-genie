import type {
  ConversationMemory,
  OrderCandidateRef,
  RecommendedDishRef,
} from "@/lib/agent/conversation-types";

export const MAX_MODEL_HISTORY_MESSAGES = 16;

export function parseConversationMemory(raw: unknown): ConversationMemory {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const mem: ConversationMemory = {};

  if (Array.isArray(obj.lastRecommendations)) {
    mem.lastRecommendations = obj.lastRecommendations
      .filter((r): r is RecommendedDishRef => {
        return (
          typeof r === "object" &&
          r !== null &&
          typeof (r as RecommendedDishRef).dishId === "string" &&
          typeof (r as RecommendedDishRef).dishName === "string" &&
          typeof (r as RecommendedDishRef).restaurantId === "string" &&
          typeof (r as RecommendedDishRef).index === "number"
        );
      })
      .slice(0, 10);
  }
  if (typeof obj.preferredRestaurantId === "string") {
    mem.preferredRestaurantId = obj.preferredRestaurantId;
  }
  if (typeof obj.preferredRestaurantName === "string") {
    mem.preferredRestaurantName = obj.preferredRestaurantName;
  }
  if (typeof obj.lastSelectedDishId === "string") {
    mem.lastSelectedDishId = obj.lastSelectedDishId;
  }
  if (typeof obj.lastSelectedDishName === "string") {
    mem.lastSelectedDishName = obj.lastSelectedDishName;
  }
  if (typeof obj.lastCartVersion === "number" && Number.isInteger(obj.lastCartVersion)) {
    mem.lastCartVersion = obj.lastCartVersion;
  }
  if (typeof obj.activeOrderId === "string") {
    mem.activeOrderId = obj.activeOrderId;
  }
  if (typeof obj.activeOrderNumber === "string") {
    mem.activeOrderNumber = obj.activeOrderNumber;
  }
  if (Array.isArray(obj.orderSelectionCandidates)) {
    mem.orderSelectionCandidates = obj.orderSelectionCandidates
      .filter((c): c is OrderCandidateRef => {
        return (
          typeof c === "object" &&
          c !== null &&
          typeof (c as OrderCandidateRef).orderId === "string" &&
          typeof (c as OrderCandidateRef).orderNumber === "string" &&
          typeof (c as OrderCandidateRef).restaurantName === "string" &&
          typeof (c as OrderCandidateRef).index === "number"
        );
      })
      .slice(0, 10);
  }
  if (
    obj.orderSelectionPurpose === "cancel" ||
    obj.orderSelectionPurpose === "track"
  ) {
    mem.orderSelectionPurpose = obj.orderSelectionPurpose;
  }
  if (obj.clarificationContext && typeof obj.clarificationContext === "object") {
    mem.clarificationContext =
      obj.clarificationContext as ConversationMemory["clarificationContext"];
  }
  return mem;
}

export function buildBoundedHistoryForModel<
  T extends { role: string; content: string },
>(messages: readonly T[], maxMessages = MAX_MODEL_HISTORY_MESSAGES): T[] {
  if (messages.length <= maxMessages) return [...messages];
  return messages.slice(messages.length - maxMessages);
}

export type CartItemRefResolution =
  | { status: "resolved"; dishId: string; dishName: string }
  | { status: "clarification"; question: string; candidateDishIds?: string[] };

/**
 * Resolves references like "make it two" / "remove that" strictly against
 * actual authoritative cart items. Never guesses when cart is empty or ambiguous.
 */
export function resolveCartItemReference(params: {
  cartItems: ReadonlyArray<{ dishId: string; dishName: string; quantity: number }>;
  memory: ConversationMemory;
}): CartItemRefResolution {
  const { cartItems, memory } = params;

  if (cartItems.length === 0) {
    return {
      status: "clarification",
      question:
        "Your cart is currently empty. Which dish would you like me to add?",
    };
  }

  if (cartItems.length === 1) {
    return {
      status: "resolved",
      dishId: cartItems[0]!.dishId,
      dishName: cartItems[0]!.dishName,
    };
  }

  if (memory.lastSelectedDishId) {
    const match = cartItems.find((i) => i.dishId === memory.lastSelectedDishId);
    if (match) {
      return {
        status: "resolved",
        dishId: match.dishId,
        dishName: match.dishName,
      };
    }
  }

  const names = cartItems.map((i) => i.dishName).join(", ");
  return {
    status: "clarification",
    question: `Which item in your cart would you like to update: ${names}?`,
    candidateDishIds: cartItems.map((i) => i.dishId),
  };
}

/**
 * Resolves ordinal references like "first one" / "second one" against actual
 * previously presented recommendation IDs stored in conversation memory.
 */
export function resolveRecommendationOrdinal(
  text: string,
  memory: ConversationMemory,
): RecommendedDishRef | null {
  const recs = memory.lastRecommendations;
  if (!recs || recs.length === 0) return null;

  const lower = text.toLowerCase();
  let ordinal: number | null = null;
  if (
    /\b(first|1st|one|pehla|pehle|pahla|pahela)\b/.test(lower) &&
    !/\b(second|2nd|third|3rd|dusra|doosra|teesra|tisra)\b/.test(lower)
  ) {
    ordinal = 1;
  } else if (/\b(second|2nd|dusra|doosra|dusre|doosre)\b/.test(lower)) {
    ordinal = 2;
  } else if (/\b(third|3rd|teesra|tisra|teesre|tisre)\b/.test(lower)) {
    ordinal = 3;
  }

  if (ordinal === null) return null;
  return recs.find((r) => r.index === ordinal) ?? null;
}
