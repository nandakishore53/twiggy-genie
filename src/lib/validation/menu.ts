import { z } from "zod";
import {
  SORT_OPTIONS,
  type SortOption,
  normalizedQueryStringSchema,
  parseExcludeAllergensParam,
  strictQueryBooleanSchema,
} from "@/lib/validation/search";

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
      (val) =>
        val.length > 0 &&
        /^-?\d+(\.\d+)?$/.test(val) &&
        Number.isFinite(Number(val)),
      `${label} must be a valid number.`,
    )
    .transform((val) => Number(val));

const ALLOWED_MENU_KEYS = new Set([
  "query",
  "veg_only",
  "jain_only",
  "min_price",
  "max_price",
  "min_spice",
  "max_spice",
  "min_rating",
  "max_eta_minutes",
  "exclude_allergens",
  "include_ineligible",
  "sort_by",
  "page",
  "limit",
]);

const menuQuerySchema = z
  .object({
    query: normalizedQueryStringSchema.optional(),
    veg_only: strictQueryBooleanSchema.optional(),
    jain_only: strictQueryBooleanSchema.optional(),
    min_price: strictIntSchema("min_price")
      .refine((v) => v >= 0, "min_price cannot be negative.")
      .optional(),
    max_price: strictIntSchema("max_price")
      .refine((v) => v > 0, "max_price must be a positive integer.")
      .optional(),
    min_spice: strictIntSchema("min_spice")
      .refine((v) => v >= 0 && v <= 5, "min_spice must be between 0 and 5.")
      .optional(),
    max_spice: strictIntSchema("max_spice")
      .refine((v) => v >= 0 && v <= 5, "max_spice must be between 0 and 5.")
      .optional(),
    min_rating: strictNumberSchema("min_rating")
      .refine((v) => v >= 0 && v <= 5, "min_rating must be between 0 and 5.")
      .optional(),
    max_eta_minutes: strictIntSchema("max_eta_minutes")
      .refine((v) => v > 0, "max_eta_minutes must be a positive integer.")
      .optional(),
    include_ineligible: strictQueryBooleanSchema.optional().default(false),
    sort_by: z.enum(SORT_OPTIONS).optional().default("relevance"),
    page: strictIntSchema("page")
      .refine((v) => v >= 1, "page must be at least 1.")
      .optional()
      .default(1),
    limit: strictIntSchema("limit")
      .refine((v) => v >= 1 && v <= 100, "limit must be between 1 and 100.")
      .optional()
      .default(50),
  })
  .strict();

export interface ParsedMenuParams {
  query?: string;
  veg_only?: boolean;
  jain_only?: boolean;
  min_price?: number;
  max_price?: number;
  min_spice?: number;
  max_spice?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  exclude_allergens?: ReturnType<typeof parseExcludeAllergensParam>;
  include_ineligible: boolean;
  sort_by: SortOption;
  page: number;
  limit: number;
}

export function parseMenuQueryParams(
  searchParams: URLSearchParams,
): ParsedMenuParams {
  const unknownKeys: string[] = [];
  const rawObject: Record<string, string> = {};

  for (const [key, value] of searchParams.entries()) {
    if (!ALLOWED_MENU_KEYS.has(key)) {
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

  const parsed = menuQuerySchema.parse(rawObject);
  if (
    parsed.min_price !== undefined &&
    parsed.max_price !== undefined &&
    parsed.min_price > parsed.max_price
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
    parsed.min_spice !== undefined &&
    parsed.max_spice !== undefined &&
    parsed.min_spice > parsed.max_spice
  ) {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["min_spice"],
        message: "min_spice cannot be greater than max_spice.",
      },
    ]);
  }

  const exclude_allergens = parseExcludeAllergensParam(
    searchParams.getAll("exclude_allergens"),
  );

  return {
    ...parsed,
    exclude_allergens,
  };
}
