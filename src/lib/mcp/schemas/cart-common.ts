import { z } from "zod";
import { dishVegTypeSchema, userDietSchema } from "@/lib/mcp/schemas/common";

export const cartRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  rating: z.number().min(0).max(5),
  is_open: z.boolean(),
  open_hours: z.string(),
  price_band: z.number().int(),
  distance_km: z.number(),
  travel_minutes: z.number().int().positive(),
  approximate_location: z.boolean(),
});

export const cartItemSchema = z.object({
  dish_id: z.string(),
  dish_name: z.string(),
  restaurant_id: z.string(),
  quantity: z.number().int().positive(),
  unit_price_inr: z.number().int().positive(),
  line_total_inr: z.number().int().min(0),
  veg_type: dishVegTypeSchema,
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  spice_level: z.number().int().min(0).max(5),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
  eligible: z.boolean(),
  allergen_note: z.string(),
  eligibility_reasons: z.array(z.string()),
});

export const activeConstraintsSchema = z.object({
  maxTotalInr: z.number().int().positive().optional(),
  maxEtaMinutes: z.number().int().positive().optional(),
  minSpiceLevel: z.number().int().min(0).max(5).optional(),
  maxSpiceLevel: z.number().int().min(0).max(5).optional(),
  diet: userDietSchema.optional(),
  excludedAllergens: z.array(z.string()).optional(),
  budgetOverrideApprovedTotalInr: z.number().int().positive().optional(),
  budgetOverrideCartVersion: z.number().int().positive().optional(),
});

const violationDetailValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.null(),
  z.array(z.string()),
]);

export const cartViolationSchema = z.object({
  code: z.string(),
  message: z.string(),
  dish_id: z.string().optional(),
  details: z.record(z.string(), violationDetailValueSchema).optional(),
});

export const cartWarningSchema = z.object({
  code: z.string(),
  message: z.string(),
});

export const cartPayloadSchema = z.object({
  id: z.string(),
  version: z.number().int().min(1),
  restaurant: z.union([cartRestaurantSchema, z.null()]),
  items: z.array(cartItemSchema),
  item_count: z.number().int().min(0),
  subtotal_inr: z.number().int().min(0),
  delivery_fee_inr: z.number().int().min(0),
  tax_inr: z.number().int().min(0),
  total_inr: z.number().int().min(0),
  estimated_eta_minutes: z.union([z.number().int().positive(), z.null()]),
  budget_inr: z.union([z.number().int().positive(), z.null()]),
  remaining_budget_inr: z.union([z.number().int(), z.null()]),
  requires_high_value_confirmation: z.boolean(),
  checkout_eligible: z.boolean(),
  active_constraints: activeConstraintsSchema,
  violations: z.array(cartViolationSchema),
  warnings: z.array(cartWarningSchema),
});

export const cartOutputSchema = z.object({
  cart: cartPayloadSchema,
  version: z.number().int().min(1),
  restaurant: z.union([cartRestaurantSchema, z.null()]),
  items: z.array(cartItemSchema),
  item_count: z.number().int().min(0),
  subtotal_inr: z.number().int().min(0),
  delivery_fee_inr: z.number().int().min(0),
  tax_inr: z.number().int().min(0),
  total_inr: z.number().int().min(0),
  estimated_eta_minutes: z.union([z.number().int().positive(), z.null()]),
  budget_inr: z.union([z.number().int().positive(), z.null()]),
  remaining_budget_inr: z.union([z.number().int(), z.null()]),
  requires_high_value_confirmation: z.boolean(),
  checkout_eligible: z.boolean(),
  active_constraints: activeConstraintsSchema,
  violations: z.array(cartViolationSchema),
  warnings: z.array(cartWarningSchema),
});
