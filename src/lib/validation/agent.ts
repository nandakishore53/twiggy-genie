import { z } from "zod";

/**
 * Browser-facing user message validation.
 * Strictly forbids specifying `role` ("assistant", "system", "tool"),
 * `user_id`, approval tokens, or arbitrary MCP URLs.
 */
export const submitUserMessageSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "Message content cannot be empty.")
      .max(2000, "Message content must be at most 2000 characters."),
    client_message_id: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .optional(),
  })
  .strict();

export const chatRequestSchema = z
  .object({
    conversationId: z
      .string()
      .trim()
      .min(1, "conversationId is required.")
      .max(128),
    message: z
      .string()
      .trim()
      .min(1, "message cannot be empty.")
      .max(2000, "message must be at most 2000 characters."),
    clientMessageId: z.string().trim().min(1).max(128).optional(),
    inputMode: z.enum(["text", "voice_hands_free"]).optional(),
  })
  .strict();

export type SubmitUserMessageInput = z.infer<typeof submitUserMessageSchema>;
export type ChatRequestInput = z.infer<typeof chatRequestSchema>;
