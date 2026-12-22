import { z } from "zod";
import { dishVegTypeSchema } from "@/lib/mcp/schemas/common";

export const previewOrderInputSchema = z.object({}).strict();

export const orderAddressSnapshotSchema = z.object({
  id: z.union([z.string(), z.null()]),
  label: z.string(),
  street: z.string(),
  city: z.string(),
  lat: z.number(),
  lng: z.number(),
  version: z.union([z.number().int(), z.null()]),
  approximate_location: z.boolean(),
});

export const orderItemMcpSchema = z.object({
  dish_id: z.string(),
  dish_name: z.string(),
  unit_price_inr: z.number().int().positive(),
  quantity: z.number().int().positive(),
  line_total_inr: z.number().int().min(0),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  spice_level: z.number().int().min(0).max(5),
});

export const previewOrderOutputSchema = z.object({
  confirmation_id: z.string(),
  expires_at: z.string(),
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    distance_km: z.number(),
    travel_minutes: z.number().int().positive(),
    approximate_location: z.boolean(),
  }),
  items: z.array(orderItemMcpSchema),
  item_count: z.number().int().positive(),
  subtotal_inr: z.number().int().min(0),
  delivery_fee_inr: z.number().int().min(0),
  tax_inr: z.number().int().min(0),
  total_inr: z.number().int().min(0),
  estimated_eta_minutes: z.number().int().positive(),
  delivery_address: orderAddressSnapshotSchema,
  requires_high_value_confirmation: z.boolean(),
  requires_user_confirmation: z.literal(true),
  high_value_threshold_inr: z.number().int().positive(),
  cart_version: z.number().int().min(1),
});
