import { z } from "zod";
import { SUPPORTED_CITIES } from "@/lib/config/constants";
import { allergensListSchema } from "@/lib/validation/allergens";

export const SORT_OPTIONS = [
  "relevance",
  "rating_desc",
  "price_asc",
  "price_desc",
  "eta_asc",
  "distance_asc",
] as const;

export type SortOption = (typeof SORT_OPTIONS)[number];

/**
 * Strictly parses query boolean strings:
 *   "true" -> true, "false" -> false, undefined -> undefined.
 * Any other string (including "1", "yes", "fals") fails with a 400 validation error.
 */
export const strictQueryBooleanSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((val) => val === "true" || val === "false", {
    message: 'Boolean filter must be "true" or "false".',
  })
  .transform((val) => val === "true");

const strictIntSchema = (label: string) =>
  z
    .string()
    .trim()
    .regex(/^-?\d+$/, `${label} must be an integer.`)
    .transform((val) => Number.parseInt(val, 10));

const strictNumberSchema = (label: string) =>
  z
    .string()
    .trim()
    .refine(
      (val) => val.length > 0 && /^-?\d+(\.\d+)?$/.test(val) && Number.isFinite(Number(val)),
      `${label} must be a valid number.`,
    )
    .transform((val) => Number(val));

export const normalizedQueryStringSchema = z
  .string()
  .transform((val) => val.trim().replace(/\s+/g, " "))
  .refine((val) => val.length <= 120, "Search query must be at most 120 characters.")
  .transform((val) => (val.length === 0 ? undefined : val));

/**
 * Parses comma-separated `exclude_allergens` (or repeated params) through the
 * shared alias-normalizing allergen validator. Rejects unknown allergens.
 */
export function parseExcludeAllergensParam(
  rawValues: readonly string[],
): z.infer<typeof allergensListSchema> | undefined {
  if (rawValues.length === 0) return undefined;
  const parts = rawValues
    .flatMap((v) => v.split(","))
    .map((v) => v.trim())
    .filter((v) => v.length > 0);
  if (parts.length === 0) return undefined;
  return allergensListSchema.parse(parts);
}

const ALLOWED_RESTAURANT_SEARCH_KEYS = new Set([
  "query",
  "city",
  "cuisine",
  "veg_only",
  "jain_only",
  "min_price",
  "max_price",
  "min_rating",
  "min_spice",
  "max_spice",
  "max_eta_minutes",
  "exclude_allergens",
  "include_closed",
  "sort_by",
  "page",
  "limit",
]);

const baseSearchObjectSchema = z
  .object({
    query: normalizedQueryStringSchema.optional(),
    city: z.enum(SUPPORTED_CITIES).optional(),
    cuisine: normalizedQueryStringSchema.optional(),
    veg_only: strictQueryBooleanSchema.optional(),
    jain_only: strictQueryBooleanSchema.optional(),
    min_price: strictIntSchema("min_price")
      .refine((v) => v >= 0, "min_price cannot be negative.")
      .optional(),
    max_price: strictIntSchema("max_price")
      .refine((v) => v > 0, "max_price must be a positive integer.")
      .optional(),
    min_rating: strictNumberSchema("min_rating")
      .refine((v) => v >= 0 && v <= 5, "min_rating must be between 0 and 5.")
      .optional(),
    min_spice: strictIntSchema("min_spice")
      .refine((v) => v >= 0 && v <= 5, "min_spice must be between 0 and 5.")
      .optional(),
    max_spice: strictIntSchema("max_spice")
      .refine((v) => v >= 0 && v <= 5, "max_spice must be between 0 and 5.")
      .optional(),
    max_eta_minutes: strictIntSchema("max_eta_minutes")
      .refine((v) => v > 0, "max_eta_minutes must be a positive integer.")
      .optional(),
    include_closed: strictQueryBooleanSchema.optional().default(false),
    sort_by: z.enum(SORT_OPTIONS).optional().default("relevance"),
    page: strictIntSchema("page")
      .refine((v) => v >= 1, "page must be at least 1.")
      .optional()
      .default(1),
    limit: strictIntSchema("limit")
      .refine((v) => v >= 1 && v <= 100, "limit must be between 1 and 100.")
      .optional()
      .default(20),
  })
  .strict();

export interface ParsedSearchParams {
  query?: string;
  city?: (typeof SUPPORTED_CITIES)[number];
  cuisine?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  min_price?: number;
  max_price?: number;
  min_rating?: number;
  min_spice?: number;
  max_spice?: number;
  max_eta_minutes?: number;
  exclude_allergens?: ReturnType<typeof parseExcludeAllergensParam>;
  include_closed: boolean;
  sort_by: SortOption;
  page: number;
  limit: number;
}

function validateRanges(data: {
  min_price?: number;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
}): void {
  if (
    data.min_price !== undefined &&
    data.max_price !== undefined &&
    data.min_price > data.max_price
  ) {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["min_price"],
        message: "min_price cannot be greater than max_price.",
      },
    ]);
  }
  if (
    data.min_spice !== undefined &&
    data.max_spice !== undefined &&
    data.min_spice > data.max_spice
  ) {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["min_spice"],
        message: "min_spice cannot be greater than max_spice.",
      },
    ]);
  }
}

export function parseRestaurantSearchParams(
  searchParams: URLSearchParams,
): ParsedSearchParams {
  const unknownKeys: string[] = [];
  const rawObject: Record<string, string> = {};

  for (const [key, value] of searchParams.entries()) {
    if (!ALLOWED_RESTAURANT_SEARCH_KEYS.has(key)) {
      unknownKeys.push(key);
      continue;
    }
    if (key !== "exclude_allergens") {
      rawObject[key] = value;
    }
  }

  if (unknownKeys.length > 0) {
    throw new z.ZodError([
      {
        code: "custom",
        path: [unknownKeys[0] ?? "query"],
        message: `Unsupported query parameter(s): ${[...new Set(unknownKeys)].join(", ")}.`,
      },
    ]);
  }

  const parsed = baseSearchObjectSchema.parse(rawObject);
  validateRanges(parsed);

  const exclude_allergens = parseExcludeAllergensParam(
    searchParams.getAll("exclude_allergens"),
  );

  return {
    ...parsed,
    exclude_allergens,
  };
}
