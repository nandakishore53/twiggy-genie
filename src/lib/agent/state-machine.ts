import { AppError } from "@/lib/api/errors";
import type { AgentStateValue } from "@/lib/agent/conversation-types";

/**
 * Explicit deterministic transition table for Genie conversations.
 * Pending approval states cannot jump directly to ORDER_PLACED without
 * passing through the trusted ApprovalController.
 */
export const ALLOWED_AGENT_TRANSITIONS: Record<
  AgentStateValue,
  readonly AgentStateValue[]
> = {
  IDLE: [
    "IDLE",
    "BROWSING",
    "AWAITING_CLARIFICATION",
    "CART_ACTIVE",
    "AWAITING_BUDGET_APPROVAL",
    "AWAITING_RESTAURANT_SWITCH",
    "AWAITING_ORDER_CONFIRMATION",
    "ORDER_PLACED",
    "ORDER_CANCELLED",
  ],
  AWAITING_CLARIFICATION: [
    "AWAITING_CLARIFICATION",
    "IDLE",
    "BROWSING",
    "CART_ACTIVE",
    "AWAITING_BUDGET_APPROVAL",
    "AWAITING_RESTAURANT_SWITCH",
    "AWAITING_ORDER_CONFIRMATION",
    "ORDER_PLACED",
    "ORDER_CANCELLED",
  ],
  BROWSING: [
    "BROWSING",
    "IDLE",
    "AWAITING_CLARIFICATION",
    "CART_ACTIVE",
    "AWAITING_BUDGET_APPROVAL",
    "AWAITING_RESTAURANT_SWITCH",
    "AWAITING_ORDER_CONFIRMATION",
  ],
  CART_ACTIVE: [
    "CART_ACTIVE",
    "IDLE",
    "BROWSING",
    "AWAITING_CLARIFICATION",
    "AWAITING_BUDGET_APPROVAL",
    "AWAITING_RESTAURANT_SWITCH",
    "AWAITING_ORDER_CONFIRMATION",
  ],
  AWAITING_BUDGET_APPROVAL: [
    "AWAITING_BUDGET_APPROVAL",
    "CART_ACTIVE",
    "BROWSING",
    "IDLE",
    "AWAITING_CLARIFICATION",
  ],
  AWAITING_RESTAURANT_SWITCH: [
    "AWAITING_RESTAURANT_SWITCH",
    "CART_ACTIVE",
    "BROWSING",
    "IDLE",
    "AWAITING_CLARIFICATION",
  ],
  AWAITING_ORDER_CONFIRMATION: [
    "AWAITING_ORDER_CONFIRMATION",
    "AWAITING_HIGH_VALUE_CONFIRMATION",
    "ORDER_PLACED",
    "CART_ACTIVE",
    "BROWSING",
    "IDLE",
    "AWAITING_CLARIFICATION",
  ],
  AWAITING_HIGH_VALUE_CONFIRMATION: [
    "AWAITING_HIGH_VALUE_CONFIRMATION",
    "ORDER_PLACED",
    "CART_ACTIVE",
    "BROWSING",
    "IDLE",
    "AWAITING_CLARIFICATION",
  ],
  ORDER_PLACED: [
    "ORDER_PLACED",
    "ORDER_CANCELLED",
    "IDLE",
    "BROWSING",
    "CART_ACTIVE",
    "AWAITING_CLARIFICATION",
  ],
  ORDER_CANCELLED: [
    "ORDER_CANCELLED",
    "IDLE",
    "BROWSING",
    "CART_ACTIVE",
    "AWAITING_CLARIFICATION",
  ],
};

export function canTransitionAgentState(
  from: AgentStateValue,
  to: AgentStateValue,
): boolean {
  return ALLOWED_AGENT_TRANSITIONS[from].includes(to);
}

export function assertValidStateTransition(
  from: AgentStateValue,
  to: AgentStateValue,
): void {
  if (!canTransitionAgentState(from, to)) {
    throw new AppError(
      "INVALID_STATE_TRANSITION",
      `Transition from '${from}' to '${to}' is not permitted.`,
      409,
    );
  }
}

export function isApprovalState(state: AgentStateValue): boolean {
  return (
    state === "AWAITING_BUDGET_APPROVAL" ||
    state === "AWAITING_RESTAURANT_SWITCH" ||
    state === "AWAITING_ORDER_CONFIRMATION" ||
    state === "AWAITING_HIGH_VALUE_CONFIRMATION"
  );
}
