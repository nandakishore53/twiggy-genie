import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { Prisma } from "@/generated/prisma/client";

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export class AppError extends Error {
  public readonly code: string;
  public readonly status: number;
  public readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    status: number,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function jsonError(
  code: string,
  message: string,
  status: number,
  extraHeaders?: Record<string, string>,
  details?: Record<string, unknown>,
): NextResponse {
  return NextResponse.json(
    {
      error: {
        code,
        message,
        ...(details ? { details } : {}),
      },
    },
    {
      status,
      headers: {
        ...NO_STORE_HEADERS,
        ...extraHeaders,
      },
    },
  );
}

export function jsonOk<T>(
  data: T,
  status = 200,
  extraHeaders?: Record<string, string>,
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      ...extraHeaders,
    },
  });
}

function formatZodIssues(error: ZodError): string {
  const first = error.issues[0];
  if (!first) return "Invalid request payload.";
  const path = first.path.join(".");
  return path ? `${path}: ${first.message}` : first.message;
}

/**
 * Converts unknown errors into safe, standardized HTTP error responses.
 * Never exposes stack traces, DB credentials, connection strings, or raw SQL errors.
 */
export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AppError) {
    return jsonError(err.code, err.message, err.status, undefined, err.details);
  }

  if (err instanceof SyntaxError) {
    return jsonError("INVALID_JSON", "Request body must be valid JSON.", 400);
  }

  if (err instanceof ZodError) {
    return jsonError("INVALID_INPUT", formatZodIssues(err), 400);
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === "P2002") {
      return jsonError(
        "CONFLICT",
        "A record with the provided unique value already exists.",
        409,
      );
    }
    if (err.code === "P2025") {
      return jsonError("NOT_FOUND", "Requested resource was not found.", 404);
    }
    if (err.code === "P2003") {
      return jsonError("INVALID_REFERENCE", "Referenced record does not exist.", 400);
    }
  }

  // Emit a sanitized diagnostic line with correlation ID (never secrets/SQL/tokens)
  // so unexpected 500s are traceable without leaking internals to clients.
  const correlationId = `err-${Math.random().toString(36).slice(2, 10)}`;
  const errName = err instanceof Error ? err.name : typeof err;
  const errHint =
    err instanceof Error
      ? err.message
          .replace(/postgresql:\/\/\S+/gi, "[REDACTED_DB_URL]")
          .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
          .slice(0, 180)
      : "non-error thrown";
  console.error(
    JSON.stringify({
      level: "error",
      code: "INTERNAL_ERROR",
      correlationId,
      errName,
      errHint,
    }),
  );

  return jsonError(
    "INTERNAL_ERROR",
    "An unexpected error occurred while processing the request.",
    500,
    undefined,
    { correlation_id: correlationId },
  );
}
