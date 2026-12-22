import { z } from "zod";
import { SUPPORTED_CITIES, USER_DIETS } from "@/lib/config/constants";
import { allergensListSchema } from "@/lib/validation/allergens";

export const MAX_PASSWORD_BYTES = 72;
export const MIN_PASSWORD_LENGTH = 8;

export const emailSchema = z
  .string({ message: "Email is required." })
  .trim()
  .toLowerCase()
  .email("Please enter a valid email address.")
  .max(254, "Email address is too long.");

export const signupPasswordSchema = z
  .string({ message: "Password is required." })
  .min(
    MIN_PASSWORD_LENGTH,
    `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
  )
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES,
    `Password must not exceed ${MAX_PASSWORD_BYTES} bytes.`,
  );

export const loginPasswordSchema = z
  .string({ message: "Password is required." })
  .min(1, "Password is required.")
  .refine(
    (value) => Buffer.byteLength(value, "utf8") <= MAX_PASSWORD_BYTES,
    `Password must not exceed ${MAX_PASSWORD_BYTES} bytes.`,
  );

/**
 * Strictly disallows privileged fields (userType, isEvalUser, role, passwordHash, id).
 */
export const signupSchema = z
  .object({
    name: z
      .string({ message: "Name is required." })
      .trim()
      .min(1, "Name cannot be empty.")
      .max(120, "Name must be at most 120 characters."),
    email: emailSchema,
    password: signupPasswordSchema,
    diet: z.enum(USER_DIETS).optional().default("veg"),
    allergens: allergensListSchema.optional().default([]),
    budget: z
      .number({ message: "Budget must be an integer." })
      .int("Budget must be a whole number in INR.")
      .positive("Budget must be a positive integer.")
      .max(1_000_000, "Budget is unreasonably large.")
      .optional(),
    city: z.enum(SUPPORTED_CITIES).optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: loginPasswordSchema,
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
