import { z } from "zod";

export const ORDER_LIST_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;

export const previewOrderSchema = z.object({}).strict().optional().default({});

/**
 * Strictly rejects boolean confirmation flags (`confirmed: true`, `high_value_confirmed: true`),
 * client-supplied prices/totals, `userId`, or approval tokens from other domains.
 */
export const placeOrderSchema = z
  .object({
    confirmation_id: z
      .string({ message: "confirmation_id is required." })
      .trim()
      .min(1, "confirmation_id cannot be empty.")
      .max(256, "confirmation_id is invalid."),
    high_value_confirmation_id: z
      .string()
      .trim()
      .min(1, "high_value_confirmation_id cannot be empty.")
      .max(256, "high_value_confirmation_id is invalid.")
      .optional(),
  })
  .strict();

export const cancelOrderSchema = z
  .object({
    reason: z
      .string()
      .trim()
      .min(1, "reason cannot be empty if provided.")
      .max(300, "reason must be at most 300 characters.")
      .optional(),
  })
  .strict()
  .optional()
  .default({});

export function parseListOrdersParams(searchParams: URLSearchParams) {
  const allowed = new Set(["page", "limit", "status"]);
  for (const key of searchParams.keys()) {
    if (!allowed.has(key)) {
      throw new z.ZodError([
        {
          code: "custom",
          path: [key],
          message: `Unsupported query parameter: ${key}.`,
        },
      ]);
    }
  }

  const pageRaw = searchParams.get("page");
  const limitRaw = searchParams.get("limit");
  const statusRaw = searchParams.get("status");

  const schema = z.object({
    page: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(100).default(20),
    status: z.enum(ORDER_LIST_STATUSES).optional(),
  });

  if (pageRaw !== null && !/^\d+$/.test(pageRaw)) {
    throw new z.ZodError([
      { code: "custom", path: ["page"], message: "page must be a positive integer." },
    ]);
  }
  if (limitRaw !== null && !/^\d+$/.test(limitRaw)) {
    throw new z.ZodError([
      { code: "custom", path: ["limit"], message: "limit must be a positive integer." },
    ]);
  }

  return schema.parse({
    page: pageRaw !== null ? Number.parseInt(pageRaw, 10) : 1,
    limit: limitRaw !== null ? Number.parseInt(limitRaw, 10) : 20,
    status: statusRaw ? statusRaw.trim().toUpperCase() : undefined,
  });
}

export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;
