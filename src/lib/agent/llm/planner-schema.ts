import { z } from "zod";
import { KNOWN_ALLERGENS, SUPPORTED_CITIES, USER_DIETS } from "@/lib/config/constants";
import { SORT_OPTIONS } from "@/lib/validation/search";

export const GENIE_INTENT_TYPES = [
  "search_food",
  "order_food",
  "browse_menu",
  "add_item",
  "update_quantity",
  "remove_item",
  "replace_item",
  "view_cart",
  "preview_order",
  "track_order",
  "cancel_order",
  "clarify",
  "info",
  "refuse",
] as const;

export const geminiBudgetSchema = z.object({
  amount: z.number().int().positive().max(1_000_000),
  operator: z.enum(["lt", "lte"]),
});

/**
 * Structured semantic plan returned by Gemini (via Vercel AI SDK `generateObject` / `generateText`).
 * Contains NO raw approval tokens, confirmation IDs, prices overrides, or ownership fields.
 * The deterministic GenieController validates and executes allowed MCP tools.
 */
export const geminiSemanticPlanSchema = z.object({
  intent: z.enum(GENIE_INTENT_TYPES),
  query: z.string().max(120).optional(),
  restaurant_name: z.string().max(100).optional(),
  restaurant_id: z.string().max(32).optional(),
  cuisine: z.string().max(80).optional(),
  dish_name: z.string().max(120).optional(),
  dish_id: z.string().max(32).optional(),
  city: z.enum(SUPPORTED_CITIES).optional(),
  quantity: z.number().int().min(1).max(50).optional(),
  diet: z.enum(USER_DIETS).optional(),
  exclude_allergens: z.array(z.enum(KNOWN_ALLERGENS)).max(10).optional(),
  budget: geminiBudgetSchema.optional(),
  budget_scope: z.enum(["total", "per_item", "per_person", "ambiguous"]).optional(),
  max_eta_minutes: z.number().int().positive().max(300).optional(),
  min_spice: z.number().int().min(0).max(5).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  min_rating: z.number().min(0).max(5).optional(),
  sort_by: z.enum(SORT_OPTIONS).optional(),
  recommendation_index: z.number().int().min(1).max(10).optional(),
  use_cheaper: z.boolean().optional(),
  use_less_spicy: z.boolean().optional(),
  use_last_cart_item: z.boolean().optional(),
  wants_preview_after_add: z.boolean().optional(),
  clarification_question: z.string().max(300).optional(),
  response_text: z.string().max(600).optional(),
  is_hinglish: z.boolean().optional(),
});

export type GeminiSemanticPlan = z.infer<typeof geminiSemanticPlanSchema>;
