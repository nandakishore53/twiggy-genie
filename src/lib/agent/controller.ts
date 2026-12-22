import type { AuthenticatedUser } from "@/lib/auth/types";
import { handlePendingActionTurn } from "@/lib/agent/approval-controller";
import {
  appendAssistantMessage,
  appendUserMessage,
  getConversationForUser,
  updateConversationStateAndMemory,
} from "@/lib/agent/conversation-service";
import type {
  AgentStateValue,
  AgentStreamEvent,
  AgentTurnResult,
  ConversationMemory,
  ModelProposedToolAction,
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
import { validateModelProposedAction } from "@/lib/agent/tool-policy";

/**
 * Interface for future Vercel AI SDK LLM adapters (Phase 4B) and deterministic
 * scripted test adapters (Phase 4A tests). Only proposes actions — never holds
 * authority to bypass the ApprovalController or tool policy.
 */
export interface AgentTurnPlanner {
  planProposals(context: {
    userMessage: string;
    state: AgentStateValue;
    memory: ConversationMemory;
  }): Promise<{
    proposals: ModelProposedToolAction[];
    fallbackMessage?: string;
  }>;
}

/**
 * Orchestrates one authenticated user turn against the REAL `/mcp` endpoint.
 * Enforces:
 *   - Strict conversation ownership
 *   - Unique `clientMessageId` replay protection
 *   - Trusted ApprovalController precedence on pending states
 *   - Tool execution policy (blocks model-proposed `place_order`, forbidden args)
 *   - Automatic stop & encrypted `PendingAction` creation on preview / budget / switch
 *   - Zero plaintext token leakage into messages, traces, or events
 */
export async function processGenieTurn(params: {
  user: AuthenticatedUser;
  conversationId: string;
  userMessage: string;
  clientMessageId?: string;
  planner?: AgentTurnPlanner;
  mcpEndpointUrl?: string;
}): Promise<AgentTurnResult> {
  const { user, conversationId, userMessage, clientMessageId, planner } = params;

  const conv = await getConversationForUser(user.id, conversationId);
  const currentState = conv.state as AgentStateValue;
  const memory = parseConversationMemory(conv.memory);

  // 1. Persist user message with idempotency guard against duplicate submissions/double clicks.
  const persistedUser = await appendUserMessage(
    user.id,
    conversationId,
    userMessage,
    clientMessageId,
  );
  if (persistedUser.duplicate) {
    return {
      conversationId,
      state: currentState,
      assistantMessage: "This message has already been processed.",
      trace: [],
      events: [],
      pendingAction: conv.pendingActions[0]
        ? {
            id: conv.pendingActions[0].id,
            actionType: conv.pendingActions[0].actionType,
            status: conv.pendingActions[0].status,
            summary: conv.pendingActions[0].summary,
            expiresAt: conv.pendingActions[0].expiresAt.toISOString(),
          }
        : null,
      duplicateTurn: true,
    };
  }

  return withGenieMcpClient(
    user,
    async (mcpClient: GenieMcpClient) => {
      // 2. Pending-approval precedence: deterministic ApprovalController handles response!
      const activePending = await getActivePendingAction(user.id, conversationId);
      if (activePending) {
        return handlePendingActionTurn({
          user,
          conversationId,
          currentState,
          memory,
          userMessageId: persistedUser.message.id,
          userMessageText: userMessage,
          pendingAction: activePending,
          mcpClient,
        });
      }

      // 3. No pending action — request proposals from planner (or return safe Phase 4A response).
      if (!planner) {
        const msg =
          "Genie agent orchestration is ready. Connect an LLM provider (Phase 4B) to interpret free-form ordering requests.";
        await appendAssistantMessage(conversationId, msg, []);
        return {
          conversationId,
          state: currentState,
          assistantMessage: msg,
          trace: [],
          events: [{ type: "assistant_message", content: msg }],
          pendingAction: null,
        };
      }

      const plan = await planner.planProposals({
        userMessage,
        state: currentState,
        memory,
      });

      const trace: SafeToolTraceItem[] = [];
      const events: AgentStreamEvent[] = [];
      let nextState: AgentStateValue = currentState;
      let nextMemory: ConversationMemory = { ...memory };
      let assistantMessage =
        plan.fallbackMessage ?? "Here is what I found for your request.";

      for (const proposal of plan.proposals) {
        // 4. Enforce central tool policy on EVERY model proposal.
        const verdict = validateModelProposedAction({
          proposal,
          currentState: nextState,
          controllerAuthorized: false,
        });
        if (!verdict.allowed) {
          events.push({
            type: "error",
            code: verdict.code,
            message: verdict.reason,
          });
          assistantMessage = verdict.reason;
          await appendAssistantMessage(conversationId, assistantMessage, trace);
          await updateConversationStateAndMemory({
            conversationId,
            currentState,
            nextState,
            memory: nextMemory,
          });
          return {
            conversationId,
            state: nextState,
            assistantMessage,
            trace,
            events,
            pendingAction: null,
          };
        }

        const exec = await executeMcpToolWithTrace<Record<string, unknown>>(
          mcpClient,
          proposal.tool,
          proposal.args,
        );
        trace.push(exec.trace);
        events.push(...exec.events);

        if (exec.result.isError) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(exec.result.text) as Record<string, unknown>;
          } catch {
            errPayload = {};
          }

          const code = typeof errPayload.code === "string" ? errPayload.code : "ERROR";
          const challenge = errPayload.approval_challenge as
            | { challenge_token?: string; expires_at?: string }
            | undefined;

          if (
            (code === "BUDGET_EXCEEDED" || code === "MIXED_RESTAURANT_CART") &&
            typeof challenge?.challenge_token === "string"
          ) {
            const actionType =
              code === "BUDGET_EXCEEDED"
                ? "BUDGET_OVERRIDE"
                : "RESTAURANT_SWITCH";
            const targetState: AgentStateValue =
              code === "BUDGET_EXCEEDED"
                ? "AWAITING_BUDGET_APPROVAL"
                : "AWAITING_RESTAURANT_SWITCH";

            // Capture current cart version for stale-approval detection.
            const cartView = await executeMcpToolWithTrace<{ version: number; id: string }>(
              mcpClient,
              "view_cart",
              {},
            );
            trace.push(cartView.trace);
            events.push(...cartView.events);

            const expiresAt = challenge.expires_at
              ? new Date(challenge.expires_at)
              : new Date(Date.now() + 180_000);

            const pending = await createPendingAction({
              userId: user.id,
              conversationId,
              actionType,
              cartId: cartView.result.structuredContent?.id ?? null,
              cartVersion: cartView.result.structuredContent?.version ?? null,
              originatingMessageId: persistedUser.message.id,
              proposedOperation: { ...proposal.args },
              secretPayload: { challenge_token: challenge.challenge_token },
              summary:
                code === "BUDGET_EXCEEDED"
                  ? `Approve temporary total ₹${Number(errPayload.proposed_total_inr ?? 0)} (budget ₹${Number(errPayload.current_budget_inr ?? 0)})`
                  : "Approve switching restaurants",
              expiresAt,
            });

            assistantMessage =
              code === "BUDGET_EXCEEDED"
                ? formatBudgetApprovalPrompt({
                    currentBudgetInr: Number(errPayload.current_budget_inr ?? 0),
                    proposedTotalInr: Number(errPayload.proposed_total_inr ?? 0),
                    exceededByInr: Number(errPayload.exceeded_by_inr ?? 0),
                    dishId: String(proposal.args.dish_id ?? ""),
                    quantity: Number(proposal.args.quantity ?? 1),
                  })
                : formatRestaurantSwitchPrompt({
                    currentRestaurantName: String(
                      (errPayload.current_restaurant as { name?: string } | undefined)?.name ??
                        "current restaurant",
                    ),
                    proposedRestaurantName: String(
                      (errPayload.proposed_restaurant as { name?: string } | undefined)?.name ??
                        "new restaurant",
                    ),
                  });

            await updateConversationStateAndMemory({
              conversationId,
              currentState,
              nextState: targetState,
              memory: nextMemory,
            });
            await appendAssistantMessage(conversationId, assistantMessage, trace);
            events.push({
              type: "approval_required",
              action_type: actionType,
              summary: pending.summary,
              expires_at: pending.expiresAt.toISOString(),
            });
            events.push({ type: "assistant_message", content: assistantMessage });

            return {
              conversationId,
              state: targetState,
              assistantMessage,
              trace,
              events,
              pendingAction: {
                id: pending.id,
                actionType: pending.actionType,
                status: pending.status,
                summary: pending.summary,
                expiresAt: pending.expiresAt.toISOString(),
              },
            };
          }

          assistantMessage =
            typeof errPayload.message === "string"
              ? errPayload.message
              : "I couldn't complete that step.";
          break;
        }

        // Handle successful tool outputs & persist structured memory.
        const sc = exec.result.structuredContent;
        if (proposal.tool === "search_restaurants" && sc) {
          const restaurants = (sc.restaurants ?? []) as Array<{
            id: string;
            name: string;
            matching_dishes: Array<{
              id: string;
              name: string;
              price_inr: number;
              eta_minutes: number;
              spice_level: number;
            }>;
          }>;
          const recs = restaurants.flatMap((r, ri) =>
            r.matching_dishes.slice(0, 1).map((d) => ({
              index: ri + 1,
              dishId: d.id,
              dishName: d.name,
              restaurantId: r.id,
              restaurantName: r.name,
              priceInr: d.price_inr,
              etaMinutes: d.eta_minutes,
              spiceLevel: d.spice_level,
            })),
          );
          nextMemory = { ...nextMemory, lastRecommendations: recs };
          nextState = "BROWSING";
          assistantMessage =
            recs.length > 0
              ? `Found ${restaurants.length} matching restaurant${restaurants.length === 1 ? "" : "s"}. Top pick: ${recs[0]!.dishName} from ${recs[0]!.restaurantName} (₹${recs[0]!.priceInr}, ~${recs[0]!.etaMinutes} min).`
              : "No eligible restaurants matched all of your criteria.";
        } else if (proposal.tool === "add_to_cart" && sc) {
          const items = (sc.items ?? []) as Array<{ dish_id: string; dish_name: string }>;
          nextMemory = {
            ...nextMemory,
            lastCartVersion: Number(sc.version ?? 1),
            ...(items.length > 0
              ? {
                  lastSelectedDishId: items[items.length - 1]!.dish_id,
                  lastSelectedDishName: items[items.length - 1]!.dish_name,
                }
              : {}),
          };
          nextState = Number(sc.item_count ?? 0) > 0 ? "CART_ACTIVE" : "IDLE";
          events.push({
            type: "cart_updated",
            item_count: Number(sc.item_count ?? 0),
            total_inr: Number(sc.total_inr ?? 0),
            version: Number(sc.version ?? 1),
          });
          assistantMessage = `Cart updated: ${Number(sc.item_count ?? 0)} item(s), total ₹${Number(sc.total_inr ?? 0)}.`;
        } else if (proposal.tool === "preview_order" && sc) {
          // CRITICAL: stop immediately after preview_order and persist encrypted confirmation_id!
          const confId = String(sc.confirmation_id ?? "");
          const expiresAt = new Date(String(sc.expires_at ?? new Date(Date.now() + 300_000).toISOString()));
          const totalInr = Number(sc.total_inr ?? 0);
          const cartVersion = Number(sc.cart_version ?? 1);

          const pending = await createPendingAction({
            userId: user.id,
            conversationId,
            actionType: "ORDER_CONFIRMATION",
            cartId: null,
            cartVersion,
            originatingMessageId: persistedUser.message.id,
            proposedOperation: {
              total_inr: totalInr,
              cart_version: cartVersion,
            },
            secretPayload: { confirmation_id: confId },
            summary: `Confirm order totaling ₹${totalInr}`,
            expiresAt,
          });

          assistantMessage = formatOrderPreviewMessage(
            sc as unknown as Parameters<typeof formatOrderPreviewMessage>[0],
          );
          await updateConversationStateAndMemory({
            conversationId,
            currentState,
            nextState: "AWAITING_ORDER_CONFIRMATION",
            memory: { ...nextMemory, lastCartVersion: cartVersion },
          });
          await appendAssistantMessage(conversationId, assistantMessage, trace);
          events.push({
            type: "approval_required",
            action_type: "ORDER_CONFIRMATION",
            summary: pending.summary,
            expires_at: pending.expiresAt.toISOString(),
          });
          events.push({ type: "assistant_message", content: assistantMessage });

          return {
            conversationId,
            state: "AWAITING_ORDER_CONFIRMATION",
            assistantMessage,
            trace,
            events,
            pendingAction: {
              id: pending.id,
              actionType: pending.actionType,
              status: pending.status,
              summary: pending.summary,
              expiresAt: pending.expiresAt.toISOString(),
            },
          };
        }
      }

      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState,
        memory: nextMemory,
      });
      await appendAssistantMessage(conversationId, assistantMessage, trace);
      events.push({ type: "assistant_message", content: assistantMessage });

      return {
        conversationId,
        state: nextState,
        assistantMessage,
        trace,
        events,
        pendingAction: null,
      };
    },
    params.mcpEndpointUrl ? { endpointUrl: params.mcpEndpointUrl } : undefined,
  );
}
