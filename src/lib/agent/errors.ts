import { AppError } from "@/lib/api/errors";

export function toSafeAgentErrorMessage(err: unknown): {
  code: string;
  message: string;
} {
  if (err instanceof AppError) {
    return { code: err.code, message: err.message };
  }
  return {
    code: "AGENT_INTERNAL_ERROR",
    message: "An unexpected error occurred while processing your request.",
  };
}
