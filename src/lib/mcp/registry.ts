import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpRequestContext } from "@/lib/mcp/context";
import { registerAddToCartTool } from "@/lib/mcp/tools/add-to-cart";
import { registerCancelOrderTool } from "@/lib/mcp/tools/cancel-order";
import { registerGetMenuTool } from "@/lib/mcp/tools/get-menu";
import { registerPlaceOrderTool } from "@/lib/mcp/tools/place-order";
import { registerPreviewOrderTool } from "@/lib/mcp/tools/preview-order";
import { registerSearchRestaurantsTool } from "@/lib/mcp/tools/search-restaurants";
import { registerTrackOrderTool } from "@/lib/mcp/tools/track-order";
import { registerViewCartTool } from "@/lib/mcp/tools/view-cart";

/**
 * Registers the exact 8 mandatory Twiggy competition MCP tools bound strictly
 * to one verified request-scoped user context.
 */
export function registerTwiggyMcpTools(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  registerSearchRestaurantsTool(server, ctx);
  registerGetMenuTool(server, ctx);
  registerAddToCartTool(server, ctx);
  registerViewCartTool(server, ctx);
  registerPreviewOrderTool(server, ctx);
  registerPlaceOrderTool(server, ctx);
  registerTrackOrderTool(server, ctx);
  registerCancelOrderTool(server, ctx);
}
