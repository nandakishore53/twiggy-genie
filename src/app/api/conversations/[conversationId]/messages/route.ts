import { handleApiError, jsonOk } from "@/lib/api/errors";
import { requireAuth } from "@/lib/auth/require-user";
import {
  appendUserMessage,
  listConversationMessages,
} from "@/lib/agent/conversation-service";
import { parsePaginationQuery } from "@/lib/validation/conversation";
import { submitUserMessageSchema } from "@/lib/validation/agent";

export async function GET(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { conversationId } = await context.params;
    const url = new URL(request.url);
    const params = parsePaginationQuery(url.searchParams);
    const result = await listConversationMessages(auth.user.id, conversationId, {
      page: params.page,
      limit: params.limit,
    });
    return jsonOk(result, 200);
  } catch (err) {
    return handleApiError(err);
  }
}

/**
 * Persists a genuine authenticated USER message only.
 * Browser clients cannot supply assistant/system/tool roles or trigger fake AI replies.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ conversationId: string }> },
) {
  try {
    const auth = await requireAuth(request);
    const { conversationId } = await context.params;
    const body = (await request.json()) as unknown;
    const input = submitUserMessageSchema.parse(body);
    const appended = await appendUserMessage(
      auth.user.id,
      conversationId,
      input.content,
      input.client_message_id,
    );
    return jsonOk(
      {
        message: appended.message,
        duplicate: appended.duplicate,
      },
      appended.duplicate ? 200 : 201,
    );
  } catch (err) {
    return handleApiError(err);
  }
}
