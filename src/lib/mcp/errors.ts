import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { ZodError } from "zod";
import { AppError } from "@/lib/api/errors";

function formatZodMessage(error: ZodError): string {
  const first = error.issues[0];
  if (!first) return "Invalid tool arguments.";
  const path = first.path.join(".");
  return path ? `${path}: ${first.message}` : first.message;
}

/**
 * Converts tool-execution errors into safe MCP tool error results (`isError: true`).
 * Never exposes database URLs, SQL text, stack traces, JWT secrets, or raw headers.
 */
export function toMcpToolError(
  err: unknown,
  options?: { mapNotFoundCode?: string },
): CallToolResult {
  let code = "INTERNAL_ERROR";
  let message = "An unexpected error occurred while executing the tool.";
  let details: Record<string, unknown> | undefined;

  if (err instanceof AppError) {
    code =
      err.code === "NOT_FOUND" && options?.mapNotFoundCode
        ? options.mapNotFoundCode
        : err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    code = "INVALID_INPUT";
    message = formatZodMessage(err);
  }

  const payload = {
    code,
    message,
    ...(details ?? {}),
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  };

  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify(payload),
      },
    ],
  };
}
