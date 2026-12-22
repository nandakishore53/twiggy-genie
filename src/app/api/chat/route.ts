import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import { handleGenieChatTurn } from "@/lib/agent/llm/chat-orchestrator";
import { chatRequestSchema } from "@/lib/validation/agent";

export async function POST(request: Request) {
  try {
    const auth = await requireAuth(request);
    const body = (await request.json()) as unknown;
    const input = chatRequestSchema.parse(body);

    const result = await handleGenieChatTurn({
      user: auth.user,
      conversationId: input.conversationId,
      userMessage: input.message,
      clientMessageId: input.clientMessageId,
    });

    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
