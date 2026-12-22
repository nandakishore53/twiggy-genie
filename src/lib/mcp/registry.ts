import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { McpRequestContext } from "@/lib/mcp/context";
import { registerGetMenuTool } from "@/lib/mcp/tools/get-menu";
import { registerSearchRestaurantsTool } from "@/lib/mcp/tools/search-restaurants";
import { registerViewCartTool } from "@/lib/mcp/tools/view-cart";

/**
 * Registers Phase 3A read-only Twiggy tools bound strictly to one verified
 * request-scoped user context. Remaining 5 mutation/order tools will be added
 * in Phase 3B (no fake stubs registered here).
 */
export function registerTwiggyMcpTools(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  registerSearchRestaurantsTool(server, ctx);
  registerGetMenuTool(server, ctx);
  registerViewCartTool(server, ctx);
}
