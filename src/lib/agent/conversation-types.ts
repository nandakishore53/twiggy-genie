import type { KnownAllergen, UserDietValue } from "@/lib/config/constants";
import type { RequiredMcpToolName } from "@/lib/mcp/context";

export type AgentStateValue =
  | "IDLE"
  | "AWAITING_CLARIFICATION"
  | "BROWSING"
  | "CART_ACTIVE"
  | "AWAITING_BUDGET_APPROVAL"
  | "AWAITING_RESTAURANT_SWITCH"
  | "AWAITING_ORDER_CONFIRMATION"
  | "AWAITING_HIGH_VALUE_CONFIRMATION"
  | "ORDER_PLACED"
  | "ORDER_CANCELLED";

export type PendingActionTypeValue =
  | "BUDGET_OVERRIDE"
  | "RESTAURANT_SWITCH"
  | "ORDER_CONFIRMATION"
  | "HIGH_VALUE_CONFIRMATION";

export type PendingActionStatusValue =
  | "PENDING"
  | "APPROVED"
  | "DECLINED"
  | "CONSUMED"
  | "INVALIDATED"
  | "EXPIRED"
  | "FAILED";

export interface ConversationConstraints {
  diet?: UserDietValue;
  excludedAllergens?: KnownAllergen[];
  maxBudgetInr?: number;
  maxEtaMinutes?: number;
  minSpiceLevel?: number;
  maxSpiceLevel?: number;
  cuisine?: string;
}

export interface RecommendedDishRef {
  index: number;
  dishId: string;
  dishName: string;
  restaurantId: string;
  restaurantName: string;
  priceInr: number;
  etaMinutes: number;
  spiceLevel: number;
}

export interface OrderCandidateRef {
  index: number;
  orderId: string;
  orderNumber: string;
  restaurantName: string;
  itemSummary: string;
  totalInr: number;
  placedAt: string;
  status: string;
  canCancel: boolean;
}

export interface ConversationMemory {
  lastRecommendations?: RecommendedDishRef[];
  preferredRestaurantId?: string;
  preferredRestaurantName?: string;
  lastSelectedDishId?: string;
  lastSelectedDishName?: string;
  lastCartVersion?: number;
  activeOrderId?: string;
  activeOrderNumber?: string;
  orderSelectionCandidates?: OrderCandidateRef[];
  orderSelectionPurpose?: "cancel" | "track";
  clarificationContext?: {
    kind: "missing_item" | "ambiguous_item" | "ambiguous_approval" | "other";
    question: string;
    candidateDishIds?: string[];
  } | null;
}

export interface SafeToolTraceItem {
  tool: RequiredMcpToolName;
  status: "completed" | "failed" | "awaiting_approval";
  duration_ms: number;
  summary: string;
}

export type AgentStreamEvent =
  | { type: "tool_started"; tool: RequiredMcpToolName; summary: string }
  | {
      type: "tool_completed";
      tool: RequiredMcpToolName;
      duration_ms: number;
      summary: string;
    }
  | {
      type: "tool_failed";
      tool: RequiredMcpToolName;
      duration_ms: number;
      code: string;
      summary: string;
    }
  | {
      type: "cart_updated";
      item_count: number;
      total_inr: number;
      version: number;
    }
  | {
      type: "approval_required";
      action_type: PendingActionTypeValue;
      summary: string;
      expires_at: string;
    }
  | {
      type: "order_placed";
      order_id: string;
      order_number: string;
      total_inr: number;
      status: string;
    }
  | {
      type: "order_status_updated";
      order_id: string;
      status: string;
    }
  | {
      type: "clarification_required";
      question: string;
    }
  | {
      type: "assistant_message";
      content: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export interface ModelProposedToolAction {
  tool: RequiredMcpToolName;
  args: Record<string, unknown>;
}

export interface AgentTurnResult {
  conversationId: string;
  state: AgentStateValue;
  assistantMessage: string;
  trace: SafeToolTraceItem[];
  events: AgentStreamEvent[];
  pendingAction: {
    id: string;
    actionType: PendingActionTypeValue;
    status: PendingActionStatusValue;
    summary: string;
    expiresAt: string;
  } | null;
  duplicateTurn?: boolean;
}
