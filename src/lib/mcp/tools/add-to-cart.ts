import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AppError } from "@/lib/api/errors";
import { mutateCart } from "@/lib/commerce/cart-service";
import {
  STATE_CHANGING_TOOL_ANNOTATIONS,
  type McpRequestContext,
} from "@/lib/mcp/context";
import { toMcpToolError } from "@/lib/mcp/errors";
import { toMcpStructuredResult } from "@/lib/mcp/result";
import {
  addToCartMcpInputSchema,
  addToCartMcpOutputSchema,
} from "@/lib/mcp/schemas/add-to-cart";
import { buildSafeCartMcpPayload } from "@/lib/mcp/tools/cart-mapper";
import { addToCartSchema } from "@/lib/validation/cart";

export function registerAddToCartTool(
  server: McpServer,
  ctx: McpRequestContext,
): void {
  server.registerTool(
    "add_to_cart",
    {
      title: "Add or Update Cart",
      description:
        "Mutate the authenticated user's single-restaurant cart using official dish IDs. Default mode is 'increment' ({ dish_id, quantity }). Also supports mode='set', 'remove', 'replace' (with replace_dish_id), and 'clear'. Enforces restaurant open status, city match, profile diet, allergen exclusions, spice/ETA limits, integer INR budget ceiling, max 50 per dish, and cart version checks. On BUDGET_EXCEEDED or MIXED_RESTAURANT_CART, returns a server-issued approval challenge; re-submit with budget_approval_token or switch_approval_token only after explicit user approval. Never trusts client prices or weakens permanent profile restrictions.",
      inputSchema: addToCartMcpInputSchema,
      outputSchema: addToCartMcpOutputSchema,
      annotations: STATE_CHANGING_TOOL_ANNOTATIONS,
    },
    async (args) => {
      try {
        const parsed = addToCartSchema.parse(args);
        const { cart } = await mutateCart(ctx.user, parsed);
        return toMcpStructuredResult(buildSafeCartMcpPayload(cart));
      } catch (err) {
        if (
          err instanceof AppError &&
          (err.code === "BUDGET_EXCEEDED" ||
            err.code === "MIXED_RESTAURANT_CART")
        ) {
          const details = err.details ?? {};
          const challenge = details.approval_challenge as
            | { expires_at?: string }
            | undefined;
          const enriched = new AppError(err.code, err.message, err.status, {
            ...details,
            requires_user_approval: true,
            ...(challenge?.expires_at
              ? { approval_expires_at: challenge.expires_at }
              : {}),
          });
          return toMcpToolError(enriched);
        }
        return toMcpToolError(err);
      }
    },
  );
}
