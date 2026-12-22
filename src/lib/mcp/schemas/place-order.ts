import { z } from "zod";
import {
  orderAddressSnapshotSchema,
  orderItemMcpSchema,
} from "@/lib/mcp/schemas/preview-order";

export const orderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

/**
 * Strictly requires opaque `confirmation_id` from `preview_order` and optional
 * `high_value_confirmation_id` for orders strictly above ₹2000. Rejects boolean
 * shortcuts (`confirmed: true`, `high_value_confirmed: true`) and client totals.
 */
export const placeOrderMcpInputSchema = z
  .object({
    confirmation_id: z
      .string()
      .min(1)
      .max(256)
      .describe(
        "Single-use opaque confirmation_id returned by preview_order (5-minute TTL). Required.",
      ),
    high_value_confirmation_id: z
      .string()
      .min(1)
      .max(256)
      .optional()
      .describe(
        "Second-stage single-use token returned when total_inr > 2000 requires additional confirmation after separate user approval.",
      ),
  })
  .strict();

/**
 * Single portable object schema covering both:
 *   - Completed order (`order_created: true`, `code: "ORDER_PLACED"`)
 *   - High-value pending approval (`order_created: false`, `code: "HIGH_VALUE_CONFIRMATION_REQUIRED"`)
 */
export const placeOrderMcpOutputSchema = z.object({
  order_created: z.boolean(),
  code: z.enum(["ORDER_PLACED", "HIGH_VALUE_CONFIRMATION_REQUIRED"]),
  message: z.string().optional(),
  requires_additional_confirmation: z.boolean().optional(),
  high_value_confirmation_id: z.string().optional(),
  threshold_inr: z.number().int().positive().optional(),
  expires_at: z.string().optional(),
  order_id: z.string().optional(),
  order_number: z.string().optional(),
  status: orderStatusSchema.optional(),
  restaurant: z
    .object({
      id: z.string(),
      name: z.string(),
    })
    .optional(),
  items: z.array(orderItemMcpSchema).optional(),
  item_count: z.number().int().positive().optional(),
  subtotal_inr: z.number().int().min(0).optional(),
  delivery_fee_inr: z.number().int().min(0).optional(),
  tax_inr: z.number().int().min(0).optional(),
  total_inr: z.number().int().min(0),
  estimated_eta_minutes: z.number().int().positive().optional(),
  delivery_address: orderAddressSnapshotSchema.optional(),
  placed_at: z.string().optional(),
  can_cancel: z.boolean().optional(),
});
