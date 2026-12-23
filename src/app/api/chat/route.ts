import { handleApiError, jsonOk } from "@/lib/api/errors";
import { withStageTimeout } from "@/lib/api/timeouts";
import { requireAuth } from "@/lib/auth/require-user";
import { handleGenieChatTurn } from "@/lib/agent/llm/chat-orchestrator";
import { chatRequestSchema } from "@/lib/validation/agent";

export async function POST(request: Request) {
  const correlationId = `chat-${Math.random().toString(36).slice(2, 10)}`;
  try {
    const auth = await withStageTimeout(
      "auth",
      15_000,
      () => requireAuth(request),
      correlationId,
    );
    const body = (await request.json()) as unknown;
    const input = chatRequestSchema.parse(body);

    const result = await withStageTimeout(
      "chat_turn",
      45_000,
      () =>
        handleGenieChatTurn({
          user: auth.user,
          conversationId: input.conversationId,
          userMessage: input.message,
          clientMessageId: input.clientMessageId,
        }),
      correlationId,
    );

    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
