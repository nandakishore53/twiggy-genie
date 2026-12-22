import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import {
  deleteConversation,
  getConversationForUser,
  updateConversation,
} from "@/lib/agent/conversation-service";
import { updateConversationSchema } from "@/lib/validation/conversation";

export async function GET(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { conversationId } = await context.params;
    const conv = await getConversationForUser(auth.user.id, conversationId);
    // Never expose encrypted secrets or internal originating message hashes.
    const safePending = conv.pendingActions[0]
      ? {
          id: conv.pendingActions[0].id,
          actionType: conv.pendingActions[0].actionType,
          status: conv.pendingActions[0].status,
          summary: conv.pendingActions[0].summary,
          expiresAt: conv.pendingActions[0].expiresAt.toISOString(),
        }
      : null;
    return jsonOk(
      {
        conversation: {
          id: conv.id,
          title: conv.title,
          state: conv.state,
          activeConstraints: conv.activeConstraints,
          memory: conv.memory,
          archivedAt: conv.archivedAt,
          createdAt: conv.createdAt,
          updatedAt: conv.updatedAt,
          pendingAction: safePending,
        },
      },
      200,
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { conversationId } = await context.params;
    const body = (await request.json()) as unknown;
    const input = updateConversationSchema.parse(body);
    const conversation = await updateConversation(
      auth.user.id,
      conversationId,
      input,
    );
    return jsonOk({ conversation }, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { conversationId } = await context.params;
    const result = await deleteConversation(auth.user.id, conversationId);
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}
