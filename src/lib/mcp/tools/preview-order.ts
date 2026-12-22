import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { previewOrder } from "@/lib/commerce/order-preview";
import {
  STATE_CHANGING_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  previewOrderInputSchema,
  previewOrderOutputSchema,
} from "@/lib/mcp/schemas/preview-order";

export function registerPreviewOrderTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "preview_order",
    {
      title: "Preview Order",
      description:
        "Validate the authenticated user's cart against live restaurant availability, diet, allergens, budget, ETA, prices, and delivery address, then persist and return a single-use opaque confirmation_id (5-minute TTL). Takes an empty object ({}). Invalidates previous unused previews for the cart. Never places an order or clears the cart. Orders strictly above ₹2000 set requires_high_value_confirmation=true. Always present the preview and obtain explicit user approval before calling place_order.",
      inputSchema: previewOrderInputSchema,
      outputSchema: previewOrderOutputSchema,
      annotations: STATE_CHANGING_TOOL_ANNOTATIONS,
    },
    async () => {
      try {
        const preview = await previewOrder(ctx.user);
        return toMcpStructuredResult({
          confirmation_id: preview.confirmation_id,
          expires_at: preview.expires_at,
          restaurant: preview.restaurant,
          items: preview.items,
          item_count: preview.item_count,
          subtotal_inr: preview.subtotal_inr,
          delivery_fee_inr: preview.delivery_fee_inr,
          tax_inr: preview.tax_inr,
          total_inr: preview.total_inr,
          estimated_eta_minutes: preview.estimated_eta_minutes,
          delivery_address: preview.delivery_address,
          requires_high_value_confirmation:
            preview.requires_high_value_confirmation,
          requires_user_confirmation: preview.requires_user_confirmation,
          high_value_threshold_inr: preview.high_value_threshold_inr,
          cart_version: preview.cart_version,
        });
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
