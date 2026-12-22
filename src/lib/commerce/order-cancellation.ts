import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { getAppEnv } from "@/lib/env";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS } from "@/lib/db/tx";
import {
  calculateOrderStatus,
  canCancelOrderStatus,
} from "@/lib/commerce/order-lifecycle";
import type { CancelOrderDTO } from "@/lib/commerce/order-types";

/**
 * Cancels an order strictly within the documented policy window (PLACED or ACCEPTED).
 * Uses a conditional database update inside a transaction to prevent double-cancel races.
 * Never restores purchased items into the active cart or claims real payment refunds.
 */
export async function cancelOrder(
  user: AuthenticatedUser,
  orderId: string,
  reason?: string,
  options?: { now?: Date },
): Promise<CancelOrderDTO> {
  const now = options?.now ?? new Date();
  const scale = getAppEnv().ORDER_SIMULATION_SCALE;
  const db = getDb();

  return db.$transaction(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: orderId, userId: user.id },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        placedAt: true,
        cancelledAt: true,
        cancelReason: true,
      },
    });

    if (!order) {
      // Return 404 without revealing whether another user owns this order ID.
      throw new AppError("ORDER_NOT_FOUND", "Order not found.", 404);
    }

    const currentStatus = calculateOrderStatus({
      placedAt: order.placedAt,
      persistedStatus: order.status,
      now,
      scale,
    });

    if (currentStatus === "CANCELLED") {
      throw new AppError(
        "ORDER_ALREADY_CANCELLED",
        "This order has already been cancelled.",
        409,
        {
          order_id: order.id,
          cancelled_at: order.cancelledAt?.toISOString() ?? null,
        },
      );
    }

    if (!canCancelOrderStatus(currentStatus)) {
      throw new AppError(
        "CANCELLATION_NOT_ALLOWED",
        `Orders in status '${currentStatus}' can no longer be cancelled. Cancellation is allowed only during PLACED and ACCEPTED.`,
        422,
        { order_id: order.id, status: currentStatus },
      );
    }

    const updated = await tx.order.updateMany({
      where: {
        id: order.id,
        userId: user.id,
        status: { not: "CANCELLED" },
        cancelledAt: null,
      },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        cancelReason: reason ?? null,
      },
    });

    if (updated.count !== 1) {
      throw new AppError(
        "ORDER_ALREADY_CANCELLED",
        "This order was already cancelled concurrently.",
        409,
      );
    }

    return {
      order_id: order.id,
      order_number: order.orderNumber,
      status: "CANCELLED",
      cancelled_at: now.toISOString(),
      cancel_reason: reason ?? null,
      simulated_refund_status: "SIMULATED_FULL_REFUND",
      simulation_note:
        "Twiggy Genie simulates food ordering only. No real payment was charged or refunded.",
    };
  }, INTERACTIVE_TX_OPTIONS);
}
