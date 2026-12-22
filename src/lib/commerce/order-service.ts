import { Prisma } from "@/generated/prisma/client";
import { AppError } from "@/lib/api/errors";
import type { AuthenticatedUser } from "@/lib/auth/types";
import { getAppEnv } from "@/lib/env";
import { getDb } from "@/lib/db/client";
import { INTERACTIVE_TX_OPTIONS } from "@/lib/db/tx";
import { hashOpaqueToken } from "@/lib/commerce/cart-approvals";
import { invalidateCartApprovalChallenges } from "@/lib/commerce/cart-approvals";
import {
  HIGH_VALUE_CHALLENGE_TTL_SECONDS,
  HIGH_VALUE_THRESHOLD_INR,
  generateOrderNumber,
} from "@/lib/commerce/order-calculator";
import {
  generateOpaqueConfirmationToken,
  invalidatePreviousOrderPreviews,
} from "@/lib/commerce/order-confirmation";
import {
  buildOrderTimeline,
  calculateOrderStatus,
  canCancelOrderStatus,
} from "@/lib/commerce/order-lifecycle";
import { validateOrderSnapshot } from "@/lib/commerce/order-preview";
import type {
  OrderAddressSnapshotDTO,
  OrderDTO,
  OrderItemDTO,
  OrderLifecycleStatus,
  OrderSummaryDTO,
  OrderTrackingDTO,
} from "@/lib/commerce/order-types";
import { paginateItems } from "@/lib/commerce/search-ranking";
import type { PlaceOrderInput } from "@/lib/validation/order";

const ORDER_WITH_ITEMS_INCLUDE = {
  items: {
    orderBy: [{ dishId: "asc" }],
  },
} satisfies Prisma.OrderInclude;

type HydratedOrder = Prisma.OrderGetPayload<{
  include: typeof ORDER_WITH_ITEMS_INCLUDE;
}>;

type HighValueChallengeResult = {
  __highValueChallengeNeeded: true;
  totalInr: number;
  challengeToken: string;
  expiresAt: string;
};

function isHighValueChallengeResult(
  value: unknown,
): value is HighValueChallengeResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "__highValueChallengeNeeded" in value &&
    (value as { __highValueChallengeNeeded: boolean })
      .__highValueChallengeNeeded === true
  );
}

function mapOrderToDTO(
  order: HydratedOrder,
  now: Date,
  scale: number,
): OrderDTO {
  const status = calculateOrderStatus({
    placedAt: order.placedAt,
    persistedStatus: order.status,
    now,
    scale,
  });

  const items: OrderItemDTO[] = order.items.map((item) => ({
    dish_id: item.dishId,
    dish_name: item.dishNameSnapshot,
    unit_price_inr: item.unitPriceInr,
    quantity: item.quantity,
    line_total_inr: item.lineTotalInr,
    veg_type: item.vegTypeSnapshot,
    jain_friendly: item.jainFriendlySnapshot,
    allergens: item.allergensSnapshot,
    spice_level: item.spiceLevelSnapshot,
  }));

  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return {
    order_id: order.id,
    order_number: order.orderNumber,
    status,
    restaurant: {
      id: order.restaurantId,
      name: order.restaurantNameSnapshot,
    },
    items,
    item_count: itemCount,
    subtotal_inr: order.subtotalInr,
    delivery_fee_inr: order.deliveryFeeInr,
    tax_inr: order.taxInr,
    total_inr: order.totalInr,
    estimated_eta_minutes: order.etaMinutes,
    delivery_address: order.addressSnapshot as unknown as OrderAddressSnapshotDTO,
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    cancel_reason: order.cancelReason ?? null,
    can_cancel: canCancelOrderStatus(status),
    simulated_refund_status:
      status === "CANCELLED" ? "SIMULATED_FULL_REFUND" : null,
  };
}

/**
 * Atomically consumes a verified preview confirmation (and second-stage
 * high-value challenge when total > INR 2000), creates immutable Order &
 * OrderItem snapshots, clears purchased cart items, resets temporary overrides,
 * and increments cart version.
 */
export async function placeOrder(
  user: AuthenticatedUser,
  input: PlaceOrderInput,
  options?: { now?: Date },
): Promise<OrderDTO> {
  const now = options?.now ?? new Date();
  const scale = getAppEnv().ORDER_SIMULATION_SCALE;
  const tokenHash = hashOpaqueToken(input.confirmation_id.trim());
  const db = getDb();

  const txResult = await db.$transaction(
    async (tx): Promise<HydratedOrder | HighValueChallengeResult> => {
      // 1. Locate confirmation strictly by SHA-256 hash.
      const conf = await tx.orderConfirmation.findUnique({
        where: { tokenHash },
      });

      if (!conf) {
        throw new AppError(
          "CONFIRMATION_INVALID",
          "Invalid or unknown order confirmation ID. Call preview_order first.",
          409,
        );
      }

      if (conf.userId !== user.id) {
        throw new AppError(
          "CONFIRMATION_INVALID",
          "Order confirmation ID does not belong to the authenticated user.",
          403,
        );
      }

      if (conf.consumedAt !== null || conf.stage === "CONSUMED") {
        throw new AppError(
          "CONFIRMATION_REUSED",
          "This confirmation ID has already been used to place an order.",
          409,
        );
      }

      if (conf.invalidatedAt !== null || conf.stage === "INVALIDATED") {
        throw new AppError(
          "CONFIRMATION_INVALIDATED",
          "This confirmation ID was invalidated by a cart, address, profile, or newer preview change.",
          409,
        );
      }

      if (conf.expiresAt <= now) {
        throw new AppError(
          "CONFIRMATION_EXPIRED",
          "This confirmation ID has expired. Please generate a fresh order preview.",
          409,
        );
      }

      // 2. Lock cart row to serialize concurrent placement/mutation/profile changes.
      if (!conf.cartId) {
        throw new AppError(
          "CART_CHANGED",
          "Associated cart no longer exists. Please generate a fresh order preview.",
          409,
        );
      }
      await tx.$queryRaw`SELECT "id" FROM "Cart" WHERE "id" = ${conf.cartId} FOR UPDATE`;

      // 3. Revalidate live cart, user profile, address, restaurant, prices, diet, allergens, ETA, budget.
      const validated = await validateOrderSnapshot(tx, user.id);

      if (
        validated.cart.id !== conf.cartId ||
        validated.cart.version !== conf.cartVersion
      ) {
        throw new AppError(
          "CART_CHANGED",
          "Your cart changed after the preview was generated. Please preview the order again.",
          409,
        );
      }

      if (
        validated.snapshotHash !== conf.cartSnapshotHash ||
        validated.totals.totalInr !== conf.totalInr
      ) {
        throw new AppError(
          "CONFIRMATION_MISMATCH",
          "Cart items, prices, address, or restrictions changed since preview. Please preview the order again.",
          409,
        );
      }

      // 4. Two-stage high-value confirmation strictly for total > INR 2000.
      const needsHighValue =
        conf.requiresHighValueConfirm ||
        validated.totals.requiresHighValueConfirmation;

      let hvHash: string | null = null;

      if (needsHighValue) {
        if (!input.high_value_confirmation_id) {
          // Only issue ONE usable second-stage challenge per preview (conditional update).
          const { rawToken, tokenHash: newHvHash } =
            generateOpaqueConfirmationToken();
          const hvExpiry = new Date(
            Math.min(
              now.getTime() + HIGH_VALUE_CHALLENGE_TTL_SECONDS * 1000,
              conf.expiresAt.getTime(),
            ),
          );

          const issued = await tx.orderConfirmation.updateMany({
            where: {
              id: conf.id,
              userId: user.id,
              consumedAt: null,
              invalidatedAt: null,
              expiresAt: { gt: now },
              highValueChallengeHash: null,
            },
            data: {
              stage: "HIGH_VALUE_CHALLENGE_ISSUED",
              highValueChallengeHash: newHvHash,
              highValueChallengeExpiresAt: hvExpiry,
            },
          });

          if (issued.count !== 1) {
            throw new AppError(
              "HIGH_VALUE_CONFIRMATION_REQUIRED",
              "A high-value confirmation challenge has already been issued for this preview. Supply the original high_value_confirmation_id or generate a fresh preview.",
              428,
              {
                total_inr: validated.totals.totalInr,
                threshold_inr: HIGH_VALUE_THRESHOLD_INR,
                already_issued: true,
              },
            );
          }

          // Return cleanly so the transaction commits the persisted challenge!
          return {
            __highValueChallengeNeeded: true,
            totalInr: validated.totals.totalInr,
            challengeToken: rawToken,
            expiresAt: hvExpiry.toISOString(),
          };
        }

        // Verify caller-supplied second-stage challenge.
        if (!conf.highValueChallengeHash) {
          throw new AppError(
            "HIGH_VALUE_CONFIRMATION_INVALID",
            "No high-value confirmation challenge was issued for this preview.",
            409,
          );
        }

        if (conf.highValueConfirmedAt !== null) {
          throw new AppError(
            "CONFIRMATION_REUSED",
            "This high-value confirmation challenge has already been used.",
            409,
          );
        }

        hvHash = hashOpaqueToken(input.high_value_confirmation_id.trim());
        if (hvHash !== conf.highValueChallengeHash) {
          throw new AppError(
            "HIGH_VALUE_CONFIRMATION_INVALID",
            "Invalid high_value_confirmation_id for this order preview.",
            409,
          );
        }

        if (
          !conf.highValueChallengeExpiresAt ||
          conf.highValueChallengeExpiresAt <= now ||
          conf.expiresAt <= now
        ) {
          throw new AppError(
            "HIGH_VALUE_CONFIRMATION_EXPIRED",
            "The high-value confirmation challenge has expired. Please preview the order again.",
            409,
          );
        }
      } else if (input.high_value_confirmation_id) {
        // Reject extraneous/wrong-purpose high-value tokens on normal orders.
        throw new AppError(
          "HIGH_VALUE_CONFIRMATION_INVALID",
          "This order does not require high-value confirmation.",
          400,
        );
      }

      // 5. Atomically consume confirmation (+ high-value challenge if applicable).
      const consumed = await tx.orderConfirmation.updateMany({
        where: {
          id: conf.id,
          userId: user.id,
          cartId: validated.cart.id,
          cartVersion: validated.cart.version,
          cartSnapshotHash: validated.snapshotHash,
          consumedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: now },
          ...(needsHighValue
            ? {
                highValueChallengeHash: hvHash!,
                highValueConfirmedAt: null,
                highValueChallengeExpiresAt: { gt: now },
              }
            : {}),
        },
        data: {
          stage: "CONSUMED",
          consumedAt: now,
          ...(needsHighValue ? { highValueConfirmedAt: now } : {}),
        },
      });

      if (consumed.count !== 1) {
        throw new AppError(
          "CONFIRMATION_REUSED",
          "Confirmation could not be consumed (already used, invalidated, or expired).",
          409,
        );
      }

      // 6. Atomically bump cart version, clear items, reset temporary order-specific constraints.
      const bumped = await tx.cart.updateMany({
        where: {
          id: validated.cart.id,
          version: validated.cart.version,
        },
        data: {
          version: { increment: 1 },
          restaurantId: null,
          activeConstraints: Prisma.DbNull,
        },
      });

      if (bumped.count !== 1) {
        throw new AppError(
          "CART_VERSION_CONFLICT",
          "Cart changed concurrently during order placement. No order was placed.",
          409,
        );
      }

      // 7. Create immutable Order + OrderItem snapshots (unique confirmationId prevents duplicates).
      const order = await tx.order.create({
        data: {
          orderNumber: generateOrderNumber(now),
          userId: user.id,
          restaurantId: validated.restaurant.id,
          restaurantNameSnapshot: validated.restaurant.name,
          confirmationId: conf.id,
          addressSnapshot: validated.address as unknown as Prisma.InputJsonValue,
          constraintsSnapshot: validated.constraints as Prisma.InputJsonValue,
          subtotalInr: validated.totals.subtotalInr,
          deliveryFeeInr: validated.totals.deliveryFeeInr,
          taxInr: validated.totals.taxInr,
          totalInr: validated.totals.totalInr,
          status: "PLACED",
          etaMinutes: validated.etaMinutes,
          placedAt: now,
          items: {
            create: validated.itemDtos.map((item) => ({
              dishId: item.dish_id,
              dishNameSnapshot: item.dish_name,
              unitPriceInr: item.unit_price_inr,
              quantity: item.quantity,
              lineTotalInr: item.line_total_inr,
              vegTypeSnapshot: item.veg_type,
              jainFriendlySnapshot: item.jain_friendly,
              allergensSnapshot: item.allergens,
              spiceLevelSnapshot: item.spice_level,
            })),
          },
        },
        include: ORDER_WITH_ITEMS_INCLUDE,
      });

      // 8. Clear purchased cart items and invalidate remaining approvals/previews.
      await tx.cartItem.deleteMany({ where: { cartId: validated.cart.id } });
      await invalidateCartApprovalChallenges(tx, user.id, validated.cart.id, now);
      await invalidatePreviousOrderPreviews(tx, user.id, validated.cart.id, now);

      return order;
    },
    INTERACTIVE_TX_OPTIONS,
  );

  if (isHighValueChallengeResult(txResult)) {
    throw new AppError(
      "HIGH_VALUE_CONFIRMATION_REQUIRED",
      `Orders above ₹${HIGH_VALUE_THRESHOLD_INR} require an additional explicit confirmation. Present total ₹${txResult.totalInr} to the user and re-submit place_order with both confirmation_id and high_value_confirmation_id after user approval.`,
      428,
      {
        total_inr: txResult.totalInr,
        threshold_inr: HIGH_VALUE_THRESHOLD_INR,
        high_value_confirmation_id: txResult.challengeToken,
        expires_at: txResult.expiresAt,
        requires_separate_user_approval: true,
      },
    );
  }

  return mapOrderToDTO(txResult, now, scale);
}

export async function getOrderById(
  user: AuthenticatedUser,
  orderId: string,
  options?: { now?: Date },
): Promise<OrderDTO> {
  const now = options?.now ?? new Date();
  const scale = getAppEnv().ORDER_SIMULATION_SCALE;
  const db = getDb();

  const order = await db.order.findFirst({
    where: { id: orderId, userId: user.id },
    include: ORDER_WITH_ITEMS_INCLUDE,
  });

  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order not found.", 404);
  }

  return mapOrderToDTO(order, now, scale);
}

export async function trackOrder(
  user: AuthenticatedUser,
  orderId: string,
  options?: { now?: Date },
): Promise<OrderTrackingDTO> {
  const now = options?.now ?? new Date();
  const scale = getAppEnv().ORDER_SIMULATION_SCALE;
  const db = getDb();

  const order = await db.order.findFirst({
    where: { id: orderId, userId: user.id },
    select: {
      id: true,
      orderNumber: true,
      restaurantId: true,
      restaurantNameSnapshot: true,
      status: true,
      placedAt: true,
      cancelledAt: true,
      cancelReason: true,
      etaMinutes: true,
    },
  });

  if (!order) {
    throw new AppError("ORDER_NOT_FOUND", "Order not found.", 404);
  }

  const timelineInfo = buildOrderTimeline({
    placedAt: order.placedAt,
    persistedStatus: order.status,
    cancelledAt: order.cancelledAt,
    now,
    scale,
  });

  return {
    order_id: order.id,
    order_number: order.orderNumber,
    status: timelineInfo.status,
    restaurant: {
      id: order.restaurantId,
      name: order.restaurantNameSnapshot,
    },
    placed_at: order.placedAt.toISOString(),
    cancelled_at: order.cancelledAt?.toISOString() ?? null,
    cancel_reason: order.cancelReason ?? null,
    estimated_eta_minutes: order.etaMinutes,
    progress_percent: timelineInfo.progressPercent,
    can_cancel: timelineInfo.canCancel,
    timeline: timelineInfo.timeline,
    simulation_note:
      "Order progress is simulated deterministically from elapsed time since placement (PLACED 0-30s, ACCEPTED 30-90s, PREPARING 90-180s, OUT_FOR_DELIVERY 180-300s, DELIVERED 300s+). Separate from checkout delivery ETA.",
  };
}

export async function getOrderHistory(
  user: AuthenticatedUser,
  params: { page: number; limit: number; status?: OrderLifecycleStatus },
  options?: { now?: Date },
) {
  const now = options?.now ?? new Date();
  const scale = getAppEnv().ORDER_SIMULATION_SCALE;
  const db = getDb();

  const rows = await db.order.findMany({
    where: { userId: user.id },
    select: {
      id: true,
      orderNumber: true,
      restaurantId: true,
      restaurantNameSnapshot: true,
      status: true,
      totalInr: true,
      etaMinutes: true,
      placedAt: true,
      cancelledAt: true,
      cancelReason: true,
      items: {
        select: { quantity: true },
      },
    },
    orderBy: [{ placedAt: "desc" }, { id: "desc" }],
  });

  // Compute authoritative simulated status BEFORE filtering & paginating.
  const summaries: OrderSummaryDTO[] = rows
    .map((order) => {
      const status = calculateOrderStatus({
        placedAt: order.placedAt,
        persistedStatus: order.status,
        now,
        scale,
      });
      return {
        order_id: order.id,
        order_number: order.orderNumber,
        status,
        restaurant: {
          id: order.restaurantId,
          name: order.restaurantNameSnapshot,
        },
        item_count: order.items.reduce((sum, i) => sum + i.quantity, 0),
        total_inr: order.totalInr,
        estimated_eta_minutes: order.etaMinutes,
        placed_at: order.placedAt.toISOString(),
        cancelled_at: order.cancelledAt?.toISOString() ?? null,
        cancel_reason: order.cancelReason ?? null,
        can_cancel: canCancelOrderStatus(status),
      };
    })
    .filter((summary) => !params.status || summary.status === params.status);

  const paged = paginateItems(summaries, params.page, params.limit);
  return {
    orders: paged.items,
    pagination: paged.pagination,
  };
}
