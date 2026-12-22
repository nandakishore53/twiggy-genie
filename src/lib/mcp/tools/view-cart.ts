import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getCart } from "@/lib/commerce/cart-service";
import {
  READ_ONLY_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  viewCartInputSchema,
  viewCartOutputSchema,
} from "@/lib/mcp/schemas/view-cart";
import { buildSafeCartMcpPayload } from "@/lib/mcp/tools/cart-mapper";

export function registerViewCartTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "view_cart",
    {
      title: "View Cart",
      description:
        "Read the authenticated user's persistent cart and revalidate all items against current profile diet, allergens, restaurant availability, ETA, and budget rules. Takes an empty object ({}); ownership is strictly derived from the bearer token. Never mutates the cart, removes items silently, or exposes sensitive tokens/hashes. Monetary values are integer INR (zero fees/tax in v1); orders above ₹2000 require additional high-value confirmation at checkout.",
      inputSchema: viewCartInputSchema,
      outputSchema: viewCartOutputSchema,
      annotations: READ_ONLY_TOOL_ANNOTATIONS,
    },
    async () => {
      try {
        const { cart } = await getCart(ctx.user);
        return toMcpStructuredResult(buildSafeCartMcpPayload(cart));
      } catch (err) {
        return toMcpToolError(err);
      }
    },
  );
}
