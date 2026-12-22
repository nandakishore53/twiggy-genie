import { z } from "zod";

export const cancelOrderInputSchema = z
  .object({
    order_id: z
      .string()
      .min(1)
      .max(128)
      .describe("Existing order ID owned by the authenticated user."),
    reason: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe("Optional cancellation reason."),
  })
  .strict();

export const cancelOrderOutputSchema = z.object({
  order_id: z.string(),
  order_number: z.string(),
  status: z.literal("CANCELLED"),
  cancelled_at: z.string(),
  cancellation_reason: z.union([z.string(), z.null()]),
  simulated_refund_status: z.literal("SIMULATED_FULL_REFUND"),
  simulation_note: z.string(),
});
