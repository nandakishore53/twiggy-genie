import { handleApiError } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { handleGenieChatTurn } from "@/lib/agent/llm/chat-orchestrator";
import {
  encodeSseEvent,
  type GenieSseEvent,
} from "@/lib/agent/llm/stream-types";
import { chatRequestSchema } from "@/lib/validation/agent";

/**
 * Real incremental Server-Sent Events streaming endpoint for the Genie Web UI.
 * Emits authentic lifecycle and MCP tool events as they execute on the server,
 * never raw partial JSON, tokens, or internal reasoning.
 * Preserves existing non-streaming `POST /api/chat` for API/eval clients.
 */
export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = chatRequestSchema.parse(body);

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        let closed = false;
        const safeSend = (evt: GenieSseEvent) => {
          if (closed || request.signal.aborted) return;
          try {
            controller.enqueue(encoder.encode(encodeSseEvent(evt)));
          } catch {
            closed = true;
          }
        };
        const safeClose = () => {
          if (closed) return;
          closed = true;
          try {
            controller.close();
          } catch {}
        };

        request.signal.addEventListener("abort", safeClose, { once: true });

        try {
          safeSend({
            type: "turn_started",
            conversationId: input.conversationId,
            timestamp: new Date().toISOString(),
          });

          const result = await handleGenieChatTurn({
            user: auth.user,
            conversationId: input.conversationId,
            userMessage: input.message,
            clientMessageId: input.clientMessageId,
            onEvent: safeSend,
          });

          // Stream safe user-facing structured card events right as they become ready.
          if (result.structured.type === "recommendations") {
            safeSend({
              type: "recommendations_ready",
              structured: result.structured,
            });
          } else if (result.structured.type === "clarification") {
            safeSend({
              type: "clarification_required",
              question: result.structured.question,
            });
          } else if (
            result.structured.type === "approval_required" &&
            result.pendingAction
          ) {
            safeSend({
              type: "approval_required",
              pendingAction: result.pendingAction,
              structured: result.structured,
            });
          } else if (result.structured.type === "order_preview" && result.pendingAction) {
            safeSend({
              type: "approval_required",
              pendingAction: result.pendingAction,
              structured: result.structured,
            });
          } else if (result.structured.type === "order_confirmation") {
            safeSend({
              type: "order_placed",
              order_id: result.structured.order_id,
              order_number: result.structured.order_number,
              total_inr: result.structured.total_inr,
              status: result.structured.status,
              structured: result.structured,
            });
          } else if (result.structured.type === "order_tracking") {
            safeSend({
              type: "order_status_updated",
              order_id: result.structured.order_id,
              status: result.structured.status,
              progress_percent: result.structured.progress_percent,
            });
          }

          if (result.cartSummary) {
            safeSend({
              type: "cart_updated",
              ...result.cartSummary,
            });
          }

          // Honest incremental delivery of finalized safe assistant text in clean phrase chunks
          // (zero raw JSON, zero hidden reasoning, zero fake thinking timers).
          const text = result.assistantMessage;
          if (text.length > 0) {
            const chunks = text.match(/.{1,48}(\s|$)|\S+/g) ?? [text];
            for (const chunk of chunks) {
              safeSend({ type: "assistant_text_delta", delta: chunk });
            }
          }

          safeSend({
            type: "turn_completed",
            conversationId: result.conversationId,
            state: result.state,
            assistantMessage: result.assistantMessage,
            structured: result.structured,
            trace: result.trace,
            pendingAction: result.pendingAction,
            cartSummary: result.cartSummary,
            usage: result.usage,
            handledDeterministically: result.handledDeterministically,
            duplicateTurn: result.duplicateTurn,
          });
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : "Something went wrong while processing your message.";
          safeSend({
            type: "error",
            code: "STREAM_ERROR",
            message,
          });
        } finally {
          safeClose();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
