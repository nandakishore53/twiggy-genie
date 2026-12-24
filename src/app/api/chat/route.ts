import { handleApiError, jsonOk } from "@/lib/api/errors";
import {
  StageTimeoutError,
  withReconciliation,
  withStageTimeout,
} from "@/lib/api/timeouts";
import { requireAuth } from "@/lib/auth/require-user";
import { handleGenieChatTurn } from "@/lib/agent/llm/chat-orchestrator";
import { reconcileTurnOutcome } from "@/lib/agent/reconciliation";
import { chatRequestSchema } from "@/lib/validation/agent";

export const maxDuration = 60;

export async function POST(request: Request) {
  const correlationId = `chat-${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date();
  let userId: string | null = null;
  let conversationId: string | null = null;
  let clientMessageId: string | undefined;

  try {
    const auth = await withStageTimeout(
      "auth",
      15_000,
      () => requireAuth(request),
      { correlationId, mutating: false, parentSignal: request.signal },
    );
    userId = auth.user.id;

    const body = (await request.json()) as unknown;
    const input = chatRequestSchema.parse(body);
    conversationId = input.conversationId;
    clientMessageId = input.clientMessageId;

    const result = await withStageTimeout(
      "chat_turn",
      45_000,
      (signal) =>
        handleGenieChatTurn({
          user: auth.user,
          conversationId: input.conversationId,
          userMessage: input.message,
          clientMessageId: input.clientMessageId,
          inputMode: input.inputMode,
          abortSignal: signal,
        }),
      { correlationId, mutating: true, parentSignal: request.signal },
    );

    return jsonOk(result, 200);
  } catch (err) {
    if (
      err instanceof StageTimeoutError &&
      err.mutating &&
      userId &&
      conversationId
    ) {
      const recon = await reconcileTurnOutcome({
        userId,
        conversationId,
        clientMessageId,
        startedAt,
      });
      return handleApiError(
        withReconciliation(err, recon as unknown as Record<string, unknown>),
      );
    }
    return handleApiError(err);
  }
}
