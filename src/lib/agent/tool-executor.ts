import type { RequiredMcpToolName } from "@/lib/mcp/context";
import type {
  AgentStreamEvent,
  SafeToolTraceItem,
} from "@/lib/agent/conversation-types";
import type {
  GenieMcpClient,
  McpToolInvocationResult,
} from "@/lib/agent/mcp-client";
import {
  buildSafeToolSummary,
  createSafeTraceItem,
  sanitizeTraceText,
} from "@/lib/agent/trace-sanitizer";

export interface ExecutedToolOutcome<T = Record<string, unknown>> {
  result: McpToolInvocationResult<T>;
  trace: SafeToolTraceItem;
  events: AgentStreamEvent[];
}

export async function executeMcpToolWithTrace<T = Record<string, unknown>>(
  client: GenieMcpClient,
  tool: RequiredMcpToolName,
  args: Record<string, unknown>,
): Promise<ExecutedToolOutcome<T>> {
  const start = performance.now();
  const events: AgentStreamEvent[] = [
    {
      type: "tool_started",
      tool,
      summary: sanitizeTraceText(`Calling ${tool}`),
    },
  ];

  const result = await client.callTool<T>(tool, args);
  const durationMs = Math.round(performance.now() - start);

  let status: SafeToolTraceItem["status"] = result.isError
    ? "failed"
    : "completed";
  let code: string | undefined;
  let count: number | undefined;
  let orderStatus: string | undefined;

  if (result.isError) {
    try {
      const parsed = JSON.parse(result.text) as { code?: string };
      code = parsed.code;
      if (code === "BUDGET_EXCEEDED" || code === "MIXED_RESTAURANT_CART") {
        status = "awaiting_approval";
      }
    } catch {
      code = "TOOL_ERROR";
    }
  } else if (result.structuredContent && typeof result.structuredContent === "object") {
    const sc = result.structuredContent as Record<string, unknown>;
    if (tool === "search_restaurants" && Array.isArray(sc.restaurants)) {
      count = sc.restaurants.length;
    } else if (tool === "view_cart" && typeof sc.item_count === "number") {
      count = sc.item_count;
    } else if (tool === "place_order" && sc.code === "HIGH_VALUE_CONFIRMATION_REQUIRED") {
      status = "awaiting_approval";
    } else if (tool === "track_order" && typeof sc.status === "string") {
      orderStatus = sc.status;
    }
  }

  const summary = buildSafeToolSummary(tool, status, {
    count,
    status: orderStatus,
    code,
  });

  const trace = createSafeTraceItem({
    tool,
    status,
    durationMs,
    summary,
  });

  if (status === "failed") {
    events.push({
      type: "tool_failed",
      tool,
      duration_ms: trace.duration_ms,
      code: code ?? "TOOL_ERROR",
      summary: trace.summary,
    });
  } else {
    events.push({
      type: "tool_completed",
      tool,
      duration_ms: trace.duration_ms,
      summary: trace.summary,
    });
  }

  return { result, trace, events };
}
