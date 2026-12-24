import { handleApiError } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { buildOrderTimeline } from "@/lib/commerce/order-lifecycle";
import { trackOrder } from "@/lib/commerce/order-service";
import { getDb } from "@/lib/db/client";
import { getAppEnv } from "@/lib/env";

const STREAM_MAX_MS = 55_000;
const TICK_INTERVAL_MS = 3_000;
const DB_REFRESH_EVERY_TICKS = 4;

/**
 * Authenticated Server-Sent Events stream for live simulated order tracking.
 * Strict ownership enforced via `trackOrder()`. Computes elapsed stages using
 * the pure timestamp-based simulator and closes cleanly on DELIVERED, CANCELLED,
 * abort, or serverless-safe 55-second window (client reconnects seamlessly).
 */
export const maxDuration = 60;

export async function GET(
  request: Request,
  context: { params: Promise<{ orderId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { orderId } = await context.params;
    const initial = await trackOrder(auth.user, orderId);

    const { ORDER_SIMULATION_SCALE } = getAppEnv();
    const placedAt = new Date(initial.placed_at);
    let persistedStatus = initial.status;
    let cancelledAt = initial.cancelled_at ? new Date(initial.cancelled_at) : null;
    let lastEmittedKey = `${initial.status}:${initial.progress_percent}`;

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        let closed = false;
        let ticks = 0;
        let timer: ReturnType<typeof setInterval> | null = null;
        const startedAt = Date.now();

        const safeClose = () => {
          if (closed) return;
          closed = true;
          if (timer !== null) {
            clearInterval(timer);
            timer = null;
          }
          try {
            controller.close();
          } catch {}
        };

        const sendEvent = (event: string, data: unknown) => {
          if (closed) return;
          try {
            controller.enqueue(
              encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
            );
          } catch {
            safeClose();
          }
        };

        request.signal.addEventListener("abort", safeClose, { once: true });

        // Send immediate authoritative initial state.
        sendEvent("status", initial);

        if (initial.status === "DELIVERED" || initial.status === "CANCELLED") {
          sendEvent("done", { status: initial.status });
          safeClose();
          return;
        }

        timer = setInterval(async () => {
          if (closed || request.signal.aborted) {
            safeClose();
            return;
          }
          if (Date.now() - startedAt >= STREAM_MAX_MS) {
            sendEvent("reconnect", { reason: "window_limit" });
            safeClose();
            return;
          }

          ticks += 1;
          try {
            // Re-read DB only periodically to observe cancellations without excessive polling.
            if (ticks % DB_REFRESH_EVERY_TICKS === 0) {
              const db = getDb();
              const row = await db.order.findFirst({
                where: { id: orderId, userId: auth.user.id },
                select: { status: true, cancelledAt: true, cancelReason: true },
              });
              if (!row) {
                safeClose();
                return;
              }
              persistedStatus = row.status;
              cancelledAt = row.cancelledAt;
            }

            const computed = buildOrderTimeline({
              placedAt,
              persistedStatus,
              cancelledAt,
              scale: ORDER_SIMULATION_SCALE,
            });
            const key = `${computed.status}:${computed.progressPercent}`;

            if (key !== lastEmittedKey) {
              lastEmittedKey = key;
              sendEvent("status", {
                ...initial,
                status: computed.status,
                progress_percent: computed.progressPercent,
                can_cancel: computed.canCancel,
                timeline: computed.timeline,
                cancelled_at: cancelledAt?.toISOString() ?? null,
              });
            }

            if (
              computed.status === "DELIVERED" ||
              computed.status === "CANCELLED"
            ) {
              sendEvent("done", { status: computed.status });
              safeClose();
            }
          } catch {
            sendEvent("reconnect", { reason: "transient_error" });
            safeClose();
          }
        }, TICK_INTERVAL_MS);
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
