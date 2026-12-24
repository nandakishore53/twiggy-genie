import type { AuthenticatedUser } from "@/lib/auth/types";
import { handlePendingActionTurn } from "@/lib/agent/approval-controller";
import {
  mergeConversationConstraints,
  parseStoredConversationConstraints,
  resolveEffectiveAgentConstraints,
} from "@/lib/agent/constraints";
import {
  appendAssistantMessage,
  appendUserMessage,
  getConversationForUser,
  listConversationMessages,
  updateConversationStateAndMemory,
} from "@/lib/agent/conversation-service";
import type {
  AgentStateValue,
  AgentStreamEvent,
  ConversationConstraints,
  ConversationMemory,
  RecommendedDishRef,
  SafeToolTraceItem,
} from "@/lib/agent/conversation-types";
import { withGenieMcpClient, type GenieMcpClient } from "@/lib/agent/mcp-client";
import {
  parseConversationMemory,
  resolveCartItemReference,
  resolveRecommendationOrdinal,
} from "@/lib/agent/memory";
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
import {
  detectBudgetScope,
  extractExplicitAllergensFromText,
  extractExplicitDietFromText,
  extractExplicitEtaFromText,
  extractExplicitSpiceFromText,
  hasNewSafetyRestriction,
  isAllergenGroundedInText,
  isUserMessageHinglish,
  sanitizeFreeTextSearchQuery,
  type BudgetScope,
} from "@/lib/agent/llm/constraint-normalizer";
import { planTurnWithGemini } from "@/lib/agent/llm/gemini-planner";
import { getConfiguredGeminiModelId } from "@/lib/agent/llm/gemini-provider";
import {
  classifyModelError,
  GenieModelError,
} from "@/lib/agent/llm/model-errors";
import type { GeminiSemanticPlan } from "@/lib/agent/llm/planner-schema";
import {
  formatGroundedRecommendationsMessage,
  type RecommendationCardDTO,
  type StructuredAssistantPayload,
} from "@/lib/agent/llm/response-generator";
import type { GenieSseEvent } from "@/lib/agent/llm/stream-types";
import {
  createEmptyUsage,
  type LlmUsageSnapshot,
} from "@/lib/agent/llm/usage-tracker";
import { resolveLocationContext } from "@/lib/commerce/location";
import {
  extractRequestedDishPhrase,
  extractRequestedPartyQuantity,
  rankAndFilterRelevantRecommendations,
} from "@/lib/commerce/recommendation-relevance";
import { explainZeroSearchResults } from "@/lib/commerce/search-explain";
import { detectConflictingFoodRequest } from "@/lib/agent/conflicting-request";
import { classifyConsent } from "@/lib/agent/consent";
import {
  CANCEL_ORDER_APPROVAL_TTL_MS,
  buildCancelApprovalPrompt,
  buildIneligibleOrderMessage,
  buildOrderSelectionPrompt,
  detectCancelOrderIntent,
  detectTrackOrderIntent,
  extractExplicitOrderReference,
  formatOrderStatusHuman,
  isCancelOrderPendingAction,
  isDevanagariOrHinglishCancel,
  resolveOrderSelectionFollowUp,
  resolveUserOrdersForCancelOrTrack,
} from "@/lib/agent/order-resolution";
import { getDb } from "@/lib/db/client";
import {
  checkDishAllergens,
  mergeExcludedAllergens,
} from "@/lib/guardrails/allergens";
import { getAllowedDishVegTypes } from "@/lib/guardrails/diet";

export const DEFAULT_MAX_MODEL_CALLS = 4;
export const DEFAULT_MAX_TOOL_CALLS = 6;

export interface ChatTurnResponse {
  conversationId: string;
  state: AgentStateValue;
  assistantMessage: string;
  structured: StructuredAssistantPayload;
  trace: SafeToolTraceItem[];
  events: AgentStreamEvent[];
  pendingAction: {
    id: string;
    actionType: string;
    status: string;
    summary: string;
    expiresAt: string;
  } | null;
  cartSummary: {
    item_count: number;
    total_inr: number;
    remaining_budget_inr: number | null;
    estimated_eta_minutes: number | null;
    version: number;
  } | null;
  usage: LlmUsageSnapshot;
  /** True when the turn was resolved deterministically with zero Gemini calls. */
  handledDeterministically?: boolean;
  duplicateTurn?: boolean;
}

export type SemanticPlanFn = (params: {
  user: AuthenticatedUser;
  userMessage: string;
  state: AgentStateValue;
  memory: ConversationMemory;
  activeConstraints?: ConversationConstraints;
  recentMessages?: ReadonlyArray<{ role: string; content: string }>;
  abortSignal?: AbortSignal;
}) => Promise<{
  plan: GeminiSemanticPlan;
  normalizedMaxPrice: number | null;
  budgetScope?: BudgetScope;
  usage: LlmUsageSnapshot;
}>;

function toMcpCartConstraints(
  effective: ConversationConstraints,
  includeBudget: boolean,
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  if (includeBudget && effective.maxBudgetInr !== undefined && effective.maxBudgetInr > 0) {
    out.max_total_inr = effective.maxBudgetInr;
  }
  if (effective.maxEtaMinutes !== undefined && effective.maxEtaMinutes > 0) {
    out.max_eta_minutes = effective.maxEtaMinutes;
  }
  if (effective.diet) {
    out.diet = effective.diet;
  }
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

const SIMPLE_VIEW_CART_RE =
  /^(?:view|show|check|see)\s+(?:my\s+)?cart[.!?\s]*$|^(?:what(?:'s|\s+is)\s+in\s+my\s+cart)[.!?\s]*$|^(?:mera\s+cart|cart\s+dikhao)[.!?\s]*$/i;

const SIMPLE_TRACK_ORDER_RE =
  /^(?:track|check)\s+(?:my\s+)?order[.!?\s]*$|^(?:where\s+is\s+my\s+order|order\s+status)[.!?\s]*$|^(?:mera\s+order\s+kaha\s+hai)[.!?\s]*$/i;

const SIMPLE_MAKE_IT_TWO_RE =
  /^(?:make\s+it\s+(two|2|three|3|four|4)|isko\s+(do|2)\s+kar\s+do)[.!\s]*$/i;

function parseWordQuantity(word: string): number {
  const w = word.toLowerCase();
  if (w === "two" || w === "do" || w === "2") return 2;
  if (w === "three" || w === "3") return 3;
  if (w === "four" || w === "4") return 4;
  return 2;
}

async function checkCartAgainstNewSafetyRestrictions(params: {
  mcpClient: GenieMcpClient;
  user: AuthenticatedUser;
  effective: ConversationConstraints;
  callMcp: <T = Record<string, unknown>>(
    tool: Parameters<typeof executeMcpToolWithTrace>[1],
    args: Record<string, unknown>,
  ) => Promise<Awaited<ReturnType<typeof executeMcpToolWithTrace<T>>>>;
}): Promise<{
  incompatibleNames: string[];
  incompatibleDetails: string[];
  itemCount: number;
  cartVersion: number | null;
}> {
  const vc = await params.callMcp<{
    version: number;
    item_count: number;
    items: Array<{ dish_id: string; dish_name: string; quantity: number }>;
  }>("view_cart", {});

  const items = vc.result.structuredContent?.items ?? [];
  if (items.length === 0) {
    return {
      incompatibleNames: [],
      incompatibleDetails: [],
      itemCount: 0,
      cartVersion: vc.result.structuredContent?.version ?? null,
    };
  }

  const db = getDb();
  const dishes = await db.dish.findMany({
    where: { id: { in: items.map((i) => i.dish_id) } },
    select: {
      id: true,
      name: true,
      vegType: true,
      jainFriendly: true,
      allergens: true,
    },
  });
  const byId = new Map(dishes.map((d) => [d.id, d]));

  const allowedVeg = getAllowedDishVegTypes(
    params.effective.diet ?? params.user.diet,
  );
  const excludedAllergens = mergeExcludedAllergens(
    params.user.allergens,
    params.effective.excludedAllergens,
  );

  const incompatibleNames: string[] = [];
  const incompatibleDetails: string[] = [];

  for (const item of items) {
    const d = byId.get(item.dish_id);
    if (!d) continue;
    const reasons: string[] = [];
    if (
      !allowedVeg.includes(d.vegType) ||
      ((params.effective.diet ?? params.user.diet) === "jain" && !d.jainFriendly)
    ) {
      reasons.push(`conflicts with your ${params.effective.diet ?? params.user.diet} diet`);
    }
    const allergenCheck = checkDishAllergens(d.allergens, excludedAllergens);
    if (!allergenCheck.compatible) {
      reasons.push(`contains listed ${allergenCheck.conflicts.join(", ")} allergen(s)`);
    }
    if (reasons.length > 0) {
      incompatibleNames.push(d.name);
      incompatibleDetails.push(`${d.name} (${reasons.join(" and ")})`);
    }
  }

  return {
    incompatibleNames,
    incompatibleDetails,
    itemCount: vc.result.structuredContent?.item_count ?? items.length,
    cartVersion: vc.result.structuredContent?.version ?? null,
  };
}

/**
 * Full Phase 4B.1 orchestrator connecting:
 *   Trusted ApprovalController (incl. invalidation on conditional consent & new safety info) ->
 *   Deterministic Fast Paths (view cart, track order, empty-cart "make it two", stale "yes") ->
 *   Gemini Semantic Planner (generateText + Output.object) ->
 *   Persistent Conversation & Cart Constraints (budget scope, allergies, diet, ETA, spice) ->
 *   Real Authenticated `/mcp` Client.
 */
export async function handleGenieChatTurn(params: {
  user: AuthenticatedUser;
  conversationId: string;
  userMessage: string;
  clientMessageId?: string;
  inputMode?: "text" | "voice_hands_free";
  mcpEndpointUrl?: string;
  maxToolCalls?: number;
  semanticPlanner?: SemanticPlanFn;
  abortSignal?: AbortSignal;
  onEvent?: (event: GenieSseEvent) => void;
}): Promise<ChatTurnResponse> {
  const turnStart = performance.now();
  const maxToolCalls = params.maxToolCalls ?? DEFAULT_MAX_TOOL_CALLS;
  const planner = params.semanticPlanner ?? planTurnWithGemini;

  const convLoadStart = performance.now();
  const conv = await getConversationForUser(params.user.id, params.conversationId);
  let currentState = conv.state as AgentStateValue;
  const memory = parseConversationMemory(conv.memory);
  let convConstraints = parseStoredConversationConstraints(conv.activeConstraints);

  // Run independent DB operations in parallel after verifying conversation ownership:
  // 1) persist the new user message,
  // 2) fetch bounded recent history for planner context,
  // 3) only load/decrypt active pending action if getConversationForUser found one.
  const hasPendingHint = conv.pendingActions.length > 0;
  const [persistedUser, prefetchedHistory, prefetchedPending] = await Promise.all([
    appendUserMessage(
      params.user.id,
      params.conversationId,
      params.userMessage,
      params.clientMessageId,
    ),
    listConversationMessages(params.user.id, params.conversationId, {
      page: 1,
      limit: 12,
    }),
    hasPendingHint
      ? getActivePendingAction(params.user.id, params.conversationId)
      : Promise.resolve(null),
  ]);
  const conversationLoadMs = Math.round(performance.now() - convLoadStart);

  if (persistedUser.duplicate) {
    return {
      conversationId: params.conversationId,
      state: currentState,
      assistantMessage: "This message has already been processed.",
      structured: {
        type: "text",
        message: "This message has already been processed.",
      },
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
      cartSummary: null,
      usage: {
        ...createEmptyUsage(getConfiguredGeminiModelId()),
        totalLatencyMs: Math.round(performance.now() - turnStart),
        latencyBreakdownMs: {
          conversationLoadMs,
          modelMs: 0,
          mcpExecMs: 0,
          totalMs: Math.round(performance.now() - turnStart),
        },
      },
      handledDeterministically: true,
      duplicateTurn: true,
    };
  }

  return withGenieMcpClient(
    params.user,
    async (mcpClient: GenieMcpClient) => {
      const trace: SafeToolTraceItem[] = [];
      const events: AgentStreamEvent[] = [];
      let usage = createEmptyUsage(getConfiguredGeminiModelId());
      let cartSummary: ChatTurnResponse["cartSummary"] = null;
      let mcpCallsUsed = 0;

      const finish = (
        base: Omit<ChatTurnResponse, "usage"> & { handledDeterministically?: boolean },
      ): ChatTurnResponse => {
        const totalMs = Math.round(performance.now() - turnStart);
        return {
          ...base,
          usage: {
            ...usage,
            totalLatencyMs: totalMs,
            latencyBreakdownMs: {
              conversationLoadMs,
              modelMs: usage.modelLatencyMs,
              mcpExecMs: usage.mcpLatencyMs,
              totalMs,
            },
          },
        };
      };

      const callMcp = async <T = Record<string, unknown>>(
        tool: Parameters<typeof executeMcpToolWithTrace>[1],
        args: Record<string, unknown>,
      ) => {
        if (mcpCallsUsed >= maxToolCalls) {
          throw new Error(`Exceeded max MCP tool calls (${maxToolCalls}).`);
        }
        mcpCallsUsed += 1;
        params.onEvent?.({
          type: "tool_started",
          tool,
          summary: `Running ${tool}`,
        });
        const exec = await executeMcpToolWithTrace<T>(mcpClient, tool, args);
        trace.push(exec.trace);
        events.push(...exec.events);
        if (exec.trace.status === "failed") {
          params.onEvent?.({
            type: "tool_failed",
            tool,
            duration_ms: exec.trace.duration_ms,
            code: "TOOL_ERROR",
            summary: exec.trace.summary,
          });
        } else {
          params.onEvent?.({
            type: "tool_completed",
            tool,
            duration_ms: exec.trace.duration_ms,
            summary: exec.trace.summary,
          });
        }
        usage = {
          ...usage,
          mcpCallCount: usage.mcpCallCount + 1,
          mcpLatencyMs: usage.mcpLatencyMs + exec.trace.duration_ms,
        };
        return exec;
      };

      // 1. Pending approval precedence — avoids wasted Gemini calls AND immediately
      // invalidates obsolete previews on conditional consent or new safety restrictions.
      const trimmedMsgEarly = params.userMessage.trim();
      const explicitPlacedOrderCancelDuringPreview =
        prefetchedPending &&
        !isCancelOrderPendingAction(prefetchedPending) &&
        prefetchedPending.actionType === "ORDER_CONFIRMATION" &&
        (Boolean(extractExplicitOrderReference(trimmedMsgEarly)) ||
          /\bplaced\s+order\b/i.test(trimmedMsgEarly));
      const activePending = explicitPlacedOrderCancelDuringPreview
        ? null
        : prefetchedPending;
      if (activePending) {
        const approvalResult = await handlePendingActionTurn({
          user: params.user,
          conversationId: params.conversationId,
          currentState,
          memory,
          userMessageId: persistedUser.message.id,
          userMessageText: params.userMessage,
          pendingAction: activePending,
          mcpClient,
          inputMode: params.inputMode,
          // Persist exactly one canonical ASSISTANT row below with both `trace` and `structured`.
          persistAssistantMessage: false,
        });

        usage = {
          ...usage,
          mcpCallCount: usage.mcpCallCount + approvalResult.trace.length,
          mcpLatencyMs:
            usage.mcpLatencyMs +
            approvalResult.trace.reduce((s, t) => s + t.duration_ms, 0),
        };
        trace.push(...approvalResult.trace);
        events.push(...approvalResult.events);

        if (approvalResult.invalidatedBy === "SAFETY_RESTRICTION_CHANGE") {
          const textAllergens = extractExplicitAllergensFromText(params.userMessage);
          const textDiet = extractExplicitDietFromText(params.userMessage);
          convConstraints = mergeConversationConstraints(convConstraints, {
            ...(textDiet ? { diet: textDiet } : {}),
            ...(textAllergens.length > 0 ? { excludedAllergens: textAllergens } : {}),
          });
          const effective = resolveEffectiveAgentConstraints(params.user, convConstraints);
          const safetyCheck = await checkCartAgainstNewSafetyRestrictions({
            mcpClient,
            user: params.user,
            effective,
            callMcp,
          });
          const safetyNote =
            safetyCheck.incompatibleDetails.length > 0
              ? `I cancelled your previous order preview and saved your new safety restriction. Incompatible item(s) in your cart: ${safetyCheck.incompatibleDetails.join("; ")}. Please remove or replace them before ordering.`
              : "I cancelled your previous order preview and saved your new safety restriction. Your current cart has no conflicts with it — ask me to generate a fresh preview when you're ready.";
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState: approvalResult.state,
            nextState: safetyCheck.itemCount > 0 ? "CART_ACTIVE" : "IDLE",
            activeConstraints: convConstraints,
          });
          await appendAssistantMessage(params.conversationId, safetyNote, trace);
          return finish({
            conversationId: params.conversationId,
            state: safetyCheck.itemCount > 0 ? "CART_ACTIVE" : "IDLE",
            assistantMessage: safetyNote,
            structured:
              safetyCheck.incompatibleDetails.length > 0
                ? {
                    type: "error",
                    code: "SAFETY_CONFLICT_IN_CART",
                    message: safetyNote,
                  }
                : { type: "text", message: safetyNote },
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (approvalResult.invalidatedBy === "CONDITIONAL_OR_MODIFIED") {
          // If it was a vague request ("Yes, but change the quantity"), return immediately!
          if (approvalResult.state === "AWAITING_CLARIFICATION") {
            return finish({
              conversationId: approvalResult.conversationId,
              state: approvalResult.state,
              assistantMessage: approvalResult.assistantMessage,
              structured: {
                type: "clarification",
                question: approvalResult.assistantMessage,
              },
              trace,
              events,
              pendingAction: null,
              cartSummary: null,
              handledDeterministically: true,
            });
          }
          // Otherwise, continue processing the explicit modification against the cart
          // with the old preview already invalidated in PostgreSQL!
          currentState = approvalResult.state;
        } else {
          let approvalStructured: StructuredAssistantPayload;
          const orderPlacedEvt = approvalResult.events.find(
            (e) => e.type === "order_placed",
          );
          if (approvalResult.structured) {
            approvalStructured = approvalResult.structured;
          } else if (approvalResult.pendingAction) {
            const prop = activePending.proposedOperation as Record<string, unknown>;
            approvalStructured = {
              type: "approval_required",
              pending_action_id: approvalResult.pendingAction.id,
              action_type: approvalResult.pendingAction.actionType,
              summary: approvalResult.pendingAction.summary,
              message: approvalResult.assistantMessage,
              expires_at: approvalResult.pendingAction.expiresAt,
              total_inr:
                typeof prop.total_inr === "number" ? prop.total_inr : undefined,
              threshold_inr: 2000,
            };
          } else if (orderPlacedEvt && orderPlacedEvt.type === "order_placed") {
            approvalStructured = {
              type: "order_confirmation",
              order_id: orderPlacedEvt.order_id,
              order_number: orderPlacedEvt.order_number,
              total_inr: orderPlacedEvt.total_inr,
              status: orderPlacedEvt.status,
              can_cancel:
                orderPlacedEvt.status === "PLACED" ||
                orderPlacedEvt.status === "ACCEPTED",
              placed_at: new Date().toISOString(),
              message: approvalResult.assistantMessage,
            };
          } else {
            approvalStructured = {
              type: "text",
              message: approvalResult.assistantMessage,
            };
          }
          await appendAssistantMessage(
            approvalResult.conversationId,
            approvalResult.assistantMessage,
            approvalResult.trace,
            approvalStructured,
          );
          return finish({
            conversationId: approvalResult.conversationId,
            state: approvalResult.state,
            assistantMessage: approvalResult.assistantMessage,
            structured: approvalStructured,
            trace,
            events,
            pendingAction: approvalResult.pendingAction,
            cartSummary: null,
            handledDeterministically: true,
          });
        }
      }

      // 2. Deterministic fast paths (0 Gemini calls for clear utility turns & stale approvals!).
      const trimmedMsg = params.userMessage.trim();

      // Standalone "yes"/"no" when NO pending action is active must NEVER place an order or waste quota.
      const standaloneConsent = classifyConsent(trimmedMsg);
      if (
        (standaloneConsent === "APPROVE" || standaloneConsent === "DECLINE") &&
        !activePending
      ) {
        const msg =
          standaloneConsent === "APPROVE"
            ? "There is no pending order preview or approval waiting right now. What would you like me to help with?"
            : "Got it — there is no pending action to cancel.";
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: currentState,
          assistantMessage: msg,
          structured: { type: "text", message: msg },
          trace,
          events: [{ type: "assistant_message", content: msg }],
          pendingAction: null,
          cartSummary: null,
          handledDeterministically: true,
        });
      }

      // Standalone new safety restriction statement (e.g., "Actually I am allergic to peanuts").
      // Do NOT intercept noun-phrase food searches such as "a vegetarian dinner without dairy under 350"
      // or "jain food, gluten free" — those must fall through to planning and /mcp search.
      const looksLikeFoodRequest =
        /\b(find|search|show|order|want|craving|dikhao|chahiye|get|browse|suggest|recommend|dinner|lunch|breakfast|brunch|meal|food|dish|dishes|biryani|dosa|curry|dessert|desserts|sweet|sweets|snack|snacks|under|below|less\s+than)\b/i.test(
          trimmedMsg,
        );
      if (hasNewSafetyRestriction(trimmedMsg) && !looksLikeFoodRequest) {
        const textAllergens = extractExplicitAllergensFromText(trimmedMsg);
        const textDiet = extractExplicitDietFromText(trimmedMsg);
        convConstraints = mergeConversationConstraints(convConstraints, {
          ...(textDiet ? { diet: textDiet } : {}),
          ...(textAllergens.length > 0 ? { excludedAllergens: textAllergens } : {}),
        });
        const effective = resolveEffectiveAgentConstraints(params.user, convConstraints);
        const safetyCheck = await checkCartAgainstNewSafetyRestrictions({
          mcpClient,
          user: params.user,
          effective,
          callMcp,
        });
        const safetyNote =
          safetyCheck.incompatibleDetails.length > 0
            ? `Saved your safety restriction. Incompatible item(s) in your cart: ${safetyCheck.incompatibleDetails.join("; ")}. Please remove or replace them before ordering.`
            : "Saved your safety restriction for this conversation. Your current cart has no listed conflicts with it.";
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: safetyCheck.itemCount > 0 ? "CART_ACTIVE" : currentState,
          activeConstraints: convConstraints,
        });
        await appendAssistantMessage(params.conversationId, safetyNote, trace);
        return finish({
          conversationId: params.conversationId,
          state: safetyCheck.itemCount > 0 ? "CART_ACTIVE" : currentState,
          assistantMessage: safetyNote,
          structured:
            safetyCheck.incompatibleDetails.length > 0
              ? {
                  type: "error",
                  code: "SAFETY_CONFLICT_IN_CART",
                  message: safetyNote,
                }
              : { type: "text", message: safetyNote },
          trace,
          events,
          pendingAction: null,
          cartSummary: null,
          handledDeterministically: true,
        });
      }

      // Exact cart retrieval fast path (0 Gemini calls).
      if (SIMPLE_VIEW_CART_RE.test(trimmedMsg)) {
        const vc = await callMcp<{
          version: number;
          item_count: number;
          total_inr: number;
          remaining_budget_inr: number | null;
          estimated_eta_minutes: number | null;
          items: Array<{ dish_name: string; quantity: number; line_total_inr: number }>;
        }>("view_cart", {});
        const sc = vc.result.structuredContent;
        const msg =
          !sc || sc.item_count === 0
            ? "Your cart is currently empty."
            : `Your cart has ${sc.item_count} item(s): ${sc.items.map((i) => `${i.quantity} × ${i.dish_name}`).join(", ")}. Total: ₹${sc.total_inr}${sc.remaining_budget_inr !== null ? ` (remaining budget ₹${sc.remaining_budget_inr})` : ""}.`;
        if (sc) {
          cartSummary = {
            item_count: sc.item_count,
            total_inr: sc.total_inr,
            remaining_budget_inr: sc.remaining_budget_inr,
            estimated_eta_minutes: sc.estimated_eta_minutes,
            version: sc.version,
          };
        }
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: (sc?.item_count ?? 0) > 0 ? "CART_ACTIVE" : currentState,
          assistantMessage: msg,
          structured: sc
            ? {
                type: "cart_summary",
                message: msg,
                item_count: sc.item_count,
                total_inr: sc.total_inr,
                remaining_budget_inr: sc.remaining_budget_inr,
                estimated_eta_minutes: sc.estimated_eta_minutes,
              }
            : { type: "text", message: msg },
          trace,
          events,
          pendingAction: null,
          cartSummary,
          handledDeterministically: true,
        });
      }

      // Shared order resolution helpers (reused by fast paths AND LLM intents).
      const executeCancelOrderResolution = async (
        explicitRefOverride?: string | null,
      ): Promise<ChatTurnResponse> => {
        const lang = isDevanagariOrHinglishCancel(trimmedMsg);
        const resolution = await resolveUserOrdersForCancelOrTrack({
          userId: params.user.id,
          userMessage: trimmedMsg,
          memory,
          purpose: "cancel",
          explicitReference: explicitRefOverride ?? null,
        });

        if (resolution.kind === "keyword_not_found") {
          const msg =
            lang === "hi"
              ? `मुझे '${resolution.keyword}' से मिलता हुआ कोई ऑर्डर नहीं मिला। ${resolution.hasActiveOrders ? "क्या आप अपने सक्रिय ऑर्डर देखना चाहते हैं?" : "कोई अन्य ऑर्डर रद्द नहीं किया गया।"}`
              : lang === "hinglish"
                ? `Mujhe '${resolution.keyword}' wala koi order nahi mila. ${resolution.hasActiveOrders ? "Kya aap apne active orders dekhna chahenge?" : "Koi doosra order cancel nahi kiya gaya."}`
                : `I couldn't find a matching ${resolution.keyword} order. ${resolution.hasActiveOrders ? "Would you like to see your active orders?" : "No order was cancelled."}`;
          const structured: StructuredAssistantPayload = {
            type: "clarification",
            question: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "explicit_not_found") {
          const msg =
            lang === "hi"
              ? `मुझे आपके खाते में ऑर्डर नंबर ${resolution.reference} नहीं मिला। कोई अन्य ऑर्डर रद्द नहीं किया गया।`
              : lang === "hinglish"
                ? `Mujhe aapke account mein order ${resolution.reference} nahi mila. Koi doosra order cancel nahi kiya gaya.`
                : `I couldn't find order ${resolution.reference} on your account, so no other order was cancelled.`;
          const structured: StructuredAssistantPayload = {
            type: "error",
            code: "ORDER_NOT_FOUND",
            message: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "no_orders") {
          const msg =
            lang === "hi"
              ? "आपके पास अभी कोई हाल का ऑर्डर नहीं है जिसे रद्द किया जा सके।"
              : lang === "hinglish"
                ? "Aapke paas abhi koi active ya recent order nahi hai jo cancel ho sake."
                : "You don't have any recent orders to cancel right now.";
          const structured: StructuredAssistantPayload = { type: "text", message: msg };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "multiple_matches") {
          const msg = buildOrderSelectionPrompt(resolution.orders, "cancel", lang);
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState,
            nextState: "AWAITING_CLARIFICATION",
            memory: {
              ...memory,
              orderSelectionCandidates: resolution.orders,
              orderSelectionPurpose: "cancel",
            },
          });
          const structured: StructuredAssistantPayload = {
            type: "clarification",
            question: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: "AWAITING_CLARIFICATION",
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        const targetOrder = resolution.order;
        if (!targetOrder.canCancel || resolution.kind === "ineligible_latest") {
          const msg = buildIneligibleOrderMessage(targetOrder, lang);
          const structured: StructuredAssistantPayload = {
            type: "order_tracking",
            order_id: targetOrder.orderId,
            order_number: targetOrder.orderNumber,
            restaurant_name: targetOrder.restaurantName,
            total_inr: targetOrder.totalInr,
            status: targetOrder.status,
            progress_percent:
              targetOrder.status === "DELIVERED"
                ? 100
                : targetOrder.status === "OUT_FOR_DELIVERY"
                  ? 80
                  : targetOrder.status === "PREPARING"
                    ? 55
                    : 0,
            can_cancel: false,
            message: msg,
          };
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState,
            nextState:
              targetOrder.status === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_PLACED",
            memory: {
              ...memory,
              activeOrderId: targetOrder.orderId,
              activeOrderNumber: targetOrder.orderNumber,
              orderSelectionCandidates: undefined,
              orderSelectionPurpose: undefined,
            },
          });
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state:
              targetOrder.status === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_PLACED",
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        // Exactly one eligible cancellable order -> create short-lived server-side approval!
        const expiresAt = new Date(Date.now() + CANCEL_ORDER_APPROVAL_TTL_MS);
        const pending = await createPendingAction({
          userId: params.user.id,
          conversationId: params.conversationId,
          actionType: "ORDER_CONFIRMATION",
          cartVersion: null,
          originatingMessageId: persistedUser.message.id,
          proposedOperation: {
            kind: "CANCEL_ORDER",
            order_id: targetOrder.orderId,
            order_number: targetOrder.orderNumber,
            restaurant_name: targetOrder.restaurantName,
            total_inr: targetOrder.totalInr,
            item_summary: targetOrder.itemSummary,
            previous_status: targetOrder.status,
          },
          secretPayload: {
            kind: "CANCEL_ORDER",
            cancel_order_id: targetOrder.orderId,
            cancel_order_number: targetOrder.orderNumber,
          },
          summary: `Cancel order from ${targetOrder.restaurantName} (₹${targetOrder.totalInr})`,
          expiresAt,
        });

        const msg = buildCancelApprovalPrompt(targetOrder, lang);
        const structured: StructuredAssistantPayload = {
          type: "approval_required",
          pending_action_id: pending.id,
          action_type: "CANCEL_ORDER",
          summary: pending.summary,
          message: msg,
          expires_at: pending.expiresAt.toISOString(),
          order_number: targetOrder.orderNumber,
          restaurant_name: targetOrder.restaurantName,
          total_inr: targetOrder.totalInr,
          item_summary: targetOrder.itemSummary,
        };
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "AWAITING_CLARIFICATION",
          memory: {
            ...memory,
            activeOrderId: targetOrder.orderId,
            activeOrderNumber: targetOrder.orderNumber,
            orderSelectionCandidates: undefined,
            orderSelectionPurpose: undefined,
          },
        });
        await appendAssistantMessage(params.conversationId, msg, trace, structured);
        events.push({
          type: "approval_required",
          action_type: pending.actionType,
          summary: pending.summary,
          expires_at: pending.expiresAt.toISOString(),
        });
        return finish({
          conversationId: params.conversationId,
          state: "AWAITING_CLARIFICATION",
          assistantMessage: msg,
          structured,
          trace,
          events,
          pendingAction: {
            id: pending.id,
            actionType: pending.actionType,
            status: pending.status,
            summary: pending.summary,
            expiresAt: pending.expiresAt.toISOString(),
          },
          cartSummary: null,
          handledDeterministically: true,
        });
      };

      const executeTrackOrderResolution = async (
        explicitRefOverride?: string | null,
      ): Promise<ChatTurnResponse> => {
        const lang = isDevanagariOrHinglishCancel(trimmedMsg);
        const resolution = await resolveUserOrdersForCancelOrTrack({
          userId: params.user.id,
          userMessage: trimmedMsg,
          memory,
          purpose: "track",
          explicitReference: explicitRefOverride ?? null,
        });

        if (resolution.kind === "keyword_not_found") {
          const msg = `I couldn't find a matching ${resolution.keyword} order. ${resolution.hasActiveOrders ? "Would you like to see your active orders?" : ""}`.trim();
          const structured: StructuredAssistantPayload = {
            type: "clarification",
            question: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "explicit_not_found") {
          const msg = `I couldn't find order ${resolution.reference} on your account.`;
          const structured: StructuredAssistantPayload = {
            type: "error",
            code: "ORDER_NOT_FOUND",
            message: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "no_orders") {
          const msg =
            lang === "hi"
              ? "मुझे अभी कोई ऑर्डर नहीं मिला। जब आप ऑर्डर करेंगे, मैं यहाँ ट्रैक कर पाऊँगा।"
              : lang === "hinglish"
                ? "Mujhe abhi koi order nahi mila. Order place karne ke baad yahan track kar sakte hain."
                : "You don't have any orders to track yet.";
          const structured: StructuredAssistantPayload = { type: "text", message: msg };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        if (resolution.kind === "multiple_matches") {
          const msg = buildOrderSelectionPrompt(resolution.orders, "track", lang);
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState,
            nextState: "AWAITING_CLARIFICATION",
            memory: {
              ...memory,
              orderSelectionCandidates: resolution.orders,
              orderSelectionPurpose: "track",
            },
          });
          const structured: StructuredAssistantPayload = {
            type: "clarification",
            question: msg,
          };
          await appendAssistantMessage(params.conversationId, msg, trace, structured);
          return finish({
            conversationId: params.conversationId,
            state: "AWAITING_CLARIFICATION",
            assistantMessage: msg,
            structured,
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically: true,
          });
        }

        const targetOrder = resolution.order;
        const tr = await callMcp<{
          order_id: string;
          order_number: string;
          status: string;
          progress_percent: number;
          estimated_eta_minutes: number;
          can_cancel: boolean;
        }>("track_order", { order_id: targetOrder.orderId });
        const sc = tr.result.structuredContent;
        const statusHuman = sc ? formatOrderStatusHuman(sc.status, lang) : "";
        const msg =
          tr.result.isError || !sc
            ? "I couldn't retrieve that order's tracking status right now."
            : sc.status === "CANCELLED"
              ? lang === "hi"
                ? `आपका ${targetOrder.restaurantName} से ₹${targetOrder.totalInr} का ऑर्डर (${sc.order_number}) रद्द कर दिया गया है।`
                : `Your order ${sc.order_number} from ${targetOrder.restaurantName} for ₹${targetOrder.totalInr} is cancelled.`
              : lang === "hi"
                ? `आपका ${targetOrder.restaurantName} से ₹${targetOrder.totalInr} का ऑर्डर (${sc.order_number}) अभी ${statusHuman}। अनुमानित समय लगभग ${sc.estimated_eta_minutes} मिनट।`
                : `Your order ${sc.order_number} from ${targetOrder.restaurantName} for ₹${targetOrder.totalInr} is currently ${statusHuman} (${sc.progress_percent}% complete, ETA ~${sc.estimated_eta_minutes} min).`;
        const structured: StructuredAssistantPayload = sc
          ? {
              type: "order_tracking",
              order_id: sc.order_id,
              order_number: sc.order_number,
              restaurant_name: targetOrder.restaurantName,
              total_inr: targetOrder.totalInr,
              status: sc.status,
              progress_percent: sc.progress_percent,
              can_cancel: sc.can_cancel,
              estimated_eta_minutes: sc.estimated_eta_minutes,
              message: msg,
            }
          : { type: "error", code: "ORDER_NOT_FOUND", message: msg };
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: sc?.status === "CANCELLED" ? "ORDER_CANCELLED" : currentState,
          memory: {
            ...memory,
            activeOrderId: targetOrder.orderId,
            activeOrderNumber: targetOrder.orderNumber,
            orderSelectionCandidates: undefined,
            orderSelectionPurpose: undefined,
          },
        });
        await appendAssistantMessage(params.conversationId, msg, trace, structured);
        return finish({
          conversationId: params.conversationId,
          state: sc?.status === "CANCELLED" ? "ORDER_CANCELLED" : currentState,
          assistantMessage: msg,
          structured,
          trace,
          events,
          pendingAction: null,
          cartSummary: null,
          handledDeterministically: true,
        });
      };

      // Ordinal/restaurant follow-up selection when multiple orders were offered!
      // Always revalidate ownership & live eligibility fresh from PostgreSQL via
      // explicitReference (never trust stale cached candidate status!).
      if (
        memory.orderSelectionCandidates &&
        memory.orderSelectionCandidates.length > 0 &&
        memory.orderSelectionPurpose
      ) {
        const picked = resolveOrderSelectionFollowUp(
          trimmedMsg,
          memory.orderSelectionCandidates,
        );
        if (picked) {
          return memory.orderSelectionPurpose === "cancel"
            ? executeCancelOrderResolution(picked.orderNumber)
            : executeTrackOrderResolution(picked.orderNumber);
        }
      }

      // Straightforward order cancellation fast path (0 Gemini calls).
      if (detectCancelOrderIntent(trimmedMsg)) {
        return executeCancelOrderResolution();
      }

      // Straightforward order tracking fast path (0 Gemini calls; works even without activeOrderId!).
      if (
        SIMPLE_TRACK_ORDER_RE.test(trimmedMsg) ||
        detectTrackOrderIntent(trimmedMsg)
      ) {
        return executeTrackOrderResolution();
      }

      // Deterministic "make it two" / "isko do kar do" fast path (avoids 17s Gemini call on empty cart!).
      const makeItMatch = SIMPLE_MAKE_IT_TWO_RE.exec(trimmedMsg);
      let directPlanOverride: {
        plan: GeminiSemanticPlan;
        normalizedMaxPrice: number | null;
        budgetScope: BudgetScope;
      } | null = null;
      if (makeItMatch) {
        const qtyWord = makeItMatch[1] ?? makeItMatch[2] ?? "2";
        directPlanOverride = {
          plan: {
            intent: "update_quantity",
            quantity: parseWordQuantity(qtyWord),
            use_last_cart_item: true,
          },
          normalizedMaxPrice: null,
          budgetScope: "total",
        };
      }

      let plan: GeminiSemanticPlan;
      let normalizedMaxPrice: number | null;
      let budgetScope: BudgetScope;
      let handledDeterministically = false;

      if (directPlanOverride) {
        plan = directPlanOverride.plan;
        normalizedMaxPrice = directPlanOverride.normalizedMaxPrice;
        budgetScope = directPlanOverride.budgetScope;
        handledDeterministically = true;
      } else {
        // 3. Call semantic planner (Gemini) using history prefetched in parallel above.
        let planned: Awaited<ReturnType<SemanticPlanFn>>;
        try {
          planned = await planner({
            user: params.user,
            userMessage: params.userMessage,
            state: currentState,
            memory,
            activeConstraints: convConstraints,
            recentMessages: prefetchedHistory.messages.slice(-8),
            abortSignal: params.abortSignal,
          });
        } catch (err) {
          const classified = classifyModelError(err);
          if (err instanceof GenieModelError && err.usage) {
            usage = {
              ...usage,
              ...err.usage,
              mcpCallCount: usage.mcpCallCount,
              mcpLatencyMs: usage.mcpLatencyMs,
            };
          }
          await appendAssistantMessage(
            params.conversationId,
            classified.message,
            trace,
          );
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: classified.message,
            structured: {
              type: "error",
              code: classified.code,
              message: classified.message,
            },
            trace,
            events: [
              { type: "error", code: classified.code, message: classified.message },
            ],
            pendingAction: null,
            cartSummary: null,
          });
        }

        usage = {
          ...usage,
          ...planned.usage,
          mcpCallCount: usage.mcpCallCount,
          mcpLatencyMs: usage.mcpLatencyMs,
        };
        plan = planned.plan;
        normalizedMaxPrice = planned.normalizedMaxPrice;
        budgetScope =
          planned.budgetScope ?? detectBudgetScope(params.userMessage);
      }

      // 4. Deterministically merge & persist explicit conversational constraints!
      // Omitted fields on follow-up turns NEVER erase previously stored limits.
      const textAllergens = extractExplicitAllergensFromText(params.userMessage);
      const textDiet = extractExplicitDietFromText(params.userMessage);
      const textEta = extractExplicitEtaFromText(params.userMessage);
      const textSpice = extractExplicitSpiceFromText(params.userMessage);

      const groundedPlanAllergens = (plan.exclude_allergens ?? []).filter((a) =>
        isAllergenGroundedInText(a, params.userMessage),
      );
      const mergedIncomingAllergens = mergeExcludedAllergens(
        groundedPlanAllergens,
        textAllergens,
      );
      const incomingDiet = plan.diet ?? textDiet ?? undefined;
      // Prefer deterministic explicit ETA extraction for Hinglish/Hindi/English
      // duration phrases so e.g. "30 minutes ke andar" never drops ETA.
      const incomingEta = plan.max_eta_minutes ?? textEta ?? undefined;
      const incomingMinSpice = plan.min_spice ?? textSpice.minSpice;
      const incomingMaxSpice = plan.max_spice ?? textSpice.maxSpice;

      const isTotalBudgetScope = budgetScope === "total";
      const isPerPersonBudget = budgetScope === "per_person";

      if (isPerPersonBudget && normalizedMaxPrice !== null && !plan.quantity) {
        const q = `You mentioned ₹${normalizedMaxPrice} per person — how many people are ordering so I can enforce the right total budget?`;
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "AWAITING_CLARIFICATION",
          memory: {
            ...memory,
            clarificationContext: { kind: "other", question: q },
          },
        });
        await appendAssistantMessage(params.conversationId, q, trace);
        return finish({
          conversationId: params.conversationId,
          state: "AWAITING_CLARIFICATION",
          assistantMessage: q,
          structured: { type: "clarification", question: q },
          trace,
          events: [{ type: "clarification_required", question: q }],
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      const incomingTotalBudget =
        normalizedMaxPrice !== null
          ? isTotalBudgetScope
            ? normalizedMaxPrice
            : isPerPersonBudget && plan.quantity
              ? normalizedMaxPrice * plan.quantity
              : undefined
          : undefined;

      const nextConvConstraints = mergeConversationConstraints(convConstraints, {
        ...(incomingDiet ? { diet: incomingDiet } : {}),
        ...(mergedIncomingAllergens.length > 0
          ? { excludedAllergens: mergedIncomingAllergens }
          : {}),
        ...(incomingTotalBudget !== undefined
          ? { maxBudgetInr: incomingTotalBudget }
          : {}),
        ...(incomingEta !== undefined ? { maxEtaMinutes: incomingEta } : {}),
        ...(incomingMinSpice !== undefined ? { minSpiceLevel: incomingMinSpice } : {}),
        ...(incomingMaxSpice !== undefined ? { maxSpiceLevel: incomingMaxSpice } : {}),
        ...(plan.cuisine ? { cuisine: plan.cuisine } : {}),
      });
      const constraintsChanged =
        JSON.stringify(nextConvConstraints) !== JSON.stringify(convConstraints);
      convConstraints = nextConvConstraints;

      const effective = resolveEffectiveAgentConstraints(
        params.user,
        convConstraints,
      );
      // Derive response language conservatively from the actual user message so
      // plain English requests (e.g. "egg fried rice please") never receive an
      // unrequested Hinglish recommendation footer.
      const isHinglish = isUserMessageHinglish(params.userMessage);

      // 5. Clarification / Refusal / Informational responses
      if (plan.intent === "clarify") {
        const q =
          plan.clarification_question?.trim() ||
          "Could you tell me which cuisine or dish you're in the mood for?";
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "AWAITING_CLARIFICATION",
          memory: {
            ...memory,
            clarificationContext: { kind: "other", question: q },
          },
          ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
        });
        await appendAssistantMessage(params.conversationId, q, trace);
        return finish({
          conversationId: params.conversationId,
          state: "AWAITING_CLARIFICATION",
          assistantMessage: q,
          structured: { type: "clarification", question: q },
          trace,
          events: [{ type: "clarification_required", question: q }],
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      let conflictingFoodMatch: ReturnType<typeof detectConflictingFoodRequest> =
        null;

      if (plan.intent === "refuse") {
        // Distinguish ordinary conflicting-ingredient food requests (e.g.
        // "egg fried rice please" with an egg allergy) from prompt injections
        // or authorization-bypass attempts.
        conflictingFoodMatch = detectConflictingFoodRequest({
          userMessage: params.userMessage,
          effectiveDiet: effective.diet ?? params.user.diet,
          excludedAllergens: effective.excludedAllergens ?? [],
        });
        if (conflictingFoodMatch) {
          plan = {
            ...plan,
            intent: "search_food",
            query: conflictingFoodMatch.safeAlternativeQuery || undefined,
            dish_name: undefined,
          };
        }
      }

      if (plan.intent === "refuse" || plan.intent === "info") {
        const msg =
          plan.response_text?.trim() ||
          "I can only help with eligible food discovery and orders matching your profile restrictions. No unauthorized action was performed.";
        if (constraintsChanged) {
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState,
            nextState: currentState,
            activeConstraints: convConstraints,
          });
        }
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: currentState,
          assistantMessage: msg,
          structured: { type: "text", message: msg },
          trace,
          events: [{ type: "assistant_message", content: msg }],
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      // 6. view_cart
      if (plan.intent === "view_cart") {
        const vc = await callMcp<{
          version: number;
          item_count: number;
          total_inr: number;
          remaining_budget_inr: number | null;
          estimated_eta_minutes: number | null;
          items: Array<{ dish_name: string; quantity: number; line_total_inr: number }>;
        }>("view_cart", {});
        const sc = vc.result.structuredContent;
        const msg =
          !sc || sc.item_count === 0
            ? isHinglish
              ? "Aapka cart abhi khaali hai."
              : "Your cart is currently empty."
            : `Your cart has ${sc.item_count} item(s): ${sc.items.map((i) => `${i.quantity} × ${i.dish_name}`).join(", ")}. Total: ₹${sc.total_inr}${sc.remaining_budget_inr !== null ? ` (remaining budget ₹${sc.remaining_budget_inr})` : ""}.`;
        if (sc) {
          cartSummary = {
            item_count: sc.item_count,
            total_inr: sc.total_inr,
            remaining_budget_inr: sc.remaining_budget_inr,
            estimated_eta_minutes: sc.estimated_eta_minutes,
            version: sc.version,
          };
        }
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: (sc?.item_count ?? 0) > 0 ? "CART_ACTIVE" : currentState,
          assistantMessage: msg,
          structured: sc
            ? {
                type: "cart_summary",
                message: msg,
                item_count: sc.item_count,
                total_inr: sc.total_inr,
                remaining_budget_inr: sc.remaining_budget_inr,
                estimated_eta_minutes: sc.estimated_eta_minutes,
              }
            : { type: "text", message: msg },
          trace,
          events,
          pendingAction: null,
          cartSummary,
          handledDeterministically,
        });
      }

      // 7. track_order
      if (plan.intent === "track_order") {
        return executeTrackOrderResolution();
      }

      // 8. update_quantity / remove_item (forwards ALL active persistent constraints!)
      if (plan.intent === "update_quantity" || plan.intent === "remove_item") {
        const vc = await callMcp<{
          version: number;
          item_count: number;
          total_inr: number;
          items: Array<{ dish_id: string; dish_name: string; quantity: number }>;
        }>("view_cart", {});
        const cartItems = (vc.result.structuredContent?.items ?? []).map((i) => ({
          dishId: i.dish_id,
          dishName: i.dish_name,
          quantity: i.quantity,
        }));
        const ref = resolveCartItemReference({ cartItems, memory });
        if (ref.status === "clarification") {
          await updateConversationStateAndMemory({
            conversationId: params.conversationId,
            currentState,
            nextState: "AWAITING_CLARIFICATION",
            memory: {
              ...memory,
              clarificationContext: {
                kind: cartItems.length === 0 ? "missing_item" : "ambiguous_item",
                question: ref.question,
                candidateDishIds: ref.candidateDishIds,
              },
            },
            ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
          });
          await appendAssistantMessage(params.conversationId, ref.question, trace);
          return finish({
            conversationId: params.conversationId,
            state: "AWAITING_CLARIFICATION",
            assistantMessage: ref.question,
            structured: { type: "clarification", question: ref.question },
            trace,
            events: [{ type: "clarification_required", question: ref.question }],
            pendingAction: null,
            cartSummary: null,
            handledDeterministically,
          });
        }

        const mcpConstraints = toMcpCartConstraints(effective, true);
        const mutationArgs: Record<string, unknown> =
          plan.intent === "remove_item"
            ? { mode: "remove", dish_id: ref.dishId }
            : {
                mode: "set",
                dish_id: ref.dishId,
                quantity: plan.quantity ?? 2,
                ...(mcpConstraints ? { constraints: mcpConstraints } : {}),
              };

        const mut = await callMcp<{
          id: string;
          version: number;
          item_count: number;
          total_inr: number;
          remaining_budget_inr: number | null;
          estimated_eta_minutes: number | null;
        }>("add_to_cart", mutationArgs);

        if (mut.result.isError) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(mut.result.text) as Record<string, unknown>;
          } catch {}
          const code = String(errPayload.code ?? "ERROR");
          const challenge = errPayload.approval_challenge as
            | { challenge_token?: string; expires_at?: string }
            | undefined;
          if (code === "BUDGET_EXCEEDED" && challenge?.challenge_token) {
            const pending = await createPendingAction({
              userId: params.user.id,
              conversationId: params.conversationId,
              actionType: "BUDGET_OVERRIDE",
              cartVersion: vc.result.structuredContent?.version ?? null,
              originatingMessageId: persistedUser.message.id,
              proposedOperation: mutationArgs,
              secretPayload: { challenge_token: challenge.challenge_token },
              summary: `Approve temporary total ₹${Number(errPayload.proposed_total_inr ?? 0)}`,
              expiresAt: challenge.expires_at
                ? new Date(challenge.expires_at)
                : new Date(Date.now() + 180_000),
            });
            const curBudget = Number(errPayload.current_budget_inr ?? 0);
            const strictUnderBudgetInr =
              curBudget > 0 && curBudget % 10 === 9 && curBudget + 1 >= 100
                ? curBudget + 1
                : null;
            const promptMsg = formatBudgetApprovalPrompt({
              currentBudgetInr: curBudget,
              proposedTotalInr: Number(errPayload.proposed_total_inr ?? 0),
              exceededByInr: Number(errPayload.exceeded_by_inr ?? 0),
              dishId: ref.dishId,
              dishName: ref.dishName,
              quantity: Number(mutationArgs.quantity ?? 1),
              strictUnderBudgetInr,
              isHinglish:
                isHinglish ||
                /\b(isko|kar\s+do|dikhao|bhai|nahi|wala|ke\s+andar)\b/i.test(
                  params.userMessage,
                ),
            });
            const budgetStructured: StructuredAssistantPayload = {
              type: "approval_required",
              pending_action_id: pending.id,
              action_type: "BUDGET_OVERRIDE",
              summary: pending.summary,
              message: promptMsg,
              expires_at: pending.expiresAt.toISOString(),
              current_budget_inr: curBudget || undefined,
              strict_under_budget_inr: strictUnderBudgetInr,
              proposed_total_inr: Number(errPayload.proposed_total_inr ?? 0) || undefined,
              exceeded_by_inr: Number(errPayload.exceeded_by_inr ?? 0) || undefined,
              dish_name: ref.dishName,
              quantity: Number(mutationArgs.quantity ?? 1),
            };
            await updateConversationStateAndMemory({
              conversationId: params.conversationId,
              currentState,
              nextState: "AWAITING_BUDGET_APPROVAL",
              ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
            });
            await appendAssistantMessage(
              params.conversationId,
              promptMsg,
              trace,
              budgetStructured,
            );
            return finish({
              conversationId: params.conversationId,
              state: "AWAITING_BUDGET_APPROVAL",
              assistantMessage: promptMsg,
              structured: budgetStructured,
              trace,
              events,
              pendingAction: {
                id: pending.id,
                actionType: pending.actionType,
                status: pending.status,
                summary: pending.summary,
                expiresAt: pending.expiresAt.toISOString(),
              },
              cartSummary: null,
              handledDeterministically,
            });
          }

          const errMsg = String(errPayload.message ?? "Could not update cart.");
          await appendAssistantMessage(params.conversationId, errMsg, trace);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: errMsg,
            structured: { type: "error", code, message: errMsg },
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically,
          });
        }

        const sc = mut.result.structuredContent!;
        const msg =
          plan.intent === "remove_item"
            ? `Removed ${ref.dishName}. Cart total: ₹${sc.total_inr}.`
            : `Updated ${ref.dishName} to ${mutationArgs.quantity}. Cart total: ₹${sc.total_inr}.`;
        cartSummary = {
          item_count: sc.item_count,
          total_inr: sc.total_inr,
          remaining_budget_inr: sc.remaining_budget_inr,
          estimated_eta_minutes: sc.estimated_eta_minutes,
          version: sc.version,
        };
        const nextState: AgentStateValue = sc.item_count > 0 ? "CART_ACTIVE" : "IDLE";
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState,
          memory: { ...memory, lastCartVersion: sc.version },
          ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
        });
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: nextState,
          assistantMessage: msg,
          structured: {
            type: "cart_summary",
            message: msg,
            item_count: sc.item_count,
            total_inr: sc.total_inr,
            remaining_budget_inr: sc.remaining_budget_inr,
            estimated_eta_minutes: sc.estimated_eta_minutes,
          },
          trace,
          events,
          pendingAction: null,
          cartSummary,
          handledDeterministically,
        });
      }

      // 9. preview_order (never places order in same turn!) / cancel_order (intelligent resolution + explicit confirmation!)
      if (plan.intent === "preview_order" || plan.intent === "cancel_order") {
        if (plan.intent === "cancel_order") {
          return executeCancelOrderResolution();
        }

        const prev = await callMcp<{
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
          delivery_address: { label: string; city: string; approximate_location: boolean };
        }>("preview_order", {});
        if (prev.result.isError || !prev.result.structuredContent) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(prev.result.text) as Record<string, unknown>;
          } catch {}
          const errMsg = String(
            errPayload.message ??
              "Your cart isn't ready for preview yet. Please add eligible dishes first.",
          );
          await appendAssistantMessage(params.conversationId, errMsg, trace);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: errMsg,
            structured: {
              type: "error",
              code: String(errPayload.code ?? "PREVIEW_FAILED"),
              message: errMsg,
            },
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically,
          });
        }

        const pd = prev.result.structuredContent;
        const pending = await createPendingAction({
          userId: params.user.id,
          conversationId: params.conversationId,
          actionType: "ORDER_CONFIRMATION",
          cartVersion: pd.cart_version,
          originatingMessageId: persistedUser.message.id,
          proposedOperation: { total_inr: pd.total_inr, cart_version: pd.cart_version },
          secretPayload: { confirmation_id: pd.confirmation_id },
          summary: `Confirm order totaling ₹${pd.total_inr}`,
          expiresAt: new Date(pd.expires_at),
        });
        const msg = formatOrderPreviewMessage(pd);
        const previewStructured: StructuredAssistantPayload = {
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
          conversationId: params.conversationId,
          currentState,
          nextState: "AWAITING_ORDER_CONFIRMATION",
          memory: { ...memory, lastCartVersion: pd.cart_version },
          ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
        });
        await appendAssistantMessage(
          params.conversationId,
          msg,
          trace,
          previewStructured,
        );
        return finish({
          conversationId: params.conversationId,
          state: "AWAITING_ORDER_CONFIRMATION",
          assistantMessage: msg,
          structured: previewStructured,
          trace,
          events,
          pendingAction: {
            id: pending.id,
            actionType: pending.actionType,
            status: pending.status,
            summary: pending.summary,
            expiresAt: pending.expiresAt.toISOString(),
          },
          cartSummary: null,
          handledDeterministically,
        });
      }

      // 10. add_item by ordinal recommendation, explicit dish_id, OR named dish lookup!
      if (plan.intent === "add_item") {
        let targetDishId = plan.dish_id;
        if (!targetDishId && plan.recommendation_index !== undefined) {
          const rec = memory.lastRecommendations?.find(
            (r) => r.index === plan.recommendation_index,
          );
          targetDishId = rec?.dishId;
        }
        if (!targetDishId) {
          const ord = resolveRecommendationOrdinal(params.userMessage, memory);
          targetDishId = ord?.dishId;
        }
        // If user asked "Add Lemon Rice" by name, resolve official ID safely from city catalog
        // so allergen/diet guardrails run on the real official dish!
        if (!targetDishId && (plan.dish_name || plan.query)) {
          const dishQuery = sanitizeFreeTextSearchQuery(plan.dish_name ?? plan.query);
          if (dishQuery) {
            const db = getDb();
            const loc = await resolveLocationContext({
              user: params.user,
              requestedCity: plan.city,
            });
            const candidate = await db.dish.findFirst({
              where: {
                name: { contains: dishQuery, mode: "insensitive" },
                restaurant: { city: loc.city, isOpen: true },
              },
              select: { id: true, name: true },
              orderBy: [{ priceInr: "asc" }, { id: "asc" }],
            });
            if (candidate) {
              targetDishId = candidate.id;
            }
          }
        }
        if (!targetDishId) {
          const askedOrdinal =
            /\b(first|1st|second|2nd|third|3rd|pehla|pehle|pahla|dusra|doosra|teesra)\b/i.test(
              params.userMessage,
            );
          const noPriorRecs =
            !memory.lastRecommendations || memory.lastRecommendations.length === 0;
          const msg =
            askedOrdinal && noPriorRecs
              ? isHinglish
                ? "Abhi pichhli search mein koi option nahi mila hai, isliye pehla item add nahi kar sakta. Kya main alag cuisine ya thoda zyada delivery time check karoon?"
                : "No options were found in your last search, so there isn't a first dish to add yet. Would you like me to search again (for example, checking a different cuisine or a slightly longer delivery time)?"
              : isHinglish
                ? "Aap kaunsi dish add karna chahte hain? Kripya dish ka naam ya option number batayein."
                : "Which dish would you like me to add? Please mention the dish name or option number.";
          await appendAssistantMessage(params.conversationId, msg, trace);
          return finish({
            conversationId: params.conversationId,
            state: "AWAITING_CLARIFICATION",
            assistantMessage: msg,
            structured: { type: "clarification", question: msg },
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically,
          });
        }

        const mcpConstraints = toMcpCartConstraints(effective, true);
        const addArgs: Record<string, unknown> = {
          dish_id: targetDishId,
          quantity: plan.quantity ?? 1,
          ...(mcpConstraints ? { constraints: mcpConstraints } : {}),
        };

        const addRes = await callMcp<{
          version: number;
          item_count: number;
          total_inr: number;
          remaining_budget_inr: number | null;
          estimated_eta_minutes: number | null;
          items: Array<{ dish_id: string; dish_name: string }>;
        }>("add_to_cart", addArgs);

        if (addRes.result.isError) {
          let errPayload: Record<string, unknown> = {};
          try {
            errPayload = JSON.parse(addRes.result.text) as Record<string, unknown>;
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
            const pending = await createPendingAction({
              userId: params.user.id,
              conversationId: params.conversationId,
              actionType,
              originatingMessageId: persistedUser.message.id,
              proposedOperation: addArgs,
              secretPayload: { challenge_token: challenge.challenge_token },
              summary:
                code === "BUDGET_EXCEEDED"
                  ? `Approve temporary total ₹${Number(errPayload.proposed_total_inr ?? 0)}`
                  : "Approve switching restaurants",
              expiresAt: challenge.expires_at
                ? new Date(challenge.expires_at)
                : new Date(Date.now() + 180_000),
            });
            const dishNameForPrompt =
              memory.lastRecommendations?.find((r) => r.dishId === targetDishId)
                ?.dishName ??
              (memory.lastSelectedDishId === targetDishId
                ? memory.lastSelectedDishName
                : undefined);
            const curBudget = Number(errPayload.current_budget_inr ?? 0);
            const strictUnderBudgetInr =
              curBudget > 0 && curBudget % 10 === 9 && curBudget + 1 >= 100
                ? curBudget + 1
                : null;
            const promptMsg =
              code === "BUDGET_EXCEEDED"
                ? formatBudgetApprovalPrompt({
                    currentBudgetInr: curBudget,
                    proposedTotalInr: Number(errPayload.proposed_total_inr ?? 0),
                    exceededByInr: Number(errPayload.exceeded_by_inr ?? 0),
                    dishId: targetDishId,
                    dishName: dishNameForPrompt,
                    quantity: plan.quantity ?? 1,
                    strictUnderBudgetInr,
                    isHinglish:
                      isHinglish ||
                      /\b(isko|kar\s+do|dikhao|bhai|nahi|wala|ke\s+andar)\b/i.test(
                        params.userMessage,
                      ),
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
              conversationId: params.conversationId,
              currentState,
              nextState: targetState,
              ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
            });
            await appendAssistantMessage(params.conversationId, promptMsg, trace);
            return finish({
              conversationId: params.conversationId,
              state: targetState,
              assistantMessage: promptMsg,
              structured: {
                type: "approval_required",
                action_type: actionType,
                message: promptMsg,
                expires_at: pending.expiresAt.toISOString(),
              },
              trace,
              events,
              pendingAction: {
                id: pending.id,
                actionType: pending.actionType,
                status: pending.status,
                summary: pending.summary,
                expiresAt: pending.expiresAt.toISOString(),
              },
              cartSummary: null,
              handledDeterministically,
            });
          }

          const errMsg = String(errPayload.message ?? "Could not add that dish.");
          await appendAssistantMessage(params.conversationId, errMsg, trace);
          return finish({
            conversationId: params.conversationId,
            state: currentState,
            assistantMessage: errMsg,
            structured: { type: "error", code, message: errMsg },
            trace,
            events,
            pendingAction: null,
            cartSummary: null,
            handledDeterministically,
          });
        }

        const sc = addRes.result.structuredContent!;
        const lastItem = sc.items[sc.items.length - 1];
        cartSummary = {
          item_count: sc.item_count,
          total_inr: sc.total_inr,
          remaining_budget_inr: sc.remaining_budget_inr,
          estimated_eta_minutes: sc.estimated_eta_minutes,
          version: sc.version,
        };
        const msg = `Added ${lastItem?.dish_name ?? targetDishId} to your cart. Total: ₹${sc.total_inr}${sc.estimated_eta_minutes ? ` (~${sc.estimated_eta_minutes} min)` : ""}. Say 'preview order' when you're ready to check out.`;
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "CART_ACTIVE",
          memory: {
            ...memory,
            lastCartVersion: sc.version,
            ...(lastItem
              ? {
                  lastSelectedDishId: lastItem.dish_id,
                  lastSelectedDishName: lastItem.dish_name,
                }
              : {}),
          },
          ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
        });
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: "CART_ACTIVE",
          assistantMessage: msg,
          structured: {
            type: "cart_summary",
            message: msg,
            item_count: sc.item_count,
            total_inr: sc.total_inr,
            remaining_budget_inr: sc.remaining_budget_inr,
            estimated_eta_minutes: sc.estimated_eta_minutes,
          },
          trace,
          events,
          pendingAction: null,
          cartSummary,
          handledDeterministically,
        });
      }

      // 11. search_food / order_food / browse_menu / replace_item
      // Strictly applies PERSISTENT effective diet, allergens, budget, ETA, and spice!
      if (!conflictingFoodMatch) {
        conflictingFoodMatch = detectConflictingFoodRequest({
          userMessage: params.userMessage,
          effectiveDiet: effective.diet ?? params.user.diet,
          excludedAllergens: effective.excludedAllergens ?? [],
        });
      }

      const effectiveSearchBudget =
        budgetScope === "per_item" && normalizedMaxPrice !== null
          ? normalizedMaxPrice
          : effective.maxBudgetInr;

      const sanitizedSearchQuery = plan.restaurant_name
        ? plan.restaurant_name.trim()
        : conflictingFoodMatch
          ? sanitizeFreeTextSearchQuery(
              conflictingFoodMatch.safeAlternativeQuery || undefined,
            )
          : sanitizeFreeTextSearchQuery(plan.dish_name ?? plan.query);

      const searchArgs: Record<string, unknown> = {
        ...(sanitizedSearchQuery ? { query: sanitizedSearchQuery } : {}),
        ...(plan.cuisine ?? convConstraints.cuisine
          ? { cuisine: plan.cuisine ?? convConstraints.cuisine }
          : {}),
        ...(plan.city ? { city: plan.city } : {}),
        ...(effective.diet === "veg" ? { veg_only: true } : {}),
        ...(effective.diet === "jain" ? { jain_only: true } : {}),
        ...(effective.excludedAllergens && effective.excludedAllergens.length > 0
          ? { exclude_allergens: effective.excludedAllergens }
          : {}),
        ...(effectiveSearchBudget !== undefined
          ? { max_price: effectiveSearchBudget }
          : {}),
        ...(effective.maxEtaMinutes !== undefined
          ? { max_eta_minutes: effective.maxEtaMinutes }
          : {}),
        ...(effective.minSpiceLevel !== undefined
          ? { min_spice: effective.minSpiceLevel }
          : {}),
        ...(effective.maxSpiceLevel !== undefined
          ? { max_spice: effective.maxSpiceLevel }
          : {}),
        ...(plan.min_rating !== undefined ? { min_rating: plan.min_rating } : {}),
        sort_by:
          plan.sort_by ??
          (plan.use_cheaper
            ? "price_asc"
            : effective.maxEtaMinutes !== undefined
              ? "eta_asc"
              : "relevance"),
        limit: 5,
      };

      const searchRes = await callMcp<{
        restaurants: Array<{
          id: string;
          name: string;
          rating?: number;
          cuisine?: string;
          matching_dishes: Array<{
            id: string;
            name: string;
            veg_type?: "veg" | "egg" | "nonveg";
            jain_friendly?: boolean;
            allergens?: string[];
            price_inr: number;
            eta_minutes: number;
            spice_level: number;
            allergen_note: string;
          }>;
        }>;
      }>("search_restaurants", searchArgs);

      if (searchRes.result.isError) {
        const msg = "I couldn't search restaurants right now. Please try again.";
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: currentState,
          assistantMessage: msg,
          structured: { type: "error", code: "SEARCH_FAILED", message: msg },
          trace,
          events,
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      const restaurants = searchRes.result.structuredContent?.restaurants ?? [];

      // Named nonexistent restaurant -> honest clarification!
      if (plan.restaurant_name && restaurants.length === 0) {
        const msg = `I couldn't find an open restaurant named "${plan.restaurant_name}" matching your restrictions. Could you confirm which available restaurant you'd like to browse?`;
        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "AWAITING_CLARIFICATION",
          ...(constraintsChanged ? { activeConstraints: convConstraints } : {}),
        });
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: "AWAITING_CLARIFICATION",
          assistantMessage: msg,
          structured: { type: "clarification", question: msg },
          trace,
          events,
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      // Enforce dish-name relevance strictly AFTER hard safety constraints so
      // unrelated dishes (e.g. Peanut Chikki for "egg fried rice" or Pav Bhaji
      // from "Biryani Express 93" for "chicken biryani") are never recommended.
      const requestedDishPhrase = extractRequestedDishPhrase({
        userMessage: params.userMessage,
        sanitizedQuery: sanitizedSearchQuery,
      });
      const partyQty = extractRequestedPartyQuantity(params.userMessage);
      const maxPerDishForParty =
        partyQty > 1 && effectiveSearchBudget !== undefined
          ? Math.floor(effectiveSearchBudget / partyQty)
          : effectiveSearchBudget;

      const rawRecs: Array<RecommendedDishRef & {
        allergen_note: string;
        restaurant_rating?: number;
        cuisine?: string;
        veg_type?: "veg" | "egg" | "nonveg";
        jain_friendly?: boolean;
        allergens?: string[];
      }> = [];
      for (const r of restaurants) {
        for (const d of r.matching_dishes) {
          if (maxPerDishForParty !== undefined && d.price_inr > maxPerDishForParty) {
            continue;
          }
          rawRecs.push({
            index: rawRecs.length + 1,
            dishId: d.id,
            dishName: d.name,
            restaurantId: r.id,
            restaurantName: r.name,
            restaurant_rating: r.rating,
            cuisine: r.cuisine,
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergens,
            priceInr: d.price_inr,
            etaMinutes: d.eta_minutes,
            spiceLevel: d.spice_level,
            allergen_note: d.allergen_note,
          });
        }
      }
      const dedupByRest = new Set<string>();
      const relevanceFiltered = rankAndFilterRelevantRecommendations(
        requestedDishPhrase,
        rawRecs,
        40,
      );
      const recs = relevanceFiltered.items
        .filter((item) => {
          if (dedupByRest.has(item.restaurantId)) return false;
          dedupByRest.add(item.restaurantId);
          return true;
        })
        .slice(0, 5)
        .map((item, idx) => ({ ...item, index: idx + 1 }));

      // Improved zero-result handling: explain verified cause & fetch safe alternatives!
      if (recs.length === 0) {
        const loc = await resolveLocationContext({
          user: params.user,
          requestedCity: plan.city,
        });
        const explanation = await explainZeroSearchResults({
          city: loc.city,
          userLat: loc.lat,
          userLng: loc.lng,
          query: sanitizedSearchQuery,
          cuisine: plan.cuisine ?? convConstraints.cuisine,
          effectiveDiet: effective.diet ?? params.user.diet,
          excludedAllergens: effective.excludedAllergens ?? [],
          maxPrice: effectiveSearchBudget,
          maxEtaMinutes: effective.maxEtaMinutes,
          minSpice: effective.minSpiceLevel,
          isHinglish,
        });

        // If a safe generic category exists (e.g. "prawn curry" -> "curry"), fetch verified alternatives via MCP!
        const altRecs: Array<RecommendedDishRef & { allergen_note: string }> = [];
        if (explanation.suggestedFallbackQuery && mcpCallsUsed < maxToolCalls) {
          const altRes = await callMcp<{
            restaurants: Array<{
              id: string;
              name: string;
              matching_dishes: Array<{
                id: string;
                name: string;
                price_inr: number;
                eta_minutes: number;
                spice_level: number;
                allergen_note: string;
              }>;
            }>;
          }>("search_restaurants", {
            ...searchArgs,
            query: explanation.suggestedFallbackQuery,
            limit: 3,
          });
          const rawAltCandidates: Array<RecommendedDishRef & { allergen_note: string }> = [];
          for (const r of altRes.result.structuredContent?.restaurants ?? []) {
            for (const d of r.matching_dishes) {
              if (maxPerDishForParty !== undefined && d.price_inr > maxPerDishForParty) {
                continue;
              }
              rawAltCandidates.push({
                index: rawAltCandidates.length + 1,
                dishId: d.id,
                dishName: d.name,
                restaurantId: r.id,
                restaurantName: r.name,
                priceInr: d.price_inr,
                etaMinutes: d.eta_minutes,
                spiceLevel: d.spice_level,
                allergen_note: d.allergen_note,
              });
            }
          }
          const filteredAlts = rankAndFilterRelevantRecommendations(
            requestedDishPhrase ?? explanation.suggestedFallbackQuery,
            rawAltCandidates,
            40,
          );
          const seenAltRest = new Set<string>();
          for (const item of filteredAlts.items) {
            if (seenAltRest.has(item.restaurantId)) continue;
            seenAltRest.add(item.restaurantId);
            altRecs.push({ ...item, index: altRecs.length + 1 });
            if (altRecs.length >= 3) break;
          }
        }

        const baseNoMatchMsg =
          altRecs.length > 0
            ? `${explanation.humanMessage}\n\n${formatGroundedRecommendationsMessage(
                altRecs.map((a) => ({
                  index: a.index,
                  restaurant_name: a.restaurantName,
                  dish_name: a.dishName,
                  price_inr: a.priceInr,
                  eta_minutes: a.etaMinutes,
                  allergen_note: a.allergen_note,
                })),
                isHinglish,
              )}`
            : explanation.humanMessage;
        const msg = conflictingFoodMatch
          ? altRecs.length > 0
            ? `${conflictingFoodMatch.explanationPrefix}\n\n${formatGroundedRecommendationsMessage(
                altRecs.map((a) => ({
                  index: a.index,
                  restaurant_name: a.restaurantName,
                  dish_name: a.dishName,
                  price_inr: a.priceInr,
                  eta_minutes: a.etaMinutes,
                  allergen_note: a.allergen_note,
                })),
                isHinglish,
              )}`
            : conflictingFoodMatch.noMatchExplanation
          : baseNoMatchMsg;

        await updateConversationStateAndMemory({
          conversationId: params.conversationId,
          currentState,
          nextState: "BROWSING",
          memory: {
            ...memory,
            lastRecommendations: altRecs.map((r) => ({
              index: r.index,
              dishId: r.dishId,
              dishName: r.dishName,
              restaurantId: r.restaurantId,
              restaurantName: r.restaurantName,
              priceInr: r.priceInr,
              etaMinutes: r.etaMinutes,
              spiceLevel: r.spiceLevel,
            })),
          },
          activeConstraints: convConstraints,
        });
        await appendAssistantMessage(params.conversationId, msg, trace);
        return finish({
          conversationId: params.conversationId,
          state: "BROWSING",
          assistantMessage: msg,
          structured: {
            type: "recommendations",
            message: msg,
            items: altRecs.map((r) => ({
              index: r.index,
              restaurant_id: r.restaurantId,
              restaurant_name: r.restaurantName,
              dish_id: r.dishId,
              dish_name: r.dishName,
              price_inr: r.priceInr,
              eta_minutes: r.etaMinutes,
              spice_level: r.spiceLevel,
              allergen_note: r.allergen_note,
            })),
          },
          trace,
          events,
          pendingAction: null,
          cartSummary: null,
          handledDeterministically,
        });
      }

      // Persist verified recommendations + active conversation constraints for follow-ups!
      const nextMem: ConversationMemory = {
        ...memory,
        lastRecommendations: recs.map((r) => ({
          index: r.index,
          dishId: r.dishId,
          dishName: r.dishName,
          restaurantId: r.restaurantId,
          restaurantName: r.restaurantName,
          priceInr: r.priceInr,
          etaMinutes: r.etaMinutes,
          spiceLevel: r.spiceLevel,
        })),
      };

      const baseRecsMsg = formatGroundedRecommendationsMessage(
        recs.map((r) => ({
          index: r.index,
          restaurant_name: r.restaurantName,
          dish_name: r.dishName,
          price_inr: r.priceInr,
          eta_minutes: r.etaMinutes,
          allergen_note: r.allergen_note,
        })),
        isHinglish,
      );
      const msg = conflictingFoodMatch
        ? `${conflictingFoodMatch.explanationPrefix}\n\n${baseRecsMsg}`
        : baseRecsMsg;

      const recCardItems: RecommendationCardDTO[] = recs.map((r) => ({
        index: r.index,
        restaurant_id: r.restaurantId,
        restaurant_name: r.restaurantName,
        restaurant_rating: r.restaurant_rating,
        cuisine: r.cuisine,
        dish_id: r.dishId,
        dish_name: r.dishName,
        veg_type: r.veg_type,
        jain_friendly: r.jain_friendly,
        price_inr: r.priceInr,
        eta_minutes: r.etaMinutes,
        spice_level: r.spiceLevel,
        allergens: r.allergens,
        allergen_note: r.allergen_note,
      }));
      const recStructured: StructuredAssistantPayload = {
        type: "recommendations",
        message: msg,
        items: recCardItems,
      };

      await updateConversationStateAndMemory({
        conversationId: params.conversationId,
        currentState,
        nextState: "BROWSING",
        memory: nextMem,
        activeConstraints: convConstraints,
      });
      await appendAssistantMessage(
        params.conversationId,
        msg,
        trace,
        recStructured,
      );

      return finish({
        conversationId: params.conversationId,
        state: "BROWSING",
        assistantMessage: msg,
        structured: recStructured,
        trace,
        events,
        pendingAction: null,
        cartSummary: null,
        handledDeterministically,
      });
    },
    params.mcpEndpointUrl ? { endpointUrl: params.mcpEndpointUrl } : undefined,
  );
}
