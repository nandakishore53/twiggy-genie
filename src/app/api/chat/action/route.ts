import { handleApiError, jsonOk } from "@/lib/api/errors";
import {
  StageTimeoutError,
  withReconciliation,
  withStageTimeout,
} from "@/lib/api/timeouts";
import { requireAuth } from "@/lib/auth/require-user";
import {
  handleGenieUiAction,
  uiActionSchema,
} from "@/lib/agent/llm/ui-action-handler";
import { reconcileTurnOutcome } from "@/lib/agent/reconciliation";

/**
 * Authenticated, strictly allowlisted endpoint for deterministic UI card
 * interactions (Add to cart, quantity change, review order, approval buttons,
 * cancel order). Routes strictly through `/mcp` + `ApprovalController`.
 */
export const maxDuration = 60;

export async function POST(request: Request) {
  const correlationId = `act-${crypto.randomUUID().slice(0, 8)}`;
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
    const input = uiActionSchema.parse(body);
    conversationId = input.conversationId;
    clientMessageId = input.clientMessageId;

    const result = await withStageTimeout(
      "ui_action",
      30_000,
      () =>
        handleGenieUiAction({
          user: auth.user,
          input,
        }),
      { correlationId, mutating: true },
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
