import { z } from "zod";
import { SUPPORTED_CITIES, USER_DIETS } from "@/lib/config/constants";
import { latitudeSchema, longitudeSchema } from "@/lib/geo/coordinates";
import { allergensListSchema } from "@/lib/validation/allergens";

const budgetPositiveIntSchema = z
  .number({ message: "Budget must be a positive integer in INR." })
  .int("Budget must be a whole number in INR.")
  .positive("Budget must be a positive integer.")
  .max(1_000_000, "Budget is unreasonably large.");

/**
 * Strictly rejects privileged fields and ownership tampering.
 */
export const updateProfileSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, "Name cannot be empty.")
      .max(120, "Name must be at most 120 characters.")
      .optional(),
    diet: z.enum(USER_DIETS).optional(),
    allergens: allergensListSchema.optional(),
    budget: budgetPositiveIntSchema.nullable().optional(),
    city: z.enum(SUPPORTED_CITIES).optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one profile field must be provided for update.",
  );

export const createAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, "Address label cannot be empty.")
      .max(60, "Address label must be at most 60 characters.")
      .optional()
      .default("Home"),
    street: z
      .string({ message: "Street address is required." })
      .trim()
      .min(1, "Street address cannot be empty.")
      .max(300, "Street address must be at most 300 characters."),
    city: z.enum(SUPPORTED_CITIES),
    lat: latitudeSchema,
    lng: longitudeSchema,
    isDefault: z.boolean().optional().default(false),
  })
  .strict();

export const updateAddressSchema = z
  .object({
    label: z
      .string()
      .trim()
      .min(1, "Address label cannot be empty.")
      .max(60, "Address label must be at most 60 characters.")
      .optional(),
    street: z
      .string()
      .trim()
      .min(1, "Street address cannot be empty.")
      .max(300, "Street address must be at most 300 characters.")
      .optional(),
    city: z.enum(SUPPORTED_CITIES).optional(),
    lat: latitudeSchema.optional(),
    lng: longitudeSchema.optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    "At least one address field must be provided for update.",
  );

/**
 * Mandatory external evaluation endpoint payload (`POST /api/eval/token`).
 * Budget is strictly optional; no artificial low default is ever injected.
 */
export const evalTokenRequestSchema = z
  .object({
    diet: z.enum(USER_DIETS),
    allergens: allergensListSchema.optional().default([]),
    city: z.enum(SUPPORTED_CITIES),
    budget: budgetPositiveIntSchema.optional(),
  })
  .strict();

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreateAddressInput = z.infer<typeof createAddressSchema>;
export type UpdateAddressInput = z.infer<typeof updateAddressSchema>;
export type EvalTokenRequestInput = z.infer<typeof evalTokenRequestSchema>;
