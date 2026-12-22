import { z } from "zod";
import { MAX_QUANTITY_PER_DISH } from "@/lib/commerce/cart-calculator";
import { cartConstraintsInputSchema } from "@/lib/commerce/cart-constraints";

const dishIdSchema = z
  .string({ message: "dish_id must be a string." })
  .trim()
  .min(1, "dish_id cannot be empty.")
  .max(40, "dish_id is too long.");

/**
 * Strict JSON integer quantity: rejects strings ("2"), decimals (1.5), null, NaN,
 * negative numbers, and quantities > MAX_QUANTITY_PER_DISH.
 */
const positiveQtySchema = z
  .number({ message: "quantity must be a JSON integer." })
  .int("quantity must be a whole integer.")
  .min(1, "quantity must be at least 1.")
  .max(
    MAX_QUANTITY_PER_DISH,
    `Maximum allowed quantity per dish is ${MAX_QUANTITY_PER_DISH}.`,
  );

const nonNegativeQtySchema = z
  .number({ message: "quantity must be a JSON integer." })
  .int("quantity must be a whole integer.")
  .min(0, "quantity cannot be negative.")
  .max(
    MAX_QUANTITY_PER_DISH,
    `Maximum allowed quantity per dish is ${MAX_QUANTITY_PER_DISH}.`,
  );

const expectedVersionSchema = z.number().int().min(1).optional();

const approvalTokenSchema = z
  .string()
  .trim()
  .min(16, "Invalid approval challenge token.")
  .max(256, "Invalid approval challenge token.")
  .optional();

/**
 * REST `POST /api/cart/items` and future MCP `add_to_cart` unified mutation schema.
 *
 * Strictly rejects untrusted fields (`price`, `subtotal`, `total`, `tax`, `userId`,
 * `veg_type`, `is_open`, boolean `approve_budget_override`, boolean
 * `approve_restaurant_switch`) via `.strict()`.
 *
 * Temporary budget overrides and restaurant switches require server-issued
 * single-use challenge tokens (`budget_approval_token` / `switch_approval_token`).
 */
export const addToCartSchema = z
  .object({
    mode: z
      .enum(["increment", "set", "remove", "replace", "clear"])
      .optional()
      .default("increment"),
    dish_id: dishIdSchema.optional(),
    replace_dish_id: dishIdSchema.optional(),
    quantity: nonNegativeQtySchema.optional(),
    expected_version: expectedVersionSchema,
    budget_approval_token: approvalTokenSchema,
    switch_approval_token: approvalTokenSchema,
    constraints: cartConstraintsInputSchema.optional(),
    reset_constraints: z.boolean().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.mode === "clear") {
      if (data.dish_id !== undefined || data.replace_dish_id !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "clear mode must not include dish_id or replace_dish_id.",
        });
      }
      return;
    }

    if (!data.dish_id) {
      ctx.addIssue({
        code: "custom",
        path: ["dish_id"],
        message: `dish_id is required for mode '${data.mode}'.`,
      });
      return;
    }

    if (data.mode === "increment") {
      if (data.replace_dish_id !== undefined) {
        ctx.addIssue({
          code: "custom",
          message:
            "Use mode='replace' when supplying replace_dish_id (not mode='increment').",
        });
      }
      const qty = data.quantity ?? 1;
      if (qty < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: "quantity must be at least 1 for increment mode.",
        });
      }
    }

    if (data.mode === "set") {
      if (data.quantity === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: "quantity is required for set mode.",
        });
      }
      if (data.replace_dish_id !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "set mode must not include replace_dish_id.",
        });
      }
    }

    if (data.mode === "remove") {
      if (data.quantity !== undefined && data.quantity !== 0) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: "remove mode must not specify a non-zero quantity.",
        });
      }
    }

    if (data.mode === "replace") {
      if (!data.replace_dish_id) {
        ctx.addIssue({
          code: "custom",
          path: ["replace_dish_id"],
          message: "replace_dish_id is required for replace mode.",
        });
      }
      if (data.quantity !== undefined && data.quantity < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["quantity"],
          message: "quantity must be at least 1 for replace mode.",
        });
      }
    }
  });

export const updateCartItemQuantitySchema = z
  .object({
    quantity: nonNegativeQtySchema,
    expected_version: expectedVersionSchema,
    budget_approval_token: approvalTokenSchema,
    constraints: cartConstraintsInputSchema.optional(),
  })
  .strict();

export const replaceCartItemSchema = z
  .object({
    old_dish_id: dishIdSchema,
    new_dish_id: dishIdSchema,
    quantity: positiveQtySchema.optional(),
    expected_version: expectedVersionSchema,
    budget_approval_token: approvalTokenSchema,
    switch_approval_token: approvalTokenSchema,
    constraints: cartConstraintsInputSchema.optional(),
  })
  .strict();

export const clearCartSchema = z
  .object({
    reset_constraints: z.boolean().optional().default(true),
    expected_version: expectedVersionSchema,
  })
  .strict()
  .optional()
  .default({ reset_constraints: true });

export type AddToCartInput = z.infer<typeof addToCartSchema>;
export type UpdateCartItemQuantityInput = z.infer<
  typeof updateCartItemQuantitySchema
>;
export type ReplaceCartItemInput = z.infer<typeof replaceCartItemSchema>;
export type ClearCartInput = z.infer<typeof clearCartSchema>;
