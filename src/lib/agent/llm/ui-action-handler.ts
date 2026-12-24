import { z } from "zod";
import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { handlePendingActionTurn } from "@/lib/agent/approval-controller";
import {
  parseStoredConversationConstraints,
  resolveEffectiveAgentConstraints,
} from "@/lib/agent/constraints";
import {
  appendAssistantMessage,
  appendUserMessage,
  getConversationForUser,
  updateConversationStateAndMemory,
} from "@/lib/agent/conversation-service";
import type {
  AgentStateValue,
  ConversationConstraints,
  SafeToolTraceItem,
} from "@/lib/agent/conversation-types";
import { withGenieMcpClient, type GenieMcpClient } from "@/lib/agent/mcp-client";
import { parseConversationMemory } from "@/lib/agent/memory";
import {
  createPendingAction,
  getActivePendingAction,
} from "@/lib/agent/pending-actions";
import {
  formatBudgetApprovalPrompt,
  formatOrderPreviewMessage,
  formatRestaurantSwitchPrompt,
} from "@/lib/agent/response-mapper";
import { executeMcpToolWithTrace } from "@/lib/agent/tool-executor";
import { getDb } from "@/lib/db/client";
import type { ChatTurnResponse } from "@/lib/agent/llm/chat-orchestrator";
import { getConfiguredGeminiModelId } from "@/lib/agent/llm/gemini-provider";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import { createEmptyUsage } from "@/lib/agent/llm/usage-tracker";

const baseFields = {
  conversationId: z.string().trim().min(1).max(128),
  clientMessageId: z.string().trim().min(1).max(128).optional(),
};

/**
 * Explicit trusted allowlist for browser-initiated deterministic actions.
 * Strictly forbids prices, totals, approval tokens, confirmation IDs,
 * user IDs, or arbitrary MCP tool names.
 */
export const uiActionSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("add_dish"),
      ...baseFields,
      dishId: z.string().trim().min(1).max(40),
      quantity: z.number().int().min(1).max(50).optional().default(1),
    })
    .strict(),
  z
    .object({
      action: z.literal("update_cart_item"),
      ...baseFields,
      dishId: z.string().trim().min(1).max(40),
      quantity: z.number().int().min(0).max(50),
      expectedVersion: z.number().int().min(1).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("review_order"),
      ...baseFields,
    })
    .strict(),
  z
    .object({
      action: z.literal("respond_approval"),
      ...baseFields,
      pendingActionId: z.string().trim().min(1).max(128),
      decision: z.enum(["APPROVE", "DECLINE"]),
      expectedCartVersion: z.number().int().min(1).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel_order"),
      ...baseFields,
      orderId: z.string().trim().min(1).max(128),
      reason: z.string().trim().max(240).optional(),
    })
    .strict(),
]);

export type UiActionInput = z.infer<typeof uiActionSchema>;

function toMcpCartConstraints(effective: ConversationConstraints) {
  const out: Record<string, unknown> = {};
  if (effective.maxBudgetInr !== undefined && effective.maxBudgetInr > 0) {
    out.max_total_inr = effective.maxBudgetInr;
  }
  if (effective.maxEtaMinutes !== undefined && effective.maxEtaMinutes > 0) {
    out.max_eta_minutes = effective.maxEtaMinutes;
  }
  if (effective.diet) out.diet = effective.diet;
  if (effective.excludedAllergens && effective.excludedAllergens.length > 0) {
    out.excluded_allergens = effective.excludedAllergens;
  }
  if (effective.minSpiceLevel !== undefined) {
    out.min_spice_level = effective.minSpiceLevel;
  }
  if (effective.maxSpiceLevel !== undefined) {
    out.max_spice_level = effective.maxSpiceLevel;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export async function handleGenieUiAction(params: {
  user: AuthenticatedUser;
  input: UiActionInput;
  mcpEndpointUrl?: string;
}): Promise<ChatTurnResponse> {
  const start = performance.now();
  const { user, input } = params;

  const conv = await getConversationForUser(user.id, input.conversationId);
  const currentState = conv.state as AgentStateValue;
  const memory = parseConversationMemory(conv.memory);
  const convConstraints = parseStoredConversationConstraints(
    conv.activeConstraints,
  );
  const effective = resolveEffectiveAgentConstraints(user, convConstraints);

  return withGenieMcpClient(
    user,
    async (mcpClient: GenieMcpClient) => {
      const trace: SafeToolTraceItem[] = [];
      let usage = createEmptyUsage(getConfiguredGeminiModelId());
      let cartSummary: ChatTurnResponse["cartSummary"] = null;

      const finish = (
        state: AgentStateValue,
        assistantMessage: string,
        structured: StructuredAssistantPayload,
        pendingAction: ChatTurnResponse["pendingAction"] = null,
      ): ChatTurnResponse => {
        const totalMs = Math.round(performance.now() - start);
        return {
          conversationId: input.conversationId,
          state,
          assistantMessage,
          structured,
          trace,
          events: [],
          pendingAction,
          cartSummary,
          handledDeterministically: true,
          usage: {
            ...usage,
            totalLatencyMs: totalMs,
            latencyBreakdownMs: {
              modelMs: 0,
              mcpExecMs: usage.mcpLatencyMs,
              totalMs,
            },
          },
        };
      };

      // 1. Human approval / decline button -> EXACT SAME trusted ApprovalController!
      if (input.action === "respond_approval") {
        const activePending = await getActivePendingAction(
          user.id,
          input.conversationId,
        );
        if (!activePending || activePending.id !== input.pendingActionId) {
          throw new AppError(
            "STALE_APPROVAL_CARD",
            "That approval request is no longer active or has been replaced. No action was executed.",
            409,
          );
        }

        if (
          input.expectedCartVersion !== undefined &&
          activePending.cartVersion !== null &&
          input.expectedCartVersion !== activePending.cartVersion
        ) {
          throw new AppError(
            "CART_VERSION_CONFLICT",
            "Your cart has changed since this approval was requested. Please review your updated cart.",
            409,
          );
        }

        const humanText = input.decision === "APPROVE" ? "Confirm" : "No";
        const persistedUser = await appendUserMessage(
          user.id,
          input.conversationId,
          humanText,
          input.clientMessageId,
        );
        if (persistedUser.duplicate) {
          return finish(
            currentState,
            "That button click has already been processed.",
            { type: "text", message: "That button click has already been processed." },
            {
              id: activePending.id,
              actionType: activePending.actionType,
              status: activePending.status,
              summary: activePending.summary,
              expiresAt: activePending.expiresAt.toISOString(),
            },
          );
        }

        const res = await handlePendingActionTurn({
          user,
          conversationId: input.conversationId,
          currentState,
          memory,
          userMessageId: persistedUser.message.id,
          userMessageText: humanText,
          pendingAction: activePending,
          mcpClient,
          // Persist exactly one canonical ASSISTANT row below with both `trace` and `structured`.
          persistAssistantMessage: false,
        });
        trace.push(...res.trace);
        usage = {
          ...usage,
          mcpCallCount: res.trace.length,
          mcpLatencyMs: res.trace.reduce((s, t) => s + t.duration_ms, 0),
        };

        let structured: StructuredAssistantPayload;
        const orderPlacedEvt = res.events.find((e) => e.type === "order_placed");
        if (res.structured) {
          structured = res.structured;
        } else if (res.pendingAction) {
          const prop = activePending.proposedOperation as Record<string, unknown>;
          structured = {
            type: "approval_required",
            pending_action_id: res.pendingAction.id,
            action_type: res.pendingAction.actionType,
            summary: res.pendingAction.summary,
            message: res.assistantMessage,
            expires_at: res.pendingAction.expiresAt,
            total_inr:
              typeof prop.total_inr === "number" ? prop.total_inr : undefined,
            threshold_inr: 2000,
          };
        } else if (orderPlacedEvt && orderPlacedEvt.type === "order_placed") {
          structured = {
            type: "order_confirmation",
            order_id: orderPlacedEvt.order_id,
            order_number: orderPlacedEvt.order_number,
            total_inr: orderPlacedEvt.total_inr,
            status: orderPlacedEvt.status,
            can_cancel:
              orderPlacedEvt.status === "PLACED" ||
              orderPlacedEvt.status === "ACCEPTED",
            placed_at: new Date().toISOString(),
            message: res.assistantMessage,
          };
        } else {
          structured = { type: "text", message: res.assistantMessage };
        }

        // Update persisted message toolCalls metadata with structured card for refresh safety.
        await appendAssistantMessage(
          input.conversationId,
          res.assistantMessage,
          res.trace,
          structured,
        );

        return finish(
          res.state,
          res.assistantMessage,
          structured,
          res.pendingAction,
        );
      }

      // 2. Add dish / update cart item via real MCP `add_to_cart`
      if (input.action === "add_dish" || input.action === "update_cart_item") {
        const mcpConstraints = toMcpCartConstraints(effective);
        const isAdd = input.action === "add_dish";
        const args: Record<string, unknown> = isAdd
          ? {
              dish_id: input.dishId,
              quantity: input.quantity,
              ...(mcpConstraints ? { constraints: mcpConstraints } : {}),
            }
          : {
              mode: input.quantity === 0 ? "remove" : "set",
              dish_id: input.dishId,
              ...(input.quantity > 0 ? { quantity: input.quantity } : {}),
              ...(input.expectedVersion !== undefined
                ? { expected_version: input.expectedVersion }
                : {}),
              ...(mcpConstraints ? { constraints: mcpConstraints } : {}),
            };

        const persistedUser = await appendUserMessage(
          user.id,
          input.conversationId,
          isAdd
            ? `Add ${input.quantity} item to cart`
            : input.quantity === 0
              ? "Remove item from cart"
              : `Update item quantity to ${input.quantity}`,
          input.clientMessageId,
        );
        if (persistedUser.duplicate) {
          return finish(
            currentState,
            "That cart action has already been processed.",
            { type: "text", message: "That cart action has already been processed." },
          );
        }

        const exec = await executeMcpToolWithTrace<{
          version: number;
          item_count: number;
          total_inr: number;
          remaining_budget_inr: number | null;
          estimated_eta_minutes: number | null;
          items: Array<{ dish_id: string; dish_name: string }>;
        }>(mcpClient, "add_to_cart", args);
        trace.push(exec.trace);
        usage = {
          ...usage,
          mcpCallCount: 1,
          mcpLatencyMs: exec.trace.duration_ms,
        };

        if (exec.result.isError) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(exec.result.text) as Record<string, unknown>;
          } catch {}
          const code = String(errPayload.code ?? "ERROR");
          const challenge = errPayload.approval_challenge as
            | { challenge_token?: string; expires_at?: string }
            | undefined;

          if (
            (code === "BUDGET_EXCEEDED" || code === "MIXED_RESTAURANT_CART") &&
            challenge?.challenge_token
          ) {
            const actionType =
              code === "BUDGET_EXCEEDED"
                ? "BUDGET_OVERRIDE"
                : "RESTAURANT_SWITCH";
            const targetState: AgentStateValue =
              code === "BUDGET_EXCEEDED"
                ? "AWAITING_BUDGET_APPROVAL"
                : "AWAITING_RESTAURANT_SWITCH";
            let dishName =
              memory.lastRecommendations?.find((r) => r.dishId === input.dishId)
                ?.dishName ??
              (memory.lastSelectedDishId === input.dishId
                ? memory.lastSelectedDishName
                : undefined);
            if (!dishName && code === "BUDGET_EXCEEDED") {
              const row = await getDb().dish.findUnique({
                where: { id: input.dishId },
                select: { name: true },
              });
              dishName = row?.name ?? undefined;
            }
            const curBudget = Number(errPayload.current_budget_inr ?? 0);
            const strictUnderBudgetInr =
              curBudget > 0 && curBudget % 10 === 9 && curBudget + 1 >= 100
                ? curBudget + 1
                : null;
            const proposedTotal = Number(errPayload.proposed_total_inr ?? 0);
            const exceededBy = Number(errPayload.exceeded_by_inr ?? 0);
            const curRestName = String(
              (errPayload.current_restaurant as { name?: string } | undefined)
                ?.name ?? "your current restaurant",
            );
            const propRestName = String(
              (errPayload.proposed_restaurant as { name?: string } | undefined)
                ?.name ?? "the new restaurant",
            );

            const pending = await createPendingAction({
              userId: user.id,
              conversationId: input.conversationId,
              actionType,
              originatingMessageId: persistedUser.message.id,
              proposedOperation: args,
              secretPayload: { challenge_token: challenge.challenge_token },
              summary:
                code === "BUDGET_EXCEEDED"
                  ? `Approve temporary total ₹${proposedTotal}`
                  : `Switch to ${propRestName}`,
              expiresAt: challenge.expires_at
                ? new Date(challenge.expires_at)
                : new Date(Date.now() + 180_000),
            });

            const msg =
              code === "BUDGET_EXCEEDED"
                ? formatBudgetApprovalPrompt({
                    currentBudgetInr: curBudget,
                    proposedTotalInr: proposedTotal,
                    exceededByInr: exceededBy,
                    dishId: input.dishId,
                    dishName,
                    quantity: input.quantity,
                    strictUnderBudgetInr,
                  })
                : formatRestaurantSwitchPrompt({
                    currentRestaurantName: curRestName,
                    proposedRestaurantName: propRestName,
                  });

            const structured: StructuredAssistantPayload = {
              type: "approval_required",
              pending_action_id: pending.id,
              action_type: actionType,
              summary: pending.summary,
              message: msg,
              expires_at: pending.expiresAt.toISOString(),
              current_budget_inr: curBudget || undefined,
              strict_under_budget_inr: strictUnderBudgetInr,
              proposed_total_inr: proposedTotal || undefined,
              exceeded_by_inr: exceededBy || undefined,
              current_restaurant_name:
                code === "MIXED_RESTAURANT_CART" ? curRestName : undefined,
              proposed_restaurant_name:
                code === "MIXED_RESTAURANT_CART" ? propRestName : undefined,
              dish_name: dishName,
              quantity: input.quantity,
            };

            await updateConversationStateAndMemory({
              conversationId: input.conversationId,
              currentState,
              nextState: targetState,
            });
            await appendAssistantMessage(
              input.conversationId,
              msg,
              trace,
              structured,
            );
            return finish(targetState, msg, structured, {
              id: pending.id,
              actionType: pending.actionType,
              status: pending.status,
              summary: pending.summary,
              expiresAt: pending.expiresAt.toISOString(),
            });
          }

          const errMsg = String(
            errPayload.message ?? "Could not update your cart.",
          );
          const structured: StructuredAssistantPayload = {
            type: "error",
            code,
            message: errMsg,
          };
          await appendAssistantMessage(
            input.conversationId,
            errMsg,
            trace,
            structured,
          );
          return finish(currentState, errMsg, structured);
        }

        const sc = exec.result.structuredContent!;
        const targetItem = sc.items.find((i) => i.dish_id === input.dishId);
        cartSummary = {
          item_count: sc.item_count,
          total_inr: sc.total_inr,
          remaining_budget_inr: sc.remaining_budget_inr,
          estimated_eta_minutes: sc.estimated_eta_minutes,
          version: sc.version,
        };
        const nextState: AgentStateValue =
          sc.item_count > 0 ? "CART_ACTIVE" : "IDLE";
        const msg =
          input.action === "update_cart_item" && input.quantity === 0
            ? `Removed the item from your cart. Total: ₹${sc.total_inr}.`
            : `Updated your cart${targetItem ? ` with ${targetItem.dish_name}` : ""}. Total: ₹${sc.total_inr}${sc.estimated_eta_minutes ? ` (~${sc.estimated_eta_minutes} min)` : ""}.`;
        const structured: StructuredAssistantPayload = {
          type: "cart_summary",
          message: msg,
          item_count: sc.item_count,
          total_inr: sc.total_inr,
          remaining_budget_inr: sc.remaining_budget_inr,
          estimated_eta_minutes: sc.estimated_eta_minutes,
        };

        await updateConversationStateAndMemory({
          conversationId: input.conversationId,
          currentState,
          nextState,
          memory: {
            ...memory,
            lastCartVersion: sc.version,
            ...(targetItem
              ? {
                  lastSelectedDishId: targetItem.dish_id,
                  lastSelectedDishName: targetItem.dish_name,
                }
              : {}),
          },
        });
        await appendAssistantMessage(
          input.conversationId,
          msg,
          trace,
          structured,
        );
        return finish(nextState, msg, structured);
      }

      // 3. Review order -> real MCP `preview_order`
      if (input.action === "review_order") {
        const persistedUser = await appendUserMessage(
          user.id,
          input.conversationId,
          "Review my order",
          input.clientMessageId,
        );
        if (persistedUser.duplicate) {
          return finish(
            currentState,
            "That preview request has already been processed.",
            { type: "text", message: "That preview request has already been processed." },
          );
        }

        const prev = await executeMcpToolWithTrace<{
          confirmation_id: string;
          expires_at: string;
          subtotal_inr: number;
          delivery_fee_inr: number;
          tax_inr: number;
          total_inr: number;
          estimated_eta_minutes: number;
          requires_high_value_confirmation: boolean;
          cart_version: number;
          restaurant: { name: string; city: string };
          items: Array<{
            dish_id?: string;
            dish_name: string;
            quantity: number;
            unit_price_inr?: number;
            line_total_inr: number;
          }>;
          delivery_address: {
            label: string;
            city: string;
            approximate_location: boolean;
          };
        }>(mcpClient, "preview_order", {});
        trace.push(prev.trace);
        usage = {
          ...usage,
          mcpCallCount: 1,
          mcpLatencyMs: prev.trace.duration_ms,
        };

        if (prev.result.isError || !prev.result.structuredContent) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(prev.result.text) as Record<string, unknown>;
          } catch {}
          const errMsg = String(
            errPayload.message ??
              "Your cart isn't ready for review yet. Please resolve any warnings first.",
          );
          const structured: StructuredAssistantPayload = {
            type: "error",
            code: String(errPayload.code ?? "PREVIEW_FAILED"),
            message: errMsg,
          };
          await appendAssistantMessage(
            input.conversationId,
            errMsg,
            trace,
            structured,
          );
          return finish(currentState, errMsg, structured);
        }

        const pd = prev.result.structuredContent;
        const pending = await createPendingAction({
          userId: user.id,
          conversationId: input.conversationId,
          actionType: "ORDER_CONFIRMATION",
          cartVersion: pd.cart_version,
          originatingMessageId: persistedUser.message.id,
          proposedOperation: {
            total_inr: pd.total_inr,
            cart_version: pd.cart_version,
          },
          secretPayload: { confirmation_id: pd.confirmation_id },
          summary: `Confirm order totaling ₹${pd.total_inr}`,
          expiresAt: new Date(pd.expires_at),
        });

        const msg = formatOrderPreviewMessage(pd);
        const structured: StructuredAssistantPayload = {
          type: "order_preview",
          message: msg,
          pending_action_id: pending.id,
          expires_at: pending.expiresAt.toISOString(),
          restaurant_name: pd.restaurant.name,
          items: pd.items,
          subtotal_inr: pd.subtotal_inr,
          delivery_fee_inr: pd.delivery_fee_inr,
          tax_inr: pd.tax_inr,
          total_inr: pd.total_inr,
          estimated_eta_minutes: pd.estimated_eta_minutes,
          delivery_address: pd.delivery_address,
          requires_high_value_confirmation: pd.requires_high_value_confirmation,
        };

        await updateConversationStateAndMemory({
          conversationId: input.conversationId,
          currentState,
          nextState: "AWAITING_ORDER_CONFIRMATION",
          memory: { ...memory, lastCartVersion: pd.cart_version },
        });
        await appendAssistantMessage(
          input.conversationId,
          msg,
          trace,
          structured,
        );
        return finish("AWAITING_ORDER_CONFIRMATION", msg, structured, {
          id: pending.id,
          actionType: pending.actionType,
          status: pending.status,
          summary: pending.summary,
          expiresAt: pending.expiresAt.toISOString(),
        });
      }

      // 4. Cancel eligible order -> real MCP `cancel_order`
      const persistedUser = await appendUserMessage(
        user.id,
        input.conversationId,
        "Cancel my order",
        input.clientMessageId,
      );
      if (persistedUser.duplicate) {
        return finish(
          currentState,
          "That cancellation request has already been processed.",
          { type: "text", message: "That cancellation request has already been processed." },
        );
      }

      const cancelExec = await executeMcpToolWithTrace<{
        order_id: string;
        order_number: string;
        status: "CANCELLED";
        simulated_refund_status: string;
      }>(mcpClient, "cancel_order", {
        order_id: input.orderId,
        ...(input.reason ? { reason: input.reason } : {}),
      });
      trace.push(cancelExec.trace);
      usage = {
        ...usage,
        mcpCallCount: 1,
        mcpLatencyMs: cancelExec.trace.duration_ms,
      };

      if (cancelExec.result.isError || !cancelExec.result.structuredContent) {
        let errPayload: Record<string, unknown> = {};
        try {
          errPayload = JSON.parse(cancelExec.result.text) as Record<
            string,
            unknown
          >;
        } catch {}
        const errMsg = String(
          errPayload.message ?? "This order can no longer be cancelled.",
        );
        const structured: StructuredAssistantPayload = {
          type: "error",
          code: String(errPayload.code ?? "CANCELLATION_NOT_ALLOWED"),
          message: errMsg,
        };
        await appendAssistantMessage(
          input.conversationId,
          errMsg,
          trace,
          structured,
        );
        return finish(currentState, errMsg, structured);
      }

      const cd = cancelExec.result.structuredContent;
      const refundLabel =
        cd.simulated_refund_status === "SIMULATED_FULL_REFUND"
          ? "A simulated full refund has been initiated."
          : cd.simulated_refund_status
            ? `Refund status: ${cd.simulated_refund_status.toLowerCase().replaceAll("_", " ")}.`
            : "No charge was processed.";
      const msg = `Order ${cd.order_number} has been cancelled. ${refundLabel}`;
      const structured: StructuredAssistantPayload = {
        type: "order_tracking",
        order_id: cd.order_id,
        order_number: cd.order_number,
        status: "CANCELLED",
        progress_percent: 0,
        can_cancel: false,
        message: msg,
      };
      await updateConversationStateAndMemory({
        conversationId: input.conversationId,
        currentState,
        nextState: "ORDER_CANCELLED",
      });
      await appendAssistantMessage(
        input.conversationId,
        msg,
        trace,
        structured,
      );
      return finish("ORDER_CANCELLED", msg, structured);
    },
    params.mcpEndpointUrl ? { endpointUrl: params.mcpEndpointUrl } : undefined,
  );
}
