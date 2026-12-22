import { z } from "zod";
import { orderStatusSchema } from "@/lib/mcp/schemas/place-order";

export const trackOrderInputSchema = z
  .object({
    order_id: z
      .string()
      .min(1)
      .max(128)
      .describe("Existing order ID owned by the authenticated user."),
  })
  .strict();

export const trackOrderOutputSchema = z.object({
  order_id: z.string(),
  order_number: z.string(),
  status: orderStatusSchema,
  restaurant: z.object({
    id: z.string(),
    name: z.string(),
  }),
  placed_at: z.string(),
  cancelled_at: z.union([z.string(), z.null()]),
  cancel_reason: z.union([z.string(), z.null()]),
  estimated_eta_minutes: z.number().int().positive(),
  progress_percent: z.number().int().min(0).max(100),
  can_cancel: z.boolean(),
  timeline: z.array(
    z.object({
      status: z.enum([
        "PLACED",
        "ACCEPTED",
        "PREPARING",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
      ]),
      completed: z.boolean(),
      current: z.boolean(),
      completed_at: z.union([z.string(), z.null()]),
    }),
  ),
  simulation_note: z.string(),
});
