import type { RequiredMcpToolName } from "@/lib/mcp/context";
import type { SafeToolTraceItem } from "@/lib/agent/conversation-types";

const REDACTED_KEYS = new Set([
  "confirmation_id",
  "high_value_confirmation_id",
  "budget_approval_token",
  "switch_approval_token",
  "challenge_token",
  "token",
  "authorization",
  "password",
  "passwordhash",
  "encryptedsecret",
  "jwt_secret",
  "database_url",
]);

/**
 * Redacts sensitive tokens, hashes, and bearer headers from arbitrary text
 * before writing tool traces, messages, or error summaries.
 */
export function sanitizeTraceText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[REDACTED_DB_URL]")
    .replace(/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[REDACTED_JWT]")
    .slice(0, 300);
}

export function stripSensitiveKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripSensitiveKeys);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = stripSensitiveKeys(v);
    }
  }
  return out;
}

export function buildSafeToolSummary(
  tool: RequiredMcpToolName,
  outcome: "completed" | "failed" | "awaiting_approval",
  details?: { count?: number; status?: string; code?: string },
): string {
  if (outcome === "failed") {
    return sanitizeTraceText(
      `Action could not complete (${details?.code ?? "ERROR"})`,
    );
  }
  switch (tool) {
    case "search_restaurants":
      return details?.count !== undefined
        ? `Found ${details.count} matching restaurant${details.count === 1 ? "" : "s"}`
        : "Searched matching restaurants";
    case "get_menu":
      return "Checked menu availability and dietary eligibility";
    case "add_to_cart":
      return outcome === "awaiting_approval"
        ? "Waiting for approval before updating cart"
        : "Updated your cart";
    case "view_cart":
      return details?.count !== undefined
        ? `Checked cart (${details.count} item${details.count === 1 ? "" : "s"})`
        : "Checked your cart";
    case "preview_order":
      return "Prepared order preview — waiting for confirmation";
    case "place_order":
      return outcome === "awaiting_approval"
        ? "Additional high-value confirmation required"
        : "Placed your order";
    case "track_order":
      return details?.status
        ? `Order status: ${details.status}`
        : "Tracked your order";
    case "cancel_order":
      return "Cancelled your order";
  }
}

export function createSafeTraceItem(params: {
  tool: RequiredMcpToolName;
  status: "completed" | "failed" | "awaiting_approval";
  durationMs: number;
  summary: string;
}): SafeToolTraceItem {
  return {
    tool: params.tool,
    status: params.status,
    duration_ms: Math.max(0, Math.round(params.durationMs)),
    summary: sanitizeTraceText(params.summary),
  };
}
