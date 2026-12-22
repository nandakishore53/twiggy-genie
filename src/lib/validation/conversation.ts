import { z } from "zod";

export const createConversationSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title cannot be empty.")
      .max(120, "Title must be at most 120 characters.")
      .optional(),
  })
  .strict()
  .optional()
  .default({});

export const updateConversationSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title cannot be empty.")
      .max(120, "Title must be at most 120 characters.")
      .optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => data.title !== undefined || data.archived !== undefined,
    "Provide title or archived to update.",
  );

export function parsePaginationQuery(searchParams: URLSearchParams): {
  page: number;
  limit: number;
  includeArchived: boolean;
} {
  const pageRaw = searchParams.get("page");
  const limitRaw = searchParams.get("limit");
  const archivedRaw = searchParams.get("include_archived");

  const page =
    pageRaw !== null && /^\d+$/.test(pageRaw) ? Number.parseInt(pageRaw, 10) : 1;
  const limit =
    limitRaw !== null && /^\d+$/.test(limitRaw)
      ? Number.parseInt(limitRaw, 10)
      : 20;

  if (page < 1 || limit < 1 || limit > 100) {
    throw new z.ZodError([
      {
        code: "custom",
        path: ["page"],
        message: "page must be >= 1 and limit must be between 1 and 100.",
      },
    ]);
  }

  return {
    page,
    limit,
    includeArchived: archivedRaw === "true",
  };
}
