import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { cancelOrder } from "@/lib/commerce/order-cancellation";
import {
  DESTRUCTIVE_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  cancelOrderInputSchema,
  cancelOrderOutputSchema,
} from "@/lib/mcp/schemas/cancel-order";
import { cancelOrderSchema } from "@/lib/validation/order";

export function registerCancelOrderTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "cancel_order",
    {
      title: "Cancel Order",
      description:
        "Cancel an order owned by the authenticated user. Allowed only during PLACED and ACCEPTED stages; rejected during PREPARING, OUT_FOR_DELIVERY, or DELIVERED. Cancellation is irreversible (destructive) and returns simulated_refund_status='SIMULATED_FULL_REFUND' (no real financial refund). Does not restore purchased items into the cart. Returns ORDER_NOT_FOUND for unknown or cross-user order IDs.",
      inputSchema: cancelOrderInputSchema,
      outputSchema: cancelOrderOutputSchema,
      annotations: DESTRUCTIVE_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const parsed = cancelOrderSchema.parse(
          args.reason !== undefined ? { reason: args.reason } : {},
        );
        const cancelled = await cancelOrder(
          ctx.user,
          args.order_id.trim(),
          parsed.reason,
        );
        return toMcpStructuredResult({
          order_id: cancelled.order_id,
          order_number: cancelled.order_number,
          status: cancelled.status,
          cancelled_at: cancelled.cancelled_at,
          cancellation_reason: cancelled.cancel_reason,
          simulated_refund_status: cancelled.simulated_refund_status,
          simulation_note: cancelled.simulation_note,
        });
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
