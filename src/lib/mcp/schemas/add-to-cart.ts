import { z } from "zod";
import { MAX_QUANTITY_PER_DISH } from "@/lib/commerce/cart-calculator";
import { KNOWN_ALLERGENS, USER_DIETS } from "@/lib/config/constants";
import { cartOutputSchema } from "@/lib/mcp/schemas/cart-common";

const mcpCartConstraintsSchema = z
  .object({
    max_total_inr: z
      .number()
      .int()
      .positive()
      .max(1_000_000)
      .optional()
      .describe("Optional maximum total cart budget in integer INR."),
    max_eta_minutes: z
      .number()
      .int()
      .positive()
      .max(300)
      .optional()
      .describe("Optional maximum delivery ETA in minutes."),
    min_spice_level: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional minimum spice level (0 to 5)."),
    max_spice_level: z
      .number()
      .int()
      .min(0)
      .max(5)
      .optional()
      .describe("Optional maximum spice level (0 to 5)."),
    diet: z
      .enum(USER_DIETS)
      .optional()
      .describe("Optional stricter dietary restriction for this cart."),
    excluded_allergens: z
      .array(z.enum(KNOWN_ALLERGENS))
      .max(20)
      .optional()
      .describe("Optional additional allergens to exclude for this cart."),
  })
  .strict();

/**
 * Public MCP schema for `add_to_cart` — pure JSON-Schema-friendly Zod v4 object.
 * Complex cross-field checks run via shared `addToCartSchema.parse(...)` inside
 * the handler so emitted JSON Schema remains universally portable.
 */
export const addToCartMcpInputSchema = z
  .object({
    mode: z
      .enum(["increment", "set", "remove", "replace", "clear"])
      .optional()
      .describe(
        "Cart mutation mode (default 'increment'). Supports 'increment', 'set', 'remove', 'replace', 'clear'.",
      ),
    dish_id: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe(
        "Official dish ID (e.g. 'D2114'). Required for increment, set, remove, and replace modes.",
      ),
    replace_dish_id: z
      .string()
      .min(1)
      .max(40)
      .optional()
      .describe(
        "Existing official dish ID in the cart to replace atomically when mode='replace'.",
      ),
    quantity: z
      .number()
      .int()
      .min(0)
      .max(MAX_QUANTITY_PER_DISH)
      .optional()
      .describe(
        `Integer quantity (default 1 for increment; 0 allowed in set/remove modes; max ${MAX_QUANTITY_PER_DISH} per dish).`,
      ),
    expected_version: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe("Optional optimistic concurrency guard matching current cart version."),
    budget_approval_token: z
      .string()
      .min(16)
      .max(256)
      .optional()
      .describe(
        "Server-issued single-use token authorizing a temporary one-order budget increase after explicit user approval.",
      ),
    switch_approval_token: z
      .string()
      .min(16)
      .max(256)
      .optional()
      .describe(
        "Server-issued single-use token authorizing switching restaurants after explicit user approval.",
      ),
    constraints: mcpCartConstraintsSchema
      .optional()
      .describe(
        "Optional stricter conversational constraints to persist on the cart. Cannot weaken permanent profile restrictions.",
      ),
    reset_constraints: z
      .boolean()
      .optional()
      .describe("For mode='clear', reset temporary order constraints (default true)."),
  })
  .strict();

export const addToCartMcpOutputSchema = cartOutputSchema;
