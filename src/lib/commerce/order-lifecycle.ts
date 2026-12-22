import { ORDER_STAGE_SECONDS } from "@/lib/config/constants";
import type {
  OrderLifecycleStatus,
  OrderTimelineStepDTO,
} from "@/lib/commerce/order-types";

const LINEAR_STAGES: ReadonlyArray<{
  status: Exclude<OrderLifecycleStatus, "CANCELLED">;
  startSec: number;
  progressPercent: number;
}> = [
  { status: "PLACED", startSec: 0, progressPercent: 10 },
  {
    status: "ACCEPTED",
    startSec: ORDER_STAGE_SECONDS.PLACED_MAX,
    progressPercent: 30,
  },
  {
    status: "PREPARING",
    startSec: ORDER_STAGE_SECONDS.ACCEPTED_MAX,
    progressPercent: 55,
  },
  {
    status: "OUT_FOR_DELIVERY",
    startSec: ORDER_STAGE_SECONDS.PREPARING_MAX,
    progressPercent: 80,
  },
  {
    status: "DELIVERED",
    startSec: ORDER_STAGE_SECONDS.OUT_FOR_DELIVERY_MAX,
    progressPercent: 100,
  },
];

export function canCancelOrderStatus(status: OrderLifecycleStatus): boolean {
  return status === "PLACED" || status === "ACCEPTED";
}

/**
 * Deterministic serverless timestamp-based order lifecycle simulator.
 * Works across server restarts and cold starts without background workers or cron.
 * CANCELLED permanently overrides all elapsed-time progression.
 */
export function calculateOrderStatus(params: {
  placedAt: Date;
  persistedStatus: OrderLifecycleStatus;
  now?: Date;
  scale?: number;
}): OrderLifecycleStatus {
  if (params.persistedStatus === "CANCELLED") {
    return "CANCELLED";
  }

  const scale = params.scale && params.scale > 0 ? params.scale : 1;
  const now = params.now ?? new Date();
  const elapsedSec = Math.max(
    0,
    (now.getTime() - params.placedAt.getTime()) / 1000,
  );

  if (elapsedSec < ORDER_STAGE_SECONDS.PLACED_MAX * scale) return "PLACED";
  if (elapsedSec < ORDER_STAGE_SECONDS.ACCEPTED_MAX * scale) return "ACCEPTED";
  if (elapsedSec < ORDER_STAGE_SECONDS.PREPARING_MAX * scale) return "PREPARING";
  if (elapsedSec < ORDER_STAGE_SECONDS.OUT_FOR_DELIVERY_MAX * scale) {
    return "OUT_FOR_DELIVERY";
  }
  return "DELIVERED";
}

export function buildOrderTimeline(params: {
  placedAt: Date;
  persistedStatus: OrderLifecycleStatus;
  cancelledAt: Date | null;
  now?: Date;
  scale?: number;
}): {
  status: OrderLifecycleStatus;
  progressPercent: number;
  canCancel: boolean;
  timeline: OrderTimelineStepDTO[];
} {
  const scale = params.scale && params.scale > 0 ? params.scale : 1;
  const now = params.now ?? new Date();
  const status = calculateOrderStatus({
    placedAt: params.placedAt,
    persistedStatus: params.persistedStatus,
    now,
    scale,
  });

  if (status === "CANCELLED") {
    const cancelRefTime = params.cancelledAt ?? now;
    const elapsedBeforeCancel = Math.max(
      0,
      (cancelRefTime.getTime() - params.placedAt.getTime()) / 1000,
    );
    const timeline: OrderTimelineStepDTO[] = LINEAR_STAGES.map((stage) => {
      const reachedBeforeCancel =
        stage.status === "PLACED" ||
        (stage.status === "ACCEPTED" &&
          elapsedBeforeCancel >= stage.startSec * scale);
      return {
        status: stage.status,
        completed: reachedBeforeCancel,
        current: false,
        completed_at: reachedBeforeCancel
          ? new Date(
              params.placedAt.getTime() + stage.startSec * scale * 1000,
            ).toISOString()
          : null,
      };
    });

    return {
      status: "CANCELLED",
      progressPercent: 0,
      canCancel: false,
      timeline,
    };
  }

  const currentIdx = LINEAR_STAGES.findIndex((s) => s.status === status);
  const progressPercent = LINEAR_STAGES[currentIdx]?.progressPercent ?? 10;

  const timeline: OrderTimelineStepDTO[] = LINEAR_STAGES.map((stage, idx) => {
    const completed = idx <= currentIdx;
    return {
      status: stage.status,
      completed,
      current: idx === currentIdx,
      completed_at: completed
        ? new Date(
            params.placedAt.getTime() + stage.startSec * scale * 1000,
          ).toISOString()
        : null,
    };
  });

  return {
    status,
    progressPercent,
    canCancel: canCancelOrderStatus(status),
    timeline,
  };
}
