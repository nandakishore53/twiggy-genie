import { getDb } from "@/lib/db/client";

export interface TurnReconciliationSnapshot {
  outcome_status: "verified_persisted" | "order_detected" | "unknown";
  message_persisted: boolean;
  /**
   * Populated ONLY when an order can be attributed directly to THIS exact
   * conversation + `clientMessageId` turn (never by `userId + timestamp` alone).
   */
  attributed_order?: {
    order_id: string;
    order_number?: string;
    status?: string;
    total_inr?: number;
  } | null;
  cart_item_count?: number | null;
  note: string;
}

/**
 * Best-effort read-only PostgreSQL reconciliation after a mutating turn or UI
 * action times out.
 *
 * Isolation guarantee (Phase 6B):
 * - NEVER attributes a specific order using only `userId` and a timestamp window,
 *   because a simultaneous order in another conversation owned by the same user
 *   would be falsely reported as the timed-out turn's outcome.
 * - Reports `order_detected` ONLY when an assistant message persisted directly
 *   for THIS conversation + turn explicitly carries a structured
 *   `order_confirmation` payload.
 * - Otherwise returns `outcome_status: "unknown"` with `attributed_order: null`
 *   and instructs the user to check Orders and cart before retrying.
 */
export async function reconcileTurnOutcome(params: {
  userId: string;
  conversationId: string;
  clientMessageId?: string;
  startedAt: Date;
}): Promise<TurnReconciliationSnapshot> {
  const db = getDb();

  try {
    const queryPromise = Promise.all([
      params.clientMessageId
        ? db.message.findFirst({
            where: {
              conversationId: params.conversationId,
              clientMessageId: params.clientMessageId,
            },
            select: { id: true, createdAt: true },
          })
        : Promise.resolve(null),
      db.cart.findFirst({
        where: { userId: params.userId },
        select: {
          items: { select: { quantity: true } },
        },
      }),
    ]);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const [userMsg, cart] = await Promise.race([
      queryPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("RECONCILE_TIMEOUT")), 3_000);
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    const cartCount = cart
      ? cart.items.reduce((sum, item) => sum + item.quantity, 0)
      : 0;

    // Look ONLY inside THIS exact conversation, strictly after the matching user message.
    if (userMsg) {
      const assistantFollowup = await db.message.findFirst({
        where: {
          conversationId: params.conversationId,
          role: "ASSISTANT",
          createdAt: { gte: userMsg.createdAt },
        },
        orderBy: { createdAt: "asc" },
        select: { toolCalls: true },
      });
      const structured = (
        assistantFollowup?.toolCalls as {
          structured?: {
            type?: string;
            order_id?: string;
            order_number?: string;
            status?: string;
            total_inr?: number;
          };
        } | null
      )?.structured;

      if (structured?.type === "order_confirmation" && structured.order_id) {
        // Verify ownership & current DB status of this exact attributed order_id.
        const exactOrder = await db.order.findFirst({
          where: { id: structured.order_id, userId: params.userId },
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalInr: true,
          },
        });
        if (exactOrder) {
          return {
            outcome_status: "order_detected",
            message_persisted: true,
            attributed_order: {
              order_id: exactOrder.id,
              order_number: exactOrder.orderNumber,
              status: exactOrder.status,
              total_inr: exactOrder.totalInr,
            },
            cart_item_count: cartCount,
            note: `Order ${exactOrder.orderNumber} (₹${exactOrder.totalInr}) was confirmed for this turn with status ${exactOrder.status}.`,
          };
        }
      }

      return {
        outcome_status: "unknown",
        message_persisted: true,
        attributed_order: null,
        cart_item_count: cartCount,
        note: "This request timed out before its final outcome could be confirmed. Please check your Orders page and cart before trying again — we will not retry automatically.",
      };
    }

    return {
      outcome_status: "unknown",
      message_persisted: false,
      attributed_order: null,
      cart_item_count: cartCount,
      note: "This request timed out before its final outcome could be confirmed. Please check your Orders page and cart before trying again — we will not retry automatically.",
    };
  } catch {
    return {
      outcome_status: "unknown",
      message_persisted: false,
      attributed_order: null,
      cart_item_count: null,
      note: "Could not verify final status right now. Please check your Orders page and cart before retrying.",
    };
  }
}
