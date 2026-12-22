import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { trackOrder } from "@/lib/commerce/order-service";
import {
  READ_ONLY_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  trackOrderInputSchema,
  trackOrderOutputSchema,
} from "@/lib/mcp/schemas/track-order";

export function registerTrackOrderTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "track_order",
    {
      title: "Track Order",
      description:
        "Retrieve live simulated lifecycle status and timeline for an order owned by the authenticated user. Progression is computed deterministically from elapsed time since placement (PLACED 0-30s, ACCEPTED 30-90s, PREPARING 90-180s, OUT_FOR_DELIVERY 180-300s, DELIVERED 300s+; CANCELLED overrides progression). Strictly read-only. Returns ORDER_NOT_FOUND for unknown or cross-user order IDs.",
      inputSchema: trackOrderInputSchema,
      outputSchema: trackOrderOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const tracking = await trackOrder(ctx.user, args.order_id.trim());
        return toMcpStructuredResult({
          order_id: tracking.order_id,
          order_number: tracking.order_number,
          status: tracking.status,
          restaurant: tracking.restaurant,
          placed_at: tracking.placed_at,
          cancelled_at: tracking.cancelled_at,
          cancel_reason: tracking.cancel_reason,
          estimated_eta_minutes: tracking.estimated_eta_minutes,
          progress_percent: tracking.progress_percent,
          can_cancel: tracking.can_cancel,
          timeline: tracking.timeline,
          simulation_note: tracking.simulation_note,
        });
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
