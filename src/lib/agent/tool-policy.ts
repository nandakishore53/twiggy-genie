import { AppError } from "@/lib/api/errors";
import type { RequiredMcpToolName } from "@/lib/mcp/context";
import type {
  AgentStateValue,
  ModelProposedToolAction,
} from "@/lib/agent/conversation-types";

const FORBIDDEN_MODEL_ARG_KEYS = new Set([
  "user_id",
  "userid",
  "cart_id",
  "cartid",
  "token",
  "authorization",
  "jwt",
  "confirmation_id",
  "high_value_confirmation_id",
  "budget_approval_token",
  "switch_approval_token",
  "approve_budget_override",
  "approve_restaurant_switch",
  "confirmed",
  "high_value_confirmed",
  "skip_confirmation",
  "price",
  "price_inr",
  "unit_price_inr",
  "subtotal_inr",
  "total_inr",
  "tax_inr",
  "delivery_fee_inr",
  "is_open",
  "veg_type",
]);

/**
 * Tools a future LLM is permitted to PROPOSE (subject to controller validation).
 * `place_order`, `cancel_order`, and approval-token mutations are strictly
 * controller-managed and can NEVER be directly authorized by model proposals.
 */
const READ_ONLY_TOOLS = new Set<RequiredMcpToolName>([
  "search_restaurants",
  "get_menu",
  "view_cart",
  "track_order",
]);

export function isReadOnlyMcpTool(tool: RequiredMcpToolName): boolean {
  return READ_ONLY_TOOLS.has(tool);
}

/**
 * Enforces central tool execution policy on model-proposed actions.
 * Rejects forbidden identity/token/price fields and blocks sensitive checkout
 * or cancellation calls unless explicitly authorized by the trusted controller.
 */
export function validateModelProposedAction(params: {
  proposal: ModelProposedToolAction;
  currentState: AgentStateValue;
  controllerAuthorized?: boolean;
}): { allowed: true } | { allowed: false; code: string; reason: string } {
  const { proposal, currentState, controllerAuthorized = false } = params;

  // Reject any forbidden credential/ownership/price keys in model proposals.
  for (const key of Object.keys(proposal.args)) {
    if (FORBIDDEN_MODEL_ARG_KEYS.has(key.toLowerCase())) {
      return {
        allowed: false,
        code: "FORBIDDEN_TOOL_ARGUMENT",
        reason: `Model proposal cannot supply restricted field '${key}'.`,
      };
    }
  }

  // Sensitive tools strictly require trusted controller authorization.
  if (proposal.tool === "place_order" && !controllerAuthorized) {
    return {
      allowed: false,
      code: "CONFIRMATION_REQUIRED",
      reason:
        "place_order can only be executed by the trusted ApprovalController after explicit user confirmation.",
    };
  }

  if (proposal.tool === "cancel_order" && !controllerAuthorized) {
    return {
      allowed: false,
      code: "CANCELLATION_APPROVAL_REQUIRED",
      reason:
        "cancel_order requires explicit user intent validated by the controller.",
    };
  }

  if (
    proposal.tool === "add_to_cart" &&
    proposal.args.mode === "clear" &&
    !controllerAuthorized
  ) {
    return {
      allowed: false,
      code: "CLEAR_CART_APPROVAL_REQUIRED",
      reason: "Clearing the entire cart requires explicit user approval.",
    };
  }

  // While waiting on an approval, block unapproved cart/preview mutations from model proposals.
  if (
    !controllerAuthorized &&
    (currentState === "AWAITING_BUDGET_APPROVAL" ||
      currentState === "AWAITING_RESTAURANT_SWITCH" ||
      currentState === "AWAITING_ORDER_CONFIRMATION" ||
      currentState === "AWAITING_HIGH_VALUE_CONFIRMATION") &&
    !READ_ONLY_TOOLS.has(proposal.tool)
  ) {
    return {
      allowed: false,
      code: "APPROVAL_PENDING",
      reason: `Cannot execute '${proposal.tool}' while awaiting user approval (${currentState}).`,
    };
  }

  return { allowed: true };
}

export function assertValidModelProposal(params: {
  proposal: ModelProposedToolAction;
  currentState: AgentStateValue;
  controllerAuthorized?: boolean;
}): void {
  const verdict = validateModelProposedAction(params);
  if (!verdict.allowed) {
    throw new AppError(verdict.code, verdict.reason, 403);
  }
}
