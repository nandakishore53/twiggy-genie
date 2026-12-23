import type { SafeToolTraceItem } from "@/lib/agent/conversation-types";
import type { StructuredAssistantPayload } from "@/lib/agent/llm/response-generator";
import type { LlmUsageSnapshot } from "@/lib/agent/llm/usage-tracker";
import type { RequiredMcpToolName } from "@/lib/mcp/context";

export type GenieSseEvent =
  | {
      type: "turn_started";
      conversationId: string;
      timestamp: string;
    }
  | {
      type: "tool_started";
      tool: RequiredMcpToolName;
      summary: string;
    }
  | {
      type: "tool_completed";
      tool: RequiredMcpToolName;
      duration_ms: number;
      summary: string;
    }
  | {
      type: "tool_failed";
      tool: RequiredMcpToolName;
      duration_ms: number;
      code: string;
      summary: string;
    }
  | {
      type: "assistant_text_delta";
      delta: string;
    }
  | {
      type: "recommendations_ready";
      structured: StructuredAssistantPayload;
    }
  | {
      type: "cart_updated";
      item_count: number;
      total_inr: number;
      remaining_budget_inr: number | null;
      estimated_eta_minutes: number | null;
      version: number;
    }
  | {
      type: "clarification_required";
      question: string;
    }
  | {
      type: "approval_required";
      pendingAction: {
        id: string;
        actionType: string;
        status: string;
        summary: string;
        expiresAt: string;
      };
      structured: StructuredAssistantPayload;
    }
  | {
      type: "order_placed";
      order_id: string;
      order_number: string;
      total_inr: number;
      status: string;
      structured: StructuredAssistantPayload;
    }
  | {
      type: "order_status_updated";
      order_id: string;
      status: string;
      progress_percent: number;
    }
  | {
      type: "turn_completed";
      conversationId: string;
      state: string;
      assistantMessage: string;
      structured: StructuredAssistantPayload;
      trace: SafeToolTraceItem[];
      pendingAction: {
        id: string;
        actionType: string;
        status: string;
        summary: string;
        expiresAt: string;
      } | null;
      cartSummary: {
        item_count: number;
        total_inr: number;
        remaining_budget_inr: number | null;
        estimated_eta_minutes: number | null;
        version: number;
      } | null;
      usage: LlmUsageSnapshot;
      handledDeterministically?: boolean;
      duplicateTurn?: boolean;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export function encodeSseEvent(event: GenieSseEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
