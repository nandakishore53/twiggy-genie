import { z } from "zod";
import { cartOutputSchema } from "@/lib/mcp/schemas/cart-common";

/**
 * Empty strict schema: rejects any client-supplied user_id, cart_id, token,
 * or address override. Identity always comes from the verified bearer token.
 */
export const viewCartInputSchema = z.object({}).strict();
export const viewCartOutputSchema = cartOutputSchema;
