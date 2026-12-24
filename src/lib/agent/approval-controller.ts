import type { AuthenticatedUser } from "@/lib/auth/types";
import { classifyConsentForAction } from "@/lib/agent/consent";
import type {
  AgentStreamEvent,
  AgentTurnResult,
  ConversationMemory,
  SafeToolTraceItem,
} from "@/lib/agent/conversation-types";
import {
  appendAssistantMessage,
  updateConversationStateAndMemory,
} from "@/lib/agent/conversation-service";
import type { GenieMcpClient } from "@/lib/agent/mcp-client";
import {
  atomicClaimPendingAction,
  createPendingAction,
  finalizePendingAction,
  revealPendingActionSecrets,
  type StoredPendingActionRecord,
} from "@/lib/agent/pending-actions";
import {
  formatHighValuePrompt,
  formatOrderPlacedMessage,
} from "@/lib/agent/response-mapper";
import {
  classifyCancelOrderConsent,
  formatOrderStatusHuman,
  isCancelOrderPendingAction,
  isDevanagariOrHinglishCancel,
} from "@/lib/agent/order-resolution";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import { invalidatePendingConfirmationsForUser } from "@/lib/auth/confirmations";
import { getDb } from "@/lib/db/client";
import { executeMcpToolWithTrace } from "@/lib/agent/tool-executor";

export interface PendingActionTurnResult extends AgentTurnResult {
  invalidatedBy?: "CONDITIONAL_OR_MODIFIED" | "SAFETY_RESTRICTION_CHANGE";
  structured?: StructuredAssistantPayload;
}

/**
 * Trusted server-side approval handler.
 * Advances pending approvals ONLY when a distinct, genuine, non-expired,
 * unconditional user message arrives and matches the current cart version.
 *
 * CRITICAL: Conditional consent ("yes, but change the quantity") or new safety
 * restrictions ("Actually I am allergic to peanuts") IMMEDIATELY invalidate
 * both the PendingAction AND the server-side OrderConfirmation/approval rows
 * in PostgreSQL so NO subsequent bare "yes" can authorize an obsolete preview.
 */
export async function handlePendingActionTurn(params: {
  user: AuthenticatedUser;
  conversationId: string;
  currentState: AgentTurnResult["state"];
  memory: ConversationMemory;
  userMessageId: string;
  userMessageText: string;
  pendingAction: StoredPendingActionRecord;
  mcpClient: GenieMcpClient;
  inputMode?: "text" | "voice_hands_free";
  persistAssistantMessage?: boolean;
}): Promise<PendingActionTurnResult> {
  const {
    user,
    conversationId,
    currentState,
    memory,
    userMessageId,
    userMessageText,
    pendingAction,
    mcpClient,
    inputMode = "text",
    persistAssistantMessage = true,
  } = params;

  const trace: SafeToolTraceItem[] = [];
  const events: AgentStreamEvent[] = [];
  const now = new Date();
  const maybePersist = async (msg: string) => {
    if (persistAssistantMessage) {
      await appendAssistantMessage(conversationId, msg, trace);
    }
  };

  // 1. Expiration check first.
  if (pendingAction.expiresAt <= now) {
    await finalizePendingAction({ id: pendingAction.id, status: "EXPIRED", now });
    const msg = isCancelOrderPendingAction(pendingAction)
      ? "That cancellation confirmation has expired, so your order was not cancelled. Ask again if you still want to cancel it."
      : "That pending confirmation has expired. No order or change was made. Please ask me to generate a fresh preview when you are ready.";
    const expState: AgentTurnResult["state"] = isCancelOrderPendingAction(pendingAction)
      ? currentState
      : "IDLE";
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState: expState,
    });
    await maybePersist(msg);
    events.push({ type: "assistant_message", content: msg });
    return {
      conversationId,
      state: expState,
      assistantMessage: msg,
      trace,
      events,
      pendingAction: null,
    };
  }

  // 1b. Dedicated fail-closed handler for pending order cancellations.
  // Runs BEFORE cart-version checks so editing the cart never breaks cancelling a placed order,
  // and can NEVER fall through to place_order or add_to_cart!
  if (isCancelOrderPendingAction(pendingAction)) {
    const op = pendingAction.proposedOperation as Record<string, unknown>;
    const orderIdMeta = String(op.order_id ?? "");
    const orderNumberMeta = String(op.order_number ?? "");
    const restNameMeta = String(op.restaurant_name ?? "the restaurant");
    const totalInrMeta = typeof op.total_inr === "number" ? op.total_inr : 0;
    const itemSummaryMeta = typeof op.item_summary === "string" ? op.item_summary : undefined;
    const lang = isDevanagariOrHinglishCancel(userMessageText);

    const cancelDecision = classifyCancelOrderConsent(userMessageText, inputMode);

    if (cancelDecision === "DECLINE") {
      await finalizePendingAction({ id: pendingAction.id, status: "DECLINED", now });
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: "ORDER_PLACED",
      });
      const keepMsg =
        lang === "hi"
          ? `ठीक है, आपका ${restNameMeta} से ₹${totalInrMeta} का ऑर्डर सुरक्षित रखा गया है। इसे रद्द नहीं किया गया।`
          : lang === "hinglish"
            ? `Theek hai, aapka ${restNameMeta} se ₹${totalInrMeta} ka order nahi cancel kiya gaya.`
            : `Okay, I kept your order from ${restNameMeta} for ₹${totalInrMeta}. Nothing was cancelled.`;
      const structured: StructuredAssistantPayload = {
        type: "text",
        message: keepMsg,
      };
      if (persistAssistantMessage) {
        await appendAssistantMessage(conversationId, keepMsg, trace, structured);
      }
      events.push({ type: "assistant_message", content: keepMsg });
      return {
        conversationId,
        state: "ORDER_PLACED",
        assistantMessage: keepMsg,
        structured,
        trace,
        events,
        pendingAction: null,
      };
    }

    if (
      cancelDecision === "CONDITIONAL_OR_MODIFIED" ||
      cancelDecision === "SAFETY_RESTRICTION_CHANGE"
    ) {
      await finalizePendingAction({ id: pendingAction.id, status: "INVALIDATED", now });
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: "ORDER_PLACED",
      });
      const msg =
        "I paused that cancellation because you added another condition. Your order has not been cancelled — please ask again clearly if you still want to cancel it.";
      const structured: StructuredAssistantPayload = { type: "text", message: msg };
      if (persistAssistantMessage) {
        await appendAssistantMessage(conversationId, msg, trace, structured);
      }
      events.push({ type: "assistant_message", content: msg });
      return {
        conversationId,
        state: "ORDER_PLACED",
        assistantMessage: msg,
        structured,
        trace,
        events,
        pendingAction: null,
        invalidatedBy: cancelDecision,
      };
    }

    if (cancelDecision !== "APPROVE") {
      const clarification =
        inputMode === "voice_hands_free"
          ? lang === "hi"
            ? "इस ऑर्डर को रद्द करने के लिए स्पष्ट बोलें: 'हाँ, मेरा ऑर्डर कैंसिल कर दो' — या ऑर्डर रखने के लिए 'मेरा ऑर्डर रखो' बोलें।"
            : "To cancel this order in hands-free voice mode, please say clearly: 'Confirm cancellation' or 'Yes, cancel my order' — or say 'Keep my order'."
          : "Please reply 'Confirm cancellation' to cancel this order, or 'Keep my order' to keep it.";
      const structured: StructuredAssistantPayload = {
        type: "approval_required",
        pending_action_id: pendingAction.id,
        action_type: "CANCEL_ORDER",
        summary: pendingAction.summary,
        message: clarification,
        expires_at: pendingAction.expiresAt.toISOString(),
        order_number: orderNumberMeta || undefined,
        restaurant_name: restNameMeta,
        total_inr: totalInrMeta || undefined,
        item_summary: itemSummaryMeta,
      };
      if (persistAssistantMessage) {
        await appendAssistantMessage(conversationId, clarification, trace, structured);
      }
      events.push({ type: "clarification_required", question: clarification });
      events.push({ type: "assistant_message", content: clarification });
      return {
        conversationId,
        state: currentState,
        assistantMessage: clarification,
        structured,
        trace,
        events,
        pendingAction: {
          id: pendingAction.id,
          actionType: pendingAction.actionType,
          status: pendingAction.status,
          summary: pendingAction.summary,
          expiresAt: pendingAction.expiresAt.toISOString(),
        },
      };
    }

    // Atomic single-use claim prevents duplicate/concurrent cancellation calls.
    const claimedCancel = await atomicClaimPendingAction({
      id: pendingAction.id,
      userId: user.id,
      conversationId,
      approvalMessageId: userMessageId,
      now,
    });
    if (!claimedCancel) {
      const msg =
        "That cancellation confirmation has already been used or expired. No duplicate cancellation was sent.";
      const structured: StructuredAssistantPayload = { type: "text", message: msg };
      if (persistAssistantMessage) {
        await appendAssistantMessage(conversationId, msg, trace, structured);
      }
      events.push({ type: "error", code: "APPROVAL_NOT_CLAIMABLE", message: msg });
      return {
        conversationId,
        state: currentState,
        assistantMessage: msg,
        structured,
        trace,
        events,
        pendingAction: null,
      };
    }

    const cancelSecrets = revealPendingActionSecrets(pendingAction);
    const targetOrderId = cancelSecrets.cancel_order_id || orderIdMeta;

    const cancelExec = await executeMcpToolWithTrace<{
      order_id: string;
      order_number: string;
      status: "CANCELLED";
      simulated_refund_status?: string;
    }>(mcpClient, "cancel_order", {
      order_id: targetOrderId,
      reason: "Cancelled by user via Genie conversation",
    });
    trace.push(cancelExec.trace);
    events.push(...cancelExec.events);

    if (
      cancelExec.result.isError ||
      cancelExec.result.structuredContent?.status !== "CANCELLED"
    ) {
      await finalizePendingAction({ id: pendingAction.id, status: "FAILED", now });
      // Fetch authoritative current order status via track_order so we tell the honest truth.
      const trCheck = await executeMcpToolWithTrace<{
        order_id: string;
        order_number: string;
        status: string;
        progress_percent: number;
        estimated_eta_minutes: number;
        can_cancel: boolean;
      }>(mcpClient, "track_order", { order_id: targetOrderId });
      trace.push(trCheck.trace);
      events.push(...trCheck.events);

      const live = trCheck.result.structuredContent;
      const errMsg = live
        ? live.status === "CANCELLED"
          ? `Your order from ${restNameMeta} for ₹${totalInrMeta} was already cancelled.`
          : `Your order from ${restNameMeta} for ₹${totalInrMeta} is now ${formatOrderStatusHuman(live.status, lang)}, so it can no longer be cancelled.`
        : "I couldn't confirm cancellation of that order right now. Please check your order status before retrying.";
      const nextSt: AgentTurnResult["state"] =
        live?.status === "CANCELLED" ? "ORDER_CANCELLED" : "ORDER_PLACED";
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: nextSt,
      });
      const structured: StructuredAssistantPayload = live
        ? {
            type: "order_tracking",
            order_id: live.order_id,
            order_number: live.order_number,
            restaurant_name: restNameMeta,
            total_inr: totalInrMeta || undefined,
            status: live.status,
            progress_percent: live.progress_percent,
            can_cancel: live.can_cancel,
            estimated_eta_minutes: live.estimated_eta_minutes,
            message: errMsg,
          }
        : { type: "error", code: "CANCELLATION_NOT_ALLOWED", message: errMsg };
      if (persistAssistantMessage) {
        await appendAssistantMessage(conversationId, errMsg, trace, structured);
      }
      events.push({ type: "assistant_message", content: errMsg });
      return {
        conversationId,
        state: nextSt,
        assistantMessage: errMsg,
        structured,
        trace,
        events,
        pendingAction: null,
      };
    }

    const cancelled = cancelExec.result.structuredContent;
    await finalizePendingAction({ id: pendingAction.id, status: "CONSUMED", now });
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState: "ORDER_CANCELLED",
      memory: {
        ...memory,
        activeOrderId: cancelled.order_id,
        activeOrderNumber: cancelled.order_number,
        orderSelectionCandidates: undefined,
        orderSelectionPurpose: undefined,
      },
    });
    const successMsg =
      lang === "hi"
        ? `आपका ${restNameMeta} से ₹${totalInrMeta} का ऑर्डर (${cancelled.order_number}) रद्द कर दिया गया है। एक सिम्युलेटेड पूरा रिफंड शुरू कर दिया गया है।`
        : lang === "hinglish"
          ? `Aapka ${restNameMeta} se ₹${totalInrMeta} ka order (${cancelled.order_number}) cancel ho gaya hai. Simulated full refund initiate ho gaya hai.`
          : `Your order ${cancelled.order_number} from ${restNameMeta} for ₹${totalInrMeta} has been cancelled. A simulated full refund has been initiated.`;
    const structured: StructuredAssistantPayload = {
      type: "order_tracking",
      order_id: cancelled.order_id,
      order_number: cancelled.order_number,
      restaurant_name: restNameMeta,
      total_inr: totalInrMeta || undefined,
      status: "CANCELLED",
      progress_percent: 0,
      can_cancel: false,
      message: successMsg,
    };
    if (persistAssistantMessage) {
      await appendAssistantMessage(conversationId, successMsg, trace, structured);
    }
    events.push({
      type: "order_status_updated",
      order_id: cancelled.order_id,
      status: "CANCELLED",
    });
    events.push({ type: "assistant_message", content: successMsg });
    return {
      conversationId,
      state: "ORDER_CANCELLED",
      assistantMessage: successMsg,
      structured,
      trace,
      events,
      pendingAction: null,
    };
  }

  // 2. Cart-version staleness check (across multiple conversations sharing one cart).
  if (pendingAction.cartVersion !== null) {
    const viewRes = await executeMcpToolWithTrace<{
      version: number;
      item_count: number;
    }>(mcpClient, "view_cart", {});
    trace.push(viewRes.trace);
    events.push(...viewRes.events);

    const liveVersion = viewRes.result.structuredContent?.version;
    if (
      viewRes.result.isError ||
      (liveVersion !== undefined && liveVersion !== pendingAction.cartVersion)
    ) {
      await finalizePendingAction({
        id: pendingAction.id,
        status: "INVALIDATED",
        now,
      });
      const nextState =
        (viewRes.result.structuredContent?.item_count ?? 0) > 0
          ? "CART_ACTIVE"
          : "IDLE";
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState,
        memory: { ...memory, lastCartVersion: liveVersion },
      });
      const msg =
        "Your cart changed since that approval was requested, so the previous confirmation was invalidated. No change was placed. Please request a fresh preview.";
      await maybePersist(msg);
      events.push({ type: "assistant_message", content: msg });
      return {
        conversationId,
        state: nextState,
        assistantMessage: msg,
        trace,
        events,
        pendingAction: null,
      };
    }
  }

  // 3. Context-scoped deterministic consent classification.
  const decision = classifyConsentForAction(
    userMessageText,
    pendingAction.actionType,
    { inputMode },
  );

  if (decision === "DECLINE") {
    const db = getDb();
    await db.$transaction(async (tx) => {
      await tx.pendingAction.updateMany({
        where: {
          id: pendingAction.id,
          userId: user.id,
          conversationId,
          status: "PENDING",
        },
        data: { status: "DECLINED", invalidatedAt: now },
      });
      // Always revoke associated server-side OrderConfirmation rows when declining
      // a checkout preview or high-value confirmation so the confirmation ID cannot
      // be reused and a later standalone "yes" cannot place the declined order.
      if (
        pendingAction.actionType === "ORDER_CONFIRMATION" ||
        pendingAction.actionType === "HIGH_VALUE_CONFIRMATION"
      ) {
        await invalidatePendingConfirmationsForUser(tx, user.id, now);
      }
    });

    const nextState =
      (pendingAction.cartVersion ?? 0) >= 1 ? "CART_ACTIVE" : "IDLE";
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState,
    });
    const msg =
      pendingAction.actionType === "ORDER_CONFIRMATION" ||
      pendingAction.actionType === "HIGH_VALUE_CONFIRMATION"
        ? "Got it — I cancelled that order preview. No order was placed, and your existing cart is still saved."
        : "Understood — I did not proceed with that change. Your existing cart has been preserved.";
    await maybePersist(msg);
    events.push({ type: "assistant_message", content: msg });
    return {
      conversationId,
      state: nextState,
      assistantMessage: msg,
      trace,
      events,
      pendingAction: null,
    };
  }

  if (
    decision === "CONDITIONAL_OR_MODIFIED" ||
    decision === "SAFETY_RESTRICTION_CHANGE"
  ) {
    // IMMEDIATELY invalidate the pending action AND all unconsumed server-side
    // OrderConfirmation / CartApprovalChallenge rows so no subsequent bare "yes"
    // can authorize the obsolete preview.
    const db = getDb();
    await db.$transaction(async (tx) => {
      await tx.pendingAction.updateMany({
        where: {
          id: pendingAction.id,
          userId: user.id,
          conversationId,
          status: "PENDING",
        },
        data: { status: "INVALIDATED", invalidatedAt: now },
      });
      await invalidatePendingConfirmationsForUser(tx, user.id, now);
    });

    const isQuantityAsk =
      decision === "CONDITIONAL_OR_MODIFIED" &&
      /\bchange\s+(?:the\s+)?quantity\b/i.test(userMessageText) &&
      !/\bmake\s+it\s+(?:\d+|one|two|three|four|five|six)\b/i.test(userMessageText);

    const nextState = isQuantityAsk
      ? "AWAITING_CLARIFICATION"
      : (pendingAction.cartVersion ?? 0) >= 1
        ? "CART_ACTIVE"
        : "IDLE";

    const msg =
      decision === "SAFETY_RESTRICTION_CHANGE"
        ? "I cancelled the previous preview immediately because you shared a new safety restriction. Let me recheck your cart against it."
        : isQuantityAsk
          ? "I cancelled the previous order preview so nothing will be placed yet. How many portions would you like?"
          : "I cancelled the previous order preview because you requested a change. Let me handle your update — a fresh preview and new confirmation will be required before ordering.";

    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState,
      ...(isQuantityAsk
        ? {
            memory: {
              ...memory,
              clarificationContext: {
                kind: "other",
                question: msg,
              },
            },
          }
        : {}),
    });
    await maybePersist(msg);
    events.push({ type: "clarification_required", question: msg });
    events.push({ type: "assistant_message", content: msg });
    return {
      conversationId,
      state: nextState,
      assistantMessage: msg,
      trace,
      events,
      pendingAction: null,
      invalidatedBy: decision,
    };
  }

  if (decision !== "APPROVE") {
    const clarification =
      inputMode === "voice_hands_free"
        ? pendingAction.actionType === "HIGH_VALUE_CONFIRMATION"
          ? "For security in hands-free voice mode, please say clearly: 'Yes, I confirm the high value order' — or say 'no' to cancel."
          : pendingAction.actionType === "ORDER_CONFIRMATION"
            ? "To place your order in hands-free voice mode, please say clearly: 'Confirm my order' or 'Yes, place my order' — or say 'no' to cancel."
            : pendingAction.actionType === "BUDGET_OVERRIDE"
              ? "To update your budget for this order in hands-free voice mode, please say: 'Increase my budget for this order' — or say 'no' to keep your current cart."
              : "To switch restaurants in hands-free voice mode, please say: 'Yes, switch restaurant' — or say 'no' to keep your current cart."
        : "Please reply clearly with 'yes' to proceed or 'no' to cancel this pending action.";
    await maybePersist(clarification);
    events.push({ type: "clarification_required", question: clarification });
    events.push({ type: "assistant_message", content: clarification });
    return {
      conversationId,
      state: currentState,
      assistantMessage: clarification,
      trace,
      events,
      pendingAction: {
        id: pendingAction.id,
        actionType: pendingAction.actionType,
        status: pendingAction.status,
        summary: pendingAction.summary,
        expiresAt: pendingAction.expiresAt.toISOString(),
      },
    };
  }

  // 4. Atomic claim prevents concurrent double-approval and originating-turn replay.
  const claimed = await atomicClaimPendingAction({
    id: pendingAction.id,
    userId: user.id,
    conversationId,
    approvalMessageId: userMessageId,
    now,
  });

  if (!claimed) {
    const msg =
      "That approval could not be applied (it may have already been used, expired, or matched the previous turn). No action was executed.";
    await maybePersist(msg);
    events.push({ type: "error", code: "APPROVAL_NOT_CLAIMABLE", message: msg });
    return {
      conversationId,
      state: currentState,
      assistantMessage: msg,
      trace,
      events,
      pendingAction: null,
    };
  }

  // 5. Decrypt secret strictly in server memory bound to `(userId, conversationId, actionType)`.
  const secrets = revealPendingActionSecrets(pendingAction);

  // 6. Execute exact approved MCP tool call (NO open DB transaction!).
  if (pendingAction.actionType === "ORDER_CONFIRMATION") {
    if (isCancelOrderPendingAction(pendingAction)) {
      throw new Error("Safety invariant violated: CANCEL_ORDER routed to place_order branch.");
    }
    const exec = await executeMcpToolWithTrace<{
      order_created: boolean;
      code: "ORDER_PLACED" | "HIGH_VALUE_CONFIRMATION_REQUIRED";
      order_id?: string;
      order_number?: string;
      status?: string;
      restaurant?: { id: string; name: string };
      total_inr: number;
      threshold_inr?: number;
      estimated_eta_minutes?: number;
      high_value_confirmation_id?: string;
      expires_at?: string;
      message?: string;
    }>(mcpClient, "place_order", {
      confirmation_id: secrets.confirmation_id,
    });
    trace.push(exec.trace);
    events.push(...exec.events);

    if (exec.result.isError) {
      await finalizePendingAction({ id: pendingAction.id, status: "FAILED", now });
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: "CART_ACTIVE",
      });
      const errMsg = "I couldn't place your order. Your cart has been preserved. Please request a fresh preview.";
      await maybePersist(errMsg);
      events.push({ type: "error", code: "ORDER_FAILED", message: errMsg });
      return {
        conversationId,
        state: "CART_ACTIVE",
        assistantMessage: errMsg,
        trace,
        events,
        pendingAction: null,
      };
    }

    const sc = exec.result.structuredContent!;
    if (
      !sc.order_created &&
      sc.code === "HIGH_VALUE_CONFIRMATION_REQUIRED" &&
      sc.high_value_confirmation_id
    ) {
      await finalizePendingAction({
        id: pendingAction.id,
        status: "CONSUMED",
        now,
      });

      const hvExpiresAt = sc.expires_at
        ? new Date(sc.expires_at)
        : pendingAction.expiresAt;
      const hvPending = await createPendingAction({
        userId: user.id,
        conversationId,
        actionType: "HIGH_VALUE_CONFIRMATION",
        cartId: pendingAction.cartId,
        cartVersion: pendingAction.cartVersion,
        // Binds stage 2 to the user message that triggered stage 1 so replaying it fails!
        originatingMessageId: userMessageId,
        proposedOperation: {
          total_inr: sc.total_inr,
          threshold_inr: sc.threshold_inr ?? 2000,
        },
        secretPayload: {
          confirmation_id: secrets.confirmation_id,
          high_value_confirmation_id: sc.high_value_confirmation_id,
        },
        summary: `Confirm high-value order of ₹${sc.total_inr}`,
        expiresAt: hvExpiresAt,
      });

      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: "AWAITING_HIGH_VALUE_CONFIRMATION",
      });

      const hvMsg = formatHighValuePrompt({
        totalInr: sc.total_inr,
        thresholdInr: sc.threshold_inr ?? 2000,
      });
      await maybePersist(hvMsg);
      events.push({
        type: "approval_required",
        action_type: "HIGH_VALUE_CONFIRMATION",
        summary: hvPending.summary,
        expires_at: hvPending.expiresAt.toISOString(),
      });
      events.push({ type: "assistant_message", content: hvMsg });
      return {
        conversationId,
        state: "AWAITING_HIGH_VALUE_CONFIRMATION",
        assistantMessage: hvMsg,
        trace,
        events,
        pendingAction: {
          id: hvPending.id,
          actionType: hvPending.actionType,
          status: hvPending.status,
          summary: hvPending.summary,
          expiresAt: hvPending.expiresAt.toISOString(),
        },
      };
    }

    // Normal order placed!
    await finalizePendingAction({
      id: pendingAction.id,
      status: "CONSUMED",
      now,
    });
    const placedMsg = formatOrderPlacedMessage({
      order_number: sc.order_number ?? "",
      restaurant: sc.restaurant ?? { name: "restaurant" },
      total_inr: sc.total_inr,
      estimated_eta_minutes: sc.estimated_eta_minutes ?? 0,
      status: sc.status ?? "PLACED",
    });
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState: "ORDER_PLACED",
      memory: {
        ...memory,
        activeOrderId: sc.order_id,
        activeOrderNumber: sc.order_number,
        lastCartVersion: (pendingAction.cartVersion ?? 0) + 1,
      },
    });
    await maybePersist(placedMsg);
    events.push({
      type: "order_placed",
      order_id: sc.order_id ?? "",
      order_number: sc.order_number ?? "",
      total_inr: sc.total_inr,
      status: sc.status ?? "PLACED",
    });
    events.push({ type: "assistant_message", content: placedMsg });
    return {
      conversationId,
      state: "ORDER_PLACED",
      assistantMessage: placedMsg,
      trace,
      events,
      pendingAction: null,
    };
  }

  if (pendingAction.actionType === "HIGH_VALUE_CONFIRMATION") {
    const exec = await executeMcpToolWithTrace<{
      order_created: boolean;
      order_id?: string;
      order_number?: string;
      status?: string;
      restaurant?: { id: string; name: string };
      total_inr: number;
      estimated_eta_minutes?: number;
    }>(mcpClient, "place_order", {
      confirmation_id: secrets.confirmation_id,
      high_value_confirmation_id: secrets.high_value_confirmation_id,
    });
    trace.push(exec.trace);
    events.push(...exec.events);

    if (exec.result.isError || !exec.result.structuredContent?.order_created) {
      await finalizePendingAction({ id: pendingAction.id, status: "FAILED", now });
      await updateConversationStateAndMemory({
        conversationId,
        currentState,
        nextState: "CART_ACTIVE",
      });
      const errMsg =
        "The high-value order could not be placed. Your cart has been preserved.";
      await maybePersist(errMsg);
      events.push({ type: "error", code: "ORDER_FAILED", message: errMsg });
      return {
        conversationId,
        state: "CART_ACTIVE",
        assistantMessage: errMsg,
        trace,
        events,
        pendingAction: null,
      };
    }

    const sc = exec.result.structuredContent;
    await finalizePendingAction({
      id: pendingAction.id,
      status: "CONSUMED",
      now,
    });
    const placedMsg = formatOrderPlacedMessage({
      order_number: sc.order_number ?? "",
      restaurant: sc.restaurant ?? { name: "restaurant" },
      total_inr: sc.total_inr,
      estimated_eta_minutes: sc.estimated_eta_minutes ?? 0,
      status: sc.status ?? "PLACED",
    });
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState: "ORDER_PLACED",
      memory: {
        ...memory,
        activeOrderId: sc.order_id,
        activeOrderNumber: sc.order_number,
        lastCartVersion: (pendingAction.cartVersion ?? 0) + 1,
      },
    });
    await maybePersist(placedMsg);
    events.push({
      type: "order_placed",
      order_id: sc.order_id ?? "",
      order_number: sc.order_number ?? "",
      total_inr: sc.total_inr,
      status: sc.status ?? "PLACED",
    });
    events.push({ type: "assistant_message", content: placedMsg });
    return {
      conversationId,
      state: "ORDER_PLACED",
      assistantMessage: placedMsg,
      trace,
      events,
      pendingAction: null,
    };
  }

  // BUDGET_OVERRIDE or RESTAURANT_SWITCH
  const op = pendingAction.proposedOperation as Record<string, unknown>;
  const tokenField =
    pendingAction.actionType === "BUDGET_OVERRIDE"
      ? { budget_approval_token: secrets.challenge_token }
      : { switch_approval_token: secrets.challenge_token };

  const exec = await executeMcpToolWithTrace<{
    version: number;
    item_count: number;
    total_inr: number;
  }>(mcpClient, "add_to_cart", {
    ...op,
    ...tokenField,
  });
  trace.push(exec.trace);
  events.push(...exec.events);

  if (exec.result.isError) {
    await finalizePendingAction({ id: pendingAction.id, status: "FAILED", now });
    await updateConversationStateAndMemory({
      conversationId,
      currentState,
      nextState: "CART_ACTIVE",
    });
    const errMsg =
      "I couldn't apply that approved cart change. Your previous cart has been preserved.";
    await maybePersist(errMsg);
    events.push({ type: "error", code: "CART_UPDATE_FAILED", message: errMsg });
    return {
      conversationId,
      state: "CART_ACTIVE",
      assistantMessage: errMsg,
      trace,
      events,
      pendingAction: null,
    };
  }

  await finalizePendingAction({
    id: pendingAction.id,
    status: "CONSUMED",
    now,
  });
  const sc = exec.result.structuredContent!;
  const msg =
    pendingAction.actionType === "BUDGET_OVERRIDE"
      ? `Approved for this order only — your cart is now ₹${sc.total_inr} (${sc.item_count} item${sc.item_count === 1 ? "" : "s"}). Your permanent profile budget was not changed.`
      : `Switched restaurants. Your cart now has ${sc.item_count} item${sc.item_count === 1 ? "" : "s"} totaling ₹${sc.total_inr}.`;

  await updateConversationStateAndMemory({
    conversationId,
    currentState,
    nextState: "CART_ACTIVE",
    memory: { ...memory, lastCartVersion: sc.version },
  });
  await maybePersist(msg);
  events.push({
    type: "cart_updated",
    item_count: sc.item_count,
    total_inr: sc.total_inr,
    version: sc.version,
  });
  events.push({ type: "assistant_message", content: msg });

  return {
    conversationId,
    state: "CART_ACTIVE",
    assistantMessage: msg,
    trace,
    events,
    pendingAction: null,
  };
}
